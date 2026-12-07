import { describe, expect, it } from "vitest";
import { idZNazvu } from "./TypyZarizeniSettingsSection";

describe("id pole z názvu", () => {
  it("bez diakritiky, s podtržítky a unikátní", () => {
    expect(idZNazvu("Číslo rámu", [])).toBe("cislo_ramu");
    expect(idZNazvu("Číslo rámu", ["cislo_ramu"])).toBe("cislo_ramu_2");
    expect(idZNazvu("Číslo rámu", ["cislo_ramu", "cislo_ramu_2"])).toBe("cislo_ramu_3");
    expect(idZNazvu("???", [])).toBe("pole");
    expect(idZNazvu("Kolo", [], "typ")).toBe("kolo");
    expect(idZNazvu("x".repeat(80), [])).toHaveLength(40);
  });
  it("odpovídá tvaru, který přijme databáze", () => {
    for (const n of ["SN baterie (Bosch)", "Délka lišty – cm", "E-Nr / PNC"]) expect(idZNazvu(n, [])).toMatch(/^[a-z0-9_]{1,64}$/);
  });
});
