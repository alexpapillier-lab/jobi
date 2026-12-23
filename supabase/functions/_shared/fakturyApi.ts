/**
 * API na faktury – ověření těla, výpočet a tvar odpovědí.
 *
 * Edge funkce api-invoices (POST/GET /v1/invoices) tady jen volá čisté
 * funkce; zápis dělá jedna SQL funkce api_vystav_fakturu v jedné transakci.
 * Bez Deno API, aby šlo testovat z vitest – viz src/lib/fakturyApi.test.ts.
 *
 * Pravidla jsou stejná jako v aplikaci:
 *   - ceny položek jsou bez DPH, DPH přičte computeTotals (sdílený výpočet),
 *     s `prices_include_vat: true` se daň z ceny vyjme (cenaBezDph v aplikaci),
 *   - neplátce DPH má sazbu 0 – jiná sazba je chyba, ne tichá oprava,
 *   - záporný součet jen u dobropisu, kladný dobropis je chyba,
 *   - vystavení (`issued`) potřebuje odběratele, dodavatele a položku s názvem,
 *   - zálohová faktura nemá DUZP.
 * Číslo dokladu přiděluje vždy server (řady FV / ZF / DB, s více IČO FVB…).
 */
import { cenyZCenySDph, pocitaSeShora, computeLine, computeTotals, naHalere, type InvoiceLineItem, type InvoiceTotals } from "./invoiceMath.ts";
import { invoiceDocumentData, type FakturaProDoklad, type FirmaProDoklad, type PolozkaProDoklad } from "./fakturaDokument.ts";

export type DruhFaktury = "invoice" | "proforma" | "credit_note";
export type StavFaktury = "draft" | "issued" | "sent" | "paid" | "overdue" | "cancelled";
export type ZpusobPlatby = "cash" | "card" | "transfer" | "other";

export const DRUHY: readonly DruhFaktury[] = ["invoice", "proforma", "credit_note"];
export const ZPUSOBY_PLATBY: readonly ZpusobPlatby[] = ["cash", "card", "transfer", "other"];
export const MENY = ["CZK", "EUR"] as const;
export const SAZBY_PLATCE = [0, 12, 21] as const;

/** Předpona řady podle druhu – stejná jako KIND_PREFIX v aplikaci. */
export const PREDPONA: Record<DruhFaktury, string> = { invoice: "FV", proforma: "ZF", credit_note: "DB" };
/** Úvodní číslice VS podle druhu – stejná jako KIND_VS_PREFIX v aplikaci. */
export const VS_DRUHU: Record<DruhFaktury, string> = { invoice: "1", proforma: "2", credit_note: "3" };

export const MAX_POLOZEK = 100;
export const MAX_TELO_BAJTU = 256 * 1024;
const MAX_TEXT = 300;
const MAX_POZNAMKA = 2000;

export type Odberatel = {
  name: string | null;
  ico: string | null;
  dic: string | null;
  address: string | null;
  email: string | null;
  phone: string | null;
};

/** Ověřený požadavek na novou fakturu, připravený pro api_vystav_fakturu. */
export type NovaFaktura = {
  kind: DruhFaktury;
  status: "draft" | "issued";
  external_id: string | null;
  customer: Odberatel;
  customer_id: string | null;
  order_code: string | null;
  related_invoice: string | null;
  firma_id: string | null;
  branch_id: string | null;
  issue_date: string;
  due_date: string;
  taxable_date: string | null;
  currency: string;
  notes: string | null;
  payment_method: ZpusobPlatby | null;
  items: InvoiceLineItem[];
};

export type Kontext = {
  /** Dodavatel dokladu je plátce DPH (platceDokladu: servis i firma dokladu). */
  platceDph: boolean;
  /** Výchozí sazba servisu pro položku bez vat_rate (neplátce 0). */
  vychoziSazba: number;
  /** Výchozí stav, když volající `status` nepošle (Nastavení → API). */
  vychoziStav: "draft" | "issued";
  /** Dnešní datum YYYY-MM-DD (Praha). */
  dnes: string;
  /** Výchozí splatnost servisu ve dnech (Nastavení → Fakturace); bez ní 14. */
  splatnostDni?: number;
};

