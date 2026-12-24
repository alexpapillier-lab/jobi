/**
 * Faktura z databáze → podklad dokladu pro šablonu JobiDocs.
 *
 * Sdílené mezi aplikací (tisk, náhled, PDF – src/lib/documentData.ts to
 * re-exportuje) a edge funkcí api-invoices (PDF a HTML faktury přes API).
 * Díky tomu vypadá doklad stažený přes API stejně jako vytištěný z aplikace.
 *
 * Bez Deno API a bez importů z aplikace, aby šel použít na obou stranách.
 */
import { computeTotals, naHalere, pocitaSeShora } from "./invoiceMath.ts";
import { ibanZCislaUctu } from "./banka.ts";

/**
 * Podklad faktury pro šablonu – podmnožina DocumentData z jobidocs/core/types.ts.
 * Typ je tady zvlášť, aby edge funkce nesahala mimo supabase/functions;
 * že sedí na DocumentData, hlídá typecheck aplikace (documentData.ts).
 */
type Strana = { name?: string; ico?: string; dic?: string; address?: string; phone?: string; email?: string; web?: string; registration?: string };
export type DokladFaktury = {
  title: string;
  number: string;
  relatedNumber?: string;
  service: Strana;
  customer: Strana;
  dates: { issued?: string; due?: string; taxable?: string };
  items: { name: string; qty: number; unit: string; unitPrice: number; vatRate: number; total: number }[];
  totals: {
    subtotal: number; vat: number; total: number; rounding?: number;
    vatBreakdown?: { rate: number; base: number; vat: number }[]; currency: string; vatPayer: boolean;
  };
  note?: string;
  payment: { account?: string; iban?: string; swift?: string; vs?: string; spayd?: string };
  extra: Record<string, string>;
};

const s = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);

/** Sloupce faktury, které doklad potřebuje (řádek z tabulky invoices). */
export type FakturaProDoklad = {
  kind?: string | null;
  /** Plátcovství a zápis v rejstříku zapsané při vystavení (prázdné u starších dokladů). */
  supplier_vat_payer?: boolean | null;
  supplier_registration?: string | null;
  number: string;
  variable_symbol: string | null;
  issue_date: string;
  due_date: string;
  taxable_date: string | null;
  currency: string;
  subtotal: number;
  vat_amount: number;
  total: number;
  rounding: number;
  notes: string | null;
  supplier_name: string | null;
  supplier_ico: string | null;
  supplier_dic: string | null;
  supplier_address: string | null;
  supplier_email: string | null;
  supplier_phone: string | null;
  supplier_bank_account: string | null;
  supplier_iban: string | null;
  supplier_swift: string | null;
  customer_name: string | null;
  customer_ico: string | null;
  customer_dic: string | null;
  customer_address: string | null;
  customer_email: string | null;
  customer_phone: string | null;
  /** Stav, datum a způsob úhrady – zaplacený doklad se tiskne s „Uhrazeno“ a bez QR platby. */
  status?: string | null;
  paid_at?: string | null;
  payment_method?: string | null;
};

const ZPUSOB_UHRADY: Record<string, string> = { cash: "hotově", card: "kartou", transfer: "převodem" };

/** Den úhrady v Praze, „22. 12. 2026“. */
function denUhrady(paidAt: string | null | undefined): string {
  if (!paidAt) return "";
  const d = new Date(paidAt);
  if (Number.isNaN(d.getTime())) return "";
  const [r, m, den] = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Prague", year: "numeric", month: "2-digit", day: "2-digit" }).format(d).split("-");
  return `${Number(den)}. ${Number(m)}. ${r}`;
}

/**
 * Text „Uhrazeno …“ zaplaceného dokladu; prázdný u nezaplaceného. Dobropis
 * se neplatí (vrací se), proto ho nemá.
 */
export function textUhrazeno(inv: Pick<FakturaProDoklad, "status" | "paid_at" | "payment_method" | "kind">): string {
  if (inv.status !== "paid" || inv.kind === "credit_note") return "";
  const den = denUhrady(inv.paid_at);
  const zpusob = ZPUSOB_UHRADY[inv.payment_method ?? ""] ?? "";
  return ["Uhrazeno", den, zpusob].filter(Boolean).join(" ") + " – neplaťte.";
}

