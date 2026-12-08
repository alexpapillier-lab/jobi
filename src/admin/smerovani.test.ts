import { describe, expect, it } from "vitest";
import { CASTI, MOBIL_DALSI, MOBIL_LISTA, SEKCE, ZALOZKY_SERVISU, parseCestu, sestavHash } from "./smerovani";

const ID = "3f2b1c4d-0a1b-4c2d-8e3f-123456789abc";

describe("adresy Owneru", () => {
  it("prázdná, neznámá i poškozená adresa nespadne a vede na Přehled", () => {
    for (const h of ["", "#", "#/", "#/nesmysl", "#/%E0%A4%A", "#/nesmysl/x/y?a=1"]) expect(parseCestu(h).sekce).toBe("prehled");
  });

  it("sekce s podstránkami mají vždy platnou podstránku", () => {
    expect(parseCestu("#/penize")).toEqual({ sekce: "penize", cast: "platby" });
    expect(parseCestu("#/penize/ekonomika")).toEqual({ sekce: "penize", cast: "ekonomika" });
    expect(parseCestu("#/provoz/neexistuje")).toEqual({ sekce: "provoz", cast: "stav" });
  });

  it("detail servisu bere jen UUID nebo „novy“", () => {
    expect(parseCestu(`#/servisy/${ID.toUpperCase()}/moduly`)).toEqual({ sekce: "servisy", servis: ID, zalozka: "moduly" });
    expect(parseCestu(`#/servisy/${ID}/cokoli`)).toEqual({ sekce: "servisy", servis: ID, zalozka: "souhrn" });
    // Starší adresy záložek detailu (Integrace, Tým a správa) vedou na nové místo.
    expect(parseCestu(`#/servisy/${ID}/integrace`)).toEqual({ sekce: "servisy", servis: ID, zalozka: "tym" });
    expect(parseCestu(`#/servisy/${ID}/sprava`)).toEqual({ sekce: "servisy", servis: ID, zalozka: "souhrn" });
    expect(parseCestu("#/servisy/novy")).toEqual({ sekce: "servisy", servis: "novy" });
    expect(parseCestu("#/servisy/<script>")).toEqual({ sekce: "servisy" });
  });

  it("stav obrazovky je v adrese", () => {
    const c = parseCestu(`#/servisy?pohled=dluzici&q=alfa%20servis&nahled=${ID}`);
    expect(c).toEqual({ sekce: "servisy", parametry: { pohled: "dluzici", q: "alfa servis", nahled: ID } });
    expect(parseCestu(sestavHash(c))).toEqual(c);
    expect(sestavHash({ sekce: "servisy", parametry: { q: "" } })).toBe("#/servisy");
  });

  it("sestavená adresa se přečte zpět stejně", () => {
    for (const sekce of SEKCE) {
      if (sekce === "servisy") continue;
      const casti = CASTI[sekce].length ? CASTI[sekce].map((c) => c.id) : [undefined];
      for (const cast of casti) expect(parseCestu(sestavHash({ sekce, cast }))).toEqual(cast ? { sekce, cast } : { sekce });
    }
    for (const z of ZALOZKY_SERVISU) expect(parseCestu(sestavHash({ sekce: "servisy", servis: ID, zalozka: z.id }))).toEqual({ sekce: "servisy", servis: ID, zalozka: z.id });
    expect(sestavHash({ sekce: "servisy", servis: ID, zalozka: "souhrn" })).toBe(`#/servisy/${ID}`);
  });
});

describe("navigace na telefonu", () => {
  it("každá sekce je ve spodní liště, nebo v listu „Další“", () => {
    for (const s of SEKCE) expect(MOBIL_LISTA.includes(s) || MOBIL_DALSI.includes(s), s).toBe(true);
  });
  it("spodní lišta má nejvýš 4 sekce (pátá položka je „Další“)", () => {
    expect(MOBIL_LISTA.length).toBeLessThanOrEqual(4);
  });
  it("list „Další“ ukazuje podstránky všech sekcí, které je mají – Provize jsou dosažitelné bez hledání", () => {
    for (const s of SEKCE) if (CASTI[s].length > 0) expect(MOBIL_DALSI, s).toContain(s);
    expect(MOBIL_DALSI).toContain("penize");
    expect(CASTI.penize.map((c) => c.id)).toContain("provize");
  });
});
