import { describe, it, expect } from "vitest";
import { dokladyReklamaceProStav, zapamatujZarukuServisu, zarucniDobaProTisk, zarucniDobaZNastaveni } from "./documentHelpers";

// Délka záruky je jediný údaj na záručním listu, který si zákazník odnese
// jako slib servisu. Bere se z nastavení dokumentů servisu, ne ze zakázky.
describe("záruční doba z nastavení dokumentů", () => {
  const nastaveni = (warrantyCertificate: Record<string, unknown>) => ({ warrantyCertificate });

  it("měsíce se berou tak, jak je servis nastavil", () => {
    expect(zarucniDobaZNastaveni(nastaveni({ warrantyUnifiedDuration: 24, warrantyUnifiedUnit: "months" }))).toEqual({ months: 24 });
  });

  it("bez jednotky se počítá s měsíci", () => {
    expect(zarucniDobaZNastaveni(nastaveni({ warrantyUnifiedDuration: 6 }))).toEqual({ months: 6 });
  });

  it("roky se převedou na měsíce", () => {
    expect(zarucniDobaZNastaveni(nastaveni({ warrantyUnifiedDuration: 2, warrantyUnifiedUnit: "years" }))).toEqual({ months: 24 });
  });

  it("dny zůstanou dny – přepočet na měsíce by na papíře lhal", () => {
    expect(zarucniDobaZNastaveni(nastaveni({ warrantyUnifiedDuration: 45, warrantyUnifiedUnit: "days" }))).toEqual({ days: 45 });
  });

  it("nenastavená, nulová ani nesmyslná délka nic neslibuje", () => {
    expect(zarucniDobaZNastaveni(null)).toBeUndefined();
    expect(zarucniDobaZNastaveni({})).toBeUndefined();
    expect(zarucniDobaZNastaveni(nastaveni({}))).toBeUndefined();
    expect(zarucniDobaZNastaveni(nastaveni({ warrantyUnifiedDuration: 0 }))).toBeUndefined();
    expect(zarucniDobaZNastaveni(nastaveni({ warrantyUnifiedDuration: -3 }))).toBeUndefined();
    expect(zarucniDobaZNastaveni(nastaveni({ warrantyUnifiedDuration: "dvanáct" }))).toBeUndefined();
  });

  it("vlastní text záruky žádnou délku neurčuje", () => {
    expect(zarucniDobaZNastaveni(nastaveni({ warrantyType: "custom", warrantyCustomText: "Záruka dle dohody.", warrantyUnifiedDuration: 12 }))).toBeUndefined();
  });

  it("záruka po položkách ze starého editoru společnou délku nemá", () => {
    expect(zarucniDobaZNastaveni(nastaveni({ warrantyType: "separate", warrantyUnifiedDuration: 2 }))).toBeUndefined();
  });

  it("zapamatovaná záruka patří jen svému servisu", () => {
    zapamatujZarukuServisu("servis-A", nastaveni({ warrantyUnifiedDuration: 12 }));
    expect(zarucniDobaProTisk("servis-A")).toEqual({ months: 12 });
    // Po přepnutí servisu se nesmí vytisknout záruka toho předchozího.
    expect(zarucniDobaProTisk("servis-B")).toBeUndefined();
    zapamatujZarukuServisu("servis-B", nastaveni({ warrantyUnifiedDuration: 3 }));
    expect(zarucniDobaProTisk("servis-B")).toEqual({ months: 3 });
    expect(zarucniDobaProTisk(null)).toBeUndefined();
  });
});

// Nastavení → JobiDocs a automatický tisk nabízí u reklamace „Tisknout při
// přepnutí do stavu“. Obě volby šly nastavit, ale nic je nečetlo.
describe("automatický tisk reklamace při změně stavu", () => {
  it("vybere doklad podle nastaveného stavu", () => {
    const autoPrint = { prijetiReklamaceOnStatusKey: "prijato", vydaniReklamaceOnStatusKey: "vydano" };
    expect(dokladyReklamaceProStav(autoPrint, "prijato")).toEqual(["prijemka_reklamace"]);
    expect(dokladyReklamaceProStav(autoPrint, "vydano")).toEqual(["vydejka_reklamace"]);
    expect(dokladyReklamaceProStav(autoPrint, "v_oprave")).toEqual([]);
  });

  it("stejný stav pro oba doklady vytiskne oba, příjemku první", () => {
    expect(dokladyReklamaceProStav({ prijetiReklamaceOnStatusKey: "x", vydaniReklamaceOnStatusKey: "x" }, "x")).toEqual(["prijemka_reklamace", "vydejka_reklamace"]);
  });

  it("bez nastavení a s volbou „žádný“ netiskne nic", () => {
    expect(dokladyReklamaceProStav(undefined, "prijato")).toEqual([]);
    expect(dokladyReklamaceProStav({ prijetiReklamaceOnStatusKey: null, vydaniReklamaceOnStatusKey: "" }, "prijato")).toEqual([]);
    expect(dokladyReklamaceProStav({ prijetiReklamaceOnStatusKey: "", vydaniReklamaceOnStatusKey: "" }, "")).toEqual([]);
  });
});
