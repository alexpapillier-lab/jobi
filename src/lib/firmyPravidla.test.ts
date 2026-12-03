import { describe, expect, it } from "vitest";
import { firmaProZarizeni, normalizujPravidla, zarazZarizeni, type ModelKatalogu, type PravidloFirmy } from "./firmyPravidla";

const m = (id: string, name: string, categoryId: string, brandId: string, brandName: string): ModelKatalogu => ({ id, name, categoryId, brandId, brandName, fullName: name.startsWith(brandName) ? name : `${brandName} ${name}` });
const modely = [
  m("v15", "Dyson V15", "vysavace", "dyson", "Dyson"),
  m("v12", "Dyson V12", "vysavace", "dyson", "Dyson"),
  m("airwrap", "Dyson Airwrap", "feny", "dyson", "Dyson"),
  m("ip13", "iPhone 13", "iphone", "apple", "Apple"),
];
const p = (id: string, typ: PravidloFirmy["typ"], cilId: string | null, firmaId: string | null, pobockaId: string | null = null): PravidloFirmy => ({ id, typ, cilId, firmaId, pobockaId });

describe("pravidla firem", () => {
  it("zařadí zařízení z příjmu do katalogu", () => {
    expect(zarazZarizeni("Dyson V15", modely)).toEqual({ modelId: "v15", kategorieId: "vysavace", znackaId: "dyson" });
    expect(zarazZarizeni("Apple iPhone 13", modely).modelId).toBe("ip13");
    // Mimo katalog aspoň značka.
    expect(zarazZarizeni("Dyson V6 Absolute", modely)).toEqual({ modelId: null, kategorieId: null, znackaId: "dyson" });
    expect(zarazZarizeni("Sluchátka", modely).znackaId).toBeNull();
    // Starší zdvojená značka a dovětek za názvem modelu.
    expect(zarazZarizeni("Dyson Dyson V12", modely).modelId).toBe("v12");
    expect(zarazZarizeni("Dyson V15 + kartáč", modely).modelId).toBe("v15");
    expect(zarazZarizeni("Dyson V12 - kartáč", modely).modelId).toBe("v12");
    // Bez hranice slova to model není („Dyson V150“ ≠ V15).
    expect(zarazZarizeni("Dyson V150", modely)).toMatchObject({ modelId: null, znackaId: "dyson" });
  });

  it("nejpřesnější pravidlo vyhrává", () => {
    const pravidla = [p("1", "vse", null, "A"), p("2", "znacka", "dyson", "B"), p("3", "kategorie", "vysavace", "C"), p("4", "model", "v15", "D")];
    expect(firmaProZarizeni("Dyson V15", "praha", pravidla, modely)).toBe("D");
    expect(firmaProZarizeni("Dyson V12", "praha", pravidla, modely)).toBe("C");
    expect(firmaProZarizeni("Dyson Airwrap", "praha", pravidla, modely)).toBe("B");
    expect(firmaProZarizeni("iPhone 13", "praha", pravidla, modely)).toBe("A");
  });

  it("pravidlo pobočky má přednost a jinou pobočku nechá být", () => {
    const pravidla = [p("1", "znacka", "dyson", "B"), p("2", "znacka", "dyson", "P", "praha")];
    expect(firmaProZarizeni("Dyson V15", "praha", pravidla, modely)).toBe("P");
    expect(firmaProZarizeni("Dyson V15", "brno", pravidla, modely)).toBe("B");
    expect(firmaProZarizeni("Dyson V15", "brno", [p("2", "znacka", "dyson", "P", "praha")], modely)).toBeNull();
  });

  it("bez pravidel hlavní firma", () => {
    expect(firmaProZarizeni("Dyson V15", "praha", [], modely)).toBeNull();
  });

  it("vadná pravidla z configu se zahodí", () => {
    expect(normalizujPravidla([{ id: "x", typ: "model" }, { id: "y", typ: "vse", cilId: "z", firmaId: "" }, null, { typ: "vse" }])).toEqual([
      { id: "y", typ: "vse", cilId: null, firmaId: null, pobockaId: null },
    ]);
  });
});
