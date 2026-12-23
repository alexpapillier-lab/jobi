import { useSyncExternalStore } from "react";
import { prectiNovyVzhled } from "./novyVzhled";

/**
 * Platí nový vzhled? Je výchozí; starý si člověk vrací v Nastavení → Rozhraní.
 *
 * Většinu nového vzhledu dělá CSS navázané na <html data-ui="kalibr">.
 * Tenhle hook je pro místa, kde nestačí přebarvit – kde se mění samotné
 * rozložení (řádek zakázky jako tabulka se sloupci). Starý vzhled přitom
 * zůstává vykreslený stejnou větví jako dřív.
 */
function prihlas(zmena: () => void) {
  window.addEventListener("jobsheet:ui-updated", zmena);
  window.addEventListener("storage", zmena);
  return () => {
    window.removeEventListener("jobsheet:ui-updated", zmena);
    window.removeEventListener("storage", zmena);
  };
}

export function useNovyVzhled(): boolean {
  return useSyncExternalStore(prihlas, prectiNovyVzhled, () => true);
}
