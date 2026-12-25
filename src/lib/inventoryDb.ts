/**
 * Inventory DB – načítání a ukládání kategorií produktů a produktů do Supabase.
 */

import { sloucData } from "./sloucitSnimky";
import { fetchAllPages } from "./fetchAllPages";
import { getSupabaseClient } from "./supabaseClient";

export type ProductCategory = {
  id: string;
  name: string;
  modelIds: string[];
  createdAt: string;
  /** Posílat do veřejného API? Výchozí true; skrytí je výjimka. */
  publicVisible?: boolean;
};

export type Warehouse = {
  id: string;
  name: string;
  /** Kam míří automatický odpis a zápis přes API, když se neřekne jinak. */
  isDefault: boolean;
  /** Počítat do dostupnosti ve veřejném ceníku a API? */
  publicVisible: boolean;
  /** Pobočka, ke které sklad patří (null = bez pobočky / starší záznam). */
  branchId?: string | null;
  createdAt: string;
};

export type Product = {
  id: string;
  name: string;
  modelIds: string[];
  categoryId?: string;
  /**
   * Součet přes všechny sklady. Odvozený – v databázi ho drží trigger,
   * tady se dopočítává ze `stockByWarehouse`, ať je UI okamžité.
   * Zapisovat se do něj nedá, měň `stockByWarehouse`.
   */
  stock: number;
  /** Kolik kusů leží ve kterém skladu. Klíč je id skladu. */
  stockByWarehouse: Record<string, number>;
  price: number;
  /** Nákupní cena. Nepovinná – do veřejného API jde jen když si to servis zapne. */
  purchasePrice?: number | null;
  /**
   * Minimální zásoba – pod ní je produkt „pod minimem“ a navrhuje se
   * k objednání. `null`/nevyplněno = výchozích {@link VYCHOZI_MIN_ZASOBA}.
   */
  minStock?: number | null;
  /** Dodavatel (inventory_suppliers.id), od kterého se díl objednává. */
  supplierId?: string | null;
  /** Kód dílu u dodavatele – jde do textu objednávky. */
  supplierSku?: string | null;
  /** EAN / čárový kód výrobce. Hledá se podle něj a čtečka podle něj díl najde. */
  barcode?: string | null;
  sku?: string;
  description?: string;
  imageUrl?: string;
  repairIds?: string[];
  createdAt: string;
  /** Posílat do veřejného API? Výchozí true; skrytí je výjimka. */
  publicVisible?: boolean;
};

/** Minimální zásoba, když produkt nemá vlastní. */
export const VYCHOZI_MIN_ZASOBA = 5;

/** Minimální zásoba produktu – vlastní, nebo výchozí. */
export function minimalniZasoba(p: { minStock?: number | null }): number {
  const m = p.minStock;
  return m === null || m === undefined || !Number.isFinite(m) || m < 0 ? VYCHOZI_MIN_ZASOBA : Math.round(m);
}

/**
 * Sloupce produktu, které starší server nemusí mít. Čtení i zápis se při
 * chybě „column … does not exist“ zopakují bez nich.
 */
const NOVE_SLOUPCE_PRODUKTU = ["min_stock", "supplier_id", "supplier_sku", "barcode"] as const;
/**
 * Nejnovější sloupce (migrace 20270111100000). Při jejich absenci se nejdřív
 * zkouší vynechat jen je – kdyby se rovnou vynechaly všechny nové, zápis by
 * na serveru, který min_stock už má, přepsal minimální zásobu na null.
 */
const NEJNOVEJSI_SLOUPCE_PRODUKTU = ["barcode"] as const;

function jeChybaChybejicihoSloupce(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  if (err.code === "42703" || err.code === "PGRST204") return true;
  const m = (err.message ?? "").toLowerCase();
  return m.includes("does not exist") || m.includes("schema cache") || m.includes("could not find the");
}

/** Řádky produktu bez sloupců, které starý server nezná. */
function bezSloupcu<T extends Record<string, unknown>>(rows: T[], sloupce: readonly string[]): Partial<T>[] {
  return rows.map((r) => {
    const kopie: Record<string, unknown> = { ...r };
    for (const s of sloupce) delete kopie[s];
    return kopie as Partial<T>;
  });
}

/**
 * Upsert produktů, který na starém serveru zopakuje zápis bez nových
 * sloupců. Bez toho by po nasazení klienta před migrací přestal jít uložit
 * celý sklad.
 */