const JE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const jeUuid = (x: unknown): x is string => typeof x === "string" && JE_UUID.test(x);

/** Datum YYYY-MM-DD, které opravdu existuje (žádný 31. února). */
export function jeDatum(x: unknown): x is string {
  if (typeof x !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(x)) return false;
  const [y, m, d] = x.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d && y >= 2000 && y <= 2100;
}

export function pridejDny(iso: string, dny: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + dny));
  return dt.toISOString().slice(0, 10);
}

/** Dnešek v Praze – faktura vystavená ve 23:30 UTC je v Česku už zítra. */
export function dnesVPraze(ted = new Date()): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Prague", year: "numeric", month: "2-digit", day: "2-digit" }).format(ted);
}

function text(v: unknown, pole: string, chyby: string[], max = MAX_TEXT): string | null {
  if (v === undefined || v === null) return null;
  if (typeof v !== "string") { chyby.push(`${pole} musí být text`); return null; }
  const t = v.trim();
  if (t.length > max) { chyby.push(`${pole} je delší než ${max} znaků`); return null; }
  return t || null;
}

function cislo(v: unknown, pole: string, chyby: string[], { min, max }: { min: number; max: number }): number | null {
  if (typeof v !== "number" || !Number.isFinite(v)) { chyby.push(`${pole} musí být číslo`); return null; }
  if (v < min || v > max) { chyby.push(`${pole} musí být mezi ${min} a ${max}`); return null; }
  return v;
}

/**
 * Jednotková cena bez DPH. S `prices_include_vat` se daň vyjme a zaokrouhlí
 * na haléře – stejně jako cenaBezDph v aplikaci (souhrnná faktura).
 */
export function cenaBezDph(cena: number, sazba: number, sDph: boolean): number {
  if (!sDph || !(sazba > 0)) return naHalere(cena);
  return naHalere(cena / (1 + sazba / 100));
}

