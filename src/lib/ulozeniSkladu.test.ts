/**
 * Uložení skladu a objednávek proti tomu, co mezitím udělal kolega.
 *
 * Do 25. 12. 2026 se zapisoval počet z obrazovky: klik na „+“ vrátil kus, který
 * kolega mezi tím odepsal na zakázku, a uložení návrhu objednávky smazalo řádky,
 * které mezitím přidal technik.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

type Radek = Record<string, unknown>;
const db: Record<string, Radek[]> = {};
let zapisy: { tabulka: string; druh: string; radky: unknown }[] = [];
/** Tabulka, u které se zápis provede, ale odpověď se ztratí (jednou). */
let ztratitOdpoved = "";

function dotaz(tabulka: string) {
  const filtry: ((r: Radek) => boolean)[] = [];
  let druh = "select";
  let data: Radek[] = [];
  let patch: Radek = {};
  const proved = () => {
    const vse = (db[tabulka] ??= []);
    const sedi = (r: Radek) => filtry.every((f) => f(r));
    if (druh !== "select") zapisy.push({ tabulka, druh, radky: druh === "upsert" ? data : patch });
    let vysledek: Radek[] = vse.filter(sedi);
    if (druh === "delete") db[tabulka] = vse.filter((r) => !sedi(r));
    if (druh === "update") for (const r of vysledek) Object.assign(r, patch);
    if (druh === "upsert") {
      const klic = (r: Radek) => (tabulka === "inventory_stock" ? `${r.product_id}|${r.warehouse_id}` : String(r.id));
      for (const r of data) {
        const stary = vse.find((x) => klic(x) === klic(r));
        if (stary) Object.assign(stary, r);
        else vse.push({ ...r });
      }
      vysledek = data;
    }
    if (druh !== "select" && ztratitOdpoved === tabulka) {
      ztratitOdpoved = "";
      return { data: null, error: { message: "Failed to fetch" } };
    }
    return { data: vysledek.map((r) => ({ ...r })), error: null };
  };
  const q: Record<string, unknown> = {
    select: () => q,
    order: () => q,
    limit: () => q,
    range: () => q,
    eq: (s: string, h: unknown) => (filtry.push((r) => r[s] === h), q),
    neq: (s: string, h: unknown) => (filtry.push((r) => r[s] !== h), q),
    in: (s: string, h: unknown[]) => (filtry.push((r) => h.includes(r[s])), q),
    or: (vyraz: string) => {
      const dvojice = [...vyraz.matchAll(/product_id\.eq\.([^,)]+),warehouse_id\.eq\.([^,)]+)/g)].map((m) => `${m[1]}|${m[2]}`);
      filtry.push((r) => dvojice.includes(`${r.product_id}|${r.warehouse_id}`));
      return q;
    },
    update: (p: Radek) => ((druh = "update"), (patch = p), q),
    delete: () => ((druh = "delete"), q),
    upsert: (r: Radek[] | Radek) => ((druh = "upsert"), (data = Array.isArray(r) ? r : [r]), q),
    maybeSingle: async () => { const v = proved(); return { ...v, data: v.data?.[0] ?? null }; },
    then: (ano: (v: unknown) => unknown, ne: (e: unknown) => unknown) => Promise.resolve().then(proved).then(ano, ne),
  };
  return q;
}
vi.mock("./supabaseClient", () => {
  const klient = { from: dotaz };
  return { getSupabaseClient: () => klient, supabase: klient };
});
vi.mock("./reportError", () => ({ reportSilent: () => {}, reportError: () => {} }));

const { saveInventoryToDb, sloucSklad, slozStav, obnovRozdelane, pokusyUlozeni } = await import("./inventoryDb");
const { updateItems } = await import("./purchaseOrders");
type InventoryData = import("./inventoryDb").InventoryData;

