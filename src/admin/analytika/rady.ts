/**
 * Časové řady pro analytiku: dny podle pražského času (zakázka založená
 * v 0:30 SEČ patří k novému dni, i když je v UTC ještě včera), součty
 * za období a porovnání s předchozím stejně dlouhým obdobím.
 */

export const OBDOBI = [7, 30, 90, 365] as const;
export type Obdobi = (typeof OBDOBI)[number];
export const NAZEV_OBDOBI: Record<Obdobi, string> = { 7: "7 dní", 30: "30 dní", 90: "90 dní", 365: "12 měsíců" };

export function jeObdobi(v: unknown): v is Obdobi {
  return OBDOBI.includes(Number(v) as Obdobi);
}

const FORMAT_DNE = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Prague", year: "numeric", month: "2-digit", day: "2-digit" });

/** Den v Praze jako YYYY-MM-DD. */
export function denPraha(d: Date | string): string {
  return FORMAT_DNE.format(typeof d === "string" ? new Date(d) : d);
}

/** Posledních `pocet` pražských dnů končících dneškem (nejstarší první). */
export function dnyZpet(ted: Date, pocet: number): string[] {
  const out: string[] = [];
  // Počítá se v kalendářních dnech (poledne UTC), takže přechod na letní čas nic neposune.
  const [r, m, d] = denPraha(ted).split("-").map(Number);
  for (let i = pocet - 1; i >= 0; i--) out.push(new Date(Date.UTC(r, m - 1, d - i, 12)).toISOString().slice(0, 10));
  return out;
}

/** Denní počty časů za posledních `pocet` dnů (nejstarší první). */
export function denniRada(casy: readonly string[], ted: Date, pocet: number): { dny: string[]; hodnoty: number[] } {
  const dny = dnyZpet(ted, pocet);
  const index = new Map(dny.map((d, i) => [d, i]));
  const hodnoty = new Array<number>(dny.length).fill(0);
  for (const c of casy) {
    const i = index.get(denPraha(c));
    if (i !== undefined) hodnoty[i] += 1;
  }
  return { dny, hodnoty };
}

/** Sloučí denní řadu do týdnů (po 7 dnech od konce). */
export function poTydnech(hodnoty: readonly number[]): number[] {
  const out: number[] = [];
  for (let konec = hodnoty.length; konec > 0; konec -= 7) out.unshift(hodnoty.slice(Math.max(0, konec - 7), konec).reduce((a, b) => a + b, 0));
  return out;
}

/** Součet posledních `n` hodnot a předchozích `n` (pro změnu). */
export function obdobiAPredtim(hodnoty: readonly number[], n: number): { ted: number; predtim: number | null } {
  const ted = hodnoty.slice(-n).reduce((a, b) => a + b, 0);
  if (hodnoty.length < 2 * n) return { ted, predtim: null };
  return { ted, predtim: hodnoty.slice(-2 * n, -n).reduce((a, b) => a + b, 0) };
}

/** Kolik dní v řadě má aspoň jednu událost. */
export function aktivnichDni(hodnoty: readonly number[]): number {
  return hodnoty.filter((h) => h > 0).length;
}
