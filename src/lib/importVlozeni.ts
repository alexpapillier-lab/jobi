/**
 * Vkládání při importu, které přežije ztracenou odpověď serveru.
 *
 * Dávka se může uložit, ale odpověď cestou zmizí (výpadek sítě). Import pak
 * řádky pošle znovu po jednom. Aby se neuložily dvakrát, má každý řádek id už
 * z aplikace: druhé vložení narazí na primární klíč a pozná se, že řádek
 * v databázi je – náš, ne cizí.
 */
import { novyId } from "./chat";

export function sId<T extends object>(radky: readonly T[]): Array<T & { id: string }> {
  return radky.map((r) => ({ ...r, id: novyId() }));
}

/** Řádek s tímhle id už v databázi je: předchozí pokus ho uložil. */
export function uzVlozeno(chyba: { code?: string; message?: string } | null | undefined): boolean {
  return chyba?.code === "23505" && /_pkey"?/.test(chyba.message ?? "");
}
