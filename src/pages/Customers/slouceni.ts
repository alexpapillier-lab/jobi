/**
 * Zákazníci – sloučení duplicitních karet, štítky a export CSV bez Reactu
 * (ať jdou otestovat). Sloučení i export dělá server (RPC zakaznik_sloucit,
 * zakaznici_export); tady je jen náhled, volby polí a sestavení souboru.
 */
import type { CustomerRecord } from "./CustomerList";

// ── Štítky ────────────────────────────────────────────────────────────────

/** Barvy štítků – stejné klíče jako check v customer_tags.color. */
export const BARVY_STITKU = [
  { id: "seda", nazev: "Šedá" },
  { id: "cervena", nazev: "Červená" },
  { id: "oranzova", nazev: "Oranžová" },
  { id: "zluta", nazev: "Žlutá" },
  { id: "zelena", nazev: "Zelená" },
  { id: "tyrkysova", nazev: "Tyrkysová" },
  { id: "modra", nazev: "Modrá" },
  { id: "fialova", nazev: "Fialová" },
  { id: "ruzova", nazev: "Růžová" },
] as const;
export type BarvaStitku = (typeof BARVY_STITKU)[number]["id"];

export type Stitek = { id: string; name: string; color: BarvaStitku };

export function jeBarvaStitku(s: unknown): s is BarvaStitku {
  return BARVY_STITKU.some((b) => b.id === s);
}

/** Název štítku k uložení: bez krajních mezer, nejvýš 40 znaků; prázdný = null. */
export function nazevStitku(s: string): string | null {
  const t = s.replace(/\s+/g, " ").trim().slice(0, 40);
  return t || null;
}

/** Existuje už štítek se stejným názvem (bez ohledu na velikost písmen)? Stejně jako unikátní index v databázi. */
export function stitekExistuje(stitky: readonly Stitek[], nazev: string): Stitek | null {
  const k = nazev.trim().toLowerCase();
  return stitky.find((s) => s.name.trim().toLowerCase() === k) ?? null;
}

/** Štítky seřazené podle názvu (česky). */
export function seraditStitky<T extends { name: string }>(stitky: readonly T[]): T[] {
  return [...stitky].sort((a, b) => a.name.localeCompare(b.name, "cs"));
}

// ── Sloučení ──────────────────────────────────────────────────────────────

/** Pole, o kterých se při sloučení rozhoduje (klíče = p_pole v zakaznik_sloucit). */
export type PoleSlouceni = "name" | "phone" | "email" | "company" | "ico" | "dic" | "adresa" | "note";
export type VolbaPole = "cil" | "zdroj" | "oba";

export const NAZVY_POLI_SLOUCENI: Record<PoleSlouceni, string> = {
  name: "Jméno",
  phone: "Telefon",
  email: "E-mail",
  company: "Firma",
  ico: "IČO",
  dic: "DIČ",
  adresa: "Adresa",
  note: "Poznámka",
};

function hodnotaPole(c: CustomerRecord, pole: PoleSlouceni): string {
  switch (pole) {
    case "name": return c.name ?? "";
    case "phone": return c.phone ?? "";
    case "email": return c.email ?? "";
    case "company": return c.company ?? "";
    case "ico": return c.ico ?? "";
    case "dic": return c.dic ?? "";
    case "adresa": return [c.addressStreet, [c.addressZip, c.addressCity].filter(Boolean).join(" ")].filter((x) => x && x.trim()).join(", ");
    case "note": return c.info ?? "";
  }
}

export type RadekSlouceni = {
  pole: PoleSlouceni;
  nazev: string;
  cil: string;
  zdroj: string;
  /** Obě karty mají jinou neprázdnou hodnotu – uživatel vybírá. */
  volba: boolean;
  /** Výchozí volba (u poznámky „oba“ = spojit). */
  vychozi: VolbaPole;
};

/**
 * Porovnání polí dvou karet. Pole prázdné na obou se vynechá; stejné hodnoty
 * nejsou volba; když má hodnotu jen jedna karta, převezme se ta.
 */
