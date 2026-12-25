import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { cenaZakazky } from "../_shared/penize.ts";
import {
  castiVPasmu,
  hodnotniZakaznici,
  jeCasOdeslat,
  jeStornoStav,
  nastaveniReportuZConfigu,
  nazevSouboru,
  obdobiReportu,
  pravidelniZakaznici,
  pulnocVPasmu,
  rozsahDatCesky,
  type NastaveniReportu,
  type ObdobiReportu,
  type ZakazkaProZebricek,
} from "../_shared/statistikyReport.ts";
import { dphZeServisu } from "../_shared/statistikyDph.ts";
import {
  emailReportu,
  sestavDataReportu,
  type ClenSurovy,
  type DilSurovy,
  type DobaSurova,
  type KpiSurove,
  type OtevrenaZakazka,
  type ReportData,
  type StavServisu,
} from "../_shared/statistikyEmail.ts";
import type { RadekPostrehu } from "../_shared/statistikyPostrehy.ts";
import { vykresliReportPdf, type Pisma } from "./pdf.ts";
import { resendFetch, type PojistkaEmailu } from "../_shared/resend.ts";
import { zamceniServisu, statusZamceni, mfaChybi } from "../_shared/pristup.ts";
import { verejnyKlic, tajnyKlic } from "../_shared/klice.ts";

/**
 * Report statistik e-mailem (PDF v příloze).
 *
 * Dva vstupy:
 *   1) pg_cron každou hodinu: `{ secret, mode: "scheduled" }` – projde servisy
 *      se zapnutým reportem, a kde je 1. v měsíci / pondělí po nastavené
 *      hodině a za to období ještě nic neodešlo, pošle report za minulé
 *      období. Tajemství žije ve Vaultu (statistiky_report_cron_secret).
 *   2) aplikace (majitel/správce servisu, token v hlavičce):
 *      `{ service_id, mode: "test" | "now" | "preview", obdobi?: "predchozi" | "aktualni" }`
 *        test    – pošle report jen na e-mail volajícího,
 *        now     – pošle na nastavené příjemce,
 *        preview – vrátí PDF v base64 bez odeslání (ukázka v Nastavení).
 *
 * Čísla jsou z týchž databázových funkcí jako stránka Statistiky
 * (statistiky_prehled, statistiky_podrobnosti, statistiky_clenove) a DPH
 * i „Co se změnilo“ počítá týž kód jako stránka (_shared/statistikyDph.ts,
 * _shared/statistikyPostrehy.ts) – co je v e-mailu, sedí s tím, co majitel
 * vidí v aplikaci za stejné období. Obsah e-mailu skládá
 * _shared/statistikyEmail.ts. Zákazníci (jen v PDF) se počítají tady ze
 * zakázek (funkce žebříček zákazníků nemá).
 */

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// Bez vygenerovaných typů databáze; klient pod service_role sahá na
// tabulky i RPC, které v typech stejně nejsou.
// deno-lint-ignore no-explicit-any
type Svc = SupabaseClient<any, any, any>;

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const svc: Svc = createClient(supabaseUrl, tajnyKlic()!);

  try {
    const body = await req.json().catch(() => ({} as Record<string, unknown>));
    const ted = new Date();

    // --- plánovaný běh z cronu -------------------------------------------------
    if (typeof body.secret === "string" && body.secret) {
      if (!(await overitTajemstvi(svc, body.secret))) return json({ error: "Unauthorized" }, 401);
      const vysledek = await planovanyBeh(svc, ted, body.dryRun === true);
      return json({ ok: true, ...vysledek });
    }

    // --- ruční volání z aplikace ---------------------------------------------------
    const user = await prihlasenyUzivatel(req, supabaseUrl);
    if (!user) return json({ error: "Unauthorized" }, 401);
    const serviceId = typeof body.service_id === "string" ? body.service_id : "";
    const mode = body.mode === "test" || body.mode === "now" || body.mode === "preview" ? body.mode : null;
    if (!serviceId || !mode) return json({ error: "Chybí service_id nebo mode (test | now | preview)." }, 400);

    if (!(await jeSpravce(svc, serviceId, user.id))) {
      return json({ error: "Report statistik může posílat jen majitel nebo správce servisu." }, 403);
    }
    if (mode !== "preview") {
      const zamceni = await zamceniServisu(svc, serviceId, user.id);
      if (zamceni.zamceno) return json({ error: zamceni.duvod }, statusZamceni(zamceni));
      // Odesílání reportů e-mailem je funkce Business a Enterprise (pdf_reporty).
      // Náhled PDF ke stažení zůstává všem.
      if (!(await maReporty(svc, serviceId))) {
        return json({ error: "Automatické PDF reporty jsou součástí tarifu Business a Enterprise.", code: "modul" }, 403);
      }
    }

    const nacteno = await nactiNastaveni(svc, serviceId);
    const nastaveni = nastaveniReportuZConfigu(nacteno.config.statistiky_report);
    const ktere = body.obdobi === "aktualni" ? "aktualni" : "predchozi";
    const obdobi = obdobiReportu(nastaveni.frekvence, ted, ktere);

    const report = await sestavReport(svc, serviceId, obdobi, nacteno, ted);

    if (mode === "preview") {
      return json({ ok: true, filename: report.nazevSouboru, pdf_base64: doBase64(report.pdf), obdobi: obdobi.nazev });
    }

    const prijemci = mode === "test" ? [user.email ?? ""].filter((e) => e.includes("@")) : nastaveni.emaily;
    if (prijemci.length === 0) {
      return json({ error: mode === "test" ? "Váš účet nemá e-mail." : "Nejsou nastavení žádní příjemci." }, 400);
    }
    const odeslani = await odeslatEmail(prijemci, report, mode === "test", { svc, serviceId, druh: "report_statistik" });
    await zapsatOdeslani(svc, {
      serviceId,
      klic: `${obdobi.klic}-${mode}-${ted.getTime()}`,
      frekvence: nastaveni.frekvence,
      nazevObdobi: obdobi.nazev,
      prijemci,
      planovane: false,
      ok: odeslani.ok,
      chyba: odeslani.error ?? null,
    });
    if (!odeslani.ok) return json({ error: odeslani.error ?? "Odeslání selhalo." }, 502);
    return json({ ok: true, sent_to: prijemci, obdobi: obdobi.nazev, filename: report.nazevSouboru });
  } catch (e) {
    console.error("[statistics-report-send]", e);
    return json({ error: "Report se teď nepodařilo sestavit. Zkuste to prosím za chvíli." }, 500);
  }

  function json(data: unknown, status = 200) {
    return new Response(JSON.stringify(data), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }
});

