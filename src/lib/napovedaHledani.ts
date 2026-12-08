/**
 * Hledání v nápovědě – jeden kód pro web (appjobi.com/napoveda, generátor ho
 * přeloží do web/napoveda/hledani.js) i pro panel „?“ v aplikaci.
 *
 * Bez závislostí a bez serveru: index (web/napoveda/index.json) se načte
 * celý a hledá se v prohlížeči. Umí češtinu bez diakritiky, jednoduché
 * skloňování („faktura“ najde „fakturu“), synonyma ze slovníku
 * (docs/napoveda/synonyma.txt) a běžné překlepy (jedno písmeno, u dlouhých
 * slov dvě). Všechna slova dotazu musí něco najít; když nenajdou, zkusí se
 * méně přísně (aspoň polovina slov).
 *
 * Dotaz se nikam neposílá ani neukládá.
 */

export type SekceDokumentu = { id: string; nadpis: string; text: string };
export type DokumentNapovedy = {
  typ: "clanek" | "pruvodce";
  id: string;
  nazev: string;
  shrnuti: string;
  url?: string;
  kategorie?: string;
  klicova_slova?: string[];
  sekce?: SekceDokumentu[];
};
export type VysledekNapovedy = {
  dokument: DokumentNapovedy;
  skore: number;
  /** Nejlépe odpovídající část článku (kotva), pokud je lepší než začátek. */
  sekce?: { id: string; nadpis: string };
};

type Pole = { tokeny: string[]; vaha: number };
type Pripraveny = { dok: DokumentNapovedy; pole: Pole[]; sekce: Array<{ id: string; nadpis: string; tokeny: string[] }> };
export type PripravenyIndex = { dokumenty: Pripraveny[]; synonyma: Map<string, string[]> };

export const MIN_DELKA = 2;

export function normalizuj(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/** Slova bez diakritiky; jednopísmenná a čistě spojovací vynechá. */
const STOP = new Set(["a", "i", "v", "s", "z", "k", "o", "u", "na", "do", "se", "si", "je", "to", "jak", "co", "kde", "pro", "ze", "po", "od", "za", "mi", "me", "muj", "moje"]);
export function tokeny(s: string): string[] {
  return normalizuj(s).split(/[^a-z0-9]+/).filter((t) => t.length >= 2 && !STOP.has(t));
}

/** Hrubý český kmen: „faktury“, „fakturu“, „fakturou“ → „faktur“. */
export function kmen(t: string): string {
  if (t.length < 5) return t;
  return t.replace(/(ovani|ami|ach|ech|emi|ove|ovi|ych|ymi|ou|em|um|ym|ho|mu|a|e|i|o|u|y)$/, "");
}

/** Damerau-Levenshtein se stropem; nad strop vrací strop + 1. */
export function vzdalenost(a: string, b: string, strop: number): number {
  if (Math.abs(a.length - b.length) > strop) return strop + 1;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    let min = Infinity;
    for (let j = 1; j <= b.length; j++) {
      const c = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      min = Math.min(min, d[i][j]);
    }
    if (min > strop) return strop + 1;
  }
  return d[a.length][b.length];
}

/** Jak dobře slovo dotazu odpovídá slovu dokumentu (0 = vůbec). */
export function shoda(q: string, t: string): number {
  if (q === t) return 1;
  if (q.length >= 3 && t.startsWith(q)) return 0.85;
  const kq = kmen(q);
  if (kq.length >= 4 && kq === kmen(t)) return 0.9;
  if (q.length >= 4) {
    const strop = q.length >= 8 ? 2 : 1;
    if (vzdalenost(q, t, strop) <= strop) return 0.6;
    if (kq.length >= 4 && vzdalenost(kq, kmen(t), 1) <= 1) return 0.55;
  }
  return 0;
}

/**
 * Slovník synonym: každý řádek je skupina rovnocenných výrazů oddělených
 * čárkou („sms, esemeska, textovka“). Prázdné řádky a # komentáře se přeskočí.
 */
export function nactiSynonyma(text: string): Map<string, string[]> {
  const mapa = new Map<string, string[]>();
  for (const radek of text.split("\n")) {
    const r = radek.trim();
    if (!r || r.startsWith("#")) continue;
    const skupina = r.split(",").map((x) => tokeny(x).join(" ")).filter(Boolean);
    for (const v of skupina) mapa.set(v, [...new Set([...(mapa.get(v) ?? []), ...skupina.filter((x) => x !== v)])]);
  }
  return mapa;
}