export function radkySlouceni(cil: CustomerRecord, zdroj: CustomerRecord): RadekSlouceni[] {
  const vysledek: RadekSlouceni[] = [];
  for (const pole of Object.keys(NAZVY_POLI_SLOUCENI) as PoleSlouceni[]) {
    const a = hodnotaPole(cil, pole).trim();
    const b = hodnotaPole(zdroj, pole).trim();
    if (!a && !b) continue;
    const ruzne = !!a && !!b && a.toLowerCase() !== b.toLowerCase();
    vysledek.push({
      pole,
      nazev: NAZVY_POLI_SLOUCENI[pole],
      cil: a,
      zdroj: b,
      volba: ruzne,
      vychozi: ruzne ? (pole === "note" ? "oba" : "cil") : a ? "cil" : "zdroj",
    });
  }
  return vysledek;
}

/** Výsledná hodnota pole podle volby (pro náhled „takhle bude karta vypadat“). */
export function vyslednaHodnota(r: RadekSlouceni, volba: VolbaPole): string {
  if (volba === "oba") return [r.cil, r.zdroj].filter(Boolean).join("\n\n");
  return volba === "zdroj" ? r.zdroj : r.cil;
}

/** Volby pro server: jen to, o čem se rozhoduje, ostatní doplní server sám (prázdné = ze zdroje). */
export function volbyProServer(radky: readonly RadekSlouceni[], volby: Partial<Record<PoleSlouceni, VolbaPole>>): Record<string, VolbaPole> {
  const out: Record<string, VolbaPole> = {};
  for (const r of radky) {
    const v = volby[r.pole] ?? r.vychozi;
    if (!r.volba) {
      out[r.pole] = r.cil ? "cil" : "zdroj";
      continue;
    }
    out[r.pole] = r.pole === "note" ? v : v === "oba" ? "cil" : v;
  }
  // Poznámka prázdná na obou → nic; jinak server spojí (výchozí „oba“).
  return out;
}

/** Druhé číslo, které na kartě nezůstane (obě karty mají různé telefony). */
export function druhyTelefon(r: readonly RadekSlouceni[], volby: Partial<Record<PoleSlouceni, VolbaPole>>): string | null {
  const t = r.find((x) => x.pole === "phone");
  if (!t || !t.volba) return null;
  return (volby.phone ?? t.vychozi) === "zdroj" ? t.cil : t.zdroj;
}

export type PresunSlouceni = {
  zakazky: number;
  faktury: number;
  reklamace: number;
  zadosti_o_recenzi: number;
  historie: number;
  stitky: number;
};

function sklon(n: number, jedna: string, dva: string, pet: string): string {
  const slovo = n === 1 ? jedna : n >= 2 && n <= 4 ? dva : pet;
  return `${n.toLocaleString("cs-CZ")} ${slovo}`;
}

/** „3 zakázky, 1 faktura a 2 záznamy historie“ – jen nenulové položky. */
export function popisPresunu(p: PresunSlouceni, sFakturami = true): string {
  const casti = [
    p.zakazky ? sklon(p.zakazky, "zakázka", "zakázky", "zakázek") : null,
    sFakturami && p.faktury ? sklon(p.faktury, "faktura", "faktury", "faktur") : null,
    p.reklamace ? sklon(p.reklamace, "reklamace", "reklamace", "reklamací") : null,
    p.zadosti_o_recenzi ? sklon(p.zadosti_o_recenzi, "žádost o recenzi", "žádosti o recenzi", "žádostí o recenzi") : null,
    p.historie ? sklon(p.historie, "záznam historie", "záznamy historie", "záznamů historie") : null,
    p.stitky ? sklon(p.stitky, "štítek", "štítky", "štítků") : null,
  ].filter((x): x is string => !!x);
  if (casti.length === 0) return "Zdrojová karta nemá žádné zakázky ani jiné záznamy.";
  if (casti.length === 1) return casti[0];
  return `${casti.slice(0, -1).join(", ")} a ${casti[casti.length - 1]}`;
}

