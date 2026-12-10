/**
 * Odkaz na Statistiky za konkrétní období – z e-mailového reportu
 * („Otevřít Statistiky“): /servis/?statistiky=2026-11&servis=<id>
 * nebo ?statistiky=2026-W45 pro týdenní report.
 *
 * Odkaz jen nastaví stránku a období; jestli člen Statistiky vidí,
 * rozhoduje aplikace jako vždy (can_view_statistics) a server čísla bez
 * práva nevydá. Servis se přepne jen na ten, ve kterém uživatel je.
 */
import { mondayOf, type PeriodType } from "./obdobi";

export type OdkazStatistik = { klic: string; servis: string | null };
export type ObdobiZOdkazu = { periodType: Extract<PeriodType, "month" | "week">; posun: number };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Přečte parametry z adresy; null, když tam odkaz na Statistiky není. */
export function precistOdkazStatistik(search: string): OdkazStatistik | null {
  const p = new URLSearchParams(search.startsWith("?") ? search : `?${search}`);
  const klic = (p.get("statistiky") ?? "").trim();
  if (!/^\d{4}-(\d{2}|W\d{2})$/.test(klic)) return null;
  const servis = (p.get("servis") ?? "").trim();
  return { klic, servis: UUID.test(servis) ? servis : null };
}

/** Adresa bez parametrů odkazu – ať se období nenastavuje při každém obnovení. */
export function adresaBezOdkazu(href: string): string {
  const url = new URL(href);
  url.searchParams.delete("statistiky");
  url.searchParams.delete("servis");
  return url.pathname + url.search + url.hash;
}

/** Pondělí ISO týdne `tyden` roku `rok` (místní čas). */
function pondeliIsoTydne(rok: number, tyden: number): Date {
  const ctvrty = new Date(rok, 0, 4);
  return new Date(rok, 0, 4 - ((ctvrty.getDay() + 6) % 7) + 7 * (tyden - 1));
}

/**
 * „2026-11“ → měsíc s posunem od aktuálního (−1 = minulý), „2026-W45“ →
 * týden. Budoucnost ani nesmysl nepřijme (null).
 */
export function obdobiZOdkazu(klic: string, now: Date): ObdobiZOdkazu | null {
  const m = /^(\d{4})-(\d{2})$/.exec(klic);
  if (m) {
    const rok = Number(m[1]);
    const mesic = Number(m[2]);
    if (mesic < 1 || mesic > 12) return null;
    const posun = rok * 12 + (mesic - 1) - (now.getFullYear() * 12 + now.getMonth());
    return posun <= 0 ? { periodType: "month", posun } : null;
  }
  const t = /^(\d{4})-W(\d{2})$/.exec(klic);
  if (t) {
    const tyden = Number(t[2]);
    if (tyden < 1 || tyden > 53) return null;
    const pondeli = pondeliIsoTydne(Number(t[1]), tyden);
    const posun = Math.round((pondeli.getTime() - mondayOf(now).getTime()) / (7 * 86_400_000));
    return posun <= 0 ? { periodType: "week", posun } : null;
  }
  return null;
}
