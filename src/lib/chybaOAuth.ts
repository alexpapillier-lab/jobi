/**
 * Chyby návratu z přihlášení přes Google / Apple (OAuth).
 *
 * Samostatný modul bez importu supabaseClient: supabaseClient.ts volá
 * `zachytChybuOAuthWeb` ještě před vytvořením klienta (stejně jako
 * overeniEmailu.ts), takže tu nesmí vzniknout cyklický import.
 */
import { trD, trText, type TextKPrekladu } from "../i18n/preklad";

/** Lidský text pro chybu, kterou Supabase vrátí v adrese po OAuth. */
export function textChybyOAuth(kod: string | null, popis: string | null): TextKPrekladu {
  const k = (kod ?? "").toLowerCase();
  const p = (popis ?? "").toLowerCase();
  if (k === "access_denied" || /access.?denied|cancel/.test(p)) return trText("Přihlášení bylo zrušeno.");
  if (k === "identity_already_exists" || /identity.*already.*(exists|linked)/.test(p)) {
    return trText("Tenhle účet u Google (nebo Apple) je už propojený s jiným účtem jobi.");
  }
  if (k === "email_exists" || /email.*(already|exists)/.test(p)) {
    return trText("Účet s tímhle e-mailem už existuje. Přihlaste se heslem a účty propojte v Nastavení → Můj účet.");
  }
  if (/signups? not allowed|signup.*disabled/.test(p) || k === "signup_disabled") return trText("Založení nového účtu tímhle způsobem teď není povolené.");
  return trText("Přihlášení se nepodařilo dokončit. Zkuste to znovu nebo se přihlaste e-mailem.");
}

/** Parametry návratu z OAuth, které se z webové adresy uklidí. */
const PARAMETRY_CHYBY = ["error", "error_code", "error_description"];

/**
 * Webová verze: chyba z OAuth přijde v adrese (`?error=…&error_description=…`,
 * u starších toků v `#…`). Bez úklidu by tam zůstala a klient Supabase by
 * ji jen zalogoval. Vrací text pro přihlašovací obrazovku a čistou adresu.
 * Adresy s `overeno=1` patří ověření e-mailu (overeniEmailu.ts).
 */
export function rozeberChybuOAuthWeb(href: string): { chyba: string; cistaAdresa: string } | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.searchParams.get("overeno") === "1") return null;
  const hash = new URLSearchParams(url.hash.replace(/^#/, ""));
  const z = url.searchParams.has("error") || url.searchParams.has("error_code") ? url.searchParams : hash.has("error") || hash.has("error_code") ? hash : null;
  if (!z) return null;
  const chyba = textChybyOAuth(z.get("error_code") ?? z.get("error"), z.get("error_description"));
  for (const p of PARAMETRY_CHYBY) url.searchParams.delete(p);
  if (z === hash) url.hash = "";
  return { chyba, cistaAdresa: url.pathname + url.search + url.hash };
}

/* ---------- chyba pro přihlašovací obrazovku ---------- */

const UDALOST_CHYBY = "jobi:chyba-prihlaseni-oauth";
/** Česky: chyba z adresy se čte dřív, než se načte slovník. Přeloží se až při zobrazení. */
let posledniChyba: string | null = null;

export function ohlasChybuOAuth(text: string): void {
  posledniChyba = text;
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(UDALOST_CHYBY, { detail: text }));
}

/** Chyba z návratu OAuth, která ještě nebyla ukázaná (a zapomene ji). */
export function vezmiChybuOAuth(): string | null {
  const c = posledniChyba;
  posledniChyba = null;
  return c && trD(c);
}

/** Přihlašovací obrazovka poslouchá chyby, které přijdou, až když je otevřená (Tauri). */
export function poslouchejChybyOAuth(fn: (text: string) => void): () => void {
  const h = (e: Event) => {
    posledniChyba = null;
    fn(trD(String((e as CustomEvent).detail ?? "")));
  };
  window.addEventListener(UDALOST_CHYBY, h);
  return () => window.removeEventListener(UDALOST_CHYBY, h);
}

/** Volá supabaseClient.ts před `createClient`: uklidí chybu OAuth z adresy. */
export function zachytChybuOAuthWeb(): void {
  if (typeof window === "undefined" || !window.location) return;
  const r = rozeberChybuOAuthWeb(window.location.href);
  if (!r) return;
  posledniChyba = r.chyba;
  try {
    window.history.replaceState(window.history.state, "", r.cistaAdresa);
  } catch {
    /* bez History API zůstane adresa, jak je */
  }
}

