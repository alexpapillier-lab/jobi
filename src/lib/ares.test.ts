import { describe, expect, it } from "vitest";
import { normalizujIco, prevedAres } from "../../supabase/functions/_shared/ares";

describe("ARES", () => {
  it("ověří IČO kontrolní číslicí", () => {
    expect(normalizujIco("08902844")).toBe("08902844");
    expect(normalizujIco("8902844")).toBe("08902844");
    expect(normalizujIco("27074358")).toBe("27074358");
    expect(normalizujIco("27074359")).toBeNull();
    expect(normalizujIco("abc")).toBeNull();
    expect(normalizujIco("123456789")).toBeNull();
  });
  it("převede odpověď na údaje firmy", () => {
    expect(prevedAres({
      ico: "27074358", obchodniJmeno: "Ukázková s.r.o.", dic: "CZ27074358",
      sidlo: { nazevObce: "Praha", nazevUlice: "Dlouhá", cisloDomovni: 12, cisloOrientacni: 3, cisloOrientacniPismeno: "a", psc: 11000 },
    })).toEqual({ ico: "27074358", nazev: "Ukázková s.r.o.", dic: "CZ27074358", addressStreet: "Dlouhá 12/3a", addressCity: "Praha", addressZip: "110 00" });
  });
  it("obec bez ulic a neznámý tvar", () => {
    expect(prevedAres({ ico: "27074358", obchodniJmeno: "Jan Novák", sidlo: { nazevObce: "Lhota", cisloDomovni: 5, psc: 53901 } })?.addressStreet).toBe("Lhota 5");
    expect(prevedAres({ kod: "NENALEZENO" })).toBeNull();
    expect(prevedAres(null)).toBeNull();
  });
});
