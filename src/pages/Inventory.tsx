import { PoleCastky } from "../components/ui/PoleCastky";
import { castkaZTextu } from "../lib/castkaZPole";
import { jenPoVypadku, odebirejZmeny } from "../lib/zivyOdber";
import React, { useCallback, useDeferredValue, useEffect, useMemo, useState, useRef } from "react";
import { usePriPrepnutiServisu } from "../hooks/usePriPrepnutiServisu";
import { createPortal } from "react-dom";
import { Button, Field, Input, PageHeader, Segmented, Select, Textarea } from "../components/ui";
import { BoxIcon, CameraIcon, CheckIcon, ChevronDownIcon, DownloadIcon, EditIcon, PlusIcon, SearchIcon, TrashIcon, WarningIcon, XIcon } from "../components/icons";
import { SectionHeading } from "../components/SectionHeading";
import { PrehledSkladu, type FiltrZasoby } from "./Inventory/PrehledSkladu";
import { SeznamDilu } from "./Inventory/SeznamDilu";
import { DetailDilu } from "./Inventory/DetailDilu";
import { PanelZaznamu, RadekSipek } from "../components/PanelZaznamu";
import { useNovyVzhled } from "../theme/useNovyVzhled";
import { PohybDialog, type DruhPohybu } from "./Inventory/PohybDialog";
import { PrijemSkenem } from "./Inventory/PrijemSkenem";
import "./Inventory/sklad.css";
import { InventoryDialog } from "./Inventory/InventoryDialog";
import { DeviceFilter } from "./Inventory/DeviceFilter";
import { OrdersTab } from "./Inventory/OrdersTab";
import { SuppliersTab, SupplierForm } from "./Inventory/SuppliersTab";
import { InventuraTab } from "./Inventory/InventuraTab";
import { showToast } from "../components/Toast";
import { reportError, reportSilent } from "../lib/reportError";
import { nahlasCekani, jeTrvalaChyba } from "../lib/frontaZapisu";
import { logError } from "../lib/errorLog";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { useActiveRole } from "../hooks/useActiveRole";
import { useEntitlements } from "../hooks/useEntitlements";
import { useIsNarrow } from "../hooks/useIsNarrow";
import { useStrankaAktivni } from "../lib/strankaAktivni";
import { useBranches } from "../context/BranchContext";
import { STORAGE_KEYS, getInventoryKey } from "../constants/storageKeys";
import { dekodujText } from "../lib/tabulkaZeSouboru";
import { loadDevicesFromDb } from "../lib/devicesDb";
import {
  loadInventoryFromDb, saveInventoryToDb, sloucSklad, obnovRozdelane, pokusyUlozeni, celkemKusu, vychoziSklad, stavyZeStarehoTvaru, minimalniZasoba,
  type PokusStavu,
  type Warehouse,
} from "../lib/inventoryDb";
import { nahrajObrazekProduktu, smazObrazekProduktu } from "../lib/productImages";
import { oznamZmenuKatalogu } from "../lib/webhookPing";
import { supabase } from "../lib/supabaseClient";
import { stahnoutSoubor } from "../lib/stahnoutSoubor";
import {
  dochazi, kusyVeSkladech, najdiPodleKodu, odpovidaDotazu, POPIS_RAZENI, radekImportu, seradDily, skladCsv, textProHledani, vypadaJakoEan as vypadaJakoKod, type Razeni,
} from "../lib/skladDily";
import { nactiSpotrebu, type NovyStav } from "../lib/skladPohyby";
import {
  loadSuppliers, loadOrders, loadReservations, saveSupplier, deleteSupplier, createOrder, updateItems, onOrderQty,
  HLASKA_NEDOSTUPNE, type Supplier, type SupplierInput, type PurchaseOrder, type OrderItemInput, type PoVysledek,
} from "../lib/purchaseOrders";
import { tr, trD, trN } from "../i18n/preklad";
import { ksText } from "../i18n/format";
import { Tr } from "../i18n/Tr";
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
    localStorage.setItem(klicRozdelano(sid), JSON.stringify({ sid, ulozeno: Date.now(), data, zaklad, pokusy: pokusyUlozeni(zaklad) }));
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

