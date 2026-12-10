/**
 * DPH ve Statistikách – společné jádro pro stránku Statistiky
 * (`src/pages/Statistics/dph.ts`) a e-mailový report
 * (`statistics-report-send`). Jeden kód, aby e-mail a stránka nemohly
 * za stejné období ukázat jiná čísla.
 *
 * Ceny na zakázkách jsou tak, jak je servis zadává – u plátce s cenami
 * „včetně DPH“ tedy s daní. Náklady (ceny oprav v ceníku, nákupní ceny
 * dílů) se berou, jak jsou zadané. Dřív se zisk počítal jako tržby s DPH
 * minus náklady, takže byl nadsazený o daň, kterou servis odvede státu.
 *
 * Pravidla (rozhodnutí majitele 10. 12. 2026):
 *  - neplátce: žádný přepínač, částky beze změny;
 *  - plátce: výchozí „bez DPH“, přepínač na „s DPH“;
 *  - zisk a marže jsou VŽDY ze základu bez DPH – i když tržby ukazujeme
 *    s DPH, daň není peníz servisu.
 *
 * Sazba je výchozí sazba servisu (`services.default_vat_rate`).
 *
 * Čisté funkce bez Deno API, aby šly testovat ve vitestu.
 */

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

/** Nastavení DPH servisu z řádku `services` (stejně jako stránka Statistiky). */
export function dphZeServisu(row: { vat_payer?: unknown; prices_include_vat?: unknown; default_vat_rate?: unknown } | null | undefined): DphServisu | null {
  if (!row) return null;
  const sazba = Number(row.default_vat_rate);
  return {
    platce: row.vat_payer === true,
    cenySDph: row.prices_include_vat !== false,
    sazba: Number.isFinite(sazba) && sazba >= 0 ? sazba : 21,
  };
}

/** Marže v procentech; 0, když není z čeho počítat. */
export function marzeProcenta(marze: number, trzby: number): number {
  return trzby > 0 ? (marze / trzby) * 100 : 0;
}

/** Zisk ze základu: tržba (z cen zakázek) převedená na základ minus náklady. */
export function ziskZeZakladu(trzbaZakazek: number, naklady: number, p: Prepocet): number {
  return trzbaZakazek * p.zaklad - naklady;
}

/** Klíčová čísla – stejná pole jako `Kpis` stránky a `kpi` z `statistiky_prehled`. */
export type KpiDph = {
  totalRevenue: number;
  totalCosts: number;
  totalDiscounts: number;
  averageTicketPrice: number;
  profit: number;
  marginPct: number;
};

export function upravKpiDph<T extends KpiDph>(k: T, p: Prepocet): T {
  if (p === BEZ_PREPOCTU) return k;
  const profit = ziskZeZakladu(k.totalRevenue, k.totalCosts, p);
  return {
    ...k,
    totalRevenue: k.totalRevenue * p.trzby,
    totalDiscounts: k.totalDiscounts * p.trzby,
    averageTicketPrice: k.averageTicketPrice * p.trzby,
    profit,
    marginPct: marzeProcenta(profit, k.totalRevenue * p.zaklad),
  };
}

/** Řádek žebříčku marží (oprava, zařízení, pobočka). */
export type RadekDph = { revenue: number; cost: number; margin: number; marginPct: number };

export function upravRadekDph<T extends RadekDph>(r: T, p: Prepocet): T {
  if (p === BEZ_PREPOCTU) return r;
  const margin = ziskZeZakladu(r.revenue, r.cost, p);
  return { ...r, revenue: r.revenue * p.trzby, margin, marginPct: marzeProcenta(margin, r.revenue * p.zaklad) };
}

/** Měsíc nese tržbu a marži; náklady = tržba − marže. */
export function upravMesicDph<T extends { revenue: number; margin: number }>(m: T, p: Prepocet): T {
  if (p === BEZ_PREPOCTU) return m;
  const naklady = m.revenue - m.margin;
  return { ...m, revenue: m.revenue * p.trzby, margin: ziskZeZakladu(m.revenue, naklady, p) };
}

export function upravRozpracovanoDph<T extends { prijem: number }>(r: T, p: Prepocet): T {
  if (p === BEZ_PREPOCTU) return r;
  return { ...r, prijem: r.prijem * p.trzby };
}

/** Člen týmu – stejná pole jako `statistiky_clenove`. */
export type ClenDph = {
  trzba: number;
  naklad: number;
  zisk: number;
  trzbaHodin: number;
  predchozi: { trzba: number; naklad: number; zisk: number } | null;
};

/**
 * Člen týmu: tržba z cen zakázek → zobrazení, zisk vždy ze základu.
 * Minulé období stejně, ať trend porovnává stejná čísla.
 */
export function upravClenaDph<T extends ClenDph>(c: T, p: Prepocet): T {
  if (p === BEZ_PREPOCTU) return c;
  return {
    ...c,
    trzba: c.trzba * p.trzby,
    zisk: ziskZeZakladu(c.trzba, c.naklad, p),
    trzbaHodin: c.trzbaHodin * p.trzby,
    predchozi: c.predchozi
      ? { ...c.predchozi, trzba: c.predchozi.trzba * p.trzby, zisk: ziskZeZakladu(c.predchozi.trzba, c.predchozi.naklad, p) }
      : null,
  };
}

/** Díl: ceníková cena jako tržby (podle zobrazení), marže dílu ze základu. */
export function upravDilDph<T extends { prodej: number; nakladProMarzi: number }>(d: T, p: Prepocet): T & { marze: number } {
  return { ...d, prodej: d.prodej * p.trzby, marze: d.prodej * p.zaklad - d.nakladProMarzi };
}

/** Marže dílu v % z ceníkové ceny bez DPH; null, když díl nemá prodejní cenu. */
export function marzeDiluProcenta(d: { prodej: number; marze: number }, p: Prepocet): number | null {
  return d.prodej > 0 ? marzeProcenta(d.marze, d.prodej * (p.zaklad / (p.trzby || 1))) : null;
}

/** Věta do „Jak se počítá“, do exportu a do e-mailového reportu. */
export function vetaODph(dph: DphServisu | null, rezim: RezimDph): string {
  if (!dph) return "";
  if (!dph.platce) return "Servis není plátce DPH – částky jsou tak, jak jsou na zakázkách.";
  const sazba = `${dph.sazba.toLocaleString("cs-CZ")} %`;
  const zdroj = dph.cenySDph ? "Ceny oprav jsou zadané s DPH" : "Ceny oprav jsou zadané bez DPH";
  const zobrazeni = rezim === "s" ? "tržby jsou zobrazené včetně DPH" : "tržby jsou zobrazené bez DPH";
  return `${zdroj}, ${zobrazeni} (výchozí sazba servisu ${sazba}). Zisk a marže jsou vždy bez DPH – daň není peníz servisu. Náklady se berou, jak jsou zadané.`;
}
