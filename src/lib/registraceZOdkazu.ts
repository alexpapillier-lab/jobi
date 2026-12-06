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
 */

/** Je v query `registrace` s hodnotou 1 / true / prázdnou (`?registrace`)? */
export function chceRegistraci(search: string): boolean {
  if (!search) return false;
  const p = new URLSearchParams(search.startsWith("?") ? search : `?${search}`);
  if (!p.has("registrace")) return false;
  const v = (p.get("registrace") ?? "").trim().toLowerCase();
  return v === "" || v === "1" || v === "true" || v === "ano";
}

/** Adresa bez parametru `registrace` (ostatní parametry, cesta i hash zůstanou). */
export function adresaBezRegistrace(pathname: string, search: string, hash: string): string {
  const p = new URLSearchParams(search.startsWith("?") ? search : `?${search}`);
  p.delete("registrace");
  const q = p.toString();
  return `${pathname}${q ? `?${q}` : ""}${hash}`;
}

function prectiZAdresy(): boolean {
  try {
    if (typeof window === "undefined" || !window.location) return false;
    const { pathname, search, hash } = window.location;
    if (!new URLSearchParams(search).has("registrace")) return false;
    const chce = chceRegistraci(search);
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