function precitRozdelano(sid: string): { data: InventoryData; zaklad: InventoryData; pokusy?: Record<string, PokusStavu> } | null {
  try {
    const raw = localStorage.getItem(klicRozdelano(sid));
    if (!raw) return null;
    const z = JSON.parse(raw) as { sid?: string; ulozeno?: number; data?: InventoryData; zaklad?: InventoryData; pokusy?: Record<string, PokusStavu> };
    if (z?.sid !== sid || typeof z.ulozeno !== "number") return null;
    if (Date.now() - z.ulozeno > ROZDELANO_MAX_STARI_MS) return null;
    const uplny = (d: unknown): d is InventoryData =>
      !!d && Array.isArray((d as InventoryData).products) && Array.isArray((d as InventoryData).warehouses)
      && Array.isArray((d as InventoryData).productCategories);
    // Useknutý záznam (plný disk, starší formát) by po dosazení do stavu
    // shodil ukládání na chybějícím poli, a to potichu v async funkci.
    if (!uplny(z.data) || !uplny(z.zaklad)) return null;
    return { data: z.data, zaklad: z.zaklad, pokusy: z.pokusy };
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
  /** EAN / čárový kód – hledá se podle něj a čte ho čtečka při příjmu. */
  barcode?: string | null;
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
    name: "Hlavní sklad", // bez-prekladu: ukládá se do databáze, stejně ho zakládá i server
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





/** Počet za popiskem volby ve filtru – tlumeně, aby nesoupeřil s textem. */
function Pocet({ n }: { n: number }) {
  return (
    <span style={{ marginLeft: "var(--space-1)", fontVariantNumeric: "tabular-nums" }}>
      {n}
    </span>
  );
}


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
  /* Nový vzhled na počítači: detail dílu je v panelu zprava a seznam zůstává v plné šířce. */
  const vPanelu = useNovyVzhled() && !isNarrow;
  const zavritDil = useCallback(() => setVybranyDilId(null), []);
  const strankaAktivni = useStrankaAktivni();
  const { hasCapability } = useActiveRole(activeServiceId);
  const { has: maModul } = useEntitlements(activeServiceId);
  /* Přepínač viditelnosti dává smysl jen když servis sklad ven vůbec posílá. */
  const ukazatViditelnost = maModul("api_inventory");
  // Pobočka z lišty: v Produktech se ukazují jen sklady té pobočky; ve Správě skladu jde sklad pobočce přiřadit.
  const { activeBranchId, isMulti: hasBranches, branches, branchById } = useBranches();
  const canAdjustInventoryQuantity = hasCapability("can_adjust_inventory_quantity");
  const canEditInventory = hasCapability("can_edit_inventory");

  const [data, setData] = useState<InventoryData>(EMPTY_INVENTORY);
  /* „Ještě se čte“ a „nepodařilo se přečíst“ se musí poznat od prázdného skladu –
     jinak výpadek vypadá, jako by zmizely všechny díly. */
  const [stavNacteni, setStavNacteni] = useState<"nacita" | "chyba" | "hotovo">("nacita");
  const zkusitHnedRef = useRef<(() => void) | null>(null);
  const [selectedBrandId, setSelectedBrandId] = useState<string | null>(null);
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null);
  const [selectedModelId, setSelectedModelId] = useState<string | null>(null);

  const [editingProduct, setEditingProduct] = useState<string | null>(null);
  const [editingProductCategory, setEditingProductCategory] = useState<string | null>(null);

  const [editProductData, setEditProductData] = useState({ name: "", stock: "", price: "", purchasePrice: "", minStock: "", supplierId: "", supplierSku: "", barcode: "", sku: "", description: "", imageUrl: "", repairIds: [] as string[], categoryId: "", modelIds: [] as string[], modelSearch: "" });
  const [editProductCategoryName, setEditProductCategoryName] = useState("");

  // Low stock warning dialog
  const [lowStockDialogOpen, setLowStockDialogOpen] = useState(false);
  const [lowStockCallback, setLowStockCallback] = useState<(() => void) | null>(null);

  const [newProduct, setNewProduct] = useState({ name: "", stock: "", price: "", purchasePrice: "", minStock: "", supplierId: "", supplierSku: "", barcode: "", sku: "", description: "", modelIds: [] as string[], imageUrl: "", repairIds: [] as string[], categoryId: "" });
  /* Do kterého skladu se ukládá nový produkt a import. Prázdné = výchozí sklad. */
  const [newProductWarehouseId, setNewProductWarehouseId] = useState<string>("");
  /* Který sklad je vidět v seznamu. "all" = všechny, se součtem. */
  const [volbaSkladu, setWarehouseFilter] = useState<string>("all");
  const [newWarehouseName, setNewWarehouseName] = useState("");
  const [editingWarehouse, setEditingWarehouse] = useState<string | null>(null);
  const [editWarehouseName, setEditWarehouseName] = useState("");
  /* Mazání skladu, ve kterém ještě něco leží – kusy by zmizely, tak se ptáme. */
  const [kategorieKeSmazani, setKategorieKeSmazani] = useState<{ id: string; name: string } | null>(null);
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
  const [productStockFilter, setProductStockFilter] = useState<FiltrZasoby>("all");
  /* Hledání se počítá z odložené hodnoty: psaní zůstane plynulé i nad
     tisíci dílů, seznam se dopočítá hned, jak je na to čas. */
  const hledanyText = useDeferredValue(productSearchQuery);
  const [razeni, setRazeni] = useState<Razeni>("nazev");
  const [vybranyDilId, setVybranyDilId] = useState<string | null>(null);
  const [pohyb, setPohyb] = useState<DruhPohybu | null>(null);
  const [filtryOtevrene, setFiltryOtevrene] = useState(false);
  const obrazekNovyRef = useRef<HTMLInputElement>(null);
  const obrazekUpravaRef = useRef<HTMLInputElement>(null);
  /** Kusy odepsané na zakázky za posledních 90 dní, po dílech. */
  const [spotreba, setSpotreba] = useState<Map<string, number>>(() => new Map());
  const [productDisplayMode, setProductDisplayMode] = useState<"grid" | "list" | "compact">(() => {
    const saved = localStorage.getItem(PRODUCT_DISPLAY_MODE_KEY);
    // Výchozí je řádkový seznam – stejné rozvržení jako u oprav v Zařízeních.
    return (saved as "grid" | "list" | "compact") || "list";
  });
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
    setStavNacteni("nacita");
    /* Co je v datech, než se začne číst. Základ pro sloučení níž. */
    const predNactenim = dataRef.current;
    (async () => {
      const devicesRes = await loadDevicesFromDb(activeServiceId);
      if (cancelled) return;
      if (!devicesRes.error) setDevicesData(devicesRes.data);

      let loadRes = await loadInventoryFromDb(activeServiceId);
      /* Neúspěšné čtení NENÍ prázdný sklad. Do 24. 12. 2026 se s ním tak
         zacházelo: stará kopie z localStorage se zapsala do databáze přes
         skutečné zásoby a rozdělané změny se porovnaly s prázdnem. Teď se
         čeká a zkouší znovu; dokud sklad neznáme, nic se nezapisuje. */
      for (let pokus = 0; loadRes.error && !cancelled; pokus++) {
        setStavNacteni("chyba");
        await new Promise<void>((hotovo) => {
          const casovac = setTimeout(hotovo, Math.min(30_000, 3000 * 2 ** pokus));
          zkusitHnedRef.current = () => { clearTimeout(casovac); hotovo(); };
        });
        if (cancelled) return;
        loadRes = await loadInventoryFromDb(activeServiceId);
      }
      if (cancelled) return;
      let invData = loadRes.data;
      const hasDb = (invData.productCategories.length > 0 || invData.products.length > 0);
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
      const zDatabaze = rozdelano ? obnovRozdelane(rozdelano, invData) : invData;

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
      const spojeno = pribyloBehemCteni ? sloucSklad(predNactenim, meziTim, zDatabaze) : zDatabaze;
      nactenoRef.current = true;
      setStavNacteni("hotovo");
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
          error: new Error(tr("Sklad se nenačetl, změny nejde bezpečně uložit.")),
          userMessage: tr("Sklad se nepodařilo načíst, proto se změny neuložily. Otevřete Sklad znovu."),
          source: kdo,
        });
        return;
      }
      nahlasCekani(`sklad:${sid}`, tr("Sklad · čeká na načtení"));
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
    // Kdyby stránka zmizela dřív, než přijde odpověď, pozná se po načtení, že kusy už zapsané jsou.
    const zapisPokus = () => ulozRozdelano(sid, sluzbaRef.current === sid ? dataRef.current : k, drive);
    const r = await saveInventoryToDb(sid, k, drive, zapisPokus);
    if (!r.error) {
      posledniUlozeno = { sid, data: k };
      lastSaveAtRef.current = Date.now();
      rychleUlozeni.current = false;
      // Během zápisu mohla přibýt další změna; ta v databázi ještě není.
      if (sluzbaRef.current === sid && dataRef.current !== k) ulozRozdelano(sid, dataRef.current, k);
      else zapomenRozdelano(sid);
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
        userMessage: tr("Sklad se nepodařilo uložit: {chyba} Zkouším dál, změny se neztratí.", { chyba: r.error }),
        source: kdo,
      });
    }
    // Vidět v ukazateli neuložených změn a zkusit znovu, dokud to neprojde.
    nahlasCekani(`sklad:${sid}`, tr("Sklad · neuložené změny"), r.error);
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

  /* Dodavatelé, objednávky a rezervace – načíst při otevření a po každém
     zápisu. Bez realtime: návrhy ale mění i technici z detailu zakázky a
     kolegové, proto zápis nikdy nemaže řádky, které tenhle klient neviděl. */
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

  /* Spotřeba za 90 dní – jen nápověda v detailu („vydrží ~N dní“). */
  useEffect(() => {
    if (!activeServiceId) return;
    let pryc = false;
    void nactiSpotrebu(activeServiceId).then((m) => { if (!pryc) setSpotreba(m); });
    return () => { pryc = true; };
  }, [activeServiceId]);

  /* Odkaz z detailu zakázky („Objednat u dodavatele“ → toast → Sklad →
     Objednávky): App přepne stránku, tady se přepne záložka a otevře
     objednávka. Návrh vznikl na jiné stránce, proto se objednávky
     přenačtou – jinak by v seznamu ještě nebyl. */
  const [otevritObjednavkuId, setOtevritObjednavkuId] = useState<string | null>(null);
  usePriPrepnutiServisu(activeServiceId, () => {
    setWarehouseFilter("all");
    setSelectedProductCategoryId(null);
    setSelectedBrandId(null);
    setSelectedCategoryId(null);
    setSelectedModelId(null);
    setProductSearchQuery("");
    setProductStockFilter("all");
    setVybranyDilId(null);
    setPohyb(null);
    setRestockOpen(false);
    setNewProductOpen(false);
    setNewProduct({ name: "", stock: "", price: "", purchasePrice: "", minStock: "", supplierId: "", supplierSku: "", barcode: "", sku: "", description: "", modelIds: [], imageUrl: "", repairIds: [], categoryId: "" });
    setNewProductWarehouseId("");
    setNewProductUnassigned(false);
    setEditingProduct(null);
    setEditingProductCategory(null);
    setEditingWarehouse(null);
    setDeleteProductInfo(null);
    setDeleteWarehouseInfo(null);
    setDodavatelPro(null);
    setOtevritObjednavkuId(null);
  });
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
        userMessage: r.nedostupne ? trD(HLASKA_NEDOSTUPNE) : tr("Dodavatele se nepodařilo uložit: {error}", { error: r.error ?? tr("neznámá chyba") }),
        source: "Inventory.ulozitDodavatele",
      });
      return null;
    }
    const ulozeny = r.data;
    setSuppliers((list) => (list.some((s) => s.id === ulozeny.id) ? list.map((s) => (s.id === ulozeny.id ? ulozeny : s)) : [...list, ulozeny]));
    showToast(input.id ? tr("Dodavatel upraven") : tr("Dodavatel přidán"), "success");
    return ulozeny;
  }, []);

  const smazatDodavatele = useCallback(async (id: string): Promise<boolean> => {
    const r = await deleteSupplier(id);
    if (!r.data) {
      reportError({
        code: "inventory.po.supplier_delete_failed",
        error: r.error,
        userMessage: r.nedostupne ? trD(HLASKA_NEDOSTUPNE) : tr("Dodavatele se nepodařilo smazat: {error}", { error: r.error ?? tr("neznámá chyba") }),
        source: "Inventory.smazatDodavatele",
      });
      return false;
    }
    setSuppliers((list) => list.filter((s) => s.id !== id));
    showToast(tr("Dodavatel smazán"), "success");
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
    // Čerstvě z databáze: návrh mohl mezitím doplnit technik ze zakázky nebo kolega.
    const cerstve = await loadOrders(sluzbaRef.current);
    if (cerstve.error) return { data: null, error: cerstve.error, nedostupne: cerstve.nedostupne };
    const navrh = cerstve.data.find((o) => o.status === "draft" && o.supplierId === supplierId);
    if (!navrh) return createOrder(sluzbaRef.current, supplierId, pridat);
    const polozky: OrderItemInput[] = navrh.items.map((it) => ({
      id: it.id, productId: it.productId, qty: it.qty, unitPrice: it.unitPrice, ticketId: it.ticketId, receivedQty: it.receivedQty,
    }));
    for (const n of pridat) {
      const ex = polozky.find((it) => it.productId === n.productId);
      if (ex) ex.qty += n.qty;
      else polozky.push({ productId: n.productId, qty: n.qty, unitPrice: n.unitPrice });
    }
    const r = await updateItems(navrh.id, polozky, navrh.items);
    return { data: r.error ? null : { ...navrh, items: r.data }, error: r.error, nedostupne: r.nedostupne };
  };

  /** Tlačítko „Objednat“ u produktu: 1 ks do návrhu u jeho dodavatele. */
  const objednatProdukt = async (p: Product, ks = 1) => {
    if (poNedostupne) {
      showToast(trD(HLASKA_NEDOSTUPNE), "info");
      return;
    }
    if (!p.supplierId) {
      showToast(tr("Nastavte dodavatele v úpravě produktu"), "info");
      return;
    }
    const r = await doNavrhu(p.supplierId, [{ productId: p.id, qty: ks, unitPrice: p.purchasePrice ?? null }]);
    if (!r.data) {
      reportError({
        code: "inventory.po.add_item_failed",
        error: r.error,
        userMessage: r.nedostupne ? trD(HLASKA_NEDOSTUPNE) : tr("Do objednávky se nepodařilo přidat: {error}", { error: r.error ?? tr("neznámá chyba") }),
        source: "Inventory.objednatProdukt",
      });
      return;
    }
    await prenacistObjednavky();
    showToast(ks === 1 ? tr("{ks} přidán do návrhu {number}", { ks: ksText(ks), number: r.data.number }) : tr("{ks} přidáno do návrhu {number}", { ks: ksText(ks), number: r.data.number }), "success");
  };

  /* „Navrhnout objednávku pod minimem“: pro každého dodavatele jeden
     návrh, produkty bez dodavatele do návrhu „Bez dodavatele“. */
  const navrhnoutObjednavku = async () => {
    if (navrhuji) return;
    const kDoplneni = chybejici.filter((x) => x.qty > 0);
    if (kDoplneni.length === 0) {
      showToast(tr("Všechny produkty pod minimem už jsou v návrzích objednávek"), "info");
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
          chyba = r.nedostupne ? trD(HLASKA_NEDOSTUPNE) : r.error ?? tr("neznámá chyba");
          continue;
        }
        hotovo += 1;
        if (supplierId === null) bezDodavatele = polozky.length;
      }
      await prenacistObjednavky();
      if (chyba) {
        reportError({ code: "inventory.po.propose_failed", error: chyba, userMessage: tr("Návrh objednávky se nepodařilo založit: {chyba}", { chyba }), source: "Inventory.navrhnoutObjednavku" });
      }
      if (hotovo > 0) {
        const zaklad = trN(hotovo, "{n} návrh objednávky doplněn", "{n} návrhy objednávek doplněny", "{n} návrhů objednávek doplněno");
        showToast(
          bezDodavatele > 0 ? `${zaklad}; ${trN(bezDodavatele, "{n} produkt nemá dodavatele", "{n} produkty nemají dodavatele", "{n} produktů nemá dodavatele")}` : zaklad,
          "success",
        );
      }
    } finally {
      setNavrhuji(false);
    }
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
              <label style={popisek}>{tr("Nákupní cena (Kč)")}</label>
              <PoleCastky nezaporna
                placeholder="0"
                title={tr("Za kolik díl nakupujete. Nepovinné. Do veřejného API se neposílá, dokud si to nezapnete.")}
                value={v.purchasePrice}
                onChange={(e) => zmen({ purchasePrice: e.target.value })}
                style={styl}
              />
            </div>
          )}
          <div>
            <label style={popisek}>{tr("Minimální zásoba (ks)")}</label>
            <input
              type="number"
              min={0}
              placeholder="5"
              title={tr("Pod tímhle množstvím je produkt „pod minimem“ a navrhne se k objednání. Prázdné = 5 ks.")}
              value={v.minStock}
              onChange={(e) => zmen({ minStock: e.target.value })}
              style={styl}
            />
          </div>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
          <div>
            <label style={popisek}>{tr("Dodavatel")}</label>
            <select
              aria-label={tr("Dodavatel")}
              value={v.supplierId}
              disabled={poNedostupne}
              title={poNedostupne ? trD(HLASKA_NEDOSTUPNE) : tr("Od koho se díl objednává. Objednávky se seskupují podle dodavatele.")}
              onChange={(e) => {
                if (e.target.value === NOVY_DODAVATEL) {
                  setDodavatelPro(kde);
                  return;
                }
                zmen({ supplierId: e.target.value });
              }}
              style={styl}
            >
              <option value="">{tr("Bez dodavatele")}</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
              <option value={NOVY_DODAVATEL}>{tr("Nový dodavatel…")}</option>
            </select>
          </div>
          <div>
            <label style={popisek}>{tr("Kód u dodavatele")}</label>
            <input
              placeholder={tr("Číslo dílu v katalogu dodavatele")}
              title={tr("Uvede se v textu objednávky, aby dodavatel věděl, co přesně posílá.")}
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
    const reloadInventory = (za = 800) => {
      if (reloadTimer) clearTimeout(reloadTimer);
      reloadTimer = setTimeout(() => {
        reloadTimer = null;
        /* Chvíli po vlastním uložení se nepřenačítá, ale událost se nezahodí:
           mohla být od kolegy a jeho změna by se na obrazovku už nedostala. */
        const odUlozeni = Date.now() - lastSaveAtRef.current;
        if (odUlozeni < 4000) { reloadInventory(4100 - odUlozeni); return; }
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
            const slouceno = obnovRozdelane({ data: dataRef.current, zaklad: drivejsiSnimek, pokusy: pokusyUlozeni(drivejsiSnimek) }, res.data);
            dataRef.current = slouceno;
            setData(slouceno);
            naplanujOpakovaniSkladu(300);
            return;
          }
          // dataRef spolu se snímkem – viz prenacistSklad.
          dataRef.current = res.data;
          setData(res.data);
        });
      }, za);
    };
    const zmenaSkladu = () => reloadInventory();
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
    const odhlasit = odebirejZmeny(topic, (kanal) => kanal
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "inventory_products", filter: `service_id=eq.${activeServiceId}` },
        zmenaSkladu
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "inventory_product_categories", filter: `service_id=eq.${activeServiceId}` },
        zmenaSkladu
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
      ), jenPoVypadku(() => { reloadInventory(); reloadDevices(); }));
    return () => {
      if (reloadTimer) clearTimeout(reloadTimer);
      if (devicesReloadTimer) clearTimeout(devicesReloadTimer);
      odhlasit();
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
        userMessage: tr("Zadejte název kategorie"),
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
    cekaHlaska.current = tr("Kategorie produktů přidána");
  };

  const deleteProductCategory = (id: string) => {
    setData((d) => ({
      ...d,
      productCategories: d.productCategories.filter((c) => c.id !== id),
      products: d.products.map((p) => (p.categoryId === id ? { ...p, categoryId: undefined } : p)),
    }));
    if (selectedProductCategoryId === id) setSelectedProductCategoryId(null);
    cekaHlaska.current = tr("Kategorie produktů smazána");
  };

  const updateProductCategory = (id: string, name: string) => {
    setData((d) => ({
      ...d,
      productCategories: d.productCategories.map((c) => (c.id === id ? { ...c, name } : c)),
    }));
    setEditingProductCategory(null);
    cekaHlaska.current = tr("Kategorie produktů upravena");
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

  /** Vrací, jestli je díl přidaný; `false` = ještě se čeká na odpověď na dotaz. */
  const addProduct = (): boolean => {
    if (!newProduct.name.trim()) return false;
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
          barcode: newProduct.barcode.trim() || null,
          createdAt: new Date().toISOString(),
        };
        setData((d) => ({
          ...d,
          warehouses: doplnenySklad ? [...d.warehouses, doplnenySklad] : d.warehouses,
          products: [...d.products, product],
        }));
        setNewProduct({ name: "", stock: "", price: "", purchasePrice: "", minStock: "", supplierId: "", supplierSku: "", barcode: "", sku: "", description: "", modelIds: [], imageUrl: "", repairIds: [], categoryId: "" });
        cekaHlaska.current = tr("Díl přidán");
        setNewProductOpen(false);
      });
      setLowStockDialogOpen(true);
      return false;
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
      barcode: newProduct.barcode.trim() || null,
      createdAt: new Date().toISOString(),
    };
    setData((d) => ({
      ...d,
      warehouses: doplnenySklad ? [...d.warehouses, doplnenySklad] : d.warehouses,
      products: [...d.products, product],
    }));
    setNewProduct({ name: "", stock: "", price: "", purchasePrice: "", minStock: "", supplierId: "", supplierSku: "", barcode: "", sku: "", description: "", modelIds: [], imageUrl: "", repairIds: [], categoryId: "" });
    cekaHlaska.current = tr("Díl přidán");
    return true;
  };

  // Brands, categories and models are managed in Devices page - no delete functions needed

  const deleteProduct = (id: string) => {
    setData((d) => ({ ...d, products: d.products.filter((p) => p.id !== id) }));
    // Hláška až po potvrzení z databáze – jinak by „smazáno" tvrdila i změna,
    // která se neuložila a po obnovení stránky je produkt zpátky.
    cekaHlaska.current = tr("Díl smazán");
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


  /* Před příjmem, výdejem a přesunem přes RPC dopsat rozdělané změny –
     jinak by se po pohybu dosadil nový stav přes ještě neuložené +/−. */
  const predZapisem = useCallback(async () => {
    zrusOpakovaniSkladu();
    await ulozSklad("Inventory.predPohybem");
  }, [ulozSklad]);

  /* Servis bez skladu: „Příjem zboží“ nesmí být slepá ulička. Výchozí sklad
     se založí jako dřív u naskladnění – ale jen když už víme, že servis
     opravdu žádný nemá (dokud se čte, je seznam prázdný jen zdánlivě) –
     a hned se uloží, protože příjem pak jde přes RPC proti databázi. */
  const zajistiSklad = useCallback(async (): Promise<string | null> => {
    const ted = dataRef.current;
    const existujici = vychoziSklad(ted.warehouses);
    if (existujici) return existujici;
    if (!nactenoRef.current) return null;
    const novy = novyVychoziSklad();
    const nova = { ...ted, warehouses: [...ted.warehouses, novy] };
    dataRef.current = nova;
    setData(nova);
    await ulozSklad("Inventory.zajistiSklad");
    return snimekProServis(sluzbaRef.current ?? "")?.warehouses.some((w) => w.id === novy.id) ? novy.id : null;
  }, [ulozSklad]);

  /** Dosadí stavy vrácené z RPC do dat i do snímku: databáze je už má, nic se neukládá. */
  const pouzijStavy = useCallback((stavy: NovyStav[], hlaska: string) => {
    const sid = sluzbaRef.current;
    if (!sid) return;
    const podle = new Map<string, NovyStav[]>();
    for (const st of stavy) podle.set(st.productId, [...(podle.get(st.productId) ?? []), st]);
    const uprav = (d: InventoryData): InventoryData => ({
      ...d,
      products: d.products.map((p) => {
        const z = podle.get(p.id);
        if (!z) return p;
        const st = { ...p.stockByWarehouse };
        for (const x of z) {
          if (x.quantity > 0) st[x.warehouseId] = x.quantity;
          else delete st[x.warehouseId];
        }
        return { ...p, stockByWarehouse: st, stock: celkemKusu(st) };
      }),
    });
    lastSaveAtRef.current = Date.now();
    if (posledniUlozeno?.sid === sid) posledniUlozeno = { sid, data: uprav(posledniUlozeno.data) };
    dataRef.current = uprav(dataRef.current);
    setData(uprav);
    showToast(hlaska, "success");
  }, []);

  const exportovatCsv = () => {
    const sklady = skladyPobocky;
    const csv = skladCsv(filteredProducts, sklady, {
      kategorie: (id) => (id ? data.productCategories.find((c) => c.id === id)?.name ?? "" : ""),
      modely: (ids) => ids.map((id) => nazvyModelu.get(id)).filter(Boolean).join(", "),
      dodavatel: (id) => (id ? suppliers.find((s) => s.id === id)?.name ?? "" : ""),
      rezervovano: (id) => reservations.get(id) ?? 0,
    });
    stahnoutSoubor(csv, `sklad-${new Date().toISOString().slice(0, 10)}.csv`, "text/csv;charset=utf-8");
    showToast(trN(filteredProducts.length, "Exportován {n} díl", "Exportovány {n} díly", "Exportováno {n} dílů"), "success");
  };

  const addWarehouse = (name: string) => {
    const n = name.trim();
    if (!n) return;
    if (data.warehouses.some((w) => w.name.toLowerCase() === n.toLowerCase())) {
      showToast(tr("Sklad s tímhle názvem už existuje"), "error");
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
    showToast(tr("Sklad přidán"), "success");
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
      showToast(tr("Poslední sklad nejde smazat"), "error");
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
      if (volbaSkladu === id) setWarehouseFilter("all");
      cekaHlaska.current = tr("Sklad smazán");
    };
    if (kusy > 0) {
      setDeleteWarehouseInfo({ id, kusy, onConfirm: smazat });
      return;
    }
    smazat();
  };

  // Brands, categories and models are managed in Devices page - no update functions needed

  /* Úprava dílu mění jen popisné údaje. Počet kusů se ve formuláři nemění –
     na to je +/− v detailu a Příjem/Výdej/Přesun, které se zapisují do
     historie pohybů. Dřív formulář přepisoval celkový počet a rozdíl
     tiše strkal do jednoho skladu. */
  const updateProduct = (id: string, productData: typeof editProductData) => {
    if (!productData.name.trim()) return;
    setData((d) => ({
      ...d,
      products: d.products.map((p) =>
        p.id === id
          ? {
              ...p,
              name: productData.name.trim(),
              modelIds: productData.modelIds || [],
              price: parseFloat(productData.price) || 0,
              sku: productData.sku.trim() || undefined,
              barcode: productData.barcode.trim() || null,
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
    cekaHlaska.current = tr("Díl upraven");
  };

  /** Formulář, jak se otevřel – podle něj se pozná rozepsaná úprava. */
  const vychoziUprava = useRef("");
  const upravaZmenena = !!editingProduct && JSON.stringify({ ...editProductData, modelSearch: "" }) !== vychoziUprava.current;
  const zacitUpravu = (p: Product) => {
    const vychozi = {
      name: p.name,
      stock: String(p.stock),
      price: String(p.price),
      sku: p.sku || "",
      barcode: p.barcode || "",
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
    };
    vychoziUprava.current = JSON.stringify(vychozi);
    setEditProductData(vychozi);
    setEditingProduct(p.id);
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>, isEdit: boolean) => {
    const file = e.target.files?.[0];
    if (!file) return;
    
    if (!file.type.startsWith('image/')) {
      reportError({
        code: "inventory.file_failed",
        error: undefined,
        userMessage: tr("Prosím vyberte obrázek"),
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
          userMessage: tr("Obrázek se nepodařilo nahrát: {chyba}", { chyba: err?.message ?? String(err) }),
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
      `${zverejnit ? tr("Posílá se do API") : tr("Vyřazeno z API")}: ${trN(dotcene.size, "{n} produkt", "{n} produkty", "{n} produktů")}`,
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
            ? tr("Neposílá se do veřejného API skladu, včetně všeho pod tím. Kliknutím zařadíš.")
            : tr("Posílá se do veřejného API skladu. Kliknutím vyřadíš i všechno pod tím.")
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
        {skryto ? tr("mimo API") : tr("v API")}
      </button>
    );
  };

  const skladyPobocky = useMemo(
    () => (activeBranchId ? data.warehouses.filter((w) => !w.branchId || w.branchId === activeBranchId) : data.warehouses),
    [data.warehouses, activeBranchId],
  );
  /* Vybraný sklad platí, jen když ho aktivní servis a pobočka mají. Po přepnutí
     by jinak filtr mířil na cizí sklad a všechny díly by ukazovaly nula kusů. */
  const warehouseFilter = skladyPobocky.some((w) => w.id === volbaSkladu) ? volbaSkladu : "all";
  /* Které sklady se sčítají: vybraný, jinak sklady pobočky (null = všechny). */
  const zobrazeneSklady = useMemo<string[] | null>(() => {
    if (warehouseFilter !== "all") return [warehouseFilter];
    return skladyPobocky.length === data.warehouses.length ? null : skladyPobocky.map((w) => w.id);
  }, [warehouseFilter, skladyPobocky, data.warehouses.length]);
  const kusy = useCallback((p: Product) => kusyVeSkladech(p, zobrazeneSklady), [zobrazeneSklady]);

  /* Modely se značkou („Apple iPhone 13“) – hledá se i podle nich. */
  const nazvyModelu = useMemo(() => {
    const znacky = new Map(devicesData.brands.map((b) => [b.id, b.name]));
    const kategorie = new Map(devicesData.categories.map((c) => [c.id, c.brandId]));
    return new Map(devicesData.models.map((m) => [m.id, [znacky.get(kategorie.get(m.categoryId) ?? ""), m.name].filter(Boolean).join(" ")]));
  }, [devicesData]);
  const hledani = useMemo(
    () => new Map(data.products.map((p) => [p.id, textProHledani(p, (id) => nazvyModelu.get(id))])),
    [data.products, nazvyModelu],
  );

  /* Všechno kromě filtru zásoby. Z toho se počítají čísla v čipech
     (Skladem 12 · Vyprodáno 3…), aby seděla na to, co je zrovna vidět. */
  const produktyPredZasobou = useMemo(() => {
    let products = data.products;
    if (selectedBrandId) {
      const brandCategoryIds = new Set(devicesData.categories.filter((c) => c.brandId === selectedBrandId).map((c) => c.id));
      const brandModelIds = new Set(devicesData.models.filter((m) => brandCategoryIds.has(m.categoryId)).map((m) => m.id));
      products = products.filter((p) => p.modelIds.some((mid) => brandModelIds.has(mid)));
    }
    if (selectedCategoryId) {
      const categoryModelIds = new Set(devicesData.models.filter((m) => m.categoryId === selectedCategoryId).map((m) => m.id));
      products = products.filter((p) => p.modelIds.some((mid) => categoryModelIds.has(mid)));
    }
    if (selectedModelId) products = products.filter((p) => p.modelIds.includes(selectedModelId));
    if (selectedProductCategoryId) products = products.filter((p) => p.categoryId === selectedProductCategoryId);
    if (hledanyText.trim()) products = products.filter((p) => odpovidaDotazu(hledani.get(p.id) ?? "", hledanyText));
    return products;
  }, [data.products, selectedBrandId, selectedCategoryId, selectedModelId, selectedProductCategoryId, hledanyText, hledani, devicesData]);

  const podminka = useCallback((f: FiltrZasoby) => (p: Product): boolean => {
    const n = kusy(p);
    switch (f) {
      case "inStock": return n > 0;
      case "dochazi": return dochazi({ stock: n, minStock: p.minStock });
      case "outOfStock": return n === 0;
      case "chybi": return (reservations.get(p.id) ?? 0) > n;
      case "cesta": return (naCeste.get(p.id) ?? 0) > 0;
      case "noModels": return p.modelIds.length === 0;
      default: return true;
    }
  }, [kusy, reservations, naCeste]);

  const pocty = useMemo(() => {
    const p = produktyPredZasobou;
    const n = (f: FiltrZasoby) => p.filter(podminka(f)).length;
    return { all: p.length, inStock: n("inStock"), dochazi: n("dochazi"), outOfStock: n("outOfStock"), chybi: n("chybi"), cesta: n("cesta"), noModels: n("noModels") };
  }, [produktyPredZasobou, podminka]);

  const filteredProducts = useMemo(
    () => seradDily(produktyPredZasobou.filter(podminka(productStockFilter)), razeni, kusy),
    [produktyPredZasobou, podminka, productStockFilter, razeni, kusy],
  );

  /* Úkoly nahoře počítají z celého skladu (pobočky), ne z filtru – jsou to
     ukazatele stavu, ne shrnutí seznamu. Hodnota = kusy × nákupní cena;
     kde nákupní chybí, bere se prodejní, a dlaždice to řekne v tooltipu. */
  const prehled = useMemo(() => {
    let dochaziN = 0, vyprodano = 0, chybi = 0, cestaDilu = 0, cestaKusu = 0, hodnota = 0, bezNakupni = 0;
    for (const p of data.products) {
      const n = kusy(p);
      if (dochazi({ stock: n, minStock: p.minStock })) dochaziN += 1;
      if (n === 0) vyprodano += 1;
      if ((reservations.get(p.id) ?? 0) > n) chybi += 1;
      const c = naCeste.get(p.id) ?? 0;
      if (c > 0) { cestaDilu += 1; cestaKusu += c; }
      const cena = p.purchasePrice ?? p.price;
      if (p.purchasePrice == null && n > 0) bezNakupni += 1;
      hodnota += n * (Number.isFinite(cena) ? cena : 0);
    }
    return { dochazi: dochaziN, vyprodano, chybi, cestaDilu, cestaKusu, hodnota, bezNakupni };
  }, [data.products, kusy, reservations, naCeste]);

  const filtrAktivni = !!(selectedBrandId || selectedCategoryId || selectedModelId || selectedProductCategoryId);
  const vymazatFiltry = () => {
    setProductSearchQuery("");
    setSelectedBrandId(null);
    setSelectedCategoryId(null);
    setSelectedModelId(null);
    setSelectedProductCategoryId(null);
    setProductStockFilter("all");
    setWarehouseFilter("all");
  };

  const cipy: { f: FiltrZasoby; popis: string; title?: string }[] = [
    { f: "all", popis: tr("Vše") },
    { f: "inStock", popis: tr("Skladem") },
    { f: "dochazi", popis: tr("Dochází"), title: tr("Skladem méně, než je minimální zásoba dílu (výchozí 5 ks), včetně vyprodaných") },
    { f: "outOfStock", popis: tr("Vyprodáno") },
    { f: "chybi", popis: tr("Chybí na zakázky"), title: tr("Rezervováno pro zakázky víc kusů, než je skladem") },
    { f: "cesta", popis: tr("Na cestě"), title: tr("Objednáno u dodavatele, ještě nedorazilo") },
    { f: "noModels", popis: tr("Bez modelu"), title: tr("Díly bez přiřazeného modelu zařízení") },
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
    const lines = text.split('\n').map(l => radekImportu(l.trim())).filter(l => l && !l.startsWith('#'));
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
                reason: tr("Nenalezen žádný odpovídající model"),
                suggestions: []
              });
            } else if (currentProduct.autoMatchedModels.length > 1 && currentProduct.autoMatchedModels.some((m: any) => m.confidence === "low")) {
              preview.needsReview.push({
                productName: currentProduct.name,
                reason: tr("Nalezeno více možných modelů, vyžaduje kontrolu"),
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
            preview.duplicates.push({ type: tr("Produkt"), name: productName });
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
        const price = parseFloat(castkaZTextu(line.substring(5)));
        if (!isNaN(price)) currentProduct.price = price;
      } else if (line.startsWith('SKLAD:') && currentProduct) {
        const stock = parseInt(castkaZTextu(line.substring(6)), 10);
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
              reason: tr("Nenalezen žádný odpovídající model"),
              suggestions: []
            });
          } else if (currentProduct.autoMatchedModels.length > 1 && currentProduct.autoMatchedModels.some((m: any) => m.confidence === "low")) {
            preview.needsReview.push({
              productName: currentProduct.name,
              reason: tr("Nalezeno více možných modelů, vyžaduje kontrolu"),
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
            reason: tr("Nenalezen žádný odpovídající model"),
            suggestions: []
          });
        } else if (currentProduct.autoMatchedModels.length > 1 && currentProduct.autoMatchedModels.some((m: any) => m.confidence === "low")) {
          preview.needsReview.push({
            productName: currentProduct.name,
            reason: tr("Nalezeno více možných modelů, vyžaduje kontrolu"),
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
      // Poznámkový blok i Excel na českých Windows ukládají ve Windows-1250.
      void file.arrayBuffer().then((b) => setImportPreview(parseImportFile(dekodujText(new Uint8Array(b)))));
    }
  };

  const downloadTemplate = () => {
    const template = tr("# Vzorový soubor pro import produktů\n# Řádky začínající # jsou komentáře a budou ignorovány\n# Struktura: PRODUKT > SKU > CENA > SKLAD > MODELY (volitelné) > POPIS (volitelné)\n# Mezi produkty použijte oddělovač ---\n# Pokud MODELY není zadáno, systém automaticky přiřadí produkt k modelům na základě názvu\n\nPRODUKT: Displej iPhone 15\nSKU: DISP-IP15-001\nCENA: 2500\nSKLAD: 10\nPOPIS: Originální displej pro iPhone 15\n# MODELY: iPhone 15 (volitelné - pokud není zadáno, systém automaticky najde odpovídající modely)\n---\nPRODUKT: Baterie Dyson V11\nSKU: BAT-DY-V11\nCENA: 1200\nSKLAD: 5\nPOPIS: Náhradní baterie pro Dyson V11\n# Systém automaticky najde model \"V11\" nebo \"Dyson V11\" v databázi\n---\nPRODUKT: Kryt Samsung Galaxy S24\nSKU: KRYT-SG-S24\nCENA: 800\nSKLAD: 15\nPOPIS: Zadní kryt pro Samsung Galaxy S24\n---\nPRODUKT: Lepidlo univerzální\nSKU: LEP-UNI-001\nCENA: 150\nSKLAD: 50\nPOPIS: Univerzální lepidlo pro opravy\nMODELY: iPhone 15, iPhone 15 Pro, Samsung Galaxy S24\n# Pro univerzální produkty můžete explicitně zadat více modelů\n---\nPRODUKT: Baterie iPhone 15 Pro Max\nSKU: BAT-IP15PM\nCENA: 1400\nSKLAD: 8\nPOPIS: Náhradní baterie pro iPhone 15 Pro Max\n---");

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

    // Hláška až po zápisu do databáze. Dřív se po zavření importu sklad znovu
    // načetl, neuložené produkty tím přepsal a „Import dokončen“ nebyla pravda.
    cekaHlaska.current = tr("Import dokončen");
    setShowImport(false);
    setImportPreview(null);
  };

  if (showImport) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
          <div>
            <div style={{ fontSize: 22, fontWeight: 950, color: "var(--text)" }}>{tr("Import produktů")}</div>
            <div style={{ fontSize: 13, color: "var(--muted)", marginTop: 4 }}>
              {tr("Importujte produkty z TXT souboru s automatickým přiřazením k modelům")}
            </div>
          </div>
          <Button variant="soft" onClick={() => setShowImport(false)}>
            {tr("Zpět na Sklad")}
          </Button>
        </div>

        <div style={card}>
          <div style={{ fontWeight: 950, fontSize: 16, marginBottom: 16, color: "var(--text)" }}>
            {tr("Návod k použití")}
          </div>
          <div style={{ fontSize: 13, color: "var(--text)", lineHeight: 1.6, marginBottom: 20 }}>
            <p style={{ marginBottom: 12 }}>
              <Tr t="<strong>Struktura souboru:</strong> Každý produkt začíná klíčovým slovem PRODUKT: následovaným názvem." strong={(o) => <strong>{o}</strong>} />
            </p>
            <p style={{ marginBottom: 12 }}>
              <Tr t={"<strong>Automatické přiřazení:</strong> Pokud nezadáte MODELY:, systém automaticky najde odpovídající modely na základě názvu produktu. Například produkt \"Displej iPhone 15\" bude automaticky přiřazen k modelu \"iPhone 15\"."} strong={(o) => <strong>{o}</strong>} />
            </p>
            <p style={{ marginBottom: 12 }}>
              <Tr t="<strong>Explicitní přiřazení:</strong> Pro přesné přiřazení použijte MODELY: a uveďte názvy modelů oddělené čárkou." strong={(o) => <strong>{o}</strong>} />
            </p>
            <p style={{ marginBottom: 12 }}>
              <Tr t="<strong>Oddělovač:</strong> Mezi jednotlivými produkty použijte řádek s <code>---</code>." strong={(o) => <strong>{o}</strong>} code={(o) => <code style={{ background: "var(--panel-2)", padding: "2px 6px", borderRadius: 4 }}>{o}</code>} />
            </p>
            <p style={{ marginBottom: 12 }}>
              <Tr t="<strong>Komentáře:</strong> Řádky začínající <code>#</code> jsou ignorovány." strong={(o) => <strong>{o}</strong>} code={(o) => <code style={{ background: "var(--panel-2)", padding: "2px 6px", borderRadius: 4 }}>{o}</code>} />
            </p>
            <Button variant="primary" onClick={downloadTemplate} style={{ marginTop: 8 }}>
              {tr("Stáhnout vzorový soubor")}
            </Button>
          </div>
        </div>

        <div style={card}>
          <div style={{ fontWeight: 950, fontSize: 16, marginBottom: 16, color: "var(--text)" }}>
            {tr("Nahrát soubor")}
          </div>
          <input
            type="file"
            aria-label={tr("Soubor k importu")}
            accept=".txt"
            onChange={handleFileSelect}
            style={{ ...inputStyle, padding: "8px 12px", cursor: "pointer" }}
          />
        </div>

        {importPreview && (
          <div style={{ ...card, maxHeight: "none", overflow: "visible" }}>
            <div style={{ fontWeight: 950, fontSize: 16, marginBottom: 16, color: "var(--text)" }}>
              {tr("Náhled importu")}
            </div>
            
            {/* Summary */}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 100px), 1fr))", gap: 12, marginBottom: 20 }}>
              <div style={{ padding: 12, background: "var(--panel-2)", borderRadius: 8, textAlign: "center" }}>
                <div style={{ fontSize: 24, fontWeight: 950, color: "var(--accent)", marginBottom: 4 }}>
                  {importPreview.products.length}
                </div>
                <div style={{ fontSize: 12, color: "var(--muted)" }}>{tr("Produktů")}</div>
              </div>
              <div style={{ padding: 12, background: "var(--panel-2)", borderRadius: 8, textAlign: "center" }}>
                <div style={{ fontSize: 24, fontWeight: 950, color: importPreview.duplicates.length > 0 ? "rgba(239, 68, 68, 0.9)" : "var(--accent)", marginBottom: 4 }}>
                  {importPreview.duplicates.length}
                </div>
                <div style={{ fontSize: 12, color: "var(--muted)" }}>{tr("Duplicit")}</div>
              </div>
              <div style={{ padding: 12, background: "var(--panel-2)", borderRadius: 8, textAlign: "center" }}>
                <div style={{ fontSize: 24, fontWeight: 950, color: importPreview.needsReview.length > 0 ? "rgba(255, 193, 7, 0.9)" : "var(--accent)", marginBottom: 4 }}>
                  {importPreview.needsReview.length}
                </div>
                <div style={{ fontSize: 12, color: "var(--muted)" }}>{tr("Vyžaduje kontrolu")}</div>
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
                      {isDuplicate && <span style={{ marginLeft: 8, fontSize: 11, color: "rgba(239, 68, 68, 0.9)" }}><WarningIcon size={12} /> {tr("Duplicitní")}</span>}
                      {needsReview && <span style={{ marginLeft: 8, fontSize: 11, color: "rgba(255, 193, 7, 0.9)" }}><WarningIcon size={12} /> {tr("Vyžaduje kontrolu")}</span>}
                    </div>
                    <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 8 }}>
                      <div>{tr("SKU: {sku}", { sku: product.sku || "—" })}</div>
                      <div>{tr("Cena: {price} Kč | Sklad: {stock} ks", { price: product.price, stock: product.stock })}</div>
                      {product.description && <div>{tr("Popis: {description}", { description: product.description })}</div>}
                    </div>
                    {product.explicitModels && product.explicitModels.length > 0 ? (
                      <div style={{ fontSize: 11, color: "var(--text)", marginTop: 8 }}>
                        <strong>{tr("Explicitně přiřazeno k modelům ({pocet}):", { pocet: product.explicitModels.length })}</strong>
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
                        <strong>{tr("Automaticky přiřazeno k modelům:")}</strong>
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
                        <WarningIcon size={13} /> {tr("Nenalezen žádný odpovídající model - produkt bude importován bez přiřazení k modelu")}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {importPreview.needsReview.length > 0 && (
              <div style={{ marginBottom: 16, padding: 12, background: "rgba(255, 193, 7, 0.1)", borderRadius: 8, border: "1px solid rgba(255, 193, 7, 0.3)" }}>
                <div style={{ fontWeight: 700, color: "rgba(255, 193, 7, 0.9)", marginBottom: 8 }}>
                  <WarningIcon size={13} /> {tr("Produkty vyžadující kontrolu ({pocet}):", { pocet: importPreview.needsReview.length })}
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {importPreview.needsReview.map((nr, idx) => (
                    <div key={idx} style={{ fontSize: 12, color: "var(--text)", padding: "8px", background: "rgba(255, 193, 7, 0.1)", borderRadius: 4 }}>
                      <div style={{ fontWeight: 600, marginBottom: 4 }}>{nr.productName}</div>
                      <div style={{ fontSize: 11, color: "var(--muted)", marginBottom: 4 }}>{nr.reason}</div>
                      {nr.suggestions.length > 0 && (
                        <div style={{ fontSize: 11 }}>
                          <strong>{tr("Navržené modely:")}</strong>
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
                  {tr("Tyto produkty budou importovány, ale bez přiřazení k modelům. Můžete je později upravit ručně.")}
                </div>
              </div>
            )}

            {importPreview.duplicates.length > 0 && (
              <div style={{ marginBottom: 16, padding: 12, background: "rgba(239, 68, 68, 0.1)", borderRadius: 8, border: "1px solid rgba(239, 68, 68, 0.3)" }}>
                <div style={{ fontWeight: 700, color: "rgba(239, 68, 68, 0.9)", marginBottom: 8 }}>
                  <WarningIcon size={13} /> {tr("Nalezené duplicity ({pocet}):", { pocet: importPreview.duplicates.length })}
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  {importPreview.duplicates.map((dup, idx) => (
                    <div key={idx} style={{ fontSize: 12, color: "var(--text)", padding: "4px 8px", background: "rgba(239, 68, 68, 0.1)", borderRadius: 4 }}>
                      {dup.type}: {dup.name}
                    </div>
                  ))}
                </div>
                <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 8 }}>
                  {tr("Duplicitní položky budou přeskočeny při importu.")}
                </div>
              </div>
            )}

            <Button variant="primary"
              onClick={executeImport} style={{ marginTop: 16, width: "100%" }}
            >
              {tr("Provést import ({pocet} produktů)", { pocet: importPreview.products.length })}
            </Button>
          </div>
        )}
      </div>
    );
  }

  const vybranyDil = vybranyDilId ? data.products.find((p) => p.id === vybranyDilId) ?? null : null;

  /** Nový díl; s EAN z čtečky nebo z hledání rovnou vyplněným. */
  const otevritNovyDil = (ean?: string) => {
    if (ean) setNewProduct((p) => ({ ...p, barcode: ean }));
    setNewProductOpen(true);
  };

  /* Pole formuláře dílu – společná pro „Nový díl“ i „Upravit díl“. */
  type HodnotyDilu = { name: string; price: string; purchasePrice: string; minStock: string; supplierId: string; supplierSku: string; barcode: string; sku: string; description: string; imageUrl: string; categoryId: string; repairIds: string[] };
  const poleDilu = <T extends HodnotyDilu>(
    v: T,
    zmen: (patch: Partial<HodnotyDilu>) => void,
    kde: "new" | "edit",
    opravy: { id: string; name: string }[],
    kategorie: ProductCategory[],
    obrazekRef: React.RefObject<HTMLInputElement | null>,
  ) => (
    <>
      <div style={{ display: "grid", gridTemplateColumns: isNarrow ? "1fr" : "1fr 1fr", gap: 10 }}>
        <Field label={tr("Kód (SKU)")} optional hint={tr("Váš vlastní kód dílu.")}>
          {({ id }) => <Input id={id} value={v.sku} onChange={(e) => zmen({ sku: e.target.value })} autoComplete="off" />}
        </Field>
        <Field label={tr("EAN / čárový kód")} optional hint={tr("Načtete čtečkou do pole.")}>
          {({ id }) => (
            <Input id={id} value={v.barcode} inputMode="numeric" maxLength={64} autoComplete="off" onChange={(e) => zmen({ barcode: e.target.value })}
              onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); /* čtečka končí Enterem – neodesílat formulář */ }} />
          )}
        </Field>
      </div>
      {poleObjednavani(v, (patch) => zmen(patch), kde, inputStyle)}
      <Field label={tr("Kategorie dílu")} optional>
        {({ id }) => (
          <Select id={id} value={v.categoryId} onChange={(e) => zmen({ categoryId: e.target.value })}>
            <option value="">{tr("Bez kategorie")}</option>
            {kategorie.map((cat) => <option key={cat.id} value={cat.id}>{cat.name}</option>)}
          </Select>
        )}
      </Field>
      <Field label={tr("Popis")} optional>
        {({ id }) => <Textarea id={id} rows={2} value={v.description} onChange={(e) => zmen({ description: e.target.value })} />}
      </Field>
      <div className="ui-field">
        <span className="ui-field__label"><Tr t="Obrázek <span>(nepovinné)</span>" span={(o) => <span className="ui-field__optional">{o}</span>} /></span>
        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          {v.imageUrl && <img src={v.imageUrl} alt={tr("Náhled dílu")} style={{ width: 64, height: 64, objectFit: "cover", borderRadius: 8, border }} />}
          <input ref={obrazekRef} type="file" accept="image/*" hidden onChange={(e) => { handleImageUpload(e, kde === "edit"); e.target.value = ""; }} />
          <Button variant="soft" size="sm" icon={<CameraIcon size={14} />} disabled={nahravamObrazek} onClick={() => obrazekRef.current?.click()}>
            {nahravamObrazek ? tr("Nahrávám…") : v.imageUrl ? tr("Změnit obrázek") : tr("Vybrat obrázek")}
          </Button>
          {v.imageUrl && (
            <Button variant="ghost" size="sm" onClick={() => { void smazObrazekProduktu(supabase, v.imageUrl); zmen({ imageUrl: "" }); }}>
              {tr("Odstranit")}
            </Button>
          )}
        </div>
      </div>
      {opravy.length > 0 && (
        <div className="ui-field">
          <span className="ui-field__label"><Tr t="Používá se u oprav <span>(díl se při přidání opravy na zakázku sám rezervuje)</span>" span={(o) => <span className="ui-field__optional">{o}</span>} /></span>
          <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 160, overflowY: "auto", padding: 8, border, borderRadius: 8 }}>
            {opravy.map((repair) => (
              <label key={repair.id} style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", minHeight: 28 }}>
                <input
                  type="checkbox"
                  checked={v.repairIds.includes(repair.id)}
                  onChange={(e) => zmen({ repairIds: e.target.checked ? [...v.repairIds, repair.id] : v.repairIds.filter((x) => x !== repair.id) })}
                />
                <span style={{ fontSize: 13 }}>{repair.name}</span>
              </label>
            ))}
          </div>
        </div>
      )}
    </>
  );

  const upravovany = editingProduct ? data.products.find((p) => p.id === editingProduct) ?? null : null;
  const opravyUpravovaneho = upravovany
    ? (devicesData.repairs || []).filter((r) => r.modelIds && editProductData.modelIds.some((m) => r.modelIds.includes(m)))
    : [];

  const vyberySkladuARazeni = (
    <>
    {skladyPobocky.length > 1 && (
      <Select
        aria-label={tr("Který sklad ukazovat")}
        value={warehouseFilter}
        onChange={(e) => setWarehouseFilter(e.target.value)}
        style={{ flex: isNarrow ? "1 1 140px" : "0 0 auto", minWidth: 0, width: isNarrow ? "auto" : undefined }}
      >
        <option value="all">{hasBranches && activeBranchId ? tr("Sklady pobočky") : tr("Všechny sklady")}</option>
        {skladyPobocky.map((w) => (
          <option key={w.id} value={w.id}>{w.name}</option>
        ))}
      </Select>
    )}
    <Select
      aria-label={tr("Řazení")}
      value={razeni}
      onChange={(e) => setRazeni(e.target.value as Razeni)}
      style={{ flex: isNarrow ? "1 1 140px" : "0 0 auto", minWidth: 0, width: isNarrow ? "auto" : undefined }}
    >
      {(Object.keys(POPIS_RAZENI) as Razeni[]).map((r) => (
        <option key={r} value={r}>{tr("Řadit: {podle}", { podle: trD(POPIS_RAZENI[r]) })}</option>
      ))}
    </Select>
    </>
  );

  return (
    <div data-tour="inventory-main" style={{ display: "flex", flexDirection: "column", gap: "var(--space-5)" }}>
      <PageHeader
        title={tr("Sklad")}
        subtitle={stavNacteni !== "hotovo" && data.products.length === 0 ? (stavNacteni === "chyba" ? tr("Sklad se nenačetl") : tr("Načítám…")) : `${trN(data.products.length, "{n} produkt", "{n} produkty", "{n} produktů")} · ${trN(data.warehouses.length, "{n} sklad", "{n} sklady", "{n} skladů")}`}
        actions={
          zalozka === "products" && !isNarrow ? (
          <>
            {canAdjustInventoryQuantity && (
              <Button variant="primary" icon={<BoxIcon size={14} />} data-tour="inventory-restock" onClick={() => setRestockOpen(true)}>
                {tr("Příjem zboží")}
              </Button>
            )}
            {canEditInventory && (
              <Button variant="soft" icon={<PlusIcon size={14} />} data-tour="inventory-novy" onClick={() => otevritNovyDil()}>
                {tr("Nový díl")}
              </Button>
            )}
            <Button variant="ghost" icon={<DownloadIcon size={14} />} onClick={exportovatCsv} disabled={filteredProducts.length === 0} title={tr("Stáhnout zobrazené díly jako CSV pro Excel")}>
              {tr("Export")}
            </Button>
            {canEditInventory && (
              <Button variant="ghost" icon={<DownloadIcon size={14} />} data-tour="inventory-import" onClick={() => setShowImport(true)}>
                {tr("Import")}
              </Button>
            )}
          </>
          ) : undefined
        }
      />

      <Segmented
        ariaLabel={tr("Část skladu")}
        value={zalozka}
        onChange={setZalozka}
        options={[
          { value: "products", label: <>{tr("Produkty")}<Pocet n={data.products.length} /></>, dataTour: "inventory-zalozka-produkty" },
          {
            value: "orders",
            label: <>{tr("Objednávky")}{aktivnichObjednavek > 0 && <Pocet n={aktivnichObjednavek} />}</>,
            dataTour: "inventory-zalozka-objednavky",
            title: poNedostupne ? trD(HLASKA_NEDOSTUPNE) : tr("Návrhy a objednávky dílů u dodavatelů"),
          },
          { value: "suppliers", label: <>{tr("Dodavatelé")}{suppliers.length > 0 && <Pocet n={suppliers.length} />}</> },
          { value: "inventura", label: tr("Inventura"), title: tr("Fyzické přepočítání skladu, zápis rozdílů a protokol"), dataTour: "inventory-inventura" },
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
      {(stavNacteni === "hotovo" || data.products.length > 0) && <PrehledSkladu
        dochazi={prehled.dochazi}
        vyprodano={prehled.vyprodano}
        chybiNaZakazky={prehled.chybi}
        naCesteDilu={prehled.cestaDilu}
        naCesteKusu={prehled.cestaKusu}
        hodnota={prehled.hodnota}
        bezNakupniCeny={prehled.bezNakupni}
        filtr={productStockFilter}
        onFiltr={setProductStockFilter}
      />}

      {!canAdjustInventoryQuantity && !canEditInventory && (
        <div className="sk-rada sk-rada--info">{tr("Sklad máte jen pro čtení. Díly a počty kusů mění člen s právem upravovat sklad.")}</div>
      )}

      {/* DÍLY – seznam vlevo, detail vybraného dílu vpravo (na telefonu přes celou obrazovku). */}
      <div className={`sk-rozlozeni${vybranyDil && !isNarrow && !vPanelu ? "" : " sk-rozlozeni--bez-detailu"}`}>
        <div className="sk-panel" data-tour="inventory-products">
          {data.products.length === 0 && stavNacteni !== "hotovo" ? (
            <div style={{ padding: "var(--space-4)" }} role={stavNacteni === "chyba" ? "alert" : "status"}>
              <PrazdnyStav
                nadpis={stavNacteni === "chyba" ? tr("Sklad se nepodařilo načíst") : tr("Načítám sklad…")}
                text={stavNacteni === "chyba" ? tr("Díly nezmizely, jen se k nim teď aplikace nedostala. Zkouší to sama dál.") : ""}
                akce={stavNacteni === "chyba" ? <Button variant="soft" onClick={() => zkusitHnedRef.current?.()}>{tr("Zkusit znovu")}</Button> : null}
              />
            </div>
          ) : data.products.length === 0 ? (
            <div style={{ padding: "var(--space-4)" }}>
              <PrazdnyStav
                nadpis={tr("Zatím žádné díly")}
                text={tr("Přidejte první díl s nákupní cenou, nebo nahrajte celý sklad z textového souboru (vzor je v importu). Díl navázaný na opravu se pak při přidání na zakázku sám rezervuje.")}
                akce={
                  <>
                    {canEditInventory && (
                      <Button variant="primary" icon={<PlusIcon size={14} />} onClick={() => otevritNovyDil()}>
                        {tr("Přidat první díl")}
                      </Button>
                    )}
                    {canEditInventory && (
                      <Button variant="soft" icon={<DownloadIcon size={14} />} onClick={() => setShowImport(true)}>
                        {tr("Import ze souboru")}
                      </Button>
                    )}
                    {/* Průvodce skladem spouští App.tsx (posluchač jobsheet:pruvodce). */}
                    <Button variant="ghost" onClick={() => window.dispatchEvent(new CustomEvent("jobsheet:pruvodce", { detail: { id: "sklad" } }))}>
                      {tr("Ukázat, jak")}
                    </Button>
                  </>
                }
              />
            </div>
          ) : (
            <>
              <div className="sk-panel__hlava">
                <div className="sk-hledani">
                  <div className="sk-hledani__pole">
                    <span aria-hidden="true"><SearchIcon size={15} /></span>
                    <Input
                      type="search"
                      aria-label={tr("Hledat produkt")}
                      placeholder={isNarrow ? tr("Díl, kód, EAN, model…") : tr("Hledat díl, kód, EAN nebo model… (čtečka: naskenujte a Enter)")}
                      value={productSearchQuery}
                      enterKeyHint="search"
                      autoComplete="off"
                      onChange={(e) => setProductSearchQuery(e.target.value)}
                      onKeyDown={(e) => {
                        /* Čtečka čárových kódů končí Enterem: přesný kód rovnou otevře díl. */
                        if (e.key !== "Enter") return;
                        const dil = najdiPodleKodu(productSearchQuery, data.products) ?? (filteredProducts.length === 1 ? filteredProducts[0] : null);
                        if (dil) {
                          e.preventDefault();
                          setVybranyDilId(dil.id);
                        }
                      }}
                    />
                  </div>
                  {!isNarrow && vyberySkladuARazeni}
                  <Button
                    variant={filtrAktivni || filtryOtevrene ? "soft" : "ghost"}
                    size="sm"
                    aria-expanded={filtryOtevrene}
                    onClick={() => setFiltryOtevrene((o) => !o)}
                    style={{ minHeight: isNarrow ? 40 : undefined }}
                  >
                    {tr("Filtry")}{filtrAktivni || (isNarrow && (warehouseFilter !== "all" || razeni !== "nazev")) ? " ●" : ""}
                  </Button>
                </div>

                <div className="sk-cipy" role="group" aria-label={tr("Filtr zásoby")}>
                  {cipy.map((c) => (
                    <button
                      key={c.f}
                      type="button"
                      className="sk-cip"
                      aria-pressed={productStockFilter === c.f}
                      title={c.title}
                      onClick={() => setProductStockFilter(c.f)}
                    >
                      {c.popis} <b>{pocty[c.f]}</b>
                    </button>
                  ))}
                </div>

                {filtryOtevrene && (
                  <div style={{ display: "grid", gap: 10 }}>
                    {isNarrow && <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>{vyberySkladuARazeni}</div>}
                    {data.productCategories.length > 0 && (
                      <div className="sk-filtry">
                        <Field label={tr("Kategorie dílu")}>
                          {({ id }) => (
                            <Select id={id} value={selectedProductCategoryId ?? ""} onChange={(e) => setSelectedProductCategoryId(e.target.value || null)}>
                              <option value="">{tr("Všechny kategorie")}</option>
                              {data.productCategories.map((c) => (
                                <option key={c.id} value={c.id}>{c.name}</option>
                              ))}
                            </Select>
                          )}
                        </Field>
                      </div>
                    )}
                    {devicesData.brands.length > 0 && (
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
                    )}
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                      {(filtrAktivni || productStockFilter !== "all" || productSearchQuery) && (
                        <Button variant="ghost" size="sm" icon={<XIcon size={14} />} onClick={vymazatFiltry}>{tr("Vymazat filtry")}</Button>
                      )}
                      {isNarrow && (
                        <Button variant="ghost" size="sm" icon={<DownloadIcon size={14} />} onClick={exportovatCsv} disabled={filteredProducts.length === 0}>{tr("Export CSV")}</Button>
                      )}
                      {isNarrow && canEditInventory && (
                        <Button variant="ghost" size="sm" icon={<DownloadIcon size={14} />} data-tour="inventory-import" onClick={() => setShowImport(true)}>{tr("Import")}</Button>
                      )}
                      {ukazatViditelnost && canEditInventory && filteredProducts.length > 0 && (
                        <>
                          <span style={{ fontSize: 12, color: "var(--muted)", marginLeft: "auto" }}>
                            {tr("Veřejné API ({pocet} zobrazených):", { pocet: filteredProducts.length })}
                          </span>
                          <Button variant="ghost" size="sm" onClick={() => hromadnaViditelnost(true)}>{tr("Zveřejnit vše")}</Button>
                          <Button variant="ghost" size="sm" onClick={() => hromadnaViditelnost(false)}>{tr("Skrýt vše")}</Button>
                        </>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {filteredProducts.length === 0 ? (
                <div style={{ padding: "var(--space-4)" }}>
                  <PrazdnyStav
                    nadpis={tr("Nic neodpovídá filtru")}
                    text={vypadaJakoKod(productSearchQuery) && canEditInventory ? tr("Díl s tímhle kódem ve skladu není. Můžete ho rovnou založit.") : tr("Zkuste jiné hledání, nebo filtr vymažte.")}
                    akce={
                      <>
                        <Button variant="soft" icon={<XIcon size={14} />} onClick={vymazatFiltry}>
                          {tr("Vymazat filtr")}
                        </Button>
                        {vypadaJakoKod(productSearchQuery) && canEditInventory && (
                          <Button variant="primary" icon={<PlusIcon size={14} />} onClick={() => otevritNovyDil(productSearchQuery.trim())}>
                            {tr("Založit díl s tímto EAN")}
                          </Button>
                        )}
                      </>
                    }
                  />
                </div>
              ) : (
                <SeznamDilu
                  key={`${productStockFilter}|${hledanyText}|${razeni}|${warehouseFilter}|${selectedModelId}|${selectedProductCategoryId}`}
                  dily={filteredProducts}
                  vybranyId={vybranyDilId}
                  onVyber={setVybranyDilId}
                  kusy={(p) => kusyVeSkladech(p, zobrazeneSklady)}
                  rezervovano={(id) => reservations.get(id) ?? 0}
                  naCeste={(id) => naCeste.get(id) ?? 0}
                  popis={(p) =>
                    [p.sku, p.modelIds.length ? p.modelIds.slice(0, 2).map((id) => nazvyModelu.get(id)).filter(Boolean).join(", ") + (p.modelIds.length > 2 ? ` +${p.modelIds.length - 2}` : "") : tr("bez modelu")]
                      .filter(Boolean)
                      .join(" · ")
                  }
                />
              )}
            </>
          )}
        </div>

        {vybranyDil && (() => {
          const detail = (
            <DetailDilu
              key={vybranyDil.id}
              dil={vybranyDil}
              serviceId={activeServiceId}
              sklady={warehouseFilter === "all" ? skladyPobocky : skladyPobocky.filter((w) => w.id === warehouseFilter)}
              rezervovano={reservations.get(vybranyDil.id) ?? 0}
              naCeste={naCeste.get(vybranyDil.id) ?? 0}
              spotreba90={spotreba.get(vybranyDil.id) ?? 0}
              dodaciLhuta={suppliers.find((x) => x.id === vybranyDil.supplierId)?.leadDays ?? null}
              dodavatel={suppliers.find((x) => x.id === vybranyDil.supplierId)?.name ?? null}
              kategorie={vybranyDil.categoryId ? data.productCategories.find((c) => c.id === vybranyDil.categoryId)?.name ?? null : null}
              modely={vybranyDil.modelIds.map((id) => nazvyModelu.get(id)).filter(Boolean).join(", ")}
              canAdjust={canAdjustInventoryQuantity}
              canEdit={canEditInventory}
              stitekApi={canEditInventory ? stitekViditelnosti("products", vybranyDil) : null}
              onZavrit={() => setVybranyDilId(null)}
              onUpravit={() => zacitUpravu(vybranyDil)}
              onSmazat={() => askDeleteProduct(vybranyDil)}
              onUpravKusy={(wid, delta) => adjustStock(vybranyDil.id, wid, delta)}
              onPohyb={setPohyb}
              onObjednat={(ks) => void objednatProdukt(vybranyDil, ks)}
            />
          );
          return vPanelu ? (
            <PanelZaznamu
              nazev={tr("Detail dílu")}
              ceho={tr("díl")}
              poradi={filteredProducts.map((p) => p.id)}
              otevreny={vybranyDil.id}
              onOtevrit={setVybranyDilId}
              onZavrit={zavritDil}
              blokovano={pohyb !== null || restockOpen || newProductOpen || deleteProductInfo !== null}
            >
              {detail}
            </PanelZaznamu>
          ) : isNarrow ? detail : (
            /* Původní vzhled: detail zůstává ve sloupci vedle tabulky, šipky jsou nad ním. */
            <div className="zaz-sloupec">
              <RadekSipek ceho={tr("díl")} poradi={filteredProducts.map((p) => p.id)} otevreny={vybranyDil.id} onOtevrit={setVybranyDilId} />
              {detail}
            </div>
          );
        })()}
      </div>

      {/* Portál do body jako plovoucí tlačítko v App.tsx – fixed uvnitř obsahu by se vztahovalo ke kontejneru. */}
      {/* Jen na zobrazené stránce: portál leží mimo kontejner stránky, který App.tsx schovává přes display: none. */}
      {strankaAktivni && isNarrow && (canAdjustInventoryQuantity || canEditInventory) && !vybranyDil && !restockOpen && !newProductOpen && createPortal(
        <div className="sk-lista">
          {canAdjustInventoryQuantity && (
            <Button variant="primary" icon={<BoxIcon size={16} />} data-tour="inventory-restock" onClick={() => setRestockOpen(true)}>
              {tr("Příjem zboží")}
            </Button>
          )}
          {canEditInventory && (
            <Button variant="soft" icon={<PlusIcon size={16} />} data-tour="inventory-novy" onClick={() => otevritNovyDil()}>
              {tr("Nový díl")}
            </Button>
          )}
        </div>,
        document.body,
      )}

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
          <span>{tr("Správa skladu")}</span>
          <span style={{ fontWeight: 500, color: "var(--muted)", fontSize: "var(--text-sm)" }}>
            {tr("sklady a kategorie produktů")}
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
              <SectionHeading size="sm">{tr("Sklady")}</SectionHeading>
              <div style={{ fontSize: "var(--text-sm)", color: "var(--muted)", marginTop: "calc(-1 * var(--space-2))", marginBottom: 12 }}>
                {tr("Stejný díl může ležet ve víc skladech. Součet je pak zásoba produktu.")}
              </div>

              <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
                <input
                  placeholder={tr("Nový sklad…")}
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
                  aria-label={tr("Přidat sklad")}
                  icon={<PlusIcon size={14} />}
                  disabled={!newWarehouseName.trim()}
                  onClick={() => { addWarehouse(newWarehouseName); setNewWarehouseName(""); }}
                  style={{
                    flexShrink: 0,
                    opacity: !newWarehouseName.trim() ? 0.6 : 1,
                    cursor: !newWarehouseName.trim() ? "not-allowed" : "pointer",
                  }}
                  title={!newWarehouseName.trim() ? tr("Zadejte název skladu") : tr("Přidat sklad")}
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
                            {tr("Uložit")}
                          </Button>
                        </>
                      ) : (
                        <>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontSize: 13, fontWeight: 700, color: "var(--text)", display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                              <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{w.name}</span>
                              {w.isDefault && (
                                <span style={{ padding: "1px 5px", borderRadius: 4, background: "var(--accent-soft)", fontSize: "var(--text-xs)", fontWeight: 700, color: "var(--muted)" }}>
                                  {tr("výchozí")}
                                </span>
                              )}
                            </div>
                            <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2 }}>
                              {[ksText(kusy), ukazatViditelnost && (w.publicVisible ? tr("ve veřejné dostupnosti") : tr("mimo veřejnou dostupnost")), hasBranches && w.branchId && branchById(w.branchId)?.name].filter(Boolean).join(" · ")}
                            </div>
                          </div>
                          {hasBranches && (
                            <select
                              className="ui-input"
                              aria-label={tr("Pobočka skladu")}
                              title={tr("Ke které pobočce sklad patří")}
                              value={w.branchId ?? ""}
                              onChange={(e) => updateWarehouse(w.id, { branchId: e.target.value || null })}
                              style={{ width: "auto", padding: "4px 8px", fontSize: 11 }}
                            >
                              <option value="">{tr("Bez pobočky")}</option>
                              {branches.map((b) => (
                                <option key={b.id} value={b.id}>{b.name}</option>
                              ))}
                            </select>
                          )}
                          {!w.isDefault && (
                            <Button
                              variant="ghost"
                              size="sm"
                              title={tr("Sem půjde automatický odpis a zápis přes API")}
                              onClick={() => updateWarehouse(w.id, { isDefault: true })}
                              style={{ fontSize: 11 }}
                            >
                              {tr("Výchozí")}
                            </Button>
                          )}
                          {ukazatViditelnost && (
                            <Button
                              variant={w.publicVisible ? "ghost" : "soft"}
                              size="sm"
                              title={tr("Počítat kusy z tohohle skladu do veřejné dostupnosti?")}
                              onClick={() => updateWarehouse(w.id, { publicVisible: !w.publicVisible })}
                              style={{ fontSize: 11, color: w.publicVisible ? "var(--muted)" : "var(--warning-text)" }}
                            >
                              {w.publicVisible ? tr("Veřejný") : tr("Neveřejný")}
                            </Button>
                          )}
                          <Button
                            variant="ghost"
                            size="sm"
                            iconOnly
                            aria-label={tr("Přejmenovat sklad")}
                          icon={<EditIcon size={14} />}
                            title={tr("Přejmenovat")}
                            onClick={() => { setEditingWarehouse(w.id); setEditWarehouseName(w.name); }}
                            style={{ fontSize: 11 }}
                          />
                          <Button
                            variant="danger"
                            size="sm"
                            iconOnly
                            aria-label={tr("Smazat sklad")}
                          icon={<TrashIcon size={14} />}
                            disabled={data.warehouses.length <= 1}
                            title={data.warehouses.length <= 1 ? tr("Poslední sklad nejde smazat") : tr("Smazat sklad")}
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
              <SectionHeading size="sm">{tr("Kategorie produktů")}</SectionHeading>

                <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
                  <input
                  placeholder={tr("Nová kategorie…")}
                  value={newProductCategoryName}
                  onChange={(e) => setNewProductCategoryName(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && newProductCategoryName.trim() && addProductCategory()}
                    style={inputStyle}
                  />
                <Button variant="primary" iconOnly aria-label={tr("Přidat kategorii")} icon={<PlusIcon size={14} />}
                    onClick={() => newProductCategoryName.trim() && addProductCategory()} style={{ flexShrink: 0, opacity: !newProductCategoryName.trim() ? 0.6 : 1,
                      cursor: !newProductCategoryName.trim() ? "not-allowed" : "pointer" }}
                    disabled={!newProductCategoryName.trim()}
                    title={!newProductCategoryName.trim() ? tr("Zadejte název kategorie") : tr("Přidat kategorii")}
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
                        <Button variant="primary" size="sm" iconOnly aria-label={tr("Uložit")} icon={<CheckIcon size={14} />} onClick={() => updateProductCategory(c.id, editProductCategoryName)} />
                        <Button variant="soft" size="sm" iconOnly aria-label={tr("Zrušit")} icon={<XIcon size={14} />} onClick={() => setEditingProductCategory(null)} />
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
                              title={tr("Upravit")}
                              aria-label={tr("Upravit kategorii")}
                            >
                              <EditIcon size={14} />
                            </button>
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                setKategorieKeSmazani({ id: c.id, name: c.name });
                              }}
                              style={{ ...arrowBtn(false), color: "var(--danger-text)" }}
                              title={tr("Smazat")}
                              aria-label={tr("Smazat kategorii")}
                            >
                              <TrashIcon size={14} />
                            </button>
                          </div>
                        </div>
                        {/* Toggle pro modely */}
                        {selectedCategoryId && filteredModels.length > 0 && (
                          <div style={{ display: "flex", flexDirection: "column", gap: 4, marginTop: 8, paddingTop: 8, borderTop: "1px solid var(--border)" }}>
                            <div style={{ fontSize: "var(--text-xs)", color: "var(--muted)", marginBottom: 4 }}>{tr("Použít u modelů:")}</div>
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
                    {tr("Žádné kategorie")}
              </div>
            )}
              </div>
          </div>
          </div>
        )}
      </div>
      </>
      )}

      {zalozka === "products" && isNarrow && (canAdjustInventoryQuantity || canEditInventory) && <div className="sk-lista-misto" aria-hidden="true" />}

      <PrijemSkenem
        open={restockOpen}
        onZavrit={() => setRestockOpen(false)}
        dily={data.products}
        hledani={hledani}
        sklady={skladyPobocky}
        vychoziSkladId={(skladyPobocky.some((w) => w.id === vychoziSklad(data.warehouses)) ? vychoziSklad(data.warehouses) ?? "" : skladyPobocky[0]?.id ?? "")}
        predZapisem={predZapisem}
        onHotovo={pouzijStavy}
        onNovyDil={canEditInventory ? (ean) => { setRestockOpen(false); otevritNovyDil(ean); } : undefined}
        zajistiSklad={zajistiSklad}
      />

      <PohybDialog
        druh={pohyb}
        dil={vybranyDil}
        sklady={skladyPobocky}
        vychoziSkladId={warehouseFilter !== "all" ? warehouseFilter : vychoziSklad(skladyPobocky) ?? skladyPobocky[0]?.id ?? ""}
        predZapisem={predZapisem}
        onZavrit={() => setPohyb(null)}
        onHotovo={pouzijStavy}
      />

      <InventoryDialog
        open={newProductOpen}
        onClose={() => setNewProductOpen(false)}
        title={tr("Nový díl")}
        subtitle={
          selectedModel && !newProductUnassigned
            ? tr("Přiřadí se k modelu {name}. Model měníte filtrem zařízení nad seznamem.", { name: selectedModel.name })
            : tr("Model vyberete filtrem zařízení nad seznamem, nebo produkt nechte bez přiřazení.")
        }
        width={560}
      >
        <form
          data-tour="inventory-novy-formular"
          style={{ display: "grid", gap: 12 }}
          onSubmit={(e) => {
            e.preventDefault();
            if (!newProduct.name.trim()) return;
            // S dotazem na nulovou zásobu se formulář zavře až po potvrzení, „Zrušit“ se do něj vrátí.
            if (addProduct()) setNewProductOpen(false);
          }}
        >
          <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
            <input type="checkbox" checked={newProductUnassigned} onChange={(e) => setNewProductUnassigned(e.target.checked)} />
            <span style={{ fontSize: 13, color: "var(--text)" }}>{tr("Nepřiřazovat k zařízení")}</span>
          </label>
          <Field label={tr("Název dílu")} required>
            {({ id }) => (
              <Input id={id} value={newProduct.name} placeholder={tr("Např. Displej iPhone 13 OLED")} autoComplete="off" onChange={(e) => setNewProduct((p) => ({ ...p, name: e.target.value }))} />
            )}
          </Field>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            <Field label={tr("Počáteční stav (ks)")}>
              {({ id }) => <Input id={id} type="number" inputMode="numeric" min={0} value={newProduct.stock} placeholder="0" onChange={(e) => setNewProduct((p) => ({ ...p, stock: e.target.value }))} />}
            </Field>
            <Field label={tr("Prodejní cena (Kč)")}>
              {({ id }) => <PoleCastky nezaporna className="ui-input" id={id} value={newProduct.price} placeholder="0" onChange={(e) => setNewProduct((p) => ({ ...p, price: e.target.value }))} />}
            </Field>
          </div>
          {data.warehouses.length > 1 && (
            <Field label={tr("Do kterého skladu")}>
              {({ id }) => (
                <Select id={id} value={newProductWarehouseId} onChange={(e) => setNewProductWarehouseId(e.target.value)}>
                  <option value="">{tr("Výchozí ({name})", { name: data.warehouses.find((w) => w.isDefault)?.name ?? data.warehouses[0]?.name })}</option>
                  {data.warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                </Select>
              )}
            </Field>
          )}
          {poleDilu(
            newProduct,
            (patch) => setNewProduct((p) => ({ ...p, ...patch })),
            "new",
            availableRepairs,
            data.productCategories.filter((cat) => newProductUnassigned || !selectedModelId || (cat.modelIds || []).includes(selectedModelId)),
            obrazekNovyRef,
          )}
          <div style={{ display: "flex", justifyContent: "flex-end", gap: "var(--space-2)", marginTop: "var(--space-2)" }}>
            <Button variant="ghost" onClick={() => setNewProductOpen(false)}>
              {tr("Zrušit")}
            </Button>
            <Button
              type="submit"
              data-tour="inventory-pridat-produkt"
              variant="primary"
              disabled={!newProduct.name.trim()}
              title={!newProduct.name.trim() ? tr("Zadejte název dílu") : tr("Přidat díl")}
            >
              {tr("Přidat díl")}
            </Button>
          </div>
        </form>
      </InventoryDialog>

      <InventoryDialog
        open={!!upravovany}
        onClose={() => setEditingProduct(null)}
        rozepsano={upravaZmenena}
        title={tr("Upravit díl")}
        subtitle={tr("Počet kusů měníte v detailu dílu (+/−, Příjem, Výdej, Přesun) – zapíše se do historie.")}
        width={600}
      >
        {upravovany && (
          <form
            style={{ display: "grid", gap: 12 }}
            onSubmit={(e) => {
              e.preventDefault();
              updateProduct(upravovany.id, editProductData);
            }}
          >
            <Field label={tr("Název dílu")} required>
              {({ id }) => <Input id={id} value={editProductData.name} onChange={(e) => setEditProductData((d) => ({ ...d, name: e.target.value }))} />}
            </Field>
            <Field label={tr("Prodejní cena (Kč)")}>
              {({ id }) => <PoleCastky nezaporna className="ui-input" id={id} value={editProductData.price} onChange={(e) => setEditProductData((d) => ({ ...d, price: e.target.value }))} />}
            </Field>
            <Field label={tr("Modely zařízení")} optional hint={editProductData.modelIds.length === 0 ? tr("Bez modelu se díl nenabídne u oprav konkrétního zařízení.") : undefined}>
              {({ id }) => (
                <div style={{ display: "grid", gap: 8 }}>
                  <Input
                    id={id}
                    placeholder={tr("Hledat model (např. iPhone 13)…")}
                    value={editProductData.modelSearch}
                    autoComplete="off"
                    onChange={(e) => setEditProductData((d) => ({ ...d, modelSearch: e.target.value }))}
                  />
                  {editProductData.modelSearch.trim() && (
                    <div style={{ display: "grid", border, borderRadius: 8, maxHeight: 200, overflowY: "auto" }}>
                      {devicesData.models
                        .filter((m) => !editProductData.modelIds.includes(m.id) && odpovidaDotazu((nazvyModelu.get(m.id) ?? m.name).toLowerCase(), editProductData.modelSearch))
                        .slice(0, 10)
                        .map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            className="sk-radek"
                            style={{ gridTemplateColumns: "1fr", minHeight: 40 }}
                            onClick={() => setEditProductData((prev) => ({ ...prev, modelIds: [...prev.modelIds, m.id], modelSearch: "" }))}
                          >
                            {nazvyModelu.get(m.id) ?? m.name}
                          </button>
                        ))}
                    </div>
                  )}
                  {editProductData.modelIds.length > 0 && (
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                      {editProductData.modelIds.map((mid) => (
                        <span key={mid} className="sk-stitek sk-stitek--cesta" style={{ fontSize: 12, padding: "3px 4px 3px 10px" }}>
                          {nazvyModelu.get(mid) ?? tr("Model")}
                          <button
                            type="button"
                            aria-label={tr("Odebrat model {model}", { model: nazvyModelu.get(mid) ?? "" })}
                            onClick={() => setEditProductData((prev) => ({ ...prev, modelIds: prev.modelIds.filter((x) => x !== mid) }))}
                            style={{ background: "none", border: 0, color: "inherit", cursor: "pointer", fontSize: 14, padding: "0 4px" }}
                          >
                            ×
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </Field>
            {poleDilu(
              editProductData,
              (patch) => setEditProductData((d) => ({ ...d, ...patch })),
              "edit",
              opravyUpravovaneho,
              data.productCategories.filter((cat) => editProductData.modelIds.length === 0 || editProductData.modelIds.some((mid) => (cat.modelIds || []).includes(mid)) || cat.id === editProductData.categoryId),
              obrazekUpravaRef,
            )}
            <div style={{ display: "flex", justifyContent: "flex-end", gap: "var(--space-2)", marginTop: "var(--space-2)" }}>
              <Button variant="ghost" onClick={() => setEditingProduct(null)}>{tr("Zrušit")}</Button>
              <Button type="submit" variant="primary" disabled={!editProductData.name.trim()}>{tr("Uložit díl")}</Button>
            </div>
          </form>
        )}
      </InventoryDialog>

      {/* „Nový dodavatel…“ ze selectu ve formuláři produktu. Po uložení se
          dodavatel rovnou vybere v tom formuláři, odkud se otevřel. */}
      <InventoryDialog
        open={dodavatelPro !== null}
        onClose={() => setDodavatelPro(null)}
        title={tr("Nový dodavatel")}
        subtitle={tr("Po uložení se dodavatel rovnou přiřadí upravovanému produktu.")}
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

      {/* Smazání kategorie sebere zařazení všem jejím dílům. */}
      <ConfirmDialog
        open={kategorieKeSmazani !== null}
        title={kategorieKeSmazani ? tr("Smazat kategorii „{name}“?", { name: kategorieKeSmazani.name }) : ""}
        message={(() => {
          const dilu = data.products.filter((p) => p.categoryId === kategorieKeSmazani?.id).length;
          return dilu > 0 ? tr("Díly zůstanou, ale přijdou o zařazení (počet dílů: {dilu}). Zpátky ho půjde vrátit jen ručně.", { dilu }) : tr("V kategorii není žádný díl.");
        })()}
        confirmLabel={tr("Smazat kategorii")}
        variant="danger"
        onConfirm={() => {
          if (kategorieKeSmazani) deleteProductCategory(kategorieKeSmazani.id);
          setKategorieKeSmazani(null);
        }}
        onCancel={() => setKategorieKeSmazani(null)}
      />

      {/* Smazání skladu, ve kterém ještě něco leží – kusy by se ztratily. */}
      <ConfirmDialog
        open={deleteWarehouseInfo !== null}
        title={tr("Smazat sklad?")}
        message={
          deleteWarehouseInfo
            ? tr("Ve skladu „{name}“ je {kusy} ks. Smazáním se tyhle kusy ze zásoby odečtou. Jinam se nepřesunou.", { name: data.warehouses.find((w) => w.id === deleteWarehouseInfo.id)?.name ?? "", kusy: deleteWarehouseInfo.kusy })
            : ""
        }
        confirmLabel={tr("Smazat sklad")}
        cancelLabel={tr("Zrušit")}
        variant="danger"
        onConfirm={() => {
          deleteWarehouseInfo?.onConfirm();
          setDeleteWarehouseInfo(null);
        }}
        onCancel={() => setDeleteWarehouseInfo(null)}
      />

      <ConfirmDialog
        open={deleteProductInfo !== null}
        title={deleteProductInfo ? tr("Smazat produkt „{name}“?", { name: deleteProductInfo.name }) : ""}
        message={
          deleteProductInfo
            ? [
                deleteProductInfo.kusy > 0 ? tr("Skladem je {kusy} ks, zásoba se smaže s ním.", { kusy: deleteProductInfo.kusy }) : "",
                deleteProductInfo.rezervovano > 0 ? tr("Pro zakázky je rezervováno {rezervovano} ks – rezervace zaniknou.", { rezervovano: deleteProductInfo.rezervovano }) : "",
                tr("Zmizí i z objednávek u dodavatele. Akci nelze vrátit zpět."),
              ]
                .filter(Boolean)
                .join(" ")
            : ""
        }
        confirmLabel={tr("Smazat produkt")}
        cancelLabel={tr("Zrušit")}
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
        title={tr("Upozornění na sklad")}
        message={tr("Počet produktů na skladě bude menší než 1. Chcete pokračovat?")}
        confirmLabel={tr("Pokračovat")}
        cancelLabel={tr("Zrušit")}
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