import { expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { vsechnyRadky } from "../../supabase/functions/_shared/vsechnyRadky";

const tabulka = (pocet: number) => {
  const radky = Array.from({ length: pocet }, (_, i) => i);
  let dotazu = 0;
  return { cti: async (od: number, po: number) => { dotazu += 1; return { data: radky.slice(od, Math.min(po + 1, od + 1000)), error: null }; }, dotazu: () => dotazu };
};

it("vrátí i řádky nad tisíc; malá tabulka stojí jeden dotaz", async () => {
  const velka = tabulka(2345);
  expect((await vsechnyRadky(velka.cti)).data).toEqual(Array.from({ length: 2345 }, (_, i) => i));
  const mala = tabulka(585);
  expect((await vsechnyRadky(mala.cti)).data).toHaveLength(585);
  expect(mala.dotazu()).toBe(1);
});

it("chyba další stránky nevydá půlku dat", async () => {
  const r = await vsechnyRadky(async (od) => (od === 0 ? { data: Array(1000).fill(1), error: null } : { data: null, error: { message: "výpadek" } }));
  expect(r).toEqual({ data: [], error: { message: "výpadek" } });
});

it("veřejný ceník, web i sklad čtou modely, opravy a díly po stránkách", () => {
  for (const f of ["public-catalog", "public-site", "public-inventory"]) {
    const kod = readFileSync(`supabase/functions/${f}/index.ts`, "utf8");
    for (const t of ["device_models", "repairs", "inventory_products"]) {
      const bez = kod.split("\n").filter((r) => r.includes(`svc.from("${t}")`) && !r.includes("vsechnyRadky("));
      expect(bez, `${f}: ${t}`).toEqual([]);
    }
  }
});
