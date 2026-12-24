import { describe, expect, it } from "vitest";
import { PRODLEVY_MS, prodlevaPokusu, zapisPokus } from "./useObnovaPoVypadku";

describe("opakování po výpadku", () => {
  it("pokusy se prodlužují a zastaví se na minutě", () => {
    let ted = 1_000_000;
    const videl: number[] = [];
    for (let i = 0; i < 6; i++) {
      const za = prodlevaPokusu("a", ted);
      videl.push(za);
      ted += za;
      zapisPokus("a", ted);
    }
    expect(videl).toEqual([...PRODLEVY_MS, 60_000, 60_000]);
  });
  it("každá stránka počítá zvlášť a nový výpadek začíná od začátku", () => {
    zapisPokus("b", 1_000);
    zapisPokus("b", 2_000);
    expect(prodlevaPokusu("c", 2_000)).toBe(PRODLEVY_MS[0]);
    expect(prodlevaPokusu("b", 2_000)).toBe(PRODLEVY_MS[2]);
    expect(prodlevaPokusu("b", 2_000 + 4 * 60_000)).toBe(PRODLEVY_MS[0]);
    zapisPokus("b", 2_000 + 4 * 60_000);
    expect(prodlevaPokusu("b", 2_000 + 4 * 60_000)).toBe(PRODLEVY_MS[1]);
  });
});
