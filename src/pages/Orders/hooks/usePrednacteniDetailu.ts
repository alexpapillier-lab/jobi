import { useEffect, useRef } from "react";

/** Jak dlouho musí kurzor na řádku zůstat, než se zakázka začne dotahovat (ms). */
export const PRODLEVA_NAJETI_MS = 70;
/**
 * Kolik dotažení dopředu smí běžet naráz. Na pomalém spojení by rychlý
 * přejezd přes seznam jinak nastřádal frontu dotazů, které nikdo nechce;
 * nad stropem se najetí přeskočí (stisk se dotáhne vždy – to už člověk kliká).
 */
export const MAX_SOUBEZNYCH_DOTAZENI = 2;

/**
 * Z prvku pod kurzorem pozná, na které zakázce seznamu kurzor je.
 *
 * Karty zakázek (sedm režimů zobrazení) nenesou vlastní atribut s id; nese ho
 * tlačítko tisku uvnitř každé z nich (`data-quick-print-trigger-id`). Řádek
 * je tedy nejbližší předek, který obsahuje právě jedno takové tlačítko.
 * Kdo tisknout nesmí, tlačítko nemá – pak se nic nepřednačítá a detail se
 * dotáhne až po kliknutí jako dřív.
 */
export function zakazkaPodKurzorem(cil: Element | null, seznam: Element): string | null {
  for (let el: Element | null = cil; el && el !== seznam; el = el.parentElement) {
    const tlacitka = el.querySelectorAll("[data-quick-print-trigger-id]");
    if (tlacitka.length === 1) return tlacitka[0].getAttribute("data-quick-print-trigger-id");
    if (tlacitka.length > 1) return null;
  }
  return null;
}

/**
 * Rozhodování, kdy dotahovat, bez prohlížeče (ať se dá vyzkoušet): najetí
 * čeká PRODLEVA_NAJETI_MS a nad stropem souběžných dotazů se přeskočí, stisk
 * dotahuje hned.
 */
export function vytvorPrednacitani(dotahni: (id: string) => unknown) {
  let casovac: ReturnType<typeof setTimeout> | undefined;
  let cekaNa: string | null = null;
  let bezi = 0;
  const zrus = () => {
    if (casovac !== undefined) clearTimeout(casovac);
    casovac = undefined;
    cekaNa = null;
  };
  const dotahniTed = (id: string) => {
    bezi++;
    void Promise.resolve()
      .then(() => dotahni(id))
      .catch(() => undefined)
      .then(() => { bezi--; });
  };
  return {
    /** Kurzor je nad zakázkou `id` (null = mimo řádky). */
    najeti: (id: string | null) => {
      if (id === cekaNa) return;
      zrus();
      if (!id) return;
      cekaNa = id;
      casovac = setTimeout(() => {
        casovac = undefined;
        cekaNa = null;
        if (bezi < MAX_SOUBEZNYCH_DOTAZENI) dotahniTed(id);
      }, PRODLEVA_NAJETI_MS);
    },
    /** Stisk (prst nebo myš) na zakázce `id`. */
    stisk: (id: string) => {
      zrus();
      dotahniTed(id);
    },
    zrus,
  };
}

/**
 * Dotáhne zbylé sloupce zakázky dřív, než na ni člověk klikne: při najetí
 * myší (po krátké prodlevě, ať přejezd přes seznam neposílá dotaz na každý
 * řádek) a při stisku (prst nebo myš – mezi stiskem a kliknutím je ~100 ms).
 *
 * Detail jinak po otevření čeká na jeden dotaz podle `id` s „Načítám
 * zakázku…“. `dotahni` je stejná funkce, kterou volá otevření detailu
 * (jeden dotaz na zakázku, souběžná volání ho sdílí, plná zakázka se
 * podruhé nečte), takže se nemění, co se načítá – jen kdy.
 */
export function usePrednacteniDetailu(dotahni: (id: string) => unknown, zapnuto: boolean): void {
  const dotahniRef = useRef(dotahni);
  useEffect(() => {
    dotahniRef.current = dotahni;
  });
  useEffect(() => {
    if (!zapnuto || typeof document === "undefined") return;
    // Úsporný režim dat: nic navíc nestahovat.
    if ((navigator as unknown as { connection?: { saveData?: boolean } }).connection?.saveData) return;
    const prednacitani = vytvorPrednacitani((id) => dotahniRef.current(id));
    const najdi = (e: Event): string | null => {
      const cil = e.target as Element | null;
      const seznam = cil?.closest?.('[data-tour="orders-list"]');
      return seznam ? zakazkaPodKurzorem(cil, seznam) : null;
    };
    const najeti = (e: Event) => prednacitani.najeti(najdi(e));
    const stisk = (e: Event) => {
      const id = najdi(e);
      if (id) prednacitani.stisk(id);
    };
    document.addEventListener("pointerover", najeti, { passive: true });
    document.addEventListener("pointerdown", stisk, { passive: true });
    return () => {
      prednacitani.zrus();
      document.removeEventListener("pointerover", najeti);
      document.removeEventListener("pointerdown", stisk);
    };
  }, [zapnuto]);
}
