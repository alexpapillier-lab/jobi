import { zeptejSe } from "../lib/potvrzeni";
import { chybaFunkce } from "../lib/edgeFunctionError";
import { ulozPolozkyDokladu } from "../lib/ulozPolozkyDokladu";
import { podminkyHledani } from "../lib/bezDiakritiky";
import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import { Button, Input, Label } from "../components/ui";
import { XIcon } from "../components/icons";
import { typedSupabase } from "../lib/typedSupabase";
import { useAuth } from "../auth/AuthProvider";
import { companyDataForBranch, getCachedBranch } from "../lib/branches";
import { companyDataForFirma, getCachedFirma, platceDokladu, polozkyPodlePlatcovstvi, useFirmy } from "../lib/firmy";
import { VyberFirmy } from "../components/orders/VyberFirmy";
import { supabase } from "../lib/supabaseClient";
import { showToast } from "../components/Toast";
import { reportError, reportSilent } from "../lib/reportError";
import { safeLoadCompanyData, companyCacheBelongsTo, defaultCompanyData, type CompanyData } from "../lib/companyData";
import { loadServiceConfig } from "../lib/serviceSettingsSync";
import { computeLine, computeTotals, emptyLineItem, pocitaSeShora, type InvoiceLineItem } from "../lib/invoiceMath";
import { useSplatnostDni } from "../hooks/useSplatnostDni";
import { radkyCastecneVratky } from "../lib/vratkaDobropis";
import { dataPriVystaveni, duzp } from "../lib/souhrnnaFaktura";
import { useServiceVat, sazbaProNovouPolozku } from "../hooks/useServiceVat";
import { invoiceNumberToVS, jeCisloKonceptu, konceptCislo } from "../lib/invoiceNumbering";
import { AutoFakturyLista } from "./Invoices/AutoFakturyLista";
import { UzaverkaDialog, ZpusobPlatbyDialog } from "./Invoices/Uzaverka";
import { dataFakturyProTisk } from "../lib/tiskFaktury";
import { printDocument, exportDocument, isJobiDocsRunning, renderPdf, formatJobiDocsErrorForUser } from "../lib/jobidocs";
import { zajistiJobiDocs } from "./Orders/tiskZakazky";
import { spojCestu, vychoziSlozkaProExport } from "../lib/tiskDokumentu";
import { isWeb } from "../lib/platform";
import { printDocumentInBrowser, buildDocumentPreviewUrlForWeb, SANDBOX_DOKLADU } from "../lib/webPrint";
import { dorovnejDokument } from "../../jobidocs/core/dorovnani";
import { blobNaBase64, pdfDokumentuNaServeru, stahnoutDokumentJakoPdf } from "../lib/pdfServer";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { validateInvoiceForIssue, validateInvoiceForSave } from "../lib/invoiceValidation";
import { InvoiceList } from "./Invoices/InvoiceList";
import { useBranches } from "../context/BranchContext";
import { exportInvoice, loadActiveProviders, type IntegrationProvider } from "../lib/integrations";
import { InvoiceEditor, type InvoiceCustomerMatch } from "./Invoices/InvoiceEditor";
import { stavOdkazuFaktury, zrusOdkazyFaktury, type StavOdkazuFaktury } from "../lib/fakturaOdkaz";
import { InvoiceDetail } from "./Invoices/InvoiceDetail";
import { sousedniZaznam } from "../lib/sousedniZaznam";
import { SouhrnnaFakturaDialog, type SouhrnnaFakturaPrefill } from "./Invoices/SouhrnnaFakturaDialog";
import { pluralFaktury, type ZpusobPlatby,
  KIND_ACCUSATIVE,
  KIND_LABELS,
  STATUS_LABELS,
  addDaysIso,
  asKind,
  formatDate,
  todayIso,
  vystavenoText,
  type EditorLineItem,
  type Invoice,
  type InvoiceEvent,
  type InvoiceItem,
  type InvoiceKind,
  type InvoiceStatus,
} from "./Invoices/types";

import { textChyby } from "../utils/errorNormalizer";
import { fetchAllPages } from "../lib/fetchAllPages";
import { stahnoutSoubor } from "../lib/stahnoutSoubor";
import { csvPolozky, csvRozpisDph, nazevSouboru, pohodaXml, type PolozkyDokladu } from "./Invoices/exportUcetni";
import { doplneniZKarty, nactiKartuOdberatele, odberatelNoveFaktury } from "./Invoices/odberatelZeZakazky";
import type { OdberatelNaZakazce } from "../../supabase/functions/_shared/fakturyAutomaticky";
import { VYCHOZI_FILTR, VYCHOZI_RAZENI, exportCsv, nazevExportu, vraceniUhrady, type FiltrFaktur, type Razeni } from "./Invoices/prehled";
import { useUserProfile } from "../hooks/useUserProfile";
import { druhDokladu, jinaNezZakaznik, predmetFaktury, textFaktury } from "../../supabase/functions/_shared/fakturaMail";
/** Název souboru PDF bez diakritiky – Downloads na cizím počítači ji nemusí unést. */
const KIND_FILENAME: Record<InvoiceKind, string> = { invoice: "Faktura", proforma: "Zalohova_faktura", credit_note: "Dobropis" };

type View = "list" | "editor";

type ConfirmState = {
  title: string;
  message: string;
  confirmLabel?: string;
  variant?: "default" | "danger";
  onConfirm: () => void;
};

type Props = {
  activeServiceId: string | null;
  prefillFromTicket?: {
    ticketId: string;
    customerId?: string;
    customerName?: string;
    customerEmail?: string;
    customerPhone?: string;
    customerIco?: string;
    customerDic?: string;
    customerAddress?: string;
    /** Odběratel tak, jak je na zakázce; editor k němu doplní DIČ a firmu z karty zákazníka. */
    odberatelZakazky?: OdberatelNaZakazce;
    /** Pobočka zakázky – faktura zůstane na stejné pobočce. */
    branchId?: string | null;
    /** Firma (IČO) zakázky – faktura vyjde na ni a z její řady. */
    firmaId?: string | null;
    items?: InvoiceLineItem[];
  } | null;
  onPrefillConsumed?: () => void;
  /** When set, open this invoice in the editor (e.g. from Zakázky "Přejít na fakturu"). */
  openInvoiceId?: string | null;
  /** Vratka v Pokladně: založit koncept dobropisu k faktuře na vrácenou částku. */
  dobropisKFakture?: { invoiceId: string; castka: number } | null;
  onDobropisKFaktureConsumed?: () => void;
  onOpenInvoiceIdConsumed?: () => void;
  /** When user wants to go to the linked order from invoice detail. */
  onOpenTicket?: (ticketId: string) => void;
  /** Člen bez práva fakturovat: faktury jen čte, tiskne a vyváží. */
  jenCteni?: boolean;
  /** Servis má SMS (číslo i modul) – nabídne se odkaz na fakturu v SMS. */
  smsEnabled?: boolean;
};

/**
 * Údaje dodavatele pro novou fakturu.
 *
 * Kopie firmy v localStorage vzniká až návštěvou Nastavení – na novém
 * počítači by dodavatel zůstal prázdný a „Vystavit“ by skončilo hláškou.
 * Při prázdné nebo cizí kopii se proto sáhne rovnou do service_settings.
 */
/** Pole dodavatele na dokladu z údajů firmy. */
function dodavatelZFirmy(cd: CompanyData): Partial<Invoice> {
  return {
    supplier_name: cd.name,
    supplier_ico: cd.ico,
    supplier_dic: cd.dic,
    supplier_address: [cd.addressStreet, cd.addressCity, cd.addressZip].filter(Boolean).join(", "),
    supplier_email: cd.email,
    supplier_phone: cd.phone,
    supplier_bank_account: cd.bankAccount,
    supplier_iban: cd.iban,
    supplier_swift: cd.swift,
  };
}

async function nactiFirmuServisu(serviceId: string): Promise<CompanyData> {
  const lokalni = safeLoadCompanyData();
  if (lokalni.name && companyCacheBelongsTo(serviceId)) return lokalni;
  const config = await loadServiceConfig(serviceId);
  const zDb = (config?.companyData ?? {}) as Partial<CompanyData>;
  return { ...defaultCompanyData(), ...zDb };
}

/** Validátor bere `undefined`, databáze vrací `null` – sjednocení. */
function toValidationData(inv: Partial<Invoice>) {
  return {
    number: inv.number ?? undefined,
    issue_date: inv.issue_date ?? undefined,
    due_date: inv.due_date ?? undefined,
    customer_name: inv.customer_name ?? undefined,
    supplier_name: inv.supplier_name ?? undefined,
    status: inv.status ?? undefined,
    kind: inv.kind ?? undefined,
  };
}

/** Hlavička odvozeného dokladu: dodavatel i odběratel se berou z původního, ne z nastavení. */
function hlavickaZDokladu(zdroj: Invoice) {
  return {
    branch_id: zdroj.branch_id,
    // Dobropis / vyúčtování zálohy vystavuje stejná firma jako původní doklad.
    firma_id: zdroj.firma_id ?? null,
    currency: zdroj.currency,
    supplier_name: zdroj.supplier_name,
    supplier_ico: zdroj.supplier_ico,
    supplier_dic: zdroj.supplier_dic,
    supplier_address: zdroj.supplier_address,
    supplier_email: zdroj.supplier_email,
    supplier_phone: zdroj.supplier_phone,
    supplier_bank_account: zdroj.supplier_bank_account,
    supplier_iban: zdroj.supplier_iban,
    supplier_swift: zdroj.supplier_swift,
    customer_name: zdroj.customer_name,
    customer_ico: zdroj.customer_ico,
    customer_dic: zdroj.customer_dic,
    customer_address: zdroj.customer_address,
    customer_email: zdroj.customer_email,
    customer_phone: zdroj.customer_phone,
    customer_id: zdroj.customer_id,
  };
}

function radekZPolozky(it: InvoiceItem): InvoiceLineItem {
  return { name: it.name, qty: it.qty, unit: it.unit, unit_price: it.unit_price, vat_rate: it.vat_rate, ...(it.unit_price_gross != null ? { unit_price_gross: it.unit_price_gross } : {}) };
}

/**
 * Databáze bere jen kladné množství (invoice_items_qty_kladne). Záporný řádek
 * (dobropis, odečet) se proto ukládá se zápornou cenou – částka řádku je stejná.
 */
function sKladnymMnozstvim<T extends { qty: number; unit_price: number; unit_price_gross?: number | null }>(it: T): T {
  return it.qty < 0 ? { ...it, qty: -it.qty, unit_price: -it.unit_price, ...(it.unit_price_gross != null ? { unit_price_gross: -it.unit_price_gross } : {}) } : it;
}

/** Prefill nového dokladu – ze zakázky (s ticketId) nebo ze souhrnné faktury (bez něj). */
type NovyDokladPrefill = Omit<NonNullable<Props["prefillFromTicket"]>, "ticketId"> & { ticketId?: string; /** Den, kdy plnění skončilo (souhrnná faktura: konec období). */ plneni?: Date | string | null };

/**
 * Souhrnná faktura v editoru: které zakázky kryje. Nový doklad vazby
 * (`invoice_tickets`) zapíše při prvním uložení; u existujícího konceptu
 * už v databázi jsou a editor je jen ukazuje.
 */
type SouhrnEditoru = {
  vazby: { ticket_id: string; castka: number | null }[];
  zakazky: { id: string; code: string | null }[];
  ulozeno: boolean;
};

type ZakazkaFaktury = { id: string; code: string | null; castka: number | null };

/** Kód chyby PostgREST/Postgres pro chybějící tabulku – migrace souhrnné faktury ještě neproběhla. */
function chybiTabulka(e: unknown): boolean {
  const kod = (e as { code?: string } | null)?.code;
  return kod === "PGRST205" || kod === "42P01";
}

/**
 * Zakázky, které faktura kryje (souhrnná faktura). Chyba čtení doklad
 * neblokuje – bez vazeb se jen neukáže seznam zakázek.
 */
async function nactiZakazkyFaktury(invoiceId: string): Promise<ZakazkaFaktury[]> {
  const { data, error } = await typedSupabase.from("invoice_tickets").select("ticket_id, castka").eq("invoice_id", invoiceId);
  if (error) {
    if (!chybiTabulka(error)) reportSilent({ code: "invoices.souhrn_load_failed", error, source: "Invoices.nactiZakazkyFaktury" });
    return [];
  }
  if (!data || data.length === 0) return [];
  const { data: t } = await typedSupabase.from("tickets").select("id, code").in("id", data.map((d) => d.ticket_id));
  const kody = new Map((t ?? []).map((x) => [x.id, x.code]));
  return data
    .map((d) => ({ id: d.ticket_id, code: kody.get(d.ticket_id) ?? null, castka: d.castka }))
    .sort((a, b) => (a.code ?? "").localeCompare(b.code ?? ""));
}

