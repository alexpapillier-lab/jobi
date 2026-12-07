import { describe, it, expect } from "vitest";
import { chybaData, datumPoIntervalu, mistniDatum, nastaveniPripominek, PRIPOMINKY_VYCHOZI } from "../../supabase/functions/_shared/pripominky";

describe("připomínky servisu", () => {
  it("výchozí stav je vypnuto", () => {
    expect(nastaveniPripominek({}).zapnuto).toBe(false);
    expect(nastaveniPripominek(null)).toEqual(PRIPOMINKY_VYCHOZI);
    expect(nastaveniPripominek({ pripominkyServisu: { zapnuto: "true" } }).zapnuto).toBe(false);
  });

  it("neplatné hodnoty nastavení se nahradí výchozími", () => {
    const n = nastaveniPripominek({ pripominkyServisu: { zapnuto: true, intervalMesicu: 0, kanal: "fax", text: "  " } });
    expect(n).toMatchObject({ zapnuto: true, intervalMesicu: 12, kanal: "sms", text: PRIPOMINKY_VYCHOZI.text });
    expect(nastaveniPripominek({ pripominkyServisu: { text: "x".repeat(900) } }).text).toHaveLength(640);
  });

  it("interval v měsících zarovná konec měsíce", () => {
    expect(datumPoIntervalu("2026-01-31", 1)).toBe("2026-02-28");
    expect(datumPoIntervalu("2027-12-15", 12)).toBe("2028-12-15");
    expect(datumPoIntervalu("2026-12-07T10:00:00Z", 6)).toBe("2027-06-07");
  });

  it("dnešní datum v Praze i kolem půlnoci UTC", () => {
    expect(mistniDatum(new Date("2026-12-07T23:30:00Z"))).toBe("2026-12-08");
  });

  it("datum musí být zítra až za 5 let", () => {
    expect(chybaData("2026-12-07", "2026-12-07")).toBeTruthy();
    expect(chybaData("2026-12-08", "2026-12-07")).toBeNull();
    expect(chybaData("2032-12-08", "2026-12-07")).toBeTruthy();
    expect(chybaData("nic", "2026-12-07")).toBeTruthy();
  });
});
