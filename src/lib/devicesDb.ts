/**
 * Devices DB – načítání a ukládání značek, kategorií, modelů a oprav do Supabase.
 */

import { fetchAllPages } from "./fetchAllPages";
import { sloucData } from "./sloucitSnimky";
import { getSupabaseClient } from "./supabaseClient";
import { tr, trD, trText } from "../i18n/preklad";

export type Brand = {
  id: string;
  name: string;
  createdAt: string;
  /** Posílat do veřejného API? Výchozí true; skrytí je výjimka. */
  publicVisible?: boolean;
};

export type Category = {
  id: string;
  brandId: string;
  name: string;
  createdAt: string;
  /** Posílat do veřejného API? Výchozí true; skrytí je výjimka. */
  publicVisible?: boolean;
};

export type DeviceModel = {
  id: string;
  categoryId: string;
  name: string;
  createdAt: string;
  /** Posílat do veřejného API? Výchozí true; skrytí je výjimka. */
  publicVisible?: boolean;
};

export type Repair = {
  id: string;
  modelIds: string[];
  name: string;
  price: number;
  estimatedTime: number;
  details: string;
  costs?: number;
  productIds?: string[];
  createdAt: string;
  /** Posílat do veřejného API? Výchozí true; skrytí je výjimka. */
  publicVisible?: boolean;
  /** Modely, u kterých se tahle oprava do ceníku neposílá. Uvnitř appky se nabízí dál. */
  publicHiddenModelIds?: string[];
  /** Vlastní záruka na opravu v měsících (repairs.warranty_months); null = výchozí servisu, 0 = bez záruky. */
  warrantyMonths?: number | null;
  /** Pořadí opravy v seznamu konkrétního modelu {modelId: pozice} (repairs.model_order); bez klíče platí společné pořadí. */
  modelOrder?: Record<string, number>;
};

export type DevicesData = {
  brands: Brand[];
  categories: Category[];
  models: DeviceModel[];
  repairs: Repair[];
};

function mapBrandRow(r: { id: string; name: string; created_at: string; public_visible?: boolean }): Brand {
  return { id: r.id, name: r.name, createdAt: r.created_at, publicVisible: r.public_visible !== false };
}

function mapCategoryRow(r: { id: string; brand_id: string; name: string; created_at: string; public_visible?: boolean }): Category {
  return { id: r.id, brandId: r.brand_id, name: r.name, createdAt: r.created_at, publicVisible: r.public_visible !== false };
}

function mapModelRow(r: { id: string; category_id: string; name: string; created_at: string; public_visible?: boolean }): DeviceModel {
  return { id: r.id, categoryId: r.category_id, name: r.name, createdAt: r.created_at, publicVisible: r.public_visible !== false };
}

function mapRepairRow(r: {
  id: string;
  name: string;
  price: number;
  estimated_time: number;
  details: string;
  costs: number | null;
  model_ids: unknown;
  product_ids: unknown;
  created_at: string;
  public_visible?: boolean;
  public_hidden_model_ids?: unknown;
  warranty_months?: number | null;
  model_order?: unknown;
}): Repair {
  const modelIds = Array.isArray(r.model_ids) ? (r.model_ids as string[]) : [];
  const productIds = Array.isArray(r.product_ids) ? (r.product_ids as string[]) : undefined;
  return {
    id: r.id,
    name: r.name,
    price: Number(r.price),
    estimatedTime: Number(r.estimated_time),
    details: r.details ?? "",
    costs: r.costs != null ? Number(r.costs) : undefined,
    modelIds,
    productIds: productIds && productIds.length > 0 ? productIds : undefined,
    createdAt: r.created_at,
    publicVisible: r.public_visible !== false,
    publicHiddenModelIds: Array.isArray(r.public_hidden_model_ids)
      ? (r.public_hidden_model_ids as string[])
      : [],
    warrantyMonths: typeof r.warranty_months === "number" ? r.warranty_months : null,
    modelOrder: nactiPoradiModelu(r.model_order),
  };
}

