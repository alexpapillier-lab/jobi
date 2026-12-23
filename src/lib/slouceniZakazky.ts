/**
 * Sloučení zakázky, která přišla z databáze (realtime, dotažení detailu),
 * s tím, co je v paměti.
 *
 * Provedené opravy, kontrola po opravě a náhradní zařízení se ukládají hned
 * po kliknutí, ne až při zavření detailu. Dokud takový zápis běží, čeká na
 * odklad, nebo selhal a čeká na uložení při zavření detailu, je verze
 * v paměti novější než ta v databázi. Když v tu chvíli kolega změní stav
 * zakázky, realtime přinese řádek s opravami o krok pozadu – a kdyby se
 * převzal celý, rezervace dílů ve skladu by zůstala na opravu, kterou
 * nikdo nevidí, a při Dokončeno by se odečetl díl navíc (chyba z 5. 9.).
 *
 * Proto se drží tři evidence podle id zakázky a jedno místo, které z nich
 * rozhodne, co z řádku z databáze převzít.
 */

/** Sloupce, které se ukládají okamžitě a při běžícím zápisu se drží místní. */
export type OkamziteSloupce = {
  performedRepairs?: unknown;
  testChecklist?: unknown;
  loaner?: unknown;
  /* Sleva se ukládá hned (s odkladem při psaní). Dřív se neukládala vůbec:
     zůstala jen v paměti a první realtime ozvěna (třeba po uložení opravy)
     ji přepsala hodnotou z databáze. */
  discountType?: unknown;
  discountValue?: unknown;
};

/** Co se o zakázce ví mimo React: běžící zápisy, odložené zápisy, neuložené opravy. */
export type EvidenceZapisu = {
  /** Kolik okamžitých zápisů zakázky zrovna běží (více kliknutí za sebou). */
  bezici: ReadonlyMap<string, number>;
  /** Zakázky s odloženým zápisem (úprava ceny čeká na sloučení do jednoho volání). */
  odlozene: { has(ticketId: string): boolean };
  /** Zakázky, kterým zápis oprav selhal a opravy čekají na uložení při zavření detailu. */
  neulozene: { has(ticketId: string): boolean };
};

/** Má zakázka rozpracovaný zápis, kvůli kterému se nesmí převzít okamžité sloupce z databáze? */
export function zapisZakazkyBezi(ticketId: string, evidence: EvidenceZapisu): boolean {
  return (
    (evidence.bezici.get(ticketId) ?? 0) > 0 ||
    evidence.odlozene.has(ticketId) ||
    evidence.neulozene.has(ticketId)
  );
}

export const VSECHNY_OKAMZITE_SLOUPCE: readonly (keyof OkamziteSloupce)[] = ["performedRepairs", "testChecklist", "loaner", "discountType", "discountValue"];

/**
 * Řádek z databáze sloučí s místní zakázkou. Bez rozpracovaného zápisu se
 * převezme celý; jinak se z místní verze podrží okamžitě ukládané sloupce
 * (`drzet` – řádek seznamu nese jen opravy, kontrolu a zápůjčku ne, takže
 * při dotažení detailu se drží jen opravy). Bez místní verze (zakázka
 * v paměti není) se vrací řádek tak, jak přišel.
 */
export function sloucZakazkuZDb<T extends OkamziteSloupce>(
  mistni: T | undefined,
  zDb: T,
  evidence: EvidenceZapisu,
  ticketId: string,
  drzet: readonly (keyof OkamziteSloupce)[] = VSECHNY_OKAMZITE_SLOUPCE
): T {
  if (!mistni || !zapisZakazkyBezi(ticketId, evidence)) return zDb;
  const sloucena = { ...zDb };
  for (const sloupec of drzet) sloucena[sloupec] = mistni[sloupec];
  return sloucena;
}

const stejne = (a: unknown, b: unknown): boolean =>
  a === b || (typeof a === "object" && typeof b === "object" && a !== null && b !== null && JSON.stringify(a) === JSON.stringify(b));

/**
 * Dotažení celé zakázky trvá jedno síťové kolo a řádek v paměti se během něj
 * může změnit: člověk přepne stav v seznamu (úprava se ukáže hned, zápis
 * teprve běží), nebo dorazí realtime. Odpověď dotazu je pak starší než to,
 * co je na obrazovce, a nesmí to přepsat. (Dotahuje se i dopředu při najetí
 * na řádek – usePrednacteniDetailu – takže „najet a hned přepnout stav“ je
 * běžná cesta.)
 *
 * - `predDotazem`: řádek v paměti ve chvíli, kdy dotaz odešel,
 * - `ted`: řádek v paměti ve chvíli, kdy dorazila odpověď,
 * - `zDb`: odpověď (celá zakázka).
 *
 * Celý řádek, který mezitím přinesl realtime, zůstane, není-li odpověď
 * novější. Jinak se na odpověď přenesou jen sloupce, které se v paměti během
 * dotazu změnily; ostatní se berou z databáze.
 */
export function podrzZmenyBehemDotazu<T extends { version?: number; uplna?: boolean }>(predDotazem: T | undefined, ted: T, zDb: T): T {
  if (!predDotazem || predDotazem === ted) return zDb;
  const vDb = zDb.version ?? 0;
  const vTed = ted.version ?? 0;
  if (ted.uplna) return vDb > vTed ? zDb : ted;
  // Řádek mezitím obnovil seznam (jiná verze) a odpověď není starší: platí odpověď.
  if (vTed !== (predDotazem.version ?? 0) && vDb >= vTed) return zDb;
  let vysledek = zDb;
  for (const k of Object.keys(ted) as (keyof T)[]) {
    if (k === "uplna" || stejne(ted[k], predDotazem[k])) continue;
    if (vysledek === zDb) vysledek = { ...zDb };
    vysledek[k] = ted[k];
  }
  return vysledek;
}

/** Přičte běžící zápis zakázky – volá se před odesláním do databáze. */
export function zacniZapis(bezici: Map<string, number>, ticketId: string): void {
  bezici.set(ticketId, (bezici.get(ticketId) ?? 0) + 1);
}

/** Odečte běžící zápis; poslední odečet zakázku z evidence vyřadí. */
export function ukonciZapis(bezici: Map<string, number>, ticketId: string): void {
  const n = (bezici.get(ticketId) ?? 1) - 1;
  if (n <= 0) bezici.delete(ticketId);
  else bezici.set(ticketId, n);
}
