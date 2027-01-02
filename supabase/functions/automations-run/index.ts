/**
 * Edge Function: automations-run
 * Vykonavatel stavebnice automatizací (tabulky automation_rules / automation_runs,
 * typy v src/lib/automations.ts).
 *
 * Dva vstupy, oba POST JSON:
 *
 *  1) { mode: "scheduled", secret }
 *     Volá pg_cron přes pg_net (public.automations_tick) každých 15 minut.
 *     Tajemství se porovná s Vaultem (RPC automations_cron_secret). Projde
 *     všechny servisy s aktivními pravidly a vyhodnotí:
 *       - status_age  „zakázka je ve stavu déle než N hodin“
 *       - event       události zákaznického portálu (ticket_portal_events)
 *     a zpracuje splatné řádky fronty automation_schedule (run_at ≤ teď):
 *       - ticket_issued „N hodin po vydání zakázky“ – řádek zakládá databázový
 *         trigger při přepnutí do vydaného stavu; tady se hlídá denní okno
 *         (mimo okno se run_at posune na jeho začátek) a vyhodnotí pravidlo,
 *         typicky akce review_request (žádost o recenzi).
 *
 *  2) { service_id, ticket_id, event: "status_change" | "ticket_created", status_key? }
 *     Volá Jobi s JWT uživatele hned po změně stavu / založení zakázky.
 *     Ověří členství v servisu a vyhodnotí pravidla status_change pro daný
 *     stav (resp. ticket_created).
 *
 * Každé vyhodnocení skončí řádkem v automation_runs (ok / skipped / error).
 * Chyba jednoho pravidla nikdy nezastaví ostatní.
 *
 * Nasazuje se s --no-verify-jwt (plánovaný běh JWT nemá).
 */
import { odkazVyprsel } from "../_shared/portalPayload.ts";
import { nazevZarizeniZakazky } from "../_shared/zarizeniZakazky.ts";
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient, SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { smiBezSouhlasu } from "../_shared/smsSouhlas.ts";
import { urlDorucenek } from "../_shared/smsDorucenky.ts";
import { cisloProOdeslani, dokonciRezervaciSms, jeOdhlaseniTwilio, normalizeE164, odesliSms, odmitnutiVazbou, poOdmitnutiTwilia, rezervujSms, vazbaProOdeslani, rozborSms, hlaskaPrilisDlouha, jePrvniZprava, doplnkySmsZConfigu, type DoplnkySms, HLASKA_ODHLASENO, hlaskaPredvolby, povolenaPredvolba, predvolbySms, type SmsKlient, type SmsRpc } from "../_shared/sms.ts";
import { escapeHtml } from "../_shared/html.ts";
import { castkaBezMeny, cenaZakazky, formatujCastku, naHalere } from "../_shared/penize.ts";
import {
  DUVOD_Z_WEBOVE_OBJEDNAVKY,
  RECENZE_VYCHOZI,
  dalsiCasOdeslani,
  maEmail,
  normalizujOdkazRecenze,
  sablonaSOdkazem,
  platneOkno,
  platnyLimitDni,
  posudKandidata,
  stavSpoustiRecenzi,
  zacatekLimitu,
} from "../_shared/recenze.ts";
import { resendFetch } from "../_shared/resend.ts";
import { emailProSouhlas, jeCasPripominky, nastaveniPripominek, patickaOdhlaseni, type NastaveniPripominek } from "../_shared/pripominky.ts";
import { zamceniServisu, mfaChybi, odpovedMfa } from "../_shared/pristup.ts";
import { zapisChybu } from "../_shared/chyby.ts";
import { verejnyKlic, tajnyKlic } from "../_shared/klice.ts";
import { MAX_POKUSU_UDALOSTI, OPOZDENI_PRIPOMINKY_DNI, jeMinutovyStrop, klicOdeslani, udalostiKeZpracovani, vecerniKlid } from "../_shared/automatizaceOdeslani.ts";
import { duvodMimoPredani, predaniPlatiProAkci, zpusobProPravidlo, type DruhPredani } from "../_shared/zpusobPredani.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const PORTAL_BASE_URL = "https://appjobi.com/z/";
/** Kolik zakázek na pravidlo a tik – ať jeden servis s tisíci zakázkami nezablokuje ostatní. */
const MAX_TICKETS_PER_RULE = 200;
/** Události portálu za poslední den: vynechaný tik ani dočasná chyba je nesmí ztratit, překryv řeší dedupe. */
const EVENT_LOOKBACK_MS = 24 * 60 * 60 * 1000;
/** Kolik zakázek ve stavu se na jedno pravidlo projde (posílá se nejvýš MAX_TICKETS_PER_RULE). */
const MAX_PROJITYCH_ZAKAZEK = 10_000;
/** Odklad zprávy, kterou zastavil minutový strop. */
const ODKLAD_STROPU_MS = 2 * 60 * 1000;
/** Přeskočená / chybná status_age pravidla se zkusí znovu nejdřív za den (jinak by log rostl každých 15 minut). */
const RETRY_SKIPPED_HOURS = 24;
/** Kolik řádků fronty automation_schedule na jeden tik (všechny servisy dohromady). */
const MAX_SCHEDULED_PER_TICK = 200;
/** Řádek, který zůstal „processing“ déle (pád funkce uprostřed), se vrátí do fronty. */
const STALE_CLAIM_MS = 60 * 60 * 1000;
/** Naplánovaná akce, která skončí chybou (Twilio, Resend), se zkusí nejvýš tolikrát, vždy za hodinu. */
const MAX_SCHEDULE_ATTEMPTS = 3;
const SCHEDULE_RETRY_MS = 60 * 60 * 1000;

// ---------------------------------------------------------------------------
// Typy (kopie kontraktu ze src/lib/automations.ts – edge funkce ze src importovat nemůže)

type AutomationEvent = "quote_approved" | "quote_rejected" | "signed" | "portal_opened";

type Trigger =
  | { type: "status_change"; status_key: string }
  | { type: "status_age"; status_key: string; after_hours: number; repeat_hours?: number | null }
  | { type: "event"; event: AutomationEvent }
  | { type: "ticket_created" }
  | { type: "ticket_issued"; after_hours: number; status_keys?: string[] }
  /** Rychlá odpověď v SMS chatu – tahle funkce ji nikdy nespouští (všechny běhy filtrují svoje spouštěče). */
  | { type: "manual" };

type Action =
  | { type: "sms"; template: string; ucel?: "servisni" | "marketing" }
  | { type: "email"; subject: string; body: string }
  | { type: "set_status"; status_key: string }
  | { type: "add_fee"; name: string; amount: number; per_day?: boolean }
  | { type: "notify"; message: string }
  | { type: "review_request"; review_url: string; template: string; email_subject: string; email_body: string };

/** Účel SMS pro komunikační preference (sms_souhlasy). */
type UcelSms = "servisni" | "recenze" | "marketing";

type Conditions = {
  skip_final?: boolean;
  once_per_ticket?: boolean;
  require_phone?: boolean;
  require_email?: boolean;
  send_from_hour?: number;
  send_to_hour?: number;
  time_zone?: string;
  customer_cooldown_days?: number;
  /** Žádost o recenzi každému zákazníkovi jen jednou (bez ohledu na limit dní). */
  customer_once?: boolean;
  /** Žádost o recenzi jen u osobních zakázek, ne u zakázek z webové objednávky. */
  review_only_walk_in?: boolean;
  /** Jen zakázky s tímto druhem předání (SMS a e-mail); nevyplněné předání = osobně. */
  handoff_kind?: DruhPredani[];
  /** Servisní SMS i bez zapsaného souhlasu – jen z vlastní SIM servisu (Jobi SMS). Odvolání a STOP platí vždy. */
  bez_souhlasu?: boolean;
  /** Jen dokud zákazník nerozhodl o odeslané cenové nabídce. */
  quote_pending?: boolean;
};

type Rule = {
  id: string;
  service_id: string;
  name: string;
  active: boolean;
  trigger: Trigger;
  action: Action;
  conditions: Conditions | null;
  sort_order: number;
  updated_at?: string | null;
};

type RunResult = "ok" | "skipped" | "error";

/** Stejně jako public.portal_platnost_po_uzavreni() (90 dní). */
const PLATNOST_ODKAZU_PO_UZAVRENI_MS = 90 * 24 * 60 * 60_000;

type TicketRow = {
  id: string;
  service_id: string;
  branch_id?: string | null;
  code: string | null;
  status: string;
  notes: string | null;
  created_at: string;
  updated_at: string | null;
  deleted_at: string | null;
  expected_completion_at: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  customer_email: string | null;
  title: string | null;
  device_label: string | null;
  device_brand: string | null;
  device_model: string | null;
  performed_repairs: unknown;
  discount_type: string | null;
  discount_value: number | string | null;
  portal_token: string | null;
  portal_token_expires_at?: string | null;
  customer_id?: string | null;
  /** Způsob předání servisu – volný text („Osobně“, „Poštou – DPD“, …). */
  handoff_method?: string | null;
  /** Jak se zařízení vrací zákazníkovi; pro zprávy má přednost před způsobem převzetí. */
  handback_method?: string | null;
  quote_status?: string | null;
  /** Od kdy je zakázka ve stavu (udržuje databáze). */
  status_changed_at?: string | null;
};

const TICKET_COLUMNS =
  "id, service_id, code, status, notes, created_at, updated_at, deleted_at, expected_completion_at, " +
  "customer_name, customer_phone, customer_email, title, device_label, device_brand, device_model, " +
  "performed_repairs, discount_type, discount_value, portal_token, portal_token_expires_at, branch_id, customer_id, handoff_method, handback_method, quote_status";

type StatusInfo = { key: string; label: string; is_final: boolean };

/** Co se k servisu načte jednou a sdílí mezi pravidly. */
type ServiceCtx = {
  serviceId: string;
  statuses: Map<string, StatusInfo>;
  serviceName: string;
  /** Podpis a dovětek STOP v SMS (Nastavení → SMS). */
  smsDoplnky: DoplnkySms;
  servicePhone: string;
  serviceEmail: string;
  /** „Dlouhá 12, 110 00 Praha“ z údajů firmy. */
  serviceAddress: string;
  /** Kontakty poboček – telefon a adresa pobočky mají v šablonách přednost před firemními. */
  branches: Map<string, { phone: string; email: string; address: string }>;
  /** Důvod, proč servis nesmí nic automaticky posílat (konec předplatného,
   *  vypnutý servis, nad limitem tarifu); null = smí. Pravidla zůstávají. */
  pozastaveno: string | null;
  /** null = ještě nezjišťováno */
  smsEntitled: boolean | null;
  twilioNumber: string | null | undefined; // undefined = ještě nezjišťováno
};

type Counters = { ran: number; skipped: number; errors: number };

/** Doplňky k vyhodnocení jednoho pravidla nad jednou zakázkou. */
type EvalExtra = {
  /** Počet dní ve stavu (status_age); u ostatních 0. */
  days?: number;
  /** Id události portálu – uloží se do detailu kvůli dedupe. */
  eventId?: string;
  /** Hloubka řetězení set_status → status_change (0 = přímé volání). */
  depth?: number;
  /** Který výskyt spouštěče to je (vstup do stavu, řádek fronty) – klíč proti dvojímu odeslání. */
  vyskyt?: string;
  /** Akci jde zopakovat později (fronta, tik): při minutovém stropu se nic neloguje a zkusí se znovu. */
  opakovatelne?: boolean;
};

// ---------------------------------------------------------------------------
// Odpovědi a drobnosti

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" },
  });
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function toNumber(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

function strOrNull(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

/** Porovnání tajemství bez rozdílu v čase podle první neshody. */
function secretsEqual(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a);
  const eb = new TextEncoder().encode(b);
  if (ea.length !== eb.length) return false;
  let diff = 0;
  for (let i = 0; i < ea.length; i++) diff |= ea[i] ^ eb[i];
  return diff === 0;
}

/** Stejné jako substituteTemplate v src/lib/automations.ts. */
function substituteTemplate(template: string, vars: Record<string, string>): string {
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => vars[k] ?? "");
}

/**
 * „2 490,50“ – stejný formát jako v aplikaci i na dokladu, bez měny.
 *
 * Měnu si do šablony píše servis sám („{{total_price}} Kč“), proto se tu
 * nepřidává. Dřív se zaokrouhlovalo na celé koruny, takže SMS zákazníkovi
 * hlásila „1 235 Kč“, kdežto doklad zněl na 1 234,50 Kč. Nedělitelné mezery
 * z Intl převádí `textProSms` na obyčejné, takže se SMS nepřeklopí do UCS-2.
 */
