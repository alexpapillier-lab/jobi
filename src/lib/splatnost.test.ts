/**
 * Výchozí splatnost faktur. Špatně přečtená hodnota by se propsala do každé
 * nové faktury (ruční, automatické i z API), proto cokoli podezřelého
 * znamená dosavadních 14 dní.
 */
import { describe, expect, it } from "vitest";
import { splatnostDni, splatnostZTextu } from "./splatnost";

describe("splatnost z nastavení servisu", () => {
  it("bez nastavení platí 14 dní jako dosud", () => {
    expect(splatnostDni(null)).toBe(14);
    expect(splatnostDni({})).toBe(14);
  });
  it("vezme uložené celé číslo, i když je zapsané jako text", () => {
    expect(splatnostDni({ fakturaSplatnostDni: 30 })).toBe(30);
    expect(splatnostDni({ fakturaSplatnostDni: "7" })).toBe(7);
    expect(splatnostDni({ fakturaSplatnostDni: 0 })).toBe(0);
  });
  it("nesmysl (záporné, desetinné, obří, prázdné) znamená 14 dní", () => {
    for (const v of [-1, 14.5, 366, "", "abc", null, true, {}]) expect(splatnostDni({ fakturaSplatnostDni: v })).toBe(14);
  });
});

describe("pole Splatnost v nastavení", () => {
  it("přijme celé číslo 0 až 365", () => {
    expect(splatnostZTextu(" 30 ")).toBe(30);
    expect(splatnostZTextu("0")).toBe(0);
    expect(splatnostZTextu("365")).toBe(365);
  });
  it("odmítne všechno ostatní", () => {
    for (const t of ["", "366", "-5", "14,5", "14 dní", "1e2"]) expect(splatnostZTextu(t)).toBeNull();
  });
});
