/**
 * Výkonové opravy Owneru (bod 34, jobi-interni:docs/OWNER_2_VYKON.md): rychlejší varianty
 * musí dávat přesně stejný výsledek jako původní pomalé.
 */
import { describe, expect, it } from "vitest";
import { seradServisy, SLOUPCE_RAZENI, bezDiakritiky, type SouhrnServisu } from "./prehled";
import { cislo, datum, kc } from "./format";
import { prijmyPodleVyuctovani, souhrnProvizi, stavVyuctovani, type ProvizePrijem, type Vyuctovani, type PolozkaProvize } from "./ekonomika/model";

function nahoda(seed: number) { let x = seed; return () => { x = (x * 1664525 + 1013904223) % 4294967296; return x / 4294967296; }; }

const JMENA = ["Žlutý kůň", "Čistírna", "Alfa", "alfa", "Ábel", "Servis Novák", "servis novák", "Chata", "Ch servis", "Řemeslo", "Zet", "Ťuk", ""];
const OBCHOD = ["platici", "zkusebni", "bez_tarifu", "interni", "testovaci", "vypnuty"] as const;
const PLATBA = ["po_splatnosti", "splatne", "ceka", "zaplaceno", "neaktivni"] as const;

function servisy(n: number): SouhrnServisu[] {
  const r = nahoda(n);
  return Array.from({ length: n }, (_, i) => ({
    id: `id-${i}`,
    nazev: `${JMENA[Math.floor(r() * JMENA.length)]}${r() > 0.5 ? ` ${Math.floor(r() * 20)}` : ""}`,
    obchod: OBCHOD[Math.floor(r() * OBCHOD.length)],
    platba: PLATBA[Math.floor(r() * PLATBA.length)],
    cenaMesicne: r() > 0.3 ? Math.floor(r() * 4) * 500 : null,
    posledniZakazka: r() > 0.3 ? new Date(Date.UTC(2026, 11, 1 + Math.floor(r() * 7))).toISOString() : null,
    zakazky30: r() > 0.2 ? Math.floor(r() * 5) : null,
    clenu: r() > 0.2 ? Math.floor(r() * 4) : null,
    chyb24h: Math.floor(r() * 3),
  }) as unknown as SouhrnServisu);
}

/** Původní implementace řazení (klíč 2× na porovnání, localeCompare s locale). */
function seradPuvodne(seznam: SouhrnServisu[], sloupec: (typeof SLOUPCE_RAZENI)[number], sestupne: boolean): SouhrnServisu[] {
  const PP: Record<string, number> = { po_splatnosti: 0, splatne: 1, ceka: 2, zaplaceno: 3, neaktivni: 4 };
  const PO: Record<string, number> = { platici: 0, zkusebni: 1, bez_tarifu: 2, interni: 3, testovaci: 4, vypnuty: 5 };
  const c = (n: number | null) => (n === null ? -1 : n);
  const klic = (s: SouhrnServisu): number | string => ({
    nazev: () => bezDiakritiky(s.nazev), obchod: () => PO[s.obchod], cena: () => c(s.cenaMesicne), platba: () => PP[s.platba],
    aktivita: () => s.posledniZakazka ?? "", zakazky: () => c(s.zakazky30), clenu: () => c(s.clenu), chyby: () => s.chyb24h,
    vlastnik: () => (s.vlastnikEmail ?? "").toLowerCase(), zalozeno: () => s.zalozeno ?? "",
  })[sloupec]();
  const smer = sestupne ? -1 : 1;
  return [...seznam].sort((a, b) => {
    const ka = klic(a), kb = klic(b);
    const v = typeof ka === "string" ? ka.localeCompare(kb as string, "cs") : ka - (kb as number);
    return v !== 0 ? v * smer : a.nazev.localeCompare(b.nazev, "cs");
  });
}