function formatPrice(n: number): string {
  return castkaBezMeny(n);
}

/** „8. 9. 2026“ v pražském čase. */
function formatDateCz(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  try {
    const parts = new Intl.DateTimeFormat("cs-CZ", {
      timeZone: "Europe/Prague",
      day: "numeric",
      month: "numeric",
      year: "numeric",
    }).formatToParts(d);
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
    return `${get("day")}. ${get("month")}. ${get("year")}`;
  } catch {
    return `${d.getUTCDate()}. ${d.getUTCMonth() + 1}. ${d.getUTCFullYear()}`;
  }
}

type Repair = { name: string; price: number };

function parseRepairs(v: unknown): Repair[] {
  if (!Array.isArray(v)) return [];
  const out: Repair[] = [];
  for (const r of v) {
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    out.push({ name: typeof o.name === "string" ? o.name : "", price: toNumber(o.price) ?? 0 });
  }
  return out;
}

/**
 * Konečná cena zakázky. Sdílený vzorec (_shared/penize.ts), aby SMS říkala
 * totéž co karta zakázky, portál i doklad. Vlastní kopie, která tu byla,
 * neuměla strop ani zaokrouhlení: záporná sleva cenu zvýšila a 33,33 %
 * z 1 000 Kč dalo 666,6700000000001.
 */
function computeFinalPrice(repairs: Repair[], discountType: string | null, discountValue: number | null): number {
  return cenaZakazky(repairs, discountType as "percentage" | "amount" | null, discountValue);
}

function deviceLabel(t: TicketRow): string {
  return nazevZarizeniZakazky(t);
}

function hoursBetween(from: Date, to: Date): number {
  return (to.getTime() - from.getTime()) / 3_600_000;
}

/** „Dlouhá 12, 110 00 Praha“ – stejně jako formatAdresa v src/lib/rychleOdpovedi.ts. */
function formatAdresa(street: unknown, city: unknown, zip: unknown): string {
  const t = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const mesto = [t(zip), t(city)].filter(Boolean).join(" ");
  return [t(street), mesto].filter(Boolean).join(", ");
}

// ---------------------------------------------------------------------------
// Kontext servisu

/**
 * Výpadek čtení před odesláním: nic neodešlo, akce se smí zkusit znovu.
 * Bez rozlišení by „nenačteno“ vypadalo jako „zakázka smazaná“ a zpráva by se zrušila navždy.
 */
class CteniSelhalo extends Error {}

async function loadServiceCtx(svc: SupabaseClient, serviceId: string): Promise<ServiceCtx> {
  const [statusRes, settingsRes, serviceRes, branchesRes, zamceni] = await Promise.all([
    svc.from("service_statuses").select("key, label, is_final").eq("service_id", serviceId),
    svc.from("service_settings").select("config").eq("service_id", serviceId).maybeSingle(),
    svc.from("services").select("name").eq("id", serviceId).maybeSingle(),
    svc.from("branches").select("id, phone, email, address_street, address_city, address_zip").eq("service_id", serviceId),
    zamceniServisu(svc, serviceId),
  ]);
  // Bez nastavení a stavů by zákazníkovi přišla zpráva bez názvu a telefonu servisu.
  const chyba = [statusRes, settingsRes, serviceRes, branchesRes].find((r) => r.error)?.error;
  if (chyba) throw new CteniSelhalo(`Údaje servisu se nepodařilo načíst: ${chyba.message}`);
  if (zamceni.zamceno && zamceni.chyba) throw new CteniSelhalo(zamceni.duvod);
  const branches = new Map<string, { phone: string; email: string; address: string }>();
  for (const b of (branchesRes.data ?? []) as { id: string; phone: string | null; email: string | null; address_street?: string | null; address_city?: string | null; address_zip?: string | null }[]) {
    branches.set(b.id, {
      phone: strOrNull(b.phone) ?? "",
      email: strOrNull(b.email) ?? "",
      address: formatAdresa(b.address_street, b.address_city, b.address_zip),
    });
  }

  const statuses = new Map<string, StatusInfo>();
  for (const s of (statusRes.data ?? []) as StatusInfo[]) {
    statuses.set(s.key, { key: s.key, label: s.label || s.key, is_final: s.is_final === true });
  }

  const config = (settingsRes.data?.config ?? {}) as Record<string, unknown>;
  const cd = (config.companyData && typeof config.companyData === "object"
    ? config.companyData
    : {}) as Record<string, unknown>;

  return {
    serviceId,
    statuses,
    serviceName: strOrNull(cd.name) ?? strOrNull(serviceRes.data?.name) ?? "",
    smsDoplnky: doplnkySmsZConfigu(config),
    servicePhone: strOrNull(cd.phone) ?? "",
    serviceEmail: strOrNull(cd.email) ?? "",
    serviceAddress: formatAdresa(cd.addressStreet, cd.addressCity, cd.addressZip),
    branches,
    pozastaveno: zamceni.zamceno ? zamceni.duvod : null,
    smsEntitled: null,
    twilioNumber: undefined,
  };
}

/** Zakázka pro pravidla. Ukázková zakázka (`ukazka`) se nevrací – automatizace
 *  ji nikdy nesmí zpracovat (žádná SMS, e-mail ani změna stavu). */
async function loadTicket(svc: SupabaseClient, ticketId: string): Promise<TicketRow | null> {
  const { data, error } = await svc.from("tickets").select(TICKET_COLUMNS).eq("id", ticketId).eq("ukazka", false).maybeSingle();
  if (error) throw new CteniSelhalo(`Zakázku se nepodařilo načíst: ${error.message}`);
  if (!data) return null;
  return data as unknown as TicketRow;
}

/** Aktivní pravidla servisu (nebo všech servisů, když serviceId chybí). */
async function loadActiveRules(svc: SupabaseClient, serviceId?: string): Promise<Rule[]> {
  // Po stránkách: odpověď má nejvýš 1000 řádků a pravidla posledních servisů by zmizela.
  const data: Rule[] = [];
  for (let od = 0; ; od += 1000) {
    let q = svc
      .from("automation_rules")
      .select("id, service_id, name, active, trigger, action, conditions, sort_order, updated_at")
      .eq("active", true)
      .order("service_id", { ascending: true })
      .order("sort_order", { ascending: true })
      .order("id", { ascending: true });
    if (serviceId) q = q.eq("service_id", serviceId);
    const { data: stranka, error } = await q.range(od, od + 999);
    if (error) throw new Error(`automation_rules: ${error.message}`);
    data.push(...((stranka ?? []) as Rule[]));
    if ((stranka ?? []).length < 1000) break;
  }
  return data.filter((r) => r.trigger && typeof r.trigger === "object" && r.action && typeof r.action === "object");
}

// ---------------------------------------------------------------------------
// Log spuštění

async function logRun(
  svc: SupabaseClient,
  rule: Rule,
  ticketId: string | null,
  result: RunResult,
  detail: string | null,
  counters: Counters,
): Promise<void> {
  if (result === "ok") counters.ran += 1;
  else if (result === "skipped") counters.skipped += 1;
  else {
    counters.errors += 1;
    // Podrobnosti (často s telefonem nebo e-mailem) zůstávají jen
    // v automation_runs servisu; do error_logs jde jen to, že to selhalo.
    await zapisChybu(svc, "automations-run", "akce", "Automatizace selhala (detail v historii automatizací servisu).", { serviceId: rule.service_id });
  }

  const { error } = await svc.from("automation_runs").insert({
    rule_id: rule.id,
    ticket_id: ticketId,
    service_id: rule.service_id,
    result,
    detail: detail ? detail.slice(0, 2000) : null,
  });
  if (error) console.error("[automations-run] automation_runs insert:", error.message);
}

/** Existuje k pravidlu a zakázce úspěšné spuštění? */
async function hasOkRun(svc: SupabaseClient, ruleId: string, ticketId: string): Promise<boolean> {
  const { data, error } = await svc
    .from("automation_runs")
    .select("id")
    .eq("rule_id", ruleId)
    .eq("ticket_id", ticketId)
    .eq("result", "ok")
    .limit(1);
  // Nevíme, jestli už zpráva odešla – radši neposlat nic než podruhé.
  if (error) throw new Error(`Kontrola dřívějšího spuštění: ${error.message}`);
  return Array.isArray(data) && data.length > 0;
}

// ---------------------------------------------------------------------------
// Proměnné šablon

