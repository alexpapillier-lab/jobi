import { beforeEach, describe, expect, it, vi } from "vitest";

type Radek = Record<string, any>;
const db: Record<string, Radek[]> = {};
let upserty: Record<string, number> = {};
let smazano: string[] = [];

/** Malá databáze v paměti s limitem 1000 řádků na odpověď jako PostgREST. */
function tabulka(jmeno: string) {
  const dotaz = (radky: Radek[], razeni: string[]) => {
    const q: any = {
      eq: (k: string, v: unknown) => dotaz(radky.filter((r) => r[k] === v), razeni),
      order: (k: string) => dotaz(radky, [...razeni, k]),
      range: (od: number, doo: number) => {
        const s = [...radky].sort((a, b) => { for (const k of razeni) { if (a[k] < b[k]) return -1; if (a[k] > b[k]) return 1; } return 0; });
        return Promise.resolve({ data: structuredClone(s.slice(od, Math.min(doo + 1, od + 1000))), error: null });
      },
    };
    return q;
  };
  return {
    select: () => dotaz(db[jmeno], []),
    upsert: (radky: Radek[]) => {
      upserty[jmeno] = (upserty[jmeno] ?? 0) + radky.length;
      for (const r of structuredClone(radky)) {
        const i = db[jmeno].findIndex((x) => x.id === r.id);
        if (i >= 0) db[jmeno][i] = r; else db[jmeno].push(r);
      }
      return Promise.resolve({ error: null });
    },
    delete: () => ({ in: (_: string, ids: string[]) => { smazano.push(...ids); db[jmeno] = db[jmeno].filter((r) => !ids.includes(r.id)); return Promise.resolve({ error: null }); } }),
  };
}
vi.mock("./supabaseClient", () => ({ getSupabaseClient: () => ({ from: tabulka }) }));

import { loadDevicesFromDb, saveDevicesToDb, type DevicesData } from "./devicesDb";

const S = "servis";
const cas = "2026-01-01T00:00:00+00:00";
const oprava = (id: string, order_index: number, price = 100): Radek => ({
  id, service_id: S, name: `Oprava ${id}`, price, estimated_time: 30, details: "", costs: null, model_ids: ["m1"], product_ids: [],
  public_visible: true, public_hidden_model_ids: [], warranty_months: null, model_order: {}, order_index, created_at: cas,
});
const cena = (id: string) => db.repairs.find((r) => r.id === id)?.price;
const zmenCenu = (d: DevicesData, id: string, price: number): DevicesData => ({ ...d, repairs: d.repairs.map((r) => (r.id === id ? { ...r, price } : r)) });

beforeEach(() => {
  db.device_brands = [{ id: "b1", service_id: S, name: "Apple", created_at: cas, public_visible: true, order_index: 0 }];
  db.device_categories = [{ id: "c1", service_id: S, brand_id: "b1", name: "iPhone", created_at: cas, public_visible: true, order_index: 0 }];
  db.device_models = [{ id: "m1", service_id: S, category_id: "c1", name: "iPhone 13", created_at: cas, public_visible: true, order_index: 0 }];
  db.repairs = [oprava("r1", 0), oprava("r2", 1)];
  upserty = {};
  smazano = [];
});

describe("ukládání ceníku", () => {
  it("nesmaže opravu a nevrátí cenu, kterou mezitím zadal kolega", async () => {
    const { data } = await loadDevicesFromDb(S);
    db.repairs.push(oprava("kolega", 2));
    db.repairs[1].price = 999;
    expect(await saveDevicesToDb(S, zmenCenu(data, "r1", 150), data)).toEqual({});
    expect([cena("r1"), cena("r2"), cena("kolega")]).toEqual([150, 999, 100]);
    expect(smazano).toEqual([]);
  });

  it("zapíše jen změněný řádek", async () => {
    const { data } = await loadDevicesFromDb(S);
    await saveDevicesToDb(S, zmenCenu(data, "r1", 150), data);
    expect(upserty).toEqual({ repairs: 1 });
  });

  it("smaže, co uživatel smazal, a jen to", async () => {
    const { data } = await loadDevicesFromDb(S);
    await saveDevicesToDb(S, { ...data, repairs: data.repairs.filter((r) => r.id !== "r1") }, data);
    expect(smazano).toEqual(["r1"]);
  });

  it("dvě rychlá uložení ze stejného základu: platí poslední, i když změnu vrací", async () => {
    const { data } = await loadDevicesFromDb(S);
    await Promise.all([saveDevicesToDb(S, zmenCenu(data, "r1", 150), data), saveDevicesToDb(S, zmenCenu(data, "r1", 100), data)]);
    expect(cena("r1")).toBe(100);
  });

  it("přesunutá značka zůstane na místě i po novém načtení", async () => {
    db.device_brands.push({ id: "b2", service_id: S, name: "Samsung", created_at: cas, public_visible: true, order_index: 1 });
    const { data } = await loadDevicesFromDb(S);
    await saveDevicesToDb(S, { ...data, brands: [...data.brands].reverse() }, data);
    expect((await loadDevicesFromDb(S)).data.brands.map((b) => b.id)).toEqual(["b2", "b1"]);
  });

  it("nová oprava je v pořadí poslední, i když jsou v order_index mezery", async () => {
    db.repairs = [oprava("r1", 5), oprava("r2", 9)];
    const { data } = await loadDevicesFromDb(S);
    await saveDevicesToDb(S, { ...data, repairs: [...data.repairs, { ...data.repairs[0], id: "r3" }] }, data);
    expect((await loadDevicesFromDb(S)).data.repairs.map((r) => r.id)).toEqual(["r1", "r2", "r3"]);
  });

  it("ceník nad 1000 oprav se načte celý a uložení nic neztratí", async () => {
    db.repairs = Array.from({ length: 2300 }, (_, i) => oprava(`r${String(i).padStart(5, "0")}`, i));
    const { data } = await loadDevicesFromDb(S);
    expect(data.repairs).toHaveLength(2300);
    await saveDevicesToDb(S, zmenCenu(data, "r02222", 5), data);
    expect(db.repairs).toHaveLength(2300);
    expect(upserty.repairs).toBe(1);
  });

  it("bez základu (první přenos z počítače) se nic nemaže", async () => {
    const { data } = await loadDevicesFromDb(S);
    await saveDevicesToDb(S, { ...data, repairs: [] });
    expect(db.repairs).toHaveLength(2);
  });
});
