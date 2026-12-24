import { describe, expect, it } from "vitest";
import { poPrechodu, zarazka } from "./useTlacitkoZpet";

describe("tlačítko Zpět", () => {
  it("pamatuje si předchozí stránky v pořadí", () => {
    expect(poPrechodu(poPrechodu([], "dnes", "orders"), "orders", "customers")).toEqual(["dnes", "orders"]);
    expect(poPrechodu(["dnes"], "orders", "orders")).toEqual(["dnes"]);
  });
  it("návrat na předchozí stránku ji ubere, Zpět pak nevede dokola", () => {
    expect(poPrechodu(["dnes", "customers"], "orders", "customers")).toEqual(["dnes"]);
  });
  it("zásobník neroste donekonečna", () => {
    let z: string[] = [];
    for (let i = 0; i < 100; i++) z = poPrechodu(z, `s${i}`, `s${i + 1}`);
    expect(z).toHaveLength(30);
    expect(z[z.length - 1]).toBe("s99");
  });
  it("cizí nebo chybějící stav historie je vstup do aplikace", () => {
    expect([null, undefined, {}, { jobiZpet: "2" }, { jobiZpet: -1 }].map(zarazka)).toEqual([0, 0, 0, 0, 0]);
    expect(zarazka({ jobiZpet: 2 })).toBe(2);
  });
});