/** {modelId: pozice} z JSON sloupce; cokoli jiného (starší server) = bez vlastního pořadí. */
function nactiPoradiModelu(v: unknown): Record<string, number> | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const out: Record<string, number> = {};
  for (const [k, n] of Object.entries(v as Record<string, unknown>)) if (typeof n === "number" && Number.isFinite(n)) out[k] = n;
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Sloupce oprav, které starší server nemusí mít (migrace 20260927150000).
 * Čtení i zápis se při chybě „column … does not exist“ zopakují bez nich –
 * jinak by po nasazení klienta před migrací zmizel celý ceník.
 */
const NOVE_SLOUPCE_OPRAV = ["warranty_months", "model_order"] as const;
const ZAKLADNI_SLOUPCE_OPRAV = "id, name, price, estimated_time, details, costs, model_ids, product_ids, created_at, public_visible, public_hidden_model_ids";

function jeChybaChybejicihoSloupce(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  if (err.code === "42703" || err.code === "PGRST204") return true;
  const m = (err.message ?? "").toLowerCase();
  return m.includes("does not exist") || m.includes("schema cache") || m.includes("could not find the");
}

export type LoadDevicesResult = { data: DevicesData; error?: string };

const PRAZDNY_CENIK: DevicesData = { brands: [], categories: [], models: [], repairs: [] };

/** Pořadí řádků, jak je opravdu v databázi (id → order_index). */
type Poradi = Map<string, number>;
type StavVDatabazi = { data: DevicesData; poradi: Poradi; error?: string };

async function nactiStav(serviceId: string): Promise<StavVDatabazi> {
  const supabase = getSupabaseClient();
  // Po stránkách: bez toho vrátí server nejvýš 1000 řádků a zbytek ceníku by chyběl.
  const nacti = (tabulka: string, sloupce: string, razeni: string[]) =>
    fetchAllPages<any>((od, doo) => {
      let q = (supabase!.from(tabulka) as any).select(sloupce).eq("service_id", serviceId);
      for (const r of razeni) q = q.order(r);
      return q.order("id").range(od, doo);
    });

  // Sekvenčně místo paralelně – méně tlak na connection pool (PGRST683)
  const brandsRes = await nacti("device_brands", "id, name, created_at, public_visible, order_index", ["order_index", "created_at"]);
  const categoriesRes = await nacti("device_categories", "id, brand_id, name, created_at, public_visible, order_index", ["order_index", "created_at"]);
  const modelsRes = await nacti("device_models", "id, category_id, name, created_at, public_visible, order_index", ["order_index", "created_at"]);
  const opravy = (sloupce: string) => nacti("repairs", `${sloupce}, order_index`, ["order_index", "created_at"]);
  let repairsRes = await opravy(`${ZAKLADNI_SLOUPCE_OPRAV}, ${NOVE_SLOUPCE_OPRAV.join(", ")}`);
  if (repairsRes.error && jeChybaChybejicihoSloupce(repairsRes.error)) repairsRes = await opravy(ZAKLADNI_SLOUPCE_OPRAV);

  const err = brandsRes.error || categoriesRes.error || modelsRes.error || repairsRes.error;
  if (err) {
    const msg = (err as { message?: string }).message ?? String(err);
    console.warn("[devicesDb] Load error:", msg);
    return { data: PRAZDNY_CENIK, poradi: new Map(), error: msg };
  }
  const poradi: Poradi = new Map();
  for (const r of [...brandsRes.data, ...categoriesRes.data, ...modelsRes.data, ...repairsRes.data]) poradi.set(r.id, Number(r.order_index ?? 0));
  return {
    data: {
      brands: brandsRes.data.map(mapBrandRow),
      categories: categoriesRes.data.map(mapCategoryRow),
      models: modelsRes.data.map(mapModelRow),
      repairs: repairsRes.data.map(mapRepairRow),
    },
    poradi,
  };
}

/** Načte data zařízení z databáze pro daný servis. Při chybě vrací error, data mohou být prázdné. */
export async function loadDevicesFromDb(serviceId: string | null): Promise<LoadDevicesResult> {
  if (!getSupabaseClient() || !serviceId) return { data: PRAZDNY_CENIK };
  const { data, error } = await nactiStav(serviceId);
  return error ? { data, error } : { data };
}

/* Ukládání ceníku po řadě. Když běžela dvě uložení najednou (rychlé
   přetahování oprav, změna během ukládání), mohlo starší doběhnout až po
   novějším a vrátit pořadí i úpravy zpátky. */
