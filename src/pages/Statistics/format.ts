/**
 * Formátovací pomůcky pro Statistiky.
 *
 * Drží se mimo komponenty, aby je mohly sdílet karty, graf i tabulka
 * (a aby `react-refresh/only-export-components` nekřičel na soubor,
 * který vyváží komponenty i funkce).
 */
import { datumText, localeJazyka } from "../../i18n/format";
import { jazyk } from "../../i18n/jazyk";
import { tr, trN } from "../../i18n/preklad";

// bez-prekladu-od: částky se řídí zemí servisu, ne jazykem
/**
 * Částka bez haléřů. V kartách se haléře nehodí – jen prodlužují číslo,
 * které se v užší kartě nemá kde zalomit (Kč je za nedělitelnou mezerou).
 */
export function formatCurrencyRounded(amount: number): string {
  return new Intl.NumberFormat("cs-CZ", {
    style: "currency",
    currency: "CZK",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(amount);
}

/** Zkrácená částka do osy grafu a popisků nad sloupci ("12 tis. Kč"). */
export function formatCurrencyCompact(amount: number): string {
  if (Math.abs(amount) < 10_000) return formatCurrencyRounded(amount);
  return new Intl.NumberFormat("cs-CZ", {
    style: "currency",
    currency: "CZK",
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(amount);
}

// bez-prekladu-do

/** Desetinné číslo podle jazyka („2,5“ / „2.5“). Na částky ne, ty se řídí zemí servisu. */
export function cislo(n: number, desetinnych = 1): string {
  return n.toLocaleString(localeJazyka(), { minimumFractionDigits: desetinnych, maximumFractionDigits: desetinnych });
}

/** Celé číslo s oddělovači tisíců. */
export function celeCislo(n: number): string {
  return n.toLocaleString(localeJazyka(), { maximumFractionDigits: 0 });
}

/** „12 %“ / „12%“. */
export function procenta(n: number, desetinnych = 0): string {
  return tr("{n} %", { n: cislo(n, desetinnych) });
}

/** Procentní body: „12 p. b.“ */
export function procentniBody(n: number, desetinnych = 0): string {
  return tr("{n} p. b.", { n: cislo(n, desetinnych) });
}

/** Počet dní s českým skloňováním ("1 den", "3 dny", "5 dní", "2,5 dne"). */
export function dny(n: number): string {
  const abs = Math.abs(n);
  if (!Number.isInteger(abs)) return tr("{n} dne", { n: cislo(abs) });
  return trN(abs, "{n} den", "{n} dny", "{n} dní");
}

/** Zkratky měsíců do osy grafu (ICU je pro cs-CZ nemá spolehlivě stejné). */
const MONTH_ABBR = ["led", "úno", "bře", "dub", "kvě", "čvn", "čvc", "srp", "zář", "říj", "lis", "pro"]; // bez-prekladu: jen česky, jinak datumText

/** "bře 26" */
export function monthLabelShort(year: number, monthIndex: number): string {
  const mesic = jazyk() === "cs" ? MONTH_ABBR[monthIndex] ?? "" : datumText(new Date(year, monthIndex, 1), { month: "short" });
  return `${mesic} ${String(year).slice(2)}`;
}

/** "březen 2026" */
export function monthLabelLong(year: number, monthIndex: number): string {
  return datumText(new Date(year, monthIndex, 1), { month: "long", year: "numeric" });
}

/** Skloňování "zakázka" podle počtu. */
export function zakazky(n: number): string {
  return trN(n, "{n} zakázka", "{n} zakázky", "{n} zakázek", { n: celeCislo(n) });
}

/** Doba zakázky: „—“, „5 h“, „3,2 dne“. */
export function formatDoba(days: number | null | undefined): string {
  if (days === null || days === undefined || !Number.isFinite(days) || days <= 0) return "—";
  if (days < 1) return `${Math.round(days * 24)} h`;
  return dny(Number(days.toFixed(1)));
}
