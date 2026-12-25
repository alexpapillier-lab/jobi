import { describe, expect, it } from "vitest";
import { klicOdeslani, odeslaniPotvrzeno } from "./idempotence";

describe("klíč odeslání SMS", () => {
  it("nepotvrzené odeslání má při opakování stejný klíč, potvrzené nový", () => {
    const prvni = klicOdeslani("s|tel|Dobrý den", 0);
    expect(klicOdeslani("s|tel|Dobrý den", 60_000)).toBe(prvni);
    expect(klicOdeslani("s|tel|Jiný text", 60_000)).not.toBe(prvni);
    odeslaniPotvrzeno("s|tel|Dobrý den");
    expect(klicOdeslani("s|tel|Dobrý den", 60_000)).not.toBe(prvni);
  });
  it("po deseti minutách je stejný text nová zpráva", () => {
    const prvni = klicOdeslani("s|tel|Ahoj", 0);
    expect(klicOdeslani("s|tel|Ahoj", 10 * 60_000 + 1)).not.toBe(prvni);
  });
});
