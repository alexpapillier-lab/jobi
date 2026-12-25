/**
 * Vyplácení odměn: kdo má za měsíc kolik dostat a co se převádí z dřívějška.
 *
 * Vyplacený měsíc je uzavřený: databáze si při vyplacení uloží snímek odměn
 * (odmeny_zamek, migrace 20270225115000) a jeho součet se už nemění.
 *
 * Převod: do vyplaceného měsíce může něco přibýt (ruční odměna schválená
 * později, vyplacení před koncem měsíce). To je doplatek – do součtu měsíce
 * se nepočítá a převede se. Rozdíl se počítá jako
 *
 *   součet vyplacených měsíců + doplatky − vyplaceno − odepsáno
 *
 * a přičte se k další výplatě. Do ní zapsaná částka rozdíl obsahuje, takže
 * se tím sám vyrovná. Vše se počítá z měsíční řady za posledních 12 měsíců
 * (odmeny_prehled → mesice) za celý servis, bez filtru pobočky.
 */
import { posunKlicMesice } from "./odmeny";
import { tr } from "../i18n/preklad";

export type VyplataZaznam = {
  userId: string;
  /** „2026-11“ */
  obdobi: string;
  castka: number;
  vyplacenoAt: string;
  /** Část rozdílu, kterou správce smazal. */
  odepsano: number;
  /** Výdej hotovosti zapsaný do pokladny při vyplacení. */
  pokladnaPohybId: string | null;
};

export type MesicniSoucet = { mesic: string; userId: string | null; jmeno: string; pocet: number; castka: number; /** Přibylo až po vyplacení měsíce; v `castka` není. */ doplatek?: number };

export type Prevod = { castka: number; zMesicu: string[] };

export type RadekVyplaty = {
  userId: string | null;
  jmeno: string;
  pocet: number;
  /** Odměny započtené v tomhle měsíci. */
  zaMesic: number;
  vyplata: VyplataZaznam | null;
  /** Rozdíl z vyplacených měsíců, který ještě nikdo nedostal (záporný = přeplaceno). */
  prevod: number;
  zMesicu: string[];
  /** Kolik teď vyplatit; u vyplaceného řádku 0. */
  kVyplaceni: number;
};

const na2 = (n: number) => Math.round(n * 100) / 100 || 0;

function soucetMesice(mesice: readonly MesicniSoucet[], userId: string | null, mesic: string): MesicniSoucet | null {
  return mesice.find((m) => m.mesic === mesic && m.userId === userId) ?? null;
}

/** Od kterého měsíce měsíční řada sahá – starší výplaty nejde s ničím porovnat. */
export function zacatekRady(tentoMesic: string): string {
  return posunKlicMesice(tentoMesic, -11);
}

export function prevodCloveka(userId: string, mesice: readonly MesicniSoucet[], vyplaty: readonly VyplataZaznam[]): Prevod {
  const moje = vyplaty.filter((v) => v.userId === userId).sort((a, b) => a.obdobi.localeCompare(b.obdobi));
  let zustatek = 0;
  let zMesicu: string[] = [];
  for (const v of moje) {
    const soucet = soucetMesice(mesice, userId, v.obdobi);
    const rozdil = na2((soucet?.castka ?? 0) + (soucet?.doplatek ?? 0) - v.castka - v.odepsano);
    if (rozdil === 0) continue;
    zustatek = na2(zustatek + rozdil);
    // Co se mezi sebou vyrovnalo (převod už vyplacený v pozdějším měsíci), se nejmenuje.
    if (zustatek === 0) zMesicu = [];
    else zMesicu.push(v.obdobi);
  }
  return { castka: zustatek, zMesicu };
}

