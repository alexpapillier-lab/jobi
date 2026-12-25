import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { NAZEV_MODULU, modulProRozsah, otisk, PREFIX, type Rozsah } from "../_shared/tokeny.ts";
import { zkontrolujWebhook } from "../_shared/webhook.ts";
import { zamceniServisu, statusZamceni } from "../_shared/pristup.ts";
import {
  MAX_OBJEDNAVEK,
  MAX_PODPIS_BAJTU,
  MAX_TELO_BAJTU,
  STAV_API,
  lisiSe,
  slucSouhlas,
  typObrazku,
  type ObrazekPodpisu,
  type Souhlas,
  objednavkaProApi,
  overObjednavku,
  povoleneZmeny,
  type StavDb,
  type ReklamaceApi,
  type ZakazkaApi,
} from "../_shared/objednavky.ts";
import { tajnyKlic } from "../_shared/klice.ts";
import { denVPraze, prijemceProApi, prijemceUplny } from "../_shared/prijemceZakazky.ts";

/**
 * Objednávky oprav z webu servisu (formulář „Zaslat zařízení“, e-shop).
 *
 *   POST https://api.appjobi.com/v1/orders
 *   Authorization: Bearer jobi_…            (token se scope `orders`)
 *   { "orders": [{ "external_id": "SRV-2026-0123", "customer": {…}, "device": {…}, … }] }
 *     → upsert podle external_id (PATCH: mění se jen poslaná pole),
 *       změna stavu `status: in_transit | arrived | cancelled`, sledovací čísla.
 *     → 200 vše prošlo, 207 některé položky mají chybu (`errors`), 400 tělo.
 *
 *   GET https://api.appjobi.com/v1/orders?external_id=SRV-2026-0123
 *     → stav objednávky včetně čísla a stavu zakázky v Jobi; u servisu
 *       s víc firmami i `company` (kdo zakázku přijme – na zakázkový list).
 *
 *   GET https://api.appjobi.com/v1/orders?preview=company&device=…&shipping=…[&date=RRRR-MM-DD]
 *     → { company: { id, name, ico, dic, vat_payer, address, address_street,
 *       address_city, address_zip, register_entry, valid_on } | null } ještě
 *       před odesláním – aby web ukázal ke smlouvě správnou firmu (pravidla
 *       v Nastavení → Firmy, migrace 20270115100000). null = servis pravidla
 *       nemá. `id` je „main“ (hlavní firma) nebo id firmy; web ho po podpisu
 *       pošle zpět jako `consent.company_id`. Platí firma, kterou zákazník
 *       podepsal; když se liší od pravidel ke dni souhlasu, objednávka se
 *       uloží na odsouhlasenou firmu a odpověď nese `warnings` (trigger
 *       web_objednavky_firma, sloupec firma_neshoda, migrace 20270202100000).
 *       Údaje respektují pobočku stejně jako doklady tištěné z jobi.
 *
 * Proč samostatná funkce a ne další sekce api-write: potřebuje GET (api-write
 * je jen POST a Worker GET cachuje – tady nesmí, odpověď závisí na tokenu),
 * má vlastní limit a vlastní tvar odpovědi po položkách s výsledkem
 * created/updated/unchanged. Ověření tokenu je stejné jako v api-write:
 * otisk tokenu, odvolaný = neplatný, vypnutý servis = neplatný, rozsah
 * a nárok na modul (orders → api_catalog).
 *
 * Idempotence: external_id je v servisu unikátní, takže opakované odeslání
 * téže objednávky ji jen aktualizuje (výsledek „unchanged“, když se nic
 * nezměnilo). Hlavička Idempotency-Key tu proto není potřeba.
 *
 * Limit 60 požadavků za minutu na token (GET i POST), nejvýš 50 objednávek
 * v jednom požadavku a 512 kB těla.
 *
 * Elektronické odsouhlasení zakázkového listu (`consent`) se uloží do
 * web_objednavky.souhlas; obrázek podpisu (data URL nebo https odkaz, max
 * 200 kB) se nahraje do bucketu diagnostic-photos pod <service_id>/objednavky/
 * – čtou ho jen členové servisu přes podepsaný odkaz (docs/BEZPECNOST_FOTKY.md).
 * Při převodu na zakázku se souhlas zkopíruje do tickets.intake_consent.
 *
 * Dokumentace: docs/API_OBJEDNAVKY.md, docs/api/openapi.yaml.
 * Logika položek: _shared/objednavky.ts (testy src/lib/objednavky.test.ts).
 */

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Expose-Headers": "retry-after",
};