/** Odkaz do portálu. Vypršelý se vymění za nový, stejně jako v RPC ensure_portal_token – zákazník by jinak dostal nefunkční. */
async function ensurePortalToken(svc: SupabaseClient, ticket: TicketRow, uzavrena: boolean): Promise<string | null> {
  const stary = ticket.portal_token;
  if (stary && !odkazVyprsel({ portal_token_expires_at: ticket.portal_token_expires_at ?? null })) return stary;
  const platnost = uzavrena ? new Date(Date.now() + PLATNOST_ODKAZU_PO_UZAVRENI_MS).toISOString() : null;
  // Stejný tvar jako RPC ensure_portal_token: 24 bajtů → base64url bez '='.
  for (let attempt = 0; attempt < 3; attempt++) {
    const bytes = new Uint8Array(24);
    crypto.getRandomValues(bytes);
    const token = btoa(String.fromCharCode(...bytes)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
    const zapis = svc.from("tickets").update({ portal_token: token, portal_token_expires_at: platnost }).eq("id", ticket.id);
    // Jen dokud je tam pořád ten starý (nebo žádný) – souběžný běh ho mohl vyměnit.
    const { error } = await (stary ? zapis.eq("portal_token", stary) : zapis.is("portal_token", null));
    if (!error) break;
    if (error.code !== "23505") break; // jiná chyba než kolize – nemá smysl opakovat
  }
  const { data } = await svc.from("tickets").select("portal_token, portal_token_expires_at").eq("id", ticket.id).maybeSingle();
  const radek = data as { portal_token?: string | null; portal_token_expires_at?: string | null } | null;
  const token = radek?.portal_token ?? null;
  if (token) {
    ticket.portal_token = token;
    ticket.portal_token_expires_at = radek?.portal_token_expires_at ?? null;
  }
  // Výměna se nepovedla: radši zpráva bez odkazu než s nefunkčním.
  if (odkazVyprsel({ portal_token_expires_at: ticket.portal_token_expires_at ?? null })) return null;
  return token;
}

async function buildVars(
  svc: SupabaseClient,
  ctx: ServiceCtx,
  ticket: TicketRow,
  days: number,
  templateText: string,
  extraVars: Record<string, string> = {},
): Promise<Record<string, string>> {
  const repairs = parseRepairs(ticket.performed_repairs);
  const total = computeFinalPrice(repairs, ticket.discount_type, toNumber(ticket.discount_value));

  // Token portálu se zakládá jen když ho šablona opravdu používá.
  let portalUrl = "";
  if (templateText.includes("portal_url")) {
    const token = await ensurePortalToken(svc, ticket, ctx.statuses.get(ticket.status)?.is_final === true);
    if (token) portalUrl = `${PORTAL_BASE_URL}?t=${encodeURIComponent(token)}`;
  }

  return {
    code: ticket.code ?? "",
    customer_name: ticket.customer_name ?? "",
    device_label: deviceLabel(ticket),
    status: ctx.statuses.get(ticket.status)?.label ?? ticket.status,
    total_price: formatPrice(total),
    notes: ticket.notes ?? "",
    expected_date: formatDateCz(ticket.expected_completion_at),
    days: String(days),
    portal_url: portalUrl,
    service_name: ctx.serviceName,
    service_phone: (ticket.branch_id && ctx.branches.get(ticket.branch_id)?.phone) || ctx.servicePhone,
    service_address: (ticket.branch_id && ctx.branches.get(ticket.branch_id)?.address) || ctx.serviceAddress,
    ...extraVars,
  };
}

// ---------------------------------------------------------------------------
// Akce – každá vrací [výsledek, detail]; nikdy nevyhazují.

/** Třetí prvek = zpráva neodešla jen kvůli minutovému stropu a má se zkusit později. */
type ActionOutcome = [RunResult, string | null, "pozdeji"?];

/** Umí servis poslat SMS? Nárok na modul a aktivní číslo; výsledek se drží v kontextu. */
async function smsUnavailableReason(svc: SupabaseClient, ctx: ServiceCtx): Promise<string | null> {
  // Nárok na modul SMS – stejně jako sms-send, ověřuje se na serveru.
  if (ctx.smsEntitled === null) {
    const { data, error } = await svc.rpc("has_entitlement", { p_service_id: ctx.serviceId, p_module: "sms" });
    ctx.smsEntitled = !error && data === true;
  }
  if (!ctx.smsEntitled) return "Modul SMS není pro servis aktivní";

  if (ctx.twilioNumber === undefined) {
    const { data } = await svc
      .from("service_phone_numbers")
      .select("twilio_number")
      .eq("service_id", ctx.serviceId)
      .eq("active", true)
      .maybeSingle();
    ctx.twilioNumber = (data as { twilio_number?: string } | null)?.twilio_number ?? null;
  }
  if (!ctx.twilioNumber) return "Servis nemá aktivní telefonní číslo pro SMS";
  return null;
}

async function actionSms(
  svc: SupabaseClient,
  ctx: ServiceCtx,
  ticket: TicketRow,
  template: string,
  days: number,
  extraVars: Record<string, string> = {},
  ucel: UcelSms = "servisni",
  /** Pevný klíč: stejná zpráva téhož pravidla se podruhé nezaplatí ani neodešle. */
  klic: string = `auto:${crypto.randomUUID()}`,
  /** Podmínka pravidla „Poslat i bez zapsaného souhlasu“. */
  povolBezSouhlasu = false,
): Promise<ActionOutcome> {
  const phoneRaw = strOrNull(ticket.customer_phone);
  if (!phoneRaw) return ["skipped", "Zákazník nemá telefon"];

  const unavailable = await smsUnavailableReason(svc, ctx);
  if (unavailable || !ctx.twilioNumber) return ["skipped", unavailable ?? "Servis nemá aktivní telefonní číslo pro SMS"];

  const accountSid = Deno.env.get("TWILIO_ACCOUNT_SID");
  const authToken = Deno.env.get("TWILIO_AUTH_TOKEN");

  const vars = await buildVars(svc, ctx, ticket, days, template, extraVars);
  /* Text upraví rozborSms stejně jako z chatu: bez typografických znaků a bez
     diakritiky (tu nechá jen SMS z vlastního čísla přes iPhone). Automatizace to dřív nedělala, takže česká zpráva letěla v UCS-2
     po 70 znacích – dvakrát dražší, než co ukazoval chat u téhož textu. */
  const sablona = substituteTemplate(template, vars).trim();
  if (!sablona) return ["skipped", "Prázdná zpráva po dosazení proměnných"];

  // Komunikační preference (sms_souhlasy): servisní SMS do odvolání,
  // recenze a marketing jen s výslovným souhlasem. Chyba ověření = neposílat.
  const telefon = normalizeE164(phoneRaw);
  // Jen povolené předvolby (výchozí +420 a +421) – nález S7.
  const predvolby = await predvolbySms(svc as unknown as SmsRpc, ctx.serviceId);
  if (!povolenaPredvolba(telefon, predvolby)) return ["skipped", hlaskaPredvolby(predvolby)];
  const { data: smi, error: smiErr } = await svc.rpc("sms_smi_poslat", {
    p_service: ctx.serviceId, p_telefon: telefon, p_ucel: ucel, p_odpoved: false,
  });
  if (smiErr || !smi) return ["error", "Souhlas zákazníka se SMS se nepodařilo ověřit."];
  const smiPoslat = (smi as { smi?: boolean }).smi === true;
  const duvod = (smi as { duvod?: string }).duvod;
  // Výjimka jen pro servisní zprávu bez záznamu o souhlasu; odvolání a STOP nikdy.
  const vyjimkaVlastniSim = !smiPoslat && povolBezSouhlasu && smiBezSouhlasu(ucel, duvod);
  if (!smiPoslat && !vyjimkaVlastniSim) {
    return ["skipped", duvod === "bez_souhlasu"
      ? `Zákazník nemá souhlas se SMS (${ucel === "recenze" ? "žádost o recenzi" : ucel === "marketing" ? "marketing" : "servisní SMS"}).`
      : "Zákazník SMS odvolal."];
  }

  // Číslo podle pobočky zakázky (telefon pobočky, jinak hlavní číslo servisu).
  const odesilatel = await cisloProOdeslani(svc as unknown as SmsRpc, ctx.serviceId, { telefon, ticketId: ticket.id });
  if (odesilatel === "chyba") return ["error", "Nepodařilo se vybrat číslo pro odeslání SMS."];
  if (!odesilatel) return ["skipped", "Servis nemá aktivní telefonní číslo pro SMS"];
  // Ze sdíleného čísla jobi se bez souhlasu neposílá nikdy.
  if (vyjimkaVlastniSim && odesilatel.druh !== "iphone") {
    return ["skipped", "Zákazník nemá souhlas se SMS (servisní SMS). Bez souhlasu jde poslat jen z vlastního čísla přes Jobi SMS."];
  }
  const iphone = odesilatel.druh === "iphone";
  if (!iphone && (!accountSid || !authToken)) return ["error", "SMS není nakonfigurována (TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN)"];

  // Identifikace servisu a STOP v první zprávě; segmenty a balíček se
  // počítají z toho, co skutečně odejde. Text se nezkracuje.
  const rozbor = rozborSms(sablona, ctx.serviceName, await jePrvniZprava(svc, ctx.serviceId, telefon), { doplnky: ctx.smsDoplnky, ucel, diakritika: iphone });
  if (rozbor.prilisDlouha) return ["error", `${hlaskaPrilisDlouha(rozbor)} Upravte šablonu automatizace.`];
  const body = rozbor.text;

  /* Balíček SMS – atomická rezervace pod zámkem servisu, stejná jako
     v sms-send (souběžné odeslání z chatu a z automatizace strop
     nepřetáhne). Automatizace dřív posílaly úplně mimo strop. */
  const potreba = rozbor.segmentu;
  const rezervace = await rezervujSms(svc as unknown as SmsKlient & SmsRpc, ctx.serviceId, potreba, klic, "automatizace", undefined, iphone);
  // Když se balíček nepodařilo ověřit, zpráva se neodesílá – běh skončí
  // jako chyba, ať je to v `automation_runs` vidět a dá se to zopakovat.
  if (rezervace.vysledek === "chyba") return ["error", `Balíček SMS se nepodařilo ověřit: ${rezervace.chyba}`];
  if (rezervace.vysledek === "vycerpano") return ["skipped", rezervace.zprava];
  if (rezervace.vysledek === "pojistka") {
    const detail = `Pojistka SMS (${rezervace.duvod}): ${rezervace.zprava}`;
    return jeMinutovyStrop(rezervace.duvod) ? ["skipped", detail, "pozdeji"] : ["skipped", detail];
  }
  if (rezervace.vysledek === "bez_naroku") return ["skipped", "Modul SMS není pro servis aktivní"];
  // Zpráva se stejným klíčem už odešla (nebo mohla odejít) – podruhé ne.
  if (rezervace.vysledek === "uz_odeslano") return ["ok", "SMS už odešla dřív, znovu se neposílá"];
  if (rezervace.vysledek === "nejiste") return ["ok", "SMS možná odešla dřív, znovu se neposílá"];
  if (rezervace.vysledek !== "rezervovano") return ["skipped", "SMS se už odesílá"];
  const rezervaceId = rezervace.id;

  const to = normalizeE164(phoneRaw);

  // Sdílené číslo: telefon s vazbou na jiný servis se nepřebírá (sms-send totéž).
  const vazba = await vazbaProOdeslani(svc as unknown as SmsRpc, ctx.serviceId, odesilatel.cislo, to);
  const zamitnuti = odmitnutiVazbou(vazba);
  if (zamitnuti) {
    await dokonciRezervaciSms(svc, rezervaceId, "uvolneno", null, `Vazba čísla: ${zamitnuti.code}`);
    return [zamitnuti.code === "chyba" ? "error" : "skipped", zamitnuti.error];
  }

  // Konverzace – stejně jako sms-send, ať se zpráva ukáže v chatu.
  let conversationId: string | null = null;
  const { data: existingConv } = await svc
    .from("sms_conversations")
    .select("id, customer_name, ticket_id")
    .eq("service_id", ctx.serviceId)
    .eq("customer_phone", to)
    .maybeSingle();
  if (existingConv) {
    conversationId = (existingConv as { id: string }).id;
    /* Připomínka nebo žádost o recenzi ke staré zakázce nesmí konverzaci
       odpojit od té, která se právě řeší – odpověď by se ukázala u staré. */
    const updates: Record<string, unknown> = ucel === "servisni" || !(existingConv as { ticket_id?: string | null }).ticket_id ? { ticket_id: ticket.id } : {};
    const cn = (existingConv as { customer_name?: string | null }).customer_name;
    if (!cn?.trim() && ticket.customer_name?.trim()) updates.customer_name = ticket.customer_name.trim().slice(0, 200);
    if (Object.keys(updates).length > 0) await svc.from("sms_conversations").update(updates).eq("id", conversationId);
  } else {
    const { data: newConv, error: convErr } = await svc
      .from("sms_conversations")
      .insert({
        service_id: ctx.serviceId,
        customer_phone: to,
        ticket_id: ticket.id,
        customer_name: ticket.customer_name?.trim().slice(0, 200) || null,
      })
      .select("id")
      .single();
    if (convErr || !newConv) {
      await dokonciRezervaciSms(svc, rezervaceId, "uvolneno", null, "Konverzaci se nepodařilo založit.");
      await poOdmitnutiTwilia(svc as unknown as SmsRpc, ctx.serviceId, odesilatel.cislo, to, vazba, null);
      return ["error", `Nepodařilo se založit konverzaci: ${convErr?.message ?? "?"}`];
    }
    conversationId = (newConv as { id: string }).id;
  }

  // Doručenky: Twilio bude hlásit sent / delivered / undelivered do sms-status.
  const statusCallback = urlDorucenek({ zUrl: Deno.env.get("TWILIO_STATUS_CALLBACK_URL"), supabaseUrl: Deno.env.get("SUPABASE_URL") });
  const odeslani = await odesliSms(svc as unknown as SmsRpc, odesilatel.druh, { serviceId: ctx.serviceId, rezervaceId, accountSid, authToken, from: odesilatel.cislo, to, body, statusCallback });
  if (odeslani.vysledek === "nejiste") {
    /* Zpráva mohla odejít. Neopakuje se (zákazník by dostal dvě), proto
       se běh nehlásí jako chyba – ta by spustila další pokus. Kvóta
       zůstává započítaná. */
    await dokonciRezervaciSms(svc, rezervaceId, "nejiste", null, odeslani.chyba);
    return ["ok", `SMS možná odeslána – ${odeslani.chyba}. Neopakuje se, aby zákazník nedostal zprávu dvakrát.`];
  }
  if (odeslani.vysledek === "odmitnuto") {
    await dokonciRezervaciSms(svc, rezervaceId, "uvolneno", null, `Twilio ${odeslani.httpStatus}: ${odeslani.zprava}`);
    await poOdmitnutiTwilia(svc as unknown as SmsRpc, ctx.serviceId, odesilatel.cislo, to, vazba, odeslani.code);
    if (jeOdhlaseniTwilio(odeslani.code)) return ["skipped", HLASKA_ODHLASENO];
    const code = odeslani.code != null ? ` (${odeslani.code})` : "";
    return ["error", `Twilio${code}: ${odeslani.zprava}`];
  }

  const twilioSid = odeslani.sid;
  await dokonciRezervaciSms(svc, rezervaceId, "odeslano", twilioSid);
  const { error: msgErr } = await svc.from("sms_messages").insert({
    conversation_id: conversationId,
    direction: "outbound",
    body,
    twilio_sid: twilioSid,
    status: odeslani.status,
    sms_rezervace_id: rezervaceId,
    zakazka_id: ticket.id,
    poslal_jak: "automaticky",
  });
  if (msgErr) return ["ok", `SMS odeslána (${twilioSid ?? "bez SID"}), ale nezapsala se do chatu: ${msgErr.message}`];
  return ["ok", `SMS na ${to}${twilioSid ? ` (${twilioSid})` : ""}`];
}

async function actionEmail(
  svc: SupabaseClient,
  ctx: ServiceCtx,
  ticket: TicketRow,
  subjectTpl: string,
  bodyTpl: string,
  days: number,
  extraVars: Record<string, string> = {},
  moznosti: {
    /** Přesná adresa (ověřená proti souhlasu); jinak e-mail ze zakázky. */
    komu?: string;
    /** Text za tělem bez dosazování proměnných (odkaz na odhlášení). */
    paticka?: string;
    /** Další hlavičky e-mailu (List-Unsubscribe). */
    hlavicky?: Record<string, string>;
    /** Resend Idempotency-Key – opakovaný požadavek se stejným klíčem neodešle druhý e-mail. */
    idempotencyKey?: string;
  } = {},
): Promise<ActionOutcome> {
  const to = moznosti.komu ?? strOrNull(ticket.customer_email);
  if (!to || !to.includes("@")) return ["skipped", "Zákazník nemá e-mail"];

  const resendKey = Deno.env.get("RESEND_API_KEY")?.trim();
  if (!resendKey) return ["error", "E-mail není nakonfigurován (RESEND_API_KEY)"];
  const fromEmail = Deno.env.get("RESEND_FROM_EMAIL")?.trim() || "Jobi <onboarding@resend.dev>";

  const vars = await buildVars(svc, ctx, ticket, days, `${subjectTpl}\n${bodyTpl}`, extraVars);
  const subject = substituteTemplate(subjectTpl, vars).trim() || `Zakázka ${vars.code}`.trim();
  const telo = substituteTemplate(bodyTpl, vars).trim();
  if (!telo) return ["skipped", "Prázdný text e-mailu po dosazení proměnných"];
  const text = telo + (moznosti.paticka ?? "");

  const html = [
    '<!DOCTYPE html><html><head><meta charset="utf-8"></head>',
    '<body style="margin:0;padding:24px 16px;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,Arial,sans-serif;background:#f9fafb">',
    '<div style="max-width:520px;margin:0 auto;background:#fff;border-radius:12px;padding:32px 24px;font-size:14px;color:#374151;line-height:1.6">',
    escapeHtml(text).replace(/\n/g, "<br>"),
    "</div>",
    `<p style="text-align:center;margin-top:16px;font-size:11px;color:#9ca3af">${escapeHtml(ctx.serviceName || "Odesláno přes jobi")}</p>`,
    "</body></html>",
  ].join("");

  const payload: Record<string, unknown> = { from: fromEmail, to: [to], subject, text, html };
  // Odpověď zákazníka patří pobočce, která má zařízení; bez jejího e-mailu servisu.
  const odpovedet = [ticket.branch_id ? ctx.branches.get(ticket.branch_id)?.email ?? "" : "", ctx.serviceEmail].find((e) => e.includes("@"));
  if (odpovedet) payload.reply_to = odpovedet;
  if (moznosti.hlavicky) payload.headers = moznosti.hlavicky;

  try {
    const res = await resendFetch({
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${resendKey}`,
        ...(moznosti.idempotencyKey ? { "Idempotency-Key": moznosti.idempotencyKey } : {}),
      },
      body: JSON.stringify(payload),
    }, { svc, serviceId: ctx.serviceId, druh: "automatizace" });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      if (res.status === 429 && jeMinutovyStrop(errText)) return ["skipped", "Pojistka e-mailů: minutový strop", "pozdeji"];
      return ["error", `Resend ${res.status}: ${errText.slice(0, 300)}`];
    }
    const data = (await res.json().catch(() => ({}))) as { id?: string };
    return ["ok", `E-mail na ${to}${data?.id ? ` (${data.id})` : ""}`];
  } catch (e) {
    return ["error", `Resend: ${errMsg(e)}`];
  }
}

async function actionSetStatus(svc: SupabaseClient, ctx: ServiceCtx, ticket: TicketRow, statusKey: string): Promise<ActionOutcome> {
  if (!ctx.statuses.has(statusKey)) return ["error", `Stav „${statusKey}“ v servisu neexistuje`];
  if (ticket.status === statusKey) return ["skipped", `Zakázka už je ve stavu „${ctx.statuses.get(statusKey)?.label ?? statusKey}“`];

  // Trigger ticket_history_log zapíše změnu do historie (changed_by = NULL = automatizace).
  const { error } = await svc.from("tickets").update({ status: statusKey }).eq("id", ticket.id).is("deleted_at", null);
  if (error) return ["error", `Změna stavu selhala: ${error.message}`];
  const from = ctx.statuses.get(ticket.status)?.label ?? ticket.status;
  ticket.status = statusKey;
  let dily = "";
  if (ctx.statuses.get(statusKey)?.is_final) {
    // Koncový stav odečítá díly ze skladu stejně, jako když ho nastaví člověk.
    const { data: odpis, error: odpisErr } = await svc.rpc("inventory_consume_ticket", { p_ticket_id: ticket.id });
    const pocet = Number((odpis as { consumed?: number } | null)?.consumed ?? 0);
    if (odpisErr) dily = " – díly se nepodařilo odečíst ze skladu, zkontrolujte zásobu ručně";
    else if (pocet > 0) dily = ` – díly odečtené ze skladu (${pocet})`;
  }
  return ["ok", `Stav „${from}“ → „${ctx.statuses.get(statusKey)?.label ?? statusKey}“${dily}`];
}

async function actionAddFee(
  svc: SupabaseClient,
  rule: Rule,
  ticket: TicketRow,
  name: string,
  amount: number,
  perDay: boolean,
  days: number,
): Promise<ActionOutcome> {
  // Poplatek vždy jen jednou na zakázku – i když once_per_ticket vypnul.
  if (await hasOkRun(svc, rule.id, ticket.id)) return ["skipped", "Poplatek už byl připsán"];

  const multiplier = perDay ? Math.max(0, days) : 1;
  // Poplatek jde do provedených oprav, odkud se počítá cena zakázky i doklad –
  // musí se proto zaokrouhlovat týmž vzorcem, ne vlastní kopií.
  const price = naHalere(amount * multiplier);
  if (!Number.isFinite(price) || price <= 0) return ["skipped", `Poplatek vyšel na ${price} Kč – nepřipisuje se`];

  // Aktuální seznam oprav znovu z DB, ať se nepřepíše, co mezitím přidal technik.
  const { data: fresh, error: readErr } = await svc.from("tickets").select("performed_repairs").eq("id", ticket.id).maybeSingle();
  if (readErr || !fresh) return ["error", `Nepodařilo se načíst opravy: ${readErr?.message ?? "zakázka nenalezena"}`];
  const current = Array.isArray((fresh as { performed_repairs?: unknown }).performed_repairs)
    ? ((fresh as { performed_repairs: unknown[] }).performed_repairs)
    : [];

  const label = perDay && days > 0 ? `${name} (${days} × ${formatujCastku(amount, "CZK")})` : name;
  const item = { id: `auto-${rule.id.slice(0, 8)}-${Date.now().toString(36)}`, name: label, type: "manual", price };
  const next = [...current, item];

  const { error } = await svc.from("tickets").update({ performed_repairs: next }).eq("id", ticket.id);
  if (error) return ["error", `Připsání poplatku selhalo: ${error.message}`];
  ticket.performed_repairs = next;
  return ["ok", `Připsáno „${label}“ ${formatujCastku(price, "CZK")}`];
}

async function actionNotify(svc: SupabaseClient, ctx: ServiceCtx, ticket: TicketRow, messageTpl: string, days: number): Promise<ActionOutcome> {
  const vars = await buildVars(svc, ctx, ticket, days, messageTpl);
  const content = substituteTemplate(messageTpl, vars).trim();
  if (!content) return ["skipped", "Prázdná poznámka po dosazení proměnných"];

  // ticket_comments: author text, author_id nullable (auth.users) → automatizace bez autora.
  const { error } = await svc.from("ticket_comments").insert({
    ticket_id: ticket.id,
    service_id: ctx.serviceId,
    author: "Automatizace",
    content,
  });
  if (error) return ["error", `Zápis poznámky selhal: ${error.message}`];
  return ["ok", `Poznámka: ${content.slice(0, 120)}`];
}


// ---------------------------------------------------------------------------
// Žádost o recenzi (akce review_request)

/**
 * Zákazník zakázky – podle customer_id, bez něj podle normalizovaného
 * telefonu. Chyba dotazu se vyhodí: když nevíme, jestli zákazník žádosti
 * nechce, neposílá se (běh skončí jako error a zkusí se ručně / příště).
 */
async function findReviewCustomer(
  svc: SupabaseClient,
  ctx: ServiceCtx,
  ticket: TicketRow,
  phoneE164: string | null,
): Promise<{ id: string; optOut: boolean } | null> {
  type Row = { id: string; neposilat_zadost_o_recenzi: boolean | null };
  if (ticket.customer_id) {
    const { data, error } = await svc
      .from("customers")
      .select("id, neposilat_zadost_o_recenzi")
      .eq("id", ticket.customer_id)
      .eq("service_id", ctx.serviceId)
      .maybeSingle();
    if (error) throw new Error(`Zákazníka se nepodařilo načíst: ${error.message}`);
    if (data) return { id: (data as Row).id, optOut: (data as Row).neposilat_zadost_o_recenzi === true };
  }
  if (phoneE164) {
    const { data, error } = await svc
      .from("customers")
      .select("id, neposilat_zadost_o_recenzi")
      .eq("service_id", ctx.serviceId)
      .eq("phone_norm", phoneE164)
      .limit(1);
    if (error) throw new Error(`Zákazníka se nepodařilo načíst: ${error.message}`);
    const row = ((data ?? []) as Row[])[0];
    if (row) return { id: row.id, optOut: row.neposilat_zadost_o_recenzi === true };
  }
  return null;
}

/** Poslední žádost stejnému zákazníkovi od `since` – přes zákazníka, telefon i e-mail. */
async function lastReviewRequestAt(
  svc: SupabaseClient,
  serviceId: string,
  since: Date,
  keys: { customerId: string | null; phone: string | null; email: string | null },
): Promise<Date | null> {
  const lookups: Array<[string, string]> = [];
  if (keys.customerId) lookups.push(["customer_id", keys.customerId]);
  if (keys.phone) lookups.push(["telefon", keys.phone]);
  if (keys.email) lookups.push(["email", keys.email]);
  let latest: Date | null = null;
  for (const [column, value] of lookups) {
    const { data, error } = await svc
      .from("zadosti_o_recenzi")
      .select("odeslano_at")
      .eq("service_id", serviceId)
      .eq(column, value)
      .gte("odeslano_at", since.toISOString())
      .order("odeslano_at", { ascending: false })
      .limit(1);
    if (error) throw new Error(`Předchozí žádosti se nepodařilo načíst: ${error.message}`);
    const at = ((data ?? []) as Array<{ odeslano_at: string }>)[0]?.odeslano_at;
    if (at && (!latest || new Date(at) > latest)) latest = new Date(at);
  }
  return latest;
}

async function actionReviewRequest(
  svc: SupabaseClient,
  ctx: ServiceCtx,
  rule: Rule,
  ticket: TicketRow,
  a: Extract<Action, { type: "review_request" }>,
  klic: string,
): Promise<ActionOutcome> {
  const c = rule.conditions ?? {};
  const now = new Date();
  const link = normalizujOdkazRecenze(a.review_url);
  const phoneRaw = strOrNull(ticket.customer_phone);
  const phoneE164 = phoneRaw ? normalizeE164(phoneRaw) : null;
  const email = maEmail(ticket.customer_email) ? String(ticket.customer_email).trim().toLowerCase() : null;
  const limitDays = platnyLimitDni(c.customer_cooldown_days ?? RECENZE_VYCHOZI.limitDni);
  const jenJednou = c.customer_once === true;
  const jenOsobni = c.review_only_walk_in === true;

  // Zakázka z webové objednávky: hodnocení řeší web servisu, Jobi nepošle nic
  // (ani SMS, ani e-mail). Kontroluje se před souhlasem, ať je v logu správný důvod.
  let zWebObjednavky = false;
  if (jenOsobni) {
    const { data: obj, error: objErr } = await svc
      .from("web_objednavky").select("id").eq("service_id", ctx.serviceId).eq("ticket_id", ticket.id).limit(1);
    if (objErr) throw new Error(`Objednávku zakázky se nepodařilo ověřit: ${objErr.message}`);
    zWebObjednavky = Array.isArray(obj) && obj.length > 0;
    if (zWebObjednavky) return ["skipped", DUVOD_Z_WEBOVE_OBJEDNAVKY];
  }

  const customer = await findReviewCustomer(svc, ctx, ticket, phoneE164);

  const { data: sentRows, error: sentErr } = await svc
    .from("zadosti_o_recenzi")
    .select("id")
    .eq("service_id", ctx.serviceId)
    .eq("ticket_id", ticket.id)
    .limit(1);
  if (sentErr) throw new Error(`Předchozí žádosti se nepodařilo načíst: ${sentErr.message}`);

  const last = await lastReviewRequestAt(svc, ctx.serviceId, jenJednou ? new Date(0) : zacatekLimitu(now, limitDays), {
    customerId: customer?.id ?? null,
    phone: phoneE164,
    email,
  });

  // Pravidlo s jiným spouštěčem než „po vydání“ (ručně přes API) stav nehlídá.
  const issued = rule.trigger.type === "ticket_issued"
    ? stavSpoustiRecenzi(ticket.status, [...ctx.statuses.values()], rule.trigger.status_keys)
    : true;

  const smsReason = phoneE164 ? await smsUnavailableReason(svc, ctx) : null;
  // Žádost o recenzi SMS jen se samostatným výslovným souhlasem. Bez něj se
  // NEPŘESMĚRUJE na e-mail – oprávnění k jinému kanálu se tím neověřuje;
  // žádost se přeskočí.
  if (phoneE164 && smsReason === null) {
    const { data: smi, error: smiErr } = await svc.rpc("sms_smi_poslat", { p_service: ctx.serviceId, p_telefon: phoneE164, p_ucel: "recenze", p_odpoved: false });
    if (smiErr) return ["error", "Souhlas se SMS se nepodařilo ověřit"];
    if ((smi as { smi?: boolean } | null)?.smi !== true) {
      return ["skipped", "Zákazník nemá souhlas se SMS se žádostí o recenzi (e-mailem se automaticky nenahrazuje)"];
    }
  }

  const verdict = posudKandidata({
    ted: now,
    smazana: !!ticket.deleted_at,
    vydanyStav: issued,
    odkaz: link,
    telefon: phoneE164,
    email,
    zakaznikNechce: customer?.optOut === true,
    odeslanoNaZakazku: Array.isArray(sentRows) && sentRows.length > 0,
    posledniZadost: last,
    limitDni: limitDays,
    jenJednou,
    jenOsobni,
    zWebObjednavky,
    smsDostupna: smsReason === null,
  });
  if (!verdict.ok) return ["skipped", verdict.duvod];

  const extraVars = { review_url: link ?? "" };
  let outcome: ActionOutcome;
  if (verdict.kanal === "sms") {
    outcome = await actionSms(svc, ctx, ticket, sablonaSOdkazem(String(a.template ?? "") || RECENZE_VYCHOZI.sms), 0, extraVars, "recenze", klic);
  } else {
    outcome = await actionEmail(
      svc,
      ctx,
      ticket,
      String(a.email_subject ?? "") || RECENZE_VYCHOZI.emailPredmet,
      sablonaSOdkazem(String(a.email_body ?? "") || RECENZE_VYCHOZI.emailText),
      0,
      extraVars,
      { idempotencyKey: klic },
    );
  }
  if (outcome[0] !== "ok") return outcome;

  // Záznam „odesláno“ – podle něj se hlídá limit N dní. Zpráva už odešla,
  // takže chyba zápisu běh neshodí, jen se ukáže v detailu.
  const { error: logErr } = await svc.from("zadosti_o_recenzi").insert({
    service_id: ctx.serviceId,
    rule_id: rule.id,
    ticket_id: ticket.id,
    customer_id: customer?.id ?? null,
    telefon: phoneE164,
    email,
    kanal: verdict.kanal,
  });
  const note = logErr ? ` (záznam o odeslání se neuložil: ${logErr.message})` : "";
  return ["ok", `Žádost o recenzi – ${outcome[1] ?? verdict.kanal}${note}`];
}

/** Zprávu zastavil minutový strop: naplánuje ji o chvíli později. false = nešlo, zapíše se jako přeskočená. */
async function odlozAkci(svc: SupabaseClient, rule: Rule, ticket: TicketRow, extra: EvalExtra): Promise<boolean> {
  const { error } = await svc.from("automation_schedule").insert({
    service_id: rule.service_id,
    rule_id: rule.id,
    ticket_id: ticket.id,
    run_at: new Date(Date.now() + ODKLAD_STROPU_MS).toISOString(),
    payload: { vyskyt: extra.eventId ?? extra.vyskyt ?? null, stav: ticket.status },
    detail: "Odloženo kvůli minutovému stropu zpráv",
  });
  // 23505 = tahle akce už ve frontě čeká.
  return !error || error.code === "23505";
}

// ---------------------------------------------------------------------------
// Vyhodnocení jednoho pravidla nad jednou zakázkou

async function evaluateRule(
  svc: SupabaseClient,
  ctx: ServiceCtx,
  rule: Rule,
  ticket: TicketRow,
  extra: EvalExtra,
  counters: Counters,
): Promise<ActionOutcome> {
  const days = extra.days ?? 0;
  const depth = extra.depth ?? 0;
  const prefix = extra.eventId ? `event:${extra.eventId} ` : "";
  const log = async (result: RunResult, detail: string | null): Promise<ActionOutcome> => {
    await logRun(svc, rule, ticket.id, result, detail ? `${prefix}${detail}` : prefix || null, counters);
    return [result, detail];
  };

  try {
    const c = rule.conditions ?? {};

    if (ticket.deleted_at) {
      return await log("skipped", "Zakázka je smazaná");
    }
    // skip_final se netýká stavu, na který pravidlo samo míří („při přepnutí
    // do Vyzvednuto → SMS“ by se jinak nikdy nespustilo).
    // Totéž platí pro „po vydání“ – vydaný stav je koncový z definice.
    const targetsCurrentStatus =
      ((rule.trigger.type === "status_change" || rule.trigger.type === "status_age") &&
        rule.trigger.status_key === ticket.status) ||
      rule.trigger.type === "ticket_issued";
    if (c.skip_final !== false && !targetsCurrentStatus && ctx.statuses.get(ticket.status)?.is_final) {
      return await log("skipped", `Zakázka je v koncovém stavu „${ctx.statuses.get(ticket.status)?.label ?? ticket.status}“`);
    }
    // Pravidla „ve stavu déle než“ spouští hodiny, ne člověk: v noci se zákazníkovi nepíše.
    // Bez řádku v logu, příští tik v denním okně to zkusí znovu.
    if (rule.trigger.type === "status_age" && (rule.action.type === "sms" || rule.action.type === "email") && vecerniKlid(new Date(), c.time_zone)) {
      return ["skipped", "Mimo denní dobu"];
    }
    // U status_age s repeat_hours rozhoduje odstup opakování (řeší se před voláním), ne once_per_ticket.
    const repeating = rule.trigger.type === "status_age" && !!rule.trigger.repeat_hours;
    if (c.once_per_ticket !== false && !repeating && (await hasOkRun(svc, rule.id, ticket.id))) {
      return await log("skipped", "Pravidlo už na této zakázce proběhlo");
    }
    if (c.require_phone && !strOrNull(ticket.customer_phone)) {
      return await log("skipped", "Zákazník nemá telefon");
    }
    if (c.require_email && !strOrNull(ticket.customer_email)?.includes("@")) {
      return await log("skipped", "Zákazník nemá e-mail");
    }
    // „Jen podle způsobu předání“: zakázka poštou nedostane SMS „připraveno
    // k vyzvednutí“. Rozhoduje, jak se zařízení vrací. Nevyplněné předání se bere jako osobní.
    if (predaniPlatiProAkci(rule.action.type)) {
      const mimoPredani = duvodMimoPredani(c.handoff_kind, zpusobProPravidlo(rule.trigger.type, ticket));
      if (mimoPredani) return await log("skipped", mimoPredani);
    }

    // Zákazník už v portálu rozhodl, jen zakázku zatím nikdo nepřesunul dál.
    if (c.quote_pending === true && ticket.quote_status !== "sent") {
      return await log("skipped", "Na zakázce není nabídka, která čeká na rozhodnutí zákazníka");
    }

    const a = rule.action;
    // Jednorázové pravidlo má na zakázce jediný klíč; opakované ho má pro každý výskyt.
    const jednou = c.once_per_ticket !== false && !repeating && a.type !== "review_request";
    const klic = klicOdeslani(rule.id, ticket.id, jednou ? "jednou" : extra.eventId ?? extra.vyskyt ?? crypto.randomUUID());
    let outcome: ActionOutcome;
    switch (a.type) {
      case "sms":
        outcome = await actionSms(svc, ctx, ticket, String(a.template ?? ""), days, {}, a.ucel === "marketing" ? "marketing" : "servisni", klic, c.bez_souhlasu === true);
        break;
      case "email":
        outcome = await actionEmail(svc, ctx, ticket, String(a.subject ?? ""), String(a.body ?? ""), days, {}, { idempotencyKey: klic });
        break;
      case "set_status":
        outcome = await actionSetStatus(svc, ctx, ticket, String(a.status_key ?? ""));
        break;
      case "add_fee":
        outcome = await actionAddFee(svc, rule, ticket, String(a.name ?? "Poplatek"), toNumber(a.amount) ?? 0, a.per_day === true, days);
        break;
      case "notify":
        outcome = await actionNotify(svc, ctx, ticket, String(a.message ?? ""), days);
        break;
      case "review_request":
        outcome = await actionReviewRequest(svc, ctx, rule, ticket, a, klic);
        break;
      default:
        outcome = ["error", `Neznámá akce „${(a as { type?: string }).type}“`];
    }

    if (outcome[2] === "pozdeji") {
      if (extra.opakovatelne) return outcome; // fronta i tik to zkusí samy
      if (await odlozAkci(svc, rule, ticket, extra)) return outcome;
    }
    await log(outcome[0], outcome[1]);

    // Přepnutí stavu spustí pravidla „při stavu“ pro nový stav – jen o jednu
    // úroveň, ať se dva vzájemně přepínající pravidla netočí donekonečna.
    if (a.type === "set_status" && outcome[0] === "ok" && depth === 0) {
      await runStatusChange(svc, ctx, ticket, ticket.status, depth + 1, counters);
    }
    return outcome;
  } catch (e) {
    return await log("error", errMsg(e));
  }
}

/** Pravidla status_change pro daný stav nad jednou zakázkou. */
async function runStatusChange(
  svc: SupabaseClient,
  ctx: ServiceCtx,
  ticket: TicketRow,
  statusKey: string,
  depth: number,
  counters: Counters,
  preloaded?: Rule[],
): Promise<void> {
  const rules = (preloaded ?? (await loadActiveRules(svc, ctx.serviceId))).filter(
    (r) => r.trigger.type === "status_change" && r.trigger.status_key === statusKey,
  );
  if (!rules.length) return;
  // Kdy zakázka do stavu vstoupila: dva souběžné požadavky tak mají stejný klíč.
  const { data: vstup } = await svc
    .from("ticket_history")
    .select("id")
    .eq("ticket_id", ticket.id)
    .eq("details->changes->status->>new", statusKey)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const vyskyt = `stav-${(vstup as { id?: string } | null)?.id ?? statusKey}`;
  for (const rule of rules) {
    await evaluateRule(svc, ctx, rule, ticket, { depth, vyskyt }, counters);
  }
}

// ---------------------------------------------------------------------------
// Plánovaný běh: status_age

async function runStatusAgeRule(svc: SupabaseClient, ctx: ServiceCtx, rule: Rule, now: Date, counters: Counters): Promise<void> {
  const t = rule.trigger as Extract<Trigger, { type: "status_age" }>;
  const afterHours = toNumber(t.after_hours) ?? 0;
  // Poplatek se na zakázku připisuje jen jednou – opakování by jen plnilo log.
  const repeatHours = rule.action.type === "add_fee" ? null : toNumber(t.repeat_hours);
  if (!t.status_key || afterHours <= 0) return;
  if ((rule.action.type === "sms" || rule.action.type === "email") && vecerniKlid(now, rule.conditions?.time_zone)) return;

  // Jen to, co je potřeba k výběru. Strop 200 platí pro odeslané, ne pro načtené:
  // vyřízené zakázky by jinak obsadily všechna místa a na novější by nedošlo.
  type Lehka = { id: string; status_changed_at: string | null; updated_at: string | null; created_at: string };
  const lehke: Lehka[] = [];
  for (let od = 0; od < MAX_PROJITYCH_ZAKAZEK; od += 1000) {
    const { data, error } = await svc
      .from("tickets")
      .select("id, status_changed_at, updated_at, created_at")
      .eq("service_id", ctx.serviceId)
      .eq("status", t.status_key)
      .is("deleted_at", null)
      .eq("ukazka", false)
      .order("created_at", { ascending: false })
      .order("id")
      .range(od, od + 999);
    if (error) {
      await logRun(svc, rule, null, "error", `Načtení zakázek: ${error.message}`, counters);
      return;
    }
    lehke.push(...((data ?? []) as Lehka[]));
    if ((data ?? []).length < 1000) break;
  }
  if (!lehke.length) return;
  const ids = lehke.map((x) => x.id);

  // Od kdy je zakázka ve stavu: poslední záznam historie, kde se stav přepnul
  // na status_key. Bez záznamu (import, starší data) updated_at, pak created_at.
  const since = new Map<string, Date>();
  for (let i = 0; i < ids.length; i += 100) {
    for (let od = 0; ; od += 1000) {
      const { data: hist, error: histErr } = await svc
        .from("ticket_history")
        .select("ticket_id, created_at")
        .in("ticket_id", ids.slice(i, i + 100))
        .eq("details->changes->status->>new", t.status_key)
        .order("created_at", { ascending: false })
        .order("id")
        .range(od, od + 999);
      if (histErr) {
        await logRun(svc, rule, null, "error", `Načtení historie: ${histErr.message}`, counters);
        return;
      }
      for (const h of (hist ?? []) as Array<{ ticket_id: string; created_at: string }>) {
        if (!since.has(h.ticket_id)) since.set(h.ticket_id, new Date(h.created_at));
      }
      if ((hist ?? []).length < 1000) break;
    }
  }

  // Poslední spuštění pravidla na každé zakázce (jakýkoli výsledek).
  const lastRun = new Map<string, { ran_at: Date; result: RunResult }>();
  for (let i = 0; i < ids.length; i += 100) {
    const davka = ids.slice(i, i + 100);
    /* Po stránkách: odpověď má nejvýš 1000 řádků. Zakázka, jejíž záznam by se
       nevešel, by vypadala jako „ještě neposláno“ a zákazník by dostal zprávu
       znovu. Ze stejného důvodu chyba čtení pravidlo zastaví. */
    for (let od = 0; ; od += 1000) {
      const { data: runs, error: runsErr } = await svc
        .from("automation_runs")
        .select("ticket_id, ran_at, result")
        .eq("rule_id", rule.id)
        .in("ticket_id", davka)
        .order("ran_at", { ascending: false })
        .order("id")
        .range(od, od + 999);
      if (runsErr) {
        await logRun(svc, rule, null, "error", `Načtení dřívějších spuštění: ${runsErr.message}`, counters);
        return;
      }
      for (const r of (runs ?? []) as Array<{ ticket_id: string; ran_at: string; result: RunResult }>) {
        if (!lastRun.has(r.ticket_id)) lastRun.set(r.ticket_id, { ran_at: new Date(r.ran_at), result: r.result });
      }
      if ((runs ?? []).length < 1000) break;
    }
  }

  let provedeno = 0;
  for (const lehka of lehke) {
    if (provedeno >= MAX_TICKETS_PER_RULE) break;
    const from = since.get(lehka.id) ?? new Date(lehka.status_changed_at ?? lehka.updated_at ?? lehka.created_at);
    const hoursInStatus = hoursBetween(from, now);
    if (!Number.isFinite(hoursInStatus) || hoursInStatus < afterHours) continue;

    // Dedupe potichu (bez řádku v logu), jinak by log rostl každých 15 minut.
    const last = lastRun.get(lehka.id);
    if (last) {
      const sinceRun = hoursBetween(last.ran_at, now);
      if (last.result === "ok") {
        if (!repeatHours || repeatHours <= 0) continue; // jednou na zakázku
        if (sinceRun < repeatHours) continue; // ještě neuběhl odstup opakování
      } else {
        // skipped / error: zkusit znovu nejdřív po odstupu opakování, resp. za den
        const retryAfter = repeatHours && repeatHours > 0 ? Math.min(repeatHours, RETRY_SKIPPED_HOURS) : RETRY_SKIPPED_HOURS;
        if (sinceRun < retryAfter) continue;
      }
    }

    // Celá zakázka až těsně před akcí – mezitím mohla změnit stav.
    const ticket = await loadTicket(svc, lehka.id);
    if (!ticket || ticket.status !== t.status_key) continue;
    provedeno += 1;
    const vysledek = await evaluateRule(svc, ctx, rule, ticket, {
      days: Math.floor(hoursInStatus / 24),
      vyskyt: `vek-${from.getTime()}-${last?.result === "ok" ? last.ran_at.getTime() : "poprve"}`,
      opakovatelne: true,
    }, counters);
    // Minutový strop: zbytek počká na další tik.
    if (vysledek[2] === "pozdeji") break;
  }
}

// ---------------------------------------------------------------------------
// Plánovaný běh: události portálu

const EVENT_MAP: Record<string, AutomationEvent> = {
  opened: "portal_opened",
  quote_approved: "quote_approved",
  quote_rejected: "quote_rejected",
  signed: "signed",
};

type PortalEvent = { id: string; ticket_id: string; type: string; created_at: string };

async function runEventRules(svc: SupabaseClient, ctx: ServiceCtx, rules: Rule[], now: Date, counters: Counters): Promise<void> {
  if (!rules.length) return;
  const sinceIso = new Date(now.getTime() - EVENT_LOOKBACK_MS).toISOString();
  const { data, error } = await svc
    .from("ticket_portal_events")
    .select("id, ticket_id, type, created_at")
    .eq("service_id", ctx.serviceId)
    .in("type", Object.keys(EVENT_MAP))
    .gte("created_at", sinceIso)
    .order("created_at", { ascending: true })
    .limit(MAX_TICKETS_PER_RULE * rules.length);
  if (error) {
    for (const rule of rules) await logRun(svc, rule, null, "error", `Načtení událostí portálu: ${error.message}`, counters);
    return;
  }
  const events = (data ?? []) as PortalEvent[];
  if (!events.length) return;

  const ticketCache = new Map<string, TicketRow | null>();

  for (const rule of rules) {
    const wanted = (rule.trigger as Extract<Trigger, { type: "event" }>).event;
    const mine = events.filter((e) => EVENT_MAP[e.type] === wanted);
    if (!mine.length) continue;

    // Už zpracované události tohoto pravidla (detail začíná „event:<id>“).
    const done: Array<{ detail: string | null; result: RunResult }> = [];
    let doneErr: { message: string } | null = null;
    for (let od = 0; ; od += 1000) {
      const { data: stranka, error: chyba } = await svc
        .from("automation_runs")
        .select("detail, result")
        .eq("rule_id", rule.id)
        .gte("ran_at", new Date(now.getTime() - EVENT_LOOKBACK_MS - 60 * 60 * 1000).toISOString())
        .like("detail", "event:%")
        .order("ran_at", { ascending: false })
        .order("id")
        .range(od, od + 999);
      if (chyba) { doneErr = chyba; break; }
      done.push(...((stranka ?? []) as typeof done));
      if ((stranka ?? []).length < 1000) break;
    }
    if (doneErr) {
      // Bez seznamu zpracovaných by se události poslaly znovu.
      await logRun(svc, rule, null, "error", `Načtení zpracovaných událostí: ${doneErr.message}`, counters);
      continue;
    }

    let processed = 0;
    // Nové nebo upravené pravidlo se netýká událostí, které se staly před ním.
    for (const ev of udalostiKeZpracovani(mine, done, rule.updated_at ?? null, MAX_POKUSU_UDALOSTI)) {
      if (processed >= MAX_TICKETS_PER_RULE) break;
      processed += 1;

      if (!ticketCache.has(ev.ticket_id)) ticketCache.set(ev.ticket_id, await loadTicket(svc, ev.ticket_id));
      const ticket = ticketCache.get(ev.ticket_id);
      if (!ticket) {
        await logRun(svc, rule, null, "skipped", `event:${ev.id} Zakázka nenalezena`, counters);
        continue;
      }
      await evaluateRule(svc, ctx, rule, ticket, { eventId: ev.id, opakovatelne: true }, counters);
    }
  }
}


// ---------------------------------------------------------------------------
// Plánovaný běh: fronta automation_schedule
//
// Řádky zakládá trigger public.automation_schedule_po_vydani (přepnutí do
// vydaného stavu). Tik vezme splatné (run_at ≤ teď), každý si „zamkne“
// přepnutím pending → processing (podmíněný UPDATE, takže dva souběžné tiky
// tentýž řádek nezpracují), ověří pravidlo, zakázku a denní okno a pravidlo
// vyhodnotí stejnou cestou jako ostatní spouštěče (evaluateRule → log v
// automation_runs). Výsledek se zapíše zpátky do řádku.

type ScheduleRow = {
  id: string;
  service_id: string;
  rule_id: string | null;
  ticket_id: string | null;
  kind: string;
  run_at: string;
  attempts: number;
  payload?: { vyskyt?: string | null; stav?: string } | null;
};

async function finishSchedule(
  svc: SupabaseClient,
  id: string,
  status: "pending" | "done" | "skipped" | "error" | "cancelled",
  detail: string | null,
  extra: Record<string, unknown> = {},
): Promise<void> {
  const { error } = await svc
    .from("automation_schedule")
    .update({
      status,
      detail: detail ? detail.slice(0, 2000) : null,
      processed_at: status === "pending" ? null : new Date().toISOString(),
      claimed_at: status === "pending" ? null : undefined,
      ...extra,
    })
    .eq("id", id);
  if (error) console.error("[automations-run] automation_schedule update:", error.message);
}

async function loadRuleById(svc: SupabaseClient, ruleId: string): Promise<Rule | null> {
  const { data, error } = await svc
    .from("automation_rules")
    .select("id, service_id, name, active, trigger, action, conditions, sort_order")
    .eq("id", ruleId)
    .maybeSingle();
  if (error) throw new CteniSelhalo(`automation_rules: ${error.message}`);
  const r = data as Rule | null;
  if (!r || !r.trigger || typeof r.trigger !== "object" || !r.action || typeof r.action !== "object") return null;
  return r;
}

/** Hlídá se denní okno? U žádosti o recenzi vždy, jinak jen když ho pravidlo má. */
function usesSendWindow(rule: Rule): boolean {
  const c = rule.conditions ?? {};
  return rule.action.type === "review_request" || c.send_from_hour != null || c.send_to_hour != null;
}

async function processScheduleRow(
  svc: SupabaseClient,
  row: ScheduleRow,
  ctxCache: Map<string, ServiceCtx>,
  ruleCache: Map<string, Rule | null>,
  now: Date,
  counters: Counters,
): Promise<void> {
  if (row.kind !== "rule" || !row.rule_id || !row.ticket_id) {
    await finishSchedule(svc, row.id, "cancelled", `Neznámý druh naplánované akce „${row.kind}“`);
    return;
  }

  if (!ruleCache.has(row.rule_id)) ruleCache.set(row.rule_id, await loadRuleById(svc, row.rule_id));
  const rule = ruleCache.get(row.rule_id) ?? null;
  // Pravidlo cizího servisu nad naší zakázkou se nesmí spustit ani omylem.
  if (!rule || rule.service_id !== row.service_id) {
    await finishSchedule(svc, row.id, "cancelled", "Pravidlo neexistuje");
    return;
  }
  if (!rule.active) {
    await finishSchedule(svc, row.id, "cancelled", "Pravidlo je vypnuté");
    return;
  }

  const ticket = await loadTicket(svc, row.ticket_id);
  if (!ticket || ticket.service_id !== row.service_id) {
    await finishSchedule(svc, row.id, "cancelled", "Zakázka nenalezena");
    return;
  }

  let ctx = ctxCache.get(row.service_id);
  if (!ctx) {
    ctx = await loadServiceCtx(svc, row.service_id);
    ctxCache.set(row.service_id, ctx);
  }

  // Bez platného předplatného se naplánovaná akce neprovede (zpráva by
  // odešla až po obnovení, pozdě). Pravidlo samo zůstává.
  if (ctx.pozastaveno) {
    await finishSchedule(svc, row.id, "skipped", `Automatizace pozastavené: ${ctx.pozastaveno}`);
    counters.skipped += 1;
    return;
  }

  // Zakázka mezitím odešla z vydaného stavu (reklamace, omyl) – nic neposílat.
  if (rule.trigger.type === "ticket_issued" && !ticket.deleted_at &&
      !stavSpoustiRecenzi(ticket.status, [...ctx.statuses.values()], rule.trigger.status_keys)) {
    const detail = `Zakázka už není ve vydaném stavu („${ctx.statuses.get(ticket.status)?.label ?? ticket.status}“)`;
    await logRun(svc, rule, ticket.id, "skipped", detail, counters);
    await finishSchedule(svc, row.id, "skipped", detail);
    return;
  }

  // Mimo denní okno se jen posune na jeho začátek – bez řádku v logu.
  if (usesSendWindow(rule)) {
    const c = rule.conditions ?? {};
    const window = platneOkno(c.send_from_hour ?? RECENZE_VYCHOZI.oknoOd, c.send_to_hour ?? RECENZE_VYCHOZI.oknoDo);
    const next = dalsiCasOdeslani(now, window, c.time_zone);
    if (next.getTime() > now.getTime()) {
      await finishSchedule(svc, row.id, "pending", "Mimo denní okno – posunuto", { run_at: next.toISOString() });
      return;
    }
  }

  // Odložená zpráva „při stavu“ už neplatí, když zakázka mezitím stav změnila.
  if (rule.trigger.type === "status_change" && ticket.status !== rule.trigger.status_key) {
    const detail = "Zakázka mezitím změnila stav";
    await logRun(svc, rule, ticket.id, "skipped", detail, counters);
    await finishSchedule(svc, row.id, "skipped", detail);
    return;
  }

  const [result, detail, pozdeji] = await evaluateRule(svc, ctx, rule, ticket, {
    vyskyt: row.payload?.vyskyt || `fronta-${row.id}`,
    opakovatelne: true,
  }, counters);
  if (pozdeji) {
    await finishSchedule(svc, row.id, "pending", detail, { run_at: new Date(now.getTime() + ODKLAD_STROPU_MS).toISOString() });
    return;
  }
  const attempts = row.attempts + 1;
  if (result === "error" && attempts < MAX_SCHEDULE_ATTEMPTS) {
    await finishSchedule(svc, row.id, "pending", detail, {
      run_at: new Date(now.getTime() + SCHEDULE_RETRY_MS).toISOString(),
      attempts,
    });
    return;
  }
  await finishSchedule(svc, row.id, result === "ok" ? "done" : result, detail);
}

async function runSchedule(svc: SupabaseClient, ctxCache: Map<string, ServiceCtx>, now: Date, counters: Counters): Promise<void> {
  // Řádky, které zůstaly rozpracované po pádu funkce, vrátit do fronty.
  const { error: staleErr } = await svc
    .from("automation_schedule")
    .update({ status: "pending", claimed_at: null })
    .eq("status", "processing")
    .lt("claimed_at", new Date(now.getTime() - STALE_CLAIM_MS).toISOString());
  if (staleErr) {
    // Typicky: migrace 20260927140000 ještě není nasazená. Ostatní spouštěče běží dál.
    console.error("[automations-run] automation_schedule:", staleErr.message);
    return;
  }

  const { data, error } = await svc
    .from("automation_schedule")
    .select("id, service_id, rule_id, ticket_id, kind, run_at, attempts, payload")
    .eq("status", "pending")
    .lte("run_at", now.toISOString())
    .order("run_at", { ascending: true })
    .limit(MAX_SCHEDULED_PER_TICK);
  if (error) {
    console.error("[automations-run] automation_schedule select:", error.message);
    counters.errors += 1;
    return;
  }

  const ruleCache = new Map<string, Rule | null>();
  for (const row of (data ?? []) as ScheduleRow[]) {
    // Zámek: jen když je řádek pořád pending (souběžný tik ho mohl vzít).
    const { data: claimed, error: claimErr } = await svc
      .from("automation_schedule")
      .update({ status: "processing", claimed_at: now.toISOString() })
      .eq("id", row.id)
      .eq("status", "pending")
      .select("id");
    if (claimErr || !Array.isArray(claimed) || claimed.length === 0) continue;

    try {
      await processScheduleRow(svc, row, ctxCache, ruleCache, now, counters);
    } catch (e) {
      counters.errors += 1;
      const attempts = row.attempts + 1;
      if (e instanceof CteniSelhalo && attempts < MAX_SCHEDULE_ATTEMPTS) {
        await finishSchedule(svc, row.id, "pending", errMsg(e), { run_at: new Date(now.getTime() + SCHEDULE_RETRY_MS).toISOString(), attempts });
        continue;
      }
      await finishSchedule(svc, row.id, "error", errMsg(e));
    }
  }
}

// ---------------------------------------------------------------------------
// Připomínky pravidelného servisu (E5, tabulka pripominky_servisu)
//
// Souhlas: evidence sms_souhlasy, druh marketing, zvlášť pro kanál a kontakt
// (SMS = telefon, e-mail = adresa). Ověřuje se těsně před odesláním.
// Odeslání nejvýš jednou: řádek se zamkne (odesila); chyba po předání
// poskytovateli ani pád uprostřed se automaticky neopakuje.

type PripominkaRow = { id: string; service_id: string; ticket_id: string; datum: string; kanal: "sms" | "email"; text: string; pokusy: number; odhlaseni_token: string };

async function finishPripominka(svc: SupabaseClient, id: string, stav: string, detail: string | null, extra: Record<string, unknown> = {}): Promise<void> {
  const { error } = await svc
    .from("pripominky_servisu")
    .update({ stav, detail: detail ? detail.slice(0, 2000) : null, updated_at: new Date().toISOString(), ...extra })
    .eq("id", id);
  if (error) console.error("[automations-run] pripominky_servisu update:", error.message);
}

/** Souhlas pro kanál a kontakt. „chyba“ = nepodařilo se ověřit, nic neodešlo (lze zopakovat). */
async function souhlasPripominky(
  svc: SupabaseClient,
  serviceId: string,
  kanal: "sms" | "email",
  kontakt: string,
): Promise<{ smi: true } | { smi: false; chyba?: boolean; duvod: string }> {
  const { data, error } = kanal === "sms"
    ? await svc.rpc("sms_smi_poslat", { p_service: serviceId, p_telefon: kontakt, p_ucel: "marketing", p_odpoved: false })
    : await svc.rpc("email_smi_poslat", { p_service: serviceId, p_email: kontakt });
  if (error || !data) return { smi: false, chyba: true, duvod: "Souhlas zákazníka se nepodařilo ověřit." };
  if ((data as { smi?: boolean }).smi === true) return { smi: true };
  const duvod = (data as { duvod?: string }).duvod;
  const co = kanal === "sms" ? "SMS" : "e-maily";
  return { smi: false, duvod: duvod === "bez_souhlasu" ? `Zákazník nemá souhlas s obchodními sděleními (${co}).` : `Zákazník souhlas s obchodními sděleními (${co}) odvolal.` };
}

async function processPripominka(
  svc: SupabaseClient,
  row: PripominkaRow,
  ctx: ServiceCtx,
  nastaveni: NastaveniPripominek,
  now: Date,
  counters: Counters,
): Promise<void> {
  if (ctx.pozastaveno) {
    await finishPripominka(svc, row.id, "preskoceno", `Automatizace pozastavené: ${ctx.pozastaveno}`, { claimed_at: null });
    counters.skipped += 1;
    return;
  }
  // loadTicket ukázku nevrací; smazaná zakázka = připomínka se ruší.
  const ticket = await loadTicket(svc, row.ticket_id);
  if (!ticket || ticket.service_id !== row.service_id || ticket.deleted_at) {
    await finishPripominka(svc, row.id, "zruseno", "Zakázka byla smazána", { claimed_at: null });
    return;
  }

  // Kontakt podle kanálu a souhlas právě k němu.
  const kontakt = row.kanal === "sms"
    ? (strOrNull(ticket.customer_phone) ? normalizeE164(String(ticket.customer_phone)) : null)
    : emailProSouhlas(ticket.customer_email);
  if (!kontakt) {
    counters.skipped += 1;
    await finishPripominka(svc, row.id, "preskoceno", row.kanal === "sms" ? "Zákazník nemá telefon." : "Zákazník nemá platný e-mail.", { claimed_at: null });
    return;
  }
  const souhlas = await souhlasPripominky(svc, ctx.serviceId, row.kanal, kontakt);
  if (!souhlas.smi) {
    if (souhlas.chyba) {
      // Nic neodešlo – bezpečné zkusit znovu za hodinu (nejvýš třikrát).
      counters.errors += 1;
      const pokusy = row.pokusy + 1;
      await finishPripominka(svc, row.id, pokusy < MAX_SCHEDULE_ATTEMPTS ? "planovano" : "chyba", souhlas.duvod, { pokusy, claimed_at: now.toISOString() });
      return;
    }
    counters.skipped += 1;
    await finishPripominka(svc, row.id, "preskoceno", souhlas.duvod, { claimed_at: null });
    return;
  }

  // Odeslání. actionSms souhlas, nárok na SMS i balíček ověří ještě jednou
  // bezprostředně před předáním Twiliu.
  let outcome: ActionOutcome;
  if (row.kanal === "sms") {
    outcome = await actionSms(svc, ctx, ticket, row.text, 0, {}, "marketing");
  } else {
    // Odkaz v textu vede na stránku appjobi.com/odhlaseni (Supabase na své
    // doméně HTML nezobrazí, jen jako text). Hlavička List-Unsubscribe míří
    // přímo na funkci: poštovní klient tam pošle POST jedním kliknutím (RFC 8058).
    const zaklad = (Deno.env.get("SUPABASE_URL") ?? "").replace(/\/$/, "");
    const web = (Deno.env.get("JOBI_WEB_URL") ?? "https://appjobi.com").replace(/\/$/, "");
    const t = encodeURIComponent(row.odhlaseni_token);
    const odkaz = `${web}/odhlaseni/?t=${t}`;
    const odkazPost = `${zaklad}/functions/v1/email-odhlaseni?t=${t}`;
    // Adresa se uloží před odesláním: odhlašovací odkaz musí fungovat, i kdyby
    // zápis výsledku po odeslání selhal.
    const { error: chybaAdresy } = await svc.from("pripominky_servisu").update({ odeslano_na: kontakt }).eq("id", row.id);
    if (chybaAdresy) {
      // Bez uložené adresy by odhlášení nefungovalo. Nic neodešlo, zkusí se znovu.
      counters.errors += 1;
      const pokusy = row.pokusy + 1;
      await finishPripominka(svc, row.id, pokusy < MAX_SCHEDULE_ATTEMPTS ? "planovano" : "chyba", "Adresu pro odhlášení se nepodařilo uložit", { pokusy, claimed_at: now.toISOString() });
      return;
    }
    outcome = await actionEmail(svc, ctx, ticket, nastaveni.predmet, row.text, 0, {}, {
      komu: kontakt,
      paticka: patickaOdhlaseni(odkaz),
      hlavicky: { "List-Unsubscribe": `<${odkazPost}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
      idempotencyKey: `pripominka-${row.id}`,
    });
  }

  const [vysledek, detail, pozdeji] = outcome;
  if (pozdeji === "pozdeji") {
    // Minutový strop: nic neodešlo, zkusí to další tik.
    await finishPripominka(svc, row.id, "planovano", detail, { claimed_at: null });
    return;
  }
  if (vysledek === "ok") {
    counters.ran += 1;
    await finishPripominka(svc, row.id, "odeslano", detail, { odeslano_at: now.toISOString(), claimed_at: null });
    return;
  }
  if (vysledek === "error") {
    // Po předání poskytovateli není jisté, že zpráva neodešla – bez
    // automatického opakování (žádné dvojí odeslání), k ruční kontrole.
    counters.errors += 1;
    await finishPripominka(svc, row.id, "chyba", detail, { pokusy: row.pokusy + 1, claimed_at: null });
    return;
  }
  counters.skipped += 1;
  await finishPripominka(svc, row.id, "preskoceno", detail, { claimed_at: null });
}

async function runPripominky(svc: SupabaseClient, ctxCache: Map<string, ServiceCtx>, now: Date, counters: Counters): Promise<void> {
  // Řádek zamčený déle než hodinu = funkce spadla uprostřed odesílání. Není
  // jisté, jestli zpráva odešla, proto se znovu neposílá.
  const { error: staleErr } = await svc
    .from("pripominky_servisu")
    .update({ stav: "chyba", detail: "Odesílání se přerušilo – zkontrolujte, zda zpráva odešla, a případně naplánujte znovu.", updated_at: now.toISOString() })
    .eq("stav", "odesila")
    .lt("claimed_at", new Date(now.getTime() - STALE_CLAIM_MS).toISOString());
  if (staleErr) {
    // Migrace 20261217100000 ještě není nasazená – nic dalšího.
    console.error("[automations-run] pripominky_servisu:", staleErr.message);
    return;
  }

  // Hrubý výběr podle UTC (+1 den kvůli pásmům napřed); přesný „dnes“
  // a okno 9–19 h se hlídá podle pásma každého servisu zvlášť.
  const zitraUtc = new Date(now.getTime() + 24 * 3600_000).toISOString().slice(0, 10);
  const nastaveniCache = new Map<string, NastaveniPripominek>();
  const data: PripominkaRow[] = [];
  // Vypnuté servisy svoje připomínky ve frontě nechávají. Strop proto platí až
  // pro připomínky zapnutých, jinak by na ně kvůli cizím řádkům nedošlo.
  for (let od = 0; od < MAX_PROJITYCH_ZAKAZEK && data.length < MAX_SCHEDULED_PER_TICK; od += 500) {
    const { data: stranka, error } = await svc
      .from("pripominky_servisu")
      .select("id, service_id, ticket_id, datum, kanal, text, pokusy, odhlaseni_token")
      .eq("stav", "planovano")
      .lte("datum", zitraUtc)
      .or(`claimed_at.is.null,claimed_at.lt.${new Date(now.getTime() - SCHEDULE_RETRY_MS).toISOString()}`)
      .order("datum", { ascending: true })
      .order("id")
      .range(od, od + 499);
    if (error) {
      console.error("[automations-run] pripominky_servisu select:", error.message);
      counters.errors += 1;
      return;
    }
    const radky = (stranka ?? []) as PripominkaRow[];
    const nove = [...new Set(radky.map((r) => r.service_id))].filter((id) => !nastaveniCache.has(id));
    if (nove.length) {
      const { data: nast, error: nastErr } = await svc.from("service_settings").select("service_id, config").in("service_id", nove);
      if (nastErr) {
        console.error("[automations-run] service_settings:", nastErr.message);
        counters.errors += 1;
        return;
      }
      const podle = new Map(((nast ?? []) as Array<{ service_id: string; config: unknown }>).map((n) => [n.service_id, n.config]));
      for (const id of nove) nastaveniCache.set(id, nastaveniPripominek((podle.get(id) ?? {}) as Record<string, unknown>));
    }
    data.push(...radky.filter((r) => nastaveniCache.get(r.service_id)?.zapnuto));
    if (radky.length < 500) break;
  }

  const prilisStare = new Date(now.getTime() - OPOZDENI_PRIPOMINKY_DNI * 24 * 3600_000).toISOString().slice(0, 10);
  for (const row of data.slice(0, MAX_SCHEDULED_PER_TICK)) {
    const nastaveni = nastaveniCache.get(row.service_id)!;
    // Servis připomínky zapnul až dlouho po termínu – text už neplatí.
    if (row.datum < prilisStare) {
      await finishPripominka(svc, row.id, "preskoceno", `Termín připomínky je o víc než ${OPOZDENI_PRIPOMINKY_DNI} dní zpátky – neposílá se.`);
      counters.skipped += 1;
      continue;
    }
    if (!jeCasPripominky(row.datum, nastaveni.casovaZona, now)) continue;

    // Zámek: jen když je řádek pořád naplánovaný (souběžný tik ho mohl vzít).
    const { data: claimed, error: claimErr } = await svc
      .from("pripominky_servisu")
      .update({ stav: "odesila", claimed_at: now.toISOString() })
      .eq("id", row.id)
      .eq("stav", "planovano")
      .select("id");
    if (claimErr || !Array.isArray(claimed) || claimed.length === 0) continue;

    try {
      let ctx = ctxCache.get(row.service_id);
      if (!ctx) {
        ctx = await loadServiceCtx(svc, row.service_id);
        ctxCache.set(row.service_id, ctx);
      }
      await processPripominka(svc, row, ctx, nastaveni, now, counters);
    } catch (e) {
      counters.errors += 1;
      const pokusy = row.pokusy + 1;
      if (e instanceof CteniSelhalo && pokusy < MAX_SCHEDULE_ATTEMPTS) {
        await finishPripominka(svc, row.id, "planovano", errMsg(e), { pokusy, claimed_at: now.toISOString() });
        continue;
      }
      // Neočekávaná chyba: nevíme, v jaké fázi – bez opakování.
      await finishPripominka(svc, row.id, "chyba", errMsg(e), { pokusy: row.pokusy + 1, claimed_at: null });
    }
  }
}

// ---------------------------------------------------------------------------
// Vstupy

async function handleScheduled(svc: SupabaseClient, body: Record<string, unknown>): Promise<Response> {
  const secret = typeof body.secret === "string" ? body.secret : "";
  const { data: expected, error: secretErr } = await svc.rpc("automations_cron_secret");
  if (secretErr || typeof expected !== "string" || !expected) {
    await zapisChybu(svc, "automations-run", "planovac", "Plánovač automatizací nemá tajemství.");
    return json({ error: "Plánovač není nastaven" }, 503);
  }
  if (!secret || !secretsEqual(secret, expected)) return json({ error: "Forbidden" }, 403);

  const counters: Counters = { ran: 0, skipped: 0, errors: 0 };
  const now = new Date();

  let rules: Rule[];
  try {
    rules = (await loadActiveRules(svc)).filter((r) => r.trigger.type === "status_age" || r.trigger.type === "event");
  } catch (e) {
    await zapisChybu(svc, "automations-run", "pravidla", "Pravidla automatizací se nepodařilo načíst.");
    return json({ error: errMsg(e) }, 500);
  }

  const byService = new Map<string, Rule[]>();
  for (const r of rules) {
    const list = byService.get(r.service_id) ?? [];
    list.push(r);
    byService.set(r.service_id, list);
  }

  const ctxCache = new Map<string, ServiceCtx>();
  for (const [serviceId, serviceRules] of byService) {
    let ctx: ServiceCtx;
    try {
      ctx = await loadServiceCtx(svc, serviceId);
      ctxCache.set(serviceId, ctx);
    } catch (e) {
      await zapisChybu(svc, "automations-run", "kontext", "Kontext servisu pro automatizace se nepodařilo načíst.", { serviceId });
      counters.errors += 1;
      continue;
    }
    // Pozastavené automatizace: nic nevyhodnocovat ani nelogovat.
    if (ctx.pozastaveno) continue;

    for (const rule of serviceRules.filter((r) => r.trigger.type === "status_age")) {
      try {
        await runStatusAgeRule(svc, ctx, rule, now, counters);
      } catch (e) {
        await logRun(svc, rule, null, "error", errMsg(e), counters);
      }
    }

    try {
      await runEventRules(svc, ctx, serviceRules.filter((r) => r.trigger.type === "event"), now, counters);
    } catch (e) {
      console.error(`[automations-run] události portálu ${serviceId}:`, errMsg(e));
      counters.errors += 1;
    }
  }

  // Fronta naplánovaných akcí (žádost o recenzi po vydání…) – nezávisle na
  // tom, jestli má servis pravidla status_age / event.
  try {
    await runSchedule(svc, ctxCache, now, counters);
  } catch (e) {
    await zapisChybu(svc, "automations-run", "fronta", "Fronta naplánovaných akcí selhala.");
    counters.errors += 1;
  }

  // Připomínky pravidelného servisu (E5) – vlastní fronta, vypnuté servisy čekají.
  try {
    await runPripominky(svc, ctxCache, now, counters);
  } catch (e) {
    await zapisChybu(svc, "automations-run", "pripominky", "Připomínky servisu selhaly.");
    counters.errors += 1;
  }

  return json({ ok: true, ...counters });
}

async function handleImmediate(req: Request, svc: SupabaseClient, body: Record<string, unknown>): Promise<Response> {
  const authHeader = req.headers.get("Authorization") ?? req.headers.get("authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) return json({ error: "Missing or invalid authorization header" }, 401);
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const anonKey = verejnyKlic()!;
  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false },
  });
  const { data: userRes, error: userErr } = await userClient.auth.getUser();
  if (userErr || !userRes?.user) return json({ error: "Unauthorized", detail: userErr?.message }, 401);
  if (mfaChybi(req, userRes?.user)) return odpovedMfa(corsHeaders);
  const userId = userRes.user.id;

  const serviceId = strOrNull(body.service_id);
  const ticketId = strOrNull(body.ticket_id);
  const event = strOrNull(body.event);
  // `status_key` z těla nerozhoduje, co se spustí – jen se porovná se zakázkou, viz níž.
  if (!serviceId || !ticketId) return json({ error: "Missing required fields: service_id, ticket_id" }, 400);
  if (event !== "status_change" && event !== "ticket_created") {
    return json({ error: "event musí být status_change nebo ticket_created" }, 400);
  }
  const ohlasenyStav = strOrNull(body.status_key);

  // Členství: pod RLS uživatel vidí jen vlastní řádek (nebo jako owner/admin celý servis).
  const { data: membership, error: memErr } = await userClient
    .from("service_memberships")
    .select("service_id")
    .eq("service_id", serviceId)
    .eq("user_id", userId)
    .maybeSingle();
  if (memErr || !membership) return json({ error: "Nejste členem tohoto servisu" }, 403);

  const ticket = await loadTicket(svc, ticketId);
  if (!ticket) {
    // Ukázková zakázka: pravidla se schválně nespouští, to není chyba.
    const { data: ukazka } = await svc.from("tickets").select("id").eq("id", ticketId).eq("service_id", serviceId).eq("ukazka", true).maybeSingle();
    if (ukazka) return json({ ok: true, ran: 0, skipped: 0, errors: 0, ukazka: true });
  }
  if (!ticket || ticket.service_id !== serviceId) return json({ error: "Zakázka nenalezena" }, 404);

  /* Zakázka se načítá pod `service_role`, tedy mimo RLS – členství samo
     nestačí. Kdo je omezený na jednu pobočku, nesmí spouštět pravidla nad
     zakázkou z cizí pobočky: rozeslaly by zákazníkovi SMS a e-mail
     „zařízení je hotové" a akce `set_status` by mu zakázku i přepnula. */
  const { data: pobockaOk, error: pobockaErr } = await userClient.rpc("pobocka_povolena", {
    p_service_id: serviceId,
    p_branch_id: (ticket as { branch_id?: string | null }).branch_id ?? null,
  });
  if (pobockaErr || pobockaOk === false) {
    return json({ error: "Zakázka patří jiné pobočce" }, 403);
  }

  const counters: Counters = { ran: 0, skipped: 0, errors: 0 };
  let rules: Rule[];
  let ctx: ServiceCtx;
  try {
    [rules, ctx] = await Promise.all([loadActiveRules(svc, serviceId), loadServiceCtx(svc, serviceId)]);
  } catch (e) {
    return json({ error: errMsg(e) }, 500);
  }
  // Bez platného předplatného se automaticky nic neposílá; aplikace dál
  // funguje, jen pravidla se nespouštějí.
  if (ctx.pozastaveno) return json({ ok: true, ...counters, pozastaveno: ctx.pozastaveno });

  // Dvě rychlé změny stavu = dva požadavky, ale zakázka už je v tom druhém.
  // První by jeho pravidla spustil podruhé; spustí je jen požadavek, který sedí.
  if (event === "status_change" && ohlasenyStav && ohlasenyStav !== ticket.status) {
    return json({ ok: true, ...counters, stav_se_zmenil: true });
  }

  if (event === "ticket_created") {
    for (const rule of rules.filter((r) => r.trigger.type === "ticket_created")) {
      await evaluateRule(svc, ctx, rule, ticket, { depth: 0 }, counters);
    }
  } else {
    /* Stav se bere ze zakázky, ne z těla požadavku. Dřív si volající mohl
       zvolit libovolný a spustit tím pravidla pro stav, ve kterém zakázka
       vůbec není – tedy třeba poslat zákazníkovi „zařízení je hotové“. */
    await runStatusChange(svc, ctx, ticket, ticket.status, 0, counters, rules);
  }

  return json({ ok: true, ...counters });
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const body = ((await req.json().catch(() => ({}))) ?? {}) as Record<string, unknown>;
    const svc = createClient(Deno.env.get("SUPABASE_URL")!, tajnyKlic()!, {
      auth: { persistSession: false },
    });

    if (body.mode === "scheduled") return await handleScheduled(svc, body);
    return await handleImmediate(req, svc, body);
  } catch (e) {
    await zapisChybu(
      createClient(Deno.env.get("SUPABASE_URL")!, tajnyKlic()!),
      "automations-run", "vyjimka", "Neočekávaná chyba automatizací.",
      { detail: { kod: e instanceof Error ? e.name : undefined } },
    );
    return json({ error: "Internal error", detail: errMsg(e) }, 500);
  }
});