describe("výkon: řazení seznamu servisů", () => {
  const seznam = servisy(400);
  for (const sloupec of SLOUPCE_RAZENI) {
    for (const sestupne of [false, true]) {
      it(`${sloupec} ${sestupne ? "↓" : "↑"} – stejné pořadí jako původní řazení`, () => {
        expect(seradServisy(seznam, { sloupec, sestupne }).map((s) => s.id)).toEqual(seradPuvodne(seznam, sloupec, sestupne).map((s) => s.id));
      });
    }
  }
  it("nemění vstupní pole", () => {
    const kopie = seznam.map((s) => s.id);
    seradServisy(seznam, { sloupec: "zakazky", sestupne: true });
    expect(seznam.map((s) => s.id)).toEqual(kopie);
  });
});

describe("výkon: sdílené formátovače", () => {
  it("kc, cislo a datum dávají totéž co toLocaleString", () => {
    for (const n of [0, 1, 999, 1000, 12345.678, -4200, 1_234_567]) {
      expect(kc(n)).toBe(`${Math.round(n).toLocaleString("cs-CZ")}\u00a0Kč`);
      expect(cislo(n)).toBe(n.toLocaleString("cs-CZ"));
    }
    for (const iso of ["2026-12-08", "2026-01-31T23:30:00Z", "2025-06-01T00:00:00+02:00"]) {
      const d = new Date(iso.length === 10 ? `${iso}T12:00:00` : iso);
      expect(datum(iso)).toBe(d.toLocaleDateString("cs-CZ", { day: "numeric", month: "numeric", year: "numeric" }));
    }
  });
});

describe("výkon: provize po vyúčtováních", () => {
  const r = nahoda(34);
  const vyuctovani: Vyuctovani[] = Array.from({ length: 600 }, (_, i) => ({ id: i + 1, serviceId: `s${i % 50}`, oznaceni: `${i}`, soucetProvize: 1000 + (i % 7) * 100, createdAt: `2026-${String(1 + (i % 12)).padStart(2, "0")}-15T10:00:00Z`, vyplacenoAt: i % 3 ? null : "2026-12-01T10:00:00Z" }));
  const prijmy: ProvizePrijem[] = Array.from({ length: 900 }, (_, i) => ({ id: `p${i}`, vyuctovaniId: 1 + Math.floor(r() * 650), prijato: `2026-${String(1 + (i % 12)).padStart(2, "0")}-20`, castka: Math.floor(r() * 800), zdroj: (["ucet", "hotove", "faktura"] as const)[i % 3], fakturaId: null, zruseno: i % 11 === 0, poznamka: null }));
  const polozky: PolozkaProvize[] = vyuctovani.map((v) => ({ serviceId: v.serviceId, provize: v.soucetProvize, vyuctovaniId: v.id, vyrazeno: false, zapsanoAt: v.createdAt }));

  it("seskupení zachová všechny příjmy a jejich pořadí", () => {
    const m = prijmyPodleVyuctovani(prijmy);
    expect([...m.values()].reduce((a, x) => a + x.length, 0)).toBe(prijmy.length);
    for (const [id, x] of m) expect(x).toEqual(prijmy.filter((p) => p.vyuctovaniId === id));
  });
  it("stav vyúčtování ze skupiny = stav z celého seznamu", () => {
    const m = prijmyPodleVyuctovani(prijmy);
    for (const v of vyuctovani) expect(stavVyuctovani(v, m.get(v.id) ?? [])).toEqual(stavVyuctovani(v, prijmy));
  });
  it("souhrn provizí: čeká na zaplacení = součet původních stavů", () => {
    const o = { druh: "rok", od: "2026-01", do: "2026-12", nazev: "2026" } as unknown as Parameters<typeof souhrnProvizi>[4];
    const s = souhrnProvizi(vyuctovani, prijmy, polozky, new Set(["s1"]), o);
    const ceka = (int: boolean) => vyuctovani.filter((v) => (v.serviceId === "s1") === int).reduce((a, v) => a + stavVyuctovani(v, prijmy).zbyva, 0);
    expect(s.externi.cekaNaZaplaceni).toBeCloseTo(ceka(false), 6);
    expect(s.interni.cekaNaZaplaceni).toBeCloseTo(ceka(true), 6);
  });
});
