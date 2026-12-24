import { describe, expect, it } from "vitest";
import { zmenyZakaznika, type EditDraft } from "./useCustomerActions";

const zaklad: EditDraft = { name: "Karta A", phone: "", email: "", company: "", ico: "", dic: "", addressStreet: "", addressCity: "Praha", addressZip: "", info: "" } as EditDraft;

describe("úprava karty zákazníka", () => {
  it("pošle jen změněná pole, ať se nevrátí úprava kolegy", () => {
    expect(zmenyZakaznika({ ...zaklad, info: " VIP " }, zaklad)).toEqual({ note: "VIP" });
  });
  it("vymazané pole pošle jako null", () => {
    expect(zmenyZakaznika({ ...zaklad, addressCity: "" }, zaklad)).toEqual({ address_city: null });
  });
  it("s telefonem jde i porovnávací tvar", () => {
    expect(Object.keys(zmenyZakaznika({ ...zaklad, phone: "+420 000 000 000" }, zaklad))).toEqual(["phone", "phone_norm"]);
  });
  it("beze změny (i jen mezery navíc) nic", () => {
    expect(zmenyZakaznika({ ...zaklad, name: "Karta A " }, zaklad)).toEqual({});
  });
});
