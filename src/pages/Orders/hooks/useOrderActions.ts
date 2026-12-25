import { useCallback, useRef, useState } from "react";
import { supabase, supabaseUrl, supabaseFetch, resetTauriFetchState } from "../../../lib/supabaseClient";
import { devLog, devWarn } from "../../../lib/devLog";
import { ulozNaPozdeji, jeTrvalaChyba, primyZapis } from "../../../lib/frontaZapisu";
import { normalizePhone } from "../../../lib/phone";
import { normalizeE164 } from "../../../../supabase/functions/_shared/sms";
import { showToast } from "../../../components/Toast";
import { addWatermarkToImageBlob } from "../../../lib/diagnosticPhotoWatermark";
import { uploadDiagnosticPhoto } from "../../../lib/diagnosticPhotosStorage";
import { nahratFotky } from "../../../lib/nahratFotky";
import { vlozJednou, type PametPokusu } from "../../../lib/vlozJednou";
import { mapSupabaseTicketToTicketEx, type TicketEx } from "../../Orders";
import { zkratkaZConfigu } from "../../../lib/servisy";
import { SLOUPCE_DETAILU } from "../../../lib/sloupceZakazky";
import { jeNasZapis, konfliktniPole, normalizuj, zmenenaPole, zmenilaSeVerze, type PoleZakazky } from "../../../lib/editaceZamek";
import { dokladSouhlasu, souhlasyKZapisu } from "../../../lib/souhlasyPriPrijmu";
import { tr, trN } from "../../../i18n/preklad";

function pamatovanaZkratka(klic: string): string {
  try {
    return localStorage.getItem(klic) || "SRV";
  } catch {
    return "SRV";
  }
}

// Helper: load service settings for code generation
async function loadServiceSettingsForCode(
  supabase: any,
  activeServiceId: string | null
): Promise<string> {
  if (!supabase || !activeServiceId) {
    return "SRV";
  }
  
  /* Při výpadku se nastavení nemusí načíst. Dřív pak zakázka dostala náhradní
     předponu SRV místo zkratky servisu – číslo už se nezmění a řada má díru.
     Proto druhý pokus a pak zkratka, kterou tenhle počítač zná z minula. */
  const klicZkratky = `jobi_zkratka_servisu_${activeServiceId}`;
  try {
    const precti = () => supabase.from("service_settings").select("config").eq("service_id", activeServiceId).maybeSingle();
    let { data, error } = await precti();
    if (error) ({ data, error } = await precti());
    if (error) return pamatovanaZkratka(klicZkratky);
    if (!data) return "SRV";
    
    const typedData = data as { config: any };
    if (!typedData.config) {
      return "SRV";
    }
    
    // Zkratka leží v configu na dvou místech a musí se hledat na obou –
    // podrobnosti proč jsou u `zkratkaZConfigu`. Sdílené s ukázkovými daty,
    // ať vzorová zakázka nedostane jinou předponu než ta příští ostrá.
    const zkratka = zkratkaZConfigu(typedData.config);
    try { localStorage.setItem(klicZkratky, zkratka); } catch { /* bez úložiště se jen nezapamatuje */ }
    return zkratka;
  } catch (err) {
    console.error("[makeCode] Error loading service settings:", err);
    return pamatovanaZkratka(klicZkratky);
  }
}

// Helper: generate ticket code
async function makeCode(
  cloudTickets: TicketEx[],
  supabase: any,
  activeServiceId: string | null,
  branchCode = ""
): Promise<string> {
  // Load and normalize prefix from DB; zkratka pobočky (jen A–Z) jde hned za zkratku servisu.
  const prefix = (await loadServiceSettingsForCode(supabase, activeServiceId)) + branchCode.replace(/[^A-Z]/g, "").slice(0, 3);
  
  // Get year (YY)
  const year = new Date().getFullYear().toString().slice(-2);
  const prefixYear = `${prefix}${year}`;
  
  // Číslo přiděluje databáze. Dva lidé zakládající zakázku ve stejnou chvíli
  // jinak dostanou stejné číslo – klient si ho počítal jako „nejvyšší + 1"
  // a o tom druhém nevěděl. V produkci se to už stalo.
  if (supabase && activeServiceId) {
    try {
      const { data, error } = await (supabase as any).rpc("dalsi_cislo_zakazky", {
        p_service_id: activeServiceId,
        p_prefix: prefixYear,
      });
      if (!error && typeof data === "number" && data > 0) {
        return `${prefixYear}${String(data).padStart(6, "0")}`;
      }
      console.error("[makeCode] dalsi_cislo_zakazky selhalo, počítám číslo lokálně:", error);
    } catch (err) {
      console.error("[makeCode] dalsi_cislo_zakazky nedostupné, počítám číslo lokálně:", err);
    }
  }

  // Záložní cesta pro případ, že RPC není k dispozici (stará databáze nebo
  // výpadek). Nechrání před souběhem, ale je lepší než zakázku nezaložit.
  let existingCodes: string[] = [];
  
  if (cloudTickets.length > 0) {
    // Use tickets from memory - filter by prefix + year pattern
    existingCodes = cloudTickets
      .map(t => t.code || "")
      .filter(code => code.startsWith(prefixYear));
  } else if (supabase && activeServiceId) {
    // Query Supabase for codes matching prefix + year pattern
    // Note: includes deleted tickets (deleted_at IS NOT NULL) for sequence number calculation
    try {
      const { data, error } = await (supabase
        .from("tickets") as any)
        .select("code")
        .eq("service_id", activeServiceId)
        .like("code", `${prefixYear}%`)
        // Note: includes deleted tickets (deleted_at IS NOT NULL) for sequence number calculation
        .order("code", { ascending: false })
        .limit(100);
      
      if (!error && data) {
        existingCodes = data
          .map((t: any) => t.code || "")
          .filter((code: string) => code.startsWith(prefixYear));
      }
    } catch (err) {
      console.error("[makeCode] Error querying tickets:", err);
      // Continue with empty array (will default to 000001)
    }
  }
  
  // Extract sequence numbers from existing codes
  // Format: PREFIXYY######, extract last 6 digits
  const existingNumbers = existingCodes
    .map(code => {
      // Get last 6 characters (should be the sequence number)
      const seqPart = code.slice(-6);
      const num = parseInt(seqPart, 10);
      return isNaN(num) ? 0 : num;
    })
    .filter(n => n > 0);
  
  // Find the next number
  const nextNumber = existingNumbers.length > 0 
    ? Math.max(...existingNumbers) + 1 
    : 1;
  
  // Format as PREFIXYY######
  const sequence = String(nextNumber).padStart(6, "0");
  return `${prefixYear}${sequence}`;
}

