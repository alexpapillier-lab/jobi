import { cenaSDphServisu } from "../_shared/ceny.ts";
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { klientskaIp, otiskKlienta } from "../_shared/limity.ts";
import { formularNaObjednavku, nastaveniFormulare, novyKodObjednavky, type NastaveniFormulare } from "../_shared/objednavky.ts";
import { zamceniServisu } from "../_shared/pristup.ts";
import { DRUHY_SOUHLASU, jePlatneZneni } from "../_shared/smsSouhlas.ts";
import { normalizeE164 } from "../_shared/sms.ts";
import { tajnyKlic } from "../_shared/klice.ts";
import { adresyEmbedu, formularSkript } from "../_shared/embedy.ts";
import { prijemceZakazky, type Prijemce } from "../_shared/prijemceZakazky.ts";
import { resendFetch } from "../_shared/resend.ts";
import { kontaktZConfigu } from "../_shared/rezervaceServis.ts";
import { mailPotvrzeniObjednavkyHtml, predmetPotvrzeniObjednavky, type ObjednavkaMail } from "../_shared/objednavkaMail.ts";

/**
 * Vložitelný formulář objednávky opravy – pro servisy bez vlastního
 * formuláře na webu (vzor: online rezervace, public-booking).
 *
 *   GET  /v1/order-form?service=<slug>       → nastavení formuláře (název, úvod, podmínky, barva)
 *   POST /v1/order-form                       → nová objednávka { service, name, phone, email?,
 *                                               device, model_id?, repair_id?, serial?, issue,
 *                                               handoff: "osobne"|"postou", street?, city?, zip?,
 *                                               note?, consent: true, web: "" }
 *   GET  /v1/order-form?service=<slug>&firma=1&device=…&model_id=…&handoff=osobne|postou
 *                                             → kdo zakázku přijme { firma: { nazev, ico, sidlo } | null }
 *                                               (víc firem v servisu; null = pravidla nejsou zapnutá)
 *   GET  /v1/order-form.js?service=<slug>    → hotový formulář do <div id="jobi-objednavka">
 *                                               (vzhled a napojení na ceník: _shared/embedy.ts)
 *
 * Bez tokenu. Objednávka vznikne se zdrojem „formulář Jobi“ a číslem
 * JOBI-RRMMDD-XXXXXX; zaškrtnutý souhlas s podmínkami se uloží jako
 * elektronické odsouhlasení (čas, IP, prohlížeč) a vytiskne se na
 * zakázkovém listu. Zapíná se v Nastavení → API → Objednávky z webu
 * (service_settings.config.objednavky.formular) a potřebuje nárok
 * Jobi Webu `web_formulare` (doplněk ke Starteru, v ceně Business a
 * Enterprise) – ne API. Neexistující servis a vypnutý formulář
 * vracejí totéž, aby se nedaly hádat slugy.
 *
 * Ochrana: 10 objednávek za hodinu z jedné adresy, 60 za hodinu na servis,
 * skryté pole proti robotům.
 *
 * Potvrzení zákazníkovi e-mailem jen když si ho servis zapne
 * (config.objednavky.formular.potvrzeni). Má stejný limit na adresu a na
 * servis za den jako potvrzení rezervace (rezervace_potvrzeni_povol)
 * a neobsahuje volný text z formuláře – viz _shared/objednavkaMail.ts.
 */

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const json = (telo: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(telo), { status, headers: { ...cors, "Content-Type": "application/json; charset=utf-8", ...extra } });

/** Totéž odeslané znovu do deseti minut je opakovaný pokus, ne nová objednávka. */
const OKNO_OPAKOVANI_MS = 10 * 60 * 1000;
const LIMIT_NA_KLIENTA_HOD = 10;
const LIMIT_NA_SERVIS_HOD = 60;

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- tabulky nejsou v typech klienta
type Svc = SupabaseClient<any, any, any>;
type Servis = { id: string; nazev: string | null; nastaveni: NastaveniFormulare; companyData: Record<string, unknown> };

