import { describe, expect, it } from "vitest";
import { prijemceZakazky, textPrijemce } from "../../supabase/functions/_shared/prijemceZakazky";

/**
 * Kdo zakázku přijímá – náhled ve webovém formuláři objednávky a odpověď
 * po odeslání (víc firem v servisu). Musí sedět se zakázkovým listem:
 * firma bez vlastní adresy má sídlo provozovny, hlavní firma = Údaje firmy.
 */
const cd = { name: "Servis Praha", ico: "12345678", addressStreet: "Ulice 1", addressCity: "Praha", addressZip: "11000" };

describe("příjemce zakázky", () => {
  it("firma z pravidel: její název, IČO a adresa", () => {
    const p = prijemceZakazky({ nazev: "Firma A", ico: "87654321", adresa_ulice: "Jiná 2", adresa_mesto: "Brno", adresa_psc: "60200" }, cd);
    expect(p).toEqual({ nazev: "Firma A", ico: "87654321", sidlo: "Jiná 2, 60200 Brno" });
    expect(textPrijemce(p)).toBe("Zakázku přijímá: Firma A, IČO 87654321, sídlo Jiná 2, 60200 Brno.");
  });

  it("firma bez adresy a IČO: sídlo provozovny, IČO se nevypisuje", () => {
    const p = prijemceZakazky({ nazev: "Nová s.r.o.", ico: null }, cd);
    expect(p).toEqual({ nazev: "Nová s.r.o.", ico: null, sidlo: "Ulice 1, 11000 Praha" });
    expect(textPrijemce(p)).toBe("Zakázku přijímá: Nová s.r.o., sídlo Ulice 1, 11000 Praha.");
  });

  it("hlavní firma: Údaje firmy, bez názvu název servisu", () => {
    expect(prijemceZakazky(null, cd)).toEqual({ nazev: "Servis Praha", ico: "12345678", sidlo: "Ulice 1, 11000 Praha" });
    expect(prijemceZakazky(null, {}, "Jobi servis")).toEqual({ nazev: "Jobi servis", ico: null, sidlo: null });
  });
});