/** Ověří tělo POST /v1/invoices. Chyby česky, s názvem pole. */
export function overNovouFakturu(telo: unknown, k: Kontext): { faktura: NovaFaktura; chyby: [] } | { faktura: null; chyby: string[] } {
  const chyby: string[] = [];
  if (!telo || typeof telo !== "object" || Array.isArray(telo)) return { faktura: null, chyby: ["Tělo musí být objekt faktury"] };
  const t = telo as Record<string, unknown>;

  const kind = (t.kind ?? "invoice") as DruhFaktury;
  if (!DRUHY.includes(kind)) chyby.push(`kind musí být jedno z: ${DRUHY.join(", ")}`);

  let status: "draft" | "issued" = k.vychoziStav;
  if (t.status !== undefined) {
    if (t.status === "draft" || t.status === "issued") status = t.status;
    else chyby.push("status musí být draft (koncept) nebo issued (vystavit)");
  }

  let external_id: string | null = null;
  if (t.external_id !== undefined && t.external_id !== null) {
    if (typeof t.external_id !== "string" || !t.external_id.trim()) chyby.push("external_id musí být neprázdný text");
    else if (t.external_id.trim().length > 100) chyby.push("external_id je delší než 100 znaků");
    else external_id = t.external_id.trim();
  }

  // Odběratel
  const c = t.customer;
  const customer: Odberatel = { name: null, ico: null, dic: null, address: null, email: null, phone: null };
  if (c !== undefined && c !== null) {
    if (typeof c !== "object" || Array.isArray(c)) chyby.push("customer musí být objekt");
    else {
      const o = c as Record<string, unknown>;
      customer.name = text(o.name, "customer.name", chyby, 200);
      customer.ico = text(o.ico, "customer.ico", chyby, 20);
      customer.dic = text(o.dic, "customer.dic", chyby, 20);
      customer.address = text(o.address, "customer.address", chyby);
      customer.email = text(o.email, "customer.email", chyby, 200);
      customer.phone = text(o.phone, "customer.phone", chyby, 40);
      if (customer.ico && !/^\d{8}$/.test(customer.ico.replace(/\s/g, ""))) chyby.push("customer.ico musí mít 8 číslic");
      if (customer.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer.email)) chyby.push("customer.email není platný e-mail");
    }
  }

  const idNeboNull = (v: unknown, pole: string): string | null => {
    if (v === undefined || v === null) return null;
    if (!jeUuid(v)) { chyby.push(`${pole} musí být id (UUID)`); return null; }
    return v;
  };
  const customer_id = idNeboNull(t.customer_id, "customer_id");
  const firma_id = idNeboNull(t.firma_id, "firma_id");
  const branch_id = idNeboNull(t.branch_id, "branch_id");
  const order_code = text(t.order_code, "order_code", chyby, 40);
  const related_invoice = text(t.related_invoice, "related_invoice", chyby, 60);
  if (kind === "credit_note" && !related_invoice) chyby.push("Dobropis potřebuje related_invoice (id nebo číslo původní faktury)");
  if (kind !== "credit_note" && related_invoice && kind !== "invoice") chyby.push("related_invoice dává smysl jen u dobropisu nebo vyúčtovací faktury");
  if (order_code && kind !== "invoice") chyby.push("order_code (vazba na zakázku) jde jen u běžné faktury");

  // Data
  const issue_date = t.issue_date === undefined ? k.dnes : (jeDatum(t.issue_date) ? t.issue_date : (chyby.push("issue_date musí být datum YYYY-MM-DD"), k.dnes));
  let due_date = pridejDny(issue_date, k.splatnostDni ?? 14);
  if (t.due_date !== undefined && t.due_days !== undefined) chyby.push("Pošlete buď due_date, nebo due_days, ne obojí");
  if (t.due_date !== undefined) {
    if (!jeDatum(t.due_date)) chyby.push("due_date musí být datum YYYY-MM-DD");
    else if (t.due_date < issue_date) chyby.push("due_date nesmí být před issue_date");
    else due_date = t.due_date;
  } else if (t.due_days !== undefined) {
    const d = cislo(t.due_days, "due_days", chyby, { min: 0, max: 365 });
    if (d !== null) {
      if (!Number.isInteger(d)) chyby.push("due_days musí být celé číslo");
      else due_date = pridejDny(issue_date, d);
    }
  }
  let taxable_date: string | null = kind === "proforma" ? null : issue_date;
  if (t.taxable_date !== undefined && t.taxable_date !== null) {
    if (kind === "proforma") chyby.push("Zálohová faktura nemá taxable_date (DUZP) – není to zdanitelné plnění");
    else if (!jeDatum(t.taxable_date)) chyby.push("taxable_date musí být datum YYYY-MM-DD");
    else taxable_date = t.taxable_date;
  }

  const currency = t.currency === undefined ? "CZK" : String(t.currency).trim().toUpperCase();
  if (!(MENY as readonly string[]).includes(currency)) chyby.push(`currency musí být jedno z: ${MENY.join(", ")}`);

  const notes = text(t.notes, "notes", chyby, MAX_POZNAMKA);

  let payment_method: ZpusobPlatby | null = null;
  if (t.payment_method !== undefined && t.payment_method !== null) {
    if (ZPUSOBY_PLATBY.includes(t.payment_method as ZpusobPlatby)) payment_method = t.payment_method as ZpusobPlatby;
    else chyby.push(`payment_method musí být jedno z: ${ZPUSOBY_PLATBY.join(", ")}`);
  }

  if (t.prices_include_vat !== undefined && typeof t.prices_include_vat !== "boolean") chyby.push("prices_include_vat musí být true/false");
  const sDph = t.prices_include_vat === true;

  // Položky
  const items: InvoiceLineItem[] = [];
  if (!Array.isArray(t.items) || t.items.length === 0) chyby.push("items musí být neprázdné pole položek");
  else if (t.items.length > MAX_POLOZEK) chyby.push(`Faktura může mít nejvýš ${MAX_POLOZEK} položek`);
  else {
    t.items.forEach((r: unknown, i: number) => {
      const p = `items[${i}]`;
      if (!r || typeof r !== "object" || Array.isArray(r)) { chyby.push(`${p} musí být objekt`); return; }
      const o = r as Record<string, unknown>;
      const name = text(o.name, `${p}.name`, chyby, 500);
      if (!name) { if (o.name === undefined || (typeof o.name === "string" && !o.name.trim())) chyby.push(`${p}.name je povinné`); return; }
      const qty = o.qty === undefined ? 1 : cislo(o.qty, `${p}.qty`, chyby, { min: 0, max: 1_000_000 });
      const cena = cislo(o.unit_price, `${p}.unit_price`, chyby, { min: -100_000_000, max: 100_000_000 });
      const unit = o.unit === undefined ? "ks" : text(o.unit, `${p}.unit`, chyby, 20) ?? "ks";
      let sazba = k.platceDph ? k.vychoziSazba : 0;
      if (o.vat_rate !== undefined) {
        const v = cislo(o.vat_rate, `${p}.vat_rate`, chyby, { min: 0, max: 100 });
        if (v !== null) {
          if (!k.platceDph && v !== 0) { chyby.push(`${p}.vat_rate: dodavatel není plátce DPH, sazba musí být 0`); return; }
          if (k.platceDph && !(SAZBY_PLATCE as readonly number[]).includes(v)) { chyby.push(`${p}.vat_rate musí být jedna ze sazeb ${SAZBY_PLATCE.join(", ")} %`); return; }
          sazba = v;
        }
      }
      if (qty === null || cena === null) return;
      // Množství je vždy kladné (kontrola v databázi); dobropis má zápornou cenu.
      if (qty === 0) { chyby.push(`${p}.qty musí být větší než 0 (dobropis má zápornou unit_price)`); return; }
      items.push({ name, qty: Math.round(qty * 1000) / 1000, unit, ...(sDph ? cenyZCenySDph(cena, sazba) : { unit_price: naHalere(cena) }), vat_rate: sazba });
    });
  }

  if (chyby.length === 0) {
    const soucet = computeTotals(items, currency).total;
    if (!Number.isFinite(soucet)) chyby.push("Některá položka má neplatné množství nebo cenu");
    else if (kind === "credit_note" && soucet > 0) chyby.push("Dobropis musí mít zápornou nebo nulovou částku");
    else if (kind !== "credit_note" && soucet < 0) chyby.push("Faktura nemůže mít zápornou částku – vystavte dobropis (kind: credit_note)");
    if (status === "issued" && !customer.name && !customer_id) chyby.push("Pro vystavení je povinný odběratel (customer.name nebo customer_id)");
  }

  if (chyby.length) return { faktura: null, chyby };
  return {
    faktura: {
      kind, status, external_id, customer, customer_id, order_code, related_invoice, firma_id, branch_id,
      issue_date, due_date, taxable_date, currency, notes, payment_method, items,
    },
    chyby: [],
  };
}

