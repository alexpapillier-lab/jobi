/**
 * Oblíbené (připnuté) servisy – osobní nastavení v localStorage tohoto prohlížeče.
 * Sdílený stav bez provideru (i mezi záložkami přes událost „storage“).
 */
import { useSyncExternalStore } from "react";
import { parsujOblibene, prepniOblibeny } from "./model";

const KLIC = "jobi_owner_oblibene_v1";
const posluchaci = new Set<() => void>();
let cache: { text: string | null; seznam: string[] } = { text: null, seznam: [] };
const PRAZDNE: string[] = [];

function cti(): string[] {
  let text: string | null = null;
  try { text = localStorage.getItem(KLIC); } catch { /* nedostupné */ }
  if (text !== cache.text) cache = { text, seznam: parsujOblibene(text) };
  return cache.seznam;
}
function odebirej(f: () => void): () => void {
  posluchaci.add(f);
  const s = (e: StorageEvent) => { if (e.key === KLIC) f(); };
  window.addEventListener("storage", s);
  return () => { posluchaci.delete(f); window.removeEventListener("storage", s); };
}

export function useOblibene(): string[] {
  return useSyncExternalStore(odebirej, cti, () => PRAZDNE);
}
export function prepniOblibene(id: string): void {
  try { localStorage.setItem(KLIC, JSON.stringify(prepniOblibeny(cti(), id))); } catch { /* nedostupné */ }
  for (const f of posluchaci) f();
}

