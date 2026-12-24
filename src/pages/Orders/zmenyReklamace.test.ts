import { describe, expect, it } from "vitest";
import { zmenyReklamace } from "./zmenyReklamace";

const formular = { customer_name: "Jan", customer_phone: "", notes: "", status: "prijato", expected_completion_at: null };

describe("zmenyReklamace", () => {
  it("dopsaná poznámka nepošle stav ani zákazníka – mohl je mezitím změnit kolega", () => {
    expect(zmenyReklamace(formular, { ...formular, notes: "volat po 15. hodině" })).toEqual({ notes: "volat po 15. hodině" });
  });

  it("beze změny není co ukládat, prázdné pole a null je totéž", () => {
    expect(zmenyReklamace(formular, { ...formular, customer_phone: null })).toEqual({});
  });

  it("vymazané pole se uloží jako null, poznámka jako prázdný text", () => {
    expect(zmenyReklamace({ ...formular, notes: "x" }, { ...formular, customer_name: "", notes: "" })).toEqual({ customer_name: null, notes: "" });
  });

  it("bez výchozího formuláře se pošle vše, co je vyplněné k uložení", () => {
    expect(zmenyReklamace(null, { status: "hotovo" })).toEqual({ status: "hotovo" });
  });
});