// Helper: check if customer name is anonymous
function isAnonymousCustomerName(name: string | null | undefined): boolean {
  if (!name) return false;
  
  // Normalize: trim, lowercase, remove diacritics, remove spaces
  const normalized = name
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "") // Remove diacritics
    .replace(/\s+/g, ""); // Remove spaces
  
  return normalized === "anonymnizakaznik" || normalized === "anonymouscustomer";
}

// Helper: ensure customer exists and return ID
export async function ensureCustomerIdForTicketSnapshot(
  snapshot: {
    customer_phone?: string | null;
    customer_name?: string | null;
    customer_email?: string | null;
    customer_company?: string | null;
    customer_ico?: string | null;
    customer_address_street?: string | null;
    customer_address_city?: string | null;
    customer_address_zip?: string | null;
  },
  activeServiceId: string
): Promise<string | null> {
  if (!supabase) return null;
  
  // Skip if no phone - phone is required for lookup
  if (!snapshot.customer_phone) return null;

  const phoneNorm = normalizePhone(snapshot.customer_phone);
  if (!phoneNorm) return null;

  // 1) Try to find existing customer by phone_norm (priority: phone > name)
  const found = await (supabase
    .from("customers") as any)
    .select("id")
    .eq("service_id", activeServiceId)
    .eq("phone_norm", phoneNorm)
    .maybeSingle();

  if (found.data?.id) {
    // Found existing customer - return ID even if name is anonymous
    return found.data.id;
  }

  // 2) Try to create new customer (only if name is not anonymous)
  const isAnonymous = isAnonymousCustomerName(snapshot.customer_name);
  if (isAnonymous) {
    // Don't create new customer if name is anonymous
    return null;
  }

  const payload = {
    service_id: activeServiceId,
    name: snapshot.customer_name ?? "Zákazník", // bez-prekladu: ukládá se do karty zákazníka
    phone: snapshot.customer_phone ?? null,
    phone_norm: phoneNorm,
    email: snapshot.customer_email ?? null,
    company: snapshot.customer_company ?? null,
    ico: snapshot.customer_ico ?? null,
    address_street: snapshot.customer_address_street ?? null,
    address_city: snapshot.customer_address_city ?? null,
    address_zip: snapshot.customer_address_zip ?? null,
    note: null,
  };

  const created = await (supabase
    .from("customers") as any)
    .insert([payload])
    .select("id")
    .single();

  if (created.data?.id) {
    return created.data.id;
  }

  // 3) On conflict (23505), retry find
  if (created.error?.code === "23505") {
    const retry = await (supabase
      .from("customers") as any)
      .select("id")
      .eq("service_id", activeServiceId)
      .eq("phone_norm", phoneNorm)
      .maybeSingle();

    return retry.data?.id ?? null;
  }

  return null;
}

type UseOrderActionsDeps = {
  activeServiceId: string | null;
  /** Název servisu do vodoznaku přijímacích fotek. */
  serviceName?: string | null;
  userId: string | null;
  cloudTickets: TicketEx[];
  setCloudTickets: React.Dispatch<React.SetStateAction<TicketEx[]>>;
  setStatusById: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  statusesReady: boolean;
  statuses: Array<{ key: string }>;
  statusKeysSet: Set<string>;
  normalizeStatus: (key: string) => string | null;
  refetchTicketById: (ticketId: string) => Promise<TicketEx | null>;
  /**
   * Sloučí zakázku znovu načtenou po konfliktu verzí s pamětí (neuložené
   * opravy z fronty, rozepsaná diagnostika). Bez ní se převezme celá.
   */
  sloucitZDb?: (mistni: TicketEx, zDb: TicketEx) => TicketEx;
};

/** Zakázku mezitím změnil někdo jiný – co zjistila kontrola před uložením. */
export type SoubehUpravy = {
  /** Řádek, jak je teď v databázi. */
  zDb: TicketEx;
  /** Co se v databázi změnilo od začátku úprav. */
  zmeny: PoleZakazky[];
  /** Z toho to, co by uložení přepsalo jinou hodnotou. */
  konflikty: PoleZakazky[];
};

type CreateTicketParams = {
  newDraft: any;
  /** Pobočka nové zakázky (zkratka do čísla, branch_id). Bez hodnoty doplní DB výchozí pobočku. */
  branch?: { id: string; code: string } | null;
  customerMatchDecision: "undecided" | "accepted" | "rejected";
  onSuccess: (tickets: TicketEx[]) => void;
  /** Token z draft capture (QR bez vytvoření zakázky); po vytvoření zakázky se fotky claimnou do první zakázky */
  draftCaptureToken?: string;
  /**
   * Firma zařízení podle pravidel (Nastavení → Firmy), když ji člověk
   * nevybral ručně (`newDraft.firmaId === undefined`). null = hlavní firma.
   */
  /** Servis má zapnutá pravidla přiřazení firmy (pak se ručně vybraná hlavní firma ukládá jako ruční). */
  pravidlaFiremZapnuta?: boolean;
};

type SaveTicketChangesParams = {
  detailedTicket: TicketEx;
  editedTicket: Partial<TicketEx>;
  onSuccess: (ticket: TicketEx) => void;
  /**
   * Zakázku mezitím změnil někdo jiný. Dostane čerstvou verzi z databáze,
   * ale rozepsané úpravy nechává být – ty patří tomu, kdo je napsal.
   * Bez tohohle se volal `onSuccess`, který úpravy zahodil.
   */
  onConflict?: (ticket: TicketEx) => void;
  /** Zápis skončil ve frontě neuložených změn – volající o tom nesmí hlásit „uloženo“. */
  onQueued?: () => void;
  /**
   * Kontrola souběžné úpravy (formulář Upravit zakázku): před zápisem se
   * přečte řádek z databáze a porovná se základem z chvíle, kdy se kliklo
   * na Upravit (src/lib/editaceZamek.ts). Když by uložení přepsalo změnu
   * někoho jiného, nezapíše se nic a zavolá se `onKonflikt`.
   */
  soubeh?: {
    zaklad: TicketEx;
    /** Klíče, které drží paměť (rozepsaná diagnostika, neuložené opravy). */
    vynechat?: ReadonlySet<string>;
    /** updated_at z odpovědí na naše vlastní uložení. */
    naseZapisy?: ReadonlySet<string>;
    onKonflikt: (soubeh: SoubehUpravy) => void;
  };
};

/**
 * Zápis zakázky, který neprošel kvůli spojení, uloží do fronty neuložených
 * změn. Fronta zapisuje jen podle `id`, bez kontroly verze: pokud mezitím
 * zakázku upravil kolega, vyhraje tenhle (poslední) zápis. Ztratit rozepsanou
 * zakázku je horší než přepsat cizí mezikrok, o kterém se navíc dozví
 * v historii zakázky.
 */
