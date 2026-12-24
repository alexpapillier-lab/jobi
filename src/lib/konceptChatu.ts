import { useCallback, useSyncExternalStore } from "react";
import type { PrilohaChatu, Zminka } from "./chat";

/**
 * Rozepsané zprávy týmového chatu, zvlášť pro každou konverzaci.
 *
 * Pole pro psaní je v panelu jedno. Dřív si text i přílohy neslo do každé
 * konverzace, na kterou se přepnulo, takže zpráva psaná jednomu kolegovi
 * mohla odejít všem. Koncept proto patří klíči servis + kanál. Drží se jen
 * v paměti: přežije přepnutí, hledání i zavření panelu, odhlášení ho zahodí.
 */
export type KonceptChatu = { text: string; mentions: Zminka[]; prilohy: PrilohaChatu[]; nahravam: number };

const PRAZDNY: KonceptChatu = { text: "", mentions: [], prilohy: [], nahravam: 0 };
const koncepty = new Map<string, KonceptChatu>();
const posluchaci = new Set<() => void>();

const oznam = () => posluchaci.forEach((f) => f());

export const klicKonceptuChatu = (serviceId: string, kanal: string) => `${serviceId}|${kanal}`;

export const konceptChatu = (klic: string): KonceptChatu => koncepty.get(klic) ?? PRAZDNY;

export function zmenKonceptChatu(klic: string, zmena: (k: KonceptChatu) => Partial<KonceptChatu>): void {
  const nyni = konceptChatu(klic);
  const dalsi = { ...nyni, ...zmena(nyni) };
  if (!dalsi.text && dalsi.mentions.length === 0 && dalsi.prilohy.length === 0 && dalsi.nahravam <= 0) koncepty.delete(klic);
  else koncepty.set(klic, dalsi);
  oznam();
}

export function zahodKonceptyChatu(): void {
  koncepty.clear();
  oznam();
}

function odebirej(f: () => void): () => void {
  posluchaci.add(f);
  return () => void posluchaci.delete(f);
}

export function useKonceptChatu(klic: string): KonceptChatu {
  return useSyncExternalStore(odebirej, useCallback(() => konceptChatu(klic), [klic]));
}
