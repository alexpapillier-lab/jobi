import React, { useCallback, useEffect, useMemo, useState, useRef } from "react";
import { Button, Input, PageHeader, Pill, Segmented, Toolbar, ToolbarSpacer, type SegmentedOption } from "../components/ui";
import { BoxIcon, CheckIcon, ChevronDownIcon, DownloadIcon, EditIcon, PlusIcon, SearchIcon, TrashIcon, WarningIcon, XIcon } from "../components/icons";
import { SectionHeading } from "../components/SectionHeading";
import { KpiStrip, type StockFilter } from "./Inventory/KpiStrip";
import { RestockDialog } from "./Inventory/RestockDialog";
import { InventoryDialog } from "./Inventory/InventoryDialog";
import { DeviceFilter } from "./Inventory/DeviceFilter";
import { OrdersTab } from "./Inventory/OrdersTab";
import { SuppliersTab, SupplierForm } from "./Inventory/SuppliersTab";
import { InventuraTab } from "./Inventory/InventuraTab";
import { showToast } from "../components/Toast";
import { reportError, reportSilent } from "../lib/reportError";
import { nahlasCekani, jeTrvalaChyba } from "../lib/frontaZapisu";
import { logError } from "../lib/errorLog";
import { sloucData } from "../lib/sloucitSnimky";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { useActiveRole } from "../hooks/useActiveRole";
import { useEntitlements } from "../hooks/useEntitlements";
import { useIsNarrow } from "../hooks/useIsNarrow";
import { useBranches } from "../context/BranchContext";
import { STORAGE_KEYS, getInventoryKey } from "../constants/storageKeys";
import { loadDevicesFromDb } from "../lib/devicesDb";
import {
  loadInventoryFromDb, saveInventoryToDb, celkemKusu, vychoziSklad, stavyZeStarehoTvaru, minimalniZasoba,
  type Warehouse,
} from "../lib/inventoryDb";
import { nahrajObrazekProduktu, smazObrazekProduktu } from "../lib/productImages";
import { oznamZmenuKatalogu } from "../lib/webhookPing";
import { supabase } from "../lib/supabaseClient";
import {
  loadSuppliers, loadOrders, loadReservations, saveSupplier, deleteSupplier, createOrder, updateItems, onOrderQty,
  HLASKA_NEDOSTUPNE, type Supplier, type SupplierInput, type PurchaseOrder, type OrderItemInput, type PoVysledek,
} from "../lib/purchaseOrders";
const PRODUCT_DISPLAY_MODE_KEY = STORAGE_KEYS.INVENTORY_DISPLAY_MODE;
const INVENTORY_DISPLAY_MODE_EVENT = "jobsheet:inventory-display-mode-changed";
const ADMIN_OPEN_KEY = "jobsheet_inventory_admin_open";
/** Otevřená záložka stránky Sklad: Produkty | Objednávky | Dodavatelé | Inventura. */
const INVENTORY_TAB_KEY = "jobsheet_inventory_tab";
type SkladZalozka = "products" | "orders" | "suppliers" | "inventura";
/** Hodnota v selectu dodavatele, která místo výběru otevře formulář nového dodavatele. */
const NOVY_DODAVATEL = "__novy_dodavatel__";

/**
 * Stav skladu, který tenhle klient naposledy viděl uložený. Od něj se počítá,
 * co se má poslat do databáze – bez toho by starší kopie přepsala cizí úpravy.
 *
 * Schválně mimo komponentu: snímek se nastavuje uvnitř efektu (po načtení)
 * i mimo něj (po úspěšném uložení) a React Compiler takový ref odmítá
 * („This value cannot be modified“). Klíčuje se servisem, takže po přepnutí
 * neplatí a přežije i přemontování stránky.
 */
let posledniUlozeno: { sid: string; data: InventoryData } | null = null;
/**
 * Opakování neúspěšného uložení skladu. Mimo komponentu schválně: odchod ze
 * Skladu nesmí opakování zrušit, jinak by se změna ztratila právě tím, že
 * uživatel odešel na jinou stránku. Sklad se ukládá jako několik závislých
 * požadavků proti snímku z databáze, takže se nedá zařadit do fronty
 * neuložených změn jako obyčejný `update` – opakuje se zavoláním celého
 * uložení znovu, s aktuálními daty.
 */
let opakovaniSkladu: ReturnType<typeof setTimeout> | null = null;
const OPAKOVAT_PO_MS = 8000;
/**
 * Rozdělaný sklad, který ještě není v databázi.
 *
 * Ukládání skladu má odklad (několik změn za sebou = jeden zápis), takže
 * mezi kliknutím a zápisem je okamžik, kdy změna žije jen v paměti. Zavření
 * aplikace nebo přenačtení stránky v tu chvíli změnu zahodilo – `beforeunload`
 * sice uložení spustí, ale odcházející stránka požadavek nedokončí.
 * Proto se rozdělaný stav píše i sem; po startu se dopíše do databáze.
 */
const KLIC_ROZDELANO = "jobi_sklad_neulozeno_v1";
const ROZDELANO_MAX_STARI_MS = 24 * 60 * 60 * 1000;

/** Klíč je na servis: neuložená změna jednoho servisu nesmí zmizet tím, že se
 *  přepne na druhý a tam se něco uloží. */
function klicRozdelano(sid: string): string {
  return `${KLIC_ROZDELANO}:${sid}`;
}

/**
 * Vedle rozdělaných dat se ukládá i snímek, ze kterého vznikla. Bez něj by
 * se po restartu nedalo poznat, co uživatel změnil a co mezitím přidal
 * kolega – a zápis by kolegovy přírůstky smazal, protože sklad se ukládá
 * jako celý snímek.
 */
function ulozRozdelano(sid: string, data: InventoryData, zaklad: InventoryData): void {
  try {
    localStorage.setItem(klicRozdelano(sid), JSON.stringify({ sid, ulozeno: Date.now(), data, zaklad }));
  } catch (error) {
    // Plný localStorage vypne i frontu neuložených změn, která bydlí vedle.
    // Tiché selhání by znamenalo, že obě pojistky přestanou fungovat a nikdo
    // se to nedozví.
    void logError({ code: "inventory.rozdelano_neulozeno", error, source: "Inventory.ulozRozdelano", serviceId: sid });
  }
}

function zapomenRozdelano(sid: string): void {
  try {
    localStorage.removeItem(klicRozdelano(sid));
  } catch {
    /* nevadí */
  }
}

function precitRozdelano(sid: string): { data: InventoryData; zaklad: InventoryData } | null {
  try {
    const raw = localStorage.getItem(klicRozdelano(sid));
    if (!raw) return null;
    const z = JSON.parse(raw) as { sid?: string; ulozeno?: number; data?: InventoryData; zaklad?: InventoryData };
    if (z?.sid !== sid || typeof z.ulozeno !== "number") return null;
    if (Date.now() - z.ulozeno > ROZDELANO_MAX_STARI_MS) return null;
    const uplny = (d: unknown): d is InventoryData =>
      !!d && Array.isArray((d as InventoryData).products) && Array.isArray((d as InventoryData).warehouses)
      && Array.isArray((d as InventoryData).productCategories);
    // Useknutý záznam (plný disk, starší formát) by po dosazení do stavu
    // shodil ukládání na chybějícím poli, a to potichu v async funkci.
    if (!uplny(z.data) || !uplny(z.zaklad)) return null;
    return { data: z.data, zaklad: z.zaklad };
  } catch {
    return null;
  }
}

/** Kolikrát po sobě se čekalo na snímek skladu (ochrana proti nekonečné smyčce). */
let cekaniNaSnimek = 0;
/** Funkce, kterou opakování volá – nastavuje ji komponenta při každém renderu. */
let ulozSkladZnovu: ((kdo: string) => void) | null = null;

function naplanujOpakovaniSkladu(zaMs: number): void {
  if (opakovaniSkladu) clearTimeout(opakovaniSkladu);
  opakovaniSkladu = setTimeout(() => {
    opakovaniSkladu = null;
    ulozSkladZnovu?.("Inventory.opakovani");
  }, zaMs);
}

function zrusOpakovaniSkladu(): void {
  if (opakovaniSkladu) {
    clearTimeout(opakovaniSkladu);
    opakovaniSkladu = null;
  }
}

function snimekProServis(sid: string): InventoryData | undefined {
  return posledniUlozeno && posledniUlozeno.sid === sid ? posledniUlozeno.data : undefined;
}

type Brand = {
  id: string;
  name: string;
  createdAt: string;
};

type Category = {
  id: string;
  brandId: string;
  name: string;
  createdAt: string;
};

type DeviceModel = {
  id: string;
  categoryId: string;
  name: string;
  createdAt: string;
};

type ProductCategory = {
  id: string;
  name: string;
  modelIds: string[]; // modely, které tuto kategorii používají
  createdAt: string;
};

type Product = {
  id: string;
  name: string;
  modelIds: string[]; // can be for multiple models
  categoryId?: string; // category of the product (not model category)
  /** Součet přes sklady. Odvozený – měň `stockByWarehouse`. */
  stock: number;
  /** Kolik kusů leží ve kterém skladu. Klíč je id skladu. */
  stockByWarehouse: Record<string, number>;
  price: number;
  /** Nákupní cena. Nepovinná; do veřejného API jde jen když si to servis zapne. */
  purchasePrice?: number | null;
  /** Minimální zásoba; `null` = výchozích 5. Pod ní je produkt „pod minimem“. */
  minStock?: number | null;
  /** Dodavatel (inventory_suppliers.id). */
  supplierId?: string | null;
  /** Kód dílu u dodavatele – jde do textu objednávky. */
  supplierSku?: string | null;
  sku?: string;
  description?: string;
  imageUrl?: string; // base64 or URL
  repairIds?: string[]; // repairs that use this product
  createdAt: string;
};

type InventoryData = {
  productCategories: ProductCategory[];
  products: Product[];
  warehouses: Warehouse[];
};

type Repair = {
  id: string;
  modelIds: string[]; // může být u více modelů
  name: string;
  price: number;
  estimatedTime: number;
  details: string;
  createdAt: string;
};

type DevicesData = {
  brands: Brand[];
  categories: Category[];
  models: DeviceModel[];
  repairs: Repair[];
};

function uuid() {
  return crypto?.randomUUID ? crypto.randomUUID() : `${Date.now()}_${Math.random()}`;
}

/**
 * Sklad, do kterého kusy padnou, když servis žádný nemá.
 *
 * Servis má mít výchozí sklad od začátku – zakládá ho trigger nad `services`.
 * Jenže servisy, kterým chybí, existují (trigger přibyl později a v ostré
 * databázi se na něj spolehnout nedá), a na takovém servisu byl sklad slepá
 * ulička: „Naskladnit“ odpovědělo „Servis nemá žádný sklad“ a nový produkt se
 * zadaným počtem kusů se nezaložil vůbec. Nový zákazník přitom o skladech
 * jako o samostatné věci nic neví – chce zapsat pět displejů, ne si nejdřív
 * ve „Správě skladu“ vymyslet název skladu.
 *
 * Zakládá se proto sám, a to až ve chvíli, kdy je kam zapisovat – ne při
 * otevření stránky. Prohlížení skladu nemá nic zapisovat do databáze.
 *
 * `branchId` se schválně nenastavuje: `undefined` znamená „sloupce se
 * nedotýkej“, takže pobočku doplní databáze (viz `radekSkladu`).
 */
function novyVychoziSklad(): Warehouse {
  return {
    id: uuid(),
    name: "Hlavní sklad",
    isDefault: true,
    publicVisible: true,
    createdAt: new Date().toISOString(),
  };
}

/** Číslo z textového pole; prázdné nebo nesmysl = `null`. */
function cisloNeboNull(s: string): number | null {
  const n = parseFloat(s);
  return s.trim() === "" || !Number.isFinite(n) ? null : n;
}

/** Celé nezáporné číslo z textového pole; prázdné nebo nesmysl = `null`. */
function celeNeboNull(s: string): number | null {
  const n = parseInt(s, 10);
  return s.trim() === "" || !Number.isFinite(n) ? null : Math.max(0, n);
}

/* Data z localStorage můžou být z verze před sklady – tam měl produkt jen
   `stock`. Sklady se dopočítají až v `sladitSeSklady`, kdy je známe. */
function parseInventoryRaw(parsed: InventoryData & Record<string, unknown>): InventoryData {
  const produkty = (parsed.products || []).map((p: any) => ({ ...p, stockByWarehouse: p.stockByWarehouse ?? {} }));
  const sklady = Array.isArray(parsed.warehouses) ? parsed.warehouses : [];
  if ("brands" in parsed || "categories" in parsed || "models" in parsed) {
    return { productCategories: (parsed.productCategories || []).map((c: any) => ({ ...c, modelIds: c.modelIds || [] })), products: produkty, warehouses: sklady };
  }
  if (!parsed.productCategories) {
    return { productCategories: [], products: produkty, warehouses: sklady };
  }
  return {
    ...parsed,
    productCategories: parsed.productCategories.map((c: any) => ({ ...c, modelIds: c.modelIds || [] })),
    products: produkty,
    warehouses: sklady,
  };
}

function loadInventoryFromKey(key: string): InventoryData {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return EMPTY_INVENTORY;
    return parseInventoryRaw(JSON.parse(raw) as InventoryData & Record<string, unknown>);
  } catch {
    return EMPTY_INVENTORY;
  }
}

/**
 * Doplní produktům stavy po skladech a převezme seznam skladů z databáze.
 *
 * Produkt ze starších dat má jen `stock`; ten se přiřadí výchozímu skladu.
 * Kdyby se to nedělalo, zásoba by se při prvním uložení ztratila.
 */
function sladitSeSklady(data: InventoryData, sklady: Warehouse[]): InventoryData {
  const vychozi = vychoziSklad(sklady);
  return {
    ...data,
    warehouses: sklady,
    products: data.products.map((p) => {
      const stavy = stavyZeStarehoTvaru(p, vychozi);
      return { ...p, stockByWarehouse: stavy, stock: celkemKusu(stavy) };
    }),
  };
}

/**
 * Rychlá změna počtu kusů přímo v náhledu produktu.
 * Vlastní <button>, ne Button z ui – potřebujeme čtvercové tlačítko
 * bez vnitřního odsazení, aby stepper zabral stejnou výšku jako cena.
 */
function StockStepper({
  stock,
  dense,
  onAdjust,
}: {
  stock: number;
  dense?: boolean;
  onAdjust: (delta: number) => void;
}) {
  const size = dense ? 22 : 26;
  const barva = stock === 0 ? "var(--danger-text)" : stock < 5 ? "var(--warning-text)" : "var(--text)";
  const krok = (delta: number) => (e: React.MouseEvent) => {
    e.stopPropagation();
    onAdjust(delta);
  };
  const tlacitko = (disabled: boolean): React.CSSProperties => ({
    width: size,
    height: size,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    border: "1px solid var(--border)",
    borderRadius: "var(--radius-2xs, 6px)",
    background: "var(--panel-2)",
    color: disabled ? "var(--muted)" : "var(--text)",
    fontSize: dense ? 13 : 14,
    fontWeight: 800,
    lineHeight: 1,
    cursor: disabled ? "default" : "pointer",
    opacity: disabled ? 0.45 : 1,
    padding: 0,
  });
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 4 }} title="Rychlá změna počtu kusů">
      <button
        type="button"
        aria-label="Odebrat kus"
        disabled={stock <= 0}
        onClick={krok(-1)}
        style={tlacitko(stock <= 0)}
      >
        −
      </button>
      <div
        style={{
          minWidth: dense ? 44 : 52,
          textAlign: "center",
          fontSize: dense ? 12 : 13,
          fontWeight: 800,
          color: barva,
          whiteSpace: "nowrap",
        }}
      >
        {stock} ks
      </div>
      <button type="button" aria-label="Přidat kus" onClick={krok(1)} style={tlacitko(false)}>
        +
      </button>
    </div>
  );
}

/**
 * Zásoba produktu v náhledu. Se dvěma a víc sklady musí být vidět, kterého
 * skladu se „+“ týká – jinak by uživatel přidával kusy naslepo. Filtr skladu
 * proto rovnou zužuje, co se ukazuje.
 */
function StockCell({
  product,
  warehouses,
  filterId,
  dense,
  onAdjust,
}: {
  product: { stock: number; stockByWarehouse: Record<string, number> };
  warehouses: Warehouse[];
  filterId: string;
  dense?: boolean;
  onAdjust: (warehouseId: string, delta: number) => void;
}) {
  const viditelne = filterId === "all" ? warehouses : warehouses.filter((w) => w.id === filterId);
  if (viditelne.length === 0) return null;
  // Jediný sklad: vypadá to přesně jako předtím, bez popisků navíc.
  if (viditelne.length === 1) {
    const w = viditelne[0];
    return (
      <StockStepper
        stock={product.stockByWarehouse[w.id] ?? 0}
        dense={dense}
        onAdjust={(delta) => onAdjust(w.id, delta)}
      />
    );
  }
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 3, alignItems: "flex-end" }}>
      <div style={{ fontSize: 11, color: "var(--muted)", whiteSpace: "nowrap" }}>
        {product.stock} ks celkem
      </div>
      {viditelne.map((w) => (
        <div key={w.id} style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <span
            title={w.name}
            style={{ fontSize: 11, color: "var(--muted)", maxWidth: 96, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
          >
            {w.name}
          </span>
          <StockStepper
            stock={product.stockByWarehouse[w.id] ?? 0}
            dense
            onAdjust={(delta) => onAdjust(w.id, delta)}
          />
        </div>
      ))}
    </div>
  );
}

/** „Pod minimem“ = něco skladem, ale míň než minimální zásoba produktu (výchozí 5). Nula je „vyprodáno“. */
function jePodMinimem(p: { stock: number; minStock?: number | null }) {
  return p.stock > 0 && p.stock < minimalniZasoba(p);
}

const PODMINKA_ZASOBY: Record<StockFilter, (p: Pick<Product, "stock" | "modelIds" | "minStock">) => boolean> = {
  all: () => true,
  inStock: (p) => p.stock > 0,
  lowStock: (p) => jePodMinimem(p),
  outOfStock: (p) => p.stock === 0,
  noModels: (p) => p.modelIds.length === 0,
};

function sklonuj(n: number, tvary: [string, string, string]) {
  const t = n === 1 ? tvary[0] : n >= 2 && n <= 4 ? tvary[1] : tvary[2];
  return `${n} ${t}`;
}

/** Počet za popiskem volby ve filtru – tlumeně, aby nesoupeřil s textem. */
function Pocet({ n }: { n: number }) {
  return (
    <span style={{ marginLeft: "var(--space-1)", opacity: 0.7, fontVariantNumeric: "tabular-nums" }}>
      {n}
    </span>
  );
}

const filtrPopisek: React.CSSProperties = {
  fontSize: "var(--text-xs)",
  fontWeight: 700,
  color: "var(--muted)",
  textTransform: "uppercase",
  letterSpacing: "0.04em",
};

function PrazdnyStav({ nadpis, text, akce }: { nadpis: string; text: string; akce: React.ReactNode }) {
  return (
    <div
      style={{
        padding: "var(--space-8) var(--space-4)",
        textAlign: "center",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: "var(--space-2)",
      }}
    >
      <span style={{ color: "var(--muted)", display: "inline-flex" }}>
        <BoxIcon size={28} />
      </span>
      <div style={{ fontSize: "var(--text-lg)", fontWeight: 800, color: "var(--text)" }}>{nadpis}</div>
      <div style={{ fontSize: "var(--text-base)", color: "var(--muted)", maxWidth: 420 }}>{text}</div>
      <div style={{ display: "flex", gap: "var(--space-2)", flexWrap: "wrap", justifyContent: "center", marginTop: "var(--space-2)" }}>{akce}</div>
    </div>
  );
}

type InventoryProps = { activeServiceId: string | null };