/**
 * Nestornované doklady, na kterých už zakázky jsou (id zakázky → doklad).
 * Chyba se vyhazuje: bez odpovědi nejde říct, že zakázka vyfakturovaná není.
 */
async function aktivniFakturyZakazek(ticketIds: string[]): Promise<Map<string, { invoiceId: string; number: string }>> {
  const out = new Map<string, { invoiceId: string; number: string }>();
  for (let i = 0; i < ticketIds.length; i += 150) {
    const { data, error } = await typedSupabase
      .from("invoice_tickets")
      .select("ticket_id, invoice_id")
      .in("ticket_id", ticketIds.slice(i, i + 150))
      .eq("aktivni", true);
    if (error) throw error;
    const fakturaIds = [...new Set((data ?? []).map((d) => d.invoice_id))];
    const cisla = new Map<string, string>();
    if (fakturaIds.length > 0) {
      const { data: f } = await typedSupabase.from("invoices").select("id, number").in("id", fakturaIds);
      for (const x of f ?? []) cisla.set(x.id, x.number);
    }
    for (const d of data ?? []) out.set(d.ticket_id, { invoiceId: d.invoice_id, number: cisla.get(d.invoice_id) || "(koncept)" });
  }
  return out;
}

/** Otisk editoru pro zjištění neuložených změn. */
function snapshot(inv: Partial<Invoice>, items: EditorLineItem[]): string {
  return JSON.stringify([inv, items]);
}

/**
 * Stránka Faktury: drží data a akce, vykreslování má ve třech částech –
 * seznam (InvoiceList), editor (InvoiceEditor) a boční detail
 * (InvoiceDetail). Modální okna pro e-mail a náhled PDF zůstávají tady,
 * protože pracují se stejnými akcemi jako detail.
 */
