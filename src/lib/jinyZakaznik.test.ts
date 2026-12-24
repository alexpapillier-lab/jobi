import { describe, expect, it } from "vitest";
import { moznaJinyZakaznik, telefonProKartu, upravyProJinehoZakaznika, type KartaZakaznika } from "./jinyZakaznik";

const zaklad = {
  customerId: "a", customerName: "Jan Novák", customerPhone: "+420 600 000 001", customerEmail: "a@example.com",
  customerAddressStreet: "Stará 1", customerCompany: "Firma A", customerIco: "12345678", customerInfo: "volat odpoledne",
};
const karta: KartaZakaznika = { id: "b", email: "b@example.com", address_street: null, address_city: null, address_zip: null, company: null, ico: null, note: null };

describe("moznaJinyZakaznik", () => {
  it("ptá se, jen když se změnilo jméno i telefon", () => {
    expect(moznaJinyZakaznik(zaklad, { customerName: "Petra Malá", customerPhone: "600000002" })).toBe(true);
    expect(moznaJinyZakaznik(zaklad, { customerName: "Petra Malá", customerPhone: "600000001" })).toBe(false);
    expect(moznaJinyZakaznik(zaklad, { customerName: "Jan Novák", customerPhone: "600000002" })).toBe(false);
    expect(moznaJinyZakaznik(zaklad, {})).toBe(false);
  });
  it("velikost písmen, diakritika a předvolba nejsou změna", () => {
    expect(moznaJinyZakaznik(zaklad, { customerName: "jan  novak", customerPhone: "600000002" })).toBe(false);
    expect(moznaJinyZakaznik(zaklad, { customerName: "Petra Malá", customerPhone: "420600000001" })).toBe(false);
  });
  it("neptá se bez karty, při doplnění údaje a po výslovném výběru zákazníka", () => {
    const jiny = { customerName: "Petra Malá", customerPhone: "600000002" };
    expect(moznaJinyZakaznik({ ...zaklad, customerId: undefined }, jiny)).toBe(false);
    expect(moznaJinyZakaznik({ ...zaklad, customerPhone: undefined }, jiny)).toBe(false);
    expect(moznaJinyZakaznik(zaklad, { ...jiny, customerPhone: "" })).toBe(false);
    expect(moznaJinyZakaznik(zaklad, { ...jiny, customerId: "b" })).toBe(false);
    expect(moznaJinyZakaznik(null, jiny)).toBe(false);
  });
});

describe("upravyProJinehoZakaznika", () => {
  it("nepřepsané údaje původního zákazníka nahradí kartou nebo vyprázdní", () => {
    const u = upravyProJinehoZakaznika(zaklad, { ...zaklad, customerName: "Petra Malá", customerPhone: "600000002" }, karta);
    expect(u).toMatchObject({ customerId: "b", customerName: "Petra Malá", customerPhone: "600000002", customerEmail: "b@example.com", customerAddressStreet: "", customerCompany: "", customerIco: "", customerInfo: "" });
  });
  it("co obsluha přepsala, zůstane; bez karty se id nemění", () => {
    const u = upravyProJinehoZakaznika(zaklad, { ...zaklad, customerEmail: "petra@example.com" }, null);
    expect(u).toMatchObject({ customerId: "a", customerEmail: "petra@example.com", customerIco: "" });
  });
});

it("telefon s předvolbou bez plusu se hledá správně", () => {
  expect(telefonProKartu("420600000001")).toBe("+420600000001");
  expect(telefonProKartu("421900000001")).toBe("+421900000001");
  expect(telefonProKartu("600000001")).toBe("600000001");
});
