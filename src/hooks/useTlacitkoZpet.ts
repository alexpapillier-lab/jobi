import { useEffect, useRef } from "react";

/**
 * Tlačítko Zpět v prohlížeči (na telefonu i přejetí prstem od kraje).
 *
 * Aplikace je jedna stránka, takže Zpět z ní dřív rovnou odešlo – i z otevřené
 * zakázky. Teď udělá krok, který člověk čeká: zavře to, co je nahoře (okno,
 * detail, otevřenou konverzaci), a když nic otevřené není, vrátí předchozí
 * stránku aplikace. Teprve pak se odchází.
 *
 * Jak: historie prohlížeče drží tolik kroků („zarážek“), kolik je teď vrstev
 * k zavření. Přidávají se po kliknutí, protože zarážku bez zásahu člověka
 * prohlížeče při Zpět přeskakují. Zavírá se klávesou Esc – tu všechna okna
 * znají, včetně pořadí a dotazu na neuložené změny. Tlačítka „zpět na seznam“
 * v úzkém zobrazení se hlásí atributem `data-zpet`.
 */

/** Otevřená okna. Zavřená, která v DOM zůstávají, mají inert nebo aria-hidden. */
const OKNA = '[role="dialog"], [role="alertdialog"], [aria-modal="true"], [data-panel-zaznamu], .zk-detail';
const NEJVIC_STRANEK = 30;

function jeVidet(e: HTMLElement): boolean {
  if (e.closest('[inert], [aria-hidden="true"]')) return false;
  if (e.getClientRects().length === 0) return false;
  return getComputedStyle(e).visibility !== "hidden";
}

const otevrene = (vyber: string) => [...document.querySelectorAll<HTMLElement>(vyber)].filter(jeVidet);

/** Číslo zarážky v historii; bez ní (vstup do aplikace) nula. */
export function zarazka(stav: unknown): number {
  const n = (stav as { jobiZpet?: unknown } | null)?.jobiZpet;
  return typeof n === "number" && n > 0 ? n : 0;
}

/**
 * Předchozí stránky po přechodu. Návrat na tu poslední ji ze zásobníku ubere
 * (zavření zakázky otevřené ze Zákazníků), jinak by Zpět vedlo dokola.
 */
export function poPrechodu(zasobnik: readonly string[], odkud: string, kam: string): string[] {
  if (odkud === kam) return [...zasobnik];
  if (zasobnik[zasobnik.length - 1] === kam) return zasobnik.slice(0, -1);
  return [...zasobnik, odkud].slice(-NEJVIC_STRANEK);
}

export function useTlacitkoZpet<T extends string>(zapnuto: boolean, stranka: T, prejdi: (s: T) => void): void {
  const zasobnik = useRef<string[]>([]);
  const strankaRef = useRef(stranka);
  const prejdiRef = useRef(prejdi);
  useEffect(() => { prejdiRef.current = prejdi; });

  useEffect(() => {
    zasobnik.current = poPrechodu(zasobnik.current, strankaRef.current, stranka);
    strankaRef.current = stranka;
  }, [stranka]);

  useEffect(() => {
    if (!zapnuto) return;
    zasobnik.current = [];
    const vrstev = () => otevrene(OKNA).length + otevrene("[data-zpet]").length + zasobnik.current.length;
    let predtim = zarazka(history.state);
    let adresa = location.href;
    const srovnej = () => {
      for (let i = zarazka(history.state); i < vrstev(); i++) history.pushState({ ...history.state, jobiZpet: i + 1 }, "");
      predtim = zarazka(history.state);
      adresa = location.href;
    };

    let casovace: number[] = [];
    // Okno se otevře hned, detail někdy až po dotažení dat.
    const poAkci = () => {
      casovace.forEach(clearTimeout);
      casovace = [250, 1200].map((ms) => window.setTimeout(srovnej, ms));
    };

    const naZpet = (e: PopStateEvent) => {
      // Odkaz na kotvu taky vyvolá popstate, ale není to Zpět.
      if (location.href !== adresa) { adresa = location.href; return; }
      const ted = zarazka(e.state);
      const vpred = ted > predtim;
      predtim = ted;
      if (vpred) return;
      const okna = otevrene(OKNA);
      const zpet = otevrene("[data-zpet]");
      if (okna.length > 0) {
        const okno = okna[okna.length - 1];
        // Rozbalený našeptávač zná Esc jen ve svém poli, zavřít ho první.
        const pole = document.activeElement;
        const cil = pole && okno.contains(pole) && pole.getAttribute("aria-expanded") === "true" ? pole : okno;
        cil.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
      } else if (zpet.length > 0) {
        // Skutečné kliknutí pole opustí a tím uloží (detail zásilky); tady to musí udělat kód.
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        zpet[zpet.length - 1].click();
      } else if (zasobnik.current.length > 0) {
        prejdiRef.current(zasobnik.current[zasobnik.current.length - 1] as T);
      } else {
        // Zarážky zbyly po oknech zavřených křížkem: nemají co dělat, odejít hned.
        history.back();
        return;
      }
      // Okno mohlo zůstat otevřené (dotaz na neuložené změny) – zarážku vrátit.
      poAkci();
    };
    window.addEventListener("popstate", naZpet);
    document.addEventListener("click", poAkci, true);
    document.addEventListener("keyup", poAkci, true);
    return () => {
      casovace.forEach(clearTimeout);
      window.removeEventListener("popstate", naZpet);
      document.removeEventListener("click", poAkci, true);
      document.removeEventListener("keyup", poAkci, true);
    };
  }, [zapnuto]);
}
