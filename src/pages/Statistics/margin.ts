import type { TicketEx } from "../Orders";
import { castkaSlevy } from "../../lib/slevaZakazky";
import { trD, trText } from "../../i18n/preklad";

/**
 * Výpočet marže pro Statistiky.
 *
 * Definice (držet přesně, stejně počítá i CSV a graf):
 *
 * Pro jednu provedenou opravu na zakázce:
 *   příjem  = `price ?? 0`
 *   náklady = `costs`, pokud jsou u záznamu vyplněné; jinak (záložně z ceníku)
 *             `costs` ceníkové opravy podle `repairId`
 *           + nákupní ceny navázaných dílů (`entry.productIds`, když chybí,
 *             tak `repair.productIds` z ceníku). Cena dílu = poslední skutečná
 *             nákupní cena z přijaté objednávky u dodavatele (`orderPrices`),
 *             a teprve když díl žádnou přijatou objednávku s cenou nemá, ruční
 *             `purchase_price` na produktu. Díl bez obou se počítá jako 0 a
 *             záznam se eviduje jako „bez nákupní ceny“.
 *   Záznam „bez nákladů“ = nemá vlastní `costs`, ceník nezná jeho opravu
 *   (nebo ta nemá `costs`) a žádný navázaný díl nemá nákupní cenu.
 *
 * Marže zakázky = Σ(příjem − náklady) − sleva (sleva stejně jako
 * v `computeFinalPrice`: procenta z hrubé ceny nebo pevná částka, nikdy víc
 * než hrubá cena).
 * Marže v % = marže / příjem (0, když je příjem 0).
 *
 * Stornovaná zakázka do peněz nevstupuje vůbec – servis za ni nedostal nic,
 * i když má vyplněné ceny oprav. Do počtů se počítá dál: ta práce se odvedla.
 * Co je storno, říká `lib/stornoStav`; stejné pravidlo má i databáze.
 */

/** Náhradní názvy drží řádek česky (jdou i do exportu); na obrazovku přes `nazevRadku`. */
export const BEZ_POBOCKY = trText("Bez pobočky");
export const NEZNAMY_SERVIS = trText("Neznámý servis");
export function nazevRadku(name: string): string {
  return name === BEZ_POBOCKY || name === NEZNAMY_SERVIS ? trD(name) : name;
}

/** Ceník a sklad – zdroj záložních nákladů. Chybí-li, počítá se jen z `costs`. */
export type CostSources = {
  /** id ceníkové opravy → { costs, productIds } */
  repairs: ReadonlyMap<string, { costs?: number; productIds?: string[] }>;
  /** id produktu → ruční nákupní cena z produktu (null = produkt existuje, ale cenu nemá) */
  purchasePrices: ReadonlyMap<string, number | null>;
  /**
   * id produktu → poslední skutečná nákupní cena z přijaté objednávky
   * u dodavatele. Má přednost před `purchasePrices`: ruční cena na produktu
   * stárne, cena z poslední dodávky je to, co servis za díl opravdu zaplatil.
   * Chybí-li (starší server bez objednávek), zůstává prázdná mapa.
   */
  orderPrices: ReadonlyMap<string, number>;
};

export const EMPTY_COST_SOURCES: CostSources = { repairs: new Map(), purchasePrices: new Map(), orderPrices: new Map() };

/** Řekne, jestli je zakázka stornovaná. Bez ní se nestornuje nic. */
export type JeStorno = (t: TicketEx) => boolean;
export const NENI_STORNO: JeStorno = () => false;

type PerformedEntry = NonNullable<TicketEx["performedRepairs"]>[number];

export type EntryMargin = {
  revenue: number;
  cost: number;
  /** Záznam má aspoň jeden zdroj nákladů (vlastní costs, ceník nebo díl s cenou). */
  hasCostSource: boolean;
  /** Některý navázaný díl nemá nákupní cenu (počítá se jako 0). */
  missingPurchasePrice: boolean;
};

export function entryMargin(entry: PerformedEntry, sources: CostSources): EntryMargin {
  const revenue = entry.price ?? 0;
  const catalog = entry.repairId ? sources.repairs.get(entry.repairId) : undefined;

  let cost = 0;
  let hasCostSource = false;
  let missingPurchasePrice = false;

  if (typeof entry.costs === "number") {
    cost += entry.costs;
    hasCostSource = true;
  } else if (catalog && typeof catalog.costs === "number") {
    cost += catalog.costs;
    hasCostSource = true;
  }

  const productIds = entry.productIds ?? catalog?.productIds ?? [];
  for (const id of productIds) {
    // Poslední přijatá objednávka má přednost před ruční cenou – stejně jako
    // CTE `nakupni_ceny` v RPC statistiky_prehled.
    const pp = sources.orderPrices.get(id) ?? sources.purchasePrices.get(id);
    if (typeof pp === "number") {
      cost += pp;
      hasCostSource = true;
    } else {
      missingPurchasePrice = true;
    }
  }

  return { revenue, cost, hasCostSource, missingPurchasePrice };
}