const json = (telo: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(telo), {
    status,
    headers: { ...cors, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...extra },
  });

const LIMIT_ZA_MINUTU = 60;
const BUCKET = "diagnostic-photos";
const ROZSAH: Rozsah = "orders";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- tabulky nejsou v typech klienta
type Svc = SupabaseClient<any, any, any>;

/** Sloupce s daty objednávky, které obnova (reopen) bez hodnoty v položce smaže. */
const OBNOVA_MAZE = ["zakaznik_jmeno", "zakaznik_telefon", "zakaznik_email", "zakaznik_firma", "zakaznik_ico", "zakaznik_dic", "zakaznik_ulice", "zakaznik_mesto", "zakaznik_psc", "zarizeni", "model_id", "sn_imei", "heslo_zarizeni", "prislusenstvi", "popis_zavady", "pozadovana_oprava", "repair_id", "doprava_tam", "doprava_zpet", "vydejni_misto", "adresa_zpet", "sledovaci_cisla", "souhlas", "poznamka", "data"];
const SLOUPCE = "firma_id, firma_urcena, firma_neshoda, id, service_id, branch_id, externi_cislo, zdroj, stav, zakaznik_jmeno, zakaznik_telefon, zakaznik_email, zakaznik_firma, zakaznik_ico, zakaznik_dic, zakaznik_ulice, zakaznik_mesto, zakaznik_psc, zarizeni, model_id, sn_imei, heslo_zarizeni, prislusenstvi, popis_zavady, pozadovana_oprava, repair_id, doprava_tam, doprava_zpet, vydejni_misto, adresa_zpet, sledovaci_cisla, souhlas, poznamka, data, ticket_id, claim_id, created_at, updated_at, dorazilo_at, prevedeno_at";

const JE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Kdo zakázku přijme: firma z pravidel, null = hlavní firma (Údaje firmy).
 * Pobočka se promítne stejně jako na dokladech z aplikace (adresa provozovny,
 * případně vlastní subjekt pobočky u hlavní firmy). `den` = den, ke kterému
 * byla firma určena (jen u náhledu).
 */
async function firmaProApi(svc: Svc, sid: string, firmaId: string | null, pobockaId: string | null, den: string | null = null) {
  const [{ data: nast }, { data: servis }, firma, pobocka] = await Promise.all([
    svc.from("service_settings").select("config").eq("service_id", sid).maybeSingle(),
    svc.from("services").select("name, vat_payer").eq("id", sid).maybeSingle(),
    firmaId
      ? svc.from("firmy").select("id, nazev, ico, dic, adresa_ulice, adresa_mesto, adresa_psc, zapis_rejstrik, platce_dph").eq("service_id", sid).eq("id", firmaId).maybeSingle().then((r) => r.data)
      : Promise.resolve(null),
    pobockaId
      ? svc.from("branches").select("company_name, ico, dic, address_street, address_city, address_zip").eq("service_id", sid).eq("id", pobockaId).maybeSingle().then((r) => r.data)
      : Promise.resolve(null),
  ]);
  // Firma zakázky, kterou se nepodařilo načíst, nesmí potichu spadnout na hlavní firmu.
  if (firmaId && !firma) throw new Error("firma zakázky se nenačetla");
  const config = (nast?.config ?? {}) as Record<string, unknown>;
  const s = (servis ?? {}) as { name?: string | null; vat_payer?: boolean | null };
  return prijemceProApi(prijemceUplny(firma, (config.companyData ?? {}) as Record<string, unknown>, { nazevServisu: s.name ?? null, pobocka, servisPlatce: s.vat_payer !== false }), den);
}

