/**
 * Stavebnice automatizací: pravidla „když X → udělej Y“ na servis.
 *
 * Datový model sdílí Nastavení (editor pravidel), Zakázky (spouštění při
 * změně stavu) a edge funkce `automations-run` (časové spouštěče přes
 * pg_cron, události portálu, vlastní vykonání akcí). Tenhle soubor je
 * jediné místo s typy a názvy – když se něco přidá, přidá se tady.
 */
import { supabase, getSupabaseClient } from "./supabaseClient";
import { supabaseFetch } from "./supabaseClient";

import { textChyby } from "../utils/errorNormalizer";
import { DRUH_PREDANI_LABELS, normalizujDruhyPredani, predaniPlatiProAkci, type DruhPredani } from "../../supabase/functions/_shared/zpusobPredani";
import { cesky, tr, trD, trN, trText } from "../i18n/preklad";
export { DRUHY_PREDANI, DRUH_PREDANI_LABELS, druhPredani, duvodMimoPredani, normalizujDruhyPredani, predaniPlatiProAkci, zpusobProPravidlo, type DruhPredani } from "../../supabase/functions/_shared/zpusobPredani";
export type TriggerType = "status_change" | "status_age" | "event" | "ticket_created" | "ticket_issued" | "manual";
/**
 * Akce obecného editoru pravidel. Žádost o recenzi (`review_request`) sem
 * schválně nepatří: má vlastní kartu, a části, které pracují se všemi
 * akcemi (editor, nápověda v nabídce stavů Zakázek), ji neumějí. Pravidla
 * s ní se poznají přes `isReviewRule` a obecné části je přeskakují.
 */
export type ActionType = "sms" | "email" | "set_status" | "add_fee" | "notify";
export type SpecialActionType = "review_request";
export type AutomationEvent = "quote_approved" | "quote_rejected" | "signed" | "portal_opened";

export type Trigger =
  | { type: "status_change"; status_key: string }
  /** Zakázka je ve stavu déle než `after_hours`; `repeat_hours` = opakovat každých N hodin (null = jednou). */
  | { type: "status_age"; status_key: string; after_hours: number; repeat_hours?: number | null }
  | { type: "event"; event: AutomationEvent }
  | { type: "ticket_created" }
  /**
   * N hodin po vydání zakázky. Neběží hned: přepnutí do vydaného stavu
   * založí databázový trigger řádek v `automation_schedule` s `run_at`
   * a plánovaný tik ho pak zpracuje. `status_keys` = stavy, které se
   * počítají jako vydání; prázdné = koncové stavy kromě storna a vrácení
   * bez opravy (`jeVydanyStav`).
   */
  | { type: "ticket_issued"; after_hours: number; status_keys?: string[] }
  /**
   * Rychlá odpověď v SMS chatu: nespouští se nikdy sama. Text se jen
   * nabídne v chatu (tlačítko Rychlé odpovědi) a předvyplní pole zprávy.
   * Edge funkce automations-run ho nevybírá (filtruje podle svých spouštěčů).
   */
  | { type: "manual" };

export type Action =
  | { type: "sms"; template: string; ucel?: "servisni" | "marketing" }
  | { type: "email"; subject: string; body: string }
  | { type: "set_status"; status_key: string }
  /** Připíše položku do provedených oprav; `per_day` = částka × dny od spuštěče. */
  | { type: "add_fee"; name: string; amount: number; per_day?: boolean }
  /** Interní poznámka k zakázce (komentář), vidí ji technik. */
  | { type: "notify"; message: string };

/**
 * Poděkování s odkazem na recenze: SMS, a když zákazník nemá telefon
 * (nebo servis SMS neumí), e-mail. `{{review_url}}` dosadí `review_url`.
 * Vykonává edge funkce automations-run (její kopie typu `Action` ji má).
 */
export type ReviewRequestAction = { type: "review_request"; review_url: string; template: string; email_subject: string; email_body: string };

/** Libovolná akce uložená v automation_rules (včetně těch s vlastní kartou). */
export type AnyAction = Action | ReviewRequestAction;

