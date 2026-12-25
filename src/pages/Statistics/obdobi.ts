/**
 * Období pro Statistiky – čistý výpočet hranic, bez Reactu, aby se dal
 * otestovat.
 *
 * Hranice počítá prohlížeč a posílá je serveru jako dva okamžiky, takže
 * „tenhle měsíc“ znamená měsíc v pásmu, ve kterém servis stojí (u nás
 * Evropa/Praha), ne v UTC. Zakázka založená 1. ledna v 00:30 patří do ledna,
 * i když v UTC je pořád 31. prosince.
 */
import { denMesic, nazevMesice } from "../../i18n/format";
import { jazyk } from "../../i18n/jazyk";
import { tr } from "../../i18n/preklad";

export type PeriodType = "all" | "today" | "week" | "month" | "quarter" | "year" | "custom";

export type DateRange = { start: Date; end: Date };

/** Období, pro která má smysl „předchozí období“ (stejná délka, o krok dozadu). */
export const COMPARABLE_PERIODS: PeriodType[] = ["today", "week", "month", "quarter", "year"];

export function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
}

export function endOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);
}

/** Pondělí týdne, do kterého spadá `d`. */
export function mondayOf(d: Date): Date {
  const day = d.getDay();
  const diff = d.getDate() - day + (day === 0 ? -6 : 1);
  return new Date(d.getFullYear(), d.getMonth(), diff, 0, 0, 0, 0);
}

/**
 * Datum z pole „Od“ / „Do“ (tvar RRRR-MM-DD) jako místní půlnoc.
 *
 * `new Date("2026-01-01")` je podle normy půlnoc **v UTC**. V Praze to ještě
 * vyjde na správný den, ale na počítači se západním pásmem (technik na
 * cestách, uživatel v Americe) by to byl 31. prosinec a vlastní období by
 * začínalo o den dřív. Datum z formuláře je vždycky místní.
 */
export function parseDatum(text: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(text.trim());
  if (m) {
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 0, 0, 0, 0);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(text);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function periodRange(period: PeriodType, customStart: string, customEnd: string, now: Date): DateRange | null {
  switch (period) {
    case "all":
      return null;
    case "today":
      return { start: startOfDay(now), end: endOfDay(now) };
    case "week":
      return { start: mondayOf(now), end: endOfDay(now) };
    case "month":
      return { start: new Date(now.getFullYear(), now.getMonth(), 1), end: endOfDay(now) };
    case "quarter": {
      const q = Math.floor(now.getMonth() / 3);
      return { start: new Date(now.getFullYear(), q * 3, 1), end: endOfDay(now) };
    }
    case "year":
      return { start: new Date(now.getFullYear(), 0, 1), end: endOfDay(now) };
    case "custom": {
      if (!customStart || !customEnd) return null;
      const start = parseDatum(customStart);
      const end = parseDatum(customEnd);
      if (!start || !end) return null;
      return { start: startOfDay(start), end: endOfDay(end) };
    }
    default:
      return null;
  }
}

/** Posun o celé měsíce; den v měsíci se ořízne na poslední den cílového měsíce (31. 3. → 28. 2.). */
export function shiftMonths(d: Date, months: number): Date {
  const target = new Date(d.getFullYear(), d.getMonth() + months, 1, d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds());
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(d.getDate(), lastDay));
  return target;
}

export function shiftDays(d: Date, days: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds());
}

/**
 * Předchozí období stejné délky – včera, minulý týden do stejného dne,
 * minulý měsíc do stejného dne… Aktuální období běží jen „do dneška“, takže
 * porovnávat ho s celým minulým měsícem by vždy vycházelo v neprospěch.
 */
export function previousPeriodRange(period: PeriodType, now: Date): DateRange | null {
  const current = periodRange(period, "", "", now);
  if (!current) return null;
  switch (period) {
    case "today":
      return { start: shiftDays(current.start, -1), end: shiftDays(current.end, -1) };
    case "week":
      return { start: shiftDays(current.start, -7), end: shiftDays(current.end, -7) };
    case "month":
      return { start: shiftMonths(current.start, -1), end: shiftMonths(current.end, -1) };
    case "quarter":
      return { start: shiftMonths(current.start, -3), end: shiftMonths(current.end, -3) };
    case "year":
      return { start: shiftMonths(current.start, -12), end: shiftMonths(current.end, -12) };
    default:
      return null;
  }
}

export function vObdobi(cas: string | number | Date, range: DateRange): boolean {
  const d = cas instanceof Date ? cas : new Date(cas);
  return d >= range.start && d <= range.end;
}

// ========================
// Posun o celá období (šipky ‹ › ve Statistikách)
// ========================

/** Období, která jde posouvat šipkami. „Vše“ a „Vlastní“ ne. */
export const POSUNUTELNA: PeriodType[] = ["today", "week", "month", "quarter", "year"];

/** Porovnání: s předchozím obdobím stejné délky, se stejným obdobím loni, nebo vůbec. */
export type RezimPorovnani = "predchozi" | "loni" | "vypnuto";

/**
 * Začátek období posunutého o `posun` celých období (0 = aktuální,
 * −1 = minulé…). Kladný posun se ořízne na 0 – budoucnost nemá čísla.
 */