/** Reklamace, na kterou servis objednávku převedl (místo zakázky). */
async function reklamace(svc: Svc, claimId: string | null): Promise<ReklamaceApi> {
  if (!claimId) return null;
  const { data, error } = await svc.from("warranty_claims").select("code").eq("id", claimId).maybeSingle();
  if (error) console.error("[api-orders] reklamace:", error.message);
  return data ? { code: (data as { code: string | null }).code ?? null } : null;
}

async function zakazka(svc: Svc, ticketId: string | null): Promise<ZakazkaApi> {
  if (!ticketId) return null;
  const { data, error } = await svc.rpc("web_objednavka_zakazka_json", { p_ticket_id: ticketId });
  if (error) console.error("[api-orders] zakázka:", error.message);
  return (data as ZakazkaApi) ?? null;
}

/**
 * Nahraje obrázek podpisu objednávky. Odkaz se stáhne ze serveru – proto
 * stejná kontrola adresy jako u webhooku (jen https, žádná vnitřní síť,
 * bez přesměrování) a strop velikosti. Vrací identifikátor (veřejný tvar
 * URL, bucket je soukromý) nebo text chyby.
 */
async function nahrajPodpis(svc: Svc, sid: string, objednavkaId: string, podpis: ObrazekPodpisu): Promise<{ url: string } | { chyba: string }> {
  let bajty: Uint8Array;
  if (podpis.typ === "data") {
    bajty = podpis.bajty;
  } else {
    const kontrola = zkontrolujWebhook(podpis.url);
    if (!kontrola.ok) return { chyba: `signature_image: ${kontrola.duvod}` };
    try {
      const r = await fetch(kontrola.url, { redirect: "error", signal: AbortSignal.timeout(10_000), headers: { "User-Agent": "Jobi-Api/1" } });
      if (!r.ok) return { chyba: `signature_image: odkaz vrátil HTTP ${r.status}` };
      if (Number(r.headers.get("Content-Length") ?? "0") > MAX_PODPIS_BAJTU) return { chyba: "signature_image je větší než 200 kB" };
      const buf = new Uint8Array(await r.arrayBuffer());
      if (buf.length > MAX_PODPIS_BAJTU) return { chyba: "signature_image je větší než 200 kB" };
      bajty = buf;
    } catch (e) {
      return { chyba: `signature_image se nepodařilo stáhnout (${e instanceof Error ? e.message.slice(0, 80) : "chyba"})` };
    }
  }
  const mime = typObrazku(bajty);
  if (!mime) return { chyba: "signature_image musí být PNG nebo JPEG" };
  const cesta = `${sid}/objednavky/${objednavkaId}-${Date.now()}.${mime === "image/png" ? "png" : "jpg"}`;
  const { error } = await svc.storage.from(BUCKET).upload(cesta, bajty, { contentType: mime, cacheControl: "31536000", upsert: false });
  if (error) {
    console.error("[api-orders] podpis:", error.message);
    return { chyba: "podpis se nepodařilo uložit" };
  }
  return { url: svc.storage.from(BUCKET).getPublicUrl(cesta).data.publicUrl };
}

/**
 * Souhlas k zápisu: sloučí se s uloženým (stejné ID = stejný souhlas,
 * obrázek se nenahrává znovu). Vrací, jestli je potřeba nahrát podpis.
 */