/** Řádky položek do databáze – cena řádku ze stejného výpočtu jako v aplikaci. */
export function polozkyDoDb(items: InvoiceLineItem[]): PolozkaProDoklad[] {
  return items.map((it, i) => ({
    sort_order: i,
    name: it.name,
    qty: it.qty,
    unit: it.unit,
    unit_price: it.unit_price,
    vat_rate: it.vat_rate,
    line_total: computeLine(it).line_total,
    // Cena s daní jen u řádků počítaných shora; jinak se sloupec nevyplňuje.
    ...(pocitaSeShora(it) ? { unit_price_gross: it.unit_price_gross } : {}),
  }));
}

/** Součty hlavičky faktury (sloupce subtotal, vat_amount, total, rounding). */
export function soucty(items: InvoiceLineItem[], currency: string): Pick<InvoiceTotals, "subtotal" | "vat_amount" | "rounding"> & { total: number } {
  const t = computeTotals(items, currency);
  return { subtotal: t.subtotal, vat_amount: t.vat_amount, total: t.total_rounded, rounding: t.rounding };
}

/** Variabilní symbol z čísla – stejně jako invoiceNumberToVS v aplikaci. */
export function vsZCisla(cislo: string, kind: DruhFaktury): string {
  return `${VS_DRUHU[kind]}${cislo.replace(/[^0-9]/g, "")}`.slice(0, 10);
}

