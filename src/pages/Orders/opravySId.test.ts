import { describe, expect, it } from "vitest";
import { opravySId } from "./mapovani";

describe("opravy bez id (z API nebo importu)", () => {
  it("dostanou každá jiné, stálé id; ostatní se nemění", () => {
    const vstup = [{ name: "Displej", price: 100 }, { id: "a", name: "Baterie" }, { name: "Kryt" }, null];
    const ven = opravySId<{ id?: string; name: string }>(vstup);
    expect(ven.map((o) => o.id)).toEqual(["bez-id-0", "a", "bez-id-2"]);
    expect(ven[1]).toBe(vstup[1]);
    expect(opravySId(vstup)).toEqual(ven);
    expect(opravySId(null)).toEqual([]);
    expect(opravySId({ a: 1 })).toEqual([]);
  });
});
