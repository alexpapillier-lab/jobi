import { describe, expect, it } from "vitest";
import { podminkyZaznamu, sloupceHledani } from "./hledaniZaznamu";

/** Vzor z podmínky `sloupec.imatch."…"` jako regulární výraz. */
const vzor = (p: string) => new RegExp(/imatch\."(.*)"/.exec(p)![1], "i");

describe("podminkyZaznamu", () => {
  it("telefon najde bez ohledu na mezery a předvolbu", () => {
    for (const dotaz of ["777123456", "777 123 456", "+420777123456", "+420 777 123 456"]) {
      for (const ulozeno of ["+420 777 123 456", "777123456", "+420777123456", "+420 777123456"]) {
        expect(vzor(podminkyZaznamu(["customer_phone"], dotaz)).test(ulozeno)).toBe(true);
      }
    }
    expect(vzor(podminkyZaznamu(["phone"], "777123456")).test("+420 777 123 457")).toBe(false);
  });
});

describe("sloupceHledani", () => {
  it("text hledá i v zařízení, telefon ne", () => {
    expect(sloupceHledani("iPhone 13")).toEqual({ zakazky: ["code", "customer_name", "title"], zakaznici: ["name"], reklamace: ["code", "customer_name", "device_label"] });
  });
  it("telefon se hledá až od šesti číslic, konec čísla zakázky ne", () => {
    expect(sloupceHledani("+420 777 123").zakaznici).toEqual(["name", "phone"]);
    expect(sloupceHledani("777123456").zakazky).toContain("customer_phone");
    expect(sloupceHledani("00050").zakazky).toEqual(["code", "customer_name"]);
  });
});