const EMPTY_INVENTORY: InventoryData = { productCategories: [], products: [], warehouses: [] };

export default function Inventory({ activeServiceId }: InventoryProps) {
  const isNarrow = useIsNarrow();
  const { hasCapability } = useActiveRole(activeServiceId);
  const { has: maModul } = useEntitlements(activeServiceId);
  /* Přepínač viditelnosti dává smysl jen když servis sklad ven vůbec posílá. */
  const ukazatViditelnost = maModul("api_inventory");
  // Pobočka z lišty: v Produktech se ukazují jen sklady té pobočky; ve Správě skladu jde sklad pobočce přiřadit.
  const { activeBranchId, isMulti: hasBranches, branches, branchById } = useBranches();
  const canAdjustInventoryQuantity = hasCapability("can_adjust_inventory_quantity");
  const canEditInventory = hasCapability("can_edit_inventory");

  const [data, setData] = useState<InventoryData>(EMPTY_INVENTORY);
  const [selectedBrandId, setSelectedBrandId] = useState<string | null>(null);
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null);
  const [selectedModelId, setSelectedModelId] = useState<string | null>(null);

  const [editingProduct, setEditingProduct] = useState<string | null>(null);
  const [editingProductCategory, setEditingProductCategory] = useState<string | null>(null);

  const [editProductData, setEditProductData] = useState({ name: "", stock: "", price: "", purchasePrice: "", minStock: "", supplierId: "", supplierSku: "", sku: "", description: "", imageUrl: "", repairIds: [] as string[], categoryId: "", modelIds: [] as string[], modelSearch: "" });
  const [editProductCategoryName, setEditProductCategoryName] = useState("");

  // Low stock warning dialog
  const [lowStockDialogOpen, setLowStockDialogOpen] = useState(false);
  const [lowStockCallback, setLowStockCallback] = useState<(() => void) | null>(null);

  const [newProduct, setNewProduct] = useState({ name: "", stock: "", price: "", purchasePrice: "", minStock: "", supplierId: "", supplierSku: "", sku: "", description: "", modelIds: [] as string[], imageUrl: "", repairIds: [] as string[], categoryId: "" });
  /* Do kterého skladu se ukládá nový produkt a import. Prázdné = výchozí sklad. */
  const [newProductWarehouseId, setNewProductWarehouseId] = useState<string>("");
  /* Který sklad je vidět v seznamu. "all" = všechny, se součtem. */
  const [warehouseFilter, setWarehouseFilter] = useState<string>("all");
  const [newWarehouseName, setNewWarehouseName] = useState("");
  const [editingWarehouse, setEditingWarehouse] = useState<string | null>(null);
  const [editWarehouseName, setEditWarehouseName] = useState("");
  /* Mazání skladu, ve kterém ještě něco leží – kusy by zmizely, tak se ptáme. */
  const [deleteWarehouseInfo, setDeleteWarehouseInfo] = useState<{ id: string; kusy: number; onConfirm: () => void } | null>(null);
  /* Produkt čekající na potvrzení smazání. Smazání v DB kaskádou odnese i
     zásobu, rezervace zakázek a řádky objednávek – bez dotazu to bylo na jeden klik. */
  const [deleteProductInfo, setDeleteProductInfo] = useState<{ id: string; name: string; kusy: number; rezervovano: number } | null>(null);
  const [newProductUnassigned, setNewProductUnassigned] = useState(false);
  const [newProductCategoryName, setNewProductCategoryName] = useState("");

  useEffect(() => {
    setNewProductUnassigned(!selectedModelId);
  }, [selectedModelId]);
  const [selectedProductCategoryId, setSelectedProductCategoryId] = useState<string | null>(null);
  
  // Filters for product list
  const [productSearchQuery, setProductSearchQuery] = useState("");
  const [productStockFilter, setProductStockFilter] = useState<StockFilter>("all");
  const [productDisplayMode, setProductDisplayMode] = useState<"grid" | "list" | "compact">(() => {
    const saved = localStorage.getItem(PRODUCT_DISPLAY_MODE_KEY);
    // Výchozí je řádkový seznam – stejné rozvržení jako u oprav v Zařízeních.
    return (saved as "grid" | "list" | "compact") || "list";
  });
  /* Do kterého skladu se naskladňuje. Prázdné = výchozí sklad. */
  const [restockWarehouseId, setRestockWarehouseId] = useState<string>("");
  const [nahravamObrazek, setNahravamObrazek] = useState(false);
  const [restockOpen, setRestockOpen] = useState(false);
  const [newProductOpen, setNewProductOpen] = useState(false);
  const [zalozka, setZalozka] = useState<SkladZalozka>(() => {
    try {
      const s = localStorage.getItem(INVENTORY_TAB_KEY);
      return s === "orders" || s === "suppliers" || s === "inventura" ? s : "products";
    } catch {
      return "products";
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(INVENTORY_TAB_KEY, zalozka);
    } catch (e) {
      reportSilent({ code: "inventory.tab_persist_failed", error: e, source: "Inventory.zalozka" });
    }
  }, [zalozka]);
  /* Díly od dodavatele. Tabulky na serveru nemusí existovat – pak je
     `poNedostupne` a záložky to jednou větou řeknou, sklad jede dál. */
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [orders, setOrders] = useState<PurchaseOrder[]>([]);
  const [reservations, setReservations] = useState<Map<string, number>>(() => new Map());
  const [poNedostupne, setPoNedostupne] = useState(false);
  const [navrhuji, setNavrhuji] = useState(false);
  /** Pro který formulář produktu se zakládá nový dodavatel. */
  const [dodavatelPro, setDodavatelPro] = useState<"new" | "edit" | null>(null);
  /* Správa skladů a kategorií je pod seznamem, sbalená; stav si pamatuje
     prohlížeč, ať ji nemusí rozbalovat ten, kdo ji používá denně. */
  const [adminOpen, setAdminOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem(ADMIN_OPEN_KEY) === "1";
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(ADMIN_OPEN_KEY, adminOpen ? "1" : "0");
    } catch {
      /* soukromý režim – nevadí */
    }
  }, [adminOpen]);

  const [devicesData, setDevicesData] = useState<DevicesData>({ brands: [], categories: [], models: [], repairs: [] });

  // Import section
  const [showImport, setShowImport] = useState(false);
  const [importPreview, setImportPreview] = useState<{
    products: { name: string; sku?: string; price: number; stock: number; description?: string; autoMatchedModels: { modelId: string; modelName: string; brand: string; category: string; confidence: "high" | "medium" | "low" }[]; explicitModels?: string[] }[];
    duplicates: { type: string; name: string }[];
    needsReview: { productName: string; reason: string; suggestions: { modelId: string; modelName: string; brand: string; category: string }[] }[];
  } | null>(null);


  // Load inventory and devices from DB when active service changes (with localStorage migration)
  useEffect(() => {
    if (!activeServiceId) {
      setData(EMPTY_INVENTORY);
      setDevicesData({ brands: [], categories: [], models: [], repairs: [] });
      return;
    }
    let cancelled = false;
    // Jiný servis = jiná data; starý snímek by dal nesmyslný rozdíl.
    posledniUlozeno = null;
    nactenoRef.current = false;
    /* Co je v datech, než se začne číst. Základ pro sloučení níž. */
    const predNactenim = dataRef.current;
    (async () => {
      const devicesRes = await loadDevicesFromDb(activeServiceId);
      if (cancelled) return;
      if (!devicesRes.error) setDevicesData(devicesRes.data);

      const loadRes = await loadInventoryFromDb(activeServiceId);
      if (cancelled) return;
      let invData = loadRes.data;
      const hasDb = !loadRes.error && (invData.productCategories.length > 0 || invData.products.length > 0);
      if (!hasDb) {
        const fromStorage = loadInventoryFromKey(getInventoryKey(activeServiceId));
        const legacy = loadInventoryFromKey(STORAGE_KEYS.INVENTORY);
        const merged =
          fromStorage.productCategories.length > 0 || fromStorage.products.length > 0
            ? fromStorage
            : legacy;
        const hasStorage = merged.productCategories.length > 0 || merged.products.length > 0;
        if (hasStorage) {
          /* Sklady bere z databáze – ta je zakládá sama a localStorage o nich
             nemusí vědět. Bez toho by zásoba ze starých dat neměla kam jít. */
          const sladeno = sladitSeSklady(merged, invData.warehouses);
          await saveInventoryToDb(activeServiceId, sladeno);
          invData = sladeno;
        }
      }
      if (cancelled) return;
      // Snímek toho, co je v databázi – od něj se počítá rozdíl při ukládání.
      posledniUlozeno = { sid: activeServiceId, data: invData };
      /* Rozdělané změny z minulého běhu (zavřená aplikace, přenačtení
         stránky). Nastaví se jako data a odložené ukládání je dopíše do
         databáze proti čerstvému snímku. */
      const rozdelano = precitRozdelano(activeServiceId);
      // Dopsání po restartu nemá čekat celý odklad – uživatel čeká, až bude
      // hotovo, a může aplikaci zase zavřít.
      if (rozdelano) rychleUlozeni.current = true;
      /* Sloučení, ne dosazení: rozdělaný stav může být i den starý a mezitím
         mohl kolega přidat půl skladu. Prosté dosazení by ho při dalším
         uložení smazalo, protože sklad se ukládá jako celý snímek. */
      const zDatabaze = rozdelano ? sloucData(rozdelano.zaklad, rozdelano.data, invData) : invData;

      /*
       * Co uživatel stihl přidat, než čtení doběhlo, se nesmí zahodit.
       *
       * Sklad se čte na pozadí a stránka je mezitím vidět jako prázdná – nový
       * zákazník na ni přijde a rovnou klikne na „Nový produkt“. Dosazení
       * načtených dat pak jeho produkt smazalo z paměti, uložení proti
       * čerstvému snímku už nemělo co zapsat, a přesto se vypsalo „Produkt
       * přidán“ (hláška čeká na potvrzení zápisu, ne na to, že se něco
       * zapsalo). Rozdělaný stav se tím navíc zahodil i z localStorage, takže
       * produkt nezachránila ani obnova po restartu. Zmizel beze stopy.
       *
       * Slučuje se jen z prázdného základu, tedy při prvním načtení. Při
       * přepnutí servisu drží `predNactenim` ještě data předchozího servisu
       * a sloučení by je přeneslo do nového – to je horší než ztráta.
       */
      const meziTim = dataRef.current;
      const prazdnyZaklad =
        predNactenim.products.length === 0 &&
        predNactenim.productCategories.length === 0 &&
        predNactenim.warehouses.length === 0;
      const pribyloBehemCteni = prazdnyZaklad && meziTim !== predNactenim;
      const spojeno = pribyloBehemCteni ? sloucData(predNactenim, meziTim, zDatabaze) : zDatabaze;
      nactenoRef.current = true;
      /* Produkt přidaný před dočtením nese počet kusů ještě ve starém tvaru
         (jedno číslo), protože v tu chvíli nebyl znám žádný sklad. Teď už
         sklady známe, tak se kusy zařadí do výchozího. */
      setData(pribyloBehemCteni ? sladitSeSklady(spojeno, spojeno.warehouses) : spojeno);
    })();
    return () => {
      cancelled = true;
    };
  }, [activeServiceId]);

  // Po vlastním uložení neřešit realtime reload (zabrání smyčce: save → realtime → setData → save)
  const lastSaveAtRef = useRef<number>(0);
  // Save inventory to DB when data changes – debounced, max jeden toast za chybu
  const saveErrorToastRef = useRef<number>(0);
  /* Stav, který tenhle klient naposledy viděl uložený. Posílá se do
     saveInventoryToDb, aby zapsalo jen rozdíl – jinak by starší kopie
     přepsala cizí úpravy (typicky obrázky na null). */

  const dataRef = useRef(data);
  /* Doběhlo první čtení skladu z databáze? Dokud ne, nevíme, jaké sklady
     servis má – a nesmíme si žádný domýšlet (viz `addProduct`). */
  const nactenoRef = useRef(false);
  const sluzbaRef = useRef(activeServiceId);
  /* Zápis do refů patří do efektu, ne do renderu (React Compiler:
     „Cannot access refs during render“). Efekt běží po každém renderu,
     takže než se stihne spustit jakákoli událost, jsou hodnoty aktuální. */
  useEffect(() => {
    dataRef.current = data;
    sluzbaRef.current = activeServiceId;
  });

  /* Hláška o uložení se drží tady a vypíše se, až databáze potvrdí zápis.
     Dřív se volala hned po setData, takže hlásila jen změnu v paměti –
     a když zápis neprošel, uživatel se to nedozvěděl. */
  const cekaHlaska = useRef<string | null>(null);
  /* Vědomá změna bez hlášky (klik na „+"/„−"): uložit hned, ale netoastovat.
     S výchozím odkladem 1,2 s se změna ztratila, když uživatel hned zavřel
     aplikaci nebo přenačetl stránku. */
  const rychleUlozeni = useRef(false);

  const ulozSklad = useCallback(async (kdo: string) => {
    const sid = sluzbaRef.current;
    if (!sid) return;
    /* Dokud nevíme, co je v databázi, nesmíme zapisovat vůbec. Bez snímku
       jde saveInventoryToDb do režimu „zapiš všechno a smaž, co v datech
       není“ – a data jsou při odchodu před dokončením načtení prázdná.
       Přesně tímhle jsem smazal sklad: odchod ze Skladu do 300 ms od
       otevření uložil prázdno.

       Čekat se ale musí, ne to vzdát: tichým `return` se ztrácel produkt
       přidaný dřív, než se sklad dočetl. Efekt s odkladem se znovu spustí
       až při další změně dat, takže se na zápis nikdy nedošlo a produkt
       zmizel při prvním obnovení stránky – bez jediné hlášky. */
    const drive = snimekProServis(sid);
    const k = dataRef.current;
    if (!drive) {
      // Prázdný sklad bez snímku nemá co ztratit – čekat na načtení nemá smysl.
      const maCoUlozit = k.products.length > 0 || k.productCategories.length > 0 || k.warehouses.length > 0;
      if (!maCoUlozit) return;
      // Kdyby načtení skončilo chybou, snímek nepřijde nikdy; po minutě to vzdáme
      // a řekneme to nahlas, ať uživatel data nepovažuje za uložená.
      cekaniNaSnimek += 1;
      if (cekaniNaSnimek > 60) {
        cekaniNaSnimek = 0;
        nahlasCekani(`sklad:${sid}`, null);
        reportError({
          code: "inventory.snimek_chybi",
          error: new Error("Sklad se nenačetl, změny nejde bezpečně uložit."),
          userMessage: "Sklad se nepodařilo načíst, proto se změny neuložily. Otevřete Sklad znovu.",
          source: kdo,
        });
        return;
      }
      nahlasCekani(`sklad:${sid}`, "Sklad · čeká na načtení");
      naplanujOpakovaniSkladu(1000);
      return;
    }
    cekaniNaSnimek = 0;

    /* Snímek je mimo komponentu, takže po návratu na Sklad existuje dřív,
       než se data stihnou načíst – a `data` jsou v tu chvíli prázdná.
       Rozdíl proti neprázdnému snímku by pak znamenal „smaž všechno“.
       3. 9. z toho byly chyby „Poslední sklad servisu nejde smazat“
       a porušený unikátní index na výchozí sklad; nebýt těch dvou
       pojistek v databázi, smazalo by to produkty. */
    const prazdno = k.products.length === 0 && k.productCategories.length === 0 && k.warehouses.length === 0;
    const drivNeco = drive.products.length > 0 || drive.productCategories.length > 0 || drive.warehouses.length > 0;
    if (prazdno && drivNeco) return;

    /* Značka se staví PŘED zápisem, ne až po něm. Ukládání je několik
       požadavků za sebou a hned ten první vyvolá realtime událost; její
       přenačtení má 800ms prodlevu, takže dobíhalo ještě během zápisu.
       setData(res.data) pak přepsalo rozdělaná data i snímek – množství
       v inventory_stock se zapisuje až po produktech, takže reload viděl
       produkt s nulou a další uložení to vyhodnotilo jako „ubyly kusy“. */
    lastSaveAtRef.current = Date.now();
    const r = await saveInventoryToDb(sid, k, drive);
    if (!r.error) {
      posledniUlozeno = { sid, data: k };
      lastSaveAtRef.current = Date.now();
      rychleUlozeni.current = false;
      zapomenRozdelano(sid);
      nahlasCekani(`sklad:${sid}`, null);
      zrusOpakovaniSkladu();
      if (cekaHlaska.current) {
        showToast(cekaHlaska.current, "success");
        cekaHlaska.current = null;
      }
      oznamZmenuKatalogu(sid);
      return;
    }
    cekaHlaska.current = null;
    const now = Date.now();
    if (now - saveErrorToastRef.current > 5000) {
      saveErrorToastRef.current = now;
      reportError({
        code: "inventory.save_failed",
        error: r.error,
        userMessage: "Sklad se nepodařilo uložit: " + r.error + " Zkouším dál, změny se neztratí.",
        source: kdo,
      });
    }
    // Vidět v ukazateli neuložených změn a zkusit znovu, dokud to neprojde.
    nahlasCekani(`sklad:${sid}`, "Sklad · neuložené změny", r.error);
    // Chybu, kterou opakování nespraví (chybí právo), nemá smysl zkoušet
    // každých osm vteřin až do vypnutí notebooku – zůstane jen v ukazateli.
    if (!jeTrvalaChyba(r.error)) naplanujOpakovaniSkladu(OPAKOVAT_PO_MS);
  }, []);

  /* Opakování běží i po odchodu ze Skladu (jinak by odchod na jinou stránku
     změnu zahodil), takže musí volat aktuální funkci, ne tu zachycenou
     v okamžiku selhání. */
  useEffect(() => {
    ulozSkladZnovu = (kdo) => { void ulozSklad(kdo); };
  }, [ulozSklad]);

  useEffect(() => {
    if (!activeServiceId) return;
    // Po vědomé akci (uložení produktu) krátce, ať potvrzení přijde hned;
    // u průběžných změn se drží delší prodleva.
    /* Pojistka pro případ, že mezi změnou a zápisem někdo zavře aplikaci.
       Píše se hned, zápis do databáze má odklad. */
    const zaklad = snimekProServis(activeServiceId);
    if (zaklad && (data.products.length > 0 || data.productCategories.length > 0 || data.warehouses.length > 0)) {
      ulozRozdelano(activeServiceId, data, zaklad);
    }
    const t = setTimeout(() => { ulozSklad("Inventory.saveInventory"); }, cekaHlaska.current || rychleUlozeni.current ? 150 : 1200);
    return () => clearTimeout(t);
  }, [activeServiceId, data, ulozSklad]);

  /* Dopsání při skutečném odchodu ze Skladu. Dřív viselo na úklidu efektu
     výš, jenže ten běží po KAŽDÉ změně dat – a v tu chvíli má dataRef ještě
     hodnotu z minulého renderu (úklidy běží před efekty). Ukládal se tak
     předchozí stav a po návratu na Sklad i prázdná data. Prázdné pole
     dependencies znamená, že tohle se spustí jen při odmontování. */
  useEffect(() => {
    return () => { ulozSklad("Inventory.saveOnLeave"); };
  }, [ulozSklad]);

  /* Zavření panelu ani celého okna neproběhne přes odmontování komponenty,
     proto ještě tohle. `pagehide` chytí i Safari, kde se `beforeunload`
     někdy nespustí. */
  useEffect(() => {
    const dopis = () => { ulozSklad("Inventory.savePageHide"); };
    window.addEventListener("pagehide", dopis);
    window.addEventListener("beforeunload", dopis);
    return () => {
      window.removeEventListener("pagehide", dopis);
      window.removeEventListener("beforeunload", dopis);
    };
  }, [ulozSklad]);

  useEffect(() => {
    if (localStorage.getItem(PRODUCT_DISPLAY_MODE_KEY) === productDisplayMode) return;
    localStorage.setItem(PRODUCT_DISPLAY_MODE_KEY, productDisplayMode);
    window.dispatchEvent(new CustomEvent(INVENTORY_DISPLAY_MODE_EVENT));
  }, [productDisplayMode]);

  // Zobrazení skladu nastavené na jiném zařízení dorazí přes
  // personalPreferencesSync rovnou do localStorage – bez tohohle
  // posluchače by se projevilo až po refreshi.
  useEffect(() => {
    const onExternalChange = () => {
      const saved = localStorage.getItem(PRODUCT_DISPLAY_MODE_KEY) as "grid" | "list" | "compact" | null;
      if (saved) setProductDisplayMode((prev) => (prev === saved ? prev : saved));
    };
    window.addEventListener(INVENTORY_DISPLAY_MODE_EVENT, onExternalChange);
    return () => window.removeEventListener(INVENTORY_DISPLAY_MODE_EVENT, onExternalChange);
  }, []);

  /* Přenačtení po zavření importu.
     Dřív se to pouštělo i při prvním vykreslení (`!showImport` platí od
     začátku) a přepsalo to data načtená hlavním efektem – včetně změn, které
     se po restartu aplikace teprve doplňovaly z rozdělaného stavu. */
  const bylOtevrenyImport = useRef(false);
  useEffect(() => {
    if (showImport) {
      bylOtevrenyImport.current = true;
      return;
    }
    if (!bylOtevrenyImport.current || !activeServiceId) return;
    bylOtevrenyImport.current = false;
    loadInventoryFromDb(activeServiceId).then((res) => {
      // dataRef spolu se snímkem – viz prenacistSklad.
      if (!res.error) { posledniUlozeno = { sid: activeServiceId, data: res.data }; dataRef.current = res.data; setData(res.data); }
    });
  }, [showImport, activeServiceId]);

  /* Dodavatelé, objednávky a rezervace – načíst při otevření a po každém
     zápisu. Bez realtime; stránka je jediný klient, který je mění. */
  const prenacistObjednavky = useCallback(async () => {
    const sid = sluzbaRef.current;
    if (!sid) {
      setSuppliers([]);
      setOrders([]);
      setReservations(new Map());
      setPoNedostupne(false);
      return;
    }
    const [s, o, r] = await Promise.all([loadSuppliers(sid), loadOrders(sid), loadReservations(sid)]);
    if (sluzbaRef.current !== sid) return;
    setSuppliers(s.data);
    setOrders(o.data);
    setReservations(r.data);
    setPoNedostupne(!!(s.nedostupne || o.nedostupne));
    const chyba = [s, o, r].find((x) => x.error && !x.nedostupne);
    if (chyba) reportSilent({ code: "inventory.po.load_failed", error: chyba.error, source: "Inventory.prenacistObjednavky", serviceId: sid });
  }, []);

  useEffect(() => {
    void prenacistObjednavky();
  }, [activeServiceId, prenacistObjednavky]);

  /* Odkaz z detailu zakázky („Objednat u dodavatele“ → toast → Sklad →
     Objednávky): App přepne stránku, tady se přepne záložka a otevře
     objednávka. Návrh vznikl na jiné stránce, proto se objednávky
     přenačtou – jinak by v seznamu ještě nebyl. */
  const [otevritObjednavkuId, setOtevritObjednavkuId] = useState<string | null>(null);
  useEffect(() => {
    const onNav = (e: Event) => {
      const d = (e as CustomEvent<{ page?: string; subsection?: string; openOrderId?: string }>).detail;
      if (d?.page !== "inventory" || d.subsection !== "orders") return;
      setZalozka("orders");
      setOtevritObjednavkuId(typeof d.openOrderId === "string" ? d.openOrderId : null);
      void prenacistObjednavky();
    };
    window.addEventListener("jobsheet:navigate", onNav);
    return () => window.removeEventListener("jobsheet:navigate", onNav);
  }, [prenacistObjednavky]);

  /* Přenačtení zásoby z databáze – po přijetí objednávky kusy přičetl
     server. Snímek se posune s daty, ať debounce nemá co ukládat. */
  const prenacistSklad = useCallback(async () => {
    const sid = sluzbaRef.current;
    if (!sid) return;
    const res = await loadInventoryFromDb(sid);
    if (res.error || sluzbaRef.current !== sid) return;
    lastSaveAtRef.current = Date.now();
    posledniUlozeno = { sid, data: res.data };
    /* dataRef se posouvá spolu se snímkem, ne až efektem po překreslení.
       Jinak v mezeře mezi nimi (desítky ms) platí „snímek = nová data,
       dataRef = stará“ a každé uložení v tu chvíli – typicky beforeunload
       při obnovení stránky hned po „Přijato 1 ks“ – zapíše starou zásobu
       zpět přes tu, kterou právě přičetl server (E2E objednavky-dilu,
       run 48069912948: 38 → 37). */
    dataRef.current = res.data;
    setData(res.data);
  }, []);

  const ulozitDodavatele = useCallback(async (input: SupplierInput): Promise<Supplier | null> => {
    const r = await saveSupplier(sluzbaRef.current, input);
    if (!r.data) {
      reportError({
        code: "inventory.po.supplier_save_failed",
        error: r.error,
        userMessage: r.nedostupne ? HLASKA_NEDOSTUPNE : `Dodavatele se nepodařilo uložit: ${r.error ?? "neznámá chyba"}`,
        source: "Inventory.ulozitDodavatele",
      });
      return null;
    }
    const ulozeny = r.data;
    setSuppliers((list) => (list.some((s) => s.id === ulozeny.id) ? list.map((s) => (s.id === ulozeny.id ? ulozeny : s)) : [...list, ulozeny]));
    showToast(input.id ? "Dodavatel upraven" : "Dodavatel přidán", "success");
    return ulozeny;
  }, []);

  const smazatDodavatele = useCallback(async (id: string): Promise<boolean> => {
    const r = await deleteSupplier(id);
    if (!r.data) {
      reportError({
        code: "inventory.po.supplier_delete_failed",
        error: r.error,
        userMessage: r.nedostupne ? HLASKA_NEDOSTUPNE : `Dodavatele se nepodařilo smazat: ${r.error ?? "neznámá chyba"}`,
        source: "Inventory.smazatDodavatele",
      });
      return false;
    }
    setSuppliers((list) => list.filter((s) => s.id !== id));
    showToast("Dodavatel smazán", "success");
    return true;
  }, []);

  /** Kusy objednané a dosud nepřijaté, po produktech. */
  const naCeste = useMemo(() => onOrderQty(orders), [orders]);
  const aktivnichObjednavek = useMemo(() => orders.filter((o) => o.status === "draft" || o.status === "ordered").length, [orders]);

  /* Produkty, kterým chybí kusy do minima i po započtení objednaných.
     `qty` je, kolik ještě doplnit do návrhů – co už v návrhu leží, se
     podruhé nenavrhuje. Nula skladem se počítá taky; dlaždice ji vede
     zvlášť jako „vyprodáno“, ale objednat se má stejně. */
  const chybejici = useMemo(() => {
    const vNavrzich = new Map<string, number>();
    for (const o of orders) {
      if (o.status !== "draft") continue;
      for (const it of o.items) vNavrzich.set(it.productId, (vNavrzich.get(it.productId) ?? 0) + it.qty);
    }
    const out: { p: Product; qty: number }[] = [];
    for (const p of data.products) {
      const chybi = minimalniZasoba(p) - p.stock - (naCeste.get(p.id) ?? 0);
      if (chybi <= 0) continue;
      out.push({ p, qty: Math.max(0, chybi - (vNavrzich.get(p.id) ?? 0)) });
    }
    return out;
  }, [data.products, orders, naCeste]);

  /** Přidá kusy do návrhu objednávky dodavatele; návrh založí, když chybí. */
  const doNavrhu = async (
    supplierId: string | null,
    pridat: { productId: string; qty: number; unitPrice: number | null }[],
  ): Promise<PoVysledek<PurchaseOrder | null>> => {
    const navrh = orders.find((o) => o.status === "draft" && o.supplierId === supplierId);
    if (!navrh) return createOrder(sluzbaRef.current, supplierId, pridat);
    const polozky: OrderItemInput[] = navrh.items.map((it) => ({
      id: it.id, productId: it.productId, qty: it.qty, unitPrice: it.unitPrice, ticketId: it.ticketId, receivedQty: it.receivedQty,
    }));
    for (const n of pridat) {
      const ex = polozky.find((it) => it.productId === n.productId);
      if (ex) ex.qty += n.qty;
      else polozky.push({ productId: n.productId, qty: n.qty, unitPrice: n.unitPrice });
    }
    const r = await updateItems(navrh.id, polozky);
    return { data: r.error ? null : { ...navrh, items: r.data }, error: r.error, nedostupne: r.nedostupne };
  };

  /** Tlačítko „Objednat“ u produktu: 1 ks do návrhu u jeho dodavatele. */
  const objednatProdukt = async (p: Product) => {
    if (poNedostupne) {
      showToast(HLASKA_NEDOSTUPNE, "info");
      return;
    }
    if (!p.supplierId) {
      showToast("Nastavte dodavatele v úpravě produktu", "info");
      return;
    }
    const r = await doNavrhu(p.supplierId, [{ productId: p.id, qty: 1, unitPrice: p.purchasePrice ?? null }]);
    if (!r.data) {
      reportError({
        code: "inventory.po.add_item_failed",
        error: r.error,
        userMessage: r.nedostupne ? HLASKA_NEDOSTUPNE : `Do objednávky se nepodařilo přidat: ${r.error ?? "neznámá chyba"}`,
        source: "Inventory.objednatProdukt",
      });
      return;
    }
    await prenacistObjednavky();
    showToast(`1 ks přidán do návrhu ${r.data.number}`, "success");
  };

  /* „Navrhnout objednávku pod minimem“: pro každého dodavatele jeden
     návrh, produkty bez dodavatele do návrhu „Bez dodavatele“. */
  const navrhnoutObjednavku = async () => {
    if (navrhuji) return;
    const kDoplneni = chybejici.filter((x) => x.qty > 0);
    if (kDoplneni.length === 0) {
      showToast("Všechny produkty pod minimem už jsou v návrzích objednávek", "info");
      return;
    }
    setNavrhuji(true);
    try {
      const skupiny = new Map<string | null, { productId: string; qty: number; unitPrice: number | null }[]>();
      for (const { p, qty } of kDoplneni) {
        const klic = p.supplierId ?? null;
        const list = skupiny.get(klic) ?? [];
        list.push({ productId: p.id, qty, unitPrice: p.purchasePrice ?? null });
        skupiny.set(klic, list);
      }
      let hotovo = 0;
      let bezDodavatele = 0;
      let chyba: string | undefined;
      for (const [supplierId, polozky] of Array.from(skupiny.entries())) {
        const r = await doNavrhu(supplierId, polozky);
        if (!r.data) {
          chyba = r.nedostupne ? HLASKA_NEDOSTUPNE : r.error ?? "neznámá chyba";
          continue;
        }
        hotovo += 1;
        if (supplierId === null) bezDodavatele = polozky.length;
      }
      await prenacistObjednavky();
      if (chyba) {
        reportError({ code: "inventory.po.propose_failed", error: chyba, userMessage: `Návrh objednávky se nepodařilo založit: ${chyba}`, source: "Inventory.navrhnoutObjednavku" });
      }
      if (hotovo > 0) {
        const zaklad = sklonuj(hotovo, ["návrh objednávky doplněn", "návrhy objednávek doplněny", "návrhů objednávek doplněno"]);
        showToast(
          bezDodavatele > 0 ? `${zaklad}; ${sklonuj(bezDodavatele, ["produkt nemá", "produkty nemají", "produktů nemá"])} dodavatele` : zaklad,
          "success",
        );
      }
    } finally {
      setNavrhuji(false);
    }
  };

  /** Štítky „Objednáno N ks“ a „Rezervováno N“ u produktu. */
  const stitkyObjednavek = (p: Product) => {
    const objednano = naCeste.get(p.id) ?? 0;
    const rezervovano = reservations.get(p.id) ?? 0;
    if (objednano <= 0 && rezervovano <= 0) return null;
    return (
      <>
        {objednano > 0 && (
          <Pill color="var(--info-text)" title="Kusy v objednávkách, které ještě nedorazily" style={{ whiteSpace: "nowrap" }}>
            Objednáno {objednano} ks
          </Pill>
        )}
        {rezervovano > 0 && (
          <Pill title="Kusy rezervované pro zakázky" style={{ whiteSpace: "nowrap" }}>
            Rezervováno {rezervovano}
          </Pill>
        )}
      </>
    );
  };

  /** Pole „Objednávání u dodavatele“ ve formuláři produktu (nový i úprava). */
  const poleObjednavani = (
    v: { purchasePrice?: string; minStock: string; supplierId: string; supplierSku: string },
    zmen: (patch: Partial<{ purchasePrice: string; minStock: string; supplierId: string; supplierSku: string }>) => void,
    kde: "new" | "edit",
    styl: React.CSSProperties,
  ) => {
    const popisek: React.CSSProperties = { fontSize: 12, color: "var(--muted)", marginBottom: 4, display: "block" };
    return (
      <div style={{ display: "grid", gap: 8 }}>
        <div style={{ display: "grid", gridTemplateColumns: v.purchasePrice !== undefined ? "1fr 1fr" : "1fr", gap: 8 }}>
          {v.purchasePrice !== undefined && (
            <div>
              <label style={popisek}>Nákupní cena (Kč)</label>
              <input
                type="number"
                placeholder="0"
                title="Za kolik díl nakupujete. Nepovinné. Do veřejného API se neposílá, dokud si to nezapnete."
                value={v.purchasePrice}
                onChange={(e) => zmen({ purchasePrice: e.target.value })}
                style={styl}
              />
            </div>
          )}
          <div>
            <label style={popisek}>Minimální zásoba (ks)</label>
            <input
              type="number"
              min={0}
              placeholder="5"
              title="Pod tímhle množstvím je produkt „pod minimem“ a navrhne se k objednání. Prázdné = 5 ks."
              value={v.minStock}
              onChange={(e) => zmen({ minStock: e.target.value })}
              style={styl}
            />
          </div>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
          <div>
            <label style={popisek}>Dodavatel</label>
            <select
              aria-label="Dodavatel"
              value={v.supplierId}
              disabled={poNedostupne}
              title={poNedostupne ? HLASKA_NEDOSTUPNE : "Od koho se díl objednává. Objednávky se seskupují podle dodavatele."}
              onChange={(e) => {
                if (e.target.value === NOVY_DODAVATEL) {
                  setDodavatelPro(kde);
                  return;
                }
                zmen({ supplierId: e.target.value });
              }}
              style={styl}
            >
              <option value="">Bez dodavatele</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
              <option value={NOVY_DODAVATEL}>Nový dodavatel…</option>
            </select>
          </div>
          <div>
            <label style={popisek}>Kód u dodavatele</label>
            <input
              placeholder="Číslo dílu v katalogu dodavatele"
              title="Uvede se v textu objednávky, aby dodavatel věděl, co přesně posílá."
              value={v.supplierSku}
              onChange={(e) => zmen({ supplierSku: e.target.value })}
              style={styl}
            />
          </div>
        </div>
      </div>
    );
  };

  // Realtime: přenačíst jen při změně od jiného klienta; debounce + ignorovat reload chvíli po vlastním save (zabrání záplavě requestů)
  useEffect(() => {
    if (!activeServiceId || !supabase) return;
    const topic = `inventory:${activeServiceId}`;
    let reloadTimer: ReturnType<typeof setTimeout> | null = null;
    const reloadInventory = () => {
      if (reloadTimer) clearTimeout(reloadTimer);
      reloadTimer = setTimeout(() => {
        reloadTimer = null;
        if (Date.now() - lastSaveAtRef.current < 4000) return; // vlastní save – nepřenačítat
        loadInventoryFromDb(activeServiceId).then((res) => {
          if (res.error) return;
          /* Změna od kolegy nesmí přepsat, co má tenhle člověk rozdělané.
             Dřív se místní stav prostě zahodil – stačilo, aby v tu chvíli
             kdokoli jiný sáhl na jakýkoli produkt, a rozepsaná úprava
             (i právě přidaný kus) byla pryč bez jediné hlášky.
             Snímek se posune na čerstvá data z databáze; odložené uložení
             pak zapíše rozdíl, tedy jen vlastní změny. */
          const drivejsiSnimek = snimekProServis(activeServiceId);
          const maNeulozene =
            !!drivejsiSnimek && JSON.stringify(dataRef.current) !== JSON.stringify(drivejsiSnimek);
          posledniUlozeno = { sid: activeServiceId, data: res.data };
          if (maNeulozene && drivejsiSnimek) {
            /* Vlastní rozdělané změny se spojí s tím, co přišlo od kolegy.
               Dřív se tady jen naplánovalo uložení místního stavu – a protože
               se sklad ukládá jako celý snímek, smazalo to kolegovi všechno,
               co mezitím přidal. */
            const slouceno = sloucData(drivejsiSnimek, dataRef.current, res.data);
            dataRef.current = slouceno;
            setData(slouceno);
            naplanujOpakovaniSkladu(300);
            return;
          }
          // dataRef spolu se snímkem – viz prenacistSklad.
          dataRef.current = res.data;
          setData(res.data);
        });
      }, 800);
    };
    /* Katalog zařízení taky s odkladem. Uložení ceníku zapisuje celý snímek,
       takže jedno uložení pošle realtime událost za každou značku, model
       i opravu – u servisu s tisíci řádky tisíce událostí. Bez odkladu
       z každé vzešlo vlastní načtení celého katalogu (čtyři dotazy), prohlížeč
       je nestíhal (net::ERR_INSUFFICIENT_RESOURCES) a padaly i úplně cizí
       požadavky, třeba statistiky („Failed to fetch“, průzkumník v E2E). */
    let devicesReloadTimer: ReturnType<typeof setTimeout> | null = null;
    const reloadDevices = () => {
      if (devicesReloadTimer) clearTimeout(devicesReloadTimer);
      devicesReloadTimer = setTimeout(() => {
        devicesReloadTimer = null;
        void loadDevicesFromDb(activeServiceId).then((r) => { if (!r.error) setDevicesData(r.data); });
      }, 800);
    };
    const channel = supabase
      .channel(topic)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "inventory_products", filter: `service_id=eq.${activeServiceId}` },
        reloadInventory
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "inventory_product_categories", filter: `service_id=eq.${activeServiceId}` },
        reloadInventory
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "device_brands", filter: `service_id=eq.${activeServiceId}` },
        reloadDevices
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "device_categories", filter: `service_id=eq.${activeServiceId}` },
        reloadDevices
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "device_models", filter: `service_id=eq.${activeServiceId}` },
        reloadDevices
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "repairs", filter: `service_id=eq.${activeServiceId}` },
        reloadDevices
      )
      .subscribe();
    return () => {
      if (reloadTimer) clearTimeout(reloadTimer);
      if (devicesReloadTimer) clearTimeout(devicesReloadTimer);
      if (supabase) supabase.removeChannel(channel);
    };
  }, [activeServiceId]);

  const border = "1px solid var(--border)";
  const card: React.CSSProperties = {
    border,
    borderRadius: "var(--radius-lg)",
    background: "var(--panel)",
    backdropFilter: "var(--blur)",
    WebkitBackdropFilter: "var(--blur)",
    padding: 16,
    boxShadow: "var(--shadow-soft)",
    color: "var(--text)",
    display: "flex",
    flexDirection: "column",
  };

  const inputStyle: React.CSSProperties = {
    width: "100%",
    padding: "10px 12px",
    borderRadius: 12,
    border,
    outline: "none",
    background: "var(--panel)",
    backdropFilter: "var(--blur)",
    WebkitBackdropFilter: "var(--blur)",
    color: "var(--text)",
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Arial, sans-serif",
    transition: "var(--transition-smooth)",
    boxShadow: "var(--shadow-soft)",
  };




  const arrowBtn = (disabled: boolean): React.CSSProperties => ({
    background: "none",
    border: "none",
    color: disabled ? "var(--muted)" : "var(--accent)",
    cursor: disabled ? "not-allowed" : "pointer",
    fontSize: 16,
    fontWeight: 900,
    padding: 4,
    opacity: disabled ? 0.3 : 1,
  });

  // Brands, categories and models are loaded from Devices - no add/edit/delete functions needed

  const addProductCategory = () => {
    if (!newProductCategoryName.trim()) {
      reportError({
        code: "inventory.add_product_category_failed",
        error: undefined,
        userMessage: "Zadejte název kategorie",
        source: "Inventory.addProductCategory",
      });
      return;
    }
    const category: ProductCategory = {
      id: uuid(),
      name: newProductCategoryName.trim(),
      modelIds: [], // začíná bez modelů, uživatel si je přidá
      createdAt: new Date().toISOString(),
    };
    setData((d) => ({ ...d, productCategories: [...d.productCategories, category] }));
    setNewProductCategoryName("");
    cekaHlaska.current = "Kategorie produktů přidána";
  };

  const deleteProductCategory = (id: string) => {
    setData((d) => ({
      ...d,
      productCategories: d.productCategories.filter((c) => c.id !== id),
      products: d.products.map((p) => (p.categoryId === id ? { ...p, categoryId: undefined } : p)),
    }));
    if (selectedProductCategoryId === id) setSelectedProductCategoryId(null);
    cekaHlaska.current = "Kategorie produktů smazána";
  };

  const updateProductCategory = (id: string, name: string) => {
    setData((d) => ({
      ...d,
      productCategories: d.productCategories.map((c) => (c.id === id ? { ...c, name } : c)),
    }));
    setEditingProductCategory(null);
    cekaHlaska.current = "Kategorie produktů upravena";
  };

  const toggleProductCategoryForModel = (categoryId: string, modelId: string) => {
    setData((d) => ({
      ...d,
      productCategories: d.productCategories.map((c) =>
        c.id === categoryId
          ? {
              ...c,
              modelIds: (c.modelIds || []).includes(modelId)
                ? (c.modelIds || []).filter((id) => id !== modelId)
                : [...(c.modelIds || []), modelId],
            }
          : c
      ),
    }));
  };

  const addProduct = () => {
    if (!newProduct.name.trim()) return;
    const modelIds = newProductUnassigned ? [] : (selectedModelId ? [selectedModelId] : []);
    const stock = parseInt(newProduct.stock) || 0;
    /*
     * Bez skladu se počáteční počet kusů nemá kam zapsat. Dřív se tiše
     * zahodil: produkt se založil s nulou a nikdo se nedozvěděl, že zadané
     * množství zmizelo.
     *
     * Servisu, který ještě žádný sklad nemá, se proto založí „Hlavní sklad“ –
     * ve stejném `setData` jako produkt, jinak by kusy mířily do skladu,
     * který v datech ještě není, a zápis do databáze by narazil na cizí klíč.
     */
    let doplnenySklad: Warehouse | null = null;
    let cilovySklad = newProductWarehouseId || vychoziSklad(data.warehouses);
    /* Sklad si domýšlíme jen tehdy, když už víme, že servis opravdu žádný
       nemá. Dokud se sklad čte, je `data.warehouses` prázdné jen proto, že
       ještě nedoběhlo čtení – založit tu vlastní „Hlavní sklad“ by servisu
       udělalo dva. */
    if (stock > 0 && !cilovySklad && nactenoRef.current) {
      doplnenySklad = novyVychoziSklad();
      cilovySklad = doplnenySklad.id;
    }
    const stavy = stock > 0 && cilovySklad ? { [cilovySklad]: stock } : {};
    /* Když sklad ještě neznáme, počet kusů se schová do starého tvaru
       (jedno číslo). Načtení ho pak zařadí do výchozího skladu; kdyby se
       tu zapsala nula, zadané kusy by byly pryč. */
    const pocetKusu = stock > 0 && !cilovySklad ? stock : celkemKusu(stavy);

    if (stock < 1) {
      setLowStockCallback(() => () => {
        const product: Product = {
          id: uuid(),
          name: newProduct.name.trim(),
          modelIds,
          stock: pocetKusu,
          stockByWarehouse: stavy,
          price: parseFloat(newProduct.price) || 0,
          purchasePrice: newProduct.purchasePrice.trim() === "" ? null : parseFloat(newProduct.purchasePrice),
          sku: newProduct.sku.trim() || undefined,
          description: newProduct.description.trim() || undefined,
          imageUrl: newProduct.imageUrl || undefined,
          repairIds: newProduct.repairIds.length > 0 ? newProduct.repairIds : undefined,
          categoryId: newProduct.categoryId || undefined,
          minStock: celeNeboNull(newProduct.minStock),
          supplierId: newProduct.supplierId || null,
          supplierSku: newProduct.supplierSku.trim() || null,
          createdAt: new Date().toISOString(),
        };
        setData((d) => ({
          ...d,
          warehouses: doplnenySklad ? [...d.warehouses, doplnenySklad] : d.warehouses,
          products: [...d.products, product],
        }));
        setNewProduct({ name: "", stock: "", price: "", purchasePrice: "", minStock: "", supplierId: "", supplierSku: "", sku: "", description: "", modelIds: [], imageUrl: "", repairIds: [], categoryId: "" });
        cekaHlaska.current = "Produkt přidán";
      });
      setLowStockDialogOpen(true);
      return;
    }

    const product: Product = {
      id: uuid(),
      name: newProduct.name.trim(),
      modelIds,
      stock: pocetKusu,
      stockByWarehouse: stavy,
      price: parseFloat(newProduct.price) || 0,
          purchasePrice: newProduct.purchasePrice.trim() === "" ? null : parseFloat(newProduct.purchasePrice),
      sku: newProduct.sku.trim() || undefined,
      description: newProduct.description.trim() || undefined,
      imageUrl: newProduct.imageUrl || undefined,
      repairIds: newProduct.repairIds.length > 0 ? newProduct.repairIds : undefined,
      categoryId: newProduct.categoryId || undefined,
      minStock: celeNeboNull(newProduct.minStock),
      supplierId: newProduct.supplierId || null,
      supplierSku: newProduct.supplierSku.trim() || null,
      createdAt: new Date().toISOString(),
    };
    setData((d) => ({
      ...d,
      warehouses: doplnenySklad ? [...d.warehouses, doplnenySklad] : d.warehouses,
      products: [...d.products, product],
    }));
    setNewProduct({ name: "", stock: "", price: "", purchasePrice: "", minStock: "", supplierId: "", supplierSku: "", sku: "", description: "", modelIds: [], imageUrl: "", repairIds: [], categoryId: "" });
    cekaHlaska.current = "Produkt přidán";
  };

  // Brands, categories and models are managed in Devices page - no delete functions needed

  const deleteProduct = (id: string) => {
    setData((d) => ({ ...d, products: d.products.filter((p) => p.id !== id) }));
    // Hláška až po potvrzení z databáze – jinak by „smazáno" tvrdila i změna,
    // která se neuložila a po obnovení stránky je produkt zpátky.
    cekaHlaska.current = "Produkt smazán";
  };

  const askDeleteProduct = (p: Product) => {
    setDeleteProductInfo({ id: p.id, name: p.name, kusy: p.stock, rezervovano: reservations.get(p.id) ?? 0 });
  };

  /**
   * Přidání/odebrání kusu v konkrétním skladu, přímo v seznamu. Bez
   * potvrzovacího dialogu – varování u nulového skladu má smysl při ruční
   * editaci, ne u klikání na „−“. Do databáze to jde skoro hned – počet kusů
   * je vědomá akce, kterou uživatel po kliknutí považuje za hotovou.
   */
  const adjustStock = (id: string, warehouseId: string, delta: number) => {
    rychleUlozeni.current = true;
    setData((d) => ({
      ...d,
      products: d.products.map((p) => {
        if (p.id !== id) return p;
        const stavy = { ...p.stockByWarehouse };
        const novy = Math.max(0, (stavy[warehouseId] ?? 0) + delta);
        // Nula se nedrží jako řádek – ať se „odepsáno“ nepletlo s „nikdy tu nebylo“.
        if (novy === 0) delete stavy[warehouseId];
        else stavy[warehouseId] = novy;
        return { ...p, stockByWarehouse: stavy, stock: celkemKusu(stavy) };
      }),
    }));
  };

  /** Naskladnění o `zmena` kusů do vybraného skladu. */
  const naskladnit = (productId: string, zmena: number) => {
    rychleUlozeni.current = true;
    let cil = restockWarehouseId || vychoziSklad(data.warehouses);
    /*
     * Servis bez skladu měl tlačítko „Naskladnit“ mrtvé: dialog se otevřel,
     * produkt se našel, kusy se zadaly – a odpovědí bylo „Servis nemá žádný
     * sklad“. Sklad si proto založíme sami, hned tady; zápis do dat musí
     * předcházet `adjustStock`, jinak by kusy ukazovaly na neexistující sklad.
     */
    if (!cil) {
      // Dokud se sklad čte, nevíme, jestli servis nějaký má – vlastní bychom
      // mu udělali druhý. Do dialogu se sice před dočtením nedá dostat
      // (nemá co nabídnout), ale hádat se tu nebude.
      if (!nactenoRef.current) {
        showToast("Sklad se ještě načítá, zkuste to za chvíli.", "error");
        return;
      }
      const doplneny = novyVychoziSklad();
      cil = doplneny.id;
      setData((d) => (d.warehouses.length > 0 ? d : { ...d, warehouses: [doplneny] }));
    }
    adjustStock(productId, cil, zmena);
    const kam = data.warehouses.length > 1
      ? ` (${data.warehouses.find((w) => w.id === cil)?.name ?? "sklad"})`
      : "";
    showToast(zmena > 0 ? `Přidáno ${zmena} ks${kam}` : `Odebráno ${Math.abs(zmena)} ks${kam}`, "success");
  };

  const addWarehouse = (name: string) => {
    const n = name.trim();
    if (!n) return;
    if (data.warehouses.some((w) => w.name.toLowerCase() === n.toLowerCase())) {
      showToast("Sklad s tímhle názvem už existuje", "error");
      return;
    }
    const w: Warehouse = {
      id: uuid(),
      name: n,
      // Výchozí je jen ten první; databáze víc než jeden stejně nepustí.
      isDefault: data.warehouses.length === 0,
      publicVisible: true,
      createdAt: new Date().toISOString(),
    };
    setData((d) => ({ ...d, warehouses: [...d.warehouses, w] }));
    showToast("Sklad přidán", "success");
  };

  const updateWarehouse = (id: string, zmena: Partial<Warehouse>) => {
    setData((d) => ({
      ...d,
      warehouses: d.warehouses.map((w) => {
        if (w.id === id) return { ...w, ...zmena };
        // Výchozí sklad je právě jeden – nastavením nového se ten starý zruší.
        if (zmena.isDefault === true) return { ...w, isDefault: false };
        return w;
      }),
    }));
  };

  const deleteWarehouse = (id: string) => {
    if (data.warehouses.length <= 1) {
      showToast("Poslední sklad nejde smazat", "error");
      return;
    }
    const kusy = data.products.reduce((a, p) => a + (p.stockByWarehouse[id] ?? 0), 0);
    const smazat = () => {
      setData((d) => {
        const zbytek = d.warehouses.filter((w) => w.id !== id);
        // Kdyby se mazal výchozí, musí ho někdo převzít.
        if (!zbytek.some((w) => w.isDefault) && zbytek[0]) zbytek[0] = { ...zbytek[0], isDefault: true };
        return {
          ...d,
          warehouses: zbytek,
          products: d.products.map((p) => {
            if (p.stockByWarehouse[id] === undefined) return p;
            const stavy = { ...p.stockByWarehouse };
            delete stavy[id];
            return { ...p, stockByWarehouse: stavy, stock: celkemKusu(stavy) };
          }),
        };
      });
      if (warehouseFilter === id) setWarehouseFilter("all");
      showToast("Sklad smazán", "success");
    };
    if (kusy > 0) {
      setDeleteWarehouseInfo({ id, kusy, onConfirm: smazat });
      return;
    }
    smazat();
  };

  // Brands, categories and models are managed in Devices page - no update functions needed

  const updateProduct = (id: string, productData: { name: string; stock: string; price: string; purchasePrice: string; minStock: string; supplierId: string; supplierSku: string; sku: string; description: string; imageUrl: string; repairIds: string[]; categoryId: string; modelIds: string[] }) => {
    const stock = parseInt(productData.stock) || 0;
    /* `stock` je jen součet přes sklady a do databáze se neposílá. Když se
       přepsal sám, karta i DB držely starý počet, ale KPI a filtry počítaly
       s novým. Rozdíl z formuláře proto jde do naskladňovacího skladu. */
    const sladitStavy = (p: Product): Pick<Product, "stock" | "stockByWarehouse"> => {
      const stavy = { ...p.stockByWarehouse };
      const cil = restockWarehouseId || vychoziSklad(data.warehouses);
      const rozdil = stock - celkemKusu(stavy);
      if (rozdil !== 0 && cil) {
        const novy = Math.max(0, (stavy[cil] ?? 0) + rozdil);
        if (novy === 0) delete stavy[cil];
        else stavy[cil] = novy;
      }
      return { stockByWarehouse: stavy, stock: celkemKusu(stavy) };
    };

    // Warning if stock would be less than 1
    if (stock < 1) {
      setLowStockCallback(() => () => {
        setData((d) => ({
          ...d,
          products: d.products.map((p) =>
            p.id === id
              ? {
                  ...p,
                  name: productData.name.trim(),
                  modelIds: productData.modelIds || [],
                  ...sladitStavy(p),
                  price: parseFloat(productData.price) || 0,
                  sku: productData.sku.trim() || undefined,
                  description: productData.description.trim() || undefined,
                  imageUrl: productData.imageUrl || undefined,
                  repairIds: productData.repairIds.length > 0 ? productData.repairIds : undefined,
                  categoryId: productData.categoryId || undefined,
                  purchasePrice: cisloNeboNull(productData.purchasePrice),
                  minStock: celeNeboNull(productData.minStock),
                  supplierId: productData.supplierId || null,
                  supplierSku: productData.supplierSku.trim() || null,
                }
              : p
          ),
        }));
        setEditingProduct(null);
        cekaHlaska.current = "Produkt upraven";
      });
      setLowStockDialogOpen(true);
      return;
    }
    
    setData((d) => ({
      ...d,
      products: d.products.map((p) =>
        p.id === id
          ? {
              ...p,
              name: productData.name.trim(),
              modelIds: productData.modelIds || [],
              ...sladitStavy(p),
              price: parseFloat(productData.price) || 0,
              sku: productData.sku.trim() || undefined,
              description: productData.description.trim() || undefined,
              imageUrl: productData.imageUrl || undefined,
              repairIds: productData.repairIds.length > 0 ? productData.repairIds : undefined,
              categoryId: productData.categoryId || undefined,
              purchasePrice: cisloNeboNull(productData.purchasePrice),
              minStock: celeNeboNull(productData.minStock),
              supplierId: productData.supplierId || null,
              supplierSku: productData.supplierSku.trim() || null,
            }
          : p
      ),
    }));
    setEditingProduct(null);
    cekaHlaska.current = "Produkt upraven";
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>, isEdit: boolean) => {
    const file = e.target.files?.[0];
    if (!file) return;
    
    if (!file.type.startsWith('image/')) {
      reportError({
        code: "inventory.file_failed",
        error: undefined,
        userMessage: 'Prosím vyberte obrázek',
        source: "Inventory.file",
      });
      return;
    }
    
    /* Obrázek jde do úložiště, do sloupce se ukládá jen adresa. Dřív se
       tady četl jako base64 přímo do dat skladu – každé uložení pak
       posílalo všechny fotky všech produktů znovu. Starší base64 hodnoty
       zůstávají funkční, `<img src>` i veřejné API berou obojí. */
    const sid = activeServiceId;
    if (!sid) return;

    setNahravamObrazek(true);
    const stary = isEdit ? editProductData.imageUrl : newProduct.imageUrl;
    // Nový produkt ještě nemá id; složka „nove“ nevadí, práva se řídí
    // podle prvního dílu cesty, tedy podle servisu.
    const kam = isEdit ? (editingProduct ?? "nove") : "nove";

    nahrajObrazekProduktu(supabase, sid, kam, file)
      .then((adresa) => {
        if (isEdit) setEditProductData((p) => ({ ...p, imageUrl: adresa }));
        else setNewProduct((p) => ({ ...p, imageUrl: adresa }));
        // Nahrazený obrázek v úložišti nenecháváme ležet.
        void smazObrazekProduktu(supabase, stary);
      })
      .catch((err) => {
        reportError({
          code: "inventory.image_upload_failed",
          error: err,
          userMessage: "Obrázek se nepodařilo nahrát: " + (err?.message ?? String(err)),
          source: "Inventory.handleImageUpload",
        });
      })
      .finally(() => setNahravamObrazek(false));
  };

  const availableRepairs = useMemo(() => {
    if (!selectedModelId) return [];
    return (devicesData.repairs || []).filter((r: any) => r.modelIds && r.modelIds.includes(selectedModelId));
  }, [selectedModelId, devicesData.repairs]);

  // Brands, categories and models are managed in Devices page - no reorder functions needed

  const filteredModels = useMemo(() => {
    return selectedCategoryId ? devicesData.models.filter((m) => m.categoryId === selectedCategoryId) : [];
  }, [devicesData.models, selectedCategoryId]);

  // Smart filtered products list for display
  /* Stejný štítek jako u zařízení – text, ne ikona: „jde tahle položka na
     web?“ nevystihne žádný piktogram. Skrytá kategorie schová i produkty
     pod sebou, stejně jako v API. Uloží se autosave efektem výš. */
  const prepnoutViditelnost = (druh: "productCategories" | "products", id: string) => {
    setData((d) => ({
      ...d,
      [druh]: (d[druh] as Array<{ id: string; publicVisible?: boolean }>).map((x) =>
        x.id === id ? { ...x, publicVisible: x.publicVisible === false } : x,
      ),
    }) as InventoryData);
  };

  /* Odklikat stovku produktů po jedné nikdo nebude. Působí jen na to, co je
     zrovna vidět podle filtrů. */
  const hromadnaViditelnost = (zverejnit: boolean) => {
    const dotcene = new Set(filteredProducts.map((p) => p.id));
    setData((d) => ({
      ...d,
      products: d.products.map((p) =>
        dotcene.has(p.id) ? { ...p, publicVisible: zverejnit } : p,
      ),
    }));
    showToast(
      `${zverejnit ? "Posílá se do API" : "Vyřazeno z API"}: ${dotcene.size} ${dotcene.size === 1 ? "produkt" : dotcene.size < 5 ? "produkty" : "produktů"}`,
      "success",
    );
  };

  const stitekViditelnosti = (
    druh: "productCategories" | "products",
    polozka: { id: string; publicVisible?: boolean },
  ) => {
    if (!ukazatViditelnost) return null;
    const skryto = polozka.publicVisible === false;
    return (
      <button
        onClick={(e) => {
          e.stopPropagation();
          prepnoutViditelnost(druh, polozka.id);
        }}
        title={
          skryto
            ? "Neposílá se do veřejného API skladu, včetně všeho pod tím. Kliknutím zařadíš."
            : "Posílá se do veřejného API skladu. Kliknutím vyřadíš i všechno pod tím."
        }
        style={{
          flexShrink: 0,
          border: `1px solid ${skryto ? "var(--warn, #e5a94a)" : "var(--border)"}`,
          background: "none",
          borderRadius: 999,
          padding: "1px 7px",
          fontSize: "var(--text-xs)",
          fontWeight: 700,
          lineHeight: 1.6,
          cursor: "pointer",
          color: skryto ? "var(--warn, #e5a94a)" : "var(--muted)",
        }}
      >
        {skryto ? "mimo API" : "v API"}
      </button>
    );
  };

  /* Všechno kromě filtru zásoby. Z toho se počítají čísla v přepínači
     (Skladem 12 · Vyprodáno 3…), aby seděla na to, co je zrovna vidět. */
  const produktyPredZasobou = useMemo(() => {
    let products = [...data.products];

    // Filter by brand (all products for models of this brand)
    if (selectedBrandId) {
      const brandCategoryIds = devicesData.categories
        .filter((c) => c.brandId === selectedBrandId)
        .map((c) => c.id);
      const brandModelIds = devicesData.models
        .filter((m) => brandCategoryIds.includes(m.categoryId))
        .map((m) => m.id);
      products = products.filter((p) => p.modelIds.some((mid) => brandModelIds.includes(mid)));
    }

    // Filter by category (all products for models of this category)
    if (selectedCategoryId) {
      const categoryModelIds = devicesData.models
        .filter((m) => m.categoryId === selectedCategoryId)
        .map((m) => m.id);
      products = products.filter((p) => p.modelIds.some((mid) => categoryModelIds.includes(mid)));
    }

    // Filter by model
    if (selectedModelId) {
      products = products.filter((p) => p.modelIds.includes(selectedModelId));
    }

    // Filter by product category
    if (selectedProductCategoryId) {
      products = products.filter((p) => p.categoryId === selectedProductCategoryId);
    }

    // Filter by search query
    if (productSearchQuery.trim()) {
      const query = productSearchQuery.toLowerCase();
      products = products.filter((p) =>
        p.name.toLowerCase().includes(query) ||
        (p.sku && p.sku.toLowerCase().includes(query)) ||
        (p.description && p.description.toLowerCase().includes(query))
      );
    }

    return products;
  }, [data.products, selectedBrandId, selectedCategoryId, selectedModelId, selectedProductCategoryId, productSearchQuery, devicesData]);

  const pocty = useMemo(() => {
    const p = produktyPredZasobou;
    return {
      all: p.length,
      inStock: p.filter((x) => x.stock > 0).length,
      lowStock: p.filter((x) => jePodMinimem(x)).length,
      outOfStock: p.filter((x) => x.stock === 0).length,
      noModels: p.filter((x) => x.modelIds.length === 0).length,
    };
  }, [produktyPredZasobou]);

  const skladyPobocky = useMemo(
    () => (activeBranchId ? data.warehouses.filter((w) => !w.branchId || w.branchId === activeBranchId) : data.warehouses),
    [data.warehouses, activeBranchId],
  );
  const filteredProducts = useMemo(
    () => produktyPredZasobou.filter(PODMINKA_ZASOBY[productStockFilter]),
    [produktyPredZasobou, productStockFilter],
  );

  /* Dlaždice nahoře počítají z celého skladu, ne z filtru – jsou to
     ukazatele stavu, ne shrnutí seznamu. Hodnota = kusy × nákupní cena;
     kde nákupní chybí, bere se prodejní, a dlaždice to řekne v tooltipu. */
  const kpi = useMemo(() => {
    let podMinimem = 0;
    let vyprodano = 0;
    let hodnota = 0;
    let bezNakupni = 0;
    for (const p of data.products) {
      if (p.stock === 0) vyprodano += 1;
      else if (jePodMinimem(p)) podMinimem += 1;
      const cena = p.purchasePrice ?? p.price;
      if (p.purchasePrice == null && p.stock > 0) bezNakupni += 1;
      hodnota += p.stock * (Number.isFinite(cena) ? cena : 0);
    }
    return { podMinimem, vyprodano, hodnota, bezNakupni };
  }, [data.products]);

  const vymazatFiltry = () => {
    setProductSearchQuery("");
    setSelectedBrandId(null);
    setSelectedCategoryId(null);
    setSelectedModelId(null);
    setSelectedProductCategoryId(null);
    setProductStockFilter("all");
    setWarehouseFilter("all");
  };

  const stockOptions: SegmentedOption<StockFilter>[] = [
    { value: "all", label: <>Vše<Pocet n={pocty.all} /></> },
    { value: "inStock", label: <>Skladem<Pocet n={pocty.inStock} /></> },
    { value: "lowStock", label: <>Pod minimem<Pocet n={pocty.lowStock} /></>, title: "Produkty, kterých je skladem míň než jejich minimální zásoba (výchozí 5 ks)" },
    { value: "outOfStock", label: <>Vyprodáno<Pocet n={pocty.outOfStock} /></> },
    { value: "noModels", label: <>Bez modelu<Pocet n={pocty.noModels} /></>, title: "Produkty bez přiřazeného modelu zařízení" },
  ];

  const selectedModel = devicesData.models.find((m) => m.id === selectedModelId);

  // Auto-match product to models based on name - STRICT: only high confidence matches
  const autoMatchProductToModels = (productName: string): { modelId: string; modelName: string; brand: string; category: string; confidence: "high" | "medium" | "low" }[] => {
    const matches: { modelId: string; modelName: string; brand: string; category: string; confidence: "high" | "medium" | "low"; matchLength: number }[] = [];
    const productNameLower = productName.toLowerCase().trim();
    
    // Extract brand name from product (first word or common brand patterns)
    const productWords = productNameLower.split(/\s+/);
    const firstWord = productWords[0];
    
    for (const model of devicesData.models) {
      const modelNameLower = model.name.toLowerCase().trim();
      const brand = devicesData.brands.find(b => b.id === devicesData.categories.find(c => c.id === model.categoryId)?.brandId);
      const category = devicesData.categories.find(c => c.id === model.categoryId);
      
      if (!brand || !category) continue;
      
      const brandNameLower = brand.name.toLowerCase();
      
      // Check if brand matches
      const brandMatches = productNameLower.includes(brandNameLower) || firstWord === brandNameLower;
      
      // Check for exact model name match (must be significant part)
      const modelWords = modelNameLower.split(/\s+/).filter(w => w.length >= 2);
      if (modelWords.length === 0) continue;
      
      // STRICT MATCHING: Prefer longer/more specific matches
      // CRITICAL: "iPhone 12 Pro" should NOT match "iPhone 12"
      
      const significantWords = modelWords.filter(w => !['pro', 'max', 'mini', 'plus', 'lite', 'ultra', 'standard', 'air', 'se'].includes(w));
      
      // Check if full model name appears in product name as a whole phrase (with word boundaries)
      const fullModelNamePattern = new RegExp(`\\b${modelNameLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
      const fullModelNameMatch = fullModelNamePattern.test(productNameLower);
      
      // Check if all significant words appear
      const allSignificantWordsMatch = significantWords.length > 0 && 
        significantWords.every(word => {
          const wordPattern = new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
          return wordPattern.test(productNameLower) || productNameLower.includes(word);
        });
      
      // Only match if:
      // - Full model name is in product name as whole phrase, OR
      // - All significant words are found AND brand matches
      if (fullModelNameMatch || (allSignificantWordsMatch && brandMatches)) {
        if (significantWords.length >= 1) {
          matches.push({
            modelId: model.id,
            modelName: model.name,
            brand: brand.name,
            category: category.name,
            confidence: "high",
            matchLength: modelNameLower.length // Store length for filtering
          });
        }
      }
    }
    
    // Remove duplicates
    let uniqueMatches = matches.filter((match, index, self) => 
      index === self.findIndex(m => m.modelId === match.modelId)
    );
    
    // CRITICAL: Filter out shorter matches if a longer match exists
    // If product contains "iPhone 12 Pro", exclude "iPhone 12"
    uniqueMatches = uniqueMatches.filter(match => {
      // Check if there's a longer model name that also matches and contains this shorter one
      const longerMatch = uniqueMatches.find(m => 
        m.modelId !== match.modelId && 
        m.modelName.toLowerCase().length > match.modelName.toLowerCase().length &&
        productNameLower.includes(m.modelName.toLowerCase())
      );
      
      if (longerMatch) {
        // If longer match's name contains shorter match's name, exclude shorter
        const longerName = longerMatch.modelName.toLowerCase();
        const shorterName = match.modelName.toLowerCase();
        if (longerName.includes(shorterName) && longerName !== shorterName) {
          return false; // Exclude shorter match
        }
      }
      
      return true;
    });
    
    // Sort by match length (longer = more specific = better)
    uniqueMatches.sort((a, b) => b.matchLength - a.matchLength);
    
    // Limit to max 2 matches and remove matchLength from result
    return uniqueMatches.slice(0, 2).map(({ matchLength: _matchLength, ...rest }) => rest);
  };

  // Parse import file
  const parseImportFile = (text: string) => {
    const lines = text.split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#'));
    const preview = {
      products: [] as { name: string; sku?: string; price: number; stock: number; description?: string; autoMatchedModels: { modelId: string; modelName: string; brand: string; category: string; confidence: "high" | "medium" | "low" }[]; explicitModels?: string[] }[],
      duplicates: [] as { type: string; name: string }[],
      needsReview: [] as { productName: string; reason: string; suggestions: { modelId: string; modelName: string; brand: string; category: string }[] }[]
    };

    let currentProduct: any = null;

    for (const line of lines) {
      if (line.startsWith('PRODUKT:')) {
        // Save previous product if exists
        if (currentProduct) {
          if (!currentProduct.explicitModels || currentProduct.explicitModels.length === 0) {
            // Auto-match models
            currentProduct.autoMatchedModels = autoMatchProductToModels(currentProduct.name);
            if (currentProduct.autoMatchedModels.length === 0) {
              preview.needsReview.push({
                productName: currentProduct.name,
                reason: "Nenalezen žádný odpovídající model",
                suggestions: []
              });
            } else if (currentProduct.autoMatchedModels.length > 1 && currentProduct.autoMatchedModels.some((m: any) => m.confidence === "low")) {
              preview.needsReview.push({
                productName: currentProduct.name,
                reason: "Nalezeno více možných modelů, vyžaduje kontrolu",
                suggestions: currentProduct.autoMatchedModels.map((m: any) => ({ modelId: m.modelId, modelName: m.modelName, brand: m.brand, category: m.category }))
              });
            }
          }
          preview.products.push(currentProduct);
        }
        
        const productName = line.substring(8).trim();
        if (productName) {
          // Check for duplicates
          if (data.products.some(p => p.name.toLowerCase() === productName.toLowerCase())) {
            preview.duplicates.push({ type: 'Produkt', name: productName });
          }
          
          currentProduct = {
            name: productName,
            price: 0,
            stock: 0
          };
        }
      } else if (line.startsWith('SKU:') && currentProduct) {
        currentProduct.sku = line.substring(4).trim();
      } else if (line.startsWith('CENA:') && currentProduct) {
        const price = parseFloat(line.substring(5).trim());
        if (!isNaN(price)) currentProduct.price = price;
      } else if (line.startsWith('SKLAD:') && currentProduct) {
        const stock = parseInt(line.substring(6).trim());
        if (!isNaN(stock)) currentProduct.stock = stock;
      } else if (line.startsWith('POPIS:') && currentProduct) {
        currentProduct.description = line.substring(6).trim();
      } else if (line.startsWith('MODELY:') && currentProduct) {
        const modelNames = line.substring(7).trim().split(',').map(m => m.trim()).filter(m => m);
        currentProduct.explicitModels = modelNames;
      } else if (line === '---' && currentProduct) {
        if (!currentProduct.explicitModels || currentProduct.explicitModels.length === 0) {
          currentProduct.autoMatchedModels = autoMatchProductToModels(currentProduct.name);
          if (currentProduct.autoMatchedModels.length === 0) {
            preview.needsReview.push({
              productName: currentProduct.name,
              reason: "Nenalezen žádný odpovídající model",
              suggestions: []
            });
          } else if (currentProduct.autoMatchedModels.length > 1 && currentProduct.autoMatchedModels.some((m: any) => m.confidence === "low")) {
            preview.needsReview.push({
              productName: currentProduct.name,
              reason: "Nalezeno více možných modelů, vyžaduje kontrolu",
                suggestions: currentProduct.autoMatchedModels.map((m: any) => ({ modelId: m.modelId, modelName: m.modelName, brand: m.brand, category: m.category }))
            });
          }
        }
        preview.products.push(currentProduct);
        currentProduct = null;
      }
    }
    
    // Add last product if exists
    if (currentProduct) {
      if (!currentProduct.explicitModels || currentProduct.explicitModels.length === 0) {
        currentProduct.autoMatchedModels = autoMatchProductToModels(currentProduct.name);
        if (currentProduct.autoMatchedModels.length === 0) {
          preview.needsReview.push({
            productName: currentProduct.name,
            reason: "Nenalezen žádný odpovídající model",
            suggestions: []
          });
        } else if (currentProduct.autoMatchedModels.length > 1 && currentProduct.autoMatchedModels.some((m: any) => m.confidence === "low")) {
          preview.needsReview.push({
            productName: currentProduct.name,
            reason: "Nalezeno více možných modelů, vyžaduje kontrolu",
                suggestions: currentProduct.autoMatchedModels.map((m: any) => ({ modelId: m.modelId, modelName: m.modelName, brand: m.brand, category: m.category }))
          });
        }
      }
      preview.products.push(currentProduct);
    }
    
    return preview;
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = (event) => {
        const text = event.target?.result as string;
        const preview = parseImportFile(text);
        setImportPreview(preview);
      };
      reader.readAsText(file);
    }
  };

  const downloadTemplate = () => {
    const template = `# Vzorový soubor pro import produktů
# Řádky začínající # jsou komentáře a budou ignorovány
# Struktura: PRODUKT > SKU > CENA > SKLAD > MODELY (volitelné) > POPIS (volitelné)
# Mezi produkty použijte oddělovač ---
# Pokud MODELY není zadáno, systém automaticky přiřadí produkt k modelům na základě názvu

PRODUKT: Displej iPhone 15
SKU: DISP-IP15-001
CENA: 2500
SKLAD: 10
POPIS: Originální displej pro iPhone 15
# MODELY: iPhone 15 (volitelné - pokud není zadáno, systém automaticky najde odpovídající modely)
---
PRODUKT: Baterie Dyson V11
SKU: BAT-DY-V11
CENA: 1200
SKLAD: 5
POPIS: Náhradní baterie pro Dyson V11
# Systém automaticky najde model "V11" nebo "Dyson V11" v databázi
---
PRODUKT: Kryt Samsung Galaxy S24
SKU: KRYT-SG-S24
CENA: 800
SKLAD: 15
POPIS: Zadní kryt pro Samsung Galaxy S24
---
PRODUKT: Lepidlo univerzální
SKU: LEP-UNI-001
CENA: 150
SKLAD: 50
POPIS: Univerzální lepidlo pro opravy
MODELY: iPhone 15, iPhone 15 Pro, Samsung Galaxy S24
# Pro univerzální produkty můžete explicitně zadat více modelů
---
PRODUKT: Baterie iPhone 15 Pro Max
SKU: BAT-IP15PM
CENA: 1400
SKLAD: 8
POPIS: Náhradní baterie pro iPhone 15 Pro Max
---`;

    const blob = new Blob([template], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'import-produkty-vzor.txt';
    a.click();
    URL.revokeObjectURL(url);
  };

  const executeImport = () => {
    if (!importPreview) return;

    setData((d) => {
      /*
       * Nové pole, ne `push` do toho stávajícího.
       *
       * `{ ...d }` sdílí pole `products` s předchozím stavem – a ten je
       * zároveň snímkem, proti kterému se počítá, co poslat do databáze
       * (`posledniUlozeno`). Push do něj naimportované produkty přidal i do
       * snímku; rozdíl proti němu pak vyšel prázdný a do databáze se nezapsalo
       * nic. Import ohlásil „hotovo“ a po přenačtení stránky byl sklad zase
       * prázdný – bez jediné hlášky.
       */
      const produkty = [...d.products];
      /*
       * Import nese i počty kusů („SKLAD: 50“). Servisu, který ještě žádný
       * sklad nemá, se dřív tiše zahodily a produkty se naimportovaly s nulou.
       * Sklad se proto doplní stejně jako u ručně přidaného produktu.
       */
      const sklady = [...d.warehouses];
      let skladProImport = newProductWarehouseId || vychoziSklad(d.warehouses);
      if (!skladProImport && importPreview.products.some((p) => p.stock > 0)) {
        const doplneny = novyVychoziSklad();
        sklady.push(doplneny);
        skladProImport = doplneny.id;
      }

      for (const product of importPreview.products) {
        const existing = produkty.find(p => p.name.toLowerCase() === product.name.toLowerCase());
        if (existing) continue; // Skip duplicates

        let modelIds: string[] = [];
        
        if (product.explicitModels && product.explicitModels.length > 0) {
          // Use explicit models
          for (const modelName of product.explicitModels) {
            const model = devicesData.models.find(m => m.name.toLowerCase() === modelName.toLowerCase());
            if (model) modelIds.push(model.id);
          }
        } else {
          // Use auto-matched models (ONLY high confidence - strict mode)
          modelIds = product.autoMatchedModels
            .filter(m => m.confidence === "high")
            .map(m => m.modelId);
        }

        const stavyImportu = product.stock > 0 && skladProImport ? { [skladProImport]: product.stock } : {};
        const newProduct: Product = {
          id: uuid(),
          name: product.name,
          sku: product.sku,
          price: product.price,
          stock: celkemKusu(stavyImportu),
          stockByWarehouse: stavyImportu,
          description: product.description,
          modelIds,
          createdAt: new Date().toISOString()
        };
        produkty.push(newProduct);
      }

      return { ...d, products: produkty, warehouses: sklady };
    });

    showToast("Import dokončen", "success");
    setShowImport(false);
    setImportPreview(null);
  };

  if (showImport) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
          <div>
            <div style={{ fontSize: 22, fontWeight: 950, color: "var(--text)" }}>Import produktů</div>
            <div style={{ fontSize: 13, color: "var(--muted)", marginTop: 4 }}>
              Importujte produkty z TXT souboru s automatickým přiřazením k modelům
            </div>
          </div>
          <Button variant="soft" onClick={() => setShowImport(false)}>
            Zpět na Sklad
          </Button>
        </div>

        <div style={card}>
          <div style={{ fontWeight: 950, fontSize: 16, marginBottom: 16, color: "var(--text)" }}>
            Návod k použití
          </div>
          <div style={{ fontSize: 13, color: "var(--text)", lineHeight: 1.6, marginBottom: 20 }}>
            <p style={{ marginBottom: 12 }}>
              <strong>Struktura souboru:</strong> Každý produkt začíná klíčovým slovem PRODUKT: následovaným názvem.
            </p>
            <p style={{ marginBottom: 12 }}>
              <strong>Automatické přiřazení:</strong> Pokud nezadáte MODELY:, systém automaticky najde odpovídající modely na základě názvu produktu. Například produkt "Displej iPhone 15" bude automaticky přiřazen k modelu "iPhone 15".
            </p>
            <p style={{ marginBottom: 12 }}>
              <strong>Explicitní přiřazení:</strong> Pro přesné přiřazení použijte MODELY: a uveďte názvy modelů oddělené čárkou.
            </p>
            <p style={{ marginBottom: 12 }}>
              <strong>Oddělovač:</strong> Mezi jednotlivými produkty použijte řádek s <code style={{ background: "var(--panel-2)", padding: "2px 6px", borderRadius: 4 }}>---</code>.
            </p>
            <p style={{ marginBottom: 12 }}>
              <strong>Komentáře:</strong> Řádky začínající <code style={{ background: "var(--panel-2)", padding: "2px 6px", borderRadius: 4 }}>#</code> jsou ignorovány.
            </p>
            <Button variant="primary" onClick={downloadTemplate} style={{ marginTop: 8 }}>
              Stáhnout vzorový soubor
            </Button>
          </div>
        </div>

        <div style={card}>
          <div style={{ fontWeight: 950, fontSize: 16, marginBottom: 16, color: "var(--text)" }}>
            Nahrát soubor
          </div>
          <input
            type="file"
            accept=".txt"
            onChange={handleFileSelect}
            style={{ ...inputStyle, padding: "8px 12px", cursor: "pointer" }}
          />
        </div>

        {importPreview && (
          <div style={{ ...card, maxHeight: "none", overflow: "visible" }}>
            <div style={{ fontWeight: 950, fontSize: 16, marginBottom: 16, color: "var(--text)" }}>
              Náhled importu
            </div>
            
            {/* Summary */}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 100px), 1fr))", gap: 12, marginBottom: 20 }}>
              <div style={{ padding: 12, background: "var(--panel-2)", borderRadius: 8, textAlign: "center" }}>
                <div style={{ fontSize: 24, fontWeight: 950, color: "var(--accent)", marginBottom: 4 }}>
                  {importPreview.products.length}
                </div>
                <div style={{ fontSize: 12, color: "var(--muted)" }}>Produktů</div>
              </div>
              <div style={{ padding: 12, background: "var(--panel-2)", borderRadius: 8, textAlign: "center" }}>
                <div style={{ fontSize: 24, fontWeight: 950, color: importPreview.duplicates.length > 0 ? "rgba(239, 68, 68, 0.9)" : "var(--accent)", marginBottom: 4 }}>
                  {importPreview.duplicates.length}
                </div>
                <div style={{ fontSize: 12, color: "var(--muted)" }}>Duplicit</div>
              </div>
              <div style={{ padding: 12, background: "var(--panel-2)", borderRadius: 8, textAlign: "center" }}>
                <div style={{ fontSize: 24, fontWeight: 950, color: importPreview.needsReview.length > 0 ? "rgba(255, 193, 7, 0.9)" : "var(--accent)", marginBottom: 4 }}>
                  {importPreview.needsReview.length}
                </div>
                <div style={{ fontSize: 12, color: "var(--muted)" }}>Vyžaduje kontrolu</div>
              </div>
            </div>

            {/* Products preview */}
            <div style={{ marginBottom: 20 }}>
              {importPreview.products.map((product, idx) => {
                const needsReview = importPreview.needsReview.some(nr => nr.productName === product.name);
                const isDuplicate = importPreview.duplicates.some(d => d.name === product.name);
                
                return (
                  <div key={idx} style={{ 
                    marginBottom: 12, 
                    padding: 12, 
                    background: needsReview ? "rgba(255, 193, 7, 0.1)" : isDuplicate ? "rgba(239, 68, 68, 0.1)" : "var(--panel-2)", 
                    borderRadius: 8,
                    border: needsReview ? "1px solid rgba(255, 193, 7, 0.3)" : isDuplicate ? "1px solid rgba(239, 68, 68, 0.3)" : border
                  }}>
                    <div style={{ fontWeight: 700, fontSize: 14, color: "var(--text)", marginBottom: 8 }}>
                      <BoxIcon size={14} /> {product.name}
                      {isDuplicate && <span style={{ marginLeft: 8, fontSize: 11, color: "rgba(239, 68, 68, 0.9)" }}><WarningIcon size={12} /> Duplicitní</span>}
                      {needsReview && <span style={{ marginLeft: 8, fontSize: 11, color: "rgba(255, 193, 7, 0.9)" }}><WarningIcon size={12} /> Vyžaduje kontrolu</span>}
                    </div>
                    <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 8 }}>
                      <div>SKU: {product.sku || "—"}</div>
                      <div>Cena: {product.price} Kč | Sklad: {product.stock} ks</div>
                      {product.description && <div>Popis: {product.description}</div>}
                    </div>
                    {product.explicitModels && product.explicitModels.length > 0 ? (
                      <div style={{ fontSize: 11, color: "var(--text)", marginTop: 8 }}>
                        <strong>Explicitně přiřazeno k modelům ({product.explicitModels.length}):</strong>
                        <div style={{ marginTop: 4, display: "flex", flexWrap: "wrap", gap: 4 }}>
                          {product.explicitModels.map((modelName, midx) => (
                            <span key={midx} style={{ padding: "2px 8px", background: "var(--accent-soft)", borderRadius: 4 }}>
                              {modelName}
                            </span>
                          ))}
                        </div>
                      </div>
                    ) : product.autoMatchedModels.length > 0 ? (
                      <div style={{ fontSize: 11, color: "var(--text)", marginTop: 8 }}>
                        <strong>Automaticky přiřazeno k modelům:</strong>
                        <div style={{ marginTop: 4, display: "flex", flexDirection: "column", gap: 4 }}>
                          {product.autoMatchedModels.map((match, midx) => (
                            <div key={midx} style={{ 
                              padding: "4px 8px", 
                              background: "rgba(34, 197, 94, 0.1)",
                              borderRadius: 4,
                              border: "1px solid rgba(34, 197, 94, 0.3)"
                            }}>
                              {match.brand} {'>'} {match.category} {'>'} {match.modelName}
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <div style={{ fontSize: 11, color: "rgba(255, 140, 0, 0.9)", marginTop: 8, padding: "8px", background: "rgba(255, 140, 0, 0.1)", borderRadius: 4 }}>
                        <WarningIcon size={13} /> Nenalezen žádný odpovídající model - produkt bude importován bez přiřazení k modelu
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {importPreview.needsReview.length > 0 && (
              <div style={{ marginBottom: 16, padding: 12, background: "rgba(255, 193, 7, 0.1)", borderRadius: 8, border: "1px solid rgba(255, 193, 7, 0.3)" }}>
                <div style={{ fontWeight: 700, color: "rgba(255, 193, 7, 0.9)", marginBottom: 8 }}>
                  <WarningIcon size={13} /> Produkty vyžadující kontrolu ({importPreview.needsReview.length}):
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {importPreview.needsReview.map((nr, idx) => (
                    <div key={idx} style={{ fontSize: 12, color: "var(--text)", padding: "8px", background: "rgba(255, 193, 7, 0.1)", borderRadius: 4 }}>
                      <div style={{ fontWeight: 600, marginBottom: 4 }}>{nr.productName}</div>
                      <div style={{ fontSize: 11, color: "var(--muted)", marginBottom: 4 }}>{nr.reason}</div>
                      {nr.suggestions.length > 0 && (
                        <div style={{ fontSize: 11 }}>
                          <strong>Navržené modely:</strong>
                          {nr.suggestions.map((s, sidx) => (
                            <div key={sidx} style={{ marginLeft: 8, marginTop: 2 }}>
                              • {s.brand} {'>'} {s.category} {'>'} {s.modelName}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
                <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 8 }}>
                  Tyto produkty budou importovány, ale bez přiřazení k modelům. Můžete je později upravit ručně.
                </div>
              </div>
            )}

            {importPreview.duplicates.length > 0 && (
              <div style={{ marginBottom: 16, padding: 12, background: "rgba(239, 68, 68, 0.1)", borderRadius: 8, border: "1px solid rgba(239, 68, 68, 0.3)" }}>
                <div style={{ fontWeight: 700, color: "rgba(239, 68, 68, 0.9)", marginBottom: 8 }}>
                  <WarningIcon size={13} /> Nalezené duplicity ({importPreview.duplicates.length}):
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  {importPreview.duplicates.map((dup, idx) => (
                    <div key={idx} style={{ fontSize: 12, color: "var(--text)", padding: "4px 8px", background: "rgba(239, 68, 68, 0.1)", borderRadius: 4 }}>
                      {dup.type}: {dup.name}
                    </div>
                  ))}
                </div>
                <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 8 }}>
                  Duplicitní položky budou přeskočeny při importu.
                </div>
              </div>
            )}

            <Button variant="primary"
              onClick={executeImport} style={{ marginTop: 16, width: "100%" }}
            >
              Provedit import ({importPreview.products.length} produktů)
            </Button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div data-tour="inventory-main" style={{ display: "flex", flexDirection: "column", gap: "var(--space-5)" }}>
      <PageHeader
        title="Sklad"
        subtitle={`${sklonuj(data.products.length, ["produkt", "produkty", "produktů"])} · ${sklonuj(data.warehouses.length, ["sklad", "sklady", "skladů"])}`}
        actions={
          zalozka === "products" ? (
          <>
            <Button variant="primary" icon={<BoxIcon size={14} />} data-tour="inventory-restock" onClick={() => setRestockOpen(true)}>
              Naskladnit
            </Button>
            <Button variant="soft" icon={<PlusIcon size={14} />} data-tour="inventory-novy" onClick={() => setNewProductOpen(true)}>
              Nový produkt
            </Button>
            <Button variant="soft" icon={<DownloadIcon size={14} />} data-tour="inventory-import" onClick={() => setShowImport(true)}>
              Import
            </Button>
          </>
          ) : undefined
        }
      />

      <Segmented
        ariaLabel="Část skladu"
        value={zalozka}
        onChange={setZalozka}
        options={[
          { value: "products", label: <>Produkty<Pocet n={data.products.length} /></>, dataTour: "inventory-zalozka-produkty" },
          {
            value: "orders",
            label: <>Objednávky{aktivnichObjednavek > 0 && <Pocet n={aktivnichObjednavek} />}</>,
            dataTour: "inventory-zalozka-objednavky",
            title: poNedostupne ? HLASKA_NEDOSTUPNE : "Návrhy a objednávky dílů u dodavatelů",
          },
          { value: "suppliers", label: <>Dodavatelé{suppliers.length > 0 && <Pocet n={suppliers.length} />}</> },
          { value: "inventura", label: "Inventura", title: "Fyzické přepočítání skladu, zápis rozdílů a protokol", dataTour: "inventory-inventura" },
        ]}
      />

      {zalozka === "inventura" && (
        <InventuraTab
          key={activeServiceId ?? "bez-servisu"}
          activeServiceId={activeServiceId}
          warehouses={skladyPobocky}
          products={data.products}
          activeBranchId={activeBranchId}
          branchName={(id) => (hasBranches && id ? branchById(id)?.name ?? null : null)}
          canCount={canEditInventory || canAdjustInventoryQuantity}
          canManage={canEditInventory}
          canClose={canEditInventory && canAdjustInventoryQuantity}
          onSkladZmenen={prenacistSklad}
        />
      )}

      {zalozka === "orders" && (
        <OrdersTab
          orders={orders}
          suppliers={suppliers}
          products={data.products}
          warehouses={data.warehouses}
          nedostupne={poNedostupne}
          podMinimem={chybejici.length}
          navrhuji={navrhuji}
          onNavrhnout={navrhnoutObjednavku}
          onReloadOrders={prenacistObjednavky}
          onReloadInventory={prenacistSklad}
          otevritId={otevritObjednavkuId}
          onOtevreno={() => setOtevritObjednavkuId(null)}
        />
      )}

      {zalozka === "suppliers" && (
        <SuppliersTab suppliers={suppliers} products={data.products} nedostupne={poNedostupne} onSave={ulozitDodavatele} onDelete={smazatDodavatele} />
      )}

      {zalozka === "products" && (
      <>
      <KpiStrip
        pocetProduktu={data.products.length}
        podMinimem={kpi.podMinimem}
        vyprodano={kpi.vyprodano}
        hodnotaSkladu={kpi.hodnota}
        bezNakupniCeny={kpi.bezNakupni}
        aktivniFiltr={productStockFilter}
        onFiltr={setProductStockFilter}
      />

      {/* PRODUKTY – hlavní obsah stránky. Filtry sedí přímo nad seznamem;
          správa skladů a kategorií je až dole, sbalená. */}
      <div style={card} data-tour="inventory-products">
        <div style={{ display: "flex", alignItems: "center", gap: "var(--space-3)", flexWrap: "wrap" }}>
          <SectionHeading icon={<BoxIcon size={16} />}>Produkty</SectionHeading>
          {ukazatViditelnost && filteredProducts.length > 0 && (
            <div style={{ display: "flex", gap: 6, marginLeft: "auto", alignItems: "center" }}>
              <span style={{ fontSize: 11, color: "var(--muted)" }}>
                Posílat do veřejného API ({filteredProducts.length} zobrazených):
              </span>
              <Button variant="ghost" size="sm" onClick={() => hromadnaViditelnost(true)}>
                Zveřejnit vše
              </Button>
              <Button variant="ghost" size="sm" onClick={() => hromadnaViditelnost(false)}>
                Skrýt vše
              </Button>
            </div>
          )}
        </div>

        {data.products.length === 0 ? (
          <PrazdnyStav
            nadpis="Zatím žádné produkty"
            text="Přidejte první díl s nákupní cenou, nebo naimportujte celý sklad z CSV. Díl navázaný na opravu se pak při přidání na zakázku sám rezervuje."
            akce={
              <>
                <Button variant="primary" icon={<PlusIcon size={14} />} onClick={() => setNewProductOpen(true)}>
                  Přidat první díl
                </Button>
                <Button variant="soft" icon={<DownloadIcon size={14} />} onClick={() => setShowImport(true)}>
                  Import z CSV
                </Button>
                {/* Průvodce skladem spouští App.tsx (posluchač jobsheet:pruvodce). */}
                <Button variant="ghost" onClick={() => window.dispatchEvent(new CustomEvent("jobsheet:pruvodce", { detail: { id: "sklad" } }))}>
                  Ukázat, jak
                </Button>
              </>
            }
          />
        ) : (
          <>
            <Toolbar style={{ marginBottom: "var(--space-3)" }}>
              <div style={{ flex: "1 1 240px", minWidth: 0, position: "relative" }}>
                <span aria-hidden="true" style={{ position: "absolute", left: "var(--space-3)", top: "50%", transform: "translateY(-50%)", color: "var(--muted)", display: "inline-flex" }}>
                  <SearchIcon size={14} />
                </span>
                <Input
                  aria-label="Hledat produkt"
                  placeholder="Hledat produkt (název, SKU, popis)…"
                  value={productSearchQuery}
                  onChange={(e) => setProductSearchQuery(e.target.value)}
                  style={{ paddingLeft: "calc(var(--space-3) + 22px)" }}
                />
              </div>
              {skladyPobocky.length > 1 && skladyPobocky.length <= 4 && (
                <Segmented
                  size="sm"
                  ariaLabel="Který sklad ukazovat"
                  value={warehouseFilter}
                  options={[{ value: "all", label: "Všechny sklady" }, ...skladyPobocky.map((w) => ({ value: w.id, label: w.name }))]}
                  onChange={setWarehouseFilter}
                />
              )}
              {skladyPobocky.length > 4 && (
                <select
                  className="ui-input"
                  aria-label="Který sklad ukazovat"
                  value={warehouseFilter}
                  onChange={(e) => setWarehouseFilter(e.target.value)}
                  style={{ width: "auto", padding: "6px var(--space-3)", fontSize: "var(--text-sm)" }}
                >
                  <option value="all">Všechny sklady</option>
                  {skladyPobocky.map((w) => (
                    <option key={w.id} value={w.id}>{w.name}</option>
                  ))}
                </select>
              )}
              <ToolbarSpacer />
              <Segmented
                size="sm"
                ariaLabel="Zobrazení"
                value={productDisplayMode}
                options={[
                  { value: "grid", label: "Mřížka" },
                  { value: "list", label: "Seznam" },
                  { value: "compact", label: "Kompaktní" },
                ]}
                onChange={setProductDisplayMode}
              />
            </Toolbar>

            <Toolbar style={{ marginBottom: "var(--space-3)" }}>
              <Segmented size="sm" ariaLabel="Filtr zásoby" value={productStockFilter} options={stockOptions} onChange={setProductStockFilter} />
            </Toolbar>

            {data.productCategories.length > 0 && (
              <Toolbar style={{ marginBottom: "var(--space-3)" }}>
                <span style={filtrPopisek}>Kategorie</span>
                <Segmented
                  size="sm"
                  ariaLabel="Kategorie produktu"
                  value={selectedProductCategoryId ?? ""}
                  options={[{ value: "", label: "Všechny" }, ...data.productCategories.map((c) => ({ value: c.id, label: c.name }))]}
                  onChange={(v) => setSelectedProductCategoryId(v || null)}
                />
              </Toolbar>
            )}

            {devicesData.brands.length > 0 && (
              <div style={{ marginBottom: "var(--space-4)" }}>
                <DeviceFilter
                  brands={devicesData.brands}
                  categories={devicesData.categories}
                  models={devicesData.models}
                  brandId={selectedBrandId}
                  categoryId={selectedCategoryId}
                  modelId={selectedModelId}
                  onBrand={(id) => {
                    setSelectedBrandId(id);
                    setSelectedCategoryId(null);
                    setSelectedModelId(null);
                  }}
                  onCategory={(id) => {
                    setSelectedCategoryId(id);
                    setSelectedModelId(null);
                  }}
                  onModel={setSelectedModelId}
                  onClear={() => {
                    setSelectedBrandId(null);
                    setSelectedCategoryId(null);
                    setSelectedModelId(null);
                  }}
                />
              </div>
            )}

            {filteredProducts.length === 0 ? (
              <PrazdnyStav
                nadpis="Nic neodpovídá filtru"
                text="Zkuste jiné hledání, nebo filtr vymažte."
                akce={
                  <Button variant="soft" icon={<XIcon size={14} />} onClick={vymazatFiltry}>
                    Vymazat filtr
                  </Button>
                }
              />
            ) : (
              <>
              {/* Products Display */}
              <div style={{ 
                display: productDisplayMode === "grid" ? "grid" : "flex",
                gridTemplateColumns: productDisplayMode === "grid" ? "repeat(auto-fill, minmax(min(100%, 300px), 1fr))" : undefined,
                flexWrap: productDisplayMode === "grid" ? undefined : productDisplayMode === "list" ? "nowrap" : "wrap",
                flexDirection: productDisplayMode === "list" ? "column" : "row",
                gap: productDisplayMode === "compact" ? 8 : 16,
                alignItems: productDisplayMode === "grid" ? "stretch" : undefined
              }}>
                {filteredProducts.map((p) => {
                  const productModels = devicesData.models.filter((m) => p.modelIds.includes(m.id));
                  const productCategory = p.categoryId ? data.productCategories.find((c) => c.id === p.categoryId) : null;
                  const isEditing = editingProduct === p.id;
                  const availableRepairsForProduct = (devicesData.repairs || []).filter((r: any) => r.modelIds && productModels.some((m) => r.modelIds.includes(m.id)));
                  const hasNoModels = p.modelIds.length === 0;

                  return (
                    <div
                      key={p.id}
                        style={{
                        padding: productDisplayMode === "compact" ? 12 : 16,
                        borderRadius: 12,
                        border: hasNoModels ? "1px solid var(--border)" : border,
                          background: "var(--panel)",
                        display: "flex",
                        flexDirection: "column",
                        gap: productDisplayMode === "compact" ? 8 : 12,
                        flex: productDisplayMode === "grid" ? "1 1 auto" : productDisplayMode === "list" ? "0 0 auto" : "1 1 250px",
                        minWidth: productDisplayMode === "list" ? "100%" : 0,
                        height: productDisplayMode === "grid" ? "100%" : productDisplayMode === "compact" ? "auto" : "auto",
                        minHeight: productDisplayMode === "grid" ? 320 : productDisplayMode === "compact" ? 220 : "auto",
                        position: "relative",
                        alignItems: "stretch",
                      }}
                    >
                      {isEditing ? (
                          <div style={{ display: "grid", gap: 8 }}>
                            <input
                              placeholder="Název produktu…"
                              value={editProductData.name}
                            onChange={(e) => setEditProductData((d) => ({ ...d, name: e.target.value }))}
                              style={{ ...inputStyle, fontSize: 13, padding: "8px 10px" }}
                            />
                            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                              <input
                                placeholder="Sklad (ks)"
                                type="number"
                                value={editProductData.stock}
                              onChange={(e) => setEditProductData((d) => ({ ...d, stock: e.target.value }))}
                                style={{ ...inputStyle, fontSize: 13, padding: "8px 10px" }}
                              />
                              <input
                                placeholder="Cena (Kč)"
                                type="number"
                                value={editProductData.price}
                              onChange={(e) => setEditProductData((d) => ({ ...d, price: e.target.value }))}
                                style={{ ...inputStyle, fontSize: 13, padding: "8px 10px" }}
                              />
                            </div>
                            {poleObjednavani(editProductData, (patch) => setEditProductData((d) => ({ ...d, ...patch })), "edit", { ...inputStyle, fontSize: 13, padding: "8px 10px" })}
                            <input
                              placeholder="SKU (volitelné)"
                              value={editProductData.sku}
                            onChange={(e) => setEditProductData((d) => ({ ...d, sku: e.target.value }))}
                              style={{ ...inputStyle, fontSize: 13, padding: "8px 10px" }}
                            />
                            <textarea
                              placeholder="Popis (volitelné)…"
                              value={editProductData.description}
                            onChange={(e) => setEditProductData((d) => ({ ...d, description: e.target.value }))}
                            style={{ ...inputStyle, minHeight: 60, resize: "vertical", fontSize: 13, padding: "8px 10px" }}
                          />
                          <div>
                            <label style={{ fontSize: 12, color: "var(--muted)", marginBottom: 4, display: "block" }}>
                              Modely (samodoplnovací výběr)
                            </label>
                            <div style={{ position: "relative" }}>
                              <input
                                placeholder="Hledat model (např. dyson)…"
                                value={editProductData.modelSearch}
                                onChange={(e) => setEditProductData((d) => ({ ...d, modelSearch: e.target.value }))}
                                style={{ ...inputStyle, fontSize: 13, padding: "8px 10px" }}
                              />
                              {editProductData.modelSearch && (
                                <div style={{ position: "absolute", top: "100%", left: 0, right: 0, zIndex: 1000, background: "var(--panel)", border, borderRadius: 8, marginTop: 4, maxHeight: 200, overflowY: "auto" }}>
                                  {devicesData.models
                                    .filter((m) =>
                                      m.name.toLowerCase().includes(editProductData.modelSearch.toLowerCase()) &&
                                      !editProductData.modelIds.includes(m.id)
                                    )
                                    .slice(0, 10)
                                    .map((m) => (
                                      <div
                                        key={m.id}
                                        onClick={() => {
                                          setEditProductData((prev) => ({
                                            ...prev,
                                            modelIds: [...prev.modelIds, m.id],
                                            modelSearch: "",
                                          }));
                                        }}
                                        style={{
                                          padding: "8px 12px",
                                          cursor: "pointer",
                                          fontSize: 13,
                                          borderBottom: border,
                                        }}
                                        onMouseEnter={(e) => {
                                          e.currentTarget.style.background = "var(--accent-soft)";
                                        }}
                                        onMouseLeave={(e) => {
                                          e.currentTarget.style.background = "transparent";
                                        }}
                                      >
                                        {m.name}
                                      </div>
                                    ))}
                                </div>
                              )}
                            </div>
                            {editProductData.modelIds.length > 0 && (
                              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 8 }}>
                                {editProductData.modelIds.map((mid) => {
                                  const model = devicesData.models.find((m) => m.id === mid);
                                  if (!model) return null;
                                  return (
                                    <div
                                      key={mid}
                                      style={{
                                        padding: "4px 10px",
                                        background: "var(--accent-soft)",
                                        borderRadius: 6,
                                        fontSize: 12,
                                        display: "flex",
                                        alignItems: "center",
                                        gap: 6,
                                      }}
                                    >
                                      <span>{model.name}</span>
                                      <button
                                        onClick={() => {
                                          setEditProductData((prev) => ({
                                            ...prev,
                                            modelIds: prev.modelIds.filter((id) => id !== mid),
                                          }));
                                        }}
                                        style={{
                                          background: "none",
                                          border: "none",
                                          color: "var(--accent)",
                                          cursor: "pointer",
                                          fontSize: 14,
                                          padding: 0,
                                          width: 16,
                                          height: 16,
                                          display: "flex",
                                          alignItems: "center",
                                          justifyContent: "center",
                                        }}
                                      >
                                        ×
                                      </button>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                          <div>
                            <label style={{ fontSize: 12, color: "var(--muted)", marginBottom: 4, display: "block" }}>
                              Kategorie produktu (volitelné)
                            </label>
                            <select
                              value={editProductData.categoryId}
                              onChange={(e) => setEditProductData((d) => ({ ...d, categoryId: e.target.value }))}
                              style={{ ...inputStyle, fontSize: 13, padding: "8px 10px" }}
                            >
                              <option value="">Bez kategorie</option>
                              {data.productCategories
                                .filter((cat) => {
                                  const product = data.products.find((p) => editingProduct === p.id);
                                  if (!product) return true;
                                  if (product.modelIds.length === 0) return true;
                                  return product.modelIds.some((mid) => (cat.modelIds || []).includes(mid));
                                })
                                .map((cat) => (
                                  <option key={cat.id} value={cat.id}>
                                    {cat.name}
                                  </option>
                                ))}
                            </select>
                          </div>
                          <div>
                            <label style={{ fontSize: 12, color: "var(--muted)", marginBottom: 4, display: "block" }}>
                              Obrázek produktu (volitelné){nahravamObrazek ? " – nahrávám…" : ""}
                            </label>
                            <input
                              type="file"
                              accept="image/*"
                              onChange={(e) => handleImageUpload(e, true)}
                              style={{ ...inputStyle, fontSize: 13, padding: "8px 10px" }}
                            />
                            {editProductData.imageUrl && (
                              <div style={{ marginTop: 8 }}>
                                <img src={editProductData.imageUrl} alt="Preview" style={{ maxWidth: "100%", maxHeight: 150, borderRadius: 8, border }} />
                                <Button variant="danger" size="sm"
                                  onClick={() => { void smazObrazekProduktu(supabase, editProductData.imageUrl); setEditProductData((d) => ({ ...d, imageUrl: "" })); }} style={{ marginTop: 8,  fontSize: 12 }}
                                >
                                  Odstranit obrázek
                                </Button>
                              </div>
                            )}
                          </div>
                          {availableRepairsForProduct.length > 0 && (
                            <div>
                              <label style={{ fontSize: 12, color: "var(--muted)", marginBottom: 4, display: "block" }}>
                                Používá se u oprav (volitelné)
                              </label>
                              <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 150, overflowY: "auto", padding: 8, border, borderRadius: 8 }}>
                                {availableRepairsForProduct.map((repair) => (
                                  <label key={repair.id} style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
                                    <input
                                      type="checkbox"
                                      checked={editProductData.repairIds.includes(repair.id)}
                                      onChange={(e) => {
                                        if (e.target.checked) {
                                          setEditProductData((d) => ({ ...d, repairIds: [...d.repairIds, repair.id] }));
                                        } else {
                                          setEditProductData((d) => ({ ...d, repairIds: d.repairIds.filter((id) => id !== repair.id) }));
                                        }
                                      }}
                                    />
                                    <span style={{ fontSize: 13 }}>{repair.name}</span>
                                  </label>
                                ))}
                              </div>
                            </div>
                          )}
                            <div style={{ display: "flex", gap: 6 }}>
                              <Button variant="primary" onClick={() => updateProduct(p.id, editProductData)} style={{ flex: 1 }}>
                                Uložit
                              </Button>
                              <Button variant="soft" onClick={() => setEditingProduct(null)}>
                                Zrušit
                              </Button>
                            </div>
                          </div>
                        ) : productDisplayMode === "list" ? (
                          <>
                          {/* Řádek jako u oprav: vlevo popis, vpravo cena, sklad a akce.
                              Na telefonu pod sebou – pravá skupina je širší než displej
                              a levý sloupec se jinak zmáčkl na jedno písmeno na řádek. */}
                          <div style={{ display: "flex", flexDirection: isNarrow ? "column" : "row", alignItems: isNarrow ? "stretch" : "flex-start", gap: isNarrow ? 10 : 16 }}>
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div style={{ fontWeight: 800, fontSize: 14, color: "var(--text)", marginBottom: 2, display: "flex", alignItems: "center", gap: 8, flexWrap: isNarrow ? "wrap" : "nowrap" }}>
                                {/* Na telefonu má název celý řádek, štítky jdou pod něj – jinak z názvu zbylo „Originální bat…“. */}
                                <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: isNarrow ? "normal" : "nowrap", flex: isNarrow ? "1 1 100%" : "0 1 auto" }}>{p.name}</span>
                                {stitekViditelnosti("products", p)}
                                {stitkyObjednavek(p)}
                                {hasNoModels && (
                                  <span style={{
                                    padding: "2px 6px",
                                    background: "var(--accent-soft)",
                                    borderRadius: 4,
                                    fontSize: "var(--text-xs)",
                                    fontWeight: 700,
                                    color: "var(--muted)",
                                    whiteSpace: "nowrap",
                                  }}>
                                    Nezávislý produkt
                                  </span>
                                )}
                              </div>
                              {productModels.length > 0 && (
                                /* Zkrácený výčet, celý je v titulku – stejně jako u oprav. */
                                <div
                                  style={{ fontSize: 11, color: "var(--muted)" }}
                                  title={productModels.map((m) => m.name).join(", ")}
                                >
                                  {productModels.slice(0, 3).map((m) => m.name).join(", ")}
                                  {productModels.length > 3 && ` a ${productModels.length - 3} dalších`}
                                </div>
                              )}
                              <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2, overflowWrap: "anywhere" }}>
                                {[productCategory?.name, p.sku ? `SKU: ${p.sku}` : null].filter(Boolean).join(" · ") || "—"}
                              </div>
                              {p.description && (
                                <div style={{
                                  fontSize: 12,
                                  color: "var(--muted)",
                                  lineHeight: 1.4,
                                  marginTop: 4,
                                  display: "-webkit-box",
                                  WebkitLineClamp: 2,
                                  WebkitBoxOrient: "vertical",
                                  overflow: "hidden",
                                }}>
                                  {p.description}
                                </div>
                              )}
                            </div>

                            <div style={{ display: "flex", alignItems: "center", gap: 12, flexShrink: 0, flexWrap: isNarrow ? "wrap" : "nowrap", justifyContent: isNarrow ? "space-between" : "flex-end", borderTop: isNarrow ? "1px solid var(--border)" : "none", paddingTop: isNarrow ? 8 : 0 }}>
                              <div style={{ textAlign: isNarrow ? "left" : "right" }}>
                                <div style={{ fontSize: 14, fontWeight: 800, color: "var(--text)", whiteSpace: "nowrap" }}>
                                  {p.price} Kč
                                </div>
                                {p.purchasePrice != null && (
                                  <div style={{ fontSize: 11, color: "var(--muted)", whiteSpace: "nowrap" }}>
                                    nákup {p.purchasePrice} Kč
                                  </div>
                                )}
                              </div>
                              <StockCell
                                product={p}
                                warehouses={skladyPobocky}
                                filterId={warehouseFilter}
                                onAdjust={(wid, delta) => adjustStock(p.id, wid, delta)}
                              />
                              <div style={{ display: "flex", gap: 6 }}>
                                <Button variant="ghost" size="sm"
                                  disabled={poNedostupne}
                                  title={poNedostupne ? HLASKA_NEDOSTUPNE : p.supplierId ? "Přidá 1 ks do návrhu objednávky u dodavatele" : "Nastavte dodavatele v úpravě produktu"}
                                  onClick={() => void objednatProdukt(p)} style={{ fontSize: 11 }}
                                >
                                  Objednat
                                </Button>
                                <Button variant="soft" size="sm"
                                  onClick={() => {
                                    setEditProductData({ 
                                      name: p.name, 
                                      stock: String(p.stock), 
                                      price: String(p.price), 
                                      sku: p.sku || "", 
                                      description: p.description || "", 
                                      imageUrl: p.imageUrl || "", 
                                      repairIds: p.repairIds || [],
                                      categoryId: p.categoryId || "",
                                      modelIds: p.modelIds || [],
                                      modelSearch: "",
                                      purchasePrice: p.purchasePrice == null ? "" : String(p.purchasePrice),
                                      minStock: p.minStock == null ? "" : String(p.minStock),
                                      supplierId: p.supplierId || "",
                                      supplierSku: p.supplierSku || "",
                                    });
                                    setEditingProduct(p.id);
                                  }} style={{ fontSize: 11 }}
                                >
                                  Upravit
                                </Button>
                                <Button variant="danger" size="sm"
                                  onClick={() => askDeleteProduct(p)} style={{ fontSize: 11 }}
                                >
                                  Smazat
                                </Button>
                              </div>
                            </div>
                          </div>
                          </>
                        ) : (
                          <>
                          {p.imageUrl && productDisplayMode !== "compact" && (
                            <div style={{ width: "100%", aspectRatio: "16/9", borderRadius: 8, overflow: "hidden", background: "var(--panel-2)" }}>
                              <img src={p.imageUrl} alt={p.name} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                              </div>
                          )}

                          <div>
                            <div style={{ fontWeight: 950, fontSize: productDisplayMode === "compact" ? 13 : 15, color: "var(--text)", marginBottom: 4, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                              <span>{p.name}</span>
                                  {stitekViditelnosti("products", p)}
                                {stitkyObjednavek(p)}
                              {hasNoModels && (
                                <span style={{
                                  padding: "2px 6px",
                                  background: "var(--accent-soft)",
                                  borderRadius: 4,
                                  fontSize: "var(--text-xs)",
                                  fontWeight: 700,
                                  color: "var(--muted)",
                                }}>
                                  Nezávislý produkt
                                </span>
                        )}
                      </div>
                            {productCategory && productDisplayMode !== "compact" && (
                              <div style={{ fontSize: 11, color: "var(--muted)", marginBottom: 4 }}>
                                {productCategory.name}
                  </div>
                            )}
                            {productModels.length > 0 && (
                              <div style={{ fontSize: "var(--text-xs)", color: "var(--muted)", marginBottom: 4 }}>
                                Modely: {productModels.map((m) => m.name).join(", ")}
                              </div>
                            )}
                          </div>

                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 8, flexWrap: "wrap", paddingTop: 8, borderTop: border, marginTop: "auto" }}>
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontSize: productDisplayMode === "compact" ? 13 : 14, fontWeight: 800, color: "var(--text)", whiteSpace: "nowrap" }}>
                                {p.price} Kč
                              </div>
                              {p.purchasePrice != null && (
                                <div style={{ fontSize: 11, color: "var(--muted)", whiteSpace: "nowrap" }}>
                                  nákup {p.purchasePrice} Kč
                                </div>
                              )}
                              <div style={{ marginTop: 6 }}>
                                <StockCell
                                  product={p}
                                  warehouses={skladyPobocky}
                                  filterId={warehouseFilter}
                                  dense={productDisplayMode === "compact"}
                                  onAdjust={(wid, delta) => adjustStock(p.id, wid, delta)}
                                />
                              </div>
                            </div>
                            <div style={{ display: "flex", gap: 6 }}>
                              <Button variant="ghost"
                                disabled={poNedostupne}
                                title={poNedostupne ? HLASKA_NEDOSTUPNE : p.supplierId ? "Přidá 1 ks do návrhu objednávky u dodavatele" : "Nastavte dodavatele v úpravě produktu"}
                                onClick={() => void objednatProdukt(p)} style={{ padding: productDisplayMode === "compact" ? "6px 10px" : "8px 12px", fontSize: productDisplayMode === "compact" ? 11 : 12 }}
                              >
                                Objednat
                              </Button>
                              <Button variant="soft"
                                onClick={() => {
                                  setEditProductData({ 
                                    name: p.name, 
                                    stock: String(p.stock), 
                                    price: String(p.price), 
                                    sku: p.sku || "", 
                                    description: p.description || "", 
                                    imageUrl: p.imageUrl || "", 
                                    repairIds: p.repairIds || [],
                                    categoryId: p.categoryId || "",
                                    modelIds: p.modelIds || [],
                                    modelSearch: "",
                                    purchasePrice: p.purchasePrice == null ? "" : String(p.purchasePrice),
                                    minStock: p.minStock == null ? "" : String(p.minStock),
                                    supplierId: p.supplierId || "",
                                    supplierSku: p.supplierSku || "",
                                  });
                                  setEditingProduct(p.id);
                                }} style={{ padding: productDisplayMode === "compact" ? "6px 10px" : "8px 12px", fontSize: productDisplayMode === "compact" ? 11 : 12 }}
                              >
                                Upravit
                              </Button>
                              <Button variant="danger"
                                onClick={() => askDeleteProduct(p)} style={{ padding: productDisplayMode === "compact" ? "6px 10px" : "8px 12px", fontSize: productDisplayMode === "compact" ? 11 : 12 }}
                              >
                                Smazat
                              </Button>
                            </div>
                          </div>

                            {p.sku && productDisplayMode !== "compact" && (
                            <div style={{ fontSize: 11, color: "var(--muted)" }}>
                                SKU: {p.sku}
                              </div>
                            )}
                            {p.description && productDisplayMode !== "compact" && (
                            <div style={{ fontSize: 12, color: "var(--muted)", lineHeight: 1.4 }}>
                              {p.description}
                            </div>
                            )}
                </>
              )}
                      </div>
                  );
                })}
                  </div>
              </>
            )}
          </>
        )}
      </div>

      {/* SPRÁVA SKLADU – sbaleno. Sklady a kategorie se zakládají párkrát
          za rok, nemají co dělat nad seznamem produktů. */}
      <div style={{ ...card, padding: 0 }}>
        <button
          type="button"
          aria-expanded={adminOpen}
          onClick={() => setAdminOpen((o) => !o)}
          style={{
            display: "flex",
            alignItems: "center",
            gap: "var(--space-2)",
            width: "100%",
            padding: "var(--space-3) var(--space-4)",
            background: "none",
            border: "none",
            borderRadius: "var(--radius-lg)",
            color: "var(--text)",
            fontFamily: "inherit",
            fontSize: "var(--text-base)",
            fontWeight: 800,
            textAlign: "left",
            cursor: "pointer",
          }}
        >
          <span
            aria-hidden="true"
            style={{
              display: "inline-flex",
              color: "var(--muted)",
              transition: "transform 0.15s ease",
              transform: adminOpen ? "rotate(0deg)" : "rotate(-90deg)",
            }}
          >
            <ChevronDownIcon size={16} />
          </span>
          <span>Správa skladu</span>
          <span style={{ fontWeight: 500, color: "var(--muted)", fontSize: "var(--text-sm)" }}>
            sklady a kategorie produktů
          </span>
        </button>
        {adminOpen && (
          <div
            style={{
              padding: "0 var(--space-4) var(--space-4)",
              display: "grid",
              gridTemplateColumns: isNarrow ? "1fr" : "1fr 1fr",
              gap: "var(--space-4)",
            }}
          >
            {/* SKLADY */}
            <div style={{ ...card, maxHeight: "400px", overflowY: "auto" }}>
              <SectionHeading size="sm">Sklady</SectionHeading>
              <div style={{ fontSize: "var(--text-sm)", color: "var(--muted)", marginTop: "calc(-1 * var(--space-2))", marginBottom: 12 }}>
                Stejný díl může ležet ve víc skladech. Součet je pak zásoba produktu.
              </div>

              <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
                <input
                  placeholder="Nový sklad…"
                  value={newWarehouseName}
                  onChange={(e) => setNewWarehouseName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && newWarehouseName.trim()) {
                      addWarehouse(newWarehouseName);
                      setNewWarehouseName("");
                    }
                  }}
                  style={inputStyle}
                />
                <Button
                  variant="primary"
                  iconOnly
                  aria-label="Přidat sklad"
                  icon={<PlusIcon size={14} />}
                  disabled={!newWarehouseName.trim()}
                  onClick={() => { addWarehouse(newWarehouseName); setNewWarehouseName(""); }}
                  style={{
                    flexShrink: 0,
                    opacity: !newWarehouseName.trim() ? 0.6 : 1,
                    cursor: !newWarehouseName.trim() ? "not-allowed" : "pointer",
                  }}
                  title={!newWarehouseName.trim() ? "Zadejte název skladu" : "Přidat sklad"}
                />
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {data.warehouses.map((w) => {
                  const kusy = data.products.reduce((a, pr) => a + (pr.stockByWarehouse[w.id] ?? 0), 0);
                  const upravovan = editingWarehouse === w.id;
                  return (
                    <div
                      key={w.id}
                      style={{
                        padding: 8,
                        borderRadius: 8,
                        border: "1px solid var(--border)",
                        background: "var(--panel-2)",
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                      }}
                    >
                      {upravovan ? (
                        <>
                          <input
                            value={editWarehouseName}
                            onChange={(e) => setEditWarehouseName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" && editWarehouseName.trim()) {
                                updateWarehouse(w.id, { name: editWarehouseName.trim() });
                                setEditingWarehouse(null);
                              }
                              if (e.key === "Escape") setEditingWarehouse(null);
                            }}
                            autoFocus
                            style={{ ...inputStyle, fontSize: 13, padding: "6px 8px" }}
                          />
                          <Button
                            variant="primary"
                            size="sm"
                            onClick={() => {
                              if (editWarehouseName.trim()) updateWarehouse(w.id, { name: editWarehouseName.trim() });
                              setEditingWarehouse(null);
                            }}
                          >
                            Uložit
                          </Button>
                        </>
                      ) : (
                        <>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontSize: 13, fontWeight: 700, color: "var(--text)", display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                              <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{w.name}</span>
                              {w.isDefault && (
                                <span style={{ padding: "1px 5px", borderRadius: 4, background: "var(--accent-soft)", fontSize: "var(--text-xs)", fontWeight: 700, color: "var(--muted)" }}>
                                  výchozí
                                </span>
                              )}
                            </div>
                            <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2 }}>
                              {kusy} ks{ukazatViditelnost ? (w.publicVisible ? " · ve veřejné dostupnosti" : " · mimo veřejnou dostupnost") : ""}
                              {hasBranches && w.branchId && branchById(w.branchId) ? ` · ${branchById(w.branchId)!.name}` : ""}
                            </div>
                          </div>
                          {hasBranches && (
                            <select
                              className="ui-input"
                              aria-label="Pobočka skladu"
                              title="Ke které pobočce sklad patří"
                              value={w.branchId ?? ""}
                              onChange={(e) => updateWarehouse(w.id, { branchId: e.target.value || null })}
                              style={{ width: "auto", padding: "4px 8px", fontSize: 11 }}
                            >
                              <option value="">Bez pobočky</option>
                              {branches.map((b) => (
                                <option key={b.id} value={b.id}>{b.name}</option>
                              ))}
                            </select>
                          )}
                          {!w.isDefault && (
                            <Button
                              variant="ghost"
                              size="sm"
                              title="Sem půjde automatický odpis a zápis přes API"
                              onClick={() => updateWarehouse(w.id, { isDefault: true })}
                              style={{ fontSize: 11 }}
                            >
                              Výchozí
                            </Button>
                          )}
                          {ukazatViditelnost && (
                            <Button
                              variant={w.publicVisible ? "ghost" : "soft"}
                              size="sm"
                              title="Počítat kusy z tohohle skladu do veřejné dostupnosti?"
                              onClick={() => updateWarehouse(w.id, { publicVisible: !w.publicVisible })}
                              style={{ fontSize: 11, color: w.publicVisible ? "var(--muted)" : "var(--warning-text)" }}
                            >
                              {w.publicVisible ? "Veřejný" : "Neveřejný"}
                            </Button>
                          )}
                          <Button
                            variant="ghost"
                            size="sm"
                            iconOnly
                            aria-label="Přejmenovat sklad"
                          icon={<EditIcon size={14} />}
                            title="Přejmenovat"
                            onClick={() => { setEditingWarehouse(w.id); setEditWarehouseName(w.name); }}
                            style={{ fontSize: 11 }}
                          />
                          <Button
                            variant="danger"
                            size="sm"
                            iconOnly
                            aria-label="Smazat sklad"
                          icon={<TrashIcon size={14} />}
                            disabled={data.warehouses.length <= 1}
                            title={data.warehouses.length <= 1 ? "Poslední sklad nejde smazat" : "Smazat sklad"}
                            onClick={() => deleteWarehouse(w.id)}
                            style={{ fontSize: 11, opacity: data.warehouses.length <= 1 ? 0.4 : 1 }}
                          />
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* PRODUCT CATEGORIES */}
            <div style={{ ...card, maxHeight: "400px" }}>
              <SectionHeading size="sm">Kategorie produktů</SectionHeading>

                <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
                  <input
                  placeholder="Nová kategorie…"
                  value={newProductCategoryName}
                  onChange={(e) => setNewProductCategoryName(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && newProductCategoryName.trim() && addProductCategory()}
                    style={inputStyle}
                  />
                <Button variant="primary" iconOnly aria-label="Přidat kategorii" icon={<PlusIcon size={14} />}
                    onClick={() => newProductCategoryName.trim() && addProductCategory()} style={{ flexShrink: 0, opacity: !newProductCategoryName.trim() ? 0.6 : 1,
                      cursor: !newProductCategoryName.trim() ? "not-allowed" : "pointer" }}
                    disabled={!newProductCategoryName.trim()}
                    title={!newProductCategoryName.trim() ? "Zadejte název kategorie" : "Přidat kategorii"}
                  />
                </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 6, overflowY: "auto", flex: 1 }}>
                {data.productCategories.map((c) => (
                  <div
                    key={c.id}
                      style={{
                        padding: "10px 12px",
                        borderRadius: 10,
                      border,
                      background: selectedProductCategoryId === c.id ? "var(--accent-soft)" : "var(--panel)",
                      color: selectedProductCategoryId === c.id ? "var(--accent)" : "var(--text)",
                        fontWeight: 600,
                        fontSize: 13,
                      }}
                    >
                    {editingProductCategory === c.id ? (
                        <div style={{ display: "flex", gap: 6 }}>
                          <input
                          value={editProductCategoryName}
                          onChange={(e) => setEditProductCategoryName(e.target.value)}
                            onKeyDown={(e) => {
                            if (e.key === "Enter") updateProductCategory(c.id, editProductCategoryName);
                            if (e.key === "Escape") setEditingProductCategory(null);
                            }}
                            style={{ ...inputStyle, fontSize: 13, padding: "6px 10px" }}
                            autoFocus
                          />
                        <Button variant="primary" size="sm" iconOnly aria-label="Uložit" icon={<CheckIcon size={14} />} onClick={() => updateProductCategory(c.id, editProductCategoryName)} />
                        <Button variant="soft" size="sm" iconOnly aria-label="Zrušit" icon={<XIcon size={14} />} onClick={() => setEditingProductCategory(null)} />
                        </div>
                      ) : (
                      <div>
                        <div
                          onClick={() => setSelectedProductCategoryId(selectedProductCategoryId === c.id ? null : c.id)}
                          style={{ cursor: "pointer", display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}
                        >
                          <span style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.name}</span>
                            {stitekViditelnosti("productCategories", c)}
                          </span>
                          <div style={{ display: "flex", gap: 4 }}>
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                setEditProductCategoryName(c.name);
                                setEditingProductCategory(c.id);
                              }}
                              style={arrowBtn(false)}
                              title="Upravit"
                              aria-label="Upravit kategorii"
                            >
                              <EditIcon size={14} />
                            </button>
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                deleteProductCategory(c.id);
                              }}
                              style={{ ...arrowBtn(false), color: "var(--danger-text)" }}
                              title="Smazat"
                              aria-label="Smazat kategorii"
                            >
                              <TrashIcon size={14} />
                            </button>
                          </div>
                        </div>
                        {/* Toggle pro modely */}
                        {selectedCategoryId && filteredModels.length > 0 && (
                          <div style={{ display: "flex", flexDirection: "column", gap: 4, marginTop: 8, paddingTop: 8, borderTop: "1px solid var(--border)" }}>
                            <div style={{ fontSize: "var(--text-xs)", color: "var(--muted)", marginBottom: 4 }}>Použít u modelů:</div>
                            {filteredModels.map((model) => (
                              <label
                                key={model.id}
                                style={{
                                  display: "flex",
                                  alignItems: "center",
                                  gap: 8,
                                  cursor: "pointer",
                                  fontSize: 12,
                                }}
                                onClick={(e) => e.stopPropagation()}
                              >
                                <div
                                  style={{
                                    width: 44,
                                    height: 24,
                                    borderRadius: 12,
                                    background: (c.modelIds || []).includes(model.id) ? "var(--accent)" : "var(--panel-2)",
                                    position: "relative",
                                    transition: "background 200ms ease",
                                    cursor: "pointer",
                                  }}
                                  onClick={() => toggleProductCategoryForModel(c.id, model.id)}
                                >
                                  <div
                                    style={{
                                      width: 20,
                                      height: 20,
                                      borderRadius: "50%",
                                      background: "white",
                                      position: "absolute",
                                      top: 2,
                                      left: (c.modelIds || []).includes(model.id) ? 22 : 2,
                                      transition: "left 200ms ease",
                                      boxShadow: "0 2px 4px rgba(0,0,0,0.2)",
                                    }}
                                  />
                    </div>
                                <span style={{ color: "var(--text)" }}>{model.name}</span>
                              </label>
                  ))}
                </div>
                        )}
                      </div>
                    )}
                  </div>
                ))}
                {data.productCategories.length === 0 && (
              <div style={{ color: "var(--muted)", fontSize: 13, textAlign: "center", padding: 20 }}>
                    Žádné kategorie
              </div>
            )}
              </div>
          </div>
          </div>
        )}
      </div>
      </>
      )}

      <RestockDialog
        open={restockOpen}
        onClose={() => setRestockOpen(false)}
        products={data.products}
        warehouses={data.warehouses}
        devices={devicesData}
        warehouseId={restockWarehouseId}
        onWarehouseChange={setRestockWarehouseId}
        canAdjust={canAdjustInventoryQuantity}
        onRestock={naskladnit}
      />

      <InventoryDialog
        open={newProductOpen}
        onClose={() => setNewProductOpen(false)}
        title="Nový produkt"
        subtitle={
          selectedModel && !newProductUnassigned
            ? `Přiřadí se k modelu ${selectedModel.name}. Model měníte filtrem zařízení nad seznamem.`
            : "Model vyberete filtrem zařízení nad seznamem, nebo produkt nechte bez přiřazení."
        }
        width={560}
      >
        <div data-tour="inventory-novy-formular" style={{ display: "grid", gap: 8 }}>
          <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", marginBottom: 4 }}>
            <input
              type="checkbox"
              checked={newProductUnassigned}
              onChange={(e) => setNewProductUnassigned(e.target.checked)}
            />
            <span style={{ fontSize: 13, color: "var(--text)" }}>Nepřiřazovat k zařízení</span>
          </label>
          <input
            placeholder="Název produktu…"
            value={newProduct.name}
            onChange={(e) => setNewProduct((p) => ({ ...p, name: e.target.value }))}
            style={inputStyle}
          />
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <input
              placeholder="Sklad (ks)"
              type="number"
              value={newProduct.stock}
              onChange={(e) => setNewProduct((p) => ({ ...p, stock: e.target.value }))}
              style={inputStyle}
            />
            <input
              placeholder="Cena (Kč)"
              type="number"
              value={newProduct.price}
              onChange={(e) => setNewProduct((p) => ({ ...p, price: e.target.value }))}
              style={inputStyle}
            />
            {/* Nepovinná. Do veřejného API se neposílá, dokud si to
                servis nezapne – prozrazuje marži. */}
            <input
              placeholder="Nákupní cena (Kč)"
              title="Za kolik díl nakupujete. Nepovinné. Do veřejného API se neposílá, dokud si to nezapnete."
              type="number"
              value={newProduct.purchasePrice}
              onChange={(e) => setNewProduct((p) => ({ ...p, purchasePrice: e.target.value }))}
              /* Třetí pole v dvousloupci zůstávalo samo na druhém řádku
                 a v půlce šířky se do něj nevešel ani popisek. */
              style={{ ...inputStyle, gridColumn: "1 / -1" }}
            />
          </div>
          {poleObjednavani(
            { minStock: newProduct.minStock, supplierId: newProduct.supplierId, supplierSku: newProduct.supplierSku },
            (patch) => setNewProduct((p) => ({ ...p, ...patch })),
            "new",
            inputStyle,
          )}
          <input
            placeholder="SKU (volitelné)"
            value={newProduct.sku}
            onChange={(e) => setNewProduct((p) => ({ ...p, sku: e.target.value }))}
            style={inputStyle}
          />
          <textarea
            placeholder="Popis (volitelné)…"
            value={newProduct.description}
            onChange={(e) => setNewProduct((p) => ({ ...p, description: e.target.value }))}
            style={{ ...inputStyle, minHeight: 60, resize: "vertical" }}
          />
            <div>
              <label style={{ fontSize: 12, color: "var(--muted)", marginBottom: 4, display: "block" }}>
                Kategorie produktu (volitelné)
              </label>
              <select
                value={newProduct.categoryId}
                onChange={(e) => setNewProduct((p) => ({ ...p, categoryId: e.target.value }))}
                style={inputStyle}
              >
                <option value="">Bez kategorie</option>
                {data.productCategories
                  .filter((cat) => newProductUnassigned || !selectedModelId || (cat.modelIds || []).includes(selectedModelId))
                  .map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name}
                    </option>
                  ))}
              </select>
            </div>
            {data.warehouses.length > 1 && (
              <div>
                <label style={{ fontSize: 12, color: "var(--muted)", marginBottom: 4, display: "block" }}>
                  Do kterého skladu
                </label>
                <select
                  value={newProductWarehouseId}
                  onChange={(e) => setNewProductWarehouseId(e.target.value)}
                  style={inputStyle}
                >
                  <option value="">
                    Výchozí ({data.warehouses.find((w) => w.isDefault)?.name ?? data.warehouses[0]?.name})
                  </option>
                  {data.warehouses.map((w) => (
                    <option key={w.id} value={w.id}>{w.name}</option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label style={{ fontSize: 12, color: "var(--muted)", marginBottom: 4, display: "block" }}>
                Obrázek produktu (volitelné){nahravamObrazek ? " – nahrávám…" : ""}
              </label>
              <input
                type="file"
                accept="image/*"
                onChange={(e) => handleImageUpload(e, false)}
                style={{ ...inputStyle, padding: "8px 12px" }}
              />
              {newProduct.imageUrl && (
                <div style={{ marginTop: 8 }}>
                  <img src={newProduct.imageUrl} alt="Preview" style={{ maxWidth: "100%", maxHeight: 150, borderRadius: 8, border }} />
                  <Button variant="danger" size="sm"
                    onClick={() => { void smazObrazekProduktu(supabase, newProduct.imageUrl); setNewProduct((p) => ({ ...p, imageUrl: "" })); }} style={{ marginTop: 8,  fontSize: 12 }}
                  >
                    Odstranit obrázek
                  </Button>
                </div>
              )}
            </div>
            {availableRepairs.length > 0 && (
              <div>
                <label style={{ fontSize: 12, color: "var(--muted)", marginBottom: 4, display: "block" }}>
                  Používá se u oprav (volitelné)
                </label>
                <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 150, overflowY: "auto", padding: 8, border, borderRadius: 8 }}>
                  {availableRepairs.map((repair) => (
                    <label key={repair.id} style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
                      <input
                        type="checkbox"
                        checked={newProduct.repairIds.includes(repair.id)}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setNewProduct((p) => ({ ...p, repairIds: [...p.repairIds, repair.id] }));
                          } else {
                            setNewProduct((p) => ({ ...p, repairIds: p.repairIds.filter((id) => id !== repair.id) }));
                          }
                        }}
                      />
                      <span style={{ fontSize: 13 }}>{repair.name}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}
          <div style={{ display: "flex", justifyContent: "flex-end", gap: "var(--space-2)", marginTop: "var(--space-2)" }}>
            <Button variant="ghost" onClick={() => setNewProductOpen(false)}>
              Zrušit
            </Button>
            <Button
              data-tour="inventory-pridat-produkt"
              variant="primary"
              disabled={!newProduct.name.trim()}
              title={!newProduct.name.trim() ? "Zadejte název produktu" : "Přidat produkt"}
              onClick={() => {
                if (!newProduct.name.trim()) return;
                addProduct();
                setNewProductOpen(false);
              }}
            >
              Přidat produkt
            </Button>
          </div>
        </div>
      </InventoryDialog>

      {/* „Nový dodavatel…“ ze selectu ve formuláři produktu. Po uložení se
          dodavatel rovnou vybere v tom formuláři, odkud se otevřel. */}
      <InventoryDialog
        open={dodavatelPro !== null}
        onClose={() => setDodavatelPro(null)}
        title="Nový dodavatel"
        subtitle="Po uložení se dodavatel rovnou přiřadí upravovanému produktu."
        width={560}
      >
        {dodavatelPro && (
          <SupplierForm
            onCancel={() => setDodavatelPro(null)}
            onSave={async (input) => {
              const s = await ulozitDodavatele(input);
              if (!s) return false;
              if (dodavatelPro === "edit") setEditProductData((d) => ({ ...d, supplierId: s.id }));
              else setNewProduct((p) => ({ ...p, supplierId: s.id }));
              setDodavatelPro(null);
              return true;
            }}
          />
        )}
      </InventoryDialog>

      {/* Smazání skladu, ve kterém ještě něco leží – kusy by se ztratily. */}
      <ConfirmDialog
        open={deleteWarehouseInfo !== null}
        title="Smazat sklad?"
        message={
          deleteWarehouseInfo
            ? `Ve skladu „${data.warehouses.find((w) => w.id === deleteWarehouseInfo.id)?.name ?? ""}“ je ${deleteWarehouseInfo.kusy} ks. Smazáním se tyhle kusy ze zásoby odečtou. Jinam se nepřesunou.`
            : ""
        }
        confirmLabel="Smazat sklad"
        cancelLabel="Zrušit"
        variant="danger"
        onConfirm={() => {
          deleteWarehouseInfo?.onConfirm();
          setDeleteWarehouseInfo(null);
        }}
        onCancel={() => setDeleteWarehouseInfo(null)}
      />

      <ConfirmDialog
        open={deleteProductInfo !== null}
        title={deleteProductInfo ? `Smazat produkt „${deleteProductInfo.name}“?` : ""}
        message={
          deleteProductInfo
            ? [
                deleteProductInfo.kusy > 0 ? `Skladem je ${deleteProductInfo.kusy} ks, zásoba se smaže s ním.` : "",
                deleteProductInfo.rezervovano > 0 ? `Pro zakázky je rezervováno ${deleteProductInfo.rezervovano} ks – rezervace zaniknou.` : "",
                "Zmizí i z objednávek u dodavatele. Akci nelze vrátit zpět.",
              ]
                .filter(Boolean)
                .join(" ")
            : ""
        }
        confirmLabel="Smazat produkt"
        cancelLabel="Zrušit"
        variant="danger"
        onConfirm={() => {
          if (deleteProductInfo) deleteProduct(deleteProductInfo.id);
          setDeleteProductInfo(null);
        }}
        onCancel={() => setDeleteProductInfo(null)}
      />

      {/* ConfirmDialog for low stock warning */}
      <ConfirmDialog
        open={lowStockDialogOpen}
        title="Upozornění na sklad"
        message="Počet produktů na skladě bude menší než 1. Chcete pokračovat?"
        confirmLabel="Pokračovat"
        cancelLabel="Zrušit"
        variant="default"
        onConfirm={() => {
          if (lowStockCallback) {
            lowStockCallback();
            setLowStockCallback(null);
          }
          setLowStockDialogOpen(false);
        }}
        onCancel={() => {
          setLowStockDialogOpen(false);
          setLowStockCallback(null);
        }}
      />
    </div>
  );
}