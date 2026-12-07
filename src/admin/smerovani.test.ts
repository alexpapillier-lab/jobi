import { describe, expect, it } from "vitest";
import { parseCestu, sestavHash, SEKCE, ZALOZKY } from "./smerovani";

const ID = "3f2b1c4d-0a1b-4c2d-8e3f-123456789abc";

describe("adresy adminu", () => {
  it("prázdná, neznámá i poškozená adresa vede na Přehled", () => {
    for (const h of ["", "#", "#/", "#/nesmysl", "#/%E0%A4%A", "#/servisy/../../x"]) {
      expect(parseCestu(h).sekce === "prehled" || parseCestu(h).sekce === "servisy").toBe(true);
    }
    expect(parseCestu("#/nesmysl")).toEqual({ sekce: "prehled", zalozka: undefined });
  });

  it("sekce se záložkami mají vždy platnou záložku", () => {
    expect(parseCestu("#/finance")).toEqual({ sekce: "finance", zalozka: "prehled" });
    expect(parseCestu("#/finance/platby")).toEqual({ sekce: "finance", zalozka: "platby" });
    expect(parseCestu("#/finance/neexistuje")).toEqual({ sekce: "finance", zalozka: "prehled" });
  });

  it("detail servisu bere jen UUID nebo „novy“", () => {
    expect(parseCestu(`#/servisy/${ID.toUpperCase()}/moduly`)).toEqual({ sekce: "servisy", servis: ID, zalozka: "moduly" });
    expect(parseCestu(`#/servisy/${ID}`)).toEqual({ sekce: "servisy", servis: ID, zalozka: "souhrn" });
    expect(parseCestu("#/servisy/novy")).toEqual({ sekce: "servisy", servis: "novy" });
    expect(parseCestu("#/servisy/<script>")).toEqual({ sekce: "servisy" });
  });

  it("sestavená adresa se přečte zpět stejně", () => {
    for (const sekce of SEKCE) {
      if (sekce === "servisy") continue;
      const zalozky = ZALOZKY[sekce].length ? ZALOZKY[sekce].map((z) => z.id) : [undefined];
      for (const zalozka of zalozky) expect(parseCestu(sestavHash({ sekce, zalozka }))).toEqual({ sekce, zalozka });
    }
    for (const z of ZALOZKY.servisy) expect(parseCestu(sestavHash({ sekce: "servisy", servis: ID, zalozka: z.id }))).toEqual({ sekce: "servisy", servis: ID, zalozka: z.id });
    expect(sestavHash({ sekce: "servisy", servis: ID, zalozka: "souhrn" })).toBe(`#/servisy/${ID}`);
    expect(sestavHash({ sekce: "prehled" })).toBe("#/prehled");
  });
});
