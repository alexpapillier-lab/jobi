import { useEffect, type RefObject } from "react";

/**
 * Hlášky v původním vzhledu jsou vpravo nahoře – přesně tam, kde má otevřený
 * detail, příjem i nová reklamace tlačítka Zrušit a ×. Chyba sama nezmizí, takže by je
 * zakrývala, dokud ji někdo nezavře. Dokud je okno otevřené, posunou se
 * hlášky pod jeho hlavičku (proměnná `--hlasky-shora`, čte ji Toast.tsx).
 */
/** Otevřená okna odspodu nahoru; platí to horní, po jeho zavření zase to pod ním. */
const okna: (() => void)[] = [];

export function useHlaskyPodHlavickou(otevreno: boolean, panel: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const hlavicka = panel.current?.firstElementChild;
    if (!otevreno || !hlavicka) return;
    const koren = document.documentElement;
    const nastav = () => {
      const meritko = parseFloat(getComputedStyle(koren).getPropertyValue("--ui-scale")) || 1;
      koren.style.setProperty("--hlasky-shora", `${Math.round(hlavicka.getBoundingClientRect().bottom / meritko) + 8}px`);
    };
    okna.push(nastav);
    nastav();
    const kdyzHorni = () => { if (okna[okna.length - 1] === nastav) nastav(); };
    const hlidac = new ResizeObserver(kdyzHorni);
    hlidac.observe(hlavicka);
    if (panel.current) hlidac.observe(panel.current);
    window.addEventListener("resize", kdyzHorni);
    return () => {
      hlidac.disconnect();
      window.removeEventListener("resize", kdyzHorni);
      okna.splice(okna.indexOf(nastav), 1);
      const pod = okna[okna.length - 1];
      if (pod) pod();
      else koren.style.removeProperty("--hlasky-shora");
    };
  }, [otevreno, panel]);
}