let frontaUkladani: Promise<unknown> = Promise.resolve();
/** Poslední úspěšné uložení: z čeho vycházelo a co zapsalo. */
let posledniUlozeni: { zaklad: DevicesData; data: DevicesData } | null = null;

/**
 * Uloží ceník do databáze.
 *
 * `zaklad` je stav databáze, ze kterého `data` vznikla. Zapíše se jen to, co
 * se od něj liší, a smaže se jen to, co uživatel sám smazal. Dřív se posílal
 * celý ceník a mazalo se „co v mých datech není“: kdo měl data načtená před
 * kolegovou úpravou (třeba po probuzení notebooku), smazal jeho nové opravy
 * a vrátil jeho ceny. Bez `zaklad` se nemaže nic.
 */
export function saveDevicesToDb(serviceId: string | null, data: DevicesData, zaklad: DevicesData = PRAZDNY_CENIK): Promise<{ error?: string }> {
  const krok = frontaUkladani.then(async () => {
    /* Předchozí uložení vycházelo ze stejného základu a už proběhlo – rozdíl
       se počítá proti tomu, co zapsalo. Jinak by se jeho změna, kterou
       uživatel mezitím vzal zpátky, brala jako cizí a zůstala. */
    const odkud = posledniUlozeni && zaklad !== PRAZDNY_CENIK && posledniUlozeni.zaklad === zaklad ? posledniUlozeni.data : zaklad;
    const vysledek = await ulozDevicesToDb(serviceId, data, odkud);
    if (!vysledek.error) posledniUlozeni = { zaklad, data };
    return vysledek;
  });
  frontaUkladani = krok.catch(() => undefined);
  return krok;
}

type Tabulka = "device_brands" | "device_categories" | "device_models" | "repairs";
type Radek = Record<string, unknown> & { id: string };

function radkyCeniku(d: DevicesData, serviceId: string, poradi: (id: string, i: number) => number): Record<Tabulka, Radek[]> {
  return {
    device_brands: d.brands.map((b, i) => ({
      id: b.id, service_id: serviceId, name: b.name, public_visible: b.publicVisible !== false,
      order_index: poradi(b.id, i), created_at: b.createdAt,
    })),
    device_categories: d.categories.map((c, i) => ({
      id: c.id, service_id: serviceId, brand_id: c.brandId, name: c.name, public_visible: c.publicVisible !== false,
      order_index: poradi(c.id, i), created_at: c.createdAt,
    })),
    device_models: d.models.map((m, i) => ({
      id: m.id, service_id: serviceId, category_id: m.categoryId, name: m.name, public_visible: m.publicVisible !== false,
      order_index: poradi(m.id, i), created_at: m.createdAt,
    })),
    repairs: d.repairs.map((r, i) => ({
      id: r.id, service_id: serviceId, name: r.name, price: r.price, estimated_time: r.estimatedTime,
      details: r.details ?? "", costs: r.costs ?? null, model_ids: r.modelIds ?? [], product_ids: r.productIds ?? [],
      public_visible: r.publicVisible !== false, public_hidden_model_ids: r.publicHiddenModelIds ?? [],
      warranty_months: r.warrantyMonths ?? null, model_order: r.modelOrder ?? {},
      order_index: poradi(r.id, i), created_at: r.createdAt,
    })),
  };
}

export type RozdilCeniku = { tabulka: Tabulka; keSmazani: string[]; keZmene: Radek[] }[];

/** Co zapsat, aby se z ceníku v databázi (`vDb`) stal `cil`. */
export function rozdilCeniku(cil: DevicesData, vDb: DevicesData, poradi: ReadonlyMap<string, number>, serviceId: string): RozdilCeniku {
  const nove = radkyCeniku(cil, serviceId, (_id, i) => i);
  const stare = radkyCeniku(vDb, serviceId, (id, i) => poradi.get(id) ?? i);
  return (["device_brands", "device_categories", "device_models", "repairs"] as const).map((tabulka) => {
    const drive = new Map(stare[tabulka].map((r) => [r.id, JSON.stringify(r)]));
    const zustavaji = new Set(nove[tabulka].map((r) => r.id));
    return {
      tabulka,
      keSmazani: stare[tabulka].map((r) => r.id).filter((id) => !zustavaji.has(id)),
      keZmene: nove[tabulka].filter((r) => drive.get(r.id) !== JSON.stringify(r)),
    };
  });
}

