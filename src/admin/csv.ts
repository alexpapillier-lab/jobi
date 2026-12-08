/**
 * Bezpečná buňka CSV pro exporty Owneru (oddělovač středník).
 *
 * Do exportů jdou i texty, které píší jiní: názvy servisů, kódy a hlášky chyb
 * z aplikace. Text začínající `=`, `+`, `-`, `@`, tabulátorem nebo CR by Excel
 * či Numbers spustil jako vzorec (CSV/formula injection, např.
 * `=HYPERLINK("https://…")`). Takový text dostane na začátek apostrof, čísla
 * (i záporná) zůstávají čísly. Uvozovky a oddělovače se escapují podle RFC 4180.
 */
const VZOREC = /^[=+\-@\t\r]/;
const CISLO = /^-?\d+([.,]\d+)?$/;

export function csvBunka(v: unknown, vzdyUvozovky = false): string {
  let s = v === null || v === undefined ? "" : String(v);
  if (VZOREC.test(s) && !CISLO.test(s)) s = `'${s}`;
  return vzdyUvozovky || /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
