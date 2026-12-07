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

/** Počty po pražských dnech: { "2026-12-07": 3, … } – tvar odpovědi serverové agregace. */
export type Dny = Readonly<Record<string, number>>;

/** Časy událostí → počty po pražských dnech. */
export function naDny(casy: readonly string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const c of casy) { const d = denPraha(c); out[d] = (out[d] ?? 0) + 1; }
  return out;
}

/** Denní řada za posledních `pocet` dnů z počtů po dnech (chybějící den = 0). */
export function radaZeDnu(dny: Dny, ted: Date, pocet: number): { dny: string[]; hodnoty: number[] } {
  const seznam = dnyZpet(ted, pocet);
  return { dny: seznam, hodnoty: seznam.map((d) => dny[d] ?? 0) };
}

/** Denní počty časů za posledních `pocet` dnů (nejstarší první). */
export function denniRada(casy: readonly string[], ted: Date, pocet: number): { dny: string[]; hodnoty: number[] } {
  return radaZeDnu(naDny(casy), ted, pocet);
}

/**
 * Začátek období „posledních N dní“: pražská půlnoc dne, který je N−1 dní
 * před dneškem. Všechna čísla Owneru (seznam, souhrn, analytika, server)
 * počítají N kalendářních dnů včetně dneška – ne klouzavých 24 h × N.
 */
export function zacatekObdobi(ted: Date, n: number): Date {
  return pulnocPraha(dnyZpet(ted, n)[0]);
}

const FORMAT_CASU = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Prague", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });

/** Okamžik pražské půlnoci daného dne (YYYY-MM-DD), včetně letního času. */
export function pulnocPraha(den: string): Date {
  const [r, m, d] = den.split("-").map(Number);
  // Praha je UTC+1 nebo +2: zkusí obě a vezme tu, která v Praze vychází na 00:00.
  for (const posun of [1, 2]) {
    const t = new Date(Date.UTC(r, m - 1, d, -posun));
    const cast = Object.fromEntries(FORMAT_CASU.formatToParts(t).map((x) => [x.type, x.value]));
    if (cast.hour === "00" && cast.minute === "00" && `${cast.year}-${cast.month}-${cast.day}` === den) return t;
  }
  return new Date(Date.UTC(r, m - 1, d, -1));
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