async function upsertProduktu(supabase: any, rows: ReturnType<typeof radekProduktu>[]): Promise<{ message: string } | null> {
  const prvni = await supabase.from("inventory_products").upsert(rows, { onConflict: "id" });
  if (!prvni.error) return null;
  if (!jeChybaChybejicihoSloupce(prvni.error)) return prvni.error;
  const druhy = await supabase.from("inventory_products").upsert(bezSloupcu(rows, NEJNOVEJSI_SLOUPCE_PRODUKTU), { onConflict: "id" });
  if (!druhy.error) return null;
  if (!jeChybaChybejicihoSloupce(druhy.error)) return druhy.error;
  const treti = await supabase.from("inventory_products").upsert(bezSloupcu(rows, NOVE_SLOUPCE_PRODUKTU), { onConflict: "id" });
  return treti.error ?? null;
}

const ZAKLADNI_SLOUPCE_PRODUKTU = "id, name, price, purchase_price, sku, description, image_url, category_id, model_ids, repair_ids, created_at, public_visible";

/**
 * Select produktů: nejdřív s novými sloupci, při jejich absenci bez nich.
 *
 * Stránkuje se: PostgREST vrátí nejvýš `max_rows` (1000) řádků a **mlčí o tom**.
 * Servis s tisícem a jednou položkou by o tu poslední přišel – a nepoznal by to.
 * Řadí se navíc podle `id`, protože `order_index` ani `created_at` nejsou
 * jedinečné a bez jednoznačného pořadí by se řádky mezi stránkami opakovaly.
 */
async function vybratProdukty(supabase: any, serviceId: string) {
  const dotaz = (sloupce: string) =>
    fetchAllPages<any>((od, doo) =>
      supabase
        .from("inventory_products")
        .select(sloupce)
        .eq("service_id", serviceId)
        .order("order_index")
        .order("created_at")
        .order("id")
        .range(od, doo),
    );
  const prvni = await dotaz(`${ZAKLADNI_SLOUPCE_PRODUKTU}, ${NOVE_SLOUPCE_PRODUKTU.join(", ")}`);
  if (!prvni.error || !jeChybaChybejicihoSloupce(prvni.error)) return prvni;
  const bezNejnovejsich = NOVE_SLOUPCE_PRODUKTU.filter((s) => !(NEJNOVEJSI_SLOUPCE_PRODUKTU as readonly string[]).includes(s));
  const druhy = await dotaz(`${ZAKLADNI_SLOUPCE_PRODUKTU}, ${bezNejnovejsich.join(", ")}`);
  if (!druhy.error || !jeChybaChybejicihoSloupce(druhy.error)) return druhy;
  return dotaz(ZAKLADNI_SLOUPCE_PRODUKTU);
}

export type InventoryData = {
  productCategories: ProductCategory[];
  products: Product[];
  /** Servis má vždy aspoň jeden sklad – hlídá to databáze. */
  warehouses: Warehouse[];
};

/**
 * Převod staršího tvaru (jedno číslo `stock`) na stavy po skladech.
 *
 * Používá se na hranici, kde do aplikace vstupují data z localStorage nebo
 * z klienta, který o skladech ještě neví. Bez znalosti skladu se množství
 * zahodit nesmí, proto padá do výchozího skladu.
 */
export function stavyZeStarehoTvaru(
  p: { stock?: number; stockByWarehouse?: Record<string, number> },
  vychoziSkladId: string | null,
): Record<string, number> {
  if (p.stockByWarehouse && Object.keys(p.stockByWarehouse).length > 0) return p.stockByWarehouse;
  const ks = Math.max(0, Math.round(p.stock ?? 0));
  if (ks === 0 || !vychoziSkladId) return {};
  return { [vychoziSkladId]: ks };
}

/** Id výchozího skladu, jinak prvního v pořadí. `null`, když servis nemá žádný. */
export function vychoziSklad(warehouses: Warehouse[]): string | null {
  return warehouses.find((w) => w.isDefault)?.id ?? warehouses[0]?.id ?? null;
}

/** Součet přes sklady. Jediné místo, kde se `stock` počítá. */
export function celkemKusu(stockByWarehouse: Record<string, number>): number {
  return Object.values(stockByWarehouse).reduce((a, b) => a + (b || 0), 0);
}

function mapWarehouseRow(r: {
  id: string;
  name: string;
  is_default: boolean;
  public_visible: boolean;
  branch_id?: string | null;
  created_at: string;
}): Warehouse {
  return {
    id: r.id,
    name: r.name,
    isDefault: r.is_default === true,
    publicVisible: r.public_visible !== false,
    branchId: typeof r.branch_id === "string" ? r.branch_id : null,
    createdAt: r.created_at,
  };
}

function mapProductCategoryRow(r: {
  id: string;
  name: string;
  model_ids: unknown;
  created_at: string;
  public_visible?: boolean;
}): ProductCategory {
  const modelIds = Array.isArray(r.model_ids) ? (r.model_ids as string[]) : [];
  return {
    id: r.id,
    name: r.name,
    modelIds,
    createdAt: r.created_at,
    publicVisible: r.public_visible !== false,
  };
}