// ---------------------------------------------------------------------------
// Přístup
// ---------------------------------------------------------------------------

async function overitTajemstvi(svc: Svc, secret: string): Promise<boolean> {
  const { data, error } = await svc.rpc("statistiky_report_cron_secret");
  if (error) console.error("[statistics-report-send] načtení tajemství selhalo:", error.message);
  const ocekavane = typeof data === "string" ? data : "";
  if (!ocekavane || secret.length !== ocekavane.length) return false;
  // Porovnání konstantní dobou – tajemství chodí zvenčí.
  let rozdil = 0;
  for (let i = 0; i < secret.length; i++) rozdil |= secret.charCodeAt(i) ^ ocekavane.charCodeAt(i);
  return rozdil === 0;
}

async function prihlasenyUzivatel(req: Request, supabaseUrl: string): Promise<{ id: string; email: string | null } | null> {
  const authHeader = req.headers.get("Authorization") ?? req.headers.get("authorization");
  if (!authHeader) return null;
  const userClient = createClient(supabaseUrl, verejnyKlic()!, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false },
  });
  const { data: { user } } = await userClient.auth.getUser();
  // Účet s dvoufázovým ověřením bez zadaného kódu (aal1) se bere jako nepřihlášený.
  if (mfaChybi(req, user)) return null;
  return user ? { id: user.id, email: user.email ?? null } : null;
}

async function jeSpravce(svc: Svc, serviceId: string, userId: string): Promise<boolean> {
  const rootOwnerId = Deno.env.get("ROOT_OWNER_ID")?.trim();
  if (rootOwnerId && rootOwnerId.toLowerCase() === userId.toLowerCase()) return true;
  const { data } = await svc.from("service_memberships").select("role").eq("service_id", serviceId).eq("user_id", userId).maybeSingle();
  const role = (data as { role?: string } | null)?.role;
  return role === "owner" || role === "admin";
}