const W = "11111111-1111-4111-8111-111111111111";
const W2 = "22222222-2222-4222-8222-222222222222";
const P = "33333333-3333-4333-8333-333333333333";
const sklady = (vychozi: string) => [W, W2].map((id) => ({ id, name: id === W ? "Hlavní" : "Druhý", isDefault: id === vychozi }));
const snimek = (kusu: number, vychozi = W) =>
  ({
    warehouses: sklady(vychozi),
    productCategories: [],
    products: [{ id: P, name: "Displej", modelIds: [], stock: kusu, stockByWarehouse: { [W]: kusu }, price: 0, createdAt: "2026-12-01" }],
  }) as unknown as InventoryData;
const zasoba = () => db.inventory_stock.find((r) => r.product_id === P && r.warehouse_id === W)?.quantity ?? 0;

beforeEach(() => {
  for (const k of Object.keys(db)) delete db[k];
  db.inventory_stock = [{ product_id: P, warehouse_id: W, service_id: "s1", quantity: 5 }];
  db.inventory_warehouses = [{ id: W, service_id: "s1", is_default: true }, { id: W2, service_id: "s1", is_default: false }];
  zapisy = [];
  ztratitOdpoved = "";
});

describe("počet kusů se zapisuje jako rozdíl", () => {
  it("slozStav", () => {
    expect([slozStav(6, 5, 5), slozStav(6, 5, 3), slozStav(0, 5, 3)]).toEqual([6, 4, 0]);
  });

  it("kolega mezitím odepsal dva kusy, „+“ je nevrátí", async () => {
    db.inventory_stock[0].quantity = 3;
    expect(await saveInventoryToDb("s1", snimek(6), snimek(5))).toEqual({});
    expect(zasoba()).toBe(4);
  });

  it("po ztracené odpovědi se rozdíl nepřičte podruhé", async () => {
    const pred = snimek(5);
    ztratitOdpoved = "inventory_stock";
    expect((await saveInventoryToDb("s1", snimek(6), pred)).error).toBeTruthy();
    expect(zasoba()).toBe(6);
    expect(await saveInventoryToDb("s1", snimek(6), pred)).toEqual({});
    expect(zasoba()).toBe(6);
    // Mezi pokusy přibyl další klik: přičte se jen ten.
    expect(await saveInventoryToDb("s1", snimek(7), pred)).toEqual({});
    expect(zasoba()).toBe(7);
  });

  it("uložení spadlo až po počtech a kolega mezitím odepsal kus", async () => {
    const pred = { ...snimek(5), warehouses: [...sklady(W), { id: "stary", name: "Starý" }] } as InventoryData;
    db.inventory_warehouses.push({ id: "stary", service_id: "s1" });
    ztratitOdpoved = "inventory_warehouses";
    expect((await saveInventoryToDb("s1", snimek(6), pred)).error).toBeTruthy();
    expect(zasoba()).toBe(6);
    db.inventory_stock[0].quantity = 4;
    expect(await saveInventoryToDb("s1", snimek(6), pred)).toEqual({});
    expect(zasoba()).toBe(4);
  });
});

