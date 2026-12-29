import { useSyncExternalStore } from "react";
import { tr } from "../i18n/preklad";

/**
 * Paměť hlášek pro centrum oznámení (nový vzhled). Drží se jen v paměti
 * okna: po obnovení stránky je prázdná a nic se neukládá na disk ani server.
 * Zapisují se chyby a hlášky s akcí – „Uloženo“ by ji jen zaplevelilo.
 */
export type ZaznamHlasky = { id: string; zprava: string; pod?: string; druh: "success" | "error" | "info"; kdy: number };

export const NEJVYS_V_HISTORII = 50;

type Stav = { polozky: ZaznamHlasky[]; neprectene: number };
let stav: Stav = { polozky: [], neprectene: 0 };
const posluchaci = new Set<() => void>();
const oznam = () => { for (const p of posluchaci) p(); };

/** Čistý krok: nový záznam nahoru, stejná zpráva se neopakuje, délka je omezená. */
export function pridejDoHistorie(s: Stav, z: ZaznamHlasky): Stav {
  const bez = s.polozky.filter((p) => !(p.zprava === z.zprava && p.druh === z.druh && p.pod === z.pod));
  const pribylo = bez.length === s.polozky.length;
  return { polozky: [z, ...bez].slice(0, NEJVYS_V_HISTORII), neprectene: Math.min(NEJVYS_V_HISTORII, s.neprectene + (pribylo ? 1 : 0)) };
}

/**
 * Čistý krok: záznamy jednoho zdroje (id začíná `predpona`) nahradí jejich
 * aktuálním stavem. Nepřečtený je jen záznam, který tu ještě nebyl a není v `prectene`.
 */
export function nahradTrvale(s: Stav, predpona: string, zaznamy: readonly ZaznamHlasky[], prectene: ReadonlySet<string>): Stav {
  const mel = new Set(s.polozky.map((p) => p.id));
  const pribylo = zaznamy.filter((z) => !mel.has(z.id) && !prectene.has(z.id)).length;
  const polozky = [...zaznamy, ...s.polozky.filter((p) => !p.id.startsWith(predpona))].sort((a, b) => b.kdy - a.kdy).slice(0, NEJVYS_V_HISTORII);
  return { polozky, neprectene: Math.min(polozky.length, s.neprectene + pribylo) };
}

/** Vymazané záznamy se při dalším načtení nevrátí. */
const vymazane = new Set<string>();
export function zapisTrvaleHlasky(predpona: string, zaznamy: readonly ZaznamHlasky[], prectene: ReadonlySet<string>): void {
  stav = nahradTrvale(stav, predpona, zaznamy.filter((z) => !vymazane.has(z.id)), prectene);
  oznam();
}

export function zapisHlasku(z: ZaznamHlasky): void { stav = pridejDoHistorie(stav, z); oznam(); }
export function oznacHlaskyPrectene(): void { if (stav.neprectene === 0) return; stav = { ...stav, neprectene: 0 }; oznam(); }
export function vymazHistoriiHlasek(): void { for (const p of stav.polozky) vymazane.add(p.id); stav = { polozky: [], neprectene: 0 }; oznam(); }

export function useHistorieHlasek(): Stav {
  return useSyncExternalStore((cb) => { posluchaci.add(cb); return () => posluchaci.delete(cb); }, () => stav, () => stav);
}

/** „před 3 min“, „před 2 h“ – stačí hrubě, historie žije jen do obnovení stránky. */
export function predJakDlouho(kdy: number, ted: number): string {
  const min = Math.floor(Math.max(0, ted - kdy) / 60000);
  if (min < 1) return tr("teď");
  if (min < 60) return tr("před {min} min", { min });
  return tr("před {h} h", { h: Math.floor(min / 60) });
}

/* ---------- Rozdělaný průvodce („Později“) ---------- */

export type RozdelanyPruvodce = { id: string; krok: number };
const klicRozdelaneho = (userId: string) => `jobsheet_pruvodce_rozdelany_v1:${userId}`;

export function nactiRozdelanehoPruvodce(userId: string): RozdelanyPruvodce | null {
  try {
    const r = JSON.parse(localStorage.getItem(klicRozdelaneho(userId)) || "null") as Partial<RozdelanyPruvodce> | null;
    return r && typeof r.id === "string" && typeof r.krok === "number" && r.krok >= 0 ? { id: r.id, krok: Math.floor(r.krok) } : null;
  } catch { return null; }
}
export function ulozRozdelanehoPruvodce(userId: string, r: RozdelanyPruvodce | null): void {
  try {
    if (r) localStorage.setItem(klicRozdelaneho(userId), JSON.stringify(r));
    else localStorage.removeItem(klicRozdelaneho(userId));
  } catch { /* úložiště nemusí být dostupné – průvodce se jen nezapamatuje */ }
}