// ── Dodavatel ────────────────────────────────────────────────────────────────

/** Pobočka a firma, jak je vrací databáze (sloupce, které přepisují dodavatele). */
export type RadekPobocky = {
  address_street?: string | null; address_city?: string | null; address_zip?: string | null;
  phone?: string | null; email?: string | null; company_name?: string | null;
  ico?: string | null; dic?: string | null; bank_account?: string | null; iban?: string | null;
};
export type RadekFirmy = {
  nazev?: string | null; kod?: string | null; ico?: string | null; dic?: string | null;
  adresa_ulice?: string | null; adresa_mesto?: string | null; adresa_psc?: string | null;
  email?: string | null; telefon?: string | null; bank_account?: string | null; iban?: string | null; swift?: string | null;
  zapis_rejstrik?: string | null; platce_dph?: boolean | null;
};

const str = (v: unknown): string => (typeof v === "string" ? v : "");

/**
 * Údaje dodavatele: firma servisu → přepis pobočkou → přepis firmou (více IČO).
 * Zrcadlo companyDataForBranch + companyDataForFirma v aplikaci.
 */
export function udajeDodavatele(firmaServisu: FirmaProDoklad, pobocka: RadekPobocky | null, firma: RadekFirmy | null): FirmaProDoklad {
  const out: FirmaProDoklad = { ...firmaServisu };
  if (pobocka) {
    if (str(pobocka.address_street).trim() || str(pobocka.address_city).trim() || str(pobocka.address_zip).trim()) {
      out.addressStreet = str(pobocka.address_street);
      out.addressCity = str(pobocka.address_city);
      out.addressZip = str(pobocka.address_zip);
    }
    if (str(pobocka.phone).trim()) out.phone = str(pobocka.phone);
    if (str(pobocka.email).trim()) out.email = str(pobocka.email);
    if (str(pobocka.company_name).trim()) out.name = str(pobocka.company_name);
    // Jiné IČO = jiný subjekt: zápis v rejstříku hlavní firmy na jeho doklad nepatří (companyDataForBranch).
    // Totéž IČO jako firma = stejný subjekt (jen jiná provozovna): DIČ a zápis firmy zůstávají.
    const stejnySubjekt = str(pobocka.ico).replace(/\D/g, "") === str(out.ico).replace(/\D/g, "");
    if (str(pobocka.ico).trim() && !stejnySubjekt) { out.ico = str(pobocka.ico); out.dic = str(pobocka.dic); out.registration = ""; }
    else {
      if (str(pobocka.ico).trim()) out.ico = str(pobocka.ico);
      if (str(pobocka.dic).trim()) out.dic = str(pobocka.dic);
    }
    if (str(pobocka.bank_account).trim() || str(pobocka.iban).trim()) {
      out.bankAccount = str(pobocka.bank_account);
      out.iban = str(pobocka.iban);
    }
  }
  if (firma) {
    out.name = str(firma.nazev);
    out.ico = str(firma.ico);
    // Neplátce DPH bez DIČ (companyDataForFirma); starší řádek bez sloupce DIČ nechá.
    out.dic = firma.platce_dph === false ? "" : str(firma.dic);
    out.registration = str(firma.zapis_rejstrik);
    out.bankAccount = str(firma.bank_account);
    out.iban = str(firma.iban);
    out.swift = str(firma.swift);
    if (str(firma.adresa_ulice).trim() || str(firma.adresa_mesto).trim() || str(firma.adresa_psc).trim()) {
      out.addressStreet = str(firma.adresa_ulice);
      out.addressCity = str(firma.adresa_mesto);
      out.addressZip = str(firma.adresa_psc);
    }
    if (str(firma.telefon).trim()) out.phone = str(firma.telefon);
    if (str(firma.email).trim()) out.email = str(firma.email);
  }
  return out;
}

