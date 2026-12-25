import { expect, it } from "vitest";
import { zmenyRezervaci } from "./zmenyRezervaci";

it("po přenesení nabídky uvolní díly vypadlých oprav a zarezervuje nové", () => {
  const pred = [{ id: "a", productIds: ["displej"] }, { id: "b", productIds: ["x", "y"] }, { id: "c" }];
  const po = [{ id: "b", productIds: ["y", "x"] }, { id: "d", productIds: ["baterie"] }, { id: "c", productIds: ["z"] }, { id: "e", productIds: [] }];
  const r = zmenyRezervaci(pred, po);
  expect(r.uvolnit).toEqual(["a"]);
  expect(r.rezervovat.map((o) => o.id)).toEqual(["d", "c"]);
});
