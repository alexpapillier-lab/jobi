/**
 * DPH ve Statistikách.
 *
 * Ceny na zakázkách jsou tak, jak je servis zadává – u plátce s cenami
 * „včetně DPH“ tedy s daní. Náklady (ceny oprav v ceníku, nákupní ceny
 * dílů) se berou, jak jsou zadané. Dřív se zisk počítal jako tržby s DPH
 * minus náklady, takže byl nadsazený o daň, kterou servis odvede státu.
 *
 * Pravidla (rozhodnutí majitele 10. 12. 2026):
 *  - neplátce: žádný přepínač, částky beze změny;
 *  - plátce: výchozí „bez DPH“, přepínač na „s DPH“ (volba se pamatuje);
 *  - zisk a marže jsou VŽDY ze základu bez DPH – i když tržby ukazujeme
 *    s DPH, daň není peníz servisu.
 *
 * Sazba je výchozí sazba servisu (`services.default_vat_rate`). Zakázky
 * sazbu u jednotlivých oprav nemají; u snížené sazby je to odhad a stránka
 * to říká v „Jak se počítá“.
 */
import { localeJazyka } from "../../i18n/format";
import { tr, trD } from "../../i18n/preklad";
import type { Kpis, Rozpracovano } from "./kpi";
import type { MarginRow } from "./margin";
import type { MonthStat } from "./typy";
import type { ServerClen, ServerTechnik } from "../../lib/statistikyServer";
import {
  BEZ_PREPOCTU,
  upravClenaDph,
  upravDilDph,
  upravKpiDph,
  upravMesicDph,
  upravRadekDph,
  upravRozpracovanoDph,
  ziskZeZakladu,
  type DphServisu,
  type Prepocet,
  type RezimDph,
} from "../../../supabase/functions/_shared/statistikyDph.ts";

// Jádro (sazba, násobky, zisk ze základu) je sdílené s e-mailovým reportem,
// ať e-mail a stránka za stejné období ukazují stejná čísla.
export {
  BEZ_PREPOCTU,
  marzeDiluProcenta,
  prepocetDph,
  vetaODph,
  type DphServisu,
  type Prepocet,
  type RezimDph,
} from "../../../supabase/functions/_shared/statistikyDph.ts";

/** Štítek k tržbám na obrazovku; v `Prepocet` zůstává česky (jde i do exportu). */
export function stitekDph(p: Prepocet): string | null {
  return p.stitek && trD(p.stitek);
}

/** Věta o DPH do „Jak se počítá“ – česky totéž co `vetaODph` v e-mailovém reportu (hlídá dph.test.ts). */
export function vetaODphText(dph: DphServisu | null, rezim: RezimDph): string {
  if (!dph) return "";
  if (!dph.platce) return tr("Servis není plátce DPH – částky jsou tak, jak jsou na zakázkách.");
  const h = { sazba: dph.sazba.toLocaleString(localeJazyka()) };
  const zdroj = dph.cenySDph
    ? rezim === "s"
      ? tr("Ceny oprav jsou zadané s DPH, tržby jsou zobrazené včetně DPH (výchozí sazba servisu {sazba} %).", h)
      : tr("Ceny oprav jsou zadané s DPH, tržby jsou zobrazené bez DPH (výchozí sazba servisu {sazba} %).", h)
    : rezim === "s"
      ? tr("Ceny oprav jsou zadané bez DPH, tržby jsou zobrazené včetně DPH (výchozí sazba servisu {sazba} %).", h)
      : tr("Ceny oprav jsou zadané bez DPH, tržby jsou zobrazené bez DPH (výchozí sazba servisu {sazba} %).", h);
  return `${zdroj} ${tr("Zisk a marže jsou vždy bez DPH – daň není peníz servisu.")} ${tr("Náklady se berou, jak jsou zadané.")}`;
}

export function upravKpi(k: Kpis, p: Prepocet): Kpis {
  return upravKpiDph(k, p);
}

export function upravRadek(r: MarginRow, p: Prepocet): MarginRow {
  return upravRadekDph(r, p);
}

/** Měsíc nese tržbu a marži; náklady = tržba − marže. */
export function upravMesic(m: MonthStat, p: Prepocet): MonthStat {
  return upravMesicDph(m, p);
}

export function upravRozpracovano(r: Rozpracovano, p: Prepocet): Rozpracovano {
  return upravRozpracovanoDph(r, p);
}

/** Tržba z hodinové práce je z cen na zakázkách – stejně jako ostatní tržby. */
export function upravTechnika(t: ServerTechnik, p: Prepocet): ServerTechnik {
  if (p === BEZ_PREPOCTU) return t;
  return { ...t, trzbaHodin: t.trzbaHodin * p.trzby };
}

/** Jedna zakázka do tabulky a CSV. */
export function upravZakazku(m: { revenue: number; cost: number }, p: Prepocet): { revenue: number; cost: number; margin: number } {
  return { revenue: m.revenue * p.trzby, cost: m.cost, margin: ziskZeZakladu(m.revenue, m.cost, p) };
}

const KLIC = "jobi:statistiky:dph";

export function nactiRezimDph(): RezimDph {
  try {
    return window.localStorage.getItem(KLIC) === "s" ? "s" : "bez";
  } catch {
    return "bez";
  }
}

export function ulozRezimDph(r: RezimDph): void {
  try {
    window.localStorage.setItem(KLIC, r);
  } catch {
    /* soukromé okno – volba platí jen do zavření */
  }
}

/**
 * Člen týmu: tržba z cen zakázek → zobrazení, zisk vždy ze základu.
 * Minulé období stejně, ať trend porovnává stejná čísla.
 */
export function upravClena(c: ServerClen, p: Prepocet): ServerClen {
  return upravClenaDph(c, p);
}

/** Díl: ceníková cena jako tržby (podle zobrazení), marže dílu ze základu. */
export function upravDil<T extends { prodej: number; nakladProMarzi: number }>(d: T, p: Prepocet): T & { marze: number } {
  return upravDilDph(d, p);
}
