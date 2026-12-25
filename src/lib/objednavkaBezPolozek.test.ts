import { expect, it, vi } from "vitest";

const objednavky = new Map<string, Record<string, unknown>>();
let polozkySpadnou = true;
const filtr = (splnuje: Record<string, unknown> = {}) => ({
  eq(sloupec: string, hodnota: unknown) { return filtr({ ...splnuje, [sloupec]: hodnota }); },
  then(hotovo: (v: unknown) => void) {
    for (const [id, o] of objednavky) if (Object.entries(splnuje).every(([k, v]) => o[k] === v)) objednavky.delete(id);
    hotovo({ error: null });
  },
});
const klient = {
  rpc: async () => ({ data: "OBJ-1", error: null }),
  from: (tabulka: string) => ({
    insert: (r: unknown) => ({
      select: () => {
        if (tabulka === "inventory_purchase_order_items") return Promise.resolve(polozkySpadnou ? { data: null, error: { message: "Failed to fetch" } } : { data: r, error: null });
        const radek = r as Record<string, unknown>;
        objednavky.set(String(radek.id), radek);
        return { single: async () => ({ data: radek, error: null }) };
      },
    }),
    delete: () => filtr(),
  }),
};
vi.mock("./supabaseClient", () => ({ getSupabaseClient: () => klient, supabase: klient }));
const { createOrder } = await import("./purchaseOrders");

it("objednávka, které se neuložily položky, nezůstane v seznamu prázdná", async () => {
  const polozka = { productId: "p1", qty: 2, unitPrice: 100 };
  expect((await createOrder("s1", null, [polozka] as never)).error).toBe("Failed to fetch");
  expect(objednavky.size).toBe(0);
  polozkySpadnou = false;
  expect((await createOrder("s1", null, [polozka] as never)).data?.items).toHaveLength(1);
  expect(objednavky.size).toBe(1);
});
