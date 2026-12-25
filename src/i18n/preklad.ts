/**
 * Překlad textů aplikace (docs/PREKLAD.md).
 *
 * Český text zůstává v kódu a je zároveň klíčem do slovníku:
 *
 *   tr("Po termínu")
 *   tr("Termín změněn na {kdy}", { kdy })
 *   trN(n, "{n} termín", "{n} termíny", "{n} termínů")
 *   tr("Stav", undefined, "sklad")          – stejné slovo, jiný význam
 *
 * V češtině se slovník vůbec nenačítá a funkce vrací přesně to, co je
 * v kódu. Když překlad chybí, ukáže se český text.
 *
 * Konstanty na úrovni souboru vznikají dřív, než se slovník načte. Proto se
 * jen označí `trText("…")` a přeloží až při zobrazení přes `trD(konstanta)`.
 */
import { jazyk, sCestinou, type Jazyk } from "./jazyk";

export type Hodnoty = Record<string, string | number>;
export type Slovnik = Record<string, string>;

let slovnik: Slovnik | null = null;

/** Načte slovník zvoleného jazyka. Když se nepodaří, aplikace zůstane česky. */
export async function nactiSlovnik(j: Jazyk = jazyk()): Promise<void> {
  if (j === "cs") {
    slovnik = null;
    return;
  }
  try {
    slovnik = (await import("./en.json")).default as Slovnik;
  } catch (e) {
    slovnik = null;
    console.warn("[preklad] slovník se nenačetl, zůstává čeština", e);
  }
}

/** Jen pro testy. */
export function nastavSlovnikProTest(s: Slovnik | null): void {
  slovnik = s;
}

/**
 * Sestaví text česky bez ohledu na jazyk rozhraní – pro soubory a záznamy,
 * které se jazykem člověka neřídí (exporty). `fn` musí být synchronní.
 */
export function cesky<T>(fn: () => T): T {
  const pred = slovnik;
  slovnik = null;
  try { return sCestinou(fn); } finally { slovnik = pred; }
}

export function dosad(text: string, hodnoty?: Hodnoty): string {
  if (!hodnoty) return text;
  return text.replace(/\{(\w+)\}/g, (cele, jmeno: string) => (Object.prototype.hasOwnProperty.call(hodnoty, jmeno) ? String(hodnoty[jmeno]) : cele));
}

/** Prázdný překlad je chybějící překlad. */
export function najdiPreklad(klic: string, vyznam?: string): string | undefined {
  if (!slovnik) return undefined;
  return (vyznam && slovnik[`${klic}§${vyznam}`]) || slovnik[klic] || undefined;
}

export function tr(cs: string, hodnoty?: Hodnoty, vyznam?: string): string {
  return dosad(najdiPreklad(cs, vyznam) ?? cs, hodnoty);
}

/** Který tvar použít: čeština 1 / 2–4 / ostatní, angličtina 1 / ostatní. */
const TVAR: Record<Jazyk, (n: number) => number> = {
  cs: (n) => (Math.abs(n) === 1 ? 0 : Math.abs(n) >= 2 && Math.abs(n) <= 4 ? 1 : 2),
  en: (n) => (Math.abs(n) === 1 ? 0 : 1),
};

/** Text podle počtu; `{n}` se dosadí samo. */
export function trN(n: number, jeden: string, dva: string, pet: string, hodnoty?: Hodnoty, vyznam?: string): string {
  const h = { n, ...hodnoty };
  const tvary = najdiPreklad(`${jeden}|${dva}|${pet}`, vyznam)?.split("|");
  const prelozeno = tvary?.[TVAR[jazyk()](n)];
  return dosad(prelozeno ?? [jeden, dva, pet][TVAR.cs(n)], h);
}

declare const oznaceno: unique symbol;
/** Český text konstanty, který se teprve přeloží přes `trD`. */
export type TextKPrekladu = string & { readonly [oznaceno]?: true };

/** Označí text konstanty pro překlad; vrací ho beze změny. Význam se musí zopakovat i v `trD`. */
export function trText(cs: string, _vyznam?: string): TextKPrekladu {
  return cs;
}
/** Přeloží konstantu označenou `trText`. */
export function trD(cs: TextKPrekladu, hodnoty?: Hodnoty, vyznam?: string): string {
  return tr(cs, hodnoty, vyznam);
}
