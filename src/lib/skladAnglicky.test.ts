import { afterEach, describe, expect, it } from "vitest";
import { nastavSlovnikProTest } from "../i18n/preklad";
import en from "../i18n/en.json";
import { ksText } from "../i18n/format";
import { protokolCsv, type Inventura } from "./inventura";
import { radekImportu } from "./skladDily";
import { DUVODY_VYDEJE, poznamkaPohybu } from "./skladPohyby";

afterEach(() => nastavSlovnikProTest(null));

describe("sklad v angličtině", () => {
  it("import dílů bere česká i anglická klíčová slova", () => {
    expect(["PRODUCT: A", "PRICE: 5", "STOCK: 2", "DESCRIPTION: x", "MODELS: B"].map(radekImportu)).toEqual(["PRODUKT: A", "CENA: 5", "SKLAD: 2", "POPIS: x", "MODELY: B"]);
    expect(["PRODUKT: PRICE: 1", "SKU: STOCK", "---", "# PRODUCT: x"].map(radekImportu)).toEqual(["PRODUKT: PRICE: 1", "SKU: STOCK", "---", "# PRODUCT: x"]);
  });

  it("důvod výdeje se ukládá česky a přeloží se až při zobrazení", () => {
    expect(poznamkaPohybu(`${DUVODY_VYDEJE[0]} – pan Novák`)).toBe("Prodej přes pult – pan Novák");
    nastavSlovnikProTest(en);
    expect(DUVODY_VYDEJE[0]).toBe("Prodej přes pult");
    expect(poznamkaPohybu(`${DUVODY_VYDEJE[0]} – pan Novák`)).toBe("Counter sale – pan Novák");
    expect(poznamkaPohybu("Prodej přes pultík")).toBe("Prodej přes pultík");
    expect(poznamkaPohybu(null)).toBe("");
  });

  it("protokol inventury zůstává česky", () => {
    nastavSlovnikProTest(en);
    const i = { cislo: "INV-1", skladNazev: "Prodejna", status: "closed", zahajil: null, uzavrel: null, nespocitaneBezeZmeny: false } as unknown as Inventura;
    expect(protokolCsv(i, [])).toContain("Stav;Uzavřená");
  });

  it("počet kusů", () => {
    expect([1, 3, 8, "+2"].map((n) => ksText(n))).toEqual(["1 ks", "3 ks", "8 ks", "+2 ks"]);
  });
});
