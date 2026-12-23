import type { InvoiceLineItem } from "./invoiceMath";

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Klíč nastavení servisu: doklady s datem vystavení do tohoto dne včetně jsou uzamčené. */
export const KLIC_UZAMCENO_DO = "fakturaUzamcenoDo";

/** Datum uzamčení z nastavení servisu (RRRR-MM-DD), nebo null = vypnuto. */
export function uzamcenoDo(config: Record<string, unknown> | null | undefined): string | null {
  const v = config?.[KLIC_UZAMCENO_DO];
  return typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : null;
}

/**
 * Řádky dobropisu k částečné vratce: vrácená částka se rozdělí mezi sazby DPH
 * ve stejném poměru, v jakém jsou na faktuře (ceny jsou základy, záporné).
 * Je to návrh do konceptu – obsluha ho před vystavením zkontroluje.
 */
export function radkyCastecneVratky(
  rozpis: readonly { rate: number; base: number; vat: number }[],
  castka: number,
  cisloFaktury: string,
): InvoiceLineItem[] {
  const celkem = rozpis.reduce((s, r) => s + r.base + r.vat, 0);
  if (!(celkem > 0) || !(castka > 0)) return [];
  const pomer = Math.min(1, castka / celkem);
  return rozpis
    .filter((r) => r.base !== 0)
    .map((r) => ({
      name: `Vratka k faktuře ${cisloFaktury}${rozpis.length > 1 ? ` (základ DPH ${r.rate} %)` : ""}`,
      qty: 1,
      unit: "ks",
      unit_price: -round2(r.base * pomer),
      vat_rate: r.rate,
    }));
}