/**
 * Je dodavatel dokladu plátce DPH? Servis plátce a firma dokladu není neplátce.
 * Platí pro sazbu položek i pro tisk – jinak má firma neplátce v servisu
 * plátce na dokladu daň a k tomu „Nejsme plátci DPH“. Zrcadlo platceDokladu
 * v src/lib/firmy.ts.
 */
export function platceDokladu(servisPlatce: boolean, firma: Pick<RadekFirmy, "platce_dph"> | null | undefined): boolean {
  return servisPlatce && firma?.platce_dph !== false;
}

/** Sloupce supplier_* faktury z údajů dodavatele (dodavatelZFirmy v aplikaci). */
export function sloupceDodavatele(cd: FirmaProDoklad): Record<string, string | null> {
  const n = (v: string | undefined) => (v && v.trim() ? v.trim() : null);
  return {
    supplier_name: n(cd.name),
    supplier_ico: n(cd.ico),
    supplier_dic: n(cd.dic),
    supplier_address: n([cd.addressStreet, cd.addressCity, cd.addressZip].filter((x) => x && x.trim()).join(", ")),
    supplier_email: n(cd.email),
    supplier_phone: n(cd.phone),
    supplier_bank_account: n(cd.bankAccount),
    supplier_iban: n(cd.iban),
    supplier_swift: n(cd.swift),
  };
}

// ── Změna stavu ──────────────────────────────────────────────────────────────

export type AkceStavu = "issue" | "paid" | "cancel";
export type ZmenaStavu = {
  ref: { id?: string; number?: string; external_id?: string };
  action: AkceStavu;
  paid_at: string | null;
  payment_method: ZpusobPlatby | null;
};

/** Ověří tělo POST /v1/invoices/status. */
export function overZmenuStavu(telo: unknown): { zmena: ZmenaStavu; chyby: [] } | { zmena: null; chyby: string[] } {
  const chyby: string[] = [];
  if (!telo || typeof telo !== "object" || Array.isArray(telo)) return { zmena: null, chyby: ["Tělo musí být objekt"] };
  const t = telo as Record<string, unknown>;
  const ref = adresaFaktury(t, chyby);
  const action = t.action as AkceStavu;
  if (!["issue", "paid", "cancel"].includes(action as string)) chyby.push("action musí být issue (vystavit), paid (zaplaceno) nebo cancel (storno)");
  let paid_at: string | null = null;
  if (t.paid_at !== undefined && t.paid_at !== null) {
    if (action !== "paid") chyby.push("paid_at dává smysl jen s action: paid");
    else if (typeof t.paid_at !== "string" || Number.isNaN(Date.parse(t.paid_at))) chyby.push("paid_at musí být datum nebo čas ISO 8601");
    else paid_at = new Date(t.paid_at).toISOString();
  }
  let payment_method: ZpusobPlatby | null = null;
  if (t.payment_method !== undefined && t.payment_method !== null) {
    if (action !== "paid") chyby.push("payment_method dává smysl jen s action: paid");
    else if (!ZPUSOBY_PLATBY.includes(t.payment_method as ZpusobPlatby)) chyby.push(`payment_method musí být jedno z: ${ZPUSOBY_PLATBY.join(", ")}`);
    else payment_method = t.payment_method as ZpusobPlatby;
  }
  if (chyby.length) return { zmena: null, chyby };
  return { zmena: { ref: ref!, action, paid_at, payment_method }, chyby: [] };
}

/**
 * Jak volající adresuje fakturu: právě jedním z id / number / external_id.
 * Funguje pro tělo POST i pro parametry GET (objekt z URLSearchParams).
 */