/** Položka faktury (řádek z tabulky invoice_items). */
export type PolozkaProDoklad = {
  sort_order: number;
  name: string;
  qty: number;
  unit: string;
  unit_price: number;
  vat_rate: number;
  line_total: number;
  /** Jednotková cena s daní u řádku počítaného shora (invoiceMath.computeLine). */
  unit_price_gross?: number | null;
};

/** Údaje firmy z nastavení (CompanyData) – jen to, co doklad čte. */
export type FirmaProDoklad = {
  name?: string; abbreviation?: string; ico?: string; dic?: string;
  addressStreet?: string; addressCity?: string; addressZip?: string;
  phone?: string; email?: string; website?: string;
  bankAccount?: string; iban?: string; swift?: string;
  /** Zápis v rejstříku firmy faktury (víc firem v servisu). */
  registration?: string;
};

function adresaFirmy(cd: FirmaProDoklad): string | undefined {
  const a = [s(cd.addressStreet), [s(cd.addressZip), s(cd.addressCity)].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  return a || undefined;
}

export type InvoiceKind = "invoice" | "proforma" | "credit_note";

/**
 * Rekapitulace DPH po sazbách z uložených položek dokladu.
 *
 * Vychází z uloženého `line_total`, ne z přepočtu `qty × unit_price`:
 * databáze drží množství na tři desetinná místa, takže by přepočet mohl
 * dát jiný základ, než jaký je uložený v hlavičce faktury.
 */
function rozpisDph(items: PolozkaProDoklad[]): Array<{ rate: number; base: number; vat: number }> | undefined {
  const r = computeTotals(items.map((it) => ({
    name: it.name, qty: 1, unit: it.unit, unit_price: it.line_total, vat_rate: it.vat_rate,
    // Řádek s cenou s daní: daň je rozdíl částky řádku a základu, ne základ × sazba.
    ...(pocitaSeShora(it) ? { unit_price_gross: naHalere(it.qty * it.unit_price_gross!) } : {}),
  }))).vat_breakdown;
  return r.length > 0 ? r : undefined;
}

/** Nadpis dokladu podle druhu; „daňový doklad“ smí na fakturu psát jen plátce DPH. */
export function nadpisDokladu(kind: InvoiceKind, vatPayer: boolean): string {
  if (kind === "proforma") return "Zálohová faktura";
  if (kind === "credit_note") return "Dobropis";
  return vatPayer ? "Faktura – daňový doklad" : "Faktura";
}

/**
 * Faktura, zálohová faktura nebo dobropis (podle inv.kind).
 *
 * `souvisejiciCislo` je číslo původní faktury u dobropisu, resp. zálohy
 * u vyúčtovací faktury – jde do textu dokladu a do {{extra.souvisejiciDoklad}}.
 */
export function invoiceDocumentData(inv: FakturaProDoklad, items: PolozkaProDoklad[], cd: FirmaProDoklad, vatPayer = true, ticketCode?: string, souvisejiciCislo?: string): DokladFaktury {
  const kind: InvoiceKind = inv.kind === "proforma" || inv.kind === "credit_note" ? inv.kind : "invoice";
  const sorted = [...items].sort((a, b) => a.sort_order - b.sort_order);
  /* Co si doklad zapamatoval při vystavení, má přednost před dnešním
     nastavením: firma, která se mezitím stala plátcem (nebo jím být
     přestala), nesmí přepsat starší doklady. */
  if (typeof inv.supplier_vat_payer === "boolean") vatPayer = inv.supplier_vat_payer;
  if (typeof inv.supplier_registration === "string") cd = { ...cd, registration: inv.supplier_registration };
  // QR platba chce IBAN; když servis vyplnil jen číslo účtu, odvodí se z něj.
  // Účet uložený na dokladu má přednost před dnešním nastavením – QR musí
  // platit na tentýž účet, který je na faktuře vytištěný.
  const bezMezer = (x: string | null | undefined) => (x ?? "").replace(/\s/g, "");
  const ucetDokladu = bezMezer(inv.supplier_bank_account);
  const iban = bezMezer(inv.supplier_iban)
    || ibanZCislaUctu(ucetDokladu)
    || (!ucetDokladu || ucetDokladu === bezMezer(cd.bankAccount) ? bezMezer(cd.iban) || ibanZCislaUctu(cd.bankAccount) : null)
    || "";
  // Banky berou nejvýš 10 číslic; písmena nebo pomlčky by zneplatnily celý kód.
  const vs = (inv.variable_symbol ?? "").replace(/\D/g, "").slice(0, 10);
  // SPAYD jen pro kladnou částku – dobropis (a vyúčtování na nulu) nikdo neplatí.
  // Zaplacený doklad QR nemá: kdo dostane kopii po zaplacení u pultu, zaplatil by podruhé.
  const uhrazeno = textUhrazeno(inv);
  const spayd = iban && inv.total > 0 && !uhrazeno
    ? ["SPD*1.0", `ACC:${iban}`, `AM:${inv.total.toFixed(2)}`, `CC:${inv.currency || "CZK"}`, vs ? `X-VS:${vs}` : "", `MSG:${kind === "proforma" ? "Zaloha" : "Faktura"} ${inv.number}`].filter(Boolean).join("*")
    : undefined;
  // Vazba na původní doklad musí být na dobropisu vždy, i když si uživatel poznámku přepsal.
  const vazba = kind === "credit_note" && souvisejiciCislo ? `Dobropis k faktuře ${souvisejiciCislo}` : undefined;
  const poznamka = s(inv.notes);
  const sVazbou = vazba && !poznamka?.includes(souvisejiciCislo!) ? [vazba, poznamka].filter(Boolean).join("\n") : poznamka ?? vazba;
  // „Uhrazeno“ jde do poznámky, aby bylo na dokladu s každou šablonou; šablona si ho může vzít i z {{extra.uhrazeno}}.
  const note = uhrazeno ? [uhrazeno, sVazbou].filter(Boolean).join("\n") : sVazbou;
  return {
    title: nadpisDokladu(kind, vatPayer),
    number: inv.number,
    relatedNumber: ticketCode,
    service: {
      name: s(inv.supplier_name) ?? s(cd.name),
      ico: s(inv.supplier_ico) ?? s(cd.ico),
      dic: s(inv.supplier_dic) ?? s(cd.dic),
      address: s(inv.supplier_address) ?? adresaFirmy(cd),
      phone: s(inv.supplier_phone) ?? s(cd.phone),
      email: s(inv.supplier_email) ?? s(cd.email),
      web: s(cd.website)?.replace(/^https?:\/\//, ""),
      registration: s(cd.registration),
    },
    customer: {
      name: s(inv.customer_name),
      ico: s(inv.customer_ico),
      dic: s(inv.customer_dic),
      address: s(inv.customer_address),
      email: s(inv.customer_email),
      phone: s(inv.customer_phone),
    },
    // Záloha není zdanitelné plnění – DUZP na ní být nesmí.
    dates: { issued: inv.issue_date, due: inv.due_date, taxable: kind === "proforma" ? undefined : s(inv.taxable_date) },
    items: sorted.map((it) => ({ name: it.name, qty: it.qty, unit: it.unit, unitPrice: it.unit_price, vatRate: it.vat_rate, total: it.line_total })),
    totals: {
      subtotal: inv.subtotal,
      vat: inv.vat_amount,
      total: inv.total,
      rounding: inv.rounding || undefined,
      // Rekapitulace po sazbách se počítá z položek dokladu stejným výpočtem
      // jako v editoru – doklad tak ukazuje přesně ta čísla, která uživatel
      // před vystavením viděl na obrazovce.
      vatBreakdown: vatPayer ? rozpisDph(sorted) : undefined,
      currency: inv.currency || "CZK",
      vatPayer,
    },
    note,
    payment: {
      account: s(inv.supplier_bank_account) ?? s(cd.bankAccount),
      iban: s(inv.supplier_iban) ?? s(cd.iban),
      swift: s(inv.supplier_swift) ?? s(cd.swift),
      vs: s(inv.variable_symbol),
      spayd,
    },
    extra: {
      druhDokladu: kind,
      souvisejiciDoklad: souvisejiciCislo ?? "",
      uhrazeno,
      uhrazenoDne: uhrazeno ? denUhrady(inv.paid_at) : "",
      zpusobUhrady: uhrazeno ? ZPUSOB_UHRADY[inv.payment_method ?? ""] ?? "" : "",
    },
  };
}
