/**
 * Přímý vstup do registrace z webu: odkaz `/servis/?registrace=1` otevře
 * přihlašovací obrazovku rovnou v režimu „Vytvořit účet“.
 *
 * Parametr se přečte jednou při načtení aplikace a hned se z adresy smaže
 * (history.replaceState, cesta i hash zůstanou). Jinak by po přepnutí na
 * „Mám už účet“ a obnovení stránky naskočila znovu registrace, a přihlášený
 * člověk by ji po odhlášení dostal místo přihlášení.
 *
 * Volba se zruší, když uživatel přepne na přihlášení, nebo když je už
 * přihlášený (App) – registrace z odkazu je jen pro toho, kdo účet nemá.
 *
 * E-mail s pozvánkou vede na `/servis/?registrace=1&pozvanka=KÓD`: kód se
 * uloží jako rozdělaná pozvánka (lib/pendingInvite), přihlašovací obrazovka
 * ho najde, sama pozvánku načte a doplní e-mail. Z adresy zmizí stejně jako
 * `registrace`, ať nezůstane v historii prohlížeče.
 */
import { setPendingInviteToken } from "./pendingInvite";

/** Kód z pozvánky v query – jen znaky, ze kterých se kódy skládají. */
export function kodPozvankyZAdresy(search: string): string | null {
  if (!search) return null;
  const p = new URLSearchParams(search.startsWith("?") ? search : `?${search}`);
  const kod = (p.get("pozvanka") ?? "").trim();
  return /^[A-Za-z0-9_-]{8,128}$/.test(kod) ? kod : null;
}

/** Je v query `registrace` s hodnotou 1 / true / prázdnou (`?registrace`)? */
export function chceRegistraci(search: string): boolean {
  if (!search) return false;
  const p = new URLSearchParams(search.startsWith("?") ? search : `?${search}`);
  if (!p.has("registrace")) return false;
  const v = (p.get("registrace") ?? "").trim().toLowerCase();
  return v === "" || v === "1" || v === "true" || v === "ano";
}

/** Adresa bez parametrů `registrace` a `pozvanka` (ostatní parametry, cesta i hash zůstanou). */
export function adresaBezRegistrace(pathname: string, search: string, hash: string): string {
  const p = new URLSearchParams(search.startsWith("?") ? search : `?${search}`);
  p.delete("registrace");
  p.delete("pozvanka");
  const q = p.toString();
  return `${pathname}${q ? `?${q}` : ""}${hash}`;
}

function prectiZAdresy(): boolean {
  try {
    if (typeof window === "undefined" || !window.location) return false;
    const { pathname, search, hash } = window.location;
    const p = new URLSearchParams(search);
    if (!p.has("registrace") && !p.has("pozvanka")) return false;
    const kod = kodPozvankyZAdresy(search);
    if (kod) setPendingInviteToken(kod);
    // Odkaz s pozvánkou je vždy pro toho, kdo se má zaregistrovat.
    const chce = chceRegistraci(search) || !!kod;
    window.history.replaceState(window.history.state, "", adresaBezRegistrace(pathname, search, hash));
    return chce;
  } catch {
    return false;
  }
}

let zOdkazu = prectiZAdresy();

/** Přišel uživatel odkazem na registraci (a volba ještě nebyla zrušená)? */
export function registraceZOdkazu(): boolean {
  return zOdkazu;
}

/** Zruší volbu: přepnutí na přihlášení, nebo už přihlášený uživatel. */
export function zrusRegistraciZOdkazu(): void {
  zOdkazu = false;
}
