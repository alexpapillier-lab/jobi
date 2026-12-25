import { describe, it, expect } from "vitest";
import { dokladyReklamaceProStav } from "./documentHelpers";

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
