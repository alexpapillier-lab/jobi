/** Formátování a pomocné funkce Ekonomiky (bez Reactu – kvůli fast refresh odděleně od prvky.tsx). */
import { kc } from "../format";
import { mesiceObdobi, type Mesic, type Obdobi } from "./model";

/** Částka v původní měně („25,00 USD“). */
export const vMene = (c: number | null, mena: string) => (c === null ? "–" : mena === "CZK" ? kc(c) : `${c.toLocaleString("cs-CZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}\u00a0${mena}`);
/** Kč s haléři jen u malých částek (sazby, odhady). */
export const kcPresne = (n: number) => (Math.abs(n) < 100 && n !== Math.round(n) ? `${n.toLocaleString("cs-CZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}\u00a0Kč` : kc(n));
export const procento = (x: number | null, des = 0) => (x === null ? "–" : `${(x * 100).toLocaleString("cs-CZ", { maximumFractionDigits: des, minimumFractionDigits: des })}\u00a0%`);
/** Zkrácené Kč do grafu („12,4 tis.“). */
export const kcOsa = (n: number) => (Math.abs(n) >= 1_000_000 ? `${(n / 1_000_000).toLocaleString("cs-CZ", { maximumFractionDigits: 1 })} mil.` : Math.abs(n) >= 1000 ? `${(n / 1000).toLocaleString("cs-CZ", { maximumFractionDigits: 1 })} tis.` : String(Math.round(n)));

export type BodToku = { mesic: Mesic; prijmy: number; naklady: number; ocekavane: number; vysledek: number | null; mimo?: boolean; neuplny?: boolean };

/** Měsíce grafu: celé období (nejvýš 24), u kratšího posledních 12 měsíců končících obdobím. */
export const mesiceGrafu = (o: Obdobi): Mesic[] => {
  const m = mesiceObdobi(o);
  if (m.length >= 6) return m.slice(-24);
  const out: Mesic[] = [];
  const [r, mm] = o.do.split("-").map(Number);
  for (let i = 11; i >= 0; i--) { const d = new Date(r, mm - 1 - i, 1); out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`); }
  return out;
};
