import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { maPrepinacServisu } from "./prepinacServisu";

describe("přepínač servisu", () => {
  it("nový vzhled: s jediným servisem přepínač není", () => {
    expect(maPrepinacServisu({ pocetServisu: 1, majitelAplikace: false, novyVzhled: true })).toBe(false);
    expect(maPrepinacServisu({ pocetServisu: 0, majitelAplikace: false, novyVzhled: true })).toBe(false);
  });

  it("nový vzhled: ve více servisech a majiteli aplikace zůstává", () => {
    expect(maPrepinacServisu({ pocetServisu: 2, majitelAplikace: false, novyVzhled: true })).toBe(true);
    expect(maPrepinacServisu({ pocetServisu: 1, majitelAplikace: true, novyVzhled: true })).toBe(true);
    expect(maPrepinacServisu({ pocetServisu: 0, majitelAplikace: true, novyVzhled: true })).toBe(true);
  });

  it("starý vzhled se nemění: přepínač má i člen jediného servisu", () => {
    expect(maPrepinacServisu({ pocetServisu: 1, majitelAplikace: false, novyVzhled: false })).toBe(true);
    expect(maPrepinacServisu({ pocetServisu: 0, majitelAplikace: false, novyVzhled: false })).toBe(false);
    expect(maPrepinacServisu({ pocetServisu: 0, majitelAplikace: true, novyVzhled: false })).toBe(true);
  });

  it("postranní panel i menu „Více“ se řídí stejným pravidlem", () => {
    for (const soubor of ["Sidebar.tsx", "BottomNav.tsx"]) {
      expect(readFileSync(join(__dirname, soubor), "utf-8"), soubor).toContain("maPrepinacServisu(");
    }
  });
});
