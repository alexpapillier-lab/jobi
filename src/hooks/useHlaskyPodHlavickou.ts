import { useEffect, type RefObject } from "react";

/**
 * Hlášky v původním vzhledu jsou vpravo nahoře – přesně tam, kde má otevřený
 * detail i příjem tlačítka Zrušit a ×. Chyba sama nezmizí, takže by je
 * zakrývala, dokud ji někdo nezavře. Dokud je okno otevřené, posunou se
 * hlášky pod jeho hlavičku (proměnná `--hlasky-shora`, čte ji Toast.tsx).
 */
export function useHlaskyPodHlavickou(otevreno: boolean, panel: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const hlavicka = panel.current?.firstElementChild;
    if (!otevreno || !hlavicka) return;
    const koren = document.documentElement;
    const nastav = () => {
      const meritko = parseFloat(getComputedStyle(koren).getPropertyValue("--ui-scale")) || 1;
      koren.style.setProperty("--hlasky-shora", `${Math.round(hlavicka.getBoundingClientRect().bottom / meritko) + 8}px`);
    };
    nastav();
    const hlidac = new ResizeObserver(nastav);
    hlidac.observe(hlavicka);
    if (panel.current) hlidac.observe(panel.current);
    window.addEventListener("resize", nastav);
    return () => {
      hlidac.disconnect();
      window.removeEventListener("resize", nastav);
      koren.style.removeProperty("--hlasky-shora");
    };
  }, [otevreno, panel]);
}