// ---------------------------------------------------------------------------
// Plánovaný běh
// ---------------------------------------------------------------------------

async function maReporty(svc: Svc, serviceId: string): Promise<boolean> {
  const { data } = await svc.rpc("has_entitlement", { p_service_id: serviceId, p_module: "pdf_reporty" });
  return data === true;
}

async function planovanyBeh(svc: Svc, ted: Date, dryRun: boolean) {
  const { data, error } = await svc
    .from("service_settings")
    .select("service_id, config")
    .filter("config->statistiky_report->>zapnuto", "eq", "true");
  if (error) throw new Error(`service_settings: ${error.message}`);
  const radky = (data ?? []) as Array<{ service_id: string; config: Record<string, unknown> | null }>;

  const odeslano: Array<{ service_id: string; obdobi: string; prijemci: string[] }> = [];
  const preskoceno: Array<{ service_id: string; duvod: string }> = [];
  const chyby: Array<{ service_id: string; chyba: string }> = [];

  for (const r of radky) {
    const nastaveni = nastaveniReportuZConfigu(r.config?.statistiky_report);
    if (!jeCasOdeslat(nastaveni, ted)) {
      preskoceno.push({ service_id: r.service_id, duvod: "není čas" });
      continue;
    }
    // Bez platného předplatného se report neposílá; nastavení zůstává.
    const zamceni = await zamceniServisu(svc, r.service_id);
    if (zamceni.zamceno) {
      preskoceno.push({ service_id: r.service_id, duvod: zamceni.duvod });
      continue;
    }
    if (!(await maReporty(svc, r.service_id))) {
      preskoceno.push({ service_id: r.service_id, duvod: "bez nároku pdf_reporty" });
      continue;
    }
    const obdobi = obdobiReportu(nastaveni.frekvence, ted, "predchozi");
    const odeslanoDrive = await uzOdeslano(svc, r.service_id, obdobi.klic).catch((e) => e instanceof Error ? e : new Error(String(e)));
    if (odeslanoDrive instanceof Error) {
      chyby.push({ service_id: r.service_id, chyba: odeslanoDrive.message });
      continue;
    }
    if (odeslanoDrive) {
      preskoceno.push({ service_id: r.service_id, duvod: `už odesláno (${obdobi.klic})` });
      continue;
    }
    if (dryRun) {
      odeslano.push({ service_id: r.service_id, obdobi: obdobi.nazev, prijemci: nastaveni.emaily });
      continue;
    }
    try {
      const nacteno = await nactiNastaveni(svc, r.service_id);
      const report = await sestavReport(svc, r.service_id, obdobi, nacteno, ted);
      const vysledek = await odeslatEmail(nastaveni.emaily, report, false, { svc, serviceId: r.service_id, druh: "report_statistik" });
      await zapsatOdeslani(svc, {
        serviceId: r.service_id,
        klic: obdobi.klic,
        frekvence: nastaveni.frekvence,
        nazevObdobi: obdobi.nazev,
        prijemci: nastaveni.emaily,
        planovane: true,
        ok: vysledek.ok,
        chyba: vysledek.error ?? null,
      });
      if (vysledek.ok) odeslano.push({ service_id: r.service_id, obdobi: obdobi.nazev, prijemci: nastaveni.emaily });
      else chyby.push({ service_id: r.service_id, chyba: vysledek.error ?? "odeslání selhalo" });
    } catch (e) {
      const chyba = e instanceof Error ? e.message : String(e);
      console.error("[statistics-report-send] servis", r.service_id, chyba);
      chyby.push({ service_id: r.service_id, chyba });
      await zapsatOdeslani(svc, {
        serviceId: r.service_id, klic: obdobi.klic, frekvence: nastaveni.frekvence, nazevObdobi: obdobi.nazev,
        prijemci: nastaveni.emaily, planovane: true, ok: false, chyba,
      }).catch(() => {});
    }
  }
  return { checked: radky.length, dryRun, sent: odeslano, skipped: preskoceno, errors: chyby };
}

