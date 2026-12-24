import { describe, expect, it } from "vitest";
import { castkaDoPole, castkaZTextu } from "./castkaZPole";

describe("částka z textového pole", () => {
  it.each([
    ["", ""], ["199,50", "199.50"], ["199.5", "199.5"], ["1 250", "1250"], ["1\u00a0250,50 Kč", "1250.50"],
    ["1.250", "1250"], ["1.250.000", "1250000"], ["1.250,50", "1250.50"], ["1,250.50", "1250.50"], ["1250,-", "1250"],
    ["0.125", "0.125"], ["199,", "199"], [",5", "0.5"], ["-50", "-50"], ["abc", ""], ["-", ""],
  ])("„%s“ → „%s“", (text, cislo) => {
    expect(castkaZTextu(text)).toBe(cislo);
  });
  it("do pole jde čárka a chybějící cena je prázdná", () => {
    expect(castkaDoPole(1250.5)).toBe("1250,5");
    expect(castkaDoPole("199.50")).toBe("199,50");
    expect(castkaDoPole(undefined)).toBe("");
    expect(castkaDoPole(Number.NaN)).toBe("");
  });
});
