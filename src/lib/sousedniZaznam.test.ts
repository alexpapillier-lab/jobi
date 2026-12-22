import { describe, expect, it } from "vitest";
import { sousedniZaznam } from "./sousedniZaznam";

describe("sousedniZaznam", () => {
  const poradi = ["a", "b", "c"];

  it("uprostřed seznamu vrací oba sousedy a pořadí od jedné", () => {
    expect(sousedniZaznam(poradi, "b")).toEqual({ pozice: 2, predchozi: "a", dalsi: "c" });
  });

  it("na kraji seznamu soused chybí", () => {
    expect(sousedniZaznam(poradi, "a")).toEqual({ pozice: 1, predchozi: null, dalsi: "b" });
    expect(sousedniZaznam(poradi, "c")).toEqual({ pozice: 3, predchozi: "b", dalsi: null });
  });

  it("záznam, který ve vyfiltrovaném seznamu není, nemá pořadí ani sousedy", () => {
    expect(sousedniZaznam(poradi, "x")).toEqual({ pozice: 0, predchozi: null, dalsi: null });
    expect(sousedniZaznam(poradi, null)).toEqual({ pozice: 0, predchozi: null, dalsi: null });
    expect(sousedniZaznam([], "a")).toEqual({ pozice: 0, predchozi: null, dalsi: null });
  });
});