async function najdiServis(svc: Svc, slug: string): Promise<Servis | null | "vypadek"> {
  if (!slug) return null;
  const { data: servis, error: chybaServisu } = await svc.from("services").select("id, name, active").eq("public_slug", slug).maybeSingle();
  // Výpadek čtení není vypnutý formulář: zákazník má vědět, že to může zkusit znovu.
  if (chybaServisu) return "vypadek";
  if (!servis || servis.active === false) return null;
  const { data: narok, error: chybaNaroku } = await svc.rpc("has_entitlement", { p_service_id: servis.id, p_module: "web_formulare" });
  if (chybaNaroku) return "vypadek";
  if (narok !== true) return null;
  // Konec předplatného: formulář zmizí stejně jako u vypnutého modulu.
  const zamceni = await zamceniServisu(svc, servis.id as string);
  if (zamceni.zamceno) return zamceni.chyba ? "vypadek" : null;
  const { data: nast, error: chybaNastaveni } = await svc.from("service_settings").select("config").eq("service_id", servis.id).maybeSingle();
  if (chybaNastaveni) return "vypadek";
  const config = (nast?.config ?? {}) as Record<string, unknown>;
  const nastaveni = nastaveniFormulare((config.objednavky as Record<string, unknown> | undefined)?.formular);
  if (!nastaveni.zapnuto) return null;
  const firma = (config.companyData ?? {}) as Record<string, unknown>;
  const nazev = typeof firma.name === "string" && firma.name.trim() ? firma.name.trim() : (servis.name as string | null);
  return { id: servis.id as string, nazev, nastaveni, companyData: firma };
}

async function pocet(svc: Svc, klic: string): Promise<number> {
  const { data, error } = await svc.rpc("pocet_udalosti", { p_kanal: "order-form", p_klic: klic, p_minut: 60 });
  if (error) console.error("[public-order-form] počítadlo limitu selhalo:", error.message);
  return typeof data === "number" ? data : 0;
}

/**
 * Firma, která zakázku přijme (pravidla v Nastavení → Firmy). Stejná funkce
 * jako trigger při uložení objednávky; v náhledu bez telefonu, aby se přes
 * veřejný formulář nedalo zjišťovat, kdo je zákazníkem servisu.
 * null = servis pravidla nemá nebo ještě neplatí (beze změny).
 */
async function prijemce(svc: Svc, servis: Servis, vstup: { zarizeni: string; modelId: string | null; postou: boolean; telefon?: string | null; jmeno?: string | null }): Promise<Prijemce | null> {
  const { data, error } = await svc.rpc("firmy_pro_objednavku", {
    p_service: servis.id, p_branch: null, p_zarizeni: vstup.zarizeni, p_model_id: vstup.modelId,
    p_doprava: vstup.postou ? "Poštou" : "Osobně", p_telefon: vstup.telefon ?? null, p_jmeno: vstup.jmeno ?? null, p_firma: null,
  });
  if (error) { console.error("[public-order-form] firma podle pravidel:", error.code); return null; }
  const r = (Array.isArray(data) ? data[0] : data) as { pouzit?: boolean; firma_id?: string | null } | null;
  return r?.pouzit ? await udajePrijemce(svc, servis, r.firma_id ?? null) : null;
}

async function udajePrijemce(svc: Svc, servis: Servis, firmaId: string | null): Promise<Prijemce> {
  if (!firmaId) return prijemceZakazky(null, servis.companyData, servis.nazev);
  const { data } = await svc.from("firmy").select("nazev, ico, adresa_ulice, adresa_mesto, adresa_psc")
    .eq("service_id", servis.id).eq("id", firmaId).maybeSingle();
  return prijemceZakazky(data ?? null, servis.companyData, servis.nazev);
}

/**
 * Potvrzení zákazníkovi. Nesmí vyhodit výjimku: objednávka už je uložená
 * a spadlý poskytovatel e-mailu nesmí vrátit „nepodařilo se uložit“.
 */
