import { describe, expect, it } from "vitest";
import { icoSPreklepem } from "./UpozorneniIco";

describe("icoSPreklepem", () => {
  it("pozná špatnou kontrolní číslici", () => {
    expect(icoSPreklepem("12345678")).toBe(true);
    expect(icoSPreklepem("1234 5678")).toBe(true);
  });
  it("platné, prázdné a nedopsané IČO nechá být", () => {
    for (const ico of ["12345679", "1234 5679", "", null, undefined, "1234"]) expect(icoSPreklepem(ico)).toBe(false);
  });
});