const PO_KOLIKA = 200;
function poDavkach<T>(seznam: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < seznam.length; i += PO_KOLIKA) out.push(seznam.slice(i, i + PO_KOLIKA));
  return out;
}

async function ulozDevicesToDb(serviceId: string | null, data: DevicesData, zaklad: DevicesData): Promise<{ error?: string }> {
  const supabase = getSupabaseClient();
  if (!supabase || !serviceId) {
    return { error: "No Supabase or serviceId" };
  }
  // Chyba čtení uložení zastaví – nenačtený ceník vypadá jako prázdný.
  const ted = await nactiStav(serviceId);
  if (ted.error) return { error: ted.error };
  const rozdil = rozdilCeniku(sloucData(zaklad, data, ted.data), ted.data, ted.poradi, serviceId);

  // Mazání od konce vazeb: nejdřív opravy, pak modely, kategorie a značky.
  for (const { tabulka, keSmazani } of [...rozdil].reverse()) {
    for (const davka of poDavkach(keSmazani)) {
      const { error } = await (supabase.from(tabulka) as any).delete().in("id", davka);
      if (error) return { error: tr("Nepodařilo se smazat z {tabulka}: {message}", { tabulka, message: error.message }) };
    }
  }
  for (const { tabulka, keZmene } of rozdil) {
    for (const davka of poDavkach(keZmene)) {
      let { error } = await (supabase.from(tabulka) as any).upsert(davka, { onConflict: "id" });
      if (error && tabulka === "repairs" && jeChybaChybejicihoSloupce(error)) {
        const bezNovych = davka.map((r) => {
          const kopie: Record<string, unknown> = { ...r };
          for (const sl of NOVE_SLOUPCE_OPRAV) delete kopie[sl];
          return kopie;
        });
        ({ error } = await (supabase.from(tabulka) as any).upsert(bezNovych, { onConflict: "id" }));
      }
      if (error) {
        console.warn(`[devicesDb] Upsert ${tabulka} error:`, error.message ?? error);
        return { error: error.message ?? tr("Chyba ukládání ceníku") };
      }
    }
  }
  return {};
}

/** Bez práva (can_edit_devices) RLS zápis tiše odmítne: žádná chyba, žádný řádek. */
const BEZ_PRAVA_CENIK = trText("Do ceníku nemáte právo zapisovat.");

type HodnotyOpravy = { price: number; costs?: number; estimatedTime: number; productIds?: string[] };

/** Přepíše cenu, náklady, čas a díly jedné opravy v ceníku (z detailu zakázky). */
export async function upravOpravuVCeniku(serviceId: string, id: string, h: HodnotyOpravy): Promise<{ error?: string }> {
  const supabase = getSupabaseClient();
  if (!supabase) return { error: tr("Chybí připojení.") };
  const { data, error } = await (supabase.from("repairs") as any)
    .update({ price: h.price, costs: h.costs ?? null, estimated_time: h.estimatedTime, product_ids: h.productIds ?? [] })
    .eq("service_id", serviceId)
    .eq("id", id)
    .select("id");
  if (error) return { error: error.message };
  return data?.length ? {} : { error: trD(BEZ_PRAVA_CENIK) };
}

/** Založí opravu u modelu v ceníku (z detailu zakázky); řadí se na konec. */
export async function pridejOpravuDoCeniku(serviceId: string, o: HodnotyOpravy & { name: string; modelId: string }): Promise<{ id?: string; error?: string }> {
  const supabase = getSupabaseClient();
  if (!supabase) return { error: tr("Chybí připojení.") };
  const { data: posledni } = await (supabase.from("repairs") as any)
    .select("order_index").eq("service_id", serviceId).order("order_index", { ascending: false }).limit(1).maybeSingle();
  const { data, error } = await (supabase.from("repairs") as any)
    .insert({
      service_id: serviceId, name: o.name, price: o.price, costs: o.costs ?? null, estimated_time: o.estimatedTime,
      details: "", model_ids: [o.modelId], product_ids: o.productIds ?? [], order_index: Number(posledni?.order_index ?? -1) + 1,
    })
    .select("id")
    .single();
  if (error) return { error: error.code === "42501" ? trD(BEZ_PRAVA_CENIK) : error.message };
  return { id: data.id };
}
