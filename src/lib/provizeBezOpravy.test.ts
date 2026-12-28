import { describe, expect, it } from "vitest";
import {
  POZNAMKA_BEZ_OPRAVY, POZNAMKA_VYLOUCENE_OPRAVY, POZNAMKA_VYLOUCENE_ZARIZENI, VYCHOZI_SLOVA_BEZ_OPRAVY,
  jeAutomatickyDuvod, seznamSlovBezOpravy, textSlovBezOpravy,
} from "./provizeBezOpravy";

describe("provize – zakázky bez opravy", () => {
  it("výchozí slova odpovídají zadání (a výchozí hodnotě sloupce v migraci)", () => {
    expect(VYCHOZI_SLOVA_BEZ_OPRAVY).toEqual(["Diagnostik", "Zásilkovn", "Poštovn", "Doprav", "DPD", "PPL"]);
  });

  it("poznámky jsou přesně ty, které zapisuje synchronizace", () => {
    expect(POZNAMKA_VYLOUCENE_OPRAVY).toBe("jen vyloučené opravy");
    expect(POZNAMKA_BEZ_OPRAVY).toBe("bez opravy (jen diagnostika / doprava)");
    expect(POZNAMKA_VYLOUCENE_ZARIZENI).toBe("vyloučené zařízení");
  });

  it("automatický důvod = vyloučené opravy nebo bez opravy; ruční a jiné poznámky ne", () => {
    expect(jeAutomatickyDuvod(POZNAMKA_VYLOUCENE_OPRAVY)).toBe(true);
    expect(jeAutomatickyDuvod(POZNAMKA_BEZ_OPRAVY)).toBe(true);
    expect(jeAutomatickyDuvod(POZNAMKA_VYLOUCENE_ZARIZENI)).toBe(true);
    expect(jeAutomatickyDuvod("stav mimo sledované")).toBe(false);
    expect(jeAutomatickyDuvod(null)).toBe(false);
    expect(jeAutomatickyDuvod(undefined)).toBe(false);
  });

  it("políčko → seznam: čárky, mezery, duplicity; prázdné = výchozí slova", () => {
    expect(seznamSlovBezOpravy(" Diagnostik , doprav,, DOPRAV ")).toEqual(["Diagnostik", "doprav"]);
    expect(seznamSlovBezOpravy("")).toEqual([...VYCHOZI_SLOVA_BEZ_OPRAVY]);
    expect(seznamSlovBezOpravy(" , ")).toEqual([...VYCHOZI_SLOVA_BEZ_OPRAVY]);
  });

  it("seznam → políčko; chybějící hodnota ze starší databáze = výchozí slova", () => {
    expect(textSlovBezOpravy(["Diagnostik", "PPL"])).toBe("Diagnostik, PPL");
    expect(textSlovBezOpravy(null)).toBe("Diagnostik, Zásilkovn, Poštovn, Doprav, DPD, PPL");
    expect(textSlovBezOpravy([])).toBe("Diagnostik, Zásilkovn, Poštovn, Doprav, DPD, PPL");
  });
});
