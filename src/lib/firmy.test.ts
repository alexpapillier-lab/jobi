import { describe, expect, it } from "vitest";
import { chybyFirmy, companyDataForFirma, mapFirma, normalizujKodFirmy, prefixFaktury } from "./firmy";
import { defaultCompanyData } from "./companyData";

const firma = mapFirma({
  id: "f1", service_id: "s1", nazev: "Opravy B s.r.o.", kod: "B", ico: "12345678", dic: "",
  adresa_ulice: "Dlouhá 1", adresa_mesto: "Praha", adresa_psc: "11000", bank_account: "123/0100", iban: "CZ65", poradi: 0,
});

describe("firmy", () => {
  it("firma přepíše subjekt na dokladu, telefon provozovny zůstane", () => {
    const cd = { ...defaultCompanyData(), name: "Ukázkový servis", ico: "87654321", dic: "CZ87654321", phone: "+420 777", addressStreet: "Pobočka 5" };
    const out = companyDataForFirma(cd, firma);
    expect(out).toMatchObject({ name: "Opravy B s.r.o.", ico: "12345678", dic: "", bankAccount: "123/0100", iban: "CZ65", addressStreet: "Dlouhá 1", phone: "+420 777" });
  });

  it("neplátce DPH: bez DIČ, vatPayer false, zápis v rejstříku firmy", () => {
    const neplatce = mapFirma({ ...{ id: "f2", service_id: "s1", nazev: "C s.r.o.", kod: "C", ico: "11111111", dic: "CZ11111111" }, zapis_rejstrik: "zapsaná v OR, oddíl C, vložka 1", platce_dph: false });
    const cd = { ...defaultCompanyData(), dic: "CZ87654321", registration: "zápis hlavní firmy" };
    expect(companyDataForFirma(cd, neplatce)).toMatchObject({ dic: "", vatPayer: false, registration: "zapsaná v OR, oddíl C, vložka 1" });
  });

  it("plátce DPH: DIČ zůstane; prázdný zápis přepíše zápis hlavní firmy", () => {
    const platce = mapFirma({ id: "f3", service_id: "s1", nazev: "D s.r.o.", kod: "D", ico: "22222222", dic: "CZ22222222", platce_dph: true });
    expect(platce).toMatchObject({ platceDph: true, zapisRejstrik: "" });
    expect(companyDataForFirma({ ...defaultCompanyData(), registration: "zápis hlavní firmy" }, platce)).toMatchObject({ dic: "CZ22222222", vatPayer: true, registration: "" });
  });

  it("bez sídla firmy zůstane adresa pobočky", () => {
    const bezSidla = { ...firma, adresaUlice: "", adresaMesto: "", adresaPsc: "" };
    expect(companyDataForFirma({ ...defaultCompanyData(), addressStreet: "Pobočka 5" }, bezSidla).addressStreet).toBe("Pobočka 5");
  });

  it("hlavní firma (bez firmy) nic nemění", () => {
    const cd = { ...defaultCompanyData(), name: "Ukázkový servis" };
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

describe("limit plátce DPH", () => {
  it("prahy 70 / 85 / 95 % a přes limit", async () => {
    const { stavLimitu } = await import("./firmy");
    expect(stavLimitu(1_000_000)).toMatchObject({ uroven: 0, zbyva: 1_000_000 });
    expect(stavLimitu(1_400_000).uroven).toBe(1);
    expect(stavLimitu(1_700_000).uroven).toBe(2);
    expect(stavLimitu(1_900_000).uroven).toBe(3);
    expect(stavLimitu(2_100_000)).toMatchObject({ uroven: 4, zbyva: 0 });
  });

  it("obrat mimo Jobi z configu bez nesmyslů", async () => {
    const { normalizujObratMimo } = await import("./firmy");
    expect(normalizujObratMimo({ hlavni: { "2027": 1000, x: 5, "2026": -1 }, f1: { "2027": "250" }, spatne: 3 })).toEqual({ hlavni: { "2027": 1000 }, f1: { "2027": 250 } });
  });
});

describe("plátcovství dokladu podle firmy", () => {
  it("plátce je jen servis plátce s firmou, která není neplátce", async () => {
    const { platceDokladu } = await import("./firmy");
    expect(platceDokladu(true, null)).toBe(true);
    expect(platceDokladu(true, { platceDph: true })).toBe(true);
    expect(platceDokladu(true, { platceDph: false })).toBe(false);
    expect(platceDokladu(false, { platceDph: true })).toBe(false);
    expect(platceDokladu(false, null)).toBe(false);
  });

  it("firma neplátce: sazba 0 a cena s DPH zůstane cenou pro zákazníka", async () => {
    const { polozkyPodlePlatcovstvi } = await import("./firmy");
    const polozky = [{ name: "Oprava", unit_price: 825.62, vat_rate: 21 }, { name: "Bez daně", unit_price: 50, vat_rate: 0 }];
    expect(polozkyPodlePlatcovstvi(polozky, false, { defaultVatRate: 21, pricesIncludeVat: true })).toEqual([
      { name: "Oprava", unit_price: 999, vat_rate: 0 },
      { name: "Bez daně", unit_price: 50, vat_rate: 0 },
    ]);
    // Ceny bez DPH: neplátce účtuje základ.
    expect(polozkyPodlePlatcovstvi(polozky, false, { defaultVatRate: 21, pricesIncludeVat: false })[0]).toMatchObject({ unit_price: 825.62, vat_rate: 0 });
  });

  it("zpět na plátce: řádky se sazbou 0 dostanou výchozí sazbu", async () => {
    const { polozkyPodlePlatcovstvi } = await import("./firmy");
    expect(polozkyPodlePlatcovstvi([{ unit_price: 999, vat_rate: 0 }, { unit_price: 100, vat_rate: 12 }], true, { defaultVatRate: 21, pricesIncludeVat: true })).toEqual([
      { unit_price: 825.62, vat_rate: 21 },
      { unit_price: 100, vat_rate: 12 },
    ]);
  });
});
