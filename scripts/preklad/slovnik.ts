/** Všechny texty aplikace podle klíče a pravidla, která musí překlad splnit. */
import { CESKA_PISMENA, idTextu, klicSlovniku, seberTexty, vlozky, type Sber } from "./sber.ts";
import { oblast, prectiSoubor, souboryKPrekladu, type Oblast } from "./oblasti.ts";

export type Heslo = {
  id: string;
  klic: string;
  cs: string[];
  vyznam?: string;
  oblast: Oblast;
  /** Kde všude se text ukazuje (nejvýš tři místa). */
  kde: string[];
  limit?: number;
  soubory: string[];
  prevedene: boolean;
};

export function seberVse(soubory: string[] = souboryKPrekladu()): { hesla: Map<string, Heslo>; sbery: Map<string, Sber> } {
  const hesla = new Map<string, Heslo>();
  const sbery = new Map<string, Sber>();
  for (const s of soubory) {
    const o = oblast(s);
    const sber = seberTexty(s, prectiSoubor(s), { oblast: o.nazev });
    sbery.set(s, sber);
    for (const j of sber.jednotky) {
      const klic = klicSlovniku(j.cs, j.vyznam);
      const h = hesla.get(klic);
      if (!h) {
        hesla.set(klic, { id: idTextu(klic), klic, cs: j.cs, vyznam: j.vyznam, oblast: o, kde: [j.kontext], limit: j.limit, soubory: [s], prevedene: j.druh === "prevedene" });
        continue;
      }
      // Společný text patří k té oblasti, která se překládá dřív.
      if (o.skupina < h.oblast.skupina) h.oblast = o;
      if (!h.kde.includes(j.kontext) && h.kde.length < 3) h.kde.push(j.kontext);
      if (j.limit) h.limit = Math.min(h.limit ?? j.limit, j.limit);
      if (!h.soubory.includes(s)) h.soubory.push(s);
      h.prevedene ||= j.druh === "prevedene";
    }
  }
  return { hesla, sbery };
}

export const POCET_TVARU_EN = 2;

/** Co je na překladu špatně; prázdné pole = v pořádku. */
export function chybyPrekladu(klic: string, en: string): string[] {
  const chyby: string[] = [];
  // Svislítko s mezerami („Cena | Sklad“) je obyčejný text, ne tvary čísla.
  const holy = klic.replace(/§[^§]*$/, "");
  const mnozne = holy.split("|").length === 3 && !/\s\||\|\s/.test(holy);
  const cs = mnozne ? holy.split("|") : [holy];
  const tvary = mnozne ? en.split("|") : [en];
  if (!en.trim()) return ["překlad chybí"];
  if (mnozne && tvary.length !== POCET_TVARU_EN) return [`množné číslo musí mít ${POCET_TVARU_EN} tvary oddělené svislítkem (jeden | víc)`];
  if (!mnozne && /\|/.test(en) && !/\|/.test(klic)) chyby.push("přebývá svislítko");
  const chce = new Set(vlozky(mnozne ? cs[2] : cs[0]));
  const vzor = vlozky(mnozne ? cs[2] : cs[0]).join(" ");
  tvary.forEach((t, i) => {
    // V jednotném čísle smí počet chybět („1 day“ i „one day“), jinde ne.
    const ma = vlozky(t);
    if (ma.join(" ") === vzor || (mnozne && i === 0 && ma.join(" ") === vlozky(cs[0]).join(" ")) || (mnozne && i === 0 && [...ma, "{n}"].sort().join(" ") === vzor)) return;
    const chybi = [...chce].filter((v) => !ma.includes(v)), navic = ma.filter((v) => !chce.has(v));
    chyby.push(`nesedí proměnné nebo značky${chybi.length ? `, chybí ${chybi.join(" ")}` : ""}${navic.length ? `, navíc ${navic.join(" ")}` : ""}${!chybi.length && !navic.length ? ", jiný počet" : ""}`);
  });
  const kraj = (s: string) => [/^\s*/.exec(s)![0].length > 0, /\s*$/.exec(s)![0].length > 0].join();
  if (!mnozne && kraj(cs[0]) !== kraj(en)) chyby.push("nesedí mezera na začátku nebo na konci");
  return chyby;
}
/** Na co se má člověk podívat, ale import to nezastaví. */
export function podezreni(h: Heslo, en: string): string[] {
  const out: string[] = [];
  if (CESKA_PISMENA.test(en.replace(/IČO|DIČ|Kč/g, "")) ) out.push("v angličtině zůstala písmena s háčky nebo čárkami");
  if (h.limit && Math.max(...en.split("|").map((t) => t.length)) > h.limit) out.push(`delší než ${h.limit} znaků, může se uříznout`);
  if (/[\p{Ll},] Jobi(?! (Web|Docs)\b)\b/u.test(en)) out.push("uprostřed věty má být „jobi“ s malým j");
  if (/\bjob[- ]?(offer|seeker|posting)|\border\b/i.test(en) && /zakázk/i.test(h.klic)) out.push("„zakázka“ je ve slovníčku „job“");
  return out;
}
/** Slovník se ukládá seřazený, ať se změny dají číst a neslučují se zbytečné konflikty. */
export function serazeny(s: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(s).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}