export type TicketMargin = {
  /** Σ price před slevou. */
  gross: number;
  discount: number;
  /** Příjem po slevě (nikdy pod nulou – shodně s `computeFinalPrice`). */
  revenue: number;
  cost: number;
  /** Σ(příjem − náklady) − sleva. */
  margin: number;
  /** Počet záznamů bez jakéhokoli zdroje nákladů. */
  entriesWithoutCost: number;
  /** Počet záznamů, u kterých některý díl nemá nákupní cenu. */
  entriesMissingPurchasePrice: number;
};

/** Stejný vzorec jako na kartě zakázky a na dokladech – viz lib/slevaZakazky. */
export function ticketDiscountOf(gross: number, t: TicketEx): number {
  return castkaSlevy(gross, t.discountType, t.discountValue);
}

/** Nulová zakázka – použije se pro storno, aby peníze nikam neprosákly. */
const PRAZDNA_MARZE: TicketMargin = {
  gross: 0, discount: 0, revenue: 0, cost: 0, margin: 0,
  entriesWithoutCost: 0, entriesMissingPurchasePrice: 0,
};

export function ticketMargin(t: TicketEx, sources: CostSources, jeStorno = false): TicketMargin {
  if (jeStorno) return PRAZDNA_MARZE;
  let gross = 0;
  let cost = 0;
  let entriesWithoutCost = 0;
  let entriesMissingPurchasePrice = 0;
  for (const entry of t.performedRepairs || []) {
    const m = entryMargin(entry, sources);
    gross += m.revenue;
    cost += m.cost;
    if (!m.hasCostSource) entriesWithoutCost += 1;
    if (m.missingPurchasePrice) entriesMissingPurchasePrice += 1;
  }
  const discount = ticketDiscountOf(gross, t);
  const revenue = Math.max(0, gross - discount);
  return {
    gross,
    discount,
    revenue,
    cost,
    // Marže se počítá z tržby, ne z hrubé ceny: sleva se nemůže „ztratit"
    // tím, že by tržba spadla na nulu a marže zůstala vyšší.
    margin: revenue - cost,
    entriesWithoutCost,
    entriesMissingPurchasePrice,
  };
}

/** Barva pruhu podle výše marže v %: zelená ≥ 50 %, oranžová 20–50 %, červená < 20 %. */
export function marginColor(pct: number): string {
  if (pct >= 50) return "var(--success)";
  if (pct >= 20) return "var(--warning)";
  return "var(--danger)";
}

/** Marže v procentech; 0, když není z čeho počítat. */
export function marginPercent(margin: number, revenue: number): number {
  return revenue > 0 ? (margin / revenue) * 100 : 0;
}

// ========================
// Seskupení do žebříčků
// ========================

export type MarginRow = {
  /** Klíč skupiny (repairId nebo název / označení zařízení). */
  key: string;
  name: string;
  count: number;
  revenue: number;
  cost: number;
  margin: number;
  /** % z příjmu skupiny. */
  marginPct: number;
  /** Ve skupině není žádný záznam se zdrojem nákladů. */
  noCostData: boolean;
};

function finishRow(row: Omit<MarginRow, "marginPct" | "noCostData"> & { withCost: number }): MarginRow {
  const { withCost, ...rest } = row;
  return { ...rest, marginPct: marginPercent(rest.margin, rest.revenue), noCostData: withCost === 0 };
}

/**
 * Marže podle oprav – skupina podle `repairId` (když je), jinak podle názvu.
 * Ruční opravy se stejným názvem tak spadnou k sobě; ceníková oprava drží
 * pohromadě i po přejmenování. Sleva zakázky se do řádků oprav nepromítá
 * (není jak ji rozdělit mezi opravy), proto se součty řádků liší od KPI.
 */
export function marginByRepair(tickets: TicketEx[], sources: CostSources, jeStorno: JeStorno = NENI_STORNO): MarginRow[] {
  const groups = new Map<string, { name: string; count: number; revenue: number; cost: number; withCost: number }>();
  for (const t of tickets) {
    const storno = jeStorno(t);
    for (const entry of t.performedRepairs || []) {
      const key = entry.repairId ? `id:${entry.repairId}` : `name:${entry.name}`;
      const m = entryMargin(entry, sources);
      const g = groups.get(key) ?? { name: entry.name, count: 0, revenue: 0, cost: 0, withCost: 0 };
      g.count += 1;
      if (storno) {
        groups.set(key, g);
        continue;
      }
      g.revenue += m.revenue;
      g.cost += m.cost;
      if (m.hasCostSource) g.withCost += 1;
      // Nejnovější zakázky jsou v seznamu první – nechat jméno z první.
      groups.set(key, g);
    }
  }
  return [...groups.entries()].map(([key, g]) => finishRow({ key, ...g, margin: g.revenue - g.cost }));
}

