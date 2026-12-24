/**
 * Sklad – výpočty nad seznamem dílů bez přístupu k databázi.
 *
 * Jedno místo pro to, co se na stránce Sklad počítá víckrát: stav dílu
 * (vyprodáno / dochází), hledání (název, kód, EAN, kód dodavatele, model),
 * nalezení dílu podle naskenovaného kódu, odhad, na kolik dní díl vydrží,
 * řazení a export do CSV. Dřív to bylo rozeseté po komponentě a „pod
 * minimem“ se na dvou místech počítalo jinak (dlaždice 182, objednávky 236).
 */

import { bunkaCsv } from "./csv";
import { minimalniZasoba } from "./inventoryDb";
import { tr, trText } from "../i18n/preklad";

export type DilProVypocet = {
  id: string;
  name: string;
  stock: number;
  stockByWarehouse: Record<string, number>;
  price: number;
  purchasePrice?: number | null;
  minStock?: number | null;
  supplierId?: string | null;
  supplierSku?: string | null;
  barcode?: string | null;
  sku?: string;
  description?: string;
  categoryId?: string;
  modelIds: string[];
};

/** Kolik kusů je ve vybraných skladech (prázdné pole = všechny). */
export function kusyVeSkladech(p: Pick<DilProVypocet, "stock" | "stockByWarehouse">, sklady: readonly string[] | null): number {
  if (!sklady) return p.stock;
  let n = 0;
  for (const id of sklady) n += p.stockByWarehouse[id] ?? 0;
  return n;
}

/**
 * Dochází = skladem méně, než je minimální zásoba (výchozí 5 ks).
 * Zahrnuje i vyprodané – jedna definice pro přehled, filtr i objednávky.
 */
export function dochazi(p: Pick<DilProVypocet, "stock" | "minStock">): boolean {
  return p.stock < minimalniZasoba(p);
}

export type StavDilu = "vyprodano" | "dochazi" | "ok";

export function stavDilu(p: Pick<DilProVypocet, "stock" | "minStock">): StavDilu {
  if (p.stock <= 0) return "vyprodano";
  if (dochazi(p)) return "dochazi";
  return "ok";
}

/** Marže v Kč a v % z prodejní ceny; `null`, když nákupní cena chybí. */
export function marze(p: Pick<DilProVypocet, "price" | "purchasePrice">): { kc: number; procent: number | null } | null {
  if (p.purchasePrice == null || !Number.isFinite(p.purchasePrice) || !Number.isFinite(p.price)) return null;
  const kc = p.price - p.purchasePrice;
  return { kc, procent: p.price > 0 ? Math.round((kc / p.price) * 100) : null };
}

/**
 * Na kolik dní vydrží volné kusy při spotřebě za posledních `dni` dní.
 * `null` = díl se nespotřebovává (nedá se odhadnout).
 */
export function vydrziDni(volne: number, spotrebaZaObdobi: number, dni = 90): number | null {
  if (!(spotrebaZaObdobi > 0) || dni <= 0) return null;
  const zaDen = spotrebaZaObdobi / dni;
  return Math.max(0, Math.floor(Math.max(0, volne) / zaDen));
}

/**
 * Dochází brzy: při dnešní spotřebě volné kusy nevydrží dodací lhůtu
 * dodavatele + týden rezervy. Bez spotřeby se nic neodhaduje.
 */
export function dochaziBrzy(vydrzi: number | null, dodaciLhutaDni: number | null | undefined): boolean {
  if (vydrzi === null) return false;
  return vydrzi < Math.max(0, dodaciLhutaDni ?? 0) + 7;
}

/** Kolik objednat, aby volné kusy vydržely `naDni` dní (aspoň do minima). */
export function navrhObjednavky(p: { volne: number; minimum: number; naCeste: number; spotrebaZaObdobi: number }, naDni = 30, dni = 90): number {
  const podleSpotreby = Math.ceil((p.spotrebaZaObdobi / dni) * naDni);
  const cil = Math.max(p.minimum, podleSpotreby);
  return Math.max(0, cil - p.volne - p.naCeste);
}

/* ---------------- hledání ---------------- */