export function adresaFaktury(t: Record<string, unknown>, chyby: string[]): ZmenaStavu["ref"] | null {
  const ref: ZmenaStavu["ref"] = {};
  if (t.id !== undefined && t.id !== null && t.id !== "") {
    if (!jeUuid(t.id)) chyby.push("id musí být UUID faktury");
    else ref.id = t.id;
  }
  if (typeof t.number === "string" && t.number.trim()) {
    if (t.number.trim().length > 60) chyby.push("number je delší než 60 znaků");
    else ref.number = t.number.trim();
  }
  if (typeof t.external_id === "string" && t.external_id.trim()) {
    if (t.external_id.trim().length > 100) chyby.push("external_id je delší než 100 znaků");
    else ref.external_id = t.external_id.trim();
  }
  const pocet = Object.keys(ref).length;
  if (pocet === 0 && chyby.length === 0) chyby.push("Chybí id, number nebo external_id faktury");
  if (pocet > 1) chyby.push("Fakturu adresujte jen jedním z id, number, external_id");
  return pocet === 1 ? ref : null;
}

// ── Seznam ───────────────────────────────────────────────────────────────────

export type FiltrSeznamu = {
  status: StavFaktury | null;
  kind: DruhFaktury | null;
  from: string | null;
  to: string | null;
  updated_since: string | null;
  limit: number;
  cursor: { at: string; id: string } | null;
};
const STAVY: readonly StavFaktury[] = ["draft", "issued", "sent", "paid", "overdue", "cancelled"];

