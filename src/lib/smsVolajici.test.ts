import { describe, expect, it } from "vitest";
import { stavTelefonuVolajici } from "./smsVolajici";

const t = (z: object = {}) => ({ pobocka: null, povoleno: true as boolean | null, pocet: 3, ozval_at: "2026-12-30T10:00:00Z" as string | null, ...z });

describe("stav telefonu u jmen volajících", () => {
  it("po vypnutí upozorní, dokud telefon čísla nesmaže", () => {
    expect(stavTelefonuVolajici(false, t()).druh).toBe("pozor");
    expect(stavTelefonuVolajici(false, t({ pocet: 0 })).druh).toBe("klid");
  });
  it("zapnuto: rozliší nepovolené, neozvané a hotové", () => {
    expect(stavTelefonuVolajici(true, t()).druh).toBe("ok");
    expect(stavTelefonuVolajici(true, t({ povoleno: false })).text).toContain("povolit");
    expect(stavTelefonuVolajici(true, t({ ozval_at: null })).druh).toBe("pozor");
    expect(stavTelefonuVolajici(true, t({ povoleno: null })).druh).toBe("klid");
  });
});