/** Malá písmena, bez diakritiky a bez nadbytečných mezer. */
export function proHledani(s: string | null | undefined): string {
  return (s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Kód pro porovnání: bez mezer, pomlček a velikosti písmen. */
export function proKod(s: string | null | undefined): string {
  return (s ?? "").replace(/[\s-]+/g, "").toLowerCase();
}

/**
 * Text, ve kterém se hledá: název, kód, EAN, kód dodavatele, popis
 * a modely zařízení (i se značkou). Počítá se jednou za změnu dat.
 */
export function textProHledani(p: DilProVypocet, modely: (id: string) => string | undefined): string {
  const nazvyModelu = p.modelIds.map(modely).filter(Boolean).join(" ");
  return proHledani([p.name, p.sku, p.barcode, p.supplierSku, p.description, nazvyModelu].filter(Boolean).join(" | "));
}

/**
 * Odpovídá díl dotazu? Každé slovo dotazu musí být někde v textu, pořadí
 * nehraje roli („iphone 13 bat“ najde „Baterie iPhone 13“).
 */
export function odpovidaDotazu(text: string, dotaz: string): boolean {
  const slova = proHledani(dotaz).split(" ").filter(Boolean);
  if (slova.length === 0) return true;
  for (const s of slova) if (!text.includes(s)) return false;
  return true;
}

/**
 * Díl podle přesného kódu – čtečka čárových kódů píše jako klávesnice
 * a končí Enterem. Přednost má EAN, pak náš kód (SKU), pak kód dodavatele.
 */
export function najdiPodleKodu<T extends Pick<DilProVypocet, "barcode" | "sku" | "supplierSku">>(kod: string, dily: Iterable<T>): T | null {
  const q = proKod(kod);
  if (!q) return null;
  let podleSku: T | null = null;
  let podleDodavatele: T | null = null;
  for (const p of dily) {
    if (p.barcode && proKod(p.barcode) === q) return p;
    if (!podleSku && p.sku && proKod(p.sku) === q) podleSku = p;
    if (!podleDodavatele && p.supplierSku && proKod(p.supplierSku) === q) podleDodavatele = p;
  }
  return podleSku ?? podleDodavatele;
}

/** Vypadá text jako čárový kód (EAN-8/12/13/14)? Nabídne se „založit díl s tímto EAN“. */
export function vypadaJakoEan(kod: string): boolean {
  return /^\d{8}$|^\d{12,14}$/.test(kod.replace(/\s+/g, ""));
}

/* ---------------- řazení ---------------- */

export type Razeni = "nazev" | "stav" | "skladem" | "prodej" | "hodnota";

export const POPIS_RAZENI: Record<Razeni, string> = {
  nazev: trText("Název"),
  stav: trText("Co dochází"),
  skladem: trText("Nejvíc kusů"),
  prodej: trText("Prodejní cena"),
  hodnota: trText("Hodnota na skladě"),
};

const porovnaniNazvu = new Intl.Collator("cs", { sensitivity: "base", numeric: true });

export function seradDily<T extends DilProVypocet>(dily: T[], razeni: Razeni, kusy: (p: T) => number = (p) => p.stock): T[] {
  const kopie = [...dily];
  const podleNazvu = (a: T, b: T) => porovnaniNazvu.compare(a.name, b.name);
  switch (razeni) {
    case "stav":
      // Nejdřív vyprodané, pak podle toho, jak daleko jsou od minima.
      return kopie.sort((a, b) => {
        const pa = kusy(a) / Math.max(1, minimalniZasoba(a));
        const pb = kusy(b) / Math.max(1, minimalniZasoba(b));
        return pa - pb || podleNazvu(a, b);
      });
    case "skladem":
      return kopie.sort((a, b) => kusy(b) - kusy(a) || podleNazvu(a, b));
    case "prodej":
      return kopie.sort((a, b) => b.price - a.price || podleNazvu(a, b));
    case "hodnota":
      return kopie.sort((a, b) => kusy(b) * (b.purchasePrice ?? b.price) - kusy(a) * (a.purchasePrice ?? a.price) || podleNazvu(a, b));
    default:
      return kopie.sort(podleNazvu);
  }
}

/* ---------------- export ---------------- */

function bunka(v: string | number | null | undefined): string {
  return bunkaCsv(v === null || v === undefined ? "" : String(v));
}

/**
 * CSV pro Excel (středník, BOM, čísla s desetinnou čárkou). Sloupec za
 * každý sklad, aby šel export použít i jako podklad k inventuře.
 */
export function skladCsv(
  dily: readonly DilProVypocet[],
  sklady: readonly { id: string; name: string }[],
  pomocne: {
    kategorie: (id: string | undefined) => string;
    modely: (ids: string[]) => string;
    dodavatel: (id: string | null | undefined) => string;
    rezervovano: (id: string) => number;
  },
): string {
  const cislo = (n: number | null | undefined) => (n === null || n === undefined || !Number.isFinite(n) ? "" : String(n).replace(".", ","));
  const hlavicka = [
    tr("Název"), tr("Kód"), "EAN", tr("Kategorie", {}, "jedna"), tr("Modely"), tr("Skladem celkem"),
    ...sklady.map((s) => tr("Sklad: {sklad}", { sklad: s.name })),
    tr("Rezervováno"), tr("Minimum"), tr("Nákupní cena"), tr("Prodejní cena"), tr("Marže %"), tr("Dodavatel"), tr("Kód u dodavatele"),
  ];
  const radky = dily.map((p) => {
    const m = marze(p);
    return [
      p.name, p.sku ?? "", p.barcode ?? "", pomocne.kategorie(p.categoryId), pomocne.modely(p.modelIds), cislo(p.stock),
      ...sklady.map((s) => cislo(p.stockByWarehouse[s.id] ?? 0)),
      cislo(pomocne.rezervovano(p.id)), cislo(minimalniZasoba(p)), cislo(p.purchasePrice ?? null), cislo(p.price),
      m?.procent == null ? "" : cislo(m.procent), pomocne.dodavatel(p.supplierId), p.supplierSku ?? "",
    ];
  });
  return "﻿" + [hlavicka, ...radky].map((r) => r.map(bunka).join(";")).join("\r\n") + "\r\n";
}

/* bez-prekladu-od: klíčová slova souboru; anglická se převedou na česká */
const KLICE_IMPORTU: Record<string, string> = { PRODUCT: "PRODUKT", PRICE: "CENA", STOCK: "SKLAD", DESCRIPTION: "POPIS", MODELS: "MODELY" };
/* bez-prekladu-do */
/** Řádek importu dílů z TXT s českým klíčovým slovem, ať je soubor česky, nebo anglicky. */
export function radekImportu(radek: string): string {
  return radek.replace(/^([A-Z]+):/, (cele, k: string) => (KLICE_IMPORTU[k] ? `${KLICE_IMPORTU[k]}:` : cele));
}