async function potvrdZakaznikovi(svc: Svc, servis: Servis, email: string, o: ObjednavkaMail): Promise<void> {
  const key = Deno.env.get("RESEND_API_KEY")?.trim();
  if (!key) return;
  try {
    // Limit na adresu (napříč servisy) a na servis za den – formulář je veřejný,
    // jinak by šel použít k zahlcení cizí schránky. Při chybě počítadla se nepošle nic.
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(email.trim().toLowerCase()));
    const otisk = [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
    const { data: povoleni, error: chybaLimitu } = await svc.rpc("rezervace_potvrzeni_povol", { p_service_id: servis.id, p_adresa_otisk: otisk });
    if (chybaLimitu || (povoleni as { ok?: boolean } | null)?.ok !== true) {
      console.warn("[public-order-form] potvrzení vynecháno:", chybaLimitu ? chybaLimitu.code : (povoleni as { duvod?: string } | null)?.duvod);
      return;
    }
    const kontakt = kontaktZConfigu({ companyData: servis.companyData }, servis.nazev);
    const from = Deno.env.get("RESEND_FROM_EMAIL")?.trim() || "Jobi <onboarding@resend.dev>";
    const odp = await resendFetch({
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from, to: [email], reply_to: kontakt.email ?? undefined,
        subject: predmetPotvrzeniObjednavky(kontakt, o), html: mailPotvrzeniObjednavkyHtml(kontakt, o),
      }),
    }, { svc, serviceId: servis.id, druh: "objednavka_web" });
    if (!odp.ok) console.warn("[public-order-form] potvrzení odmítnuto", odp.status);
  } catch (e) {
    console.warn("[public-order-form] potvrzení se neposlalo", e instanceof Error ? e.name : "chyba");
  }
}

const JE_UUID_PARAM = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function embedSkript(slug: string): string {
  const adresy = adresyEmbedu(Deno.env.get("SUPABASE_URL") ?? "");
  return formularSkript(slug, adresy.formular, adresy.katalog);
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const url = new URL(req.url);
  const svc: Svc = createClient(Deno.env.get("SUPABASE_URL")!, tajnyKlic()!);

  if (req.method === "GET") {
    const slug = (url.searchParams.get("service")?.trim().toLowerCase() ?? "").slice(0, 80);
    if (url.pathname.endsWith("/embed.js")) {
      return new Response(embedSkript(slug), { headers: { ...cors, "Content-Type": "application/javascript; charset=utf-8", "Cache-Control": "public, max-age=60" } });
    }
    const servis = await najdiServis(svc, slug);
    if (servis === "vypadek") return json({ error: "Formulář se teď nepodařilo načíst. Zkuste to prosím za chvíli znovu." }, 503, { "Retry-After": "30" });
    if (!servis) return json({ error: "Formulář není k dispozici" }, 404);
    if (url.searchParams.get("firma") === "1") {
      const modelId = url.searchParams.get("model_id")?.trim() ?? "";
      const firma = await prijemce(svc, servis, {
        zarizeni: (url.searchParams.get("device") ?? "").slice(0, 200),
        modelId: JE_UUID_PARAM.test(modelId) ? modelId : null,
        postou: url.searchParams.get("handoff") === "postou",
      });
      return json({ firma }, 200, { "Cache-Control": "no-store" });
    }
    return json({ service: servis.nazev, uvod: servis.nastaveni.uvod, podminky: servis.nastaveni.podminkyUrl, akcent: servis.nastaveni.akcent }, 200, { "Cache-Control": "public, max-age=300" });
  }
  if (req.method !== "POST") return json({ error: "Podporováno je GET a POST" }, 405);

  let telo: Record<string, unknown>;
  try {
    const text = await req.text();
    if (text.length > 32 * 1024) return json({ error: "Příliš velký požadavek" }, 413);
    telo = JSON.parse(text);
  } catch {
    return json({ error: "Tělo musí být JSON" }, 400);
  }
  // Skryté pole vyplní jen robot – odpovíme jako by se povedlo, ať nezkouší dál.
  if (typeof telo.web === "string" && telo.web.trim()) return json({ ok: true, number: novyKodObjednavky() }, 201);

  const slug = (typeof telo.service === "string" ? telo.service.trim().toLowerCase() : "").slice(0, 80);
  const servis = await najdiServis(svc, slug);
  if (servis === "vypadek") return json({ error: "Formulář se teď nepodařilo načíst. Zkuste to prosím za chvíli znovu." }, 503, { "Retry-After": "30" });
  if (!servis) return json({ error: "Formulář není k dispozici" }, 404);

  const klic = await otiskKlienta(req);
  const prilis = () => json({ error: "Příliš mnoho objednávek, zkuste to prosím později." }, 429, { "Retry-After": "3600" });
  await svc.rpc("zapocitej_udalost", { p_kanal: "order-form", p_klic: klic });
  if (await pocet(svc, klic) > LIMIT_NA_KLIENTA_HOD) return prilis();

  const v = formularNaObjednavku(telo, {
    ip: klientskaIp(req),
    userAgent: req.headers.get("User-Agent") ?? "",
    podminkyUrl: servis.nastaveni.podminkyUrl,
  });
  if (typeof v === "string") return json({ error: v }, 400);

  // Odpověď se cestou ztratila a zákazník odeslal totéž znovu: dostane číslo
  // té první objednávky, druhá nevznikne. Jiné sériové číslo, model nebo oprava
  // = druhé zařízení, ne opakování.
  let stejna = svc.from("web_objednavky").select("externi_cislo").eq("service_id", servis.id).eq("zdroj", "formulář Jobi").eq("stav", "nova")
    .gte("created_at", new Date(Date.now() - OKNO_OPAKOVANI_MS).toISOString());
  for (const k of ["zakaznik_jmeno", "zakaznik_telefon", "zakaznik_email", "zarizeni", "popis_zavady", "doprava_tam", "adresa_zpet", "poznamka", "sn_imei", "model_id", "repair_id"]) {
    const h = v.hodnoty[k];
    stejna = typeof h === "string" ? stejna.eq(k, h) : stejna.is(k, null);
  }
  const { data: drivejsi } = await stejna.order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (drivejsi?.externi_cislo) return json({ ok: true, number: drivejsi.externi_cislo }, 201);

  // Limit celého servisu až po kontrole údajů: jedna adresa s nesmyslnými
  // požadavky nesmí zavřít formulář všem ostatním zákazníkům.
  await svc.rpc("zapocitej_udalost", { p_kanal: "order-form", p_klic: `servis:${servis.id}` });
  if (await pocet(svc, `servis:${servis.id}`) > LIMIT_NA_SERVIS_HOD) return prilis();

  // Model a oprava z ceníku jen tohoto servisu; cizí id se tiše vynechá.
  // Názvy (a cena) jdou do potvrzení zákazníkovi – jen u veřejných položek ceníku.
  const docasne = () => json({ error: "Objednávku se teď nepodařilo uložit. Zkuste to prosím za chvíli znovu." }, 503);
  const zCeniku: { model: string | null; oprava: string | null; cena: number | null } = { model: null, oprava: null, cena: null };
  for (const [klicSloupce, tabulka] of [["model_id", "device_models"], ["repair_id", "repairs"]] as const) {
    const id = v.hodnoty[klicSloupce];
    if (typeof id !== "string") continue;
    const { data, error: chybaCeniku } = await svc.from(tabulka).select(tabulka === "repairs" ? "id, name, price, public_visible" : "id, name, public_visible")
      .eq("service_id", servis.id).eq("id", id).maybeSingle();
    // Výpadek čtení není cizí id: objednávka by přišla o vybraný model nebo opravu.
    if (chybaCeniku) return docasne();
    if (!data) { delete v.hodnoty[klicSloupce]; continue; }
    const radek = data as { name?: unknown; price?: unknown; public_visible?: unknown };
    if (radek.public_visible !== true || typeof radek.name !== "string") continue;
    if (tabulka === "repairs") { zCeniku.oprava = radek.name; 
      if (typeof radek.price === "number") {
        // Zákazník vidí cenu s DPH, i když si servis vede ceník bez něj.
        const { data: dph, error: chybaDph } = await svc.from("services").select("vat_payer, default_vat_rate, prices_include_vat").eq("id", servis.id).maybeSingle();
        if (chybaDph) return docasne();
        zCeniku.cena = cenaSDphServisu([radek.price], (dph ?? {}) as { vat_payer?: boolean | null; default_vat_rate?: unknown; prices_include_vat?: boolean | null });
      }
    }
    else zCeniku.model = radek.name;
  }

  // Číslo je náhodné; srážka je nepravděpodobná, ale zkusí se ještě jednou.
  for (let pokus = 0; pokus < 2; pokus++) {
    const cislo = novyKodObjednavky();
    const { data: ulozena, error } = await svc.from("web_objednavky").insert({
      ...v.hodnoty,
      service_id: servis.id,
      externi_cislo: cislo,
      zdroj: "formulář Jobi",
      stav: "nova",
      souhlas: v.hodnoty.souhlas ? { ...(v.hodnoty.souhlas as Record<string, unknown>), id: `${cislo}-S` } : null,
    }).select("firma_id, firma_urcena").single();
    if (!error) {
      await zapisSouhlasySms(svc, servis.id, v.hodnoty.zakaznik_telefon, telo.sms_consent, cislo, klientskaIp(req), req.headers.get("User-Agent") ?? "");
      // Firmu určil trigger podle pravidel (víc firem v servisu); jinak se nic nevrací.
      const firma = ulozena?.firma_urcena ? await udajePrijemce(svc, servis, (ulozena.firma_id as string | null) ?? null) : null;
      const email = v.hodnoty.zakaznik_email;
      if (servis.nastaveni.potvrzeni && typeof email === "string" && email) {
        await potvrdZakaznikovi(svc, servis, email, { cislo, ...zCeniku, postou: v.hodnoty.doprava_tam === "Poštou" });
      }
      return json({ ok: true, number: cislo, ...(firma ? { firma } : {}) }, 201);
    }
    if (!/duplicate key|unique/i.test(error.message)) {
      console.error("[public-order-form] insert", error);
      break;
    }
  }
  return json({ error: "Objednávku se nepodařilo uložit" }, 500);
});

