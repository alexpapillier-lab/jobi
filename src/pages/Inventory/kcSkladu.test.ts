import { describe, expect, it } from "vitest";
import { formatKc } from "./kcSkladu";

const text = (n: number) => formatKc.format(n).replace(/\s/g, " ");

describe("částky ve Skladu", () => {
  it("haléře se nezaokrouhlí, celé částky zůstanou krátké", () => {
    expect(text(2000.5)).toBe("2 000,50 Kč");
    expect(text(2000)).toBe("2 000 Kč");
    expect(text(0.1 + 0.2)).toBe("0,30 Kč");
    expect(text(1999.9999999)).toBe("2 000 Kč");
  });
});
