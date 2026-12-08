import { useEffect, useRef } from "react";

/**
 * Serverové stránkování: když okno hledá v zakázkách v paměti (stejné
 * zařízení, výběr původní zakázky), dotáhne se k zadanému textu odpovídající
 * zakázky ze serveru. Bez stránkování je `dotahni` nedefinované a nic se neděje.
 */
export function useDotazeniZakazek(dotahni: ((hledani: string) => Promise<void> | void) | undefined, texty: (string | null | undefined)[]): void {
  const dotahniRef = useRef(dotahni);
  useEffect(() => {
    dotahniRef.current = dotahni;
  });
  const klic = texty.map((t) => (t ?? "").trim()).filter((t) => t.length >= 3).join("\u0001");
  useEffect(() => {
    if (!klic || !dotahniRef.current) return;
    const casovac = window.setTimeout(() => {
      for (const t of klic.split("\u0001")) void dotahniRef.current?.(t);
    }, 300);
    return () => window.clearTimeout(casovac);
  }, [klic]);
}
