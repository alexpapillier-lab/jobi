/**
 * Pozvánky do týmu na straně aplikace: stav pozvánky pro seznam v Týmu
 * a volání edge funkcí (vytvořit, poslat znovu, zrušit, odkaz, přijmout).
 *
 * Server vrací české věty a stabilní `code`; tady se jen vybere, co ukázat.
 * Odpověď Resendu ani technické detaily se do aplikace nedostanou.
 */
import { supabase } from "./supabaseClient";
import { kodChybyFunkce, textChybyFunkce } from "./edgeFunctionError";
import { datumText } from "../i18n/format";
import { tr, trD, trText, type TextKPrekladu } from "../i18n/preklad";

export type RolePozvanky = "member" | "admin" | "owner";

export type Pozvanka = {
  id: string;
  email: string;
  role: RolePozvanky | string;
  created_at: string;
  expires_at: string | null;
  invited_by?: string | null;
  email_stav?: "odeslano" | "neodeslano" | null;
  email_odeslan_at?: string | null;
  pocet_odeslani?: number | null;
};

const DEN = 86_400_000;

/** Role tak, jak se jmenuje v Týmu. */
export function nazevRolePozvanky(role: string): string {
  if (role === "owner") return tr("Vlastník");
  if (role === "admin") return tr("Administrátor");
  return tr("Člen");
}

export type StavPozvanky = {
  /** Krátký štítek do pilulky. */
  stitek: string;
  /** Barva pilulky (CSS proměnná s výchozí barvou). */
  barva: string;
  /** Delší věta pod e-mailem. */
  popis: string;
  vyprsela: boolean;
  /** E-mail se (naposledy) nepodařilo odeslat. */
  emailNeodesel: boolean;
};

const ZELENA = "var(--success-text)";
const ORANZOVA = "var(--warning-text)";
const CERVENA = "var(--danger-text)";

function zaDni(n: number): string {
  if (n <= 0) return tr("dnes");
  if (n === 1) return tr("zítra");
  if (n < 5) return tr("za {n} dny", { n });
  return tr("za {n} dní", { n });
}

function predDny(n: number): string {
  if (n <= 0) return tr("dnes");
  if (n === 1) return tr("včera");
  return tr("před {n} dny", { n });
}

/** Datum krátce česky („23. 12.“), s rokem jen když není letošní. */
export function datumKratce(iso: string, ted: Date = new Date()): string {
  const d = new Date(iso);
  const rok = d.getFullYear() !== ted.getFullYear();
  return datumText(d, { day: "numeric", month: "numeric", ...(rok ? { year: "numeric" as const } : {}) });
}

/** Stav čekající pozvánky pro seznam v Týmu. */
export function stavPozvanky(p: Pozvanka, ted: Date = new Date()): StavPozvanky {
  const konec = p.expires_at ? new Date(p.expires_at).getTime() : Number.POSITIVE_INFINITY;
  const zbyva = konec - ted.getTime();
  const emailNeodesel = p.email_stav === "neodeslano";
  const odeslano = p.email_odeslan_at
    ? tr("E-mail odešel {kdy}{pocet}.", { kdy: predDny(Math.floor((ted.getTime() - new Date(p.email_odeslan_at).getTime()) / DEN)), pocet: (p.pocet_odeslani ?? 0) > 1 ? ` (${p.pocet_odeslani}×)` : "" })
    : "";

  if (zbyva <= 0) {
    return {
      stitek: tr("Vypršela"),
      barva: CERVENA,
      popis: tr("Platnost skončila {datum} – pošlete ji znovu, nebo ji zrušte.", { datum: datumKratce(p.expires_at!, ted) }),
      vyprsela: true,
      emailNeodesel,
    };
  }
  const dni = Math.floor(zbyva / DEN);
  const vyprsi = tr("Vyprší {kdy} ({datum}).", { kdy: zaDni(dni), datum: datumKratce(p.expires_at!, ted) });
  if (emailNeodesel) {
    return {
      stitek: tr("E-mail neodešel"),
      barva: CERVENA,
      popis: tr("Pošlete znovu, nebo zkopírujte odkaz a pošlete ho sami. {vyprsi}", { vyprsi }),
      vyprsela: false,
      emailNeodesel,
    };
  }
  if (dni < 3) {
    return { stitek: tr("Brzy vyprší"), barva: ORANZOVA, popis: `${odeslano} ${vyprsi}`.trim(), vyprsela: false, emailNeodesel };
  }
  return { stitek: tr("Čeká na přijetí"), barva: ZELENA, popis: `${odeslano} ${vyprsi}`.trim(), vyprsela: false, emailNeodesel };
}

// ── Volání edge funkcí ───────────────────────────────────────────────────

/**
 * Věty, které k pozvánkám posílají serverové funkce (supabase/functions/invite*,
 * _shared/pozvanka.ts). Server píše jen česky; anglicky se přeloží tady.
 * Věta, která v seznamu není, zůstane, jak přišla.
 */
