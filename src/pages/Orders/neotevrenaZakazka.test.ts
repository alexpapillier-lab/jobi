import { describe, expect, it } from "vitest";
import { procNejdeOtevrit } from "./neotevrenaZakazka";

describe("procNejdeOtevrit", () => {
  it("výpadek spojení se nevydává za smazanou zakázku", () => {
    const r = procNejdeOtevrit({ vypadek: true, nalezena: false, pobocka: null });
    expect(r.druh).toBe("error");
    expect(r.text).not.toContain("smazána");
  });
  it("zakázka jiné pobočky řekne, kam přepnout", () => {
    expect(procNejdeOtevrit({ vypadek: false, nalezena: true, pobocka: "Brno" }).text).toContain("pobočce Brno");
    expect(procNejdeOtevrit({ vypadek: false, nalezena: true, pobocka: null }).text).toContain("všechny pobočky");
  });
  it("opravdu chybějící zakázka", () => {
    expect(procNejdeOtevrit({ vypadek: false, nalezena: false, pobocka: null }).text).toContain("nebyla nalezena");
  });
});
