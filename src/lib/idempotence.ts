/**
 * Klíč pro opakovatelný požadavek (sms-send `idempotency_key`).
 * `crypto.randomUUID` je až od Safari 15.4 – starší WebView dostane náhradu.
 * Tvar musí projít kontrolou na serveru: [A-Za-z0-9_-]{8,100}.
 */
export function novyKlicPozadavku(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}_${Math.random().toString(36).slice(2, 12)}`;
}

/** Jak dlouho se nepotvrzené odeslání téhož textu bere jako opakování. */
const PLATNOST_OPAKOVANI_MS = 10 * 60_000;
const nepotvrzene = new Map<string, { klic: string; do: number }>();

/**
 * Klíč pro odeslání zprávy: dokud odeslání neskončí úspěchem, dostane stejná
 * zpráva stejnému příjemci stejný klíč. Když se ztratí jen odpověď serveru
 * a člověk klikne znovu, server pozná opakování a zákazníkovi nepřijde dvakrát.
 */
export function klicOdeslani(otisk: string, ted = Date.now()): string {
  const drivejsi = nepotvrzene.get(otisk);
  if (drivejsi && drivejsi.do > ted) return drivejsi.klic;
  const klic = novyKlicPozadavku();
  nepotvrzene.set(otisk, { klic, do: ted + PLATNOST_OPAKOVANI_MS });
  return klic;
}

/** Odeslání potvrzené serverem: příště je stejný text nová zpráva. */
export function odeslaniPotvrzeno(otisk: string): void {
  nepotvrzene.delete(otisk);
}