export type Conditions = {
  /** Nespouštět u zakázek v koncovém stavu. */
  skip_final?: boolean;
  /** Každé pravidlo na zakázku jen jednou (u status_age má přednost repeat_hours). */
  once_per_ticket?: boolean;
  /** Přeskočit, když zákazník nemá telefon / e-mail. */
  require_phone?: boolean;
  require_email?: boolean;
  /** Denní okno odeslání v místním čase (celé hodiny, od ≤ h < do). Jen u plánovaných akcí. */
  send_from_hour?: number;
  send_to_hour?: number;
  /** Časová zóna okna (IANA), výchozí Europe/Prague. */
  time_zone?: string;
  /** Žádost o recenzi stejnému zákazníkovi nejvýš jednou za N dní. */
  customer_cooldown_days?: number;
  /** Žádost o recenzi každému zákazníkovi jen jednou (má přednost před limitem dní). */
  customer_once?: boolean;
  /** Žádost o recenzi jen u osobních zakázek, ne u zakázek z webové objednávky. */
  review_only_walk_in?: boolean;
  /**
   * Jen zakázky s tímto druhem předání (vrácení handback_method, jinak handoff_method, převedený
   * přes `druhPredani`). Platí pro akce SMS a e-mail; prázdné / chybí =
   * bez omezení. Nevyplněný způsob předání se bere jako osobní.
   */
  handoff_kind?: DruhPredani[];
  /** Servisní SMS i bez zapsaného souhlasu, jen z vlastní SIM (Jobi SMS). STOP a odvolání platí vždy. */
  bez_souhlasu?: boolean;
  /** Jen dokud zákazník nerozhodl o odeslané cenové nabídce (quote_status = sent). */
  quote_pending?: boolean;
};

export type AutomationRule = {
  id: string;
  service_id: string;
  name: string;
  active: boolean;
  trigger: Trigger;
  action: Action;
  conditions: Conditions;
  sort_order: number;
  created_at?: string;
  updated_at?: string;
};

export type AutomationRun = {
  id: string;
  rule_id: string;
  ticket_id: string | null;
  service_id: string;
  ran_at: string;
  result: "ok" | "skipped" | "error";
  detail: string | null;
};

export const TRIGGER_LABELS: Record<TriggerType, string> = {
  status_change: trText("Zakázka se přepne do stavu"),
  status_age: trText("Zakázka je ve stavu déle než"),
  event: trText("Zákazník na portálu"),
  ticket_created: trText("Založí se nová zakázka"),
  ticket_issued: trText("Po vydání zakázky"),
  manual: trText("Jen ručně – rychlá odpověď v SMS chatu"),
};

export const ACTION_LABELS: Record<ActionType, string> = {
  sms: trText("Poslat SMS zákazníkovi"),
  email: trText("Poslat e-mail zákazníkovi"),
  set_status: trText("Přepnout zakázku do stavu"),
  add_fee: trText("Připsat poplatek do oprav"),
  notify: trText("Zapsat poznámku technikovi"),
};

/** Spouštěče, které má vlastní karta (Žádost o recenzi), ne obecný editor pravidel. */
export const SPECIAL_TRIGGERS: ReadonlySet<TriggerType> = new Set<TriggerType>(["ticket_issued", "manual"]);

/** Rychlá odpověď v SMS chatu (pravidlo se spouštěčem „manual“). */
export function isQuickReplyRule(rule: { trigger?: { type?: string } | null }): boolean {
  return rule.trigger?.type === "manual";
}

/** Pravidlo „Žádost o recenzi“ se spravuje kartou, ne obecným editorem. */
export type ReviewRule = Omit<AutomationRule, "action"> & { action: ReviewRequestAction };

/**
 * Je to pravidlo „Žádost o recenzi“? Řádek z databáze má typ AutomationRule,
 * ale akci review_request – proto se ptá na surový typ akce.
 */
export function isReviewRule(rule: { action?: { type?: string } | null }): rule is ReviewRule {
  return (rule.action as { type?: string } | null | undefined)?.type === "review_request";
}

/** Pravidlo žádosti o recenzi servisu (karta ho spravuje jako jediné; bere se první). */
export function findReviewRule(rules: ReadonlyArray<AutomationRule>): ReviewRule | null {
  for (const r of rules) if (isReviewRule(r)) return r as unknown as ReviewRule;
  return null;
}

export const EVENT_LABELS: Record<AutomationEvent, string> = {
  quote_approved: trText("schválí cenovou nabídku"),
  quote_rejected: trText("zamítne cenovou nabídku"),
  signed: trText("podepíše příjem"),
  portal_opened: trText("otevře odkaz na stav zakázky"),
};