/** Ze zdrojové karty nepřejde nic (žádné zakázky, faktury, historie…). */
export function nicKPresunu(p: PresunSlouceni, sFakturami = true): boolean {
  return !p.zakazky && !(sFakturami && p.faktury) && !p.reklamace && !p.zadosti_o_recenzi && !p.historie && !p.stitky;
}

export function jePresun(x: unknown): x is PresunSlouceni {
  if (!x || typeof x !== "object") return false;
  const o = x as Record<string, unknown>;
  return ["zakazky", "faktury", "reklamace", "zadosti_o_recenzi", "historie", "stitky"].every((k) => typeof o[k] === "number");
}

// ── Export CSV ────────────────────────────────────────────────────────────

export type RadekExportu = {
  id: string;
  jmeno: string | null;
  telefon: string | null;
  email: string | null;
  firma: string | null;
  ico: string | null;
  dic: string | null;
  ulice: string | null;
  mesto: string | null;
  psc: string | null;
  zeme: string | null;
  poznamka: string | null;
  informace: string | null;
  stitky: string | null;
  pocet_zakazek: number | string | null;
  posledni_zakazka: string | null;
  zalozeno: string | null;
  celkem: number | string | null;
};

const SLOUPCE_CSV: { klic: keyof RadekExportu; nazev: string }[] = [
  { klic: "jmeno", nazev: "Jméno" },
  { klic: "telefon", nazev: "Telefon" },
  { klic: "email", nazev: "E-mail" },
  { klic: "firma", nazev: "Firma" },
  { klic: "ico", nazev: "IČO" },
  { klic: "dic", nazev: "DIČ" },
  { klic: "ulice", nazev: "Ulice" },
  { klic: "mesto", nazev: "Město" },
  { klic: "psc", nazev: "PSČ" },
  { klic: "zeme", nazev: "Země" },
  { klic: "poznamka", nazev: "Poznámka" },
  { klic: "stitky", nazev: "Štítky" },
  { klic: "pocet_zakazek", nazev: "Počet zakázek" },
  { klic: "posledni_zakazka", nazev: "Poslední zakázka" },
  { klic: "zalozeno", nazev: "Založeno" },
];

/**
 * Buňka CSV: středník jako oddělovač (české Excel), uvozovky podle potřeby.
 * Text začínající =, +, -, @ dostane apostrof, ať ho tabulka nespustí jako
 * vzorec (telefon „+420…“ je výjimka – je to číslo, ne vzorec).
 */
export function bunkaCsv(hodnota: string): string {
  let v = hodnota;
  if (/^[=@\t\r]/.test(v) || (/^[+-]/.test(v) && !/^\+?[\d\s()/-]+$/.test(v))) v = `'${v}`;
  return /[";\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

const datumCsv = (iso: string | null) => (iso ? iso.slice(0, 10) : "");

/** Celý soubor (s BOM, ať Excel pozná UTF-8). */
export function sestavCsv(radky: readonly RadekExportu[]): string {
  const hlava = SLOUPCE_CSV.map((s) => bunkaCsv(s.nazev)).join(";");
  const telo = radky.map((r) =>
    SLOUPCE_CSV.map(({ klic }) => {
      const v = r[klic];
      if (klic === "posledni_zakazka" || klic === "zalozeno") return datumCsv(v as string | null);
      return bunkaCsv(v == null ? "" : String(v));
    }).join(";"),
  );
  return "﻿" + [hlava, ...telo].join("\r\n");
}

/**
 * Export je úplný, jen když přišlo přesně tolik řádků, kolik server napočítal
 * (sloupec celkem). Jinak se soubor nestáhne – žádné tiché useknutí.
 */
export function exportUplny(radky: readonly RadekExportu[]): boolean {
  if (radky.length === 0) return true;
  const celkem = Number(radky[0].celkem);
  return Number.isFinite(celkem) && celkem === radky.length && new Set(radky.map((r) => r.id)).size === radky.length;
}