export function pripravIndex(dokumenty: DokumentNapovedy[], synonyma: Map<string, string[]> | Array<[string, string[]]> = new Map()): PripravenyIndex {
  return {
    synonyma: synonyma instanceof Map ? synonyma : new Map(synonyma),
    dokumenty: dokumenty.map((dok) => ({
      dok,
      pole: [
        { tokeny: tokeny(dok.nazev), vaha: 10 },
        { tokeny: (dok.klicova_slova ?? []).flatMap(tokeny), vaha: 7 },
        { tokeny: (dok.sekce ?? []).flatMap((s) => tokeny(s.nadpis)), vaha: 5 },
        { tokeny: tokeny(dok.shrnuti), vaha: 4 },
        { tokeny: (dok.sekce ?? []).flatMap((s) => tokeny(s.text)), vaha: 1 },
      ],
      sekce: (dok.sekce ?? []).filter((s) => s.id).map((s) => ({ id: s.id, nadpis: s.nadpis, tokeny: tokeny(`${s.nadpis} ${s.nadpis} ${s.text}`) })),
    })),
  };
}

function nejlepsi(slova: string[][], seznam: string[]): number {
  // slova = alternativy jednoho slova dotazu (slovo + synonyma)
  let m = 0;
  for (const alternativy of slova) for (const [i, q] of alternativy.entries()) {
    const koef = i === 0 ? 1 : 0.8;
    for (const t of seznam) {
      const s = shoda(q, t) * koef;
      if (s > m) m = s;
      if (m === 1) return 1;
    }
  }
  return m;
}

export function hledej(index: PripravenyIndex, dotaz: string, limit = 8): VysledekNapovedy[] {
  if (normalizuj(dotaz).trim().length < MIN_DELKA) return [];
  const slova = tokeny(dotaz);
  if (slova.length === 0) return [];
  // Víceslovná synonyma („denni uzaverka“) se hledají v celém dotazu.
  const celyDotaz = slova.join(" ");
  const alternativy = slova.map((w) => [w, ...(index.synonyma.get(w) ?? []).flatMap((x) => x.split(" "))]);
  for (const [klic, syn] of index.synonyma) if (klic.includes(" ") && celyDotaz.includes(klic)) alternativy.push([...syn.flatMap((x) => x.split(" "))]);

  const ohodnot = (minimum: number) => {
    const out: VysledekNapovedy[] = [];
    for (const d of index.dokumenty) {
      let skore = 0;
      let nalezenych = 0;
      for (const alt of alternativy) {
        let nej = 0;
        for (const p of d.pole) nej = Math.max(nej, nejlepsi([alt], p.tokeny) * p.vaha);
        if (nej > 0) nalezenych++;
        skore += nej;
      }
      if (nalezenych < Math.ceil(alternativy.length * minimum) || skore === 0) continue;
      let sekce: VysledekNapovedy["sekce"];
      let sekceSkore = 0;
      for (const s of d.sekce) {
        const v = alternativy.reduce((a, alt) => a + nejlepsi([alt], s.tokeny), 0);
        if (v > sekceSkore) { sekceSkore = v; sekce = { id: s.id, nadpis: s.nadpis }; }
      }
      out.push({ dokument: d.dok, skore: skore * (d.dok.typ === "clanek" ? 1 : 0.9), ...(sekce ? { sekce } : {}) });
    }
    return out.sort((a, b) => b.skore - a.skore).slice(0, limit);
  };
  const prisne = ohodnot(1);
  return prisne.length ? prisne : alternativy.length > 1 ? ohodnot(0.5) : [];
}

/** Dokumenty z web/napoveda/index.json (články a katalog průvodců). */
export function dokumentyZIndexu(index: { clanky: Array<Omit<DokumentNapovedy, "typ">>; pruvodci?: Array<{ id: string; nazev: string; popis: string; clanek?: string }> }): DokumentNapovedy[] {
  return [
    ...index.clanky.map((c) => ({ ...c, typ: "clanek" as const })),
    ...(index.pruvodci ?? []).map((p) => ({ typ: "pruvodce" as const, id: p.id, nazev: p.nazev, shrnuti: p.popis, ...(p.clanek ? { url: `/napoveda/${p.clanek}` } : {}) })),
  ];
}

/**
 * Články k obrazovce, kde uživatel právě je (panel „?“). Klíč je stránka
 * z navigace (`orders`), v Nastavení `settings:<podsekce>`. Přednost mají
 * články vázané na méně obrazovek – jsou o téhle obrazovce konkrétněji.
 */
export function clankyKObrazovce<T extends { obrazovky?: string[] }>(clanky: T[], page: string, subsection: string | null, limit = 3): T[] {
  const klic = page === "settings" ? (subsection ? `settings:${subsection}` : null) : page;
  if (!klic) return [];
  return clanky
    .map((c, i) => ({ c, i, n: c.obrazovky?.length ?? 0 }))
    .filter((x) => x.c.obrazovky?.includes(klic))
    .sort((a, b) => a.n - b.n || a.i - b.i)
    .slice(0, limit)
    .map((x) => x.c);
}
