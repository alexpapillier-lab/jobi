/**
 * Oblíbené (připnuté) servisy – jen v tomto prohlížeči (localStorage), bez
 * serveru: nejde o data zákazníka, jen o pohodlí majitele. Seznam může číst
 * i ⌘K paleta / seznam servisů (hlavní session) přes `nactiOblibene`.
 */
import { useCallback, useEffect, useState } from "react";
import { prectiOblibene, prepniOblibeny } from "./model";

const KLIC = "jobi-owner-oblibene";
const UDALOST = "jobi-owner-oblibene";

export function nactiOblibene(): string[] {
  try { return prectiOblibene(window.localStorage.getItem(KLIC)); } catch { return []; }
}

export function useOblibene(): { oblibene: string[]; jeOblibeny: (id: string) => boolean; prepni: (id: string) => void } {
  const [oblibene, setOblibene] = useState<string[]>(() => (typeof window === "undefined" ? [] : nactiOblibene()));
  useEffect(() => {
    const zmena = () => setOblibene(nactiOblibene());
    window.addEventListener("storage", zmena);
    window.addEventListener(UDALOST, zmena);
    return () => { window.removeEventListener("storage", zmena); window.removeEventListener(UDALOST, zmena); };
  }, []);
  const prepni = useCallback((id: string) => {
    const novy = prepniOblibeny(nactiOblibene(), id);
    try { window.localStorage.setItem(KLIC, JSON.stringify(novy)); } catch { /* soukromý režim – zůstane jen v paměti */ }
    setOblibene(novy);
    window.dispatchEvent(new Event(UDALOST));
  }, []);
  return { oblibene, jeOblibeny: (id) => oblibene.includes(id), prepni };
}
