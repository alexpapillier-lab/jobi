import { describe, expect, it } from "vitest";
import { companyDataForBranch, type Branch } from "./branches";
import { companyDataForFirma, type Firma } from "./firmy";
import { udajeDodavatele } from "../../supabase/functions/_shared/fakturyApi";

/**
 * Pobočka s vlastním IČO je jiný subjekt než hlavní firma. Na jejích dokladech
 * (zakázky bez firmy – tedy i všechny starší) nesmí stát zápis v rejstříku
 * hlavní firmy vedle názvu a IČO pobočky.
 */
describe("pobočka s vlastním IČO: zápis v rejstříku hlavní firmy se netiskne", () => {
  const hlavni = { name: "Hlavní opravna s.r.o.", ico: "11111111", dic: "CZ11111111", registration: "zapsaná v OR, oddíl C, vložka 1", addressStreet: "Hlavní 1", addressCity: "Praha", addressZip: "110 00" };
  const pobocka = (p: Partial<Branch>) => ({ addressStreet: "", addressCity: "", addressZip: "", phone: "", email: "", companyName: "", ico: "", dic: "", bankAccount: "", iban: "", ...p }) as Branch;

  it("doklad zakázky: název a IČO pobočky, bez zápisu hlavní firmy", () => {
    const cd = companyDataForBranch(hlavni, pobocka({ companyName: "Brněnská opravna s.r.o.", ico: "22222222" }));
    expect(cd).toMatchObject({ name: "Brněnská opravna s.r.o.", ico: "22222222", dic: "", registration: "" });
  });

  it("pobočka bez vlastního IČO (jen adresa, nebo jen obchodní název): zápis hlavní firmy zůstává", () => {
    expect(companyDataForBranch(hlavni, pobocka({ addressStreet: "Nádražní 1", addressCity: "Brno" })).registration).toBe(hlavni.registration);
    expect(companyDataForBranch(hlavni, pobocka({ companyName: "Opravna u nádraží" })).registration).toBe(hlavni.registration);
    expect(companyDataForBranch(hlavni, null).registration).toBe(hlavni.registration);
  });

  it("pobočka se STEJNÝM IČO jako firma je táž firma: DIČ i zápis v rejstříku zůstávají", () => {
    const cd = companyDataForBranch(hlavni, pobocka({ ico: "111 11 111", addressStreet: "Nádražní 1", addressCity: "Brno" }));
    expect(cd).toMatchObject({ dic: "CZ11111111", registration: hlavni.registration, addressStreet: "Nádražní 1" });
    const servis = { ...hlavni, bankAccount: "123/0100", email: "a@example.com" };
    expect(udajeDodavatele(servis, { ico: "111 11 111" }, null)).toMatchObject({ dic: "CZ11111111", registration: hlavni.registration });
  });

  it("firma zakázky má přednost a nese vlastní zápis", () => {
    const firma = { nazev: "Jablečná opravna s.r.o.", ico: "33333333", dic: "", platceDph: false, zapisRejstrik: "zapsaná v OR, oddíl C, vložka 3", bankAccount: "", iban: "", swift: "", adresaUlice: "", adresaMesto: "", adresaPsc: "", telefon: "", email: "" } as unknown as Firma;
    const cd = companyDataForFirma(companyDataForBranch(hlavni, pobocka({ companyName: "Brněnská opravna s.r.o.", ico: "22222222" })), firma);
    expect(cd).toMatchObject({ name: "Jablečná opravna s.r.o.", ico: "33333333", registration: "zapsaná v OR, oddíl C, vložka 3" });
  });

  it("faktura ze serveru (API, automatické faktury) se chová stejně", () => {
    const servis = { ...hlavni, bankAccount: "123/0100", email: "a@example.com" };
    expect(udajeDodavatele(servis, { company_name: "Brněnská opravna s.r.o.", ico: "22222222" }, null)).toMatchObject({ ico: "22222222", registration: "" });
    expect(udajeDodavatele(servis, { address_street: "Nádražní 1" }, null).registration).toBe(hlavni.registration);
    expect(udajeDodavatele(servis, { company_name: "Brněnská opravna s.r.o.", ico: "22222222" }, { nazev: "Jablečná opravna s.r.o.", zapis_rejstrik: "OR C 3" }).registration).toBe("OR C 3");
  });
});
