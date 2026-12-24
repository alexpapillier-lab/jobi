/** Prázdné pole formuláře se do databáze ukládá jako null; poznámka jako prázdný text. */
const hodnota = (klic: string, v: unknown) => (klic === "notes" ? v || "" : v || null);

/**
 * Co z formuláře „Upravit reklamaci“ uložit: jen pole, která se od jeho
 * otevření změnila. Ostatní mohl mezitím změnit kolega a nesmí se vrátit.
 */
export function zmenyReklamace(puvodni: Record<string, unknown> | null, upravene: Record<string, unknown>): Record<string, unknown> {
  const zmeny: Record<string, unknown> = {};
  for (const [klic, v] of Object.entries(upravene)) {
    if (v === undefined) continue;
    const nova = hodnota(klic, v);
    if (puvodni && klic in puvodni && hodnota(klic, puvodni[klic]) === nova) continue;
    zmeny[klic] = nova;
  }
  return zmeny;
}