function mapProductRow(r: {
  id: string;
  name: string;
  stock: number;
  price: number;
  purchase_price?: number | string | null;
  sku: string | null;
  description: string | null;
  image_url: string | null;
  category_id: string | null;
  model_ids: unknown;
  repair_ids: unknown;
  created_at: string;
  public_visible?: boolean;
  min_stock?: number | string | null;
  supplier_id?: string | null;
  supplier_sku?: string | null;
  barcode?: string | null;
}, stavy: Record<string, number>): Product {
  const modelIds = Array.isArray(r.model_ids) ? (r.model_ids as string[]) : [];
  const repairIds = Array.isArray(r.repair_ids) ? (r.repair_ids as string[]) : undefined;
  return {
    id: r.id,
    name: r.name,
    modelIds,
    categoryId: r.category_id ?? undefined,
    stock: celkemKusu(stavy),
    stockByWarehouse: stavy,
    price: Number(r.price),
    purchasePrice: r.purchase_price === null || r.purchase_price === undefined ? null : Number(r.purchase_price),
    minStock: r.min_stock === null || r.min_stock === undefined ? null : Number(r.min_stock),
    supplierId: r.supplier_id ?? null,
    supplierSku: r.supplier_sku ?? null,
    barcode: r.barcode ?? null,
    sku: r.sku ?? undefined,
    description: r.description ?? undefined,
    imageUrl: r.image_url ?? undefined,
    repairIds: repairIds && repairIds.length > 0 ? repairIds : undefined,
    createdAt: r.created_at,
    publicVisible: r.public_visible !== false,
  };
}

export type LoadInventoryResult = { data: InventoryData; error?: string };

/** Načte data skladu z databáze pro daný servis. Při chybě vrací { data: prázdné, error } – nekračuj stav prázdnými daty. */
export async function loadInventoryFromDb(serviceId: string | null): Promise<LoadInventoryResult> {
  const supabase = getSupabaseClient();
  if (!supabase || !serviceId) {
    return { data: { productCategories: [], products: [], warehouses: [] } };
  }

  // Čtyři nezávislé dotazy. Dřív se čekalo na každý zvlášť, takže se sčítaly
  // čtyři cesty na server; souběžně se platí jen ta nejdelší z nich.
  const [categoriesRes, productsRes, warehousesRes, stockRes] = await Promise.all([
    (supabase.from("inventory_product_categories") as any).select("id, name, model_ids, created_at, public_visible").eq("service_id", serviceId).order("order_index").order("created_at"),
    vybratProdukty(supabase, serviceId),
    (supabase.from("inventory_warehouses") as any).select("id, name, is_default, public_visible, branch_id, created_at").eq("service_id", serviceId).order("order_index").order("created_at"),
    // Stavy zásob taky stránkovat – u tisíce produktů ve dvou skladech je řádků
    // dvakrát tolik a přes tisícovku se odpověď tiše ořízne.
    fetchAllPages<{ product_id: string; warehouse_id: string; quantity: number }>((od, doo) =>
      (supabase.from("inventory_stock") as any)
        .select("product_id, warehouse_id, quantity")
        .eq("service_id", serviceId)
        .order("product_id")
        .order("warehouse_id")
        .range(od, doo),
    ),
  ]);

  if (categoriesRes.error || productsRes.error || warehousesRes.error || stockRes.error) {
    const err = categoriesRes.error || productsRes.error || warehousesRes.error || stockRes.error;
    if (typeof console !== "undefined" && console.warn) {
      console.warn("[inventoryDb] Load failed (síť/DB):", err?.message ?? err);
    }
    return { data: { productCategories: [], products: [], warehouses: [] }, error: (err as { message?: string })?.message ?? "Load failed" };
  }

  // Stavy nejdřív seskupit podle produktu, ať se nad každým produktem
  // neprochází celé pole.
  const stavyPodleProduktu = new Map<string, Record<string, number>>();
  for (const r of (stockRes.data ?? []) as { product_id: string; warehouse_id: string; quantity: number }[]) {
    const m = stavyPodleProduktu.get(r.product_id) ?? {};
    m[r.warehouse_id] = Number(r.quantity);
    stavyPodleProduktu.set(r.product_id, m);
  }

  return {
    data: {
      productCategories: (categoriesRes.data ?? []).map(mapProductCategoryRow),
      products: (productsRes.data ?? []).map((r: { id: string }) =>
        mapProductRow(r as never, stavyPodleProduktu.get(r.id) ?? {})
      ),
      warehouses: (warehousesRes.data ?? []).map(mapWarehouseRow),
    },
  };
}