/**
 * Souhlasy se SMS z formuláře (`sms_consent: { druh: "<znění>" }`). Uloží se
 * jen oficiální znění, s dokladem: číslo objednávky, IP a prohlížeč.
 * Chyba objednávku nezruší – ta už je uložená.
 */
async function zapisSouhlasySms(
  svc: Svc, serviceId: string, telefonRaw: unknown, volba: unknown, cislo: string, ip: string | null, userAgent: string,
): Promise<void> {
  if (!volba || typeof volba !== "object" || typeof telefonRaw !== "string" || !telefonRaw.trim()) return;
  const telefon = normalizeE164(telefonRaw);
  if (!/^\+[0-9]{8,15}$/.test(telefon)) return;
  for (const druh of DRUHY_SOUHLASU) {
    const zneni = (volba as Record<string, unknown>)[druh];
    if (!jePlatneZneni(druh, zneni)) continue;
    const { error } = await svc.rpc("sms_souhlas_zapis", {
      p_service: serviceId, p_telefon: telefon, p_druh: druh, p_udelen: true,
      p_zpusob: "webova_objednavka", p_zneni: zneni,
      p_doklad: { objednavka: cislo, ip, user_agent: userAgent.slice(0, 300) },
    });
    if (error) console.error("[public-order-form] souhlas se SMS:", error.code);
  }
}
