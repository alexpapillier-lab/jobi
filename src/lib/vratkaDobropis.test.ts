import { describe, it, expect } from "vitest";
import { radkyCastecneVratky, uzamcenoDo } from "./vratkaDobropis";

describe("řádky dobropisu k částečné vratce", () => {
  it("neplátce: jeden řádek na vrácenou částku", () => {
    expect(radkyCastecneVratky([{ rate: 0, base: 1000, vat: 0 }], 300, "FV2027-0001")).toEqual([
      { name: "Vratka k faktuře FV2027-0001", qty: 1, unit: "ks", unit_price: -300, vat_rate: 0 },
    ]);
  });
  it("plátce: vrácená částka včetně daně se převede na základ", () => {
    const r = radkyCastecneVratky([{ rate: 21, base: 1000, vat: 210 }], 605, "FV1");
    expect(r).toHaveLength(1);
    expect(r[0].unit_price).toBe(-500);
    expect(r[0].vat_rate).toBe(21);
  });
  it("více sazeb: dělí se ve stejném poměru jako faktura", () => {
    const r = radkyCastecneVratky([{ rate: 12, base: 100, vat: 12 }, { rate: 21, base: 300, vat: 63 }], 237.5, "FV1");
    expect(r.map((x) => [x.vat_rate, x.unit_price])).toEqual([[12, -50], [21, -150]]);
    expect(r[0].name).toContain("základ DPH 12 %");
  });
  it("víc než fakturu nevrátí a nesmysl nedá nic", () => {
    expect(radkyCastecneVratky([{ rate: 0, base: 100, vat: 0 }], 500, "FV1")[0].unit_price).toBe(-100);
    expect(radkyCastecneVratky([{ rate: 0, base: 100, vat: 0 }], 0, "FV1")).toEqual([]);
    expect(radkyCastecneVratky([], 50, "FV1")).toEqual([]);
  });
});

describe("uzamčení období v nastavení", () => {
  it("bez nastavení a s nesmyslem je vypnuté", () => {
    expect(uzamcenoDo(null)).toBeNull();
    expect(uzamcenoDo({})).toBeNull();
    expect(uzamcenoDo({ fakturaUzamcenoDo: "31. 12. 2026" })).toBeNull();
    expect(uzamcenoDo({ fakturaUzamcenoDo: 20261231 })).toBeNull();
  });
  it("platné datum vrátí", () => {
    expect(uzamcenoDo({ fakturaUzamcenoDo: "2026-12-31" })).toBe("2026-12-31");
  });
});
