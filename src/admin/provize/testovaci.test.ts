import { describe, expect, it } from "vitest";
import { testovaciServisy } from "./data";

describe("testovací servisy v provizích", () => {
  it("jen režim Testovací, interní ani standardní ne", () => {
    const s = testovaciServisy({ fakturace: [{ serviceId: "a", rezim: "testovaci" }, { serviceId: "b", rezim: "interni" }, { serviceId: "c", rezim: "standard" }] as never });
    expect([...s]).toEqual(["a"]);
  });
  it("bez načtené fakturace je množina prázdná", () => {
    expect(testovaciServisy({ fakturace: null }).size).toBe(0);
  });
});
