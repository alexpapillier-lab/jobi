/**
 * Přečte všechny řádky dotazu po stránkách.
 *
 * Databáze vrací v jedné odpovědi nejvýš 1000 řádků (`max_rows`) a zbytek
 * zahodí bez chyby. Ceník nad tisíc oprav by tak z webu servisu zčásti
 * zmizel. Dotaz musí mít jednoznačné řazení (na konci `id`), jinak by se
 * stránky překrývaly. Chyba kterékoli stránky = chyba celku, ne půlka dat.
 */
const STRANKA = 1000;

type Odpoved<T> = { data: T[] | null; error: { message: string } | null };

export async function vsechnyRadky<T>(
  stranka: (od: number, po: number) => PromiseLike<Odpoved<T>>,
): Promise<{ data: T[]; error: { message: string } | null }> {
  const vse: T[] = [];
  for (let od = 0; ; od += STRANKA) {
    const { data, error } = await stranka(od, od + STRANKA - 1);
    if (error) return { data: [], error };
    vse.push(...(data ?? []));
    if ((data ?? []).length < STRANKA) return { data: vse, error: null };
  }
}
