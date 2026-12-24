import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { maPrepinacServisu } from "./prepinacServisu";

describe("přepínač servisu", () => {
  it("s jediným servisem přepínač není", () => {
    expect(maPrepinacServisu({ pocetServisu: 1, majitelAplikace: false })).toBe(false);
    expect(maPrepinacServisu({ pocetServisu: 0, majitelAplikace: false })).toBe(false);
  });

  it("ve více servisech a majiteli aplikace zůstává", () => {
    expect(maPrepinacServisu({ pocetServisu: 2, majitelAplikace: false })).toBe(true);
    expect(maPrepinacServisu({ pocetServisu: 1, majitelAplikace: true })).toBe(true);
    expect(maPrepinacServisu({ pocetServisu: 0, majitelAplikace: true })).toBe(true);
  });

  it("pravidlo nezávisí na vzhledu – původní i nový se chovají stejně", () => {
    const zdroj = readFileSync(join(__dirname, "prepinacServisu.ts"), "utf-8");
    expect(zdroj).not.toMatch(/novyVzhled\s*[?:]/);
  });

  it("postranní panel i menu „Více“ se řídí stejným pravidlem", () => {
    for (const soubor of ["Sidebar.tsx", "BottomNav.tsx"]) {
      expect(readFileSync(join(__dirname, soubor), "utf-8"), soubor).toContain("maPrepinacServisu(");
    }
  });
});
