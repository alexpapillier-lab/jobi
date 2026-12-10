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
import type { Kpis, Rozpracovano } from "./kpi";
import type { MarginRow } from "./margin";
import { marginPercent } from "./margin";
import type { MonthStat } from "./typy";
import type { ServerClen, ServerTechnik } from "../../lib/statistikyServer";

export type DphServisu = {
  platce: boolean;
  /** Ceny oprav jsou zadané včetně DPH. */
  cenySDph: boolean;
  /** Výchozí sazba v procentech (21). */
  sazba: number;
};

export type RezimDph = "bez" | "s";

export type Prepocet = {
  /** Násobek pro zobrazené tržby (částky z cen zakázek). */
  trzby: number;
  /** Násobek, kterým se tržba zakázek převede na základ bez DPH (pro zisk). */
  zaklad: number;
  /** Ukazuje se přepínač s/bez DPH? Jen u plátce. */
  prepinac: boolean;
  /** Krátký štítek k tržbám („bez DPH“, „vč. DPH“); null u neplátce. */
  stitek: string | null;
};

export const BEZ_PREPOCTU: Prepocet = { trzby: 1, zaklad: 1, prepinac: false, stitek: null };

export function prepocetDph(dph: DphServisu | null, rezim: RezimDph): Prepocet {
  if (!dph || !dph.platce) return BEZ_PREPOCTU;
  const sazba = Number.isFinite(dph.sazba) && dph.sazba > 0 ? dph.sazba : 0;
  const k = 1 + sazba / 100;
  if (dph.cenySDph) {
    return { trzby: rezim === "s" ? 1 : 1 / k, zaklad: 1 / k, prepinac: true, stitek: rezim === "s" ? "vč. DPH" : "bez DPH" };
  }
  return { trzby: rezim === "s" ? k : 1, zaklad: 1, prepinac: true, stitek: rezim === "s" ? "vč. DPH" : "bez DPH" };
}

/** Zisk ze základu: tržba (z cen zakázek) převedená na základ minus náklady. */
function zisk(trzbaZakazek: number, naklady: number, p: Prepocet): number {
  return trzbaZakazek * p.zaklad - naklady;
}

export function upravKpi(k: Kpis, p: Prepocet): Kpis {
  if (p === BEZ_PREPOCTU) return k;
  const profit = zisk(k.totalRevenue, k.totalCosts, p);
  return {
    ...k,
    totalRevenue: k.totalRevenue * p.trzby,
    totalDiscounts: k.totalDiscounts * p.trzby,
    averageTicketPrice: k.averageTicketPrice * p.trzby,
    profit,
    marginPct: marginPercent(profit, k.totalRevenue * p.zaklad),
  };
}

export function upravRadek(r: MarginRow, p: Prepocet): MarginRow {
  if (p === BEZ_PREPOCTU) return r;
  const margin = zisk(r.revenue, r.cost, p);
  return { ...r, revenue: r.revenue * p.trzby, margin, marginPct: marginPercent(margin, r.revenue * p.zaklad) };
}

/** Měsíc nese tržbu a marži; náklady = tržba − marže. */
export function upravMesic(m: MonthStat, p: Prepocet): MonthStat {
  if (p === BEZ_PREPOCTU) return m;
  const naklady = m.revenue - m.margin;
  return { ...m, revenue: m.revenue * p.trzby, margin: zisk(m.revenue, naklady, p) };
}

export function upravRozpracovano(r: Rozpracovano, p: Prepocet): Rozpracovano {
  if (p === BEZ_PREPOCTU) return r;
  return { ...r, prijem: r.prijem * p.trzby };
}

/** Tržba z hodinové práce je z cen na zakázkách – stejně jako ostatní tržby. */
export function upravTechnika(t: ServerTechnik, p: Prepocet): ServerTechnik {
  if (p === BEZ_PREPOCTU) return t;
  return { ...t, trzbaHodin: t.trzbaHodin * p.trzby };
}

/** Jedna zakázka do tabulky a CSV. */
export function upravZakazku(m: { revenue: number; cost: number }, p: Prepocet): { revenue: number; cost: number; margin: number } {
  return { revenue: m.revenue * p.trzby, cost: m.cost, margin: zisk(m.revenue, m.cost, p) };
}

/** Věta do „Jak se počítá“ a do exportu. */
export function vetaODph(dph: DphServisu | null, rezim: RezimDph): string {
  if (!dph) return "";
  if (!dph.platce) return "Servis není plátce DPH – částky jsou tak, jak jsou na zakázkách.";
  const sazba = `${dph.sazba.toLocaleString("cs-CZ")} %`;
  const zdroj = dph.cenySDph ? "Ceny oprav jsou zadané s DPH" : "Ceny oprav jsou zadané bez DPH";
  const zobrazeni = rezim === "s" ? "tržby jsou zobrazené včetně DPH" : "tržby jsou zobrazené bez DPH";
  return `${zdroj}, ${zobrazeni} (výchozí sazba servisu ${sazba}). Zisk a marže jsou vždy bez DPH – daň není peníz servisu. Náklady se berou, jak jsou zadané.`;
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
  if (p === BEZ_PREPOCTU) return c;
  return {
    ...c,
    trzba: c.trzba * p.trzby,
    zisk: zisk(c.trzba, c.naklad, p),
    trzbaHodin: c.trzbaHodin * p.trzby,
    predchozi: c.predchozi
      ? { ...c.predchozi, trzba: c.predchozi.trzba * p.trzby, zisk: zisk(c.predchozi.trzba, c.predchozi.naklad, p) }
      : null,
  };
}

/** Díl: ceníková cena jako tržby (podle zobrazení), marže dílu ze základu. */
export function upravDil<T extends { prodej: number; nakladProMarzi: number }>(d: T, p: Prepocet): T & { marze: number } {
  return { ...d, prodej: d.prodej * p.trzby, marze: d.prodej * p.zaklad - d.nakladProMarzi };
}
