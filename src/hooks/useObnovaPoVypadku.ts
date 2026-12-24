import { useEffect, useRef } from "react";

/**
 * Dokud stránka hlásí, že se data nenačetla, zkouší to sama znovu.
 *
 * Bez toho hláška „nepodařilo se načíst“ visela i dávno po návratu spojení,
 * dokud někdo neklikl na „Zkusit znovu“. Pokusy se prodlužují (5, 15, 30 a pak
 * po 60 s), ať se při delším výpadku server nezahltí. Na pozadí se čeká
 * a po návratu do okna nebo připojení k síti se zkusí hned.
 */
export const PRODLEVY_MS = [5_000, 15_000, 30_000, 60_000];
/** Nejkratší odstup pokusů, když signály „online“ a návrat do okna přijdou naráz. */
const NEJKRATSI_ODSTUP_MS = 3_000;
/** Po takové době od posledního pokusu jde o nový výpadek a počítá se od začátku. */
const NOVY_VYPADEK_MS = 3 * 60_000;

/** Mimo komponentu: hláška při pokusu často zmizí a s ní i komponenta, která ji ukazuje. */
const pokusy = new Map<string, { pocet: number; kdy: number }>();

export function prodlevaPokusu(klic: string, ted: number): number {
  const p = pokusy.get(klic);
  if (!p || ted - p.kdy > NOVY_VYPADEK_MS) return PRODLEVY_MS[0];
  return PRODLEVY_MS[Math.min(p.pocet, PRODLEVY_MS.length - 1)];
}

export function zapisPokus(klic: string, ted: number): void {
  const p = pokusy.get(klic);
  pokusy.set(klic, { pocet: p && ted - p.kdy <= NOVY_VYPADEK_MS ? p.pocet + 1 : 1, kdy: ted });
}

export function useObnovaPoVypadku(klic: string, selhalo: boolean, znovu: () => void): void {
  const znovuRef = useRef(znovu);
  useEffect(() => { znovuRef.current = znovu; });

  useEffect(() => {
    if (!selhalo) return;
    let casovac: ReturnType<typeof setTimeout> | null = null;
    const zkus = () => {
      if (document.visibilityState === "hidden") return;
      zapisPokus(klic, Date.now());
      znovuRef.current();
      // Stránka, která při pokusu hlášku nechá, další vykreslení nevyvolá.
      naplanuj();
    };
    const naplanuj = () => {
      if (casovac) clearTimeout(casovac);
      casovac = setTimeout(zkus, prodlevaPokusu(klic, Date.now()));
    };
    const hned = () => {
      const p = pokusy.get(klic);
      if (p && Date.now() - p.kdy < NEJKRATSI_ODSTUP_MS) return;
      zkus();
    };
    const naViditelnost = () => { if (document.visibilityState === "visible") hned(); };
    naplanuj();
    window.addEventListener("online", hned);
    document.addEventListener("visibilitychange", naViditelnost);
    return () => {
      if (casovac) clearTimeout(casovac);
      window.removeEventListener("online", hned);
      document.removeEventListener("visibilitychange", naViditelnost);
    };
  }, [klic, selhalo]);
}
