import { afterEach, beforeEach, describe, expect, it } from "vitest";
import en from "../../i18n/en.json";
import { nastavSlovnikProTest } from "../../i18n/preklad";
import { listCeniku } from "./exportCeniku";
import { naplanujAktualizaci } from "./importCeniku";
import type { DevicesData } from "./types";

const t = "2026-01-01T00:00:00.000Z";
const data: DevicesData = {
  brands: [{ id: "b", name: "Apple", createdAt: t }],
  categories: [{ id: "k", brandId: "b", name: "iPhone", createdAt: t }],
  models: [{ id: "m", categoryId: "k", name: "iPhone 13", createdAt: t }],
  repairs: [{ id: "r", modelIds: ["m"], name: "Baterie", price: 990, estimatedTime: 30, details: "Popis", createdAt: t, costs: 100, warrantyMonths: 6 }],
};

describe("anglický sešit s ceníkem", () => {
  beforeEach(() => nastavSlovnikProTest(en));
  afterEach(() => nastavSlovnikProTest(null));

  it("po úpravě jde nahrát zpátky ve všech sloupcích", () => {
    const list = listCeniku(data);
    expect(list.hlavicka[0]).toBe("Repair ID");
    const radek = [...list.radky[0]];
    [[4, "Battery"], [5, 1000], [6, 200], [8, 45], [9, 12], [10, "New"], [11, "no"]].forEach(([i, h]) => { radek[i as number] = h; });
    // Stejný sešit se načte i člověku s českou aplikací.
    for (const slovnik of [en, null]) {
      nastavSlovnikProTest(slovnik);
      const plan = naplanujAktualizaci(data, [[...list.hlavicka], radek.map((h) => h ?? "")]);
      expect(plan.chyby).toEqual([]);
      expect(plan.zmeny[0].nove).toEqual({ name: "Battery", price: 1000, costs: 200, estimatedTime: 45, warrantyMonths: 12, details: "New", publicVisible: false });
    }
  });
});
