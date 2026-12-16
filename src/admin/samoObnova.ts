import { useEffect, useRef } from "react";

/** Jak často se data v Owneru sama obnovují (jen při viditelné kartě). */
export const AUTO_OBNOVA_MS = 60_000;

/**
 * Obnoví data každou minutu, když je karta vidět, a hned po návratu na kartu,
 * pokud jsou starší než minuta. Během načítání nic dalšího nespouští.
 */
export function useSamoObnova(nacteno: Date | null, nacitam: boolean, obnov: () => void) {
  const stav = useRef({ nacteno, nacitam, obnov });
  useEffect(() => { stav.current = { nacteno, nacitam, obnov }; }, [nacteno, nacitam, obnov]);
  useEffect(() => {
    const zkus = () => {
      const s = stav.current;
      if (document.visibilityState !== "visible" || s.nacitam) return;
      if (s.nacteno && Date.now() - s.nacteno.getTime() < AUTO_OBNOVA_MS - 1000) return;
      s.nacitam = true;
      s.obnov();
    };
    const t = window.setInterval(zkus, AUTO_OBNOVA_MS);
    document.addEventListener("visibilitychange", zkus);
    return () => { window.clearInterval(t); document.removeEventListener("visibilitychange", zkus); };
  }, []);
}
