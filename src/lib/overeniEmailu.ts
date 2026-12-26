/**
 * Ověření e-mailu při registraci: kam vede odkaz z e-mailu a co se stane,
 * když se po něm člověk vrátí do aplikace.
 *
 * Registrace posílá `emailRedirectTo` = adresa aplikace s `?overeno=1`.
 * Bez toho Supabase vzal Referer požadavku (https://appjobi.com/) a odkaz
 * z e-mailu vedl na úvodní stránku webu místo do /servis/.
 *
 * Po kliknutí na odkaz Supabase e-mail ověří na svém serveru a přesměruje
 * zpátky. V adrese přinese `?code=…` (PKCE) nebo tokeny v `#…`, případně
 * chybu (`error_code=otp_expired` …). Majitel chce, aby se člověk po ověření
 * normálně přihlásil heslem a viděl „E-mail je ověřený“. Proto se adresa
 * návratu uklidí JEŠTĚ PŘED vytvořením klienta Supabase (supabaseClient.ts)
 * – klient kód nevidí, nic nevyměňuje a nikoho automaticky nepřihlásí.
 * Uklízí se jen adresa s `overeno=1`; návrat z Apple a jiné adresy se nemění.
 */
import { trD, trText, type TextKPrekladu } from "../i18n/preklad";

export const PARAM_OVERENO = "overeno";

/** Výsledek návratu z odkazu v ověřovacím e-mailu. */
export type NavratZOvereni = { stav: "overeno" } | { stav: "chyba"; zprava: string };

/** Parametry, které po návratu z ověření nemají v adrese zůstat. */
const UKLIDIT = [PARAM_OVERENO, "code", "error", "error_code", "error_description", "type", "token_hash", "access_token", "refresh_token"];

export function textChybyOvereni(kod: string | null, popis: string | null): TextKPrekladu {
  const k = (kod ?? "").toLowerCase();
  const p = (popis ?? "").toLowerCase();
  if (k === "otp_expired" || /expired|invalid/.test(p)) {
    return trText("Odkaz z e-mailu už neplatí (vypršel, nebo už byl použitý). Zkuste se přihlásit – když e-mail ještě není ověřený, pošleme vám nový odkaz.");
  }
  return trText("E-mail se nepodařilo ověřit. Zkuste se přihlásit – když e-mail ještě není ověřený, pošleme vám nový odkaz.");
}

/**
 * Rozebere adresu po návratu z ověřovacího e-mailu. Bez `overeno=1` vrací
 * `navrat: null` a adresu nechává být.
 */
export function rozeberNavratZOvereni(href: string): { navrat: NavratZOvereni | null; cistaAdresa: string | null } {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return { navrat: null, cistaAdresa: null };
  }
  if (url.searchParams.get(PARAM_OVERENO) !== "1") return { navrat: null, cistaAdresa: null };

  const hash = new URLSearchParams(url.hash.replace(/^#/, ""));
  const kod = url.searchParams.get("error_code") ?? hash.get("error_code");
  const popis = url.searchParams.get("error_description") ?? hash.get("error_description");
  const chyba = url.searchParams.get("error") ?? hash.get("error");
  const navrat: NavratZOvereni = chyba || kod || popis ? { stav: "chyba", zprava: textChybyOvereni(kod, popis) } : { stav: "overeno" };

  for (const p of UKLIDIT) url.searchParams.delete(p);
  url.hash = "";
  return { navrat, cistaAdresa: url.pathname + (url.search ? url.search : "") };
}

let zachyceno: NavratZOvereni | null = null;

/**
 * Volá supabaseClient.ts před `createClient`. Přečte návrat z ověření,
 * uklidí adresu (kód ani tokeny v ní nezůstanou, klient je nezpracuje)
 * a výsledek si podrží pro přihlašovací obrazovku.
 */
export function zachytNavratZOvereni(): void {
  if (typeof window === "undefined" || !window.location) return;
  const { navrat, cistaAdresa } = rozeberNavratZOvereni(window.location.href);
  if (!navrat || cistaAdresa === null) return;
  zachyceno = navrat;
  try {
    window.history.replaceState(window.history.state, "", cistaAdresa);
  } catch {
    /* bez History API zůstane adresa, jak je – klient ji pak zpracuje sám */
  }
}

/** Co má přihlašovací obrazovka ukázat po návratu z ověření (nebo `null`). */
export function navratZOvereni(): NavratZOvereni | null {
  // Adresa se čte dřív, než se načte slovník, proto se překládá až tady.
  return zachyceno?.stav === "chyba" ? { ...zachyceno, zprava: trD(zachyceno.zprava) } : zachyceno;
}

/** Hláška už splnila účel (člověk se přihlásil nebo přepnul na registraci). */
export function zapomenNavratZOvereni(): void {
  zachyceno = null;
}

/**
 * Adresa webové aplikace (na appjobi.com /servis/) s parametry. Desktop
 * (Tauri, původ tauri://…) a jiné ne-http původy dostanou webovou adresu –
 * odkaz z e-mailu se stejně otevře v prohlížeči.
 */
export function adresaAplikace(parametry: Record<string, string> = {}, loc: Pick<Location, "protocol" | "origin"> = window.location): string {
  const web = /^https?:$/.test(loc.protocol);
  const url = web ? new URL(import.meta.env.BASE_URL || "/", loc.origin) : new URL("https://appjobi.com/servis/");
  for (const [k, v] of Object.entries(parametry)) url.searchParams.set(k, v);
  return url.toString();
}

/** Kam má vést odkaz z ověřovacího e-mailu. */
export function adresaPoOvereni(): string {
  return adresaAplikace({ [PARAM_OVERENO]: "1" });
}
