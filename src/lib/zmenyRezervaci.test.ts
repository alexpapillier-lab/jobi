import { describe, expect, it } from "vitest";
import { zmenaDiluOpravy, zmenyRezervaci } from "./zmenyRezervaci";

it("po přenesení nabídky uvolní díly vypadlých oprav a zarezervuje nové", () => {
  const pred = [{ id: "a", productIds: ["displej"] }, { id: "b", productIds: ["x", "y"] }, { id: "c" }];
  const po = [{ id: "b", productIds: ["y", "x"] }, { id: "d", productIds: ["baterie"] }, { id: "c", productIds: ["z"] }, { id: "e", productIds: [] }];
  const r = zmenyRezervaci(pred, po);
  expect(r.uvolnit).toEqual(["a"]);
  expect(r.rezervovat.map((o) => o.id)).toEqual(["d", "c"]);
});

describe("změna dílů u jedné opravy", () => {
  const nic = new Set<string>();
  it("přidaný díl se zarezervuje, stávající se nechají být", () => {
    expect(zmenaDiluOpravy(["a"], ["a", "b"], nic)).toEqual({ uvolnit: false, rezervovat: ["b"] });
  });
  it("odebraný díl se uvolní a zbylé se založí znovu", () => {
    expect(zmenaDiluOpravy(["a", "b"], ["b"], nic)).toEqual({ uvolnit: true, rezervovat: ["b"] });
    expect(zmenaDiluOpravy(["a"], [], nic)).toEqual({ uvolnit: true, rezervovat: [] });
  });
  it("už odečtený díl se nerezervuje podruhé", () => {
    expect(zmenaDiluOpravy(["a", "b"], ["a", "c"], new Set(["a", "b"]))).toEqual({ uvolnit: true, rezervovat: ["c"] });
  });
});