function pripravSouhlas(hodnoty: Record<string, unknown>, ulozeny: unknown, podpis: ObrazekPodpisu | undefined): ObrazekPodpisu | undefined {
  if (!("souhlas" in hodnoty) || hodnoty.souhlas === null) return undefined;
  const { souhlas, stejny } = slucSouhlas(ulozeny, hodnoty.souhlas as Souhlas);
  hodnoty.souhlas = souhlas;
  return podpis && !(stejny && souhlas.signature_url) ? podpis : undefined;
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST" && req.method !== "GET") return json({ error: "Podporováno je GET a POST" }, 405);

  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!token.startsWith(PREFIX)) {
    return json({ error: "Chybí token. Posílá se jako Authorization: Bearer jobi_…" }, 401);
  }

  const svc: Svc = createClient(Deno.env.get("SUPABASE_URL")!, tajnyKlic()!);

  const { data: zaznam, error: chybaZaznamu } = await svc
    .from("api_tokens")
    .select("id, service_id, name, scopes, revoked_at")
    .eq("token_hash", await otisk(token))
    .maybeSingle();
  // Neplatný, odvolaný i token vypnutého servisu vracejí totéž.
  // Výpadek databáze není neplatný token – napojení by se kvůli němu odpojilo.
  const docasne = () => json({ error: "Token se teď nepodařilo ověřit, zkuste to za chvíli znovu" }, 503, { "Retry-After": "30" });
  if (chybaZaznamu) return docasne();
  if (!zaznam || zaznam.revoked_at) return json({ error: "Neplatný token" }, 401);
  const { data: servis, error: chybaServisu } = await svc.from("services").select("active").eq("id", zaznam.service_id).maybeSingle();
  if (chybaServisu) return docasne();
  if (servis && (servis as { active?: boolean }).active === false) return json({ error: "Neplatný token" }, 401);
  const zamceni = await zamceniServisu(svc, zaznam.service_id);
  if (zamceni.zamceno) return json({ error: zamceni.duvod }, statusZamceni(zamceni));

  if (!((zaznam.scopes ?? []) as string[]).includes(ROZSAH)) return json({ error: `Token nemá rozsah ${ROZSAH}` }, 403);
  const modul = modulProRozsah(ROZSAH);
  const { data: maNarok, error: chybaNaroku } = await svc.rpc("has_entitlement", { p_service_id: zaznam.service_id, p_module: modul });
  if (chybaNaroku) return docasne();
  if (maNarok !== true) return json({ error: `${NAZEV_MODULU[modul]} není pro tento servis aktivní.` }, 403);

  // Limit i pro chybné požadavky – jinak by se dalo zkoušet donekonečna.
  const { data: pocet, error: chybaLimitu } = await svc.rpc("zapocitej_udalost", { p_kanal: "api-orders", p_klic: zaznam.id });
  if (chybaLimitu) console.error("[api-orders] počítadlo limitu:", chybaLimitu.message);
  if (typeof pocet === "number" && pocet > LIMIT_ZA_MINUTU) {
    return json({ error: `Překročen limit ${LIMIT_ZA_MINUTU} požadavků za minutu` }, 429, { "Retry-After": "60" });
  }

  const sid = zaznam.service_id as string;
  const { error: chybaTokenu } = await svc.from("api_tokens").update({ last_used_at: new Date().toISOString() }).eq("id", zaznam.id);
  if (chybaTokenu) console.error("[api-orders] last_used_at:", chybaTokenu.message);

  // ── GET: stav jedné objednávky ────────────────────────────────────────────
  if (req.method === "GET") {
    const q = new URL(req.url).searchParams;
    if (q.get("preview") === "company") {
      const t = (k: string, max: number) => (q.get(k) ?? "").trim().slice(0, max) || null;
      const id = (k: string) => { const v = t(k, 36); return v && JE_UUID.test(v) ? v.toLowerCase() : null; };
      // Den, ke kterému se pravidla vyhodnotí (pražský); bez něj dnešek.
      const denVstup = t("date", 10);
      if (denVstup && (!/^\d{4}-\d{2}-\d{2}$/.test(denVstup) || Number.isNaN(Date.parse(`${denVstup}T12:00:00Z`)))) {
        return json({ error: "date musí být den ve tvaru RRRR-MM-DD" }, 400);
      }
      const den = denVstup ?? denVPraze();
      // Cizí nebo neexistující pobočka se nebere (stejně jako v POST).
      let pobockaId = id("branch_id");
      if (pobockaId) {
        const { data: b } = await svc.from("branches").select("id").eq("service_id", sid).eq("id", pobockaId).maybeSingle();
        if (!b) return json({ error: `branch_id ${pobockaId} v tomhle servisu není` }, 400);
        pobockaId = (b as { id: string }).id;
      }
      const { data, error } = await svc.rpc("firmy_pro_objednavku", {
        p_service: sid, p_branch: pobockaId, p_zarizeni: t("device", 200), p_model_id: id("model_id"),
        p_doprava: t("shipping", 100), p_telefon: t("phone", 40), p_jmeno: t("name", 200), p_firma: t("company", 200),
        p_den: den,
      });
      if (error) {
        console.error("[api-orders] preview company:", error.message);
        return json({ error: "Firmu se nepodařilo určit" }, 500);
      }
      const r = (Array.isArray(data) ? data[0] : data) as { pouzit?: boolean; firma_id?: string | null } | null;
      try {
        if (r?.pouzit) return json({ company: await firmaProApi(svc, sid, r.firma_id ?? null, pobockaId, den) });
        // Pravidla zapnutá, ale ten den ještě neplatí: zakázku přijímá hlavní
        // firma. Servis bez pravidel (nebo s vypnutými) dostane null jako dosud.
        const { data: nast } = await svc.from("firmy_prirazeni").select("zapnuto").eq("service_id", sid).maybeSingle();
        return json({ company: (nast as { zapnuto?: boolean } | null)?.zapnuto ? await firmaProApi(svc, sid, null, pobockaId, den) : null });
      } catch (e) {
        console.error("[api-orders] preview company:", e instanceof Error ? e.message : e);
        return json({ error: "Firmu se nepodařilo určit" }, 500);
      }
    }
    const ext = (q.get("external_id") ?? "").trim();
    if (!ext) return json({ error: "Chybí parametr external_id" }, 400);
    if (ext.length > 100) return json({ error: "external_id je delší než 100 znaků" }, 400);
    const { data: o, error } = await svc.from("web_objednavky").select(SLOUPCE).eq("service_id", sid).eq("externi_cislo", ext).maybeSingle();
    if (error) {
      console.error("[api-orders] GET:", error.message);
      return json({ error: "Objednávku se nepodařilo načíst" }, 500);
    }
    if (!o) return json({ error: "Objednávka neexistuje" }, 404);
    const r = o as { ticket_id: string | null; claim_id: string | null; firma_id: string | null; firma_urcena: boolean | null; branch_id: string | null };
    const zt = await zakazka(svc, r.ticket_id);
    // Firma: po převodu ta ze zakázky (servis ji mohl změnit), jinak z pravidel.
    // Servis bez pravidel klíč `company` nemá – odpověď beze změny.
    let company: Awaited<ReturnType<typeof firmaProApi>> | undefined;
    try {
      // Servis se zapnutými pravidly dostane firmu vždy – i hlavní (objednávka
      // odsouhlasená dřív, než pravidla začala platit), stejně jako v náhledu.
      const maPravidla = async () => {
        const { data: nast } = await svc.from("firmy_prirazeni").select("zapnuto").eq("service_id", sid).maybeSingle();
        return (nast as { zapnuto?: boolean } | null)?.zapnuto === true;
      };
      if (r.ticket_id) {
        const { data: t } = await svc.from("tickets").select("firma_id, branch_id").eq("id", r.ticket_id).maybeSingle();
        if (t?.firma_id || r.firma_urcena || await maPravidla()) company = await firmaProApi(svc, sid, (t?.firma_id as string | null) ?? null, (t?.branch_id as string | null) ?? r.branch_id);
      } else if (r.firma_urcena || await maPravidla()) {
        company = await firmaProApi(svc, sid, r.firma_id, r.branch_id);
      }
    } catch (e) {
      console.error("[api-orders] GET company:", e instanceof Error ? e.message : e);
      return json({ error: "Firmu objednávky se nepodařilo načíst" }, 500);
    }
    return json({ order: { ...objednavkaProApi(o as never, zt, await reklamace(svc, r.claim_id)), ...(company ? { company } : {}) } });
  }

  // ── POST: upsert objednávek ───────────────────────────────────────────────
  const delka = Number(req.headers.get("Content-Length") ?? "0");
  if (delka > MAX_TELO_BAJTU) return json({ error: `Tělo je větší než ${MAX_TELO_BAJTU / 1024} kB` }, 413);
  const surove = await req.text();
  if (new TextEncoder().encode(surove).length > MAX_TELO_BAJTU) return json({ error: `Tělo je větší než ${MAX_TELO_BAJTU / 1024} kB` }, 413);
  let telo: unknown;
  try {
    telo = JSON.parse(surove);
  } catch {
    return json({ error: "Tělo není platný JSON" }, 400);
  }
  const polozky = telo && typeof telo === "object" ? (telo as { orders?: unknown }).orders : undefined;
  if (!Array.isArray(polozky) || polozky.length === 0) return json({ error: "Tělo musí obsahovat neprázdné pole orders" }, 400);
  if (polozky.length > MAX_OBJEDNAVEK) return json({ error: `Nejvýš ${MAX_OBJEDNAVEK} objednávek v jednom požadavku` }, 400);

  // Vazby se přijmou jen na záznamy tohoto servisu – načtou se najednou.
  const idsZ = (klic: string, sekce?: string) =>
    polozky.flatMap((p) => {
      const o = (p && typeof p === "object" ? (sekce ? (p as Record<string, unknown>)[sekce] : p) : null) as Record<string, unknown> | null;
      const v = o && typeof o === "object" ? o[klic] : null;
      return typeof v === "string" ? [v.toLowerCase()] : [];
    });
  const vlastni = async (tabulka: string, ids: string[]) => {
    const unikatni = [...new Set(ids)].filter((x) => /^[0-9a-f-]{36}$/.test(x));
    if (unikatni.length === 0) return new Set<string>();
    const { data, error } = await svc.from(tabulka).select("id").eq("service_id", sid).in("id", unikatni);
    // Neověřeno není „neexistuje“: objednávka by se uložila bez pobočky a modelu.
    if (error) { console.error("[api-orders] ověření vazeb:", tabulka, error.message); return null; }
    return new Set(((data ?? []) as { id: string }[]).map((x) => x.id));
  };
  const [pobocky, modely, opravy] = await Promise.all([
    vlastni("branches", idsZ("branch_id")),
    vlastni("device_models", idsZ("model_id", "device")),
    vlastni("repairs", idsZ("repair_id")),
  ]);
  if (!pobocky || !modely || !opravy) return json({ error: "Údaje se teď nepodařilo ověřit, nic se neuložilo. Pošlete požadavek znovu." }, 503, { "Retry-After": "5" });

  const vysledky: { index: number; external_id: string; result: "created" | "updated" | "unchanged"; status: string; ticket_code: string | null }[] = [];
  const chyby: string[] = [];
  // Objednávka je uložená, ale servis by o tom měl vědět (neshoda firmy).
  const varovani: string[] = [];
  /** Zákazník odsouhlasil list jiné firmy, než určují pravidla – nově zapsaná neshoda. */
  const varujONeshode = (prefix: string, pred: unknown, po: unknown) => {
    if (!po || typeof po !== "object" || JSON.stringify(pred ?? null) === JSON.stringify(po)) return;
    const n = po as { podle_pravidel?: string; den?: string; zdroj?: string };
    const zListu = n.zdroj === "tisteny_list";
    varovani.push(`${prefix}: ${zListu ? "data.tisteny_list.company_id" : "consent.company_id"}: zákazník ${zListu ? "má vytištěný" : "odsouhlasil"} zakázkový list jiné firmy, než kterou pravidla servisu určují k ${n.den ?? "dni souhlasu"} (podle pravidel „${n.podle_pravidel ?? "?"}“). Objednávka je uložená na firmu, kterou zákazník ${zListu ? "má na listu" : "odsouhlasil"}; servis rozdíl uvidí u objednávky.`);
  };
  const videna = new Set<string>();

  for (const [i, vstup] of polozky.entries()) {
    const prefix = `orders[${i}]`;
    const ov = overObjednavku(vstup, prefix);
    if (!ov.ok) { chyby.push(ov.chyba); continue; }
    const p = ov.polozka;
    if (videna.has(p.externiCislo)) { chyby.push(`${prefix}: external_id ${p.externiCislo} je v požadavku dvakrát`); continue; }
    videna.add(p.externiCislo);

    for (const [klic, mnozina] of [["branch_id", pobocky], ["model_id", modely], ["repair_id", opravy]] as const) {
      const v = p.hodnoty[klic];
      if (typeof v === "string" && !mnozina.has(v)) {
        chyby.push(`${prefix}: ${klic} ${v} v tomhle servisu není – vynecháno`);
        delete p.hodnoty[klic];
      }
    }

    const { data: stavajici, error: chybaCteni } = await svc.from("web_objednavky").select(SLOUPCE).eq("service_id", sid).eq("externi_cislo", p.externiCislo).maybeSingle();
    if (chybaCteni) { chyby.push(`${prefix}: ${chybaCteni.message}`); continue; }

    /** Po zápisu: nahrát podpis a doplnit jeho odkaz do souhlasu. Chyba podpisu = chyba položky, zbytek zůstává uložený. */
    const doplnPodpis = async (objednavkaId: string, podpis: ObrazekPodpisu | undefined, souhlas: unknown) => {
      if (!podpis || !souhlas) return;
      const v = await nahrajPodpis(svc, sid, objednavkaId, podpis);
      if ("chyba" in v) { chyby.push(`${prefix}: consent.${v.chyba}`); return; }
      const { error } = await svc.from("web_objednavky").update({ souhlas: { ...(souhlas as Souhlas), signature_url: v.url } }).eq("id", objednavkaId);
      if (error) chyby.push(`${prefix}: consent: ${error.message}`);
    };

    if (!stavajici) {
      const stav: StavDb = p.stav ?? "nova";
      const noveId = crypto.randomUUID();
      const hodnotyNove = { ...p.hodnoty };
      const podpisNove = pripravSouhlas(hodnotyNove, null, p.podpis);
      const radek = {
        ...hodnotyNove,
        id: noveId,
        service_id: sid,
        externi_cislo: p.externiCislo,
        zdroj: (p.hodnoty.zdroj as string | null) ?? zaznam.name ?? "api",
        stav,
        token_id: zaznam.id,
        ...(stav === "dorazilo" ? { dorazilo_at: new Date().toISOString() } : {}),
      };
      const { data: vlozeno, error } = await svc.from("web_objednavky").insert(radek).select("firma_neshoda").maybeSingle();
      if (!error) {
        varujONeshode(prefix, null, (vlozeno as { firma_neshoda?: unknown } | null)?.firma_neshoda);
        await doplnPodpis(noveId, podpisNove, hodnotyNove.souhlas);
        vysledky.push({ index: i, external_id: p.externiCislo, result: "created", status: STAV_API[stav], ticket_code: null });
        continue;
      }
      // Souběžné odeslání téže objednávky: druhý insert narazí na unikátní
      // klíč – pak je to obyčejná aktualizace, ne chyba.
      if (!/duplicate key|unique/i.test(error.message)) { chyby.push(`${prefix}: ${error.message}`); continue; }
    }

    const { data: aktualni } = stavajici
      ? { data: stavajici }
      : await svc.from("web_objednavky").select(SLOUPCE).eq("service_id", sid).eq("externi_cislo", p.externiCislo).maybeSingle();
    if (!aktualni) { chyby.push(`${prefix}: objednávku se nepodařilo uložit`); continue; }
    const a = aktualni as Record<string, unknown> & { id: string; stav: string; ticket_id: string | null; claim_id: string | null };

    const z = povoleneZmeny(a.stav, p);
    if (z.chyba) { chyby.push(`${prefix}: ${z.chyba}`); continue; }
    const zmena: Record<string, unknown> = { ...z.hodnoty };
    // Souhlas jen u otevřené objednávky (povoleneZmeny ho jinak vypustí).
    // Obnova nahrazuje celý záznam – starý (třeba testovací) souhlas se neslučuje.
    const podpis = pripravSouhlas(zmena, z.obnovena ? null : a.souhlas, p.podpis);
    if (z.stav && z.stav !== a.stav && a.stav !== "prevedeno") {
      zmena.stav = z.stav;
      if (z.stav === "dorazilo" && (!a.dorazilo_at || z.obnovena)) zmena.dorazilo_at = new Date().toISOString();
    }
    // Obnovu zrušené nepustit, kdyby z ní mezitím vznikla zakázka nebo reklamace.
    if (z.obnovena && (a.ticket_id || a.claim_id)) { chyby.push(`${prefix}: objednávka už je zakázka – obnovit ji nejde`); continue; }
    /* Obnova nahrazuje záznam celý: web může stejné číslo přidělit jiné
       objednávce (staré zkoušky smazané na webu), takže co v položce není,
       se smaže – jinak by u skutečného zákazníka zůstal třeba testovací
       souhlas s podpisem. */
    if (z.obnovena) {
      // sledovaci_cisla a data jsou NOT NULL – prázdné pole / objekt.
      for (const k of OBNOVA_MAZE) if (!(k in zmena)) zmena[k] = k === "sledovaci_cisla" ? [] : k === "data" ? {} : null;
    }
    const zt = await zakazka(svc, a.ticket_id);
    // Kód v Jobi: zakázka, nebo reklamace, když se objednávka převedla na ni.
    const kod = zt?.code ?? (await reklamace(svc, a.claim_id))?.code ?? null;
    if (!lisiSe(a, zmena) && !podpis) {
      vysledky.push({ index: i, external_id: p.externiCislo, result: "unchanged", status: STAV_API[a.stav as StavDb] ?? a.stav, ticket_code: kod });
      continue;
    }
    // Stav se mění jen u objednávky, která je pořád v tom stavu, jak jsme ji
    // přečetli – servis ji mohl mezitím převést na zakázku.
    const { data: zmeneno, error } = await svc.from("web_objednavky").update(zmena).eq("id", a.id).eq("stav", a.stav).select("stav, firma_neshoda");
    if (error) { chyby.push(`${prefix}: ${error.message}`); continue; }
    if (!zmeneno || zmeneno.length === 0) { chyby.push(`${prefix}: objednávku mezitím změnil servis, pošlete ji znovu`); continue; }
    varujONeshode(prefix, a.firma_neshoda, (zmeneno[0] as { firma_neshoda?: unknown }).firma_neshoda);
    await doplnPodpis(a.id, podpis, zmena.souhlas);
    const novy = (zmeneno[0] as { stav: string }).stav as StavDb;
    vysledky.push({ index: i, external_id: p.externiCislo, result: "updated", status: STAV_API[novy] ?? novy, ticket_code: kod });
  }

  const odpoved = { ok: chyby.length === 0, orders: vysledky, ...(chyby.length ? { errors: chyby } : {}), ...(varovani.length ? { warnings: varovani } : {}) };
  return json(odpoved, chyby.length ? 207 : 200);
});
