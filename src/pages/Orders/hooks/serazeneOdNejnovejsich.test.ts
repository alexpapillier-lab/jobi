import { describe, it, expect } from "vitest";
import { serazeneOdNejnovejsich } from "./useFiltrSeznamu";

const z = (id: string, createdAt: string | null) => ({ id, createdAt });

describe("serazeneOdNejnovejsich", () => {
  it("už seřazený seznam vrátí beze změny (stejné pole, nic se nekopíruje)", () => {
    const s = [z("c", "2026-12-07T10:00:00Z"), z("b", "2026-12-07T09:00:00Z"), z("a", "2026-12-06T09:00:00Z")];
    expect(serazeneOdNejnovejsich(s)).toBe(s);
  });

  it("neseřazený seřadí od nejnovějších", () => {
    const s = [z("a", "2026-12-06T09:00:00Z"), z("c", "2026-12-07T10:00:00Z"), z("b", "2026-12-07T09:00:00Z")];
    expect(serazeneOdNejnovejsich(s).map((t) => t.id)).toEqual(["c", "b", "a"]);
  });

  it("při stejném čase drží původní pořadí (stabilní jako dřívější sort)", () => {
    const s = [z("x", "2026-12-06T09:00:00Z"), z("p", "2026-12-07T09:00:00Z"), z("q", "2026-12-07T09:00:00Z")];
    expect(serazeneOdNejnovejsich(s).map((t) => t.id)).toEqual(["p", "q", "x"]);
  });

  it("porovnává čas, ne text (různé zápisy časové zóny)", () => {
    const s = [z("a", "2026-12-07T09:30:00+01:00"), z("b", "2026-12-07T09:00:00Z")];
    // 09:30+01:00 = 08:30Z, takže „b“ je novější.
    expect(serazeneOdNejnovejsich(s).map((t) => t.id)).toEqual(["b", "a"]);
  });

  it("zakázka bez data nebo s neplatným datem jde na konec a nerozhodí pořadí", () => {
    const s = [z("bez", null), z("nova", "2026-12-07T09:00:00Z"), z("vadna", "nesmysl"), z("stara", "2026-01-01T00:00:00Z")];
    expect(serazeneOdNejnovejsich(s).map((t) => t.id)).toEqual(["nova", "stara", "bez", "vadna"]);
  });

  it("prázdný seznam", () => {
    expect(serazeneOdNejnovejsich([])).toEqual([]);
  });
});
