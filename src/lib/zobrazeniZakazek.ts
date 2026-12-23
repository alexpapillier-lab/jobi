/**
 * Zobrazení zakázek „Pruhy“ (`stripe`) bylo zrušeno: ukazovalo na jednom
 * řádku totéž co „Kompaktní“ (číslo, datum, zařízení, zákazník, štítky,
 * závada, cena, stav) a lišilo se jen šířkou barevného pruhu stavu.
 *
 * Uložená hodnota se dál bezpečně čte – starší desktopová aplikace ji může
 * zapsat znovu – a bere se jako „Kompaktní“. Síla zvýraznění stavu zůstává,
 * jak ji člověk měl.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- hodnota z úložiště; platnost ověří volající proti seznamu zobrazení
export function prevedZobrazeniZakazek(ulozene: any): any {
  return ulozene === "stripe" ? "compact" : ulozene;
}
