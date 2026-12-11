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
 */

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const json = (telo: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(telo), { status, headers: { ...cors, "Content-Type": "application/json; charset=utf-8", ...extra } });

const LIMIT_NA_KLIENTA_HOD = 10;
const LIMIT_NA_SERVIS_HOD = 60;

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- tabulky nejsou v typech klienta
type Svc = SupabaseClient<any, any, any>;
type Servis = { id: string; nazev: string | null; nastaveni: NastaveniFormulare; companyData: Record<string, unknown> };

async function najdiServis(svc: Svc, slug: string): Promise<Servis | null> {
  if (!slug) return null;
  const { data: servis } = await svc.from("services").select("id, name, active").eq("public_slug", slug).maybeSingle();
  if (!servis || servis.active === false) return null;
  const { data: narok } = await svc.rpc("has_entitlement", { p_service_id: servis.id, p_module: "web_formulare" });
  if (narok !== true) return null;
  // Konec předplatného: formulář zmizí stejně jako u vypnutého modulu.
  if ((await zamceniServisu(svc, servis.id as string)).zamceno) return null;
  const { data: nast } = await svc.from("service_settings").select("config").eq("service_id", servis.id).maybeSingle();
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
  if (!servis) return json({ error: "Formulář není k dispozici" }, 404);

  const klic = await otiskKlienta(req);
  await Promise.all([
    svc.rpc("zapocitej_udalost", { p_kanal: "order-form", p_klic: klic }),
    svc.rpc("zapocitej_udalost", { p_kanal: "order-form", p_klic: `servis:${servis.id}` }),
  ]);
  const [zaKlic, zaServis] = await Promise.all([pocet(svc, klic), pocet(svc, `servis:${servis.id}`)]);
  if (zaKlic > LIMIT_NA_KLIENTA_HOD || zaServis > LIMIT_NA_SERVIS_HOD) {
    return json({ error: "Příliš mnoho objednávek, zkuste to prosím později." }, 429, { "Retry-After": "3600" });
  }

  const v = formularNaObjednavku(telo, {
    ip: klientskaIp(req),
    userAgent: req.headers.get("User-Agent") ?? "",
    podminkyUrl: servis.nastaveni.podminkyUrl,
  });
  if (typeof v === "string") return json({ error: v }, 400);

  // Model a oprava z ceníku jen tohoto servisu; cizí id se tiše vynechá.
  for (const [klicSloupce, tabulka] of [["model_id", "device_models"], ["repair_id", "repairs"]] as const) {
    const id = v.hodnoty[klicSloupce];
    if (typeof id !== "string") continue;
    const { data } = await svc.from(tabulka).select("id").eq("service_id", servis.id).eq("id", id).maybeSingle();
    if (!data) delete v.hodnoty[klicSloupce];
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