/**
 * Marže podle zařízení – skupina podle `deviceLabel`, marže zakázky včetně
 * slevy (tady se sleva rozdělovat nemusí, patří celé zakázce).
 */
export function marginByDevice(tickets: TicketEx[], sources: CostSources, jeStorno: JeStorno = NENI_STORNO): MarginRow[] {
  const groups = new Map<string, { name: string; count: number; revenue: number; cost: number; margin: number; withCost: number }>();
  for (const t of tickets) {
    if (!t.deviceLabel) continue;
    const storno = jeStorno(t);
    const m = ticketMargin(t, sources, storno);
    const g = groups.get(t.deviceLabel) ?? { name: t.deviceLabel, count: 0, revenue: 0, cost: 0, margin: 0, withCost: 0 };
    g.count += 1;
    g.revenue += m.revenue;
    g.cost += m.cost;
    g.margin += m.margin;
    // Stornovaná zakázka nepřinesla žádný údaj o nákladech – nesmí tedy
    // zhasnout upozornění „ve skupině chybí náklady“.
    const entries = (t.performedRepairs || []).length;
    if (!storno && entries - m.entriesWithoutCost > 0) g.withCost += 1;
    groups.set(t.deviceLabel, g);
  }
  return [...groups.entries()].map(([key, g]) => finishRow({ key, ...g }));
}

export type MarginSort = "margin" | "pct" | "count";

export function sortMarginRows(rows: MarginRow[], sort: MarginSort): MarginRow[] {
  const sorted = [...rows];
  switch (sort) {
    case "pct":
      // Řádky bez nákladů mají 100 % jen zdánlivě – řadit je až za ostatní.
      sorted.sort((a, b) => Number(a.noCostData) - Number(b.noCostData) || b.marginPct - a.marginPct || b.margin - a.margin);
      break;
    case "count":
      sorted.sort((a, b) => b.count - a.count || b.margin - a.margin);
      break;
    default:
      sorted.sort((a, b) => b.margin - a.margin || b.count - a.count);
  }
  return sorted;
}

/** Srovnání poboček: zakázky, příjem, náklady a marže na pobočku. */
export function marginByBranch(tickets: TicketEx[], sources: CostSources, nameOf: (branchId: string) => string, jeStorno: JeStorno = NENI_STORNO): MarginRow[] {
  const groups = new Map<string, { name: string; count: number; revenue: number; cost: number; margin: number; withCost: number }>();
  for (const t of tickets) {
    const key = t.branchId ?? "";
    const storno = jeStorno(t);
    const m = ticketMargin(t, sources, storno);
    const g = groups.get(key) ?? { name: key ? nameOf(key) : BEZ_POBOCKY, count: 0, revenue: 0, cost: 0, margin: 0, withCost: 0 };
    g.count += 1;
    g.revenue += m.revenue;
    g.cost += m.cost;
    g.margin += m.margin;
    g.withCost += !storno && m.entriesWithoutCost < (t.performedRepairs?.length ?? 0) ? 1 : 0;
    groups.set(key, g);
  }
  return [...groups.entries()].map(([key, g]) => finishRow({ key, ...g })).sort((a, b) => b.revenue - a.revenue);
}

/** Srovnání servisů (konsolidované statistiky): stejná čísla jako u poboček. */
export function marginByService(tickets: TicketEx[], sources: CostSources, nameOf: (serviceId: string) => string, jeStorno: JeStorno = NENI_STORNO): MarginRow[] {
  const groups = new Map<string, { name: string; count: number; revenue: number; cost: number; margin: number; withCost: number }>();
  for (const t of tickets) {
    const key = (t as TicketEx & { service_id?: string }).service_id ?? "";
    const storno = jeStorno(t);
    const m = ticketMargin(t, sources, storno);
    const g = groups.get(key) ?? { name: key ? nameOf(key) : NEZNAMY_SERVIS, count: 0, revenue: 0, cost: 0, margin: 0, withCost: 0 };
    g.count += 1;
    g.revenue += m.revenue;
    g.cost += m.cost;
    g.margin += m.margin;
    g.withCost += !storno && m.entriesWithoutCost < (t.performedRepairs?.length ?? 0) ? 1 : 0;
    groups.set(key, g);
  }
  return [...groups.entries()].map(([key, g]) => finishRow({ key, ...g })).sort((a, b) => b.revenue - a.revenue);
}