export const VETY_SERVERU: TextKPrekladu[] = [
  trText("Nejste přihlášeni. Přihlaste se a zkuste to znovu."),
  trText("Přihlášení vypršelo. Přihlaste se znovu."),
  trText("Neplatný požadavek na pozvánku."),
  trText("Zadejte e-mail a roli."),
  trText("Tohle nevypadá jako e-mailová adresa. Zkontrolujte ji prosím."),
  trText("Nejste členem tohoto servisu."),
  trText("Zvát nové členy může jen majitel nebo správce servisu."),
  trText("Roli majitele může přidělit jen majitel."),
  trText("Pozvánku se nepodařilo vytvořit. Zkuste to prosím znovu."),
  trText("Pozvánky spravuje jen vlastník nebo administrátor servisu."),
  trText("Pozvánka už nečeká – byla přijatá nebo zrušená. Obnovte seznam."),
  trText("Pozvánka odešla před chvílí. Znovu ji jde poslat za dvě minuty."),
  trText("Pozvánku se nepodařilo obnovit. Zkuste to prosím znovu."),
  trText("Pozvánku se nepodařilo poslat. Zkuste to prosím znovu."),
  trText("Pozvánky ruší jen vlastník nebo administrátor servisu."),
  trText("Váš účet je v tomto servisu pozastavený."),
  trText("Pozvánku se nepodařilo zrušit. Zkuste to prosím znovu."),
  trText("Pozvánka už neexistuje – mohla být mezitím přijatá nebo zrušená."),
  trText("Odkaz pozvánky vidí jen vlastník nebo administrátor servisu."),
  trText("Odkaz pozvánky se nepodařilo načíst. Zkuste to prosím znovu."),
  trText("Pozvánka už nečeká – byla přijatá nebo zrušená."),
  trText("Odesílání e-mailů není na serveru nastavené. Pošlete pozvanému odkaz sami (Kopírovat odkaz)."),
  trText("Odesílání e-mailů je teď dočasně pozastavené. Zkuste to později, nebo pošlete odkaz sami."),
  trText("Za poslední dobu odešlo příliš mnoho e-mailů. Zkuste to za chvíli, nebo pošlete odkaz sami."),
  trText("E-mailová adresa nevypadá platně. Zkontrolujte ji, případně pozvánku zrušte a pošlete znovu."),
  trText("E-mail se teď nepodařilo odeslat. Zkuste „Poslat znovu“, nebo pošlete odkaz sami."),
];

type Vysledek<T> = { ok: true; data: T } | { ok: false; chyba: string; kod: string | null };

async function zavolej<T>(funkce: string, body: Record<string, unknown>, vychozi: string): Promise<Vysledek<T>> {
  if (!supabase) return { ok: false, chyba: tr("Aplikace není připojená k internetu."), kod: null };
  try {
    const { data, error } = await supabase.functions.invoke(funkce, { body });
    if (error) return { ok: false, chyba: trD(await textChybyFunkce(error, vychozi)), kod: await kodChybyFunkce(error) };
    if (data?.error) return { ok: false, chyba: trD(String(data.error)), kod: typeof data.code === "string" ? data.code : null };
    return { ok: true, data: data as T };
  } catch (e) {
    return { ok: false, chyba: trD(await textChybyFunkce(e, vychozi)), kod: null };
  }
}

export type VysledekPozvani = {
  invite: Pozvanka;
  odkaz: string;
  opakovana: boolean;
  email_sent: boolean;
  email_skipped_reason?: string;
};

export const vytvorPozvanku = (serviceId: string, email: string, role: RolePozvanky) =>
  zavolej<VysledekPozvani>("invite_create", { mode: "current", serviceId, email: email.trim(), role }, tr("Pozvánku se nepodařilo vytvořit."));

export const posliPozvankuZnovu = (serviceId: string, inviteId: string) =>
  zavolej<{ expires_at: string; odkaz: string; novy_kod: boolean; email_sent: boolean; email_skipped_reason?: string }>(
    "invite-resend", { serviceId, inviteId }, tr("Pozvánku se nepodařilo poslat znovu."));

export const zrusPozvanku = (serviceId: string, inviteId: string) =>
  zavolej<{ ok: true }>("invite-delete", { serviceId, inviteId }, tr("Pozvánku se nepodařilo zrušit."));

export const odkazPozvanky = (serviceId: string, inviteId: string) =>
  zavolej<{ odkaz: string; platny: boolean }>("invite-get-token", { serviceId, inviteId }, tr("Odkaz pozvánky se nepodařilo načíst."));

export type InfoPozvanky = {
  email: string;
  serviceName: string;
  role: string;
  expiresAt: string | null;
  zve: string | null;
  maUcet: boolean;
};

export const nactiInfoPozvanky = (kod: string) =>
  zavolej<InfoPozvanky>("invite-info", { token: kod.trim() }, tr("Pozvánku se nepodařilo načíst."));

export type PrijataPozvanka = { serviceId: string; serviceName: string; role: string | null; uzClen: boolean };

export const prijmiPozvanku = (kod: string) =>
  zavolej<PrijataPozvanka>("invite-accept", { token: kod.trim() }, tr("Pozvánku se nepodařilo přijmout."));

/** Chyby přijetí, u kterých nemá smysl to zkoušet znovu (pozvánka je pryč nebo patří jinému účtu). */
export function jeKonecnaChybaPrijeti(kod: string | null): boolean {
  return kod === "invite_not_found" || kod === "invite_used" || kod === "invite_expired" || kod === "email_mismatch" || kod === "members_limit";
}