function zacatekPosunuteho(period: PeriodType, posun: number, now: Date): Date | null {
  const p = Math.min(0, Math.trunc(posun));
  switch (period) {
    case "today":
      return shiftDays(startOfDay(now), p);
    case "week":
      return shiftDays(mondayOf(now), 7 * p);
    case "month":
      return new Date(now.getFullYear(), now.getMonth() + p, 1);
    case "quarter":
      return new Date(now.getFullYear(), Math.floor(now.getMonth() / 3) * 3 + 3 * p, 1);
    case "year":
      return new Date(now.getFullYear() + p, 0, 1);
    default:
      return null;
  }
}

/** Konec celého období, které začíná `start` (poslední milisekunda). */
function konecCelehoObdobi(period: PeriodType, start: Date): Date {
  switch (period) {
    case "today":
      return endOfDay(start);
    case "week":
      return endOfDay(shiftDays(start, 6));
    case "month":
      return endOfDay(new Date(start.getFullYear(), start.getMonth() + 1, 0));
    case "quarter":
      return endOfDay(new Date(start.getFullYear(), start.getMonth() + 3, 0));
    case "year":
      return endOfDay(new Date(start.getFullYear(), 11, 31));
    default:
      return endOfDay(start);
  }
}

/**
 * Hranice vybraného období. Aktuální období (posun 0) končí dneškem – jako
 * dřív; minulá období jsou celá (listopad = 1.–30. 11.).
 */
export function rozsahObdobi(
  period: PeriodType,
  posun: number,
  customStart: string,
  customEnd: string,
  now: Date,
): DateRange | null {
  if (!POSUNUTELNA.includes(period) || posun >= 0) return periodRange(period, customStart, customEnd, now);
  const start = zacatekPosunuteho(period, posun, now);
  if (!start) return null;
  return { start, end: konecCelehoObdobi(period, start) };
}

/**
 * Období k porovnání. U aktuálního (neuzavřeného) období se porovnává stejně
 * dlouhý úsek – 1.–10. prosince s 1.–10. listopadu, ne s celým listopadem,
 * jinak by každý měsíc vypadal jako propad. U minulých období celé předchozí
 * období. „Loni“ posune obě hranice o rok.
 */
export function rozsahPorovnani(
  period: PeriodType,
  posun: number,
  rezim: RezimPorovnani,
  now: Date,
): DateRange | null {
  if (rezim === "vypnuto" || !POSUNUTELNA.includes(period)) return null;
  const aktualni = rozsahObdobi(period, posun, "", "", now);
  if (!aktualni) return null;
  if (rezim === "loni") {
    return { start: shiftMonths(aktualni.start, -12), end: shiftMonths(aktualni.end, -12) };
  }
  if (posun >= 0) return previousPeriodRange(period, now);
  const start = zacatekPosunuteho(period, posun - 1, now)!;
  return { start, end: konecCelehoObdobi(period, start) };
}

/** 3. pád měsíce – „oproti listopadu“. */
const MESICE_3P = ["lednu", "únoru", "březnu", "dubnu", "květnu", "červnu", "červenci", "srpnu", "září", "říjnu", "listopadu", "prosinci"]; // bez-prekladu: jen česky, jinak nazevMesice

const kvartal = (d: Date): number => Math.floor(d.getMonth() / 3) + 1;

/** Popisek období do šipek: „Prosinec 2026“, „3. kvartál 2026“, „30. 11. – 6. 12. 2026“. */
export function popisObdobi(period: PeriodType, range: DateRange | null, posun: number): string {
  if (!range) return period === "all" ? tr("Celá historie") : tr("Zvolte datum od–do");
  const s = range.start;
  const e = range.end;
  switch (period) {
    case "today":
      return posun === 0 ? tr("Dnes") : posun === -1 ? tr("Včera") : `${denMesic(s)} ${s.getFullYear()}`;
    case "week":
      return posun === 0 ? tr("Tento týden") : `${denMesic(s)} – ${denMesic(e)} ${e.getFullYear()}`;
    case "month":
      return `${nazevMesice(s.getMonth())} ${s.getFullYear()}`;
    case "quarter":
      return tr("{kvartal}. kvartál {rok}", { kvartal: kvartal(s), rok: s.getFullYear() });
    case "year":
      return tr("Rok {rok}", { rok: s.getFullYear() });
    default:
      return `${denMesic(s)} ${s.getFullYear()} – ${denMesic(e)} ${e.getFullYear()}`;
  }
}

/** Krátký popis srovnávacího období do vět: „oproti listopadu“, „oproti stejnému období loni“. */
export function popisPorovnani(period: PeriodType, srovnani: DateRange | null, rezim: RezimPorovnani): string | null {
  if (!srovnani || rezim === "vypnuto") return null;
  if (rezim === "loni") return tr("oproti stejnému období loni");
  const s = srovnani.start;
  switch (period) {
    case "today":
      return tr("oproti předchozímu dni");
    case "week":
      return tr("oproti předchozímu týdnu");
    case "month":
      return tr("oproti {mesic}", { mesic: jazyk() === "cs" ? MESICE_3P[s.getMonth()] : nazevMesice(s.getMonth()) });
    case "quarter":
      return tr("oproti {kvartal}. kvartálu", { kvartal: kvartal(s) });
    case "year":
      return tr("oproti roku {rok}", { rok: s.getFullYear() });
    default:
      return tr("oproti předchozímu období");
  }
}