/** Kurzor stránkování: base64url z „updated_at|id“ – neprůhledný pro volajícího. */
export function kodujKurzor(at: string, id: string): string {
  return btoa(`${at}|${id}`).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export function dekodujKurzor(k: string): { at: string; id: string } | null {
  try {
    const [at, id] = atob(k.replace(/-/g, "+").replace(/_/g, "/")).split("|");
    return at && !Number.isNaN(Date.parse(at)) && jeUuid(id) ? { at, id } : null;
  } catch {
    return null;
  }
}

export function overFiltr(p: URLSearchParams): { filtr: FiltrSeznamu; chyby: [] } | { filtr: null; chyby: string[] } {
  const chyby: string[] = [];
  const status = p.get("status");
  const kind = p.get("kind");
  const from = p.get("from");
  const to = p.get("to");
  const updated = p.get("updated_since");
  const limitText = p.get("limit");
  const kurzor = p.get("cursor");
  if (status && !STAVY.includes(status as StavFaktury)) chyby.push(`status musí být jedno z: ${STAVY.join(", ")}`);
  if (kind && !DRUHY.includes(kind as DruhFaktury)) chyby.push(`kind musí být jedno z: ${DRUHY.join(", ")}`);
  if (from && !jeDatum(from)) chyby.push("from musí být datum YYYY-MM-DD");
  if (to && !jeDatum(to)) chyby.push("to musí být datum YYYY-MM-DD");
  if (updated && Number.isNaN(Date.parse(updated))) chyby.push("updated_since musí být datum nebo čas ISO 8601");
  let limit = 50;
  if (limitText !== null) {
    const n = Number(limitText);
    if (!Number.isInteger(n) || n < 1 || n > 100) chyby.push("limit musí být celé číslo 1–100");
    else limit = n;
  }
  const cursor = kurzor ? dekodujKurzor(kurzor) : null;
  if (kurzor && !cursor) chyby.push("cursor je neplatný – použijte next_cursor z předchozí odpovědi");
  if (chyby.length) return { filtr: null, chyby };
  return {
    filtr: {
      status: (status as StavFaktury) || null,
      kind: (kind as DruhFaktury) || null,
      from: from || null,
      to: to || null,
      updated_since: updated ? new Date(updated).toISOString() : null,
      limit,
      cursor,
    },
    chyby: [],
  };
}

// ── Odpověď ──────────────────────────────────────────────────────────────────

/** Řádek invoices, jak ho edge funkce čte (SLOUPCE_FAKTURY). */
export type RadekFaktury = FakturaProDoklad & {
  id: string;
  kind: string | null;
  status: string;
  /** Sloupec api_external_id; invoices.external_id je id exportu do iDokladu/Fakturoidu. */
  api_external_id: string | null;
  zdroj: string | null;
  customer_id: string | null;
  ticket_id: string | null;
  related_invoice_id: string | null;
  firma_id: string | null;
  branch_id: string | null;
  paid_at: string | null;
  payment_method: string | null;
  created_at: string;
  updated_at: string | null;
};

export const SLOUPCE_FAKTURY =
  "id, kind, status, number, variable_symbol, api_external_id, zdroj, customer_id, ticket_id, related_invoice_id, firma_id, branch_id, " +
  "issue_date, due_date, taxable_date, paid_at, payment_method, currency, subtotal, vat_amount, total, rounding, notes, " +
  "supplier_name, supplier_ico, supplier_dic, supplier_address, supplier_email, supplier_phone, supplier_bank_account, supplier_iban, supplier_swift, " +
  "customer_name, customer_ico, customer_dic, customer_address, customer_email, customer_phone, created_at, updated_at, supplier_vat_payer, supplier_registration";

/** Faktura v podobě pro API (detail; seznam bez položek). */
export function fakturaProApi(
  f: RadekFaktury,
  polozky: PolozkaProDoklad[] | null,
  souvisejici: { order_code?: string | null; related_number?: string | null; platceDph: boolean },
) {
  const kind = (DRUHY as readonly string[]).includes(f.kind ?? "") ? (f.kind as DruhFaktury) : "invoice";
  // QR platba ze stejného kódu jako na dokladu – SPAYD jen u kladné částky.
  const qr = polozky ? invoiceDocumentData(f, polozky, {}, souvisejici.platceDph).payment?.spayd ?? null : undefined;
  return {
    id: f.id,
    number: f.number,
    kind,
    status: f.status,
    external_id: f.api_external_id,
    source: f.zdroj === "api" ? "api" : "app",
    variable_symbol: f.variable_symbol,
    currency: f.currency,
    issue_date: f.issue_date,
    due_date: f.due_date,
    taxable_date: f.taxable_date,
    paid_at: f.paid_at,
    payment_method: f.payment_method,
    subtotal: Number(f.subtotal),
    vat_amount: Number(f.vat_amount),
    rounding: Number(f.rounding),
    total: Number(f.total),
    supplier: {
      name: f.supplier_name, ico: f.supplier_ico, dic: f.supplier_dic, address: f.supplier_address,
      email: f.supplier_email, phone: f.supplier_phone, bank_account: f.supplier_bank_account, iban: f.supplier_iban, swift: f.supplier_swift,
    },
    customer: {
      name: f.customer_name, ico: f.customer_ico, dic: f.customer_dic, address: f.customer_address,
      email: f.customer_email, phone: f.customer_phone,
    },
    customer_id: f.customer_id,
    order_code: souvisejici.order_code ?? null,
    related_invoice: f.related_invoice_id ? { id: f.related_invoice_id, number: souvisejici.related_number ?? null } : null,
    notes: f.notes,
    ...(polozky
      ? {
        items: [...polozky].sort((a, b) => a.sort_order - b.sort_order).map((p) => ({
          name: p.name, qty: Number(p.qty), unit: p.unit, unit_price: Number(p.unit_price), vat_rate: Number(p.vat_rate), line_total: Number(p.line_total),
        })),
        qr_payment: qr,
      }
      : {}),
    created_at: f.created_at,
    updated_at: f.updated_at,
  };
}

/** Bezpečný název souboru PDF („Faktura-FV2026-0001.pdf“). */
export function nazevPdf(kind: DruhFaktury, cislo: string): string {
  const slovo = kind === "proforma" ? "Zalohova-faktura" : kind === "credit_note" ? "Dobropis" : "Faktura";
  return `${slovo}-${cislo.replace(/[^A-Za-z0-9._-]+/g, "-")}.pdf`;
}
