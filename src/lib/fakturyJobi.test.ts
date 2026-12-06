import { describe, expect, it } from "vitest";
import { cenaRocni, cenaTarifu, fakturaPokryva, obdobiFaktury } from "./fakturyJobi";

describe("roční předplatné", () => {
  it("roční ceny sedí s ceníkem na webu (−15 %)", () => {
    expect(cenaRocni(cenaTarifu("starter"))).toBe(6018);
    expect(cenaRocni(cenaTarifu("business"))).toBe(15198);
    expect(cenaRocni(cenaTarifu("enterprise"))).toBe(25398);
  });

  it("ruční měsíční cena se přepočte stejně jako v databázi", () => {
    expect(cenaRocni(400)).toBe(4080);
    expect(cenaRocni(1490, 0)).toBe(17880);
  });

  it("roční faktura pokrývá 12 měsíců přes přelom roku", () => {
    const f = { obdobi: "2026-12", mesicu: 12 };
    expect(fakturaPokryva(f, "2026-11")).toBe(false);
    expect(fakturaPokryva(f, "2026-12")).toBe(true);
    expect(fakturaPokryva(f, "2027-11")).toBe(true);
    expect(fakturaPokryva(f, "2027-12")).toBe(false);
    expect(fakturaPokryva({ obdobi: "2027-01", mesicu: 1 }, "2027-02")).toBe(false);
  });

  it("období na faktuře", () => {
    expect(obdobiFaktury({ obdobi: "2026-12", mesicu: 1 })).toBe("Prosinec 2026");
    expect(obdobiFaktury({ obdobi: "2026-12", mesicu: 12 })).toBe("Prosinec 2026 – listopad 2027");
  });
});