/** Co se z produktu a kategorie posílá do databáze. Exportované kvůli testům. */
export function radekKategorie(c: ProductCategory, serviceId: string, i: number) {
  return {
    id: c.id,
    service_id: serviceId,
    name: c.name,
    model_ids: c.modelIds ?? [],
    public_visible: c.publicVisible !== false,
    order_index: i,
    created_at: c.createdAt,
  };
}

export function radekProduktu(p: Product, serviceId: string, i: number) {
  return {
    id: p.id,
    service_id: serviceId,
    name: p.name,
    // `stock` se schválně neposílá: v databázi je odvozený z inventory_stock
    // a trigger by zápis stejně přepsal. Množství jde přes `radekStavu`.
    price: p.price,
    purchase_price: p.purchasePrice ?? null,
    min_stock: p.minStock ?? null,
    supplier_id: p.supplierId ?? null,
    supplier_sku: p.supplierSku?.trim() || null,
    barcode: p.barcode?.trim() || null,
    sku: p.sku ?? null,
    description: p.description ?? null,
    image_url: p.imageUrl ?? null,
    category_id: p.categoryId ?? null,
    model_ids: p.modelIds ?? [],
    repair_ids: p.repairIds ?? [],
    public_visible: p.publicVisible !== false,
    order_index: i,
    created_at: p.createdAt,
  };
}

export function radekSkladu(w: Warehouse, serviceId: string, i: number) {
  return {
    id: w.id,
    service_id: serviceId,
    name: w.name,
    is_default: w.isDefault === true,
    public_visible: w.publicVisible !== false,
    // undefined = sloupec se při upsertu nedotkne (DB doplní výchozí pobočku u nového skladu).
    ...(w.branchId !== undefined ? { branch_id: w.branchId } : {}),
    order_index: i,
    created_at: w.createdAt,
  };
}

export function radekStavu(productId: string, warehouseId: string, serviceId: string, quantity: number) {
  return {
    product_id: productId,
    warehouse_id: warehouseId,
    service_id: serviceId,
    quantity: Math.max(0, Math.round(quantity)),
  };
}

/** Všechny nenulové stavy napříč produkty, jako ploché řádky. */
function stavyProduktu(data: InventoryData, serviceId: string) {
  const out: ReturnType<typeof radekStavu>[] = [];
  for (const p of data.products) {
    for (const [warehouseId, qty] of Object.entries(p.stockByWarehouse ?? {})) {
      if (qty > 0) out.push(radekStavu(p.id, warehouseId, serviceId, qty));
    }
  }
  return out;
}

/**
 * Co se má poslat do databáze, když známe stav, který tenhle klient
 * naposledy viděl. Bez Deno/Supabase API, aby to šlo testovat.
 */
export function rozdilSkladu(data: InventoryData, predchozi: InventoryData, serviceId: string) {
  const otisk = (x: unknown) => JSON.stringify(x);
  const categoryIds = new Set(data.productCategories.map((c) => c.id));
  const productIds = new Set(data.products.map((p) => p.id));

  const warehouseIds = new Set(data.warehouses.map((w) => w.id));

  const drivKategorie = new Map(predchozi.productCategories.map((c, i) => [c.id, otisk(radekKategorie(c, serviceId, i))]));
  const drivProdukty = new Map(predchozi.products.map((p, i) => [p.id, otisk(radekProduktu(p, serviceId, i))]));
  const drivSklady = new Map(predchozi.warehouses.map((w, i) => [w.id, otisk(radekSkladu(w, serviceId, i))]));

  // Stavy se porovnávají po dvojici produkt+sklad. Nula se neukládá jako řádek,
  // takže „poslední kus odepsán“ znamená smazat řádek, ne uložit 0.
  const klic = (r: { product_id: string; warehouse_id: string }) => `${r.product_id}|${r.warehouse_id}`;
  const noveStavy = stavyProduktu(data, serviceId);
  const drivStavy = new Map(stavyProduktu(predchozi, serviceId).map((r) => [klic(r), otisk(r)]));
  const noveKlice = new Set(noveStavy.map(klic));

  return {
    kategorieKeZmene: data.productCategories
      .map((c, i) => radekKategorie(c, serviceId, i))
      .filter((r) => drivKategorie.get(r.id) !== otisk(r)),
    produktyKeZmene: data.products
      .map((p, i) => radekProduktu(p, serviceId, i))
      .filter((r) => drivProdukty.get(r.id) !== otisk(r)),
    // Mažeme jen to, co tenhle klient sám odebral – ne všechno, co zrovna
    // nemá v paměti.
    kategorieKeSmazani: predchozi.productCategories.map((c) => c.id).filter((id) => !categoryIds.has(id)),
    produktyKeSmazani: predchozi.products.map((p) => p.id).filter((id) => !productIds.has(id)),
    skladyKeZmene: data.warehouses
      .map((w, i) => radekSkladu(w, serviceId, i))
      .filter((r) => drivSklady.get(r.id) !== otisk(r)),
    skladyKeSmazani: predchozi.warehouses.map((w) => w.id).filter((id) => !warehouseIds.has(id)),
    stavyKeZmene: noveStavy.filter((r) => drivStavy.get(klic(r)) !== otisk(r)),
    stavyKeSmazani: [...drivStavy.keys()]
      .filter((k) => !noveKlice.has(k))
      .map((k) => {
        const [product_id, warehouse_id] = k.split("|");
        return { product_id, warehouse_id };
      })
      // Řádky smazaných produktů a skladů zmizí kaskádou samy.
      .filter((r) => productIds.has(r.product_id) && warehouseIds.has(r.warehouse_id)),
  };
}

