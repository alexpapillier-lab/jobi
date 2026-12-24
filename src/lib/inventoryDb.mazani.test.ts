import { beforeEach, describe, expect, it, vi } from "vitest";

/** Tabulka, jejíž mazání má databáze odmítnout. */
let odmitnout = "";
vi.mock("./supabaseClient", () => {
  const klient = {
    from: (tabulka: string) => ({
      delete: () => ({ in: async () => ({ error: tabulka === odmitnout ? { message: "odmítnuto" } : null }) }),
      upsert: async () => ({ error: null }),
    }),
  };
  return { getSupabaseClient: () => klient, supabase: klient };
});

import { saveInventoryToDb, type InventoryData } from "./inventoryDb";

const sklad = { id: "w1", name: "Hlavní" };
const kategorie = { id: "k1", name: "Displeje", modelIds: [], createdAt: "2026-12-01" };
const produkt = { id: "p1", name: "Displej", modelIds: [], stock: 0, stockByWarehouse: {}, price: 0, createdAt: "2026-12-01" };
const data = (d: object) => ({ warehouses: [sklad], productCategories: [], products: [], ...d }) as unknown as InventoryData;

describe("saveInventoryToDb – nezdařené mazání se ohlásí", () => {
  beforeEach(() => { odmitnout = ""; });
  it.each([
    ["inventory_products", data({ products: [produkt] })],
    ["inventory_product_categories", data({ productCategories: [kategorie] })],
  ])("%s", async (tabulka, predchozi) => {
    expect(await saveInventoryToDb("s1", data({}), predchozi)).toEqual({});
    odmitnout = tabulka;
    expect(await saveInventoryToDb("s1", data({}), predchozi)).toEqual({ error: "odmítnuto" });
  });
});