/** Proměnné do šablon SMS a e-mailů. Stejný seznam dosazuje edge funkce. Na obrazovku přes `popisekPromenne`. */
export const TEMPLATE_VARIABLES: Array<{ key: string; label: string; sample: string }> = [
  { key: "code", label: trText("Číslo zakázky"), sample: "IRPAZ2601546" },
  { key: "customer_name", label: trText("Jméno zákazníka"), sample: "Jan Novák" }, // bez-prekladu: vzorová hodnota do náhledu zprávy
  { key: "device_label", label: trText("Zařízení", "jedno"), sample: "iPhone 13 Pro" },
  { key: "status", label: trText("Stav zakázky"), sample: "Připraveno k vyzvednutí" }, // bez-prekladu: vzorová hodnota do náhledu zprávy
  { key: "total_price", label: trText("Celková cena"), sample: "2 490,00" },
  { key: "notes", label: trText("Požadovaná oprava"), sample: "Výměna displeje" }, // bez-prekladu: vzorová hodnota do náhledu zprávy
  { key: "expected_date", label: trText("Předpokládané dokončení"), sample: "8. 9. 2026" },
  { key: "days", label: trText("Počet dní (u časových pravidel)"), sample: "3" },
  { key: "portal_url", label: trText("Odkaz na stav zakázky"), sample: "https://appjobi.com/z/?t=…" },
  { key: "service_name", label: trText("Název servisu"), sample: "Ukázkový servis Praha" }, // bez-prekladu: vzorová hodnota do náhledu zprávy
  { key: "service_phone", label: trText("Telefon servisu"), sample: "+420 773 118 472" },
  { key: "service_address", label: trText("Adresa servisu"), sample: "Dlouhá 12, 110 00 Praha" }, // bez-prekladu: vzorová hodnota do náhledu zprávy
];

/** Proměnné žádosti o recenzi: odkaz navíc, stav/cena/dny tam nedávají smysl. */
export const REVIEW_TEMPLATE_VARIABLES: Array<{ key: string; label: string; sample: string }> = [
  { key: "review_url", label: trText("Odkaz na recenze"), sample: "https://g.page/r/CaBcDeF/review" },
  ...TEMPLATE_VARIABLES.filter((v) => ["customer_name", "device_label", "code", "service_name", "service_phone", "service_address"].includes(v.key)),
];

/** Popisek proměnné v jazyce rozhraní („Zařízení“ je tu jedno, ne seznam). */
export const popisekPromenne = (v: { label: string }): string => trD(v.label, undefined, "jedno");

export function substituteTemplate(template: string, vars: Record<string, string>): string {
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => vars[k] ?? "");
}

/**
 * Lidská věta pro seznam pravidel: „Když … → …“. Česky se jí i pojmenuje
 * pravidlo bez názvu a ukládá se do databáze, proto se české znění nemění.
 */
export function describeRule(rule: AutomationRule | ReviewRule, statusLabel: (key: string) => string): string {
  const t = rule.trigger;
  if (isReviewRule(rule)) {
    return t.type === "ticket_issued"
      ? tr("{doba} po vydání zakázky → Požádat o recenzi (SMS, bez telefonu e-mail)", { doba: formatHours(t.after_hours) })
      : tr("Po vydání zakázky → Požádat o recenzi (SMS, bez telefonu e-mail)");
  }
  let when: string;
  switch (t.type) {
    case "status_change": when = tr("Zakázka se přepne do stavu „{stav}“", { stav: statusLabel(t.status_key) }); break;
    case "status_age": {
      const co = { doba: formatHours(t.after_hours), stav: statusLabel(t.status_key) };
      when = t.repeat_hours
        ? tr("Zakázka je ve stavu déle než {doba} ve stavu „{stav}“, opakovat každých {opakovat}", { ...co, opakovat: formatHours(t.repeat_hours) })
        : tr("Zakázka je ve stavu déle než {doba} ve stavu „{stav}“", co);
      break;
    }
    case "event": when = tr("Zákazník na portálu {udalost}", { udalost: trD(EVENT_LABELS[t.event]) }); break;
    case "ticket_issued": when = tr("{doba} po vydání zakázky", { doba: formatHours(t.after_hours) }); break;
    case "manual": return tr("Rychlá odpověď v SMS chatu");
    default: when = trD(TRIGGER_LABELS.ticket_created);
  }
  const a = rule.action;
  let then: string;
  switch (a.type) {
    case "sms": then = trD(ACTION_LABELS.sms); break;
    case "email": then = tr("Poslat e-mail zákazníkovi „{predmet}“", { predmet: a.subject }); break;
    case "set_status": then = tr("Přepnout zakázku do stavu „{stav}“", { stav: statusLabel(a.status_key) }); break;
    case "add_fee": {
      const co = { nazev: a.name, castka: a.amount };
      then = a.per_day ? tr("Připsat poplatek do oprav „{nazev}“ {castka} Kč za den", co) : tr("Připsat poplatek do oprav „{nazev}“ {castka} Kč", co);
      break;
    }
    default: then = trD(ACTION_LABELS.notify);
  }
  const druhy = predaniPlatiProAkci(a.type) ? normalizujDruhyPredani(rule.conditions?.handoff_kind) : [];
  const jen = druhy.length ? ` ${tr("(jen {druhy})", { druhy: druhy.map((d) => trD(DRUH_PREDANI_LABELS[d]).toLowerCase()).join(", ") })}` : "";
  return `${when} → ${then}${jen}`;
}