/** Můj rozdíl (`chci` − `videl`) přičtený k tomu, co je v databázi teď; nikdy pod nulu. */
export function slozStav(chci: number, videl: number, vDb: number): number {
  return Math.max(0, vDb + (chci - videl));
}

/**
 * Rozdělané změny skladu přenesené na čerstvá data z databáze. Produkt, na
 * který sáhl kolega i já, se spojí po polích: moje je jen to, co jsem změnil,
 * a u kusů jen můj rozdíl. Dřív vyhrál celý můj řádek a vrátil kolegovu cenu
 * i kus odepsaný na zakázku.
 */
export function sloucSklad(zaklad: InventoryData, moje: InventoryData, jejich: InventoryData): InventoryData {
  const vysledek = sloucData(zaklad as unknown as Record<string, unknown>, moje as unknown as Record<string, unknown>, jejich as unknown as Record<string, unknown>) as unknown as InventoryData;
  const podleId = (d: InventoryData) => new Map(d.products.map((p) => [p.id, p]));
  const [z, m, j] = [podleId(zaklad), podleId(moje), podleId(jejich)];
  return {
    ...vysledek,
    products: vysledek.products.map((p) => {
      const [pz, pm, pj] = [z.get(p.id), m.get(p.id), j.get(p.id)];
      if (!pz || !pm || !pj || p === pj) return p;
      const spojeny: Record<string, unknown> = { ...pj };
      const [rz, rm] = [pz, pm] as unknown as Record<string, unknown>[];
      for (const pole of new Set([...Object.keys(rz), ...Object.keys(rm)])) {
        if (JSON.stringify(rz[pole]) !== JSON.stringify(rm[pole])) spojeny[pole] = rm[pole];
      }
      const kusy: Record<string, number> = {};
      const [kz, km, kj] = [pz.stockByWarehouse ?? {}, pm.stockByWarehouse ?? {}, pj.stockByWarehouse ?? {}];
      for (const w of new Set([...Object.keys(kz), ...Object.keys(km), ...Object.keys(kj)])) {
        const n = slozStav(km[w] ?? 0, kz[w] ?? 0, kj[w] ?? 0);
        if (n > 0) kusy[w] = n;
      }
      // Produkt bez rozpisu po skladech (starý tvar) drží jen celkové číslo.
      const maRozpis = !!(pz.stockByWarehouse || pm.stockByWarehouse || pj.stockByWarehouse);
      return {
        ...(spojeny as unknown as typeof p),
        ...(maRozpis ? { stockByWarehouse: kusy } : {}),
        stock: maRozpis ? Object.values(kusy).reduce((a, b) => a + b, 0) : slozStav(pm.stock, pz.stock, pj.stock),
      };
    }),
  };
}

/**
 * Co už se od daného snímku zapisovalo. Když uložení spadne až po zápisu počtů
 * (nebo se jen ztratí odpověď), opakuje se proti témuž snímku – bez téhle
 * paměti by se rozdíl přičetl podruhé.
 */
/** zaklad: počet, od kterého se rozdíl ještě nezapsal; chci/cil: poslední pokus. */
export type PokusStavu = { zaklad: number; chci: number; cil: number };
const pokusyStavu = new WeakMap<InventoryData, Map<string, PokusStavu>>();

/** Pokusy o zápis počtů od daného snímku – k uložení vedle rozdělaných změn. */
export function pokusyUlozeni(snimek: InventoryData): Record<string, PokusStavu> {
  return Object.fromEntries(pokusyStavu.get(snimek) ?? []);
}

/**
 * Rozdělané změny (po obnovení stránky nebo při změně od kolegy) přenesené na
 * čerstvá data. Zápis počtů mohl doběhnout, i když se o tom stránka už
 * nedozvěděla: je-li v databázi přesně to, co se zapisovalo, rozdíl tam už je
 * a podruhé se nepřičte. Pokud ještě dorazí později, pozná to uložení podle
 * pokusů předaných novému snímku.
 */
