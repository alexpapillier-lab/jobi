import { expect, it } from "vitest";
import { jeNazevObsazeny, pouzijKoncept } from "./upravy";
import type { Repair, RepairDraft } from "./types";

const oprava = { id: "r", modelIds: ["m1", "m2"], name: "Výměna displeje", price: 4500, estimatedTime: 60, details: "", createdAt: "", publicHiddenModelIds: ["m2"] } as Repair;
const koncept: RepairDraft = { name: "Výměna displeje", price: "3990", time: "60", details: "", costs: "", warranty: "", productIds: [], modelIds: ["m1", "m2"], hiddenModelIds: ["m2"], productSearch: "", modelSearch: "" };

it("úprava popisu nevrátí cenu, kterou mezitím změnil kolega", () => {
  const po = pouzijKoncept(oprava, { ...koncept, details: "originál" }, koncept);
  expect(po).toMatchObject({ price: 4500, details: "originál" });
  expect(pouzijKoncept(oprava, { ...koncept, price: "4200" }, koncept).price).toBe(4200);
});

it("odebraný model ztratí i výjimku ve veřejném ceníku", () => {
  expect(pouzijKoncept(oprava, { ...koncept, modelIds: ["m1"] }, koncept)).toMatchObject({ modelIds: ["m1"], publicHiddenModelIds: [] });
});

it("stejný název vedle sebe nejde, u jiné kategorie ano, přejmenování sebe sama taky", () => {
  const d = { brands: [{ id: "b", name: "Apple", createdAt: "" }], categories: [], models: [{ id: "m", categoryId: "k", name: "iPhone 13", createdAt: "" }] };
  expect(jeNazevObsazeny(d, "brand", null, " apple ")).toBe(true);
  expect(jeNazevObsazeny(d, "model", "k", "IPHONE 13")).toBe(true);
  expect(jeNazevObsazeny(d, "model", "jina", "iPhone 13")).toBe(false);
  expect(jeNazevObsazeny(d, "model", "k", "iPhone 13", "m")).toBe(false);
});
