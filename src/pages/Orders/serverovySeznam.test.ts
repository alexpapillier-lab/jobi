import { describe, expect, it } from "vitest";
import { hraniceTerminu, rezimZConfigu, rozdilStinu } from "./serverovySeznam";

describe("serverovySeznam", () => {
  it("přepínač: jen true zapíná, \"stin\" porovnává, cokoli jiného = vypnuto", () => {
    expect(rezimZConfigu(null)).toBe("vypnuto");
    expect(rezimZConfigu({})).toBe("vypnuto");
    expect(rezimZConfigu({ serverove_strankovani: false })).toBe("vypnuto");
    expect(rezimZConfigu({ serverove_strankovani: "true" })).toBe("vypnuto");
    expect(rezimZConfigu({ serverove_strankovani: "stin" })).toBe("stin");
    expect(rezimZConfigu({ serverove_strankovani: true })).toBe("zapnuto");
  });

  it("hranice Termínů = místní půlnoc dne dnes + 3 (práh 2 dny)", () => {
    const h = hraniceTerminu(new Date(2026, 11, 7, 23, 59));
    expect([h.getFullYear(), h.getMonth(), h.getDate(), h.getHours(), h.getMinutes()]).toEqual([2026, 11, 10, 0, 0]);
  });

  it("stín loguje jen počty a pozici, žádná id ani text", () => {
    expect(rozdilStinu({ klientIds: ["a", "b"], serverIds: ["a", "b"], klientCelkem: 2, serverCelkem: 2, klientPocty: { all: 2 }, serverPocty: { all: 2 } })).toBeNull();
    const r = rozdilStinu({ klientIds: ["a", "b", "c"], serverIds: ["a", "c"], klientCelkem: 3, serverCelkem: 2, klientPocty: { all: 3, active: 1 }, serverPocty: { all: 2, active: 1 } })!;
    expect(r).toEqual({ celkem_klient: 3, celkem_server: 2, prvni_neshoda_na_radku: 1, radku_klient: 3, radku_server: 2, pocty_lisi: "all:3/2" });
    expect(JSON.stringify(r)).not.toMatch(/"[abc]"/);
  });
});
