/**
 * Pozvánky do týmu na straně aplikace: stav pozvánky pro seznam v Týmu
 * a volání edge funkcí (vytvořit, poslat znovu, zrušit, odkaz, přijmout).
 *
 * Server vrací české věty a stabilní `code`; tady se jen vybere, co ukázat.
 * Odpověď Resendu ani technické detaily se do aplikace nedostanou.
 */
import { supabase } from "./supabaseClient";
import { kodChybyFunkce, textChybyFunkce } from "./edgeFunctionError";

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
  if (role === "owner") return "Vlastník";
  if (role === "admin") return "Administrátor";
  return "Člen";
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
  if (n <= 0) return "dnes";
  if (n === 1) return "zítra";
  if (n < 5) return `za ${n} dny`;
  return `za ${n} dní`;
}

function predDny(n: number): string {
  if (n <= 0) return "dnes";
  if (n === 1) return "včera";
  return `před ${n} dny`;
}

/** Datum krátce česky („23. 12.“), s rokem jen když není letošní. */
export function datumKratce(iso: string, ted: Date = new Date()): string {
  const d = new Date(iso);
  const rok = d.getFullYear() !== ted.getFullYear();
  return d.toLocaleDateString("cs-CZ", { day: "numeric", month: "numeric", ...(rok ? { year: "numeric" } : {}) });
}

/** Stav čekající pozvánky pro seznam v Týmu. */
export function stavPozvanky(p: Pozvanka, ted: Date = new Date()): StavPozvanky {
  const konec = p.expires_at ? new Date(p.expires_at).getTime() : Number.POSITIVE_INFINITY;
  const zbyva = konec - ted.getTime();
  const emailNeodesel = p.email_stav === "neodeslano";
  const odeslano = p.email_odeslan_at
    ? `E-mail odešel ${predDny(Math.floor((ted.getTime() - new Date(p.email_odeslan_at).getTime()) / DEN))}${(p.pocet_odeslani ?? 0) > 1 ? ` (${p.pocet_odeslani}×)` : ""}.`
    : "";

  if (zbyva <= 0) {
    return {
      stitek: "Vypršela",
      barva: CERVENA,
      popis: `Platnost skončila ${datumKratce(p.expires_at!, ted)} – pošlete ji znovu, nebo ji zrušte.`,
      vyprsela: true,
      emailNeodesel,
    };
  }
  const dni = Math.floor(zbyva / DEN);
  const vyprsi = `Vyprší ${zaDni(dni)} (${datumKratce(p.expires_at!, ted)}).`;
  if (emailNeodesel) {
    return {
      stitek: "E-mail neodešel",
      barva: CERVENA,
      popis: `Pošlete znovu, nebo zkopírujte odkaz a pošlete ho sami. ${vyprsi}`,
      vyprsela: false,
      emailNeodesel,
    };
  }
  if (dni < 3) {
    return { stitek: "Brzy vyprší", barva: ORANZOVA, popis: `${odeslano} ${vyprsi}`.trim(), vyprsela: false, emailNeodesel };
  }
  return { stitek: "Čeká na přijetí", barva: ZELENA, popis: `${odeslano} ${vyprsi}`.trim(), vyprsela: false, emailNeodesel };
}

// ── Volání edge funkcí ───────────────────────────────────────────────────

type Vysledek<T> = { ok: true; data: T } | { ok: false; chyba: string; kod: string | null };

async function zavolej<T>(funkce: string, body: Record<string, unknown>, vychozi: string): Promise<Vysledek<T>> {
  if (!supabase) return { ok: false, chyba: "Aplikace není připojená k internetu.", kod: null };
  try {
    const { data, error } = await supabase.functions.invoke(funkce, { body });
    if (error) return { ok: false, chyba: await textChybyFunkce(error, vychozi), kod: await kodChybyFunkce(error) };
    if (data?.error) return { ok: false, chyba: String(data.error), kod: typeof data.code === "string" ? data.code : null };
    return { ok: true, data: data as T };
  } catch (e) {
    return { ok: false, chyba: await textChybyFunkce(e, vychozi), kod: null };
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
  zavolej<VysledekPozvani>("invite_create", { mode: "current", serviceId, email: email.trim(), role }, "Pozvánku se nepodařilo vytvořit.");

export const posliPozvankuZnovu = (serviceId: string, inviteId: string) =>
  zavolej<{ expires_at: string; odkaz: string; novy_kod: boolean; email_sent: boolean; email_skipped_reason?: string }>(
    "invite-resend", { serviceId, inviteId }, "Pozvánku se nepodařilo poslat znovu.");

export const zrusPozvanku = (serviceId: string, inviteId: string) =>
  zavolej<{ ok: true }>("invite-delete", { serviceId, inviteId }, "Pozvánku se nepodařilo zrušit.");

export const odkazPozvanky = (serviceId: string, inviteId: string) =>
  zavolej<{ odkaz: string; platny: boolean }>("invite-get-token", { serviceId, inviteId }, "Odkaz pozvánky se nepodařilo načíst.");

export type InfoPozvanky = {
  email: string;
  serviceName: string;
  role: string;
  expiresAt: string | null;
  zve: string | null;
  maUcet: boolean;
};

export const nactiInfoPozvanky = (kod: string) =>
  zavolej<InfoPozvanky>("invite-info", { token: kod.trim() }, "Pozvánku se nepodařilo načíst.");

export type PrijataPozvanka = { serviceId: string; serviceName: string; role: string | null; uzClen: boolean };

export const prijmiPozvanku = (kod: string) =>
  zavolej<PrijataPozvanka>("invite-accept", { token: kod.trim() }, "Pozvánku se nepodařilo přijmout.");

/** Chyby přijetí, u kterých nemá smysl to zkoušet znovu (pozvánka je pryč nebo patří jinému účtu). */
export function jeKonecnaChybaPrijeti(kod: string | null): boolean {
  return kod === "invite_not_found" || kod === "invite_used" || kod === "invite_expired" || kod === "email_mismatch" || kod === "members_limit";
}