async function uzOdeslano(svc: Svc, serviceId: string, klic: string): Promise<boolean> {
  const { data, error } = await svc
    .from("statistiky_report_odeslani")
    .select("id")
    .eq("service_id", serviceId)
    .eq("klic", klic)
    .eq("planovane", true)
    .eq("ok", true)
    .limit(1);
  // Nevíme, jestli už report odešel – vynechat, další běh to zkusí znovu.
  if (error) throw new Error(`Kontrola odeslaných reportů: ${error.message}`);
  return (data ?? []).length > 0;
}

async function zapsatOdeslani(svc: Svc, z: { serviceId: string; klic: string; frekvence: string; nazevObdobi: string; prijemci: string[]; planovane: boolean; ok: boolean; chyba: string | null }) {
  const radek = {
    service_id: z.serviceId,
    klic: z.klic,
    frekvence: z.frekvence,
    nazev_obdobi: z.nazevObdobi,
    prijemci: z.prijemci,
    planovane: z.planovane,
    ok: z.ok,
    chyba: z.chyba,
  };
  let { error } = await svc.from("statistiky_report_odeslani").insert(radek);
  // Bez záznamu by plánovač odeslaný report za hodinu poslal znovu.
  if (error) ({ error } = await svc.from("statistiky_report_odeslani").insert(radek));
  if (error) console.error("[statistics-report-send] záznam o odeslání:", error.message);
}

// ---------------------------------------------------------------------------
// Sestavení reportu
// ---------------------------------------------------------------------------

type ConfigServisu = { statistiky_report?: unknown; companyData?: Record<string, unknown>; abbreviation?: string } & Record<string, unknown>;

async function nactiNastaveni(svc: Svc, serviceId: string): Promise<{ config: ConfigServisu; nazevServisu: string; sluzba: Record<string, unknown> | null }> {
  const [{ data: sluzba, error: sluzbaErr }, { data: nast, error: nastErr }] = await Promise.all([
    svc.from("services").select("name, vat_payer, prices_include_vat, default_vat_rate").eq("id", serviceId).maybeSingle(),
    svc.from("service_settings").select("config").eq("service_id", serviceId).maybeSingle(),
  ]);
  // Bez plátcovství DPH a nastavení by report odešel s jinými čísly, než ukazuje aplikace.
  if (sluzbaErr) throw new Error(`services: ${sluzbaErr.message}`);
  if (nastErr) throw new Error(`service_settings: ${nastErr.message}`);
  return {
    config: ((nast as { config?: ConfigServisu } | null)?.config ?? {}) as ConfigServisu,
    nazevServisu: (sluzba as { name?: string } | null)?.name ?? "",
    sluzba: (sluzba as Record<string, unknown> | null) ?? null,
  };
}

type SestavenyReport = { data: ReportData; pdf: Uint8Array; nazevSouboru: string; nastaveni: NastaveniReportu };

function cislo(v: unknown): number {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}

function kpiZ(raw: unknown): KpiSurove {
  const o = (raw ?? {}) as Record<string, unknown>;
  return {
    totalTickets: cislo(o.totalTickets),
    issuedTickets: cislo(o.issuedTickets),
    totalRevenue: cislo(o.totalRevenue),
    totalCosts: cislo(o.totalCosts),
    totalDiscounts: cislo(o.totalDiscounts),
    profit: cislo(o.profit),
    marginPct: cislo(o.marginPct),
    entriesWithoutCost: cislo(o.entriesWithoutCost),
    entriesMissingPurchasePrice: cislo(o.entriesMissingPurchasePrice),
    averageTicketPrice: cislo(o.averageTicketPrice),
    averageTicketDurationDays: cislo(o.averageTicketDurationDays),
  };
}

/** Řádky marží jako na stránce (`marzeRadky` v src/lib/statistikyServer.ts). */
function marze(raw: unknown, nazev?: (key: string, r: Record<string, unknown>) => string): RadekPostrehu[] {
  return pole(raw).map((r) => {
    const key = String(r.key ?? "");
    return {
      key,
      name: nazev ? nazev(key, r) : typeof r.name === "string" ? r.name : "",
      count: cislo(r.count),
      revenue: cislo(r.revenue),
      cost: cislo(r.cost),
      margin: cislo(r.margin),
      marginPct: cislo(r.marginPct),
      noCostData: r.noCostData === true,
    };
  });
}

