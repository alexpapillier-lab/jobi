import { describe, it, expect } from "vitest";
import { filtrujPrikazy, KLIC_HLEDANI, pozadejHledaniVZakazkach, prikazyZeZaznamu, vyzvedniHledaniVZakazkach, type Prikaz } from "./paletaPrikazu";

const P: Prikaz[] = [
  { klic: "orders", nazev: "Zakázky", druh: "Stránka" },
  { klic: "zasilky", nazev: "Zásilky", druh: "Stránka" },
  { klic: "inventory", nazev: "Sklad", druh: "Stránka" },
  { klic: "customers", nazev: "Zákazníci", druh: "Stránka" },
  { klic: "nova", nazev: "Nová zakázka", druh: "Akce" },
];
const klice = (dotaz: string) => filtrujPrikazy(P, dotaz).map((p) => p.klic);

describe("paleta příkazů", () => {
  it("prázdný dotaz ukáže všechno a žádné hledání", () => {
    expect(klice("  ")).toEqual(["orders", "zasilky", "inventory", "customers", "nova"]);
  });

  it("hledá bez diakritiky a bez ohledu na velikost písmen", () => {
    expect(klice("ZAKAZ")).toEqual(["orders", "customers", "nova", KLIC_HLEDANI]);
    expect(klice("zás")).toEqual(["zasilky", KLIC_HLEDANI]);
  });

  it("shoda na začátku názvu jde před shodu uprostřed", () => {
    expect(klice("zak")[0]).toBe("orders");
    expect(klice("zak").indexOf("nova")).toBeGreaterThan(klice("zak").indexOf("customers"));
  });

  it("neznámý text nabídne jen hledání v zakázkách, s původním zněním", () => {
    const v = filtrujPrikazy(P, " iPhone 13 ");
    expect(v).toHaveLength(1);
    expect(v[0]).toMatchObject({ klic: KLIC_HLEDANI, nazev: "Hledat „iPhone 13“ v zakázkách" });
  });

  it("nalezené záznamy nesou typ v klíči; člen týmu mezi ně nepatří", () => {
    expect(prikazyZeZaznamu([
      { typ: "zakazka", id: "1", popis: "ZK1", detail: "Novák · iPhone" },
      { typ: "zakaznik", id: "2", popis: "Novák", detail: "" },
      { typ: "reklamace", id: "4", popis: "R26000004", detail: "" },
      { typ: "clen", id: "3", popis: "Technik", detail: "" },
    ]).map((p) => p.klic)).toEqual(["zakazka:1", "zakaznik:2", "reklamace:4"]);
  });

  it("hledaný text se seznamu zakázek vydá právě jednou", () => {
    expect(vyzvedniHledaniVZakazkach()).toBeNull();
    pozadejHledaniVZakazkach("Novák");
    expect(vyzvedniHledaniVZakazkach()).toBe("Novák");
    expect(vyzvedniHledaniVZakazkach()).toBeNull();
  });
});