describe("obnovení stránky uprostřed ukládání", () => {
  /** Stránka zmizí těsně po odeslání zápisu; v prohlížeči zůstane jen JSON. */
  const zmizelaStranka = async (chci: number, dalsiKlik = chci) => {
    const pred = snimek(5);
    let ulozeno = "";
    const uloz = () => { ulozeno = JSON.stringify({ data: snimek(dalsiKlik), zaklad: pred, pokusy: pokusyUlozeni(pred) }); };
    ztratitOdpoved = "inventory_stock";
    await saveInventoryToDb("s1", snimek(chci), pred, uloz);
    return JSON.parse(ulozeno) as Parameters<typeof obnovRozdelane>[0];
  };
  const kusu = (d: InventoryData) => d.products[0].stockByWarehouse?.[W] ?? 0;

  it("zapsaný kus se po načtení nepřičte podruhé", async () => {
    const r = await zmizelaStranka(6);
    expect(zasoba()).toBe(6);
    const nacteno = snimek(6);
    const spojeno = obnovRozdelane(r, nacteno);
    expect(kusu(spojeno)).toBe(6);
    expect(await saveInventoryToDb("s1", spojeno, nacteno)).toEqual({});
    expect(zasoba()).toBe(6);
  });

  it("další klik po odeslání se přičte jen jednou", async () => {
    expect(kusu(obnovRozdelane(await zmizelaStranka(6, 7), snimek(6)))).toBe(7);
  });

  it("odebraný kus se neodečte podruhé, ani když se dopsal na nulu", async () => {
    expect(kusu(obnovRozdelane(await zmizelaStranka(4), snimek(4)))).toBe(4);
    db.inventory_stock[0].quantity = 5;
    expect(kusu(obnovRozdelane(await zmizelaStranka(0), snimek(0)))).toBe(0);
  });

  it("zápis, který nedorazil, se dopíše; opožděný se nepřičte podruhé", async () => {
    const r = await zmizelaStranka(6);
    // Při načtení v databázi ještě nebyl.
    db.inventory_stock[0].quantity = 5;
    const nacteno = snimek(5);
    const spojeno = obnovRozdelane(r, nacteno);
    expect(kusu(spojeno)).toBe(6);
    // Dorazil těsně před dalším uložením.
    db.inventory_stock[0].quantity = 6;
    expect(await saveInventoryToDb("s1", spojeno, nacteno)).toEqual({});
    expect(zasoba()).toBe(6);
    // A když nedorazí vůbec, dopíše se.
    db.inventory_stock[0].quantity = 5;
    const znovu = snimek(5);
    expect(await saveInventoryToDb("s1", obnovRozdelane(r, znovu), znovu)).toEqual({});
    expect(zasoba()).toBe(6);
  });
});

it("rozdělaná změna se s kolegovou spojí po polích", () => {
  const s = (o: object) => { const d = snimek(5); Object.assign(d.products[0], o); return d; };
  const r = sloucSklad(s({ price: 100 }), s({ price: 100, name: "Displej OEM", stock: 6, stockByWarehouse: { [W]: 6 } }), s({ price: 250, stock: 3, stockByWarehouse: { [W]: 3 } }));
  expect(r.products[0]).toMatchObject({ name: "Displej OEM", price: 250, stock: 4, stockByWarehouse: { [W]: 4 } });
  // Kolega produkt smazal: nekřísí se.
  expect(sloucSklad(s({}), s({ price: 1 }), { ...s({}), products: [] }).products).toEqual([]);
});

it("výchozí sklad se nejdřív vezme starému, pak dá novému", async () => {
  expect(await saveInventoryToDb("s1", snimek(5, W2), snimek(5, W))).toEqual({});
  expect(zapisy.filter((z) => z.tabulka === "inventory_warehouses").map((z) => z.druh)).toEqual(["update", "upsert"]);
  expect(db.inventory_warehouses.filter((r) => r.is_default).map((r) => r.id)).toEqual([W2]);
});

describe("návrh objednávky", () => {
  const O = "44444444-4444-4444-8444-444444444444";
  const id = (n: number) => `5555555${n}-5555-4555-8555-555555555555`;
  const radek = (n: number, qty: number) => ({ id: id(n), order_id: O, product_id: P, ticket_id: null, qty, unit_price: null, received_qty: 0, created_at: `2026-12-0${n}` });
  const polozka = (n: number, qty: number) => ({ id: id(n), orderId: O, productId: P, ticketId: null, qty, unitPrice: null, receivedQty: 0, createdAt: `2026-12-0${n}` });
  beforeEach(() => {
    db.inventory_purchase_orders = [{ id: O, status: "draft" }];
    db.inventory_purchase_order_items = [radek(1, 1), radek(2, 1), radek(3, 2)];
  });

  it("řádek přidaný mezitím ze zakázky zůstane; smaže se jen to, co jsem odebral", async () => {
    const r = await updateItems(O, [polozka(1, 4)], [polozka(1, 1), polozka(2, 1)]);
    expect(r.error).toBeUndefined();
    expect(r.data.map((x) => [x.id, x.qty])).toEqual([[id(1), 4], [id(3), 2]]);
  });

  it("odeslaná objednávka se už nepřepíše", async () => {
    db.inventory_purchase_orders[0].status = "ordered";
    expect((await updateItems(O, [], [polozka(1, 1)])).error).toBeTruthy();
    expect(db.inventory_purchase_order_items).toHaveLength(3);
  });
});
