/**
 * Přepočet ceny mezi variantami s DPH a bez.
 *
 * Samostatný soubor, aby šel otestovat z testů Jobi (vitest) – uvnitř
 * edge funkce by se testovat nedal. Žádné Deno API se tu nepoužívá.
 */
import { naHalere } from "./penize.ts";

export type CenoveVarianty = {
  price: number;
  price_incl_vat: number;
  price_excl_vat: number;
};

/**
 * Zaokrouhlení na haléře stejné jako na faktuře (`naHalere`).
 *
 * Holé `Math.round(n * 100) / 100` nemá epsilon a rozcházelo se s dokladem:
 * ceníková položka za 3,50 Kč bez DPH při 21 % vyšla ve veřejném API na
 * 4,23 Kč s DPH, kdežto faktura z téže položky na 4,24 Kč.
 */
const zaokrouhli = naHalere;

export function cenoveVarianty(
  cena: number,
  sazba: number,
  cenyJsouVcetneDph: boolean,
  jePlatce: boolean,
): CenoveVarianty {
  // Neplátce nemá co rozpočítávat a nulová sazba taky ne – cena je cena.
  if (!jePlatce || !Number.isFinite(sazba) || sazba <= 0) {
    return { price: cena, price_incl_vat: cena, price_excl_vat: cena };
  }
  const koeficient = 1 + sazba / 100;
  return cenyJsouVcetneDph
    ? { price: cena, price_incl_vat: cena, price_excl_vat: zaokrouhli(cena / koeficient) }
    : { price: cena, price_incl_vat: zaokrouhli(cena * koeficient), price_excl_vat: cena };
}

/** Součet cen z ceníku servisu tak, jak je zaplatí zákazník (s DPH). Nula = cena není známá. */
export function cenaSDphServisu(
  ceny: number[],
  dph: { vat_payer?: boolean | null; default_vat_rate?: unknown; prices_include_vat?: boolean | null },
): number | null {
  const sazba = Number(dph.default_vat_rate ?? 21);
  const soucet = ceny.reduce((a, c) => a + cenoveVarianty(c, sazba, dph.prices_include_vat !== false, dph.vat_payer !== false).price_incl_vat, 0);
  return soucet > 0 ? zaokrouhli(soucet) : null;
}