function zaradDoFronty(
  payload: Record<string, unknown>,
  ticket: { id: string; code?: string; customerName?: string },
  serviceId: string | null,
  chyba: unknown,
): void {
  ulozNaPozdeji({
    klic: `tickets:${ticket.id}:detail`,
    tabulka: "tickets",
    id: ticket.id,
    // Verzi řídí databáze sama; poslat ji znovu by zápis zablokovalo napořád.
    data: Object.fromEntries(Object.entries(payload).filter(([k]) => k !== "version")),
    popis: tr("Zakázka · {code}", { code: ticket.code || ticket.customerName || "detail" }),
    serviceId,
    chyba,
  });
  showToast(tr("Spojení vypadlo – zakázka se uloží sama, jakmile bude připojení. Změny se neztratí."), "info");
}

/** Sloupce, které uložení detailu zapisuje, složené ze zakázky v paměti. */
function radekDetailu(t: TicketEx, zakaznikId: string | null, ocekavano: unknown): Record<string, unknown> {
  return {
    title: t.deviceLabel || "Nová zakázka", // bez-prekladu: ukládá se k zakázce
    status: t.status,
    notes: t.requestedRepair || t.issueShort || "",
    customer_id: zakaznikId ?? null,
    customer_name: t.customerName || null,
    customer_phone: t.customerPhone || null,
    customer_email: t.customerEmail || null,
    customer_address_street: t.customerAddressStreet || null,
    customer_address_city: t.customerAddressCity || null,
    customer_address_zip: t.customerAddressZip || null,
    customer_company: t.customerCompany || null,
    customer_ico: t.customerIco || null,
    customer_info: t.customerInfo || null,
    device_serial: t.serialOrImei || null,
    device_passcode: t.devicePasscode || null,
    device_condition: t.deviceCondition || null,
    device_accessories: t.deviceAccessories?.trim() || null,
    device_note: t.deviceNote || null,
    warranty_claim: t.warrantyClaim ?? null,
    purchase_date: t.warrantyClaim ? (t.purchaseDate || null) : null,
    purchase_proof: t.warrantyClaim ? (t.purchaseProof || null) : null,
    find_my_off: t.findMyOff ?? null,
    external_id: t.externalId || null,
    handoff_method: t.handoffMethod || null,
    handback_method: t.handbackMethod || null,
    estimated_price: t.estimatedPrice || null,
    performed_repairs: t.performedRepairs ?? [],
    diagnostic_text: t.diagnosticText ?? "",
    diagnostic_photos: t.diagnosticPhotos ?? [],
    diagnostic_photos_before: t.diagnosticPhotosBefore ?? [],
    discount_type: t.discountType ?? null,
    discount_value: t.discountValue ?? null,
    expected_completion_at: ocekavano ?? null,
  };
}

/**
 * Do fronty jen to, co se ve formuláři změnilo. Fronta zapisuje bez kontroly
 * verze a klidně o hodinu později: celý řádek by kolegovi vrátil stav, opravy
 * i všechno ostatní, na co člověk bez spojení vůbec nesáhl.
 * `drzet` = sloupce rozepsané mimo formulář; jejich základ je místní, takže
 * by jako změna vidět nebyly.
 */
export function zmenyProFrontu(payload: Record<string, unknown>, zaklad: TicketEx, drzet: ReadonlySet<string>): Record<string, unknown> {
  const drive = radekDetailu(zaklad, zaklad.customerId ?? null, (zaklad as { expected_completion_at?: unknown }).expected_completion_at);
  return Object.fromEntries(
    Object.entries(payload).filter(([k, v]) => !(k in drive) || drzet.has(k) || normalizuj(v) !== normalizuj(drive[k])),
  );
}

/** Klíče zakázky v paměti → sloupce, které může držet neuložená práce v detailu. */
const SLOUPCE_ROZEPSANE: Record<string, string> = {
  diagnosticText: "diagnostic_text",
  diagnosticPhotos: "diagnostic_photos",
  diagnosticPhotosBefore: "diagnostic_photos_before",
  performedRepairs: "performed_repairs",
  discountType: "discount_type",
  discountValue: "discount_value",
};