export default function Invoices({ activeServiceId, prefillFromTicket, onPrefillConsumed, openInvoiceId, onOpenInvoiceIdConsumed, onOpenTicket, jenCteni = false, smsEnabled = false, dobropisKFakture, onDobropisKFaktureConsumed }: Props) {
  /* Další firmy servisu: výběr firmy faktury a cache pro doklady a číselné řady. */
  const { firmy } = useFirmy(activeServiceId);
  const dph = useServiceVat(activeServiceId);
  // Výchozí splatnost nových faktur (Nastavení → Fakturace a DPH).
  const splatnost = useSplatnostDni(activeServiceId);
  const { activeBranchId, branchForNew } = useBranches();
  /** Sazba pro nové položky – neplátce DPH má 0. */
  const sazbaNoveVPolozky = sazbaProNovouPolozku(dph);
  const { session } = useAuth();
  const { profile } = useUserProfile();
  const [view, setView] = useState<View>("list");
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [nenacteno, setNenacteno] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  // Filtr a řazení seznamu
  const [filtr, setFiltr] = useState<FiltrFaktur>(VYCHOZI_FILTR);
  const [razeni, setRazeni] = useState<Razeni>(VYCHOZI_RAZENI);

  // Editor
  const [editorInvoice, setEditorInvoice] = useState<Partial<Invoice>>({});
  /** Stejná hodnota pod jiným jménem – persistEditor si ji doplní o dodavatele, který teprve dojíždí. */
  const editorInvoiceStav = editorInvoice;
  const [editorItems, setEditorItems] = useState<EditorLineItem[]>([emptyLineItem(sazbaNoveVPolozky)]);
  /** Označení Zaplaceno se ptá na způsob platby (do uzávěrky). */
  const [platbaDialog, setPlatbaDialog] = useState<Invoice | null>(null);
  /** Víc faktur označovaných naráz jako zaplacené. */
  const [platbaVice, setPlatbaVice] = useState<{ doklady: Invoice[]; hotovo: () => void } | null>(null);
  const [uzaverkaOpen, setUzaverkaOpen] = useState(false);
  const [editorBaseline, setEditorBaseline] = useState("");
  /** Souhrnná faktura v editoru (null = běžný doklad). */
  const [editorSouhrn, setEditorSouhrn] = useState<SouhrnEditoru | null>(null);
  const [souhrnnaOpen, setSouhrnnaOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  // Detail
  const [detailInvoice, setDetailInvoice] = useState<Invoice | null>(null);
  // Propojené fakturační aplikace (iDoklad…) – jen kvůli tlačítku v detailu.
  const [exportProviders, setExportProviders] = useState<IntegrationProvider[]>([]);
  const [exporting, setExporting] = useState(false);
  useEffect(() => {
    if (!activeServiceId) { setExportProviders([]); return; }
    let cancelled = false;
    void loadActiveProviders(activeServiceId).then((p) => { if (!cancelled) setExportProviders(p); });
    return () => { cancelled = true; };
  }, [activeServiceId]);
  const exportTo = useCallback(async (inv: Invoice, provider: IntegrationProvider) => {
    if (!activeServiceId) return;
    setExporting(true);
    const res = await exportInvoice(activeServiceId, inv.id, provider);
    setExporting(false);
    if (!res.ok) {
      showToast(`Odeslání do ${provider === "idoklad" ? "iDokladu" : provider} selhalo: ${res.error ?? "neznámá chyba"}`, "error");
      return;
    }
    showToast(res.already ? `Faktura už v ${provider === "idoklad" ? "iDokladu" : provider} je (č. ${res.external_number ?? "?"})` : `Faktura odeslána do ${provider === "idoklad" ? "iDokladu" : provider}${res.external_number ? ` jako č. ${res.external_number}` : ""}`, "success");
    const patch = { external_provider: provider, external_id: res.external_id ?? null, external_number: res.external_number ?? null, external_url: res.external_url ?? null, exported_at: new Date().toISOString() };
    setDetailInvoice((d) => (d && d.id === inv.id ? { ...d, ...patch } : d));
    loadInvoices();
  }, [activeServiceId]);
  const [detailItems, setDetailItems] = useState<InvoiceItem[]>([]);
  const [detailStav, setDetailStav] = useState<"nacita" | "chyba" | "hotovo">("nacita");
  const [detailEvents, setDetailEvents] = useState<InvoiceEvent[]>([]);
  // Související doklady: původní faktura dobropisu / záloha, nebo naopak doklady odvozené z tohoto.
  const [detailRelated, setDetailRelated] = useState<Invoice[]>([]);
  // Zakázky souhrnné faktury v detailu; ref hlídá, aby pozdní odpověď nepatřila jinému dokladu.
  const [odkazFaktury, setOdkazFaktury] = useState<StavOdkazuFaktury | null>(null);
  const [detailSouhrn, setDetailSouhrn] = useState<ZakazkaFaktury[]>([]);
  const detailIdRef = useRef<string | null>(null);
  /* Nový vzhled: doklady v pořadí ze seznamu, aby šlo v detailu listovat šipkami. */
  const [poradiDokladu, setPoradiDokladu] = useState<Invoice[]>([]);
  const [showDetail, setShowDetail] = useState(false);

  // Odeslání e-mailem
  const [sendModalOpen, setSendModalOpen] = useState(false);
  const [sendEmail, setSendEmail] = useState("");
  // Jinou adresu, než má zákazník na dokladu, musí obsluha výslovně potvrdit.
  const [sendJinaAdresa, setSendJinaAdresa] = useState(false);
  const [sending, setSending] = useState(false);

  const [confirm, setConfirm] = useState<ConfirmState | null>(null);

  // Náhled PDF
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const previewUrlRef = useRef<string | null>(null);
  previewUrlRef.current = previewUrl;


  // ─── Načtení ───────────────────────────────────────────────

  const loadInvoices = useCallback(async () => {
    if (!activeServiceId) return;
    setLoading(true);
    try {
      /* Po stránkách: jeden dotaz vrátí nejvýš 1000 řádků (max_rows) a zbytek
         tiše zahodí – servis s víc fakturami by starší neviděl v seznamu,
         v hledání, v součtech ani v uzávěrce. Řazení podle id drží stránky
         stabilní; pořadí v seznamu určuje až řazení v aplikaci. */
      const { data, error } = await fetchAllPages<Invoice>((from, to) =>
        typedSupabase
          .from("invoices")
          .select("*")
          .eq("service_id", activeServiceId)
          .is("deleted_at", null)
          .order("created_at", { ascending: false })
          .order("id", { ascending: true })
          .range(from, to),
      );
      if (error) throw error;
      setInvoices(data || []);
      setNenacteno(false);
    } catch (err) {
      setNenacteno(true);
      reportSilent({ code: "invoices.load_failed", error: err, source: "Invoices.loadInvoices" });
    } finally {
      setLoading(false);
    }
  }, [activeServiceId]);

  useEffect(() => {
    loadInvoices();
  }, [loadInvoices]);

  // Faktury po splatnosti se označí automaticky. Každá jen jednou za
  // otevření obrazovky: když zápis tiše nezmění nic (servis jen pro čtení –
  // RLS řádky odfiltruje bez chyby), stav se nezmění a bez téhle pojistky
  // se zápis + nové načtení všech faktur opakovaly donekonečna.
  const zkusenePoSplatnostiRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!activeServiceId || invoices.length === 0 || jenCteni) return;
    const today = todayIso();
    const zkusene = zkusenePoSplatnostiRef.current;
    const overdueIds = invoices
      // Dobropis se po splatnosti neoznačuje – peníze vrací servis, zákazník nic nedluží.
      .filter((i) => ["issued", "sent"].includes(i.status) && asKind(i) !== "credit_note" && i.due_date < today && !zkusene.has(i.id))
      .map((i) => i.id);
    if (overdueIds.length === 0) return;
    for (const id of overdueIds) zkusene.add(id);
    (async () => {
      try {
        // Chyba se vrací, nevyhazuje – bez tohohle by se zápis opakoval při
        // každém načtení seznamu a nikdo by se o něm nedozvěděl.
        const { data, error } = await typedSupabase.from("invoices").update({ status: "overdue" }).in("id", overdueIds).select("id");
        if (error) throw error;
        if ((data?.length ?? 0) > 0) loadInvoices();
      } catch (e) {
        // Když selže, uživatel uvidí zastaralý stav a nepozná proč – proto se to zaloguje.
        reportSilent({ code: "invoices.mark_overdue_failed", error: e, source: "Invoices.markOverdue" });
      }
    })();
  }, [invoices, activeServiceId, loadInvoices, jenCteni]);

  // ─── Otevření editoru / detailu ────────────────────────────

  /**
   * Který „nový doklad“ je právě v editoru. Dodavatel se dohledává až po
   * otevření (viz níže) a smí se doplnit jen do téhož konceptu – jinak by
   * opožděná odpověď přepsala to, co už člověk mezitím napsal.
   */
  const novyDokladTokenRef = useRef(0);
  /** Běžící dohledání dodavatele pro nový doklad – Vystavit na něj počká. */
  const dodavatelNacitaniRef = useRef<Promise<Partial<Invoice>> | null>(null);
  /** Běžící čtení karty zákazníka (DIČ, firma) pro fakturu ze zakázky – Vystavit na ně počká. */
  const kartaNacitaniRef = useRef<Promise<(rozepsana: Partial<Invoice>) => Partial<Invoice>> | null>(null);

  const openNewInvoice = useCallback(
    (prefill?: NovyDokladPrefill | null, souhrn?: SouhrnEditoru & { poznamka?: string }) => {
      if (!activeServiceId) return;
      const today = todayIso();
      // Editor se otevře hned s tím, co je po ruce (kopie firmy v prohlížeči);
      // chybějící dodavatel se doplní z databáze na pozadí. Dřív se čekalo na
      // databázi a dvě volání za sebou (např. dvakrát spuštěný efekt) po
      // dokončení smazala rozepsané položky.
      // Dodavatel = firma, přepsaná údaji pobočky, pro kterou se faktura vystavuje
      // (samostatná pobočka má vlastní název, IČO, DIČ a účet). Stejně jako
      // zakázkové doklady (companyDataForBranch v tiskZakazky.ts).
      const pobockaFaktury = getCachedBranch(activeServiceId, prefill?.branchId ?? branchForNew?.id ?? null);
      // Firma zakázky (Nastavení → Firmy) přepíše dodavatele: název, IČO, DIČ, sídlo, účet.
      const firmaFaktury = getCachedFirma(activeServiceId, prefill?.firmaId ?? null);
      const cd = companyDataForFirma(companyDataForBranch(safeLoadCompanyData(), pobockaFaktury), firmaFaktury);
      const token = ++novyDokladTokenRef.current;

      // Číslo se přiděluje až při prvním uložení – rozpracovaná a zavřená
      // faktura by jinak v číselné řadě nechala díru.
      const inv: Partial<Invoice> = {
        number: "",
        variable_symbol: "",
        kind: "invoice",
        related_invoice_id: null,
        status: "draft",
        issue_date: today,
        due_date: addDaysIso(today, splatnost),
        taxable_date: duzp(prefill?.plneni, today),
        currency: "CZK",
        ...dodavatelZFirmy(cd),
        customer_name: prefill?.customerName || "",
        customer_email: prefill?.customerEmail || "",
        customer_phone: prefill?.customerPhone || "",
        customer_ico: prefill?.customerIco || "",
        customer_dic: prefill?.customerDic || "",
        customer_address: prefill?.customerAddress || "",
        ...(prefill?.odberatelZakazky ? odberatelNoveFaktury(prefill.odberatelZakazky) : {}),
        ticket_id: prefill?.ticketId || null,
        customer_id: prefill?.customerId || null,
        branch_id: prefill?.branchId ?? branchForNew?.id ?? null,
        firma_id: firmaFaktury?.id ?? null,
        ...(souhrn?.poznamka ? { notes: souhrn.poznamka } : {}),
      };
      // Sazba podle firmy dokladu: firma neplátce má 0 i v servisu plátce.
      const sazbaFirmy = platceDokladu(dph.vatPayer, firmaFaktury) ? dph.defaultVatRate : 0;
      const items: EditorLineItem[] = prefill?.items?.length ? prefill.items.map((i) => ({ ...i })) : [emptyLineItem(sazbaFirmy)];
      setEditorInvoice(inv);
      setEditorItems(items);
      setEditorBaseline(snapshot(inv, items));
      setEditorSouhrn(souhrn ? { vazby: souhrn.vazby, zakazky: souhrn.zakazky, ulozeno: false } : null);
      setEditingId(null);
      setShowDetail(false);
      setView("editor");

      kartaNacitaniRef.current = null;
      const naZakazce = prefill?.odberatelZakazky;
      if (naZakazce && prefill?.customerId) {
        const nacitani = nactiKartuOdberatele(activeServiceId, prefill.customerId).then(
          (karta) => (rozepsana: Partial<Invoice>) => (karta ? doplneniZKarty(rozepsana, naZakazce, karta) : {}),
        );
        kartaNacitaniRef.current = nacitani;
        nacitani.then(
          (doplneni) => {
            if (novyDokladTokenRef.current !== token) return;
            kartaNacitaniRef.current = null;
            setEditorInvoice((prev) => ({ ...prev, ...doplneni(prev) }));
            setEditorBaseline((prev) => {
              try {
                const z = JSON.parse(prev) as [Partial<Invoice>, EditorLineItem[]];
                return Array.isArray(z) && z[0] ? snapshot({ ...z[0], ...doplneni(z[0]) }, z[1] ?? []) : prev;
              } catch {
                return prev;
              }
            });
          },
          (e) => {
            if (novyDokladTokenRef.current !== token) return;
            kartaNacitaniRef.current = null;
            reportSilent({ code: "invoices.customer_card_failed", error: e, source: "Invoices.openNewInvoice" });
            if (inv.customer_ico) showToast("DIČ odběratele se z karty zákazníka nepodařilo načíst. Před vystavením ho zkontrolujte.", "error");
          },
        );
      }

      dodavatelNacitaniRef.current = null;
      if (!(cd.name && companyCacheBelongsTo(activeServiceId))) {
        const nacitani = nactiFirmuServisu(activeServiceId).then((firma) => dodavatelZFirmy(companyDataForFirma(companyDataForBranch(firma, pobockaFaktury), firmaFaktury)));
        dodavatelNacitaniRef.current = nacitani;
        void nacitani.then((dodavatel) => {
          if (novyDokladTokenRef.current !== token) return;
          dodavatelNacitaniRef.current = null;
          // Doplnit jen prázdná pole – co člověk mezitím napsal, zůstane.
          setEditorInvoice((prev) => {
            const next = { ...prev } as Record<string, unknown>;
            for (const [k, v] of Object.entries(dodavatel)) {
              const stav = next[k];
              if ((typeof stav !== "string" || !stav.trim()) && typeof v === "string" && v.trim()) next[k] = v;
            }
            return next as Partial<Invoice>;
          });
          setEditorBaseline((prev) => {
            // Doplnění dodavatele není změna od uživatele – lišta „Neuložené změny“ se kvůli němu neukáže.
            try {
              const z = JSON.parse(prev) as [Partial<Invoice>, EditorLineItem[]];
              return Array.isArray(z) && z[0] ? snapshot({ ...z[0], ...dodavatel }, z[1] ?? []) : prev;
            } catch {
              return prev;
            }
          });
        });
      }
    },
    [activeServiceId, sazbaNoveVPolozky, splatnost],
  );

  const openEditInvoice = useCallback(
    async (inv: Invoice) => {
      // Rozpracované dohledání dodavatele pro nový doklad se do cizího editoru nesmí dostat.
      novyDokladTokenRef.current++;
      dodavatelNacitaniRef.current = null;
      kartaNacitaniRef.current = null;
      const [{ data: rows, error: rowsErr }, zakazkyFaktury] = await Promise.all([
        typedSupabase.from("invoice_items").select("*").eq("invoice_id", inv.id).order("sort_order", { ascending: true }),
        // Jednotlivá faktura má vazbu jen jako zrcadlo ticket_id; souhrnná ticket_id nemá.
        inv.ticket_id ? Promise.resolve<ZakazkaFaktury[]>([]) : nactiZakazkyFaktury(inv.id),
      ]);
      /* Nenačtené položky vypadají stejně jako doklad bez položek. Kdyby se
         editor otevřel prázdný, uložení by původní řádky v databázi smazalo
         (ukládá se „smaž a vlož znovu"). Radši editor neotevřít. */
      if (rowsErr) {
        reportError({
          code: "invoices.items_load_failed",
          error: rowsErr,
          userMessage: "Položky dokladu se nepodařilo načíst, proto ho neotevírám k úpravě. Zkuste to za chvíli.",
          source: "Invoices.openEditInvoice",
        });
        return;
      }
      const items: EditorLineItem[] = rows?.length
        ? rows.map((it) => ({ id: it.id, ...radekZPolozky(it) }))
        : [emptyLineItem(sazbaNoveVPolozky)];
      setEditorInvoice(inv);
      setEditorItems(items);
      setEditorBaseline(snapshot(inv, items));
      setEditorSouhrn(
        zakazkyFaktury.length > 0
          ? { vazby: zakazkyFaktury.map((z) => ({ ticket_id: z.id, castka: z.castka })), zakazky: zakazkyFaktury, ulozeno: true }
          : null,
      );
      setEditingId(inv.id);
      setShowDetail(false);
      setView("editor");
    },
    [sazbaNoveVPolozky],
  );

  /** Platný odkaz pro zákazníka u otevřeného dokladu; výpadek čtení ho jen neukáže. */
  const nactiOdkaz = useCallback(async (invoiceId: string) => {
    try {
      const o = await stavOdkazuFaktury(invoiceId);
      if (detailIdRef.current === invoiceId) setOdkazFaktury(o);
    } catch (e) {
      reportSilent({ code: "invoices.link_state_failed", error: e, source: "Invoices.nactiOdkaz" });
    }
  }, []);
  const openDetail = useCallback(async (inv: Invoice) => {
    setDetailInvoice(inv);
    setShowDetail(true);
    /* Jiný doklad = pryč s položkami toho předchozího. Do 24. 12. 2026 tu při
       pomalém nebo neúspěšném načtení zůstaly pod novou hlavičkou a kontrola
       před vystavením koukala na cizí položky. */
    if (detailIdRef.current !== inv.id) {
      setDetailItems([]);
      setDetailEvents([]);
      setDetailRelated([]);
      setDetailStav("nacita");
      setOdkazFaktury(null);
    }
    detailIdRef.current = inv.id;
    setDetailSouhrn([]);
    if (inv.status !== "draft") void nactiOdkaz(inv.id);
    if (!inv.ticket_id) {
      void nactiZakazkyFaktury(inv.id).then((z) => {
        if (detailIdRef.current === inv.id) setDetailSouhrn(z);
      });
    }
    const vazba = inv.related_invoice_id ? `id.eq.${inv.related_invoice_id},related_invoice_id.eq.${inv.id}` : `related_invoice_id.eq.${inv.id}`;
    const [itemsRes, eventsRes, relatedRes] = await Promise.all([
      typedSupabase.from("invoice_items").select("*").eq("invoice_id", inv.id).order("sort_order"),
      typedSupabase.from("invoice_events").select("*").eq("invoice_id", inv.id).order("created_at", { ascending: false }),
      typedSupabase.from("invoices").select("*").or(vazba).is("deleted_at", null).order("created_at", { ascending: true }),
    ]);
    // Mezitím se otevřel jiný doklad – tahle odpověď už k němu nepatří.
    if (detailIdRef.current !== inv.id) return;
    /* Chyba čtení vypadá stejně jako „doklad nemá položky“ – a z toho pak
       plyne, že fakturu nejde vystavit („musí mít alespoň jednu položku“),
       nebo se u už vyúčtované zálohy znovu nabídne vyúčtování a vznikne
       druhý doklad. */
    if (itemsRes.error || eventsRes.error || relatedRes.error) {
      reportError({
        code: "invoices.detail_load_failed",
        error: itemsRes.error ?? eventsRes.error ?? relatedRes.error,
        userMessage: "Doklad se nepodařilo celý načíst. Zavřete ho a otevřete znovu, jinak by akce vycházely z neúplných dat.",
        source: "Invoices.openDetail",
      });
      setDetailStav((s) => (s === "hotovo" ? s : "chyba"));
      return;
    }
    setDetailItems(itemsRes.data || []);
    setDetailEvents(eventsRes.data || []);
    setDetailRelated(relatedRes.data || []);
    setDetailStav("hotovo");
  }, [nactiOdkaz]);

  const zrusitOdkaz = async (inv: Invoice) => {
    try {
      await zrusOdkazyFaktury(inv.id);
      showToast("Odkaz pro zákazníka je zrušený", "success");
      if (detailIdRef.current === inv.id) await openDetail(inv);
    } catch (e) {
      reportError({ code: "invoices.link_revoke_failed", error: e, userMessage: "Odkaz se nepodařilo zrušit. Zkuste to znovu.", source: "Invoices.zrusitOdkaz" });
    }
  };

  // Předvyplnění ze zakázky. Stejný prefill se zpracuje jen jednou – ve vývoji
  // React efekt spouští dvakrát a druhé otevření by smazalo rozepsané položky.
  const zpracovanyPrefillRef = useRef<Props["prefillFromTicket"] | null>(null);
  useEffect(() => {
    if (!prefillFromTicket || !activeServiceId) return;
    if (zpracovanyPrefillRef.current === prefillFromTicket) return;
    zpracovanyPrefillRef.current = prefillFromTicket;
    const prefill = prefillFromTicket;
    onPrefillConsumed?.();
    void (async () => {
      /* Zakázka může být na souhrnné faktuře – Zakázky ji znají jen přes
         invoices.ticket_id, takže nabízejí „Vystavit fakturu“. Místo druhé
         faktury se otevře ta, na které zakázka už je. Když dotaz selže
         (např. migrace ještě neproběhla), editor se otevře jako dřív
         a dvojí fakturu zastaví databáze. */
      let uz: Invoice | null = null;
      try {
        const hit = (await aktivniFakturyZakazek([prefill.ticketId])).get(prefill.ticketId);
        if (hit) {
          const { data } = await typedSupabase.from("invoices").select("*").eq("id", hit.invoiceId).maybeSingle();
          uz = data ?? null;
        }
      } catch (e) {
        if (!chybiTabulka(e)) reportSilent({ code: "invoices.prefill_check_failed", error: e, source: "Invoices.prefill" });
      }
      // Mezitím přišel jiný prefill – tenhle už neplatí.
      if (zpracovanyPrefillRef.current !== prefill) return;
      if (uz) {
        showToast(jeCisloKonceptu(uz.number) ? "Zakázka už má koncept faktury." : `Zakázka je už vyfakturovaná v dokladu ${uz.number}.`, "info");
        if (uz.status === "draft") await openEditInvoice(uz);
        else await openDetail(uz);
        return;
      }
      openNewInvoice(prefill);
    })();
    // openNewInvoice se mění s aktivním servisem; spouštět jen při novém prefillu.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefillFromTicket, activeServiceId]);

  // Otevření konkrétní faktury (např. ze zakázky „Přejít na fakturu“)
  useEffect(() => {
    if (!openInvoiceId || !onOpenInvoiceIdConsumed) return;
    let cancelled = false;
    (async () => {
      try {
        const { data: inv, error } = await typedSupabase.from("invoices").select("*").eq("id", openInvoiceId).single();
        /* Zrušený běh požadavek nespotřebuje: efekt se ruší i tehdy, když se
           během načítání změní openEditInvoice/openDetail (na studené stránce
           Faktury se dotáhne DPH servisu). Kdyby ho spotřeboval, nový běh by
           už neměl co otevřít a faktura by se tiše neotevřela. */
        if (cancelled) return;
        if (error || !inv) {
          onOpenInvoiceIdConsumed();
          return;
        }
        if (inv.status === "draft") await openEditInvoice(inv);
        else await openDetail(inv);
      } catch (e) {
        if (cancelled) return;
        reportSilent({ code: "invoices.open_by_id_failed", error: e, source: "Invoices.openInvoiceId" });
      }
      onOpenInvoiceIdConsumed();
    })();
    return () => {
      cancelled = true;
    };
  }, [openInvoiceId, onOpenInvoiceIdConsumed, openEditInvoice, openDetail]);

  // ─── Události ──────────────────────────────────────────────

  const logEvent = useCallback(
    async (invoiceId: string, type: string, payload: Record<string, unknown>) => {
      try {
        const { error } = await typedSupabase.from("invoice_events").insert({
          invoice_id: invoiceId,
          type,
          payload: payload as never,
          created_by: session?.user?.id || null,
        });
        if (error) throw error;
      } catch (e) {
        // Selhání nebrání práci, ale bez logu by chyběl záznam a nikdo by nevěděl, že se nezapisuje.
        reportSilent({ code: "invoices.log_event_failed", error: e, source: "Invoices.logEvent" });
      }
    },
    [session],
  );

  // ─── Uložení z editoru ─────────────────────────────────────

  /* Součty se počítají v měně dokladu: na celé jednotky se zaokrouhluje jen
     koruna. Faktura na 99,90 € se dřív vystavila na 100,00 €. */
  const editorTotals = useMemo(() => computeTotals(editorItems, editorInvoice.currency), [editorItems, editorInvoice.currency]);
  const editorDirty = snapshot(editorInvoice, editorItems) !== editorBaseline;

  /**
   * Uloží editor. `issue` navíc přepne koncept na „vystaveno“ – s přísnější
   * validací (odběratel a dodavatel jsou povinní).
   */
  const persistEditor = useCallback(
    async (issue: boolean) => {
      if (!activeServiceId || saving) return;
      // Dvojklik na Vystavit by jinak založil dva doklady – zámek hned, ještě před čekáním.
      setSaving(true);

      // Dodavatel se u nového dokladu dohledává na pozadí; kdo klikne Vystavit
      // dřív, než dorazí, dostal „Dodavatel je povinný“. Počká se na něj.
      let editorInvoice = editorInvoiceStav;
      if (!editorInvoice.supplier_name?.trim() && dodavatelNacitaniRef.current) {
        try {
          editorInvoice = { ...editorInvoice, ...(await dodavatelNacitaniRef.current) };
        } catch {
          /* validace níž řekne, co chybí */
        }
      }

      // DIČ a firma z karty zákazníka: kdo klikne dřív, než dorazí, vystavil by doklad bez nich.
      if (kartaNacitaniRef.current) {
        try {
          const doplneni = await kartaNacitaniRef.current;
          editorInvoice = { ...editorInvoice, ...doplneni(editorInvoice) };
        } catch {
          // Hlášku ukázalo samo čtení karty; ať se člověk podívá, než doklad firmě vystaví.
          if (editorInvoice.customer_ico) {
            setSaving(false);
            return;
          }
        }
      }

      // Doklad bez ručně vyplněného čísla dostane číslo z řady až při vystavení.
      const bezCisla = !editorInvoice.number?.trim();
      // Neplátce DPH nesmí vystavit doklad s daní – kdo ji na doklad uvede, musí ji odvést.
      const jeKoncept = (editorInvoice.status || "draft") === "draft";
      // Dobropis přebírá sazby původní faktury (mohla vzniknout, když dodavatel plátcem byl).
      if (jeKoncept && asKind(editorInvoice) !== "credit_note" && !platceDokladu(dph.vatPayer, getCachedFirma(activeServiceId, editorInvoice.firma_id)) && editorItems.some((it) => it.vat_rate > 0)) {
        showToast("Dodavatel není plátce DPH – položky musí mít sazbu 0 %.", "error");
        setSaving(false);
        return;
      }
      const validation = issue ? validateInvoiceForIssue : validateInvoiceForSave;
      const errors = validation(toValidationData(bezCisla ? { ...editorInvoice, number: "auto" } : editorInvoice), editorItems);
      if (errors.length > 0) {
        showToast(errors[0].message, "error");
        setSaving(false);
        return;
      }

      try {
        const kind = asKind(editorInvoice);
        // Nová souhrnná faktura: vazby na zakázky se zapíšou hned po založení dokladu.
        const novySouhrn = !editingId && editorSouhrn && !editorSouhrn.ulozeno && editorSouhrn.vazby.length > 0 ? editorSouhrn : null;
        if (novySouhrn) {
          // Kontrola dřív, než se vezme číslo z řady – zamítnutý pokus nesmí nechat díru.
          const kolize = await aktivniFakturyZakazek(novySouhrn.vazby.map((v) => v.ticket_id));
          const prvni = [...kolize.entries()][0];
          if (prvni) {
            const kod = novySouhrn.zakazky.find((z) => z.id === prvni[0])?.code ?? "";
            showToast(`Zakázka ${kod} je mezitím vyfakturovaná v dokladu ${prvni[1].number}. Zavřete fakturu a vyberte zakázky znovu.`, "error");
            return;
          }
        }
        // Každý druh má vlastní řadu (FV / ZF / DB), aby dobropisy nedělaly díry ve fakturách.
        // Každá firma (IČO) má vlastní řadu: FV, FVB, FVC…
        // Číslo z řady přidělí databáze až při vystavení; koncept nese zástupné.
        const cislo = bezCisla ? konceptCislo() : editorInvoice.number!.trim();
        const faktura: Partial<Invoice> = {
          ...editorInvoice,
          kind,
          number: cislo,
          variable_symbol: editorInvoice.variable_symbol?.trim() || (jeCisloKonceptu(cislo) ? null : invoiceNumberToVS(cislo, kind)),
          // Záloha není zdanitelné plnění – DUZP nemá.
          taxable_date: kind === "proforma" ? null : editorInvoice.taxable_date ?? null,
        };
        /* Starší koncept vystavený dnes: datum vystavení a splatnost se posunou
           na dnešek – jen když na datum v editoru nikdo nesáhl. */
        let posunuto = false;
        if (issue && editingId && (editorInvoice.status || "draft") === "draft") {
          let puvodniDatum: unknown;
          try { puvodniDatum = (JSON.parse(editorBaseline) as [Partial<Invoice>])[0]?.issue_date; } catch { puvodniDatum = undefined; }
          const nova = puvodniDatum === editorInvoice.issue_date ? dataPriVystaveni(editorInvoice, todayIso()) : null;
          if (nova) {
            faktura.issue_date = nova.issue_date;
            if (nova.due_date) faktura.due_date = nova.due_date;
            posunuto = true;
          }
        }

        // Číslo si lze přepsat ručně – dvě faktury se stejným číslem účetnictví nepřijme.
        const { data: stejne, error: kolizeErr } = await typedSupabase
          .from("invoices")
          .select("id")
          .eq("service_id", activeServiceId)
          .eq("number", cislo)
          .is("deleted_at", null)
          .limit(2);
        if (kolizeErr) throw kolizeErr;
        if ((stejne ?? []).some((r) => r.id !== editingId)) {
          showToast(`Doklad s číslem ${cislo} už existuje.`, "error");
          return;
        }

        const polozkyKUlozeni = editorItems.map(sKladnymMnozstvim);
        const totals = computeTotals(polozkyKUlozeni, faktura.currency);
        const wasDraft = (faktura.status || "draft") === "draft";
        const nextStatus = issue && wasDraft ? "issued" : faktura.status || "draft";
        // Sloupce kind a related_invoice_id přidává migrace 20260907150000; u běžné
        // faktury se výchozí hodnoty neposílají, aby uložení šlo i před jejím nasazením.
        const { id: _id, created_at: _c, updated_at: _u, deleted_at: _d, kind: _k, related_invoice_id: _r, ...rest } = faktura;
        const payload = {
          ...rest,
          ...(kind !== "invoice" ? { kind } : {}),
          ...(faktura.related_invoice_id ? { related_invoice_id: faktura.related_invoice_id } : {}),
          service_id: activeServiceId,
          /* Vystavení ve dvou krocích: doklad se uloží jako koncept, a teprve
             když má položky, přepne se na vystavený. Výpadek uprostřed tak
             nenechá vystavený doklad bez položek. */
          status: issue && wasDraft ? "draft" : nextStatus,
          subtotal: totals.subtotal,
          vat_amount: totals.vat_amount,
          total: totals.total_rounded,
          rounding: totals.rounding,
        };

        let invoiceId: string;
        if (editingId) {
          const { data: zmenene, error } = await typedSupabase.from("invoices").update(payload).eq("id", editingId).select("id");
          if (error) throw error;
          // Bez téhle kontroly by se k nezměněné hlavičce přepsaly položky a „uloženo“ by nebyla pravda.
          if (!zmenene?.length) throw new Error("nemáte k tomu oprávnění");
          invoiceId = editingId;
        } else {
          const { data, error } = await typedSupabase
            .from("invoices")
            .insert(payload as never)
            .select("id")
            .single();
          if (error) throw error;
          invoiceId = data!.id;
          /* Hned, ne až po uložení položek: kdyby zápis položek selhal
             a uživatel klikl na Uložit znovu, založil by se druhý doklad
             s dalším číslem z řady a v číslování by zůstala díra. */
          setEditingId(invoiceId);

          if (novySouhrn) {
            // Jedním dotazem – buď se zapíšou všechny vazby, nebo žádná.
            const { error: vazbyErr } = await typedSupabase.from("invoice_tickets").insert(
              novySouhrn.vazby.map((v) => ({ invoice_id: invoiceId, ticket_id: v.ticket_id, castka: v.castka, service_id: activeServiceId })),
            );
            if (vazbyErr) {
              /* Faktura bez vazeb by zakázky nekryla a šly by vyfakturovat
                 podruhé. Doklad se proto zahodí (zakázku mezitím vyfakturoval
                 někdo jiný – databáze řekne, ve kterém dokladu). */
              await typedSupabase.from("invoices").update({ deleted_at: new Date().toISOString() }).eq("id", invoiceId);
              setEditingId(null);
              throw new Error(vazbyErr.message);
            }
            setEditorSouhrn({ ...novySouhrn, ulozeno: true });
          }
        }

        const itemsPayload = polozkyKUlozeni.map((it, idx) => ({
          invoice_id: invoiceId,
          sort_order: idx,
          name: it.name,
          qty: it.qty,
          unit: it.unit,
          unit_price: it.unit_price,
          vat_rate: it.vat_rate,
          unit_price_gross: pocitaSeShora(it) ? it.unit_price_gross : null,
          /* Cena řádku ze společného výpočtu, ne z vlastní kopie vzorce.
             Holé `Math.round` posílá půlku k plus nekonečnu, takže dobropis
             na 0,5 h × 100,01 Kč uložil řádek −50,00 Kč, kdežto hlavička
             (computeTotals) měla −50,01 Kč. Doklad pak tiskl položky, které
             nesečetly svůj vlastní součet. */
          line_total: computeLine(it).line_total,
        }));
        await ulozPolozkyDokladu(typedSupabase, invoiceId, itemsPayload);
        // Po vystavení má doklad číslo z řady – přidělila ho databáze.
        let vystaveneCislo = cislo;
        if (issue && wasDraft) {
          const { data: vystavena, error: vystavErr } = await typedSupabase.from("invoices").update({ status: nextStatus }).eq("id", invoiceId).select("number").single();
          if (vystavErr) throw vystavErr;
          vystaveneCislo = vystavena?.number || cislo;
        }

        await logEvent(invoiceId, editingId ? "updated" : "created", {
          number: vystaveneCislo,
          total: totals.total_rounded,
          items_count: editorItems.length,
          ...(novySouhrn ? { souhrnna: true, zakazek: novySouhrn.vazby.length } : {}),
        });
        if (issue && wasDraft) {
          await logEvent(invoiceId, "status_changed", { from: "draft", to: "issued" });
        }

        showToast(issue && wasDraft ? vystavenoText(kind, vystaveneCislo) : editingId ? (kind === "credit_note" ? "Dobropis uložen" : `${KIND_LABELS[kind]} uložena`) : "Koncept uložen", "success");
        if (posunuto) showToast("Datum vystavení je dnešní, splatnost se posunula s ním.", "info");
        setEditorInvoice(faktura);
        setEditorBaseline(snapshot(faktura, editorItems));
        setView("list");
        await loadInvoices();

        // Po vystavení se otevře detail – odtud se tiskne a posílá.
        if (issue) {
          const { data: saved } = await typedSupabase.from("invoices").select("*").eq("id", invoiceId).single();
          if (saved) openDetail(saved);
        }
      } catch (err) {
        reportError({
          code: "invoices.save_failed",
          error: err,
          userMessage: "Fakturu se nepodařilo uložit: " + (textChyby(err)),
          source: "Invoices.persistEditor",
        });
      } finally {
        setSaving(false);
      }
    },
    [activeServiceId, saving, editorInvoiceStav, editorItems, editingId, editorSouhrn, logEvent, loadInvoices, openDetail, dph.vatPayer, editorBaseline],
  );

  const saveDraft = useCallback(() => persistEditor(false), [persistEditor]);
  const issueFromEditor = useCallback(() => persistEditor(true), [persistEditor]);

  /** Odchod z editoru; s neuloženými změnami se nejdřív zeptá. */
  const leaveEditor = useCallback(() => {
    novyDokladTokenRef.current++;
    dodavatelNacitaniRef.current = null;
    kartaNacitaniRef.current = null;
    if (!editorDirty) {
      setView("list");
      return;
    }
    setConfirm({
      title: "Neuložené změny",
      message: "Ve faktuře máte neuložené změny. Chcete odejít bez uložení?",
      confirmLabel: "Odejít bez uložení",
      variant: "danger",
      onConfirm: () => setView("list"),
    });
  }, [editorDirty]);

  // ─── Našeptávač odběratele ─────────────────────────────────

  const searchCustomers = useCallback(
    async (q: string): Promise<InvoiceCustomerMatch[]> => {
      if (!activeServiceId) return [];
      const safe = q.replace(/[,()*%\\]/g, " ").trim();
      if (safe.length < 2) return [];
      const digits = q.replace(/\D/g, "");
      const ors = [...podminkyHledani(["name", "company"], safe), `email.ilike.*${safe}*`, `phone.ilike.*${safe}*`, `ico.ilike.*${safe}*`];
      if (digits.length >= 3) {
        ors.push(`phone_norm.ilike.*${digits}*`);
        ors.push(`phone.ilike.*${digits}*`);
      }
      try {
        const { data, error } = await typedSupabase
          .from("customers")
          .select("id,name,phone,email,company,ico,dic,address_street,address_city,address_zip")
          .eq("service_id", activeServiceId)
          .or(ors.join(","))
          .order("name", { ascending: true })
          .limit(16);
        if (error) throw error;
        if (!data) return [];
        const fold = (v: string) => v.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
        const needle = fold(safe);
        const rank = (c: { name: string; company: string | null }) => {
          const name = fold(c.name || "");
          if (name.startsWith(needle)) return 0;
          if (name.split(/\s+/).some((w) => w.startsWith(needle))) return 1;
          if (fold(c.company || "").startsWith(needle)) return 2;
          return 3;
        };
        return [...data]
          .sort((a, b) => rank(a) - rank(b))
          .map((c) => ({
            id: c.id,
            name: c.name,
            phone: c.phone,
            email: c.email,
            company: c.company,
            city: c.address_city,
            ico: c.ico,
            dic: c.dic,
            address: [c.address_street, [c.address_zip, c.address_city].filter(Boolean).join(" ")].filter(Boolean).join(", "),
          }));
      } catch (e) {
        reportSilent({ code: "invoices.customer_search_failed", error: e, source: "Invoices.searchCustomers" });
        throw e;
      }
    },
    [activeServiceId],
  );

  // ─── Akce nad fakturou ─────────────────────────────────────

  const updateStatus = useCallback(
    async (inv: Invoice, newStatus: InvoiceStatus, extra: Partial<Invoice> = {}) => {
      try {
        const updates: Partial<Invoice> = { status: newStatus, ...extra };
        // Datum úhrady může přijít zvenku (úhrada z výpisu za minulý týden).
        if (newStatus === "paid" && !extra.paid_at) updates.paid_at = new Date().toISOString();
        if (newStatus === "sent") updates.sent_at = new Date().toISOString();
        // Starší koncept vystavený dnes nese dnešní datum vystavení (DUZP zůstává).
        if (inv.status === "draft" && newStatus !== "draft") {
          const nova = dataPriVystaveni(inv, todayIso());
          if (nova) {
            updates.issue_date = nova.issue_date;
            if (nova.due_date) updates.due_date = nova.due_date;
          }
        }
        const { data: poZmene, error } = await typedSupabase.from("invoices").update(updates).eq("id", inv.id).select("number, variable_symbol").maybeSingle();
        if (error) throw error;
        // Vystavením koncept dostane číslo z řady a variabilní symbol.
        if (poZmene) Object.assign(updates, { number: poZmene.number, variable_symbol: poZmene.variable_symbol });
        await logEvent(inv.id, "status_changed", { from: inv.status, to: newStatus, ...(newStatus === "paid" && updates.paid_at ? { paid_at: updates.paid_at } : {}) });
        showToast(`Stav změněn na: ${STATUS_LABELS[newStatus]}`, "success");
        loadInvoices();
        if (showDetail && detailInvoice?.id === inv.id) {
          openDetail({ ...inv, ...updates });
        }
      } catch (err) {
        reportError({
          code: "invoices.update_status_failed",
          error: err,
          userMessage: "Stav se nepodařilo změnit: " + (textChyby(err)),
          source: "Invoices.updateStatus",
        });
      }
    },
    [logEvent, loadInvoices, showDetail, detailInvoice, openDetail],
  );

  /** Označí víc faktur naráz jako zaplacené stejným způsobem a dnem. Do historie každé se zapíše totéž co po jedné. */
  const zaplatitVice = useCallback(
    async (doklady: Invoice[], zpusob: ZpusobPlatby, paidAt: string, hotovo: () => void) => {
      try {
        // Jen doklady, které na úhradu pořád čekají – co mezitím zaplatil nebo stornoval kolega, zůstane.
        const { data, error } = await typedSupabase
          .from("invoices")
          .update({ status: "paid", payment_method: zpusob, paid_at: paidAt })
          .in("id", doklady.map((d) => d.id))
          .in("status", ["issued", "sent", "overdue"])
          .select("id");
        if (error) throw error;
        const zmenene = new Set((data ?? []).map((r) => r.id));
        await Promise.all(doklady.filter((d) => zmenene.has(d.id)).map((d) => logEvent(d.id, "status_changed", { from: d.status, to: "paid", paid_at: paidAt })));
        const vynechano = doklady.length - zmenene.size;
        if (zmenene.size > 0) showToast(`Zaplaceno: ${pluralFaktury(zmenene.size)}`, "success");
        if (vynechano > 0) showToast(`Beze změny: ${pluralFaktury(vynechano)} – mezitím mají jiný stav, nebo k nim nemáte oprávnění.`, "error");
        hotovo();
        loadInvoices();
      } catch (err) {
        reportError({
          code: "invoices.bulk_paid_failed",
          error: err,
          userMessage: "Úhrady se nepodařilo zapsat: " + textChyby(err),
          source: "Invoices.zaplatitVice",
        });
      }
    },
    [logEvent, loadInvoices],
  );

  /**
   * Vrácení omylem zaznamenané úhrady. Smí ho každý, kdo smí úhradu zapsat
   * (stejná pravidla v databázi). Úhradu z Pokladny vrátit nejde – viz
   * vraceniUhrady(). Do historie se zapíše, kdo a kdy úhradu vrátil.
   */
  const vratitUhradu = useCallback(
    async (inv: Invoice, novyStav: InvoiceStatus) => {
      try {
        // Jen když je doklad pořád zaplacený – souběžná změna se nepřepíše.
        const { data, error } = await typedSupabase
          .from("invoices")
          .update({ status: novyStav, paid_at: null, payment_method: null })
          .eq("id", inv.id)
          .eq("status", "paid")
          .select("id");
        if (error) throw error;
        if ((data?.length ?? 0) === 0) throw new Error("doklad mezitím změnil stav, nebo k tomu nemáte oprávnění");
        await logEvent(inv.id, "payment_reverted", {
          from: "paid",
          to: novyStav,
          paid_at: inv.paid_at,
          payment_method: inv.payment_method,
          kdo: profile?.nickname || session?.user?.email || null,
        });
        showToast(`Úhrada ${inv.number} vrácena – doklad je znovu k úhradě`, "success");
        loadInvoices();
        if (showDetail && detailInvoice?.id === inv.id) openDetail({ ...inv, status: novyStav, paid_at: null, payment_method: null });
      } catch (err) {
        reportError({
          code: "invoices.revert_payment_failed",
          error: err,
          userMessage: "Úhradu se nepodařilo vrátit: " + textChyby(err),
          source: "Invoices.vratitUhradu",
        });
      }
    },
    [logEvent, loadInvoices, showDetail, detailInvoice, openDetail, profile?.nickname, session],
  );

  /** Vystavení z detailu – stejná validace jako v editoru. */
  const issueFromDetail = useCallback(
    (inv: Invoice) => {
      const errors = validateInvoiceForIssue(toValidationData(inv), detailItems);
      if (errors.length > 0) {
        showToast(errors[0].message, "error");
        return;
      }
      updateStatus(inv, "issued");
    },
    [detailItems, updateStatus],
  );

  const deleteInvoice = useCallback(
    async (inv: Invoice) => {
      try {
        const { data: smazane, error } = await typedSupabase.from("invoices").update({ deleted_at: new Date().toISOString() }).eq("id", inv.id).select("id");
        if (error) throw error;
        if (!smazane?.length) throw new Error("nemáte k tomu oprávnění");
        await logEvent(inv.id, "deleted", {});
        showToast("Koncept smazán", "success");
        loadInvoices();
        if (showDetail && detailInvoice?.id === inv.id) setShowDetail(false);
      } catch (err) {
        reportError({
          code: "invoices.delete_invoice_failed",
          error: err,
          userMessage: "Fakturu se nepodařilo smazat: " + (textChyby(err)),
          source: "Invoices.deleteInvoice",
        });
      }
    },
    [logEvent, loadInvoices, showDetail, detailInvoice],
  );

  /**
   * Založí koncept odvozený z jiného dokladu (duplikát, dobropis, vyúčtování
   * zálohy): hlavičku převezme, položky dostane od volajícího, součty spočítá znovu
   * a otevře editor. Číslo z řady daného druhu dostane až při vystavení.
   */
  const zalozOdvozenyDoklad = useCallback(
    async (
      zdroj: Invoice,
      kind: InvoiceKind,
      volby: {
        relatedInvoiceId: string | null;
        ticketId: string | null;
        notes: string | null;
        polozky: (puvodni: InvoiceItem[]) => InvoiceLineItem[];
        udalost: Record<string, unknown>;
        hlaska: (cislo: string) => string;
        chyba: { code: string; userMessage: string; source: string };
      },
    ) => {
      if (!activeServiceId) return;
      try {
        const number = konceptCislo();
        const today = todayIso();

        const { data: puvodni, error: itemsLoadErr } = await typedSupabase.from("invoice_items").select("*").eq("invoice_id", zdroj.id).order("sort_order");
        if (itemsLoadErr) throw itemsLoadErr;
        const polozky = volby.polozky(puvodni ?? []).map(sKladnymMnozstvim);
        const totals = computeTotals(polozky, zdroj.currency);

        const newInv = {
          ...hlavickaZDokladu(zdroj),
          service_id: activeServiceId,
          // Stejně jako v persistEditor: výchozí hodnoty nových sloupců se neposílají.
          ...(kind !== "invoice" ? { kind } : {}),
          ...(volby.relatedInvoiceId ? { related_invoice_id: volby.relatedInvoiceId } : {}),
          ticket_id: volby.ticketId,
          number,
          variable_symbol: null,
          status: "draft",
          issue_date: today,
          due_date: addDaysIso(today, splatnost),
          taxable_date: kind === "proforma" ? null : today,
          subtotal: totals.subtotal,
          vat_amount: totals.vat_amount,
          total: totals.total_rounded,
          rounding: totals.rounding,
          notes: volby.notes,
        };

        const { data: created, error } = await typedSupabase
          .from("invoices")
          .insert(newInv as never)
          .select("*")
          .single();
        if (error) throw error;

        if (polozky.length > 0) {
          const newItems = polozky.map((it, idx) => ({
            invoice_id: created!.id,
            sort_order: idx,
            name: it.name,
            qty: it.qty,
            unit: it.unit,
            unit_price: it.unit_price,
            vat_rate: it.vat_rate,
            unit_price_gross: pocitaSeShora(it) ? it.unit_price_gross : null,
            // Tentýž vzorec jako v hlavičce (computeTotals) – viz persistEditor.
            line_total: computeLine(it).line_total,
          }));
          const { error: itemsErr } = await typedSupabase.from("invoice_items").insert(newItems);
          if (itemsErr) {
            // Koncept bez položek by zůstal viset v seznamu s částkou – zahodí se.
            await typedSupabase.from("invoices").update({ deleted_at: new Date().toISOString() }).eq("id", created!.id);
            throw itemsErr;
          }
        }

        await logEvent(created!.id, "created", { ...volby.udalost, number });
        showToast(volby.hlaska(number), "success");
        loadInvoices();
        await openEditInvoice(created as Invoice);
      } catch (err) {
        reportError({
          ...volby.chyba,
          error: err,
          userMessage: volby.chyba.userMessage + ": " + (textChyby(err)),
        });
      }
    },
    [activeServiceId, logEvent, loadInvoices, openEditInvoice, splatnost],
  );

  /** Vytvoří koncept se stejným obsahem a otevře ho v editoru. */
  const duplicateInvoice = useCallback(
    (inv: Invoice) =>
      zalozOdvozenyDoklad(inv, asKind(inv), {
        relatedInvoiceId: null,
        ticketId: null,
        notes: inv.notes,
        polozky: (p) => p.map(radekZPolozky),
        udalost: { duplicated_from: inv.id },
        hlaska: () => "Vytvořen koncept",
        chyba: { code: "invoices.duplicate_failed", userMessage: "Fakturu se nepodařilo duplikovat", source: "Invoices.duplicateInvoice" },
      }),
    [zalozOdvozenyDoklad],
  );

  /** Dobropis k vystavené či zaplacené faktuře: stejné položky se zápornou cenou. */
  const vystavitDobropis = useCallback(
    (inv: Invoice, vratka?: number) =>
      zalozOdvozenyDoklad(inv, "credit_note", {
        relatedInvoiceId: inv.id,
        // Zakázku dobropis nenese – v Zakázkách by se pak nabízel jako „faktura zakázky“.
        ticketId: null,
        notes: `Dobropis k faktuře ${inv.number} ze dne ${formatDate(inv.issue_date)}`,
        // Částečná vratka z Pokladny: jen vrácená částka, rozdělená podle sazeb faktury.
        polozky: (p) => {
          const rozpis = computeTotals(p.map(radekZPolozky), inv.currency).vat_breakdown;
          const celkem = rozpis.reduce((s, r) => s + r.base + r.vat, 0);
          if (vratka !== undefined && vratka > 0 && vratka < celkem - 0.005) return radkyCastecneVratky(rozpis, vratka, inv.number);
          return p.map((it) => ({ ...radekZPolozky(it), unit_price: -it.unit_price, ...(it.unit_price_gross != null ? { unit_price_gross: -it.unit_price_gross } : {}) }));
        },
        udalost: { credit_note_for: inv.id, credit_note_for_number: inv.number, ...(vratka !== undefined ? { vratka_z_pokladny: vratka } : {}) },
        hlaska: () => "Vytvořen koncept dobropisu",
        chyba: { code: "invoices.credit_note_failed", userMessage: "Dobropis se nepodařilo vytvořit", source: "Invoices.vystavitDobropis" },
      }),
    [zalozOdvozenyDoklad],
  );

  // Vratka v Pokladně → koncept dobropisu k faktuře.
  useEffect(() => {
    if (!dobropisKFakture || !onDobropisKFaktureConsumed) return;
    let zruseno = false;
    (async () => {
      const { data: inv, error } = await typedSupabase.from("invoices").select("*").eq("id", dobropisKFakture.invoiceId).single();
      if (zruseno) return;
      onDobropisKFaktureConsumed();
      if (error || !inv) {
        showToast("Fakturu k vratce se nepodařilo načíst, dobropis vystavte z detailu faktury.", "error");
        return;
      }
      await vystavitDobropis(inv, dobropisKFakture.castka);
    })();
    return () => {
      zruseno = true;
    };
  }, [dobropisKFakture, onDobropisKFaktureConsumed, vystavitDobropis]);

  /**
   * Vyúčtování zaplacené zálohy: běžná faktura se stejnými položkami a odečtem
   * zálohy. Odečet jde po sazbách DPH (základ se zápornou cenou), aby se
   * odečetla i daň – jeden řádek se sazbou 0 by DPH nechal v plné výši.
   */
  const vyuctovatZalohu = useCallback(
    (zaloha: Invoice) =>
      zalozOdvozenyDoklad(zaloha, "invoice", {
        relatedInvoiceId: zaloha.id,
        ticketId: zaloha.ticket_id,
        notes: `Vyúčtování zálohové faktury ${zaloha.number}`,
        polozky: (p) => {
          const kopie = p.map(radekZPolozky);
          const rozpis = computeTotals(kopie, zaloha.currency).vat_breakdown;
          const uhrazeno = formatDate(zaloha.paid_at) || formatDate(zaloha.issue_date);
          const odecty: InvoiceLineItem[] = rozpis.map((r) => ({
            name: `Uhrazená záloha ${zaloha.number} ze dne ${uhrazeno}${rozpis.length > 1 ? ` (základ DPH ${r.rate} %)` : ""}`,
            qty: 1,
            unit: "ks",
            unit_price: -r.base,
            vat_rate: r.rate,
          }));
          return [...kopie, ...odecty];
        },
        udalost: { settles_proforma: zaloha.id, settles_proforma_number: zaloha.number },
        hlaska: () => "Vytvořen koncept vyúčtovací faktury",
        chyba: { code: "invoices.settle_proforma_failed", userMessage: "Vyúčtování zálohy se nepodařilo vytvořit", source: "Invoices.vyuctovatZalohu" },
      }),
    [zalozOdvozenyDoklad],
  );

  // ─── Tisk, PDF, náhled ─────────────────────────────────────

  /** Data dokladu pro tisk – položky a číslo souvisejícího dokladu (u dobropisu původní faktura). */
  const dataProTisk = useCallback(
    (inv: Invoice) => dataFakturyProTisk(inv, activeServiceId, dph.vatPayer),
    [activeServiceId, dph.vatPayer],
  );

  const handlePrint = useCallback(
    async (inv: Invoice) => {
      if (isWeb()) {
        try {
          await printDocumentInBrowser("faktura", activeServiceId, await dataProTisk(inv));
        } catch (err) {
          reportError({
            code: "invoices.handle_print_failed",
            error: err,
            userMessage: "Chyba tisku: " + (textChyby(err)),
            source: "Invoices.handlePrint",
          });
        }
        return;
      }
      const running = await zajistiJobiDocs();
      if (!running) {
        reportError({
          code: "invoices.running_failed",
          error: undefined,
          userMessage: "JobiDocs se nepodařilo spustit. Otevřete JobiDocs pro tisk.",
          source: "Invoices.running",
        });
        return;
      }
      try {
        const result = await printDocument("faktura", activeServiceId!, await dataProTisk(inv));
        if (result.ok) {
          showToast("Tisk odeslán", "success");
        } else {
          reportError({
            code: "invoices.print_failed",
            error: result.error,
            userMessage: "Chyba tisku: " + formatJobiDocsErrorForUser(result.error),
            source: "Invoices.printOrExport",
          });
        }
      } catch (err) {
        reportError({
          code: "invoices.result_failed",
          error: err,
          userMessage: "Chyba tisku: " + (textChyby(err)),
          source: "Invoices.printOrExport",
        });
      }
    },
    [activeServiceId, dataProTisk],
  );

  const handleExport = useCallback(
    async (inv: Invoice) => {
      if (isWeb()) {
        try {
          const data = await dataProTisk(inv);
          // Nejdřív PDF ze serveru (rovnou se stáhne); bez něj tiskový dialog.
          if (activeServiceId) {
            const v = await stahnoutDokumentJakoPdf("faktura", activeServiceId, data);
            if (v.stav === "hotovo") {
              showToast(`PDF uložen: ${v.nazev}`, "success");
              return;
            }
            if (v.duvod) showToast(`PDF ze serveru se nepovedlo (${v.duvod}), otevírám tiskový dialog.`, "info");
          }
          showToast("V tiskovém dialogu zvolte cíl „Uložit jako PDF“.", "info");
          await printDocumentInBrowser("faktura", activeServiceId, data);
        } catch (err) {
          reportError({
            code: "invoices.handle_export_failed",
            error: err,
            userMessage: "Chyba exportu: " + (textChyby(err)),
            source: "Invoices.handleExport",
          });
        }
        return;
      }
      const running = await zajistiJobiDocs();
      if (!running) {
        reportError({
          code: "invoices.running_failed",
          error: undefined,
          userMessage: "JobiDocs se nepodařilo spustit. Otevřete JobiDocs pro export PDF.",
          source: "Invoices.running",
        });
        return;
      }
      try {
        const filename = `${KIND_FILENAME[asKind(inv)]}_${inv.number.replace(/[^a-zA-Z0-9-]/g, "_")}.pdf`;
        // Doklady se exportují po dávkách, proto bez dialogu – ale musí být
        // vidět KAM. Dřív se při selhání psalo do /tmp a hlásilo se „PDF
        // uložen“; soubor nikdo nenašel a systém ho po čase smazal.
        const { desktopDir, downloadDir } = await import("@tauri-apps/api/path");
        const targetPath = spojCestu(await vychoziSlozkaProExport({ downloadDir, desktopDir }), filename);
        const result = await exportDocument("faktura", activeServiceId!, await dataProTisk(inv), targetPath);
        if (result.ok) {
          showToast(`PDF uložen: ${targetPath}`, "success");
        } else {
          reportError({
            code: "invoices.export_failed",
            error: result.error,
            userMessage: "Chyba exportu: " + formatJobiDocsErrorForUser(result.error),
            source: "Invoices.printOrExport",
          });
        }
      } catch (err) {
        reportError({
          code: "invoices.result_failed",
          error: err,
          userMessage: "Chyba exportu: " + (textChyby(err)),
          source: "Invoices.printOrExport",
        });
      }
    },
    [activeServiceId, dataProTisk],
  );

  const showPreview = useCallback((url: string) => {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    setPreviewUrl(url);
  }, []);

  const closePreview = useCallback(() => {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    setPreviewUrl(null);
  }, []);

  const handlePreview = useCallback(
    async (inv: Invoice) => {
      if (isWeb()) {
        try {
          const url = await buildDocumentPreviewUrlForWeb("faktura", activeServiceId, await dataProTisk(inv));
          showPreview(url);
        } catch (err) {
          reportError({
            code: "invoices.url_failed",
            error: err,
            userMessage: "Chyba náhledu: " + (textChyby(err)),
            source: "Invoices.previewInvoice",
          });
        }
        return;
      }
      const running = await zajistiJobiDocs();
      if (!running) {
        reportError({
          code: "invoices.running_failed",
          error: undefined,
          userMessage: "JobiDocs se nepodařilo spustit. Otevřete JobiDocs pro náhled.",
          source: "Invoices.running",
        });
        return;
      }
      try {
        const result = await renderPdf("faktura", activeServiceId!, await dataProTisk(inv));
        if (result.ok && result.data) {
          const blob = new Blob([result.data], { type: "application/pdf" });
          showPreview(URL.createObjectURL(blob));
        } else {
          reportError({
            code: "invoices.preview_failed",
            error: result.error,
            userMessage: "Chyba náhledu: " + formatJobiDocsErrorForUser(result.error),
            source: "Invoices.previewInvoice",
          });
        }
      } catch (err) {
        reportError({
          code: "invoices.url_failed",
          error: err,
          userMessage: "Chyba náhledu: " + (textChyby(err)),
          source: "Invoices.previewInvoice",
        });
      }
    },
    [activeServiceId, dataProTisk, showPreview],
  );

  // ─── E-mail ────────────────────────────────────────────────

  const openSendModal = useCallback(
    (inv: Invoice) => {
      setSendEmail(inv.customer_email || "");
      setSendJinaAdresa(false);
      setDetailInvoice(inv);
      setSendModalOpen(true);
    },
    [],
  );

  /**
   * PDF faktury do přílohy e-mailu – stejná šablona jako tisk. Server
   * (document-pdf), na desktopu záložně spuštěný JobiDocs. Bez PDF vrací důvod.
   */
  const pdfFakturyProEmail = useCallback(async (inv: Invoice): Promise<{ base64: string | null; duvod?: string }> => {
    if (!activeServiceId) return { base64: null, duvod: "Není vybraný servis" };
    try {
      const data = await dataProTisk(inv);
      const v = await pdfDokumentuNaServeru("faktura", activeServiceId, data);
      if (v.ok) return { base64: await blobNaBase64(v.pdf) };
      if (!isWeb() && (await isJobiDocsRunning())) {
        const r = await renderPdf("faktura", activeServiceId, data);
        if (r.ok && r.data) return { base64: await blobNaBase64(new Blob([r.data], { type: "application/pdf" })) };
      }
      return { base64: null, duvod: v.duvod };
    } catch (e) {
      return { base64: null, duvod: textChyby(e) };
    }
  }, [activeServiceId, dataProTisk]);

  const handleSendEmail = useCallback(async () => {
    if (!detailInvoice || !supabase || sending) return;
    setSending(true);
    try {
      const pdf = await pdfFakturyProEmail(detailInvoice);
      if (!pdf.base64 && !await zeptejSe(`PDF faktury se nepodařilo vytvořit${pdf.duvod ? ` (${pdf.duvod})` : ""}. Odeslat e-mail bez přílohy?`)) return;
      const { data: sessionData } = await supabase.auth.getSession();
      const accessToken = sessionData?.session?.access_token;
      const { data, error } = await supabase.functions.invoke("invoice-send-email", {
        ...(accessToken ? { headers: { Authorization: `Bearer ${accessToken}` } } : {}),
        body: {
          invoice_id: detailInvoice.id,
          recipient: sendEmail.trim(),
          // Předmět a text skládá server ze šablony; klient posílá jen,
          // jestli obsluha potvrdila jinou adresu než zákazníkovu.
          jina_adresa: jinaNezZakaznik(sendEmail, detailInvoice.customer_email) && sendJinaAdresa,
          service_id: activeServiceId,
          ...(pdf.base64 ? { pdf_base64: pdf.base64 } : {}),
        },
      });
      if (error) throw await chybaFunkce(error, "E-mail se nepodařilo odeslat, zkuste to prosím znovu.");
      const fnError = (data as { error?: string } | null)?.error;
      if (fnError) throw new Error(fnError);
      if ((data as { priloha?: boolean } | null)?.priloha === false) showToast("Faktura odeslána e-mailem, ale bez PDF přílohy", "info");
      else showToast("Faktura odeslána e-mailem", "success");
      setSendModalOpen(false);
      await logEvent(detailInvoice.id, "sent", { recipient: sendEmail.trim() });
      if (detailInvoice.status === "issued") {
        await updateStatus(detailInvoice, "sent");
      } else {
        loadInvoices();
        if (showDetail) openDetail(detailInvoice);
      }
    } catch (err) {
      reportError({
        code: "invoices.send_email_failed",
        error: err,
        userMessage: "Chyba odesílání: " + (textChyby(err)),
        source: "Invoices.handleSendEmail",
      });
    } finally {
      setSending(false);
    }
  }, [detailInvoice, sending, sendEmail, sendJinaAdresa, activeServiceId, logEvent, updateStatus, loadInvoices, showDetail, openDetail, pdfFakturyProEmail]);

  // ─── Souhrnná faktura ──────────────────────────────────────

  const dphSouhrnu = useMemo(() => ({ sazba: sazbaNoveVPolozky, cenySDph: dph.pricesIncludeVat }), [sazbaNoveVPolozky, dph.pricesIncludeVat]);

  /**
   * Dialog vrátí zákazníka, položky a vazby – editor se otevře rovnou
   * z obsluhy kliknutí, ne efektem, takže ho StrictMode nespustí dvakrát.
   * Stejný prefill (dvojklik na Vytvořit) se navíc zpracuje jen jednou,
   * jinak by druhé otevření smazalo, co už člověk v editoru změnil.
   */
  const zpracovanySouhrnRef = useRef<SouhrnnaFakturaPrefill | null>(null);
  const otevritSouhrnnou = useCallback(
    (p: SouhrnnaFakturaPrefill) => {
      if (zpracovanySouhrnRef.current === p) return;
      zpracovanySouhrnRef.current = p;
      setSouhrnnaOpen(false);
      const z = p.zakaznik;
      openNewInvoice(
        {
          customerId: z.id,
          // Odběratelem je firma, ne kontaktní osoba.
          customerName: z.company || z.name,
          customerEmail: z.email || undefined,
          customerPhone: z.phone || undefined,
          customerIco: z.ico || undefined,
          customerDic: z.dic || undefined,
          customerAddress: z.address || undefined,
          branchId: p.branchId,
          firmaId: p.firmaId,
          items: p.polozky,
          plneni: p.konecObdobi,
        },
        { vazby: p.vazby, zakazky: p.zakazky, ulozeno: false, poznamka: p.poznamka },
      );
    },
    [openNewInvoice],
  );

  // ─── Seznam a export ───────────────────────────────────────

  /** Faktury vybrané pobočky (doklady bez pobočky patří všem). Seznam i uzávěrka počítají ze stejných. */
  const viditelne = useMemo(
    () => (activeBranchId ? invoices.filter((i) => !i.branch_id || i.branch_id === activeBranchId) : invoices),
    [invoices, activeBranchId],
  );

  /**
   * Export pro účetní: CSV dokladů podle aktuálního filtru. Bere jen to, co
   * je v seznamu – tedy jen doklady, které uživatel smí vidět (RLS) a které
   * patří vybrané pobočce. Koncepty vynechá exportCsv.
   */
  const exportProUcetni = useCallback(
    (doklady: Invoice[]) => {
      const cisla = new Map(invoices.map((i) => [i.id, i.number]));
      const { csv, pocet } = exportCsv(doklady, cisla);
      if (pocet === 0) {
        showToast("Ve výběru nejsou žádné vystavené doklady (koncepty se nevyvážejí).", "info");
        return;
      }
      stahnoutSoubor(new Blob([csv], { type: "text/csv;charset=utf-8" }), nazevExportu(filtr.obdobi, todayIso()), "text/csv");
      showToast(`Export pro účetní: ${pocet} ${pocet === 1 ? "doklad" : pocet < 5 ? "doklady" : "dokladů"}`, "success");
    },
    [invoices, filtr.obdobi],
  );

  /**
   * Další exporty pro účetní (položky, rozpis DPH, Pohoda XML). Položky se
   * dotáhnou po dávkách dokladů a po stránkách – jeden dotaz vrátí nejvýš
   * tisíc řádků a zbytek by tiše chyběl.
   */
  const exportDalsi = useCallback(
    async (druh: "polozky" | "dph" | "pohoda", doklady: Invoice[]) => {
      if (!activeServiceId) return;
      const vystavene = doklady.filter((d) => d.status !== "draft");
      if (vystavene.length === 0) {
        showToast("Ve výběru nejsou žádné vystavené doklady (koncepty se nevyvážejí).", "info");
        return;
      }
      try {
        const polozky: PolozkyDokladu = new Map();
        const ids = vystavene.map((d) => d.id);
        for (let od = 0; od < ids.length; od += 100) {
          const davka = ids.slice(od, od + 100);
          const { data, error } = await fetchAllPages<Pick<InvoiceItem, "invoice_id" | "name" | "qty" | "unit" | "unit_price" | "vat_rate" | "sort_order">>((from, to) =>
            typedSupabase
              .from("invoice_items")
              .select("invoice_id, name, qty, unit, unit_price, vat_rate, sort_order, unit_price_gross")
              .in("invoice_id", davka)
              .order("invoice_id")
              .order("sort_order")
              .order("id")
              .range(from, to),
          );
          if (error) throw error;
          for (const p of data) {
            const seznam = polozky.get(p.invoice_id) ?? [];
            seznam.push(p);
            polozky.set(p.invoice_id, seznam);
          }
        }
        const dnes = todayIso();
        const slovo = (n: number) => (n === 1 ? "doklad" : n < 5 ? "doklady" : "dokladů");
        if (druh === "pohoda") {
          const cisla = new Map(invoices.map((i) => [i.id, i.number]));
          const firma = (d: Invoice) => getCachedFirma(activeServiceId, d.firma_id);
          // Dávka patří jedné účetní jednotce – podle dodavatele prvního dokladu.
          const ico = (vystavene.find((d) => d.status !== "cancelled") ?? vystavene[0]).supplier_ico || "";
          const jine = vystavene.filter((d) => (d.supplier_ico || "") !== ico).length;
          if (jine > 0) {
            showToast("Ve výběru jsou doklady víc firem. Vyfiltrujte jednu firmu – Pohoda bere dávku pro jedno IČO.", "error");
            return;
          }
          const v = pohodaXml(vystavene, polozky, {
            icoDodavatele: ico,
            platce: (d) => (typeof d.supplier_vat_payer === "boolean" ? d.supplier_vat_payer : platceDokladu(dph.vatPayer, firma(d))),
            cislaSouvisejicich: cisla,
            idDavky: `jobi-${dnes}-${Date.now().toString(36)}`,
          });
          if (v.pocet === 0) {
            showToast("Ve výběru není žádný doklad pro Pohodu (koncepty a stornované doklady se nevyvážejí).", "info");
            return;
          }
          stahnoutSoubor(new Blob([v.xml], { type: "application/xml;charset=utf-8" }), nazevSouboru("pohoda", dnes), "application/xml");
          const poznamky = [
            v.vynechano.stornovane ? `vynecháno stornovaných: ${v.vynechano.stornovane} – storno udělejte v Pohodě ručně` : "",
            v.ciziMena ? `v cizí měně: ${v.ciziMena} – kurz doplní Pohoda, zkontrolujte ho` : "",
          ].filter(Boolean);
          showToast(`Pohoda XML: ${v.pocet} ${slovo(v.pocet)}${poznamky.length ? ` (${poznamky.join("; ")})` : ""}`, "success");
          return;
        }
        const { csv, pocet } = druh === "polozky" ? csvPolozky(vystavene, polozky) : csvRozpisDph(vystavene, polozky);
        stahnoutSoubor(new Blob([csv], { type: "text/csv;charset=utf-8" }), nazevSouboru(druh, dnes), "text/csv");
        showToast(`${druh === "polozky" ? "CSV s položkami" : "CSV s rozpisem DPH"}: ${pocet} ${slovo(pocet)}`, "success");
      } catch (err) {
        reportError({
          code: "invoices.export_ucetni_failed",
          error: err,
          userMessage: "Export se nepodařil: " + textChyby(err),
          source: "Invoices.exportDalsi",
        });
      }
    },
    [activeServiceId, invoices, dph.vatPayer],
  );

  // ─── Vykreslení ────────────────────────────────────────────

  if (!activeServiceId) {
    return (
      <div style={{ padding: "var(--space-8)", textAlign: "center", color: "var(--muted)", fontSize: "var(--text-base)" }}>
        Vyberte servis pro zobrazení faktur.
      </div>
    );
  }

  const confirmDialog = (
    <ConfirmDialog
      open={!!confirm}
      title={confirm?.title || "Potvrzení"}
      message={confirm?.message || ""}
      confirmLabel={confirm?.confirmLabel}
      onConfirm={() => {
        confirm?.onConfirm();
        setConfirm(null);
      }}
      onCancel={() => setConfirm(null)}
      variant={confirm?.variant || "danger"}
    />
  );

  if (view === "editor") {
    /** Plátcovství dodavatele dokladu v editoru (servis i firma dokladu). */
    const platceEditoru = platceDokladu(dph.vatPayer, getCachedFirma(activeServiceId, editorInvoice.firma_id));
    return (
      <>
        <InvoiceEditor
          vatRate={platceEditoru ? dph.defaultVatRate : 0}
          platceDph={platceEditoru}
          invoice={editorInvoice}
          setInvoice={setEditorInvoice}
          items={editorItems}
          setItems={setEditorItems}
          totals={editorTotals}
          saving={saving}
          isNew={!editingId}
          dirty={editorDirty}
          searchCustomers={searchCustomers}
          onSave={saveDraft}
          onIssue={issueFromEditor}
          onCancel={leaveEditor}
          souhrn={editorSouhrn}
          vyberFirmy={firmy.length > 0 && !editorInvoice.number?.trim() ? (
            <VyberFirmy
              firmy={firmy}
              hodnota={editorInvoice.firma_id}
              nazevHlavni={safeLoadCompanyData().name}
              ariaLabel="Firma faktury"
              onZmena={(firmaId) => {
                const cdNova = companyDataForFirma(companyDataForBranch(safeLoadCompanyData(), getCachedBranch(activeServiceId, editorInvoice.branch_id)), getCachedFirma(activeServiceId, firmaId));
                setEditorInvoice({ ...editorInvoice, firma_id: firmaId, ...dodavatelZFirmy(cdNova) });
                // Jiné plátcovství firmy: sazby (a ceny s DPH) položek se přepočtou.
                const platceNove = platceDokladu(dph.vatPayer, getCachedFirma(activeServiceId, firmaId));
                if (platceNove !== platceEditoru) {
                  const prepoctene = polozkyPodlePlatcovstvi(editorItems, platceNove, dph);
                  if (prepoctene.some((it, i) => it !== editorItems[i])) {
                    setEditorItems(prepoctene);
                    showToast(platceNove ? "Firma je plátce DPH – položkám jsem nastavil sazbu, zkontrolujte ceny." : "Firma není plátce DPH – položky mají sazbu 0 %, zkontrolujte ceny.", "info");
                  }
                }
              }}
            />
          ) : undefined}
        />
        {confirmDialog}
      </>
    );
  }

  return (
    <>
      <ZpusobPlatbyDialog
        open={!!platbaDialog}
        cislo={platbaDialog?.number ?? ""}
        dueDate={platbaDialog?.due_date ?? null}
        onVybrat={(z, paidAt) => {
          const inv = platbaDialog;
          setPlatbaDialog(null);
          if (inv) void updateStatus(inv, "paid", { payment_method: z, paid_at: paidAt });
        }}
        onZrusit={() => setPlatbaDialog(null)}
      />
      <ZpusobPlatbyDialog
        open={!!platbaVice}
        cislo=""
        nadpis={platbaVice ? `Jak zákazníci zaplatili? (${pluralFaktury(platbaVice.doklady.length)})` : undefined}
        onVybrat={(z, paidAt) => {
          const v = platbaVice;
          setPlatbaVice(null);
          if (v) void zaplatitVice(v.doklady, z, paidAt, v.hotovo);
        }}
        onZrusit={() => setPlatbaVice(null)}
      />
      <UzaverkaDialog open={uzaverkaOpen} onClose={() => setUzaverkaOpen(false)} invoices={viditelne} />
      <SouhrnnaFakturaDialog
        open={souhrnnaOpen}
        activeServiceId={activeServiceId}
        dph={dphSouhrnu}
        searchCustomers={searchCustomers}
        onClose={() => setSouhrnnaOpen(false)}
        onVytvorit={otevritSouhrnnou}
      />
      <InvoiceList
        jenCteni={jenCteni}
        onUzaverka={() => setUzaverkaOpen(true)}
        onSouhrnna={jenCteni ? undefined : () => setSouhrnnaOpen(true)}
        invoices={viditelne}
        loading={loading}
        nenacteno={nenacteno}
        onZnovu={() => void loadInvoices()}
        filtr={filtr}
        onFiltr={setFiltr}
        razeni={razeni}
        onRazeni={setRazeni}
        firmy={firmy.map((f) => ({ id: f.id, nazev: f.ico ? `${f.nazev} (IČO ${f.ico})` : f.nazev }))}
        nazevHlavniFirmy={safeLoadCompanyData().name || undefined}
        vybranaId={showDetail ? detailInvoice?.id : null}
        onExport={exportProUcetni}
        onExportDalsi={(druh, doklady) => void exportDalsi(druh, doklady)}
        onNew={() => openNewInvoice()}
        onOpen={openDetail}
        onPoradi={setPoradiDokladu}
        onZaplacene={jenCteni ? undefined : (doklady, hotovo) => { setShowDetail(false); setPlatbaVice({ doklady, hotovo }); }}
        upozorneni={<AutoFakturyLista activeServiceId={activeServiceId} invoices={invoices} obnova={invoices.length} onOpen={openDetail} onOpenTicket={onOpenTicket} />}
      />

      {showDetail && detailInvoice && (
        <InvoiceDetail
          jenCteni={jenCteni}
          smsEnabled={smsEnabled}
          odkaz={odkazFaktury}
          onOdkazOdeslan={() => void openDetail(detailInvoice)}
          onZrusitOdkaz={() =>
            setConfirm({
              title: "Zrušit odkaz pro zákazníka",
              message: `Odkaz na doklad ${detailInvoice.number} z dřívějších SMS přestane fungovat. Zákazníkovi pak můžete poslat nový.`,
              confirmLabel: "Zrušit odkaz",
              variant: "danger",
              onConfirm: () => void zrusitOdkaz(detailInvoice),
            })
          }
          invoice={detailInvoice}
          items={detailItems}
          stavNacteni={detailStav}
          events={detailEvents}
          related={detailRelated}
          navigace={(() => {
            const s = sousedniZaznam(poradiDokladu.map((d) => d.id), detailInvoice.id);
            const jdi = (id: string | null) => { const d = id ? poradiDokladu.find((x) => x.id === id) : null; return d ? () => void openDetail(d) : undefined; };
            return { pozice: s.pozice, celkem: poradiDokladu.length, onPredchozi: jdi(s.predchozi), onDalsi: jdi(s.dalsi) };
          })()}
          onOpenRelated={(r) => void openDetail(r)}
          onVystavitDobropis={() => vystavitDobropis(detailInvoice)}
          onVyuctovatZalohu={() => vyuctovatZalohu(detailInvoice)}
          onClose={() => setShowDetail(false)}
          onEdit={() => openEditInvoice(detailInvoice)}
          onPrint={() => handlePrint(detailInvoice)}
          onExport={() => handleExport(detailInvoice)}
          onPreview={() => handlePreview(detailInvoice)}
          onSend={() => openSendModal(detailInvoice)}
          onIssue={() => issueFromDetail(detailInvoice)}
          onMarkPaid={() => setPlatbaDialog(detailInvoice)}
          onDuplicate={() => duplicateInvoice(detailInvoice)}
          onVratitUhradu={() => {
            const v = vraceniUhrady(detailInvoice, detailEvents, todayIso());
            if (!v.lze) {
              showToast(v.duvod, "info");
              return;
            }
            const zapsano = formatDate(detailInvoice.paid_at);
            setConfirm({
              title: `Vrátit úhradu ${detailInvoice.number}`,
              message: `Úhrada ze dne ${zapsano || "?"} se zruší a doklad bude znovu ve stavu „${STATUS_LABELS[v.novyStav]}“. Z denní uzávěrky toho dne zmizí. V historii dokladu zůstane záznam, kdo a kdy úhradu vrátil.`,
              confirmLabel: "Vrátit úhradu",
              variant: "danger",
              onConfirm: () => void vratitUhradu(detailInvoice, v.novyStav),
            });
          }}
          exportProviders={exportProviders}
          exporting={exporting}
          onExportTo={(p) => void exportTo(detailInvoice, p)}
          souhrnZakazky={detailInvoice.ticket_id ? [] : detailSouhrn}
          onOpenZakazka={
            onOpenTicket
              ? (ticketId) => {
                  setShowDetail(false);
                  onOpenTicket(ticketId);
                }
              : undefined
          }
          onCancelInvoice={() =>
            setConfirm({
              title: `Stornovat ${KIND_ACCUSATIVE[asKind(detailInvoice)]}`,
              message: `Doklad ${detailInvoice.number} bude označen jako stornovaný. Tuto akci nelze vrátit.`,
              confirmLabel: "Stornovat",
              variant: "danger",
              onConfirm: () => updateStatus(detailInvoice, "cancelled"),
            })
          }
          onDelete={() =>
            setConfirm({
              title: "Smazat koncept",
              message: jeCisloKonceptu(detailInvoice.number) ? "Opravdu chcete smazat tento koncept?" : `Opravdu chcete smazat koncept ${detailInvoice.number}?`,
              confirmLabel: "Smazat",
              variant: "danger",
              onConfirm: () => deleteInvoice(detailInvoice),
            })
          }
          onOpenTicket={
            detailInvoice.ticket_id && onOpenTicket
              ? () => {
                  setShowDetail(false);
                  onOpenTicket(detailInvoice.ticket_id!);
                }
              : undefined
          }
        />
      )}

      {/* Odeslání e-mailem. Portál do body: <main> má transform kvůli plynulému
          posouvání, což z něj dělá vztažný rámec pro position: fixed. */}
      {sendModalOpen &&
        createPortal(
          <div
            style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 9999, padding: "var(--space-3)" }}
            onClick={() => !sending && setSendModalOpen(false)}
          >
            <div
              role="dialog"
              aria-labelledby="invoice-send-title"
              onClick={(e) => e.stopPropagation()}
              style={{
                background: "var(--panel)",
                borderRadius: "var(--radius-md)",
                border: "1px solid var(--border)",
                padding: "var(--space-6)",
                width: 460,
                maxWidth: "92vw",
                boxShadow: "0 20px 60px rgba(0,0,0,0.3)",
              }}
            >
              <h3 id="invoice-send-title" style={{ margin: "0 0 var(--space-4)", fontSize: "var(--text-lg)", fontWeight: 800, color: "var(--text)" }}>
                Odeslat fakturu e-mailem
              </h3>
              <Label>E-mail příjemce</Label>
              <div style={{ marginTop: 4, marginBottom: "var(--space-3)" }}>
                <Input
                  type="email"
                  value={sendEmail}
                  onChange={(e) => {
                    setSendEmail(e.target.value);
                    setSendJinaAdresa(false);
                  }}
                  placeholder="jmeno@firma.cz"
                  autoFocus
                />
              </div>
              {detailInvoice && jinaNezZakaznik(sendEmail, detailInvoice.customer_email) && (
                <label
                  data-testid="faktura-jina-adresa"
                  style={{ display: "flex", gap: 8, alignItems: "flex-start", marginBottom: "var(--space-3)", fontSize: "var(--text-sm)", color: "var(--text)" }}
                >
                  <input type="checkbox" checked={sendJinaAdresa} onChange={(e) => setSendJinaAdresa(e.target.checked)} style={{ marginTop: 3 }} />
                  <span>
                    {detailInvoice.customer_email
                      ? "Tahle adresa není e-mail zákazníka z faktury. Opravdu poslat sem?"
                      : "Faktura nemá e-mail zákazníka. Opravdu poslat na tuto adresu?"}{" "}
                    <span style={{ color: "var(--muted)" }}>Adresa se zapíše do historie faktury.</span>
                  </span>
                </label>
              )}
              {detailInvoice && (
                <div
                  data-testid="faktura-nahled-mailu"
                  style={{ background: "var(--panel-2, rgba(0,0,0,0.03))", border: "1px solid var(--border)", borderRadius: "var(--radius-sm)", padding: "10px var(--space-3)", fontSize: "var(--text-sm)", color: "var(--text)" }}
                >
                  <div style={{ fontWeight: 700, marginBottom: 6 }}>
                    {predmetFaktury(druhDokladu(asKind(detailInvoice)), detailInvoice.number, detailInvoice.supplier_name)}
                  </div>
                  <div style={{ whiteSpace: "pre-line", color: "var(--muted)" }}>
                    {textFaktury(druhDokladu(asKind(detailInvoice)), detailInvoice.number, detailInvoice.supplier_name)}
                  </div>
                </div>
              )}
              <div style={{ display: "flex", gap: "var(--space-2)", marginTop: "var(--space-4)", justifyContent: "flex-end" }}>
                <Button variant="ghost" onClick={() => setSendModalOpen(false)} disabled={sending}>
                  Zrušit
                </Button>
                <Button variant="primary" onClick={handleSendEmail} disabled={sending || !sendEmail.includes("@") || (!!detailInvoice && jinaNezZakaznik(sendEmail, detailInvoice.customer_email) && !sendJinaAdresa)}>
                  {sending ? "Odesílám…" : "Odeslat"}
                </Button>
              </div>
            </div>
          </div>,
          document.body,
        )}

      {/* Náhled PDF */}
      {previewUrl &&
        createPortal(
          <div
            style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 9999, padding: "var(--space-3)" }}
            onClick={closePreview}
          >
            <div
              role="dialog"
              aria-label="Náhled PDF"
              onClick={(e) => e.stopPropagation()}
              style={{
                background: "var(--panel)",
                borderRadius: "var(--radius-md)",
                width: "100%",
                height: "85dvh",
                maxWidth: 900,
                display: "flex",
                flexDirection: "column",
                overflow: "hidden",
                boxShadow: "0 20px 60px rgba(0,0,0,0.4)",
              }}
            >
              <div style={{ padding: "var(--space-3) var(--space-5)", borderBottom: "1px solid var(--border)", display: "flex", alignItems: "center", justifyContent: "space-between", flexShrink: 0 }}>
                <h3 style={{ margin: 0, fontSize: "var(--text-lg)", fontWeight: 800, color: "var(--text)" }}>Náhled PDF</h3>
                <Button variant="ghost" iconOnly aria-label="Zavřít náhled" title="Zavřít" icon={<XIcon size={16} />} onClick={closePreview} />
              </div>
              {/* Web: HTML dokladu v sandboxu bez skriptů, měření stránky dělá aplikace
                  (webPrint.ts). Desktop ukazuje PDF – to by Chrome v sandboxu nevykreslil. */}
              <iframe
                src={previewUrl}
                style={{ flex: 1, border: "none", width: "100%" }}
                title="Náhled PDF"
                sandbox={isWeb() ? SANDBOX_DOKLADU : undefined}
                onLoad={isWeb() ? (e) => { const d = e.currentTarget.contentDocument; if (d) void dorovnejDokument(d); } : undefined}
              />
            </div>
          </div>,
          document.body,
        )}

      {confirmDialog}
    </>
  );
}
