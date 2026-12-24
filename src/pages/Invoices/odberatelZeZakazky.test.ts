import { describe, expect, it } from "vitest";
import { doplneniZKarty, odberatelNoveFaktury } from "./odberatelZeZakazky";

const z = {
  customer_name: "Jan Ukázka", customer_company: null, customer_ico: "27082440", customer_email: null, customer_phone: null,
  customer_address_street: null, customer_address_city: null, customer_address_zip: null,
};
const karta = { id: "c", name: "Jan Ukázka", company: "Ukázka s.r.o.", ico: "27082440", dic: "CZ27082440", address_street: "Dlouhá 1", address_city: "Praha", address_zip: "110 00" };

describe("odběratel ruční faktury ze zakázky", () => {
  it("karta doplní firmu, DIČ a adresu", () => {
    expect(doplneniZKarty(odberatelNoveFaktury(z), z, karta)).toEqual({ customer_name: "Ukázka s.r.o.", customer_dic: "CZ27082440", customer_address: "Dlouhá 1, Praha, 110 00" });
  });
  it("co člověk mezitím přepsal, zůstane", () => {
    expect(doplneniZKarty({ ...odberatelNoveFaktury(z), customer_name: "Jiné jméno", customer_dic: "CZ1" }, z, karta)).toEqual({ customer_address: "Dlouhá 1, Praha, 110 00" });
  });
  it("přepsané IČO = jiný odběratel, nedoplní se nic", () => {
    expect(doplneniZKarty({ ...odberatelNoveFaktury(z), customer_ico: "11111111" }, z, karta)).toEqual({});
  });
});
