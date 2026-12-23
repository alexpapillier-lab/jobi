import { describe, expect, it } from "vitest";
import { prectiNovyVzhled, vzdyNovyVzhled } from "./novyVzhled";

/* Vlastní soubor: přepínač „napořád“ je stav modulu a nesmí ovlivnit testy v novyVzhled.test.ts. */
describe("nový vzhled napořád (Jobi admin)", () => {
  it("bez zapnutí se řídí uloženou volbou, po zapnutí platí vždy – i bez úložiště", () => {
    expect(prectiNovyVzhled()).toBe(false);
    vzdyNovyVzhled();
    expect(prectiNovyVzhled()).toBe(true);
  });
});