function nullCislo(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function clenZ(r: Record<string, unknown>): ClenSurovy {
  const p = r.predchozi && typeof r.predchozi === "object" ? (r.predchozi as Record<string, unknown>) : null;
  return {
    klic: String(r.klic ?? ""),
    name: String(r.name ?? ""),
    prijato: cislo(r.prijato),
    dokonceno: cislo(r.dokonceno),
    trzba: cislo(r.trzba),
    naklad: cislo(r.naklad),
    zisk: cislo(r.zisk),
    trzbaHodin: cislo(r.trzbaHodin),
    dobaMedian: nullCislo(r.dobaMedian),
    reklamace: cislo(r.reklamace),
    predchozi: p
      ? { prijato: cislo(p.prijato), dokonceno: cislo(p.dokonceno), trzba: cislo(p.trzba), naklad: cislo(p.naklad), zisk: cislo(p.zisk), dobaMedian: nullCislo(p.dobaMedian), reklamace: cislo(p.reklamace) }
      : null,
  };
}

async function sestavReport(
  svc: Svc,
  serviceId: string,
  obdobi: ObdobiReportu,
  nacteno: { config: ConfigServisu; nazevServisu: string; sluzba: Record<string, unknown> | null },
  ted: Date,
): Promise<SestavenyReport> {
  const { config, nazevServisu } = nacteno;
  const nastaveni = nastaveniReportuZConfigu(config.statistiky_report);
  const firma = (config.companyData ?? {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

  // `do` je výlučné; funkce statistik bere `<= p_do`.
  const doVcetne = new Date(obdobi.do.getTime() - 1);
  const predDoVcetne = new Date(obdobi.predchoziDo.getTime() - 1);
  const [prehled, prehledPred, podrobnosti, clenove, stavyServisu, pobocky, reklamace, reklamacePred, zakazky, graf, otevrene] = await Promise.all([
    rpcPrehled(svc, serviceId, obdobi.od, doVcetne, obdobi.predchoziOd, predDoVcetne),
    // Žebříčky za minulé období (pro „Co se změnilo“) – stejně jako stránka.
    rpcPrehled(svc, serviceId, obdobi.predchoziOd, predDoVcetne, null, null),
    rpcObjekt(svc, "statistiky_podrobnosti", {
      p_service_ids: [serviceId], p_od: obdobi.od.toISOString(), p_do: doVcetne.toISOString(), p_branch_id: null,
      p_drill_typ: null, p_drill_hodnota: null, p_drill_rok: null, p_drill_mesic: null, p_tz: "Europe/Prague",
    }),
    svc.rpc("statistiky_clenove", {
      p_service_ids: [serviceId], p_od: obdobi.od.toISOString(), p_do: doVcetne.toISOString(), p_branch_id: null,
      p_prev_od: obdobi.predchoziOd.toISOString(), p_prev_do: predDoVcetne.toISOString(),
    }),
    svc.from("service_statuses").select("key,label,bg,is_final").eq("service_id", serviceId).order("order_index"),
    svc.from("branches").select("id,name").eq("service_id", serviceId),
    pocetReklamaci(svc, serviceId, obdobi.od, obdobi.do),
    pocetReklamaci(svc, serviceId, obdobi.predchoziOd, obdobi.predchoziDo),
    nactiZakazkyProZebricky(svc, serviceId, obdobi),
    rpcPrehled(svc, serviceId, zacatekMesiceZpet(obdobi.od, 5), doVcetne, null, null),
    nactiOtevrene(svc, serviceId),
  ]);
  if (clenove.error) throw new Error(`statistiky_clenove: ${clenove.error.message}`);
  // Bez stavů by vyšly všechny zakázky jako otevřené a zákazníci s nulovým
  // obratem. Neúplný report se neposílá – plánovač to za hodinu zkusí znovu.
  if (stavyServisu.error) throw new Error(`service_statuses: ${stavyServisu.error.message}`);
  if (pobocky.error) throw new Error(`branches: ${pobocky.error.message}`);

  const stavy = (stavyServisu.data ?? []) as StavServisu[];
  const stavPodleKlice = new Map(stavy.map((s) => [s.key, s]));
  const jeKoncovy = (klic: string | null) => stavPodleKlice.get(klic ?? "")?.is_final === true;

  // Obrat zákazníka v období podle data vydání (koncový stav) – stejně jako
  // KPI nahoře; „pravidelnost“ (počet za 12 měsíců) zůstává podle přijetí.
  const odIso = obdobi.od.toISOString();
  const doIso = obdobi.do.toISOString();
  const zebricek: ZakazkaProZebricek[] = zakazky.map((z) => {
    const storno = jeStornoStav(z.status, stavPodleKlice.get(z.status ?? "")?.label);
    const vydano = jeKoncovy(z.status) ? z.completed_at ?? z.updated_at : null;
    const vObdobi = !storno && !!vydano && vydano >= odIso && vydano < doIso;
    return {
      customerId: z.customer_id,
      customerName: z.customer_name,
      prijem: vObdobi ? cenaZakazky(Array.isArray(z.performed_repairs) ? z.performed_repairs : [], z.discount_type, z.discount_value) : 0,
      vObdobi,
      v12Mesicich: z.created_at >= od12Iso(obdobi) && z.created_at < doIso,
    };
  });

  const nazvyPobocek = new Map(((pobocky.data ?? []) as Array<{ id: string; name: string }>).map((b) => [b.id, b.name]));
  const nazevPobocky = (key: string) => (key ? nazvyPobocek.get(key) ?? "Pobočka" : "Bez pobočky");
  const rozpr = (prehled.rozpracovano ?? {}) as Record<string, unknown>;
  const pod = podrobnosti;
  const souhrn = (pod.dilySouhrn ?? {}) as Record<string, unknown>;
  const doba = (pod.doba ?? {}) as Record<string, unknown>;
  const c = castiVPasmu(ted);

  const data = sestavDataReportu({
    obdobi,
    rozsah: rozsahDatCesky(obdobi.od, new Date(obdobi.do.getTime() - 1)),
    serviceId,
    servis: {
      nazev: str(firma.name) || nazevServisu || "Servis",
      ico: str(firma.ico),
      email: str(firma.email),
      telefon: str(firma.phone),
    },
    vygenerovano: `${c.den}. ${c.mesic}. ${c.rok} ${String(c.hodina).padStart(2, "0")}:${String(c.minuta).padStart(2, "0")}`,
    dph: dphZeServisu(nacteno.sluzba),
    kpi: kpiZ(prehled.kpi),
    kpiPredchozi: kpiZ(prehled.kpiPredchozi),
    reklamace: { ted: reklamace, pred: reklamacePred },
    rozpracovano: { pocet: cislo(rozpr.pocet), nacenenych: cislo(rozpr.nacenenych), prijem: cislo(rozpr.prijem) },
    otevrene,
    stavy,
    marzeOpravy: marze(prehled.marzeOpravy),
    marzeOpravyPred: marze(prehledPred.marzeOpravy),
    marzeZarizeni: marze(prehled.marzeZarizeni),
    marzeZarizeniPred: marze(prehledPred.marzeZarizeni),
    marzePobocky: nazvyPobocek.size > 0 ? marze(prehled.marzePobocky, nazevPobocky) : [],
    marzePobockyPred: nazvyPobocek.size > 0 ? marze(prehledPred.marzePobocky, nazevPobocky) : [],
    mesice: pole(graf.mesice).map((m) => ({ rok: cislo(m.year), mesic: cislo(m.monthIndex), revenue: cislo(m.revenue), margin: cislo(m.margin), count: cislo(m.count) })),
    dily: pole(pod.dily).map((r): DilSurovy => ({
      productId: typeof r.productId === "string" ? r.productId : null,
      name: String(r.name ?? "—"),
      kusu: cislo(r.kusu),
      zakazek: cislo(r.zakazek),
      naklad: cislo(r.naklad),
      bezCeny: cislo(r.bezCeny),
      prodej: cislo(r.prodej),
      nakladProMarzi: cislo(r.nakladProMarzi),
    })),
    dilySouhrn: { kusu: cislo(souhrn.kusu), druhu: cislo(souhrn.druhu), naklad: cislo(souhrn.naklad), bezCeny: cislo(souhrn.bezCeny), prodej: cislo(souhrn.prodej), nakladProMarzi: cislo(souhrn.nakladProMarzi) },
    doba: { pocet: cislo(doba.pocet), prumer: cislo(doba.prumer), median: cislo(doba.median) },
    dobaOpravy: pole(pod.dobaOpravy).map((r): DobaSurova => ({ name: String(r.name ?? ""), pocet: cislo(r.pocet), prumer: cislo(r.prumer), median: cislo(r.median) })),
    clenove: (Array.isArray(clenove.data) ? (clenove.data as Record<string, unknown>[]) : []).map(clenZ),
    hodnotni: hodnotniZakaznici(zebricek),
    pravidelni: pravidelniZakaznici(zebricek),
    ted,
  });

  const pdf = await vykresliReportPdf(data, await nactiPisma());
  return { data, pdf, nazevSouboru: nazevSouboru(obdobi, str(config.abbreviation)), nastaveni };
}

function pole(raw: unknown): Record<string, unknown>[] {
  return Array.isArray(raw) ? (raw as Record<string, unknown>[]) : [];
}

/** První den měsíce o `mesicu` zpět (v Praze) – začátek osy grafu. */
function zacatekMesiceZpet(od: Date, mesicu: number): Date {
  const c = castiVPasmu(od);
  const idx = c.rok * 12 + (c.mesic - 1) - mesicu;
  return pulnocVPasmu(Math.floor(idx / 12), (idx % 12) + 1, 1);
}

async function rpcPrehled(svc: Svc, serviceId: string, od: Date, doVcetne: Date, prevOd: Date | null, prevDo: Date | null): Promise<Record<string, unknown>> {
  const { data, error } = await svc.rpc("statistiky_prehled", {
    p_service_ids: [serviceId],
    p_od: od.toISOString(),
    p_do: doVcetne.toISOString(),
    p_branch_id: null,
    p_drill_typ: null,
    p_drill_hodnota: null,
    p_drill_rok: null,
    p_drill_mesic: null,
    p_prev_od: prevOd ? prevOd.toISOString() : null,
    p_prev_do: prevDo ? prevDo.toISOString() : null,
    p_tz: "Europe/Prague",
  });
  if (error) throw new Error(`statistiky_prehled: ${error.message}`);
  return (data && typeof data === "object" && !Array.isArray(data) ? data : {}) as Record<string, unknown>;
}

async function rpcObjekt(svc: Svc, funkce: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const { data, error } = await svc.rpc(funkce, args);
  if (error) throw new Error(`${funkce}: ${error.message}`);
  return (data && typeof data === "object" && !Array.isArray(data) ? data : {}) as Record<string, unknown>;
}

/**
 * Otevřené zakázky (bez ohledu na období) pro kartu Rozpracované – stejný
 * dotaz jako stránka; koncové stavy se odfiltrují podle seznamu stavů.
 */
async function nactiOtevrene(svc: Svc, serviceId: string): Promise<OtevrenaZakazka[]> {
  const strana = 1000;
  const vse: OtevrenaZakazka[] = [];
  for (let i = 0; i < 50; i++) {
    const { data, error } = await svc
      .from("tickets")
      .select("id, code, status, created_at, status_changed_at")
      .eq("service_id", serviceId)
      .is("deleted_at", null)
      .eq("ukazka", false)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(i * strana, (i + 1) * strana - 1);
    if (error) throw new Error(`tickets (otevřené): ${error.message}`);
    const radky = (data ?? []) as OtevrenaZakazka[];
    vse.push(...radky);
    if (radky.length < strana) break;
  }
  return vse;
}

async function pocetReklamaci(svc: Svc, serviceId: string, od: Date, doVylucne: Date): Promise<number> {
  const { count, error } = await svc
    .from("warranty_claims")
    .select("id", { count: "exact", head: true })
    .eq("service_id", serviceId)
    .gte("created_at", od.toISOString())
    .lt("created_at", doVylucne.toISOString());
  // Nula by v reportu vypadala jako měsíc bez reklamací.
  if (error) throw new Error(`warranty_claims: ${error.message}`);
  return count ?? 0;
}

type ZakazkaRadek = {
  customer_id: string | null;
  customer_name: string | null;
  status: string | null;
  performed_repairs: unknown;
  discount_type: "percentage" | "amount" | null;
  discount_value: number | null;
  created_at: string;
  completed_at: string | null;
  updated_at: string | null;
};

/** Začátek okna „posledních 12 měsíců“ pro pravidelné zákazníky. */
function od12Iso(obdobi: ObdobiReportu): string {
  const od12 = new Date(obdobi.do.getTime());
  od12.setUTCMonth(od12.getUTCMonth() - 12);
  return od12.toISOString();
}

/**
 * Zakázky pro žebříčky zákazníků, po stránkách: přijaté za posledních
 * 12 měsíců (pravidelnost) a k tomu vydané v období, i když byly přijaté
 * dřív (obrat v období jde podle vydání). Obrat pro storno vyjde nulový.
 */
async function nactiZakazkyProZebricky(svc: Svc, serviceId: string, obdobi: ObdobiReportu): Promise<ZakazkaRadek[]> {
  const sloupce = "id,customer_id,customer_name,status,performed_repairs,discount_type,discount_value,created_at,completed_at,updated_at";
  const strana = 1000;
  const odIso = obdobi.od.toISOString();
  const doIso = obdobi.do.toISOString();
  const podleId = new Map<string, ZakazkaRadek>();
  for (const rezim of ["prijate", "vydane"] as const) {
    for (let i = 0; i < 50; i++) {
      let q = svc.from("tickets").select(sloupce).eq("service_id", serviceId).is("deleted_at", null).eq("ukazka", false);
      q = rezim === "prijate"
        ? q.gte("created_at", od12Iso(obdobi)).lt("created_at", doIso)
        : q.gte("completed_at", odIso).lt("completed_at", doIso);
      const { data, error } = await q.order("created_at", { ascending: true }).order("id", { ascending: true }).range(i * strana, (i + 1) * strana - 1);
      if (error) throw new Error(`tickets: ${error.message}`);
      const radky = (data ?? []) as unknown as Array<ZakazkaRadek & { id: string }>;
      for (const r of radky) podleId.set(r.id, r);
      if (radky.length < strana) break;
    }
  }
  return [...podleId.values()];
}

let pismaCache: Pisma | null = null;
async function nactiPisma(): Promise<Pisma> {
  if (pismaCache) return pismaCache;
  const nacti = async (soubor: string): Promise<Uint8Array | null> => {
    try {
      return await Deno.readFile(new URL(`./${soubor}`, import.meta.url));
    } catch (e) {
      console.warn(`[statistics-report-send] písmo ${soubor} se nepodařilo načíst:`, e);
      return null;
    }
  };
  pismaCache = { regular: await nacti("LiberationSans-Regular.ttf"), bold: await nacti("LiberationSans-Bold.ttf") };
  return pismaCache;
}

// ---------------------------------------------------------------------------
// E-mail
// ---------------------------------------------------------------------------

function doBase64(bytes: Uint8Array): string {
  let bin = "";
  const krok = 0x8000;
  for (let i = 0; i < bytes.length; i += krok) bin += String.fromCharCode(...bytes.subarray(i, i + krok));
  return btoa(bin);
}

async function odeslatEmail(prijemci: string[], report: SestavenyReport, zkusebni: boolean, pojistka: PojistkaEmailu): Promise<{ ok: boolean; error?: string }> {
  const key = Deno.env.get("RESEND_API_KEY")?.trim();
  if (!key) return { ok: false, error: "Chybí RESEND_API_KEY v secrets edge funkcí." };
  const from = Deno.env.get("RESEND_FROM_EMAIL")?.trim() || "Jobi <onboarding@resend.dev>";

  const { predmet, html, text } = emailReportu(report.data, { zkusebni });

  const res = await resendFetch({
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      from,
      to: prijemci,
      subject: predmet,
      text,
      html,
      attachments: [{ filename: report.nazevSouboru, content: doBase64(report.pdf) }],
    }),
  }, pojistka);
  if (!res.ok) return { ok: false, error: `Resend ${res.status}: ${(await res.text()).slice(0, 300)}` };
  return { ok: true };
}