/** Název, který jobi doplní pravidlu bez názvu. Ukládá se do databáze, proto vždycky česky. */
export function automatickyNazev(rule: AutomationRule, statusLabel: (key: string) => string): string {
  return cesky(() => describeRule(rule, statusLabel));
}

/** Název pravidla na obrazovku: doplněný název se ukáže v jazyce rozhraní, vlastní tak, jak ho servis napsal. */
export function nazevPravidla(rule: AutomationRule, statusLabel: (key: string) => string): string {
  if (isReviewRule(rule)) return trD(rule.name);
  return !isQuickReplyRule(rule) && rule.name === automatickyNazev(rule, statusLabel) ? describeRule(rule, statusLabel) : rule.name;
}

export function formatHours(h: number): string {
  if (h % 24 === 0) return trN(h / 24, "{n} den", "{n} dny", "{n} dní");
  return trN(h, "{n} hodinu", "{n} hodiny", "{n} hodin");
}

export async function loadRules(serviceId: string): Promise<AutomationRule[]> {
  if (!supabase) return [];
  const { data, error } = await (supabase.from("automation_rules") as any)
    .select("*")
    .eq("service_id", serviceId)
    .order("sort_order", { ascending: true });
  if (error || !Array.isArray(data)) return [];
  return data as AutomationRule[];
}

export async function loadRuns(serviceId: string, limit = 50): Promise<AutomationRun[]> {
  if (!supabase) return [];
  const { data, error } = await (supabase.from("automation_runs") as any)
    .select("*")
    .eq("service_id", serviceId)
    .order("ran_at", { ascending: false })
    .limit(limit);
  if (error || !Array.isArray(data)) return [];
  return data as AutomationRun[];
}

/**
 * Okamžité spuštění pravidel pro událost v aplikaci (změna stavu, založení
 * zakázky). Volá edge funkci s JWT uživatele; časová pravidla a události
 * portálu vyhodnocuje server sám.
 */
export async function runAutomations(input: {
  serviceId: string;
  ticketId: string;
  event: "status_change" | "ticket_created";
  statusKey?: string;
}): Promise<{ ok: boolean; ran?: number; error?: string }> {
  const client = getSupabaseClient();
  if (!client) return { ok: false, error: tr("Supabase není k dispozici") };
  const { data: sessionData } = await client.auth.getSession();
  const token = sessionData?.session?.access_token;
  if (!token) return { ok: false, error: tr("Nepřihlášeno") };
  const url = (import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? "";
  try {
    const res = await supabaseFetch(`${url}/functions/v1/automations-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ service_id: input.serviceId, ticket_id: input.ticketId, event: input.event, status_key: input.statusKey ?? null }),
    });
    const raw = await res.text();
    let data: { ok?: boolean; ran?: number; error?: string } = {};
    try { if (raw) data = JSON.parse(raw); } catch { /* prázdná odpověď */ }
    if (!res.ok) return { ok: false, error: data.error ?? `HTTP ${res.status}` };
    return { ok: true, ran: data.ran };
  } catch (e) {
    return { ok: false, error: textChyby(e) };
  }
}