/** Řádky karty Vyplácení za měsíc: kdo v něm má odměnu, výplatu, nebo převod. */
export function radkyVyplaceni(
  mesic: string,
  mesice: readonly MesicniSoucet[],
  vyplaty: readonly VyplataZaznam[],
  jmenaClenu: ReadonlyMap<string, string> = new Map(),
): RadekVyplaty[] {
  const lide = new Set<string | null>();
  for (const m of mesice) if (m.mesic === mesic) lide.add(m.userId);
  for (const v of vyplaty) {
    if (v.obdobi === mesic) lide.add(v.userId);
    else if (prevodCloveka(v.userId, mesice, vyplaty).castka !== 0) lide.add(v.userId);
  }
  const radky = [...lide].map((userId): RadekVyplaty => {
    const soucet = soucetMesice(mesice, userId, mesic);
    const vyplata = userId ? (vyplaty.find((v) => v.userId === userId && v.obdobi === mesic) ?? null) : null;
    const prevod = userId ? prevodCloveka(userId, mesice, vyplaty) : { castka: 0, zMesicu: [] };
    const zaMesic = soucet?.castka ?? 0;
    return {
      userId,
      jmeno: soucet?.jmeno
        ?? (userId ? (jmenaClenu.get(userId) ?? mesice.find((m) => m.userId === userId)?.jmeno ?? tr("Bývalý člen")) : tr("Nepřiřazeno")),
      pocet: soucet?.pocet ?? 0,
      zaMesic,
      vyplata,
      prevod: prevod.castka,
      zMesicu: prevod.zMesicu,
      kVyplaceni: vyplata || !userId ? 0 : Math.max(0, na2(zaMesic + prevod.castka)),
    };
  });
  // Nevyplacení nahoře, pak podle částky; nepřiřazené úplně dole.
  const poradi = (r: RadekVyplaty) => (!r.userId ? 2 : r.vyplata ? 1 : 0);
  const castka = (r: RadekVyplaty) => r.vyplata?.castka ?? r.kVyplaceni;
  return radky.sort((a, b) => poradi(a) - poradi(b) || castka(b) - castka(a) || a.jmeno.localeCompare(b.jmeno, "cs"));
}

/**
 * Jde řádek označit jako vyplacený? Buď je co dát, nebo má měsíc odměny,
 * které pohltilo dřívější přeplacení (zapíše se 0 a rozdíl se tím sníží).
 */
export function lzeVyplatit(r: RadekVyplaty): boolean {
  return !!r.userId && !r.vyplata && (r.kVyplaceni > 0 || (r.zaMesic > 0 && r.prevod < 0));
}

export function zbyvaVyplatit(radky: readonly RadekVyplaty[]): number {
  return na2(radky.reduce((s, r) => s + r.kVyplaceni, 0));
}

/** Má měsíc někoho, komu se za něj ještě nevyplatilo? */
export function maNevyplacene(mesic: string, mesice: readonly MesicniSoucet[], vyplaty: readonly VyplataZaznam[]): boolean {
  return mesice.some((m) => m.mesic === mesic && !!m.userId && m.castka > 0 && !vyplaty.some((v) => v.userId === m.userId && v.obdobi === mesic));
}

/** Který měsíc správci otevřít: minulý, dokud není celý vyplacený, jinak aktuální. */
export function vychoziMesicSpravce(tentoMesic: string, mesice: readonly MesicniSoucet[], vyplaty: readonly VyplataZaznam[]): string {
  const minuly = posunKlicMesice(tentoMesic, -1);
  return maNevyplacene(minuly, mesice, vyplaty) ? minuly : tentoMesic;
}

/**
 * Ostatní skončené měsíce s nevyplacenými odměnami – od první výplaty (co
 * bylo před ní, se v aplikaci nevyplácelo). Bez zobrazeného měsíce.
 */
export function dalsiNevyplaceneMesice(
  zobrazeny: string,
  tentoMesic: string,
  mesice: readonly MesicniSoucet[],
  vyplaty: readonly VyplataZaznam[],
): string[] {
  if (vyplaty.length === 0) return [];
  const prvni = vyplaty.reduce((min, v) => (v.obdobi < min ? v.obdobi : min), vyplaty[0].obdobi);
  const od = prvni > zacatekRady(tentoMesic) ? prvni : zacatekRady(tentoMesic);
  const vysledek: string[] = [];
  for (let m = od; m < tentoMesic; m = posunKlicMesice(m, 1)) {
    if (m !== zobrazeny && maNevyplacene(m, mesice, vyplaty)) vysledek.push(m);
  }
  return vysledek;
}

/** Záznam, na který se při smazání převodu připíše odepsaná částka: naposledy vyplacený. */
export function posledniVyplata(userId: string, vyplaty: readonly VyplataZaznam[]): VyplataZaznam | null {
  return vyplaty.filter((v) => v.userId === userId).sort((a, b) => b.vyplacenoAt.localeCompare(a.vyplacenoAt))[0] ?? null;
}