export function obnovRozdelane(
  rozdelano: { data: InventoryData; zaklad: InventoryData; pokusy?: Record<string, PokusStavu> },
  zDb: InventoryData,
): InventoryData {
  const pokusy = rozdelano.pokusy ?? {};
  if (Object.keys(pokusy).length === 0) return sloucSklad(rozdelano.zaklad, rozdelano.data, zDb);
  const vDb = new Map(zDb.products.map((p) => [p.id, p.stockByWarehouse ?? {}]));
  const zaklad: InventoryData = {
    ...rozdelano.zaklad,
    products: rozdelano.zaklad.products.map((p) => {
      const kusy = { ...p.stockByWarehouse };
      let zmena = false;
      for (const [klic, pokus] of Object.entries(pokusy)) {
        const [produkt, sklad] = klic.split("|");
        if (produkt !== p.id) continue;
        kusy[sklad] = (vDb.get(p.id)?.[sklad] ?? 0) === pokus.cil ? pokus.chci : pokus.zaklad;
        zmena = true;
      }
      return zmena ? { ...p, stockByWarehouse: kusy, stock: Object.values(kusy).reduce((a, b) => a + b, 0) } : p;
    }),
  };
  const spojeno = sloucSklad(zaklad, rozdelano.data, zDb);
  const vysledek = new Map(spojeno.products.map((p) => [p.id, p.stockByWarehouse ?? {}]));
  const cekajici = pokusyStavu.get(zDb) ?? new Map<string, PokusStavu>();
  for (const [klic, pokus] of Object.entries(pokusy)) {
    const [produkt, sklad] = klic.split("|");
    const ted = vDb.get(produkt)?.[sklad] ?? 0;
    // Potvrzený nebo už viditelný zápis nemá co dorazit.
    if (ted === pokus.cil || pokus.zaklad === pokus.chci) continue;
    // Od toho, co se zapisovalo, se mohlo ještě kliknout: rozdíl zůstane.
    const novejsi = (rozdelano.data.products.find((p) => p.id === produkt)?.stockByWarehouse?.[sklad] ?? 0) - pokus.chci;
    cekajici.set(klic, { zaklad: ted, chci: (vysledek.get(produkt)?.[sklad] ?? 0) - novejsi, cil: pokus.cil });
  }
  if (cekajici.size > 0) pokusyStavu.set(zDb, cekajici);
  return spojeno;
}

/**
 * Uloží data skladu do databáze.
 *
 * `predchozi` je stav, který tenhle klient naposledy úspěšně uložil nebo
 * načetl. Když ho dostane, zapisuje se jen rozdíl – řádky, které se od té
 * doby změnily nebo přibyly, a mažou se jen ty, které tenhle klient sám
 * odebral.
 *
 * Bez toho posílal každý klient celý sklad. Kdo měl data načtená před
 * cizí úpravou, přepsal ji svou starší kopií – u obrázků doslova na
 * `image_url: null`, protože se posílají všechny sloupce všech řádků.
 * A mazání „co není v mých datech“ odstranilo i produkty, které mezitím
 * přidal někdo jiný.
 */
async function ulozitStavy(
  supabase: any,
  keZmene: { product_id: string; warehouse_id: string; service_id: string; quantity: number }[],
  keSmazani: { product_id: string; warehouse_id: string }[],
  /** Co klient viděl naposledy; bez toho se zapisují počty tak, jak jsou. */
  drive?: InventoryData,
  serviceId = "",
  /** Těsně před zápisem: co se zapíše, ať se to dá poznat i po obnovení stránky. */
  predZapisem?: () => void,
): Promise<string | undefined> {
  /* Zapisuje se rozdíl proti tomu, co je v databázi teď, ne počet z obrazovky.
     Když kolega mezitím odepsal kus na zakázku, klik na „+“ ho jinak vrátil. */
  const pokusy: Map<string, PokusStavu> = (drive && pokusyStavu.get(drive)) || new Map();
  const potvrd = (r: { product_id: string; warehouse_id: string }) => {
    const p = pokusy.get(`${r.product_id}|${r.warehouse_id}`);
    if (p) p.zaklad = p.chci;
  };
  if (drive) {
    pokusyStavu.set(drive, pokusy);
    const klic = (r: { product_id: string; warehouse_id: string }) => `${r.product_id}|${r.warehouse_id}`;
    const videl = new Map(stavyProduktu(drive, serviceId).map((r) => [klic(r), r.quantity]));
    const produkty = [...new Set([...keZmene, ...keSmazani].map((r) => r.product_id))];
    const vDb = new Map<string, number>();
    for (let i = 0; i < produkty.length; i += 100) {
      const { data, error } = await supabase
        .from("inventory_stock").select("product_id, warehouse_id, quantity").in("product_id", produkty.slice(i, i + 100)).limit(1000);
      if (error) return error.message;
      for (const r of data ?? []) vDb.set(klic(r), Number(r.quantity) || 0);
    }
    const chci = [...keZmene, ...keSmazani.map((r) => ({ ...r, service_id: serviceId, quantity: 0 }))]
      .map((r) => {
        const ted = vDb.get(klic(r)) ?? 0;
        const minule = pokusy.get(klic(r));
        const zaklad = !minule ? videl.get(klic(r)) ?? 0 : minule.cil === ted ? minule.chci : minule.zaklad;
        const cil = slozStav(r.quantity, zaklad, ted);
        pokusy.set(klic(r), { zaklad, chci: r.quantity, cil });
        return { ...r, quantity: cil };
      });
    keZmene = chci.filter((r) => r.quantity > 0);
    keSmazani = chci.filter((r) => r.quantity === 0);
    if (chci.length > 0) predZapisem?.();
  }
  if (keZmene.length > 0) {
    const { error } = await supabase
      .from("inventory_stock")
      .upsert(keZmene, { onConflict: "product_id,warehouse_id" });
    if (error) return error.message;
    keZmene.forEach(potvrd);
  }
  // Nulové stavy se neukládají – řádek se maže. Po jednom, protože složený
  // klíč nejde vyjádřit jedním `in()`.
  for (const r of keSmazani) {
    const { error } = await supabase
      .from("inventory_stock")
      .delete()
      .eq("product_id", r.product_id)
      .eq("warehouse_id", r.warehouse_id);
    if (error) return error.message;
    potvrd(r);
  }
  return undefined;
}

