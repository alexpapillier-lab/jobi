/**
 * Jazyk rozhraní – volba člověka, ne servisu (docs/PREKLAD.md).
 *
 * Jazyk mění jen slova. Měnu, částky, sazby daně ani formát čísel nemění:
 * ty patří k zemi servisu a při přepnutí jazyka zůstávají, jak jsou.
 *
 * Angličtina se zatím nikde nenabízí. Výchozí je vždycky čeština; anglicky
 * se aplikace ukáže jen v prohlížeči, kde ji někdo zapnul adresou `?jazyk=en`
 * (zpátky `?jazyk=cs`). Jazyk prohlížeče se schválně nečte, jinak by se
 * nedokončený překlad ukázal lidem s anglickým počítačem.
 */
export type Jazyk = "cs" | "en";
export const JAZYKY: readonly Jazyk[] = ["cs", "en"];
export const KLIC_JAZYKA = "jobi_jazyk_v1";

const jeJazyk = (v: unknown): v is Jazyk => JAZYKY.includes(v as Jazyk);

let aktualni: Jazyk | null = null;
let vynucenaCestina = false;

/** Spustí `fn`, jako by rozhraní bylo česky. Volá se přes `cesky` z preklad.ts. */
export function sCestinou<T>(fn: () => T): T {
  const pred = vynucenaCestina;
  vynucenaCestina = true;
  try { return fn(); } finally { vynucenaCestina = pred; }
}

function prectiJazyk(): Jazyk {
  if (typeof window === "undefined") return "cs";
  try {
    const zAdresy = new URLSearchParams(window.location?.search ?? "").get("jazyk");
    if (jeJazyk(zAdresy)) ulozJazyk(zAdresy);
    const v = window.localStorage?.getItem(KLIC_JAZYKA);
    return jeJazyk(v) ? v : "cs";
  } catch {
    return "cs";
  }
}

/** Jazyk se čte jednou při startu; změna se projeví po obnovení stránky. */
export function jazyk(): Jazyk {
  if (vynucenaCestina) return "cs";
  return (aktualni ??= prectiJazyk());
}

export function ulozJazyk(j: Jazyk): void {
  try {
    if (j === "cs") window.localStorage.removeItem(KLIC_JAZYKA);
    else window.localStorage.setItem(KLIC_JAZYKA, j);
  } catch {
    /* bez úložiště zůstane čeština */
  }
}

/** Jen pro testy. */
export function nastavJazykProTest(j: Jazyk | null): void {
  aktualni = j;
}