export function useOrderActions(deps: UseOrderActionsDeps) {
  const {
    activeServiceId,
    serviceName = null,
    userId,
    cloudTickets,
    setCloudTickets,
    setStatusById,
    statusesReady,
    statuses,
    statusKeysSet,
    normalizeStatus,
    refetchTicketById,
    sloucitZDb,
  } = deps;

  /** Nedokončené pokusy o založení (ztracená odpověď serveru) – viz lib/vlozJednou. */
  const pokusyRef = useRef<PametPokusu>(new Map());
  /** Zakázky z příjmu víc zařízení, který spadl uprostřed: opakování je nezaloží znovu. */
  const hotoveRef = useRef<{ kdy: number; zakazky: Map<string, TicketEx> }>({ kdy: 0, zakazky: new Map() });

  const vytvorZakazku = useCallback(async (params: CreateTicketParams): Promise<boolean> => {
    const { newDraft, branch, customerMatchDecision, onSuccess, draftCaptureToken, pravidlaFiremZapnuta } = params;

    if (!activeServiceId || !supabase) {
      showToast(tr("Vytváření zakázek vyžaduje přihlášení a aktivní službu"), "error");
      return false;
    }

    resetTauriFetchState();

    // Ensure statuses are loaded before creating ticket
    if (!statusesReady || statuses.length === 0) {
      showToast(tr("Statusy se ještě načítají. Zkuste to prosím za chvíli."), "error");
      return false;
    }

    try {
      // Use first available status if "received" doesn't exist, otherwise use "received"
      const preferredStatus = statusKeysSet.has("received") ? "received" : statuses[0]?.key;
      if (!preferredStatus) {
        showToast(tr("Chyba: žádné statusy nejsou k dispozici. Kontaktujte administrátora."), "error");
        return false;
      }
      const statusKey = normalizeStatus(preferredStatus);
      if (statusKey === null) {
        showToast(tr("Načítání statusů... Zkuste to prosím znovu za chvíli."), "error");
        return false;
      }

      const customerName = newDraft.customerName.trim() || "Anonymní zákazník"; // bez-prekladu: ukládá se k zakázce
      let customerId: string | null = null;
      if (customerMatchDecision === "rejected" && !newDraft.customerId) {
        customerId = null;
      } else if ((newDraft as { kartaZReklamace?: boolean }).kartaZReklamace && newDraft.customerId) {
        // Převod reklamace: karta je daná. Hledání podle telefonu z reklamace by po
        // sloučení karet nebo změně čísla našlo někoho jiného, nebo založilo novou.
        customerId = newDraft.customerId;
      } else {
        customerId = await ensureCustomerIdForTicketSnapshot(
          {
            customer_phone: newDraft.customerPhone.trim() || null,
            customer_name: customerName,
            customer_email: newDraft.customerEmail.trim() || null,
            customer_company: newDraft.company.trim() || null,
            customer_ico: newDraft.ico.trim() || null,
            customer_address_street: newDraft.addressStreet.trim() || null,
            customer_address_city: newDraft.addressCity.trim() || null,
            customer_address_zip: newDraft.addressZip.trim() || null,
          },
          activeServiceId
        );
      }

      const devices = Array.isArray(newDraft.devices) ? newDraft.devices : [{ deviceLabel: newDraft.deviceLabel, serialOrImei: newDraft.serialOrImei, devicePasscode: newDraft.devicePasscode, deviceCondition: newDraft.deviceCondition, deviceAccessories: newDraft.deviceAccessories, requestedRepair: newDraft.requestedRepair, handoffMethod: newDraft.handoffMethod, handbackMethod: newDraft.handbackMethod, deviceNote: newDraft.deviceNote, externalId: newDraft.externalId, estimatedPrice: newDraft.estimatedPrice }];
      const photosBefore = (newDraft as any).diagnosticPhotosBefore as string[] | undefined;
      /* Už nahrané přijímací fotky (odkazy do úložiště) – např. zakázka
         vzniklá převodem reklamace (lib/reklamacePrijem). Jdou k první zakázce. */
      const hotoveFotkyPred = ((newDraft as any).hotoveFotkyPred as string[] | undefined)?.filter((u) => typeof u === "string" && u) ?? [];
      /* Sloupce, které formulář nemá (IMEI vedle SN, značka, model, datum přijetí) –
         převod reklamace je dává do sloupceNavic; prázdné hodnoty se neposílají. */
      const sloupceNavic = Object.fromEntries(
        Object.entries(((newDraft as any).sloupceNavic as Record<string, string | null> | undefined) ?? {}).filter(([, v]) => typeof v === "string" && v.trim()),
      );

      let accumulatedTickets = [...cloudTickets];
      const createdTickets: TicketEx[] = [];
      if (Date.now() - hotoveRef.current.kdy > 15 * 60_000) hotoveRef.current.zakazky.clear();

      for (let i = 0; i < devices.length; i++) {
        const dev = devices[i] as any;
        const issueShort = (dev.requestedRepair || "").trim() || "—";
        const code = await makeCode(accumulatedTickets, supabase, activeServiceId, branch?.code ?? "");

        const payload = {
          service_id: activeServiceId,
          branch_id: branch?.id ?? null,
          // Firma: ručně vybraná se pošle (server ji označí jako ruční), jinak ji
          // určí pravidla na serveru (trigger tickets_firma_podle_pravidel).
          // Ručně vybraná hlavní firma (null) potřebuje příznak, jinak by ji
          // pravidla přepsala.
          ...(newDraft.firmaId ? { firma_id: newDraft.firmaId } : {}),
          ...(newDraft.firmaId === null && pravidlaFiremZapnuta ? { firma_rucne: true } : {}),
          code,
          title: (dev.deviceLabel || "").trim() || "Nová zakázka", // bez-prekladu: ukládá se k zakázce
          status: statusKey,
          notes: issueShort,
          customer_id: customerId ?? newDraft.customerId ?? null,
          customer_name: customerName,
          customer_phone: newDraft.customerPhone.trim() || null,
          customer_email: newDraft.customerEmail.trim() || null,
          customer_address_street: newDraft.addressStreet.trim() || null,
          customer_address_city: newDraft.addressCity.trim() || null,
          customer_address_zip: newDraft.addressZip.trim() || null,
          customer_company: newDraft.company.trim() || null,
          customer_ico: newDraft.ico.trim() || null,
          customer_info: newDraft.customerInfo.trim() || null,
          device_serial: (dev.serialOrImei || "").trim() || null,
          device_passcode: (dev.devicePasscode || "").trim() || null,
          device_condition: (dev.deviceCondition || "").trim() || null,
          device_accessories: (dev.deviceAccessories || "").trim() || null,
          device_note: (dev.deviceNote || "").trim() || null,
          device_type: dev.deviceType || null,
          device_fields: dev.deviceType ? (dev.deviceFields ?? {}) : {},
          // Záruka z příjmu. Podklad záruky se ukládá jen u záruční opravy.
          // Find My se ručně nezadává (nedá se ověřit), proto null = neuvedeno.
          warranty_claim: !!dev.warrantyClaim,
          purchase_date: dev.warrantyClaim ? (dev.purchaseDate || null) : null,
          purchase_proof: dev.warrantyClaim ? ((dev.purchaseProof || "").trim() || null) : null,
          find_my_off: null,
          external_id: (dev.externalId || "").trim() || null,
          handoff_method: dev.handoffMethod || null,
          handback_method: (dev.handbackMethod || "").trim() || null,
          estimated_price: dev.estimatedPrice ?? null,
          // Opravy vybrané z ceníku už při příjmu (viz plannedRepairs v DeviceRow).
          performed_repairs: Array.isArray(dev.plannedRepairs) && dev.plannedRepairs.length > 0
            ? dev.plannedRepairs
            : ((newDraft as any).performedRepairs ?? []),
          diagnostic_text: (newDraft as any).diagnosticText?.trim() || "",
          diagnostic_photos: (newDraft as any).diagnosticPhotos ?? [],
          diagnostic_photos_before: i === 0 ? hotoveFotkyPred : ([] as string[]),
          expected_completion_at: (dev.expectedCompletionAt ?? newDraft.devices[0]?.expectedCompletionAt) || null,
          // Sleva zadaná u zařízení při příjmu (DeviceRow.discountType); starší koncept ji měl na celé zakázce.
          discount_type: dev.discountType ?? (newDraft as any).discountType ?? null,
          discount_value: dev.discountType ? (dev.discountValue ?? null) : ((newDraft as any).discountValue ?? null),
          // Zápůjčka zadaná při příjmu patří k první zakázce (náhradní kus je jen jeden).
          loaner: i === 0 ? (newDraft.zapujcka ?? null) : null,
          ...(i === 0 ? sloupceNavic : {}),
        };

        // Obsah bez čísla: při opakování po chybě se podle něj pozná totéž zařízení.
        // Karta zákazníka se mezi pokusy může teprve dohledat, stačí jméno a telefon.
        const podpis = JSON.stringify([i, { ...payload, code: null, customer_id: null }]);
        const zMinula = hotoveRef.current.zakazky.get(podpis);
        if (zMinula) {
          createdTickets.push(zMinula);
          continue;
        }

        const { data, error } = await vlozJednou<any>(supabase, "tickets", payload, { pamet: pokusyRef.current, podpis });

        if (error || !data) {
          console.error("[SaveTicket] create error", error);
          showToast(tr("Chyba při vytváření zakázky: {message}", { message: error?.message ?? "" }), "error");
          return false;
        }

        let ticket = mapSupabaseTicketToTicketEx(data);
        if (i === 0 && photosBefore?.length && supabase && activeServiceId) {
          try {
            const { urls, chyb } = await nahratFotky(photosBefore.filter((x) => x && typeof x === "string"), async (dataUrl) => {
              const blob = await addWatermarkToImageBlob(dataUrl, { cislo: ticket.code, servis: serviceName });
              return uploadDiagnosticPhoto(supabase!, activeServiceId, ticket.id!, new File([blob], "photo.jpg", { type: "image/jpeg" }));
            });
            if (chyb > 0) showToast(trN(chyb, "{n} fotka při příjmu se nenahrála. Přidejte ji v detailu zakázky.", "{n} fotky při příjmu se nenahrály. Přidejte je v detailu zakázky.", "{n} fotek při příjmu se nenahrálo. Přidejte je v detailu zakázky."), "error");
            if (urls.length > 0) {
              const { data: updated, error: updErr } = await (supabase.from("tickets") as any)
                .update({ diagnostic_photos_before: [...hotoveFotkyPred, ...urls] })
                .eq("id", ticket.id)
                .select()
                .single();
              if (!updErr && updated) ticket = mapSupabaseTicketToTicketEx(updated);
            }
          } catch (err) {
            console.error("[SaveTicket] upload photos before failed", err);
            showToast(tr("Fotky při příjmu se nepodařilo nahrát."), "error");
          }
        }

        accumulatedTickets = [ticket, ...accumulatedTickets];
        createdTickets.push(ticket);
        hotoveRef.current.kdy = Date.now();
        hotoveRef.current.zakazky.set(podpis, ticket);
        // Zakázku ze ztraceného pokusu mohl do seznamu mezitím přidat živý odběr.
        setCloudTickets((prev) => [ticket, ...prev.filter((t) => t.id !== ticket.id)]);
        setStatusById((prev) => ({ ...prev, [ticket.id]: statusKey }));
      }

      // Souhlasy se SMS zaškrtnuté při příjmu → evidence (doklad = první zakázka).
      const souhlasy = souhlasyKZapisu(newDraft.smsSouhlasy);
      const telefonSouhlasu = newDraft.customerPhone.trim() ? normalizeE164(newDraft.customerPhone) : null;
      if (souhlasy.length > 0 && telefonSouhlasu && createdTickets[0]?.id && supabase && activeServiceId) {
        let chyb = 0;
        for (const [druh, zneni] of souhlasy) {
          const { error: souhlasErr } = await (supabase as any).rpc("sms_souhlas_zapis", {
            p_service: activeServiceId,
            p_telefon: telefonSouhlasu,
            p_druh: druh,
            p_udelen: true,
            p_zpusob: "prijem_zakazky",
            p_zneni: zneni,
            p_doklad: dokladSouhlasu(druh, zneni, createdTickets[0].id),
          });
          if (souhlasErr) chyb += 1;
        }
        if (chyb > 0) showToast(tr("Souhlasy se SMS se nepodařilo uložit – zaznamenejte je prosím v SMS panelu zakázky."), "error");
      }

      hotoveRef.current.zakazky.clear();
      onSuccess(createdTickets);

      if (draftCaptureToken && createdTickets.length > 0 && supabase && supabaseUrl) {
        try {
          const { data: session } = await supabase.auth.getSession();
          const authToken = session?.session?.access_token;
          if (authToken) {
            const res = await supabaseFetch(`${supabaseUrl.replace(/\/$/, "")}/functions/v1/capture-claim-draft`, {
              method: "POST",
              headers: { "Content-Type": "application/json", Authorization: `Bearer ${authToken}` },
              body: JSON.stringify({ token: draftCaptureToken, ticketId: createdTickets[0].id }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) {
              console.warn("[createTicket] capture-claim-draft failed:", (data as { error?: string })?.error ?? res.status);
            }
          }
        } catch (e) {
          console.warn("[createTicket] capture-claim-draft error:", e);
        }
      }

      showToast(createdTickets.length === 1 ? tr("Zakázka vytvořena") : tr("Vytvořeno {pocet} zakázek", { pocet: createdTickets.length }), "success");
      return true;
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : tr("Neznámá chyba");
      console.error("[SaveTicket] create exception", err);
      showToast(tr("Chyba při vytváření zakázky: {errorMessage}", { errorMessage }), "error");
      return false;
    }
  }, [activeServiceId, userId, cloudTickets, setCloudTickets, setStatusById, statusesReady, statuses, statusKeysSet, normalizeStatus]);

  /*
   * Pojistka proti dvojímu založení. Založení trvá několik volání (zákazník,
   * číslo, zápis, fotky) a na pomalé síti i pár sekund; tlačítko Vytvořit
   * zatím zůstávalo aktivní, takže druhé kliknutí nebo ⌘/Ctrl+Enter založilo
   * stejnou zakázku podruhé s dalším číslem (servis v Praze IRP26000373/374,
   * 10. 11. 2026). Dokud jedno založení běží, další se odmítne.
   */
  const zakladaSeRef = useRef(false);
  const [zakladaSe, setZakladaSe] = useState(false);
  const createTicket = useCallback(async (params: CreateTicketParams): Promise<boolean> => {
    if (zakladaSeRef.current) {
      showToast(tr("Zakázka se už zakládá – počkejte na dokončení."), "info");
      return false;
    }
    zakladaSeRef.current = true;
    setZakladaSe(true);
    try {
      return await vytvorZakazku(params);
    } finally {
      zakladaSeRef.current = false;
      setZakladaSe(false);
    }
  }, [vytvorZakazku]);

  const saveTicketChanges = useCallback(async (params: SaveTicketChangesParams): Promise<boolean> => {
    const { detailedTicket: zadanaZakazka, editedTicket, onSuccess, onConflict, onQueued, soubeh } = params;

    /* Pojistka proti přepsání prázdnem.
       Uložení posílá do databáze *celý* řádek složený z toho, co má aplikace
       v paměti. Seznam zakázek přitom čte jen svoji úzkou sadu sloupců, takže
       nad takovým řádkem by zápis vynuloval diagnostiku, kontrolu po opravě,
       adresu i zápůjčku. Detail se nad neúplnou zakázkou nevykreslí, ale
       klávesová zkratka nebo zápis na pozadí se k němu dostat můžou – tady
       je poslední místo, kde se to dá zastavit. */
    let detailedTicket = zadanaZakazka;
    if (zadanaZakazka && zadanaZakazka.uplna !== true && zadanaZakazka.id) {
      const plna = await refetchTicketById(zadanaZakazka.id);
      if (!plna?.uplna) {
        showToast(tr("Zakázka se ještě načítá, zkuste uložit za chvíli."), "error");
        devLog("[SaveTicket] END (neúplná zakázka)");
        return false;
      }
      /* Rozepsané změny z detailu (opravy, sleva) mají přednost před tím, co
         je v databázi – ukládá se přece to, co má uživatel na obrazovce.
         `undefined` se přeskakuje: u řádku ze seznamu neznamená „prázdné“,
         ale „nenačtené“, a spread by jím plnou hodnotu přepsal. */
      const rozepsane = Object.fromEntries(
        Object.entries(zadanaZakazka).filter(([, v]) => v !== undefined)
      ) as Partial<TicketEx>;
      detailedTicket = { ...plna, ...rozepsane, uplna: true };
    }

    devLog("[Save] started", { ticketId: detailedTicket?.id });
    devLog("[SaveTicket] START", { 
      activeServiceId, 
      hasSupabase: !!supabase, 
      ticketId: detailedTicket?.id,
      version: detailedTicket.version
    });
    
    if (!detailedTicket) {
      devLog("[SaveTicket] END (no detailedTicket)");
      return false;
    }

    if (!activeServiceId || !supabase || !detailedTicket.id) {
      // Missing requirements
      showToast(tr("Úpravy nejsou k dispozici - chybí požadavky na cloud"), "info");
      devLog("[SaveTicket] END");
      return false;
    }

    resetTauriFetchState();

    // Get expected version for optimistic locking
    let expectedVersion = detailedTicket.version;
    if (expectedVersion === undefined) {
      devWarn("[SaveTicket] Ticket version is missing, cannot use optimistic locking");
      // Continue without version check (fallback for old tickets without version)
    }

    /* Payload i pro catch: když spojení spadne uprostřed zápisu, musí se
       změna dostat do fronty neuložených změn a ne zmizet s výjimkou. */
    let poslednPayload: Record<string, unknown> | null = null;
    /* Stav zakázky, jak ho uživatel právě uložil. Když zápis skončí ve frontě,
       ukáže se na obrazovce tenhle – do databáze dojde z fronty. */
    let poslednUpraveny: TicketEx | null = null;

    /** Zápis je bezpečně ve frontě: pro uživatele je hotovo. */
    const doFrontyAHotovo = (payload: Record<string, unknown>, chyba: unknown): boolean => {
      const drzet = new Set([...(soubeh?.vynechat ?? [])].map((k) => SLOUPCE_ROZEPSANE[k] ?? k));
      const zmeny = soubeh ? zmenyProFrontu(payload, soubeh.zaklad, drzet) : payload;
      if (Object.keys(zmeny).length > 0) zaradDoFronty(zmeny, detailedTicket, activeServiceId, chyba);
      /* Režim úprav se ukončí stejně jako po povedeném uložení. Dřív se
         vracelo `false`, takže detail zůstal v úpravách – a protože zavření
         detailu neuložené úpravy nepustí, nešlo z rozdělané zakázky odejít
         vůbec, dokud se nevrátilo spojení. */
      if (poslednUpraveny) {
        const hotovy = poslednUpraveny;
        setCloudTickets((prev) => prev.map((t) => (t.id === detailedTicket.id ? hotovy : t)));
        onSuccess(hotovy);
      }
      onQueued?.();
      return true;
    };

    try {
      // Použij aktuální hodnoty z detailedTicket (které mohou obsahovat změny z diagnostiky)
      // nebo hodnoty z editedTicket pokud jsou definované (v edit módu)
      const updated: TicketEx = {
        ...detailedTicket,
        customerId: editedTicket.customerId !== undefined ? editedTicket.customerId : detailedTicket.customerId,
        customerName: editedTicket.customerName !== undefined ? editedTicket.customerName : detailedTicket.customerName,
        customerPhone: editedTicket.customerPhone !== undefined ? (editedTicket.customerPhone.trim() || undefined) : detailedTicket.customerPhone,
        customerEmail: editedTicket.customerEmail !== undefined ? (editedTicket.customerEmail.trim() || undefined) : detailedTicket.customerEmail,
        customerAddressStreet: editedTicket.customerAddressStreet !== undefined ? (editedTicket.customerAddressStreet.trim() || undefined) : detailedTicket.customerAddressStreet,
        customerAddressCity: editedTicket.customerAddressCity !== undefined ? (editedTicket.customerAddressCity.trim() || undefined) : detailedTicket.customerAddressCity,
        customerAddressZip: editedTicket.customerAddressZip !== undefined ? (editedTicket.customerAddressZip.trim() || undefined) : detailedTicket.customerAddressZip,
        customerCompany: editedTicket.customerCompany !== undefined ? (editedTicket.customerCompany.trim() || undefined) : detailedTicket.customerCompany,
        customerIco: editedTicket.customerIco !== undefined ? (editedTicket.customerIco.trim() || undefined) : detailedTicket.customerIco,
        customerInfo: editedTicket.customerInfo !== undefined ? (editedTicket.customerInfo.trim() || undefined) : detailedTicket.customerInfo,
        deviceLabel: editedTicket.deviceLabel !== undefined ? editedTicket.deviceLabel : detailedTicket.deviceLabel,
        serialOrImei: editedTicket.serialOrImei !== undefined ? (editedTicket.serialOrImei.trim() || undefined) : detailedTicket.serialOrImei,
        devicePasscode: editedTicket.devicePasscode !== undefined ? (editedTicket.devicePasscode.trim() || undefined) : detailedTicket.devicePasscode,
        deviceCondition: editedTicket.deviceCondition !== undefined ? (editedTicket.deviceCondition.trim() || undefined) : detailedTicket.deviceCondition,
        deviceAccessories: editedTicket.deviceAccessories !== undefined ? (editedTicket.deviceAccessories.trim() || undefined) : detailedTicket.deviceAccessories,
        warrantyClaim: editedTicket.warrantyClaim !== undefined ? editedTicket.warrantyClaim : detailedTicket.warrantyClaim,
        purchaseDate: editedTicket.purchaseDate !== undefined ? (editedTicket.purchaseDate.trim() || undefined) : detailedTicket.purchaseDate,
        purchaseProof: editedTicket.purchaseProof !== undefined ? (editedTicket.purchaseProof.trim() || undefined) : detailedTicket.purchaseProof,
        warrantyUntil: editedTicket.warrantyUntil !== undefined ? (editedTicket.warrantyUntil || null) : detailedTicket.warrantyUntil,
        requestedRepair: editedTicket.requestedRepair !== undefined ? (editedTicket.requestedRepair.trim() || undefined) : detailedTicket.requestedRepair,
        handoffMethod: editedTicket.handoffMethod !== undefined ? (editedTicket.handoffMethod.trim() || undefined) : detailedTicket.handoffMethod,
        handbackMethod: editedTicket.handbackMethod !== undefined ? (editedTicket.handbackMethod.trim() || undefined) : detailedTicket.handbackMethod,
        deviceNote: editedTicket.deviceNote !== undefined ? (editedTicket.deviceNote.trim() || undefined) : detailedTicket.deviceNote,
        externalId: editedTicket.externalId !== undefined ? (editedTicket.externalId.trim() || undefined) : detailedTicket.externalId,
        // Klíč je ve formuláři vždy (i smazaná cena = undefined); jiné uložení ho nemá a cenu nechá být.
        estimatedPrice: "estimatedPrice" in editedTicket ? editedTicket.estimatedPrice : detailedTicket.estimatedPrice,
        diagnosticText: editedTicket.diagnosticText !== undefined 
          ? (editedTicket.diagnosticText.trim() || undefined) 
          : (detailedTicket.diagnosticText?.trim() || undefined),
        diagnosticPhotos: editedTicket.diagnosticPhotos !== undefined 
          ? editedTicket.diagnosticPhotos 
          : detailedTicket.diagnosticPhotos,
        diagnosticPhotosBefore: editedTicket.diagnosticPhotosBefore !== undefined
          ? editedTicket.diagnosticPhotosBefore
          : detailedTicket.diagnosticPhotosBefore,
        performedRepairs: editedTicket.performedRepairs !== undefined
          ? editedTicket.performedRepairs
          : (detailedTicket.performedRepairs ?? []),
        discountType: editedTicket.discountType !== undefined
          ? editedTicket.discountType
          : (detailedTicket.discountType ?? null),
        discountValue: editedTicket.discountValue !== undefined
          ? editedTicket.discountValue
          : (detailedTicket.discountValue ?? undefined),
      };

      // Resolve customer_id: editedTicket has priority (explicit customer change)
      let resolvedCustomerId: string | null = null;
      if (editedTicket.customerId !== undefined) {
        // editedTicket.customerId has priority (explicit change via "Změnit zákazníka")
        resolvedCustomerId = editedTicket.customerId;
      } else if (updated.customerId) {
        // Use customerId from updated (which may be from detailedTicket)
        resolvedCustomerId = updated.customerId;
      } else {
        // Try to find/create customer from snapshot
        resolvedCustomerId = await ensureCustomerIdForTicketSnapshot(
          {
            customer_phone: updated.customerPhone || null,
            customer_name: updated.customerName || null,
            customer_email: updated.customerEmail || null,
            customer_company: updated.customerCompany || null,
            customer_ico: updated.customerIco || null,
            customer_address_street: updated.customerAddressStreet || null,
            customer_address_city: updated.customerAddressCity || null,
            customer_address_zip: updated.customerAddressZip || null,
          },
          activeServiceId
        );
      }

      const payload: any = radekDetailu(
        updated,
        resolvedCustomerId,
        (editedTicket as any).expectedCompletionAt !== undefined ? (editedTicket as any).expectedCompletionAt : (detailedTicket as any).expected_completion_at,
      );
      // Typ a pole jen při jejich úpravě: databáze hodnoty ověřuje proti
      // nastavení a nezměněné pole staré zakázky tak nikdy neodmítne.
      if (editedTicket.deviceType !== undefined || editedTicket.deviceFields !== undefined) {
        const typ = editedTicket.deviceType !== undefined ? editedTicket.deviceType : (detailedTicket.deviceType ?? null);
        payload.device_type = typ || null;
        payload.device_fields = editedTicket.deviceFields ?? detailedTicket.deviceFields ?? {};
      }
      /* Záruku na opravu doplňuje databáze při vydání. Posílá se jen ruční
         přepis z úprav: hodnota v paměti může být starší než ta, kterou
         trigger zapsal při přepnutí stavu, a přepsala by ji. */
      if (editedTicket.warrantyUntil !== undefined) {
        payload.warranty_until = editedTicket.warrantyUntil || null;
      }
      
      // Audit: Log customer snapshot fields in payload
      devLog("[SaveTicket] PAYLOAD - Customer snapshot fields:", {
        customer_id: payload.customer_id,
        customer_name: payload.customer_name,
        customer_phone: payload.customer_phone,
        customer_email: payload.customer_email,
        customer_address_street: payload.customer_address_street,
        customer_address_city: payload.customer_address_city,
        customer_address_zip: payload.customer_address_zip,
        customer_company: payload.customer_company,
        customer_ico: payload.customer_ico,
        customer_info: payload.customer_info,
      });
      poslednPayload = payload;
      poslednUpraveny = updated;
      devLog("[SaveTicket] PAYLOAD (full)", payload);

      /* Souběžná úprava: realtime zakázce v paměti dorovná `version`, takže
         zámek verze níž projde i nad formulářem vyplněným před kolegovým
         uložením – a jeho změny by se tiše přepsaly. Proto se tu řádek
         přečte a porovná se základem z chvíle, kdy se kliklo na Upravit.
         Když se čtení nepovede (výpadek), jde se dál jako dřív: zápis sám
         skončí ve frontě nebo na zámku verze. */
      if (soubeh) {
        try {
          const { data: radek, error: chybaCteni } = await (supabase.from("tickets") as any)
            .select(SLOUPCE_DETAILU)
            .eq("id", detailedTicket.id)
            .eq("service_id", activeServiceId)
            .maybeSingle();
          if (!chybaCteni && radek) {
            const zDb = mapSupabaseTicketToTicketEx(radek);
            if (zmenilaSeVerze(soubeh.zaklad, zDb) && !jeNasZapis(zDb, soubeh.naseZapisy)) {
              // Co by po zápisu v řádku bylo – přes stejné mapování, ať se porovnává stejné se stejným.
              const zapisujeme = mapSupabaseTicketToTicketEx({ ...radek, ...payload });
              const konflikty = konfliktniPole(soubeh.zaklad, zDb, zapisujeme, soubeh.vynechat);
              if (konflikty.length > 0) {
                // bez-prekladu: záznam pro vývojáře
                devWarn("[SaveTicket] souběžná úprava", konflikty.map((p) => p.popisek));
                soubeh.onKonflikt({ zDb, zmeny: zmenenaPole(soubeh.zaklad, zDb, soubeh.vynechat), konflikty });
                devLog("[SaveTicket] END (souběh)");
                return false;
              }
            }
            /* Nic cizího by se nepřepsalo – zámek se opře o verzi, kterou jsme
               právě zkontrolovali. Vlastní okamžité zápisy (stav, technik)
               verzi zvýšily, a kdyby realtime nedorazil, hlásil by se
               zbytečný konflikt. Kdo zapíše mezi čtením a zápisem, na zámku
               narazí. */
            if (typeof zDb.version === "number") expectedVersion = zDb.version;
          }
        } catch (err) {
          // bez-prekladu: záznam pro vývojáře
          devWarn("[SaveTicket] kontrola souběhu se nepovedla, ukládám bez ní", err);
        }
      }

      devLog("[SaveTicket] Optimistic lock - expected version:", expectedVersion);
      
      // Build update query with optimistic locking
      let updateQuery = (supabase
        .from("tickets") as any)
        .update(payload)
        .eq("id", detailedTicket.id)
        .eq("service_id", activeServiceId);
      
      // Add version check for optimistic locking (if version is available)
      if (expectedVersion !== undefined) {
        updateQuery = updateQuery.eq("version", expectedVersion);
      }
      
      const zapsano = primyZapis("tickets", detailedTicket.id);
      const { data, error } = await updateQuery
        /* Celá sada sloupců, ne jen ty zapisované: z odpovědi se skládá řádek
           v paměti. Dřív v ní chyběla kontrola po opravě, zápůjčka a pobočka,
           takže po každém uložení detailu z obrazovky zmizely. */
        .select(SLOUPCE_DETAILU)
        /* maybeSingle(), ne single(): při souběžné úpravě se neaktualizuje
           žádný řádek (nesedí `version`) a single() by to ohlásil chybou
           PGRST116. Tu `jeTrvalaChyba` bere jako trvalou, takže se zápis ani
           nezařadil do fronty a uživatel viděl „Chyba při ukládání zakázky:
           JSON object requested…“ – a protože se nenačetla nová verze,
           další uložení selhalo úplně stejně a rozepsané změny nešlo dostat
           do databáze vůbec. Se `maybeSingle()` se propadne do větve níž,
           která zakázku znovu načte a řekne, co se stalo. */
        .maybeSingle();

      if (!error && data) zapsano(payload);
      devLog("[SaveTicket] RESULT", { data, error, expectedVersion });

      if (error) {
        console.error("[SaveTicket] update error", error);
        if (!jeTrvalaChyba(error)) {
          devLog("[SaveTicket] END (do fronty)");
          return doFrontyAHotovo(payload, error);
        }
        showToast(tr("Chyba při ukládání zakázky: {message}", { message: error.message }), "error");
        devLog("[SaveTicket] END (error)");
        return false;
      }

      // Detect conflict: no error but no data returned (0 rows updated due to version mismatch)
      if (!data && expectedVersion !== undefined) {
        devWarn("[SaveTicket] CONFLICT DETECTED - no data returned, version mismatch likely");
        showToast(tr("Zakázku mezitím upravil někdo jiný. Vaše rozepsané změny jsem nechal v okně – zkontrolujte je a uložte znovu."), "error");
        
        // Re-fetch the ticket from DB
        try {
          const refreshedTicket = await refetchTicketById(detailedTicket.id);
          if (refreshedTicket) {
            /* Sloučit s pamětí, ne převzít celou: neuložené opravy z fronty
               a rozepsaná diagnostika by jinak z obrazovky zmizely. */
            setCloudTickets((prev) =>
              prev.map((t) => (t.id === detailedTicket.id ? (sloucitZDb ? sloucitZDb(t, refreshedTicket) : refreshedTicket) : t))
            );
            /* Jen čerstvý základ (a s ním nová `version`), ne konec úprav:
               `onSuccess` by zavřel režim úprav a rozepsané změny smazal –
               po hlášce „zkontrolujte je a uložte znovu“ by nebylo co. */
            onConflict?.(refreshedTicket);
            devLog("[SaveTicket] END (conflict - refreshed)");
            return false; // Return false to indicate conflict, not success
          }
        } catch (refetchError) {
          console.error("[SaveTicket] Error re-fetching ticket after conflict:", refetchError);
        }
        
        devLog("[SaveTicket] END (conflict)");
        return false;
      }

      if (!data) {
        console.error("[SaveTicket] update returned no data (and no version check was used)");
        showToast(tr("Chyba: server nevrátil data"), "error");
        devLog("[SaveTicket] END (no data)");
        return false;
      }

      // Check if customer_id changed and dispatch refresh event
      const oldCustomerId = detailedTicket.customerId || null;
      const newCustomerId = data.customer_id || null;
      if (oldCustomerId !== newCustomerId) {
        devLog("[SaveTicket] Customer ID changed:", { oldCustomerId, newCustomerId });
        window.dispatchEvent(
          new CustomEvent("jobsheet:customer-tickets-refresh", {
            detail: { customerId: newCustomerId, oldCustomerId },
          })
        );
      }

      const updatedTicket = mapSupabaseTicketToTicketEx(data);
      devLog("[SaveTicket] cloudTickets updated:", {
        ticketId: updatedTicket.id,
        performedRepairs: updatedTicket.performedRepairs,
        diagnosticText: updatedTicket.diagnosticText,
        diagnosticPhotos: updatedTicket.diagnosticPhotos,
        fromSelect: true
      });
      setCloudTickets((prev) => prev.map((t) => (t.id === detailedTicket.id ? updatedTicket : t)));
      onSuccess(updatedTicket);
      devLog("[SaveTicket] END");
      return true;
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : tr("Neznámá chyba");
      console.error("[SaveTicket] update exception", err);
      if (!jeTrvalaChyba(err) && poslednPayload) {
        devLog("[SaveTicket] END (do fronty)");
        return doFrontyAHotovo(poslednPayload, err);
      }
      showToast(tr("Chyba při ukládání zakázky: {errorMessage}", { errorMessage }), "error");
      devLog("[SaveTicket] END");
      return false;
    }
  }, [activeServiceId, setCloudTickets, refetchTicketById, sloucitZDb]);

  return {
    createTicket,
    saveTicketChanges,
    /** Právě běží založení zakázky – tlačítko Vytvořit je mezitím vypnuté. */
    zakladaSe,
  };
}