export async function saveInventoryToDb(
  serviceId: string | null,
  data: InventoryData,
  predchozi?: InventoryData,
  predZapisem?: () => void,
): Promise<{ error?: string }> {
  const supabase = getSupabaseClient();
  if (!supabase || !serviceId) {
    return { error: "No Supabase or serviceId" };
  }

  const categoryIds = new Set(data.productCategories.map((c) => c.id));
  const productIds = new Set(data.products.map((p) => p.id));

  if (predchozi) {
    const {
      kategorieKeZmene, produktyKeZmene, kategorieKeSmazani, produktyKeSmazani,
      skladyKeZmene, skladyKeSmazani, stavyKeZmene, stavyKeSmazani,
    } = rozdilSkladu(data, predchozi, serviceId);

    // Nezdařené mazání se musí ohlásit – jinak se smazaný díl po obnovení tiše vrátil.
    if (produktyKeSmazani.length > 0) {
      const { error } = await (supabase.from("inventory_products") as any).delete().in("id", produktyKeSmazani);
      if (error) return { error: error.message };
    }
    if (kategorieKeSmazani.length > 0) {
      const { error } = await (supabase.from("inventory_product_categories") as any).delete().in("id", kategorieKeSmazani);
      if (error) return { error: error.message };
    }
    // Sklady musí být v databázi dřív než stavy, které na ně ukazují.
    // Výchozí smí být v databázi jen jeden: ostatním se příznak nejdřív vezme.
    const novyVychozi = skladyKeZmene.find((w) => w.is_default);
    if (novyVychozi) {
      const { error } = await (supabase.from("inventory_warehouses") as any)
        .update({ is_default: false }).eq("service_id", serviceId).eq("is_default", true).neq("id", novyVychozi.id);
      if (error) return { error: error.message };
    }
    if (skladyKeZmene.length > 0) {
      const { error } = await (supabase.from("inventory_warehouses") as any).upsert(skladyKeZmene, { onConflict: "id" });
      if (error) return { error: error.message };
    }
    if (kategorieKeZmene.length > 0) {
      const { error } = await (supabase.from("inventory_product_categories") as any).upsert(kategorieKeZmene, { onConflict: "id" });
      if (error) return { error: error.message };
    }
    if (produktyKeZmene.length > 0) {
      const error = await upsertProduktu(supabase, produktyKeZmene);
      if (error) return { error: error.message };
    }
    const chyba = await ulozitStavy(supabase, stavyKeZmene, stavyKeSmazani, predchozi, serviceId, predZapisem);
    if (chyba) return { error: chyba };
    // Sklad se maže až nakonec – databáze nepustí smazat poslední.
    if (skladyKeSmazani.length > 0) {
      const { error } = await (supabase.from("inventory_warehouses") as any).delete().in("id", skladyKeSmazani);
      if (error) return { error: error.message };
    }
    return {};
  }

  // Bez známého předchozího stavu (první uložení po sloučení s localStorage)
  // se zapisuje všechno, jako dřív.

  // Sklady napřed – stavy i produkty se o ně opírají.
  if (data.warehouses.length > 0) {
    const { error } = await (supabase.from("inventory_warehouses") as any)
      .upsert(data.warehouses.map((w, i) => radekSkladu(w, serviceId, i)), { onConflict: "id" });
    if (error) {
      if (typeof console !== "undefined" && console.warn) console.warn("[inventoryDb] Upsert warehouses:", error.message);
      return { error: error.message };
    }
  }

  // Smazat odstraněné produkty (jedno volání místo N).
  // Chyba se hlásí volajícímu: kdyby se spolkla, aplikace by ohlásila
  // uložení, položka by po načtení znovu naskočila a nikdo by nevěděl proč.
  const { data: existingProducts, error: chybaCteniProduktu } = await fetchAllPages<{ id: string }>((od, po) =>
    (supabase.from("inventory_products") as any).select("id").eq("service_id", serviceId).order("id").range(od, po));
  if (chybaCteniProduktu) return { error: (chybaCteniProduktu as { message?: string }).message ?? "" };
  const toDeleteProductIds = (existingProducts ?? []).map((p: { id: string }) => p.id).filter((id: string) => !productIds.has(id));
  if (toDeleteProductIds.length > 0) {
    const { error } = await (supabase.from("inventory_products") as any).delete().in("id", toDeleteProductIds);
    if (error) return { error: error.message };
  }

  // Smazat odstraněné kategorie (jedno volání místo N)
  const { data: existingCategories, error: chybaCteniKategorii } = await (supabase.from("inventory_product_categories") as any).select("id").eq("service_id", serviceId);
  if (chybaCteniKategorii) return { error: chybaCteniKategorii.message };
  const toDeleteCategoryIds = (existingCategories ?? []).map((c: { id: string }) => c.id).filter((id: string) => !categoryIds.has(id));
  if (toDeleteCategoryIds.length > 0) {
    const { error } = await (supabase.from("inventory_product_categories") as any).delete().in("id", toDeleteCategoryIds);
    if (error) return { error: error.message };
  }

  // Upsert categories
  if (data.productCategories.length > 0) {
    const rows = data.productCategories.map((c, i) => ({
      id: c.id,
      service_id: serviceId,
      name: c.name,
      model_ids: c.modelIds ?? [],
      public_visible: c.publicVisible !== false,
      order_index: i,
      created_at: c.createdAt,
    }));
    const { error } = await (supabase.from("inventory_product_categories") as any).upsert(rows, { onConflict: "id" });
    if (error) {
      if (typeof console !== "undefined" && console.warn) console.warn("[inventoryDb] Upsert categories:", error.message);
      return { error: error.message };
    }
  }

  // Upsert products
  if (data.products.length > 0) {
    const rows = data.products.map((p, i) => radekProduktu(p, serviceId, i));
    const error = await upsertProduktu(supabase, rows);
    if (error) {
      if (typeof console !== "undefined" && console.warn) console.warn("[inventoryDb] Upsert products:", error.message);
      return { error: error.message };
    }
  }

  // Stavy po skladech. Nulový stav nesmí v databázi zůstat, jinak by odepsaný
  // kus po přenačtení „obživl“.
  const stavy = stavyProduktu(data, serviceId);
  const chybaStavu = await ulozitStavy(supabase, stavy, []);
  if (chybaStavu) return { error: chybaStavu };
  const drzeneKlice = new Set(stavy.map((r) => `${r.product_id}|${r.warehouse_id}`));
  const existujiciStavy: { product_id: string; warehouse_id: string }[] = [];
  for (let od = 0; ; od += 1000) {
    const { data: cast, error: chybaCteni } = await (supabase.from("inventory_stock") as any)
      .select("product_id, warehouse_id").eq("service_id", serviceId)
      .order("product_id").order("warehouse_id").range(od, od + 999);
    // Bez seznamu by vynulované kusy v databázi zůstaly a po načtení „obživly“.
    if (chybaCteni) return { error: chybaCteni.message };
    existujiciStavy.push(...(cast ?? []));
    if ((cast ?? []).length < 1000) break;
  }
  /* Mazat jen u produktů a skladů, které tenhle klient opravdu drží. Kdyby se
     maglo „všechno, co nemám v datech“, přišel by o zásobu produkt, který mezitím
     přidal někdo jiný – přesně tak dnes zmizel celý sklad. */
  const znameProdukty = new Set(data.products.map((p) => p.id));
  const znameSklady = new Set(data.warehouses.map((w) => w.id));
  const kSmazani = existujiciStavy
    .filter((r) => znameProdukty.has(r.product_id) && znameSklady.has(r.warehouse_id))
    .filter((r) => !drzeneKlice.has(`${r.product_id}|${r.warehouse_id}`));
  const chybaMazani = await ulozitStavy(supabase, [], kSmazani);
  if (chybaMazani) return { error: chybaMazani };

  return {};
}
