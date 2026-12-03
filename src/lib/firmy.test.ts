import { describe, expect, it } from "vitest";
import { chybyFirmy, companyDataForFirma, mapFirma, normalizujKodFirmy, prefixFaktury } from "./firmy";
import { defaultCompanyData } from "./companyData";

const firma = mapFirma({
  id: "f1", service_id: "s1", nazev: "Opravy B s.r.o.", kod: "B", ico: "12345678", dic: "",
  adresa_ulice: "Dlouhá 1", adresa_mesto: "Praha", adresa_psc: "11000", bank_account: "123/0100", iban: "CZ65", poradi: 0,
});

describe("firmy", () => {
  it("firma přepíše subjekt na dokladu, telefon provozovny zůstane", () => {
    const cd = { ...defaultCompanyData(), name: "iSwap", ico: "87654321", dic: "CZ87654321", phone: "+420 777", addressStreet: "Pobočka 5" };
    const out = companyDataForFirma(cd, firma);
    expect(out).toMatchObject({ name: "Opravy B s.r.o.", ico: "12345678", dic: "", bankAccount: "123/0100", iban: "CZ65", addressStreet: "Dlouhá 1", phone: "+420 777" });
  });

  it("bez sídla firmy zůstane adresa pobočky", () => {
    const bezSidla = { ...firma, adresaUlice: "", adresaMesto: "", adresaPsc: "" };
    expect(companyDataForFirma({ ...defaultCompanyData(), addressStreet: "Pobočka 5" }, bezSidla).addressStreet).toBe("Pobočka 5");
  });

  it("hlavní firma (bez firmy) nic nemění", () => {
    const cd = { ...defaultCompanyData(), name: "iSwap" };
    expect(companyDataForFirma(cd, null)).toBe(cd);
  });

  it("každá firma má vlastní řadu faktur", () => {
    expect(prefixFaktury("FV", firma)).toBe("FVB");
    expect(prefixFaktury("FV", null)).toBe("FV");
  });

  it("zkratka jen velká písmena a kontrola formuláře", () => {
    expect(normalizujKodFirmy("ž-b1c d")).toBe("ZBC");
    expect(chybyFirmy({ nazev: "", kod: "", ico: "123" }, [])).toEqual({ nazev: expect.any(String), kod: expect.any(String), ico: expect.any(String) });
    expect(chybyFirmy({ nazev: "A", kod: "b", ico: "" }, ["B"]).kod).toMatch(/jiná firma/);
    expect(chybyFirmy({ nazev: "A", kod: "C", ico: "1234 5678" }, ["B"])).toEqual({});
  });
});
