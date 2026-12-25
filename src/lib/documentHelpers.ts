import type { WarrantyClaimRow } from "../pages/Orders/hooks/useWarrantyClaims";
import { supabase } from "./supabaseClient";
import { STORAGE_KEYS } from "../constants/storageKeys";

// ---------------------------------------------------------------------------
// DocumentsConfig contract – shared type across Jobi and JobiDocs
// ---------------------------------------------------------------------------

export type DocumentDesignType = "classic" | "modern" | "minimal" | "professional";
export type ColorMode = "color" | "bw";

export interface DocumentSectionConfig {
  includeServiceInfo?: boolean;
  includeCustomerInfo?: boolean;
  includeDeviceInfo?: boolean;
  includeRepairs?: boolean;
  includeDiagnostic?: boolean;
  includeDiagnosticText?: boolean;
  includePhotos?: boolean;
  includeDates?: boolean;
  design?: DocumentDesignType;
  sectionOrder?: string[];
  sectionWidths?: Record<string, string>;
  sectionSide?: Record<string, "left" | "right">;
  sectionStyles?: Record<string, string>;
  sectionFields?: Record<string, Record<string, boolean>>;
  customBlocks?: Record<string, {
    type?: string;
    content?: string;
    showHeading?: boolean;
    headingText?: string;
    showHeadingLine?: boolean;
  }>;
}

export interface AutoPrintConfig {
  ticketListOnCreate?: boolean;
  ticketListOnStatusKey?: string | null;
  warrantyOnCreate?: boolean;
  warrantyOnStatusKey?: string | null;
  prijetiReklamaceOnCreate?: boolean;
  prijetiReklamaceOnStatusKey?: string | null;
  vydaniReklamaceOnStatusKey?: string | null;
}

/**
 * Které doklady reklamace se mají samy vytisknout při přepnutí do stavu `next`
 * (Nastavení → JobiDocs a automatický tisk). Do 12/2026 se tyhle dvě volby
 * daly nastavit, ale při změně stavu reklamace je nic nečetlo.
 */
export function dokladyReklamaceProStav(
  autoPrint: AutoPrintConfig | null | undefined,
  next: string
): Array<"prijemka_reklamace" | "vydejka_reklamace"> {
  if (!autoPrint || !next) return [];
  const doklady: Array<"prijemka_reklamace" | "vydejka_reklamace"> = [];
  if (autoPrint.prijetiReklamaceOnStatusKey === next) doklady.push("prijemka_reklamace");
  if (autoPrint.vydaniReklamaceOnStatusKey === next) doklady.push("vydejka_reklamace");
  return doklady;
}

export interface WarrantyCertificateExtras {
  includeWarranty?: boolean;
  warrantyType?: "unified" | "custom";
  warrantyUnifiedDuration?: number;
  warrantyUnifiedUnit?: "days" | "months" | "years";
  warrantyCustomText?: string;
}

export interface DocumentsConfig {
  ticketList?: DocumentSectionConfig;
  diagnosticProtocol?: DocumentSectionConfig;
  warrantyCertificate?: DocumentSectionConfig & WarrantyCertificateExtras;
  autoPrint?: AutoPrintConfig;
  colorMode?: ColorMode;
  designAccentColor?: string;
  designPrimaryColor?: string;
  designSecondaryColor?: string;
  designHeaderBg?: string;
  designSectionBorder?: string;
  logoUrl?: string;
  stampUrl?: string;
  letterheadPdfUrl?: string;
  logoSize?: number;
  stampSize?: number;
  deviceInfoConfig?: unknown;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// Proměnné pro JobiDocs v2 staví src/lib/documentData.ts (DocumentData); starší
// plochý slovník proměnných byl odstraněn 6. 9. – nikdo ho nevolal.

/** Sestaví proměnné pro dokument příjemky/výdejky reklamace (JobiDocs šablona). */
export function buildClaimVariablesForJobiDocs(claim: WarrantyClaimRow, originalTicketCode: string = ""): Record<string, string> {
  const addr = [claim.customer_address_street, claim.customer_address_city, claim.customer_address_zip].filter(Boolean).join(", ");
  return {
    complaint_code: claim.code ?? "",
    reclamation_code: claim.code ?? "",
    original_ticket_code: originalTicketCode || "",
    ticket_code: originalTicketCode || "",
    customer_name: claim.customer_name ?? "",
    customer_phone: claim.customer_phone ?? "",
    customer_email: claim.customer_email ?? "",
    customer_address: addr,
    device_name: claim.device_label ?? "",
    device_serial: claim.device_serial ?? "",
    device_imei: claim.device_imei ?? "",
    device_state: claim.device_condition ?? "",
    device_problem: claim.notes ?? "",
  };
}

// ---------------------------------------------------------------------------
// Documents config loading
// ---------------------------------------------------------------------------

const DEFAULT_DOCUMENTS_CONFIG = {
  ticketList: {
    includeServiceInfo: true,
    includeCustomerInfo: true,
    includeDeviceInfo: true,
    includeRepairs: true,
    includeDiagnostic: false,
    includePhotos: false,
    includeDates: true,
  },
  diagnosticProtocol: {
    includeServiceInfo: true,
    includeCustomerInfo: true,
    includeDeviceInfo: true,
    includeDiagnosticText: true,
    includePhotos: true,
    includeDates: true,
  },
  warrantyCertificate: {
    includeServiceInfo: true,
    includeCustomerInfo: true,
    includeDeviceInfo: true,
    includeRepairs: true,
    includeDates: true,
  },
};

export async function loadDocumentsConfigFromDB(serviceId: string | null): Promise<any | null> {
  return (await nactiKonfiguraciDokumentu(serviceId)).config;
}

/**
 * Nastavení pro automatický tisk. Výpadek hned po založení zakázky se jednou
 * zopakuje; `chyba` = neví se, jestli se mělo tisknout, a obsluha to má vědět.
 */
export async function nactiKonfiguraciProTisk(serviceId: string | null, pauzaMs = 1500): Promise<{ config: any | null; chyba: boolean }> {
  const prvni = await nactiKonfiguraciDokumentu(serviceId);
  if (!prvni.chyba) return prvni;
  await new Promise((ok) => setTimeout(ok, pauzaMs));
  return nactiKonfiguraciDokumentu(serviceId);
}

async function nactiKonfiguraciDokumentu(serviceId: string | null): Promise<{ config: any | null; chyba: boolean }> {
  if (!supabase || !serviceId) return { config: null, chyba: false };
  const nic = { config: null, chyba: false };

  try {
    const { data, error } = await supabase
      .from("service_document_settings")
      .select("config")
      .eq("service_id", serviceId)
      .maybeSingle();

    if (error) return { config: null, chyba: true };
    if (!data) return nic;

    const typedData = data as { config: any };
    if (!typedData.config) return nic;
    const parsed = typedData.config as any;

    const config = {
      ticketList: {
        includeServiceInfo: typeof parsed?.ticketList?.includeServiceInfo === "boolean" ? parsed.ticketList.includeServiceInfo : DEFAULT_DOCUMENTS_CONFIG.ticketList.includeServiceInfo,
        includeCustomerInfo: typeof parsed?.ticketList?.includeCustomerInfo === "boolean" ? parsed.ticketList.includeCustomerInfo : DEFAULT_DOCUMENTS_CONFIG.ticketList.includeCustomerInfo,
        includeDeviceInfo: typeof parsed?.ticketList?.includeDeviceInfo === "boolean" ? parsed.ticketList.includeDeviceInfo : DEFAULT_DOCUMENTS_CONFIG.ticketList.includeDeviceInfo,
        includeRepairs: typeof parsed?.ticketList?.includeRepairs === "boolean" ? parsed.ticketList.includeRepairs : DEFAULT_DOCUMENTS_CONFIG.ticketList.includeRepairs,
        includeDiagnostic: typeof parsed?.ticketList?.includeDiagnostic === "boolean" ? parsed.ticketList.includeDiagnostic : DEFAULT_DOCUMENTS_CONFIG.ticketList.includeDiagnostic,
        includePhotos: typeof parsed?.ticketList?.includePhotos === "boolean" ? parsed.ticketList.includePhotos : DEFAULT_DOCUMENTS_CONFIG.ticketList.includePhotos,
        includeDates: typeof parsed?.ticketList?.includeDates === "boolean" ? parsed.ticketList.includeDates : DEFAULT_DOCUMENTS_CONFIG.ticketList.includeDates,
      },
      diagnosticProtocol: {
        includeServiceInfo: typeof parsed?.diagnosticProtocol?.includeServiceInfo === "boolean" ? parsed.diagnosticProtocol.includeServiceInfo : DEFAULT_DOCUMENTS_CONFIG.diagnosticProtocol.includeServiceInfo,
        includeCustomerInfo: typeof parsed?.diagnosticProtocol?.includeCustomerInfo === "boolean" ? parsed.diagnosticProtocol.includeCustomerInfo : DEFAULT_DOCUMENTS_CONFIG.diagnosticProtocol.includeCustomerInfo,
        includeDeviceInfo: typeof parsed?.diagnosticProtocol?.includeDeviceInfo === "boolean" ? parsed.diagnosticProtocol.includeDeviceInfo : DEFAULT_DOCUMENTS_CONFIG.diagnosticProtocol.includeDeviceInfo,
        includeDiagnosticText: typeof parsed?.diagnosticProtocol?.includeDiagnosticText === "boolean" ? parsed.diagnosticProtocol.includeDiagnosticText : DEFAULT_DOCUMENTS_CONFIG.diagnosticProtocol.includeDiagnosticText,
        includePhotos: typeof parsed?.diagnosticProtocol?.includePhotos === "boolean" ? parsed.diagnosticProtocol.includePhotos : DEFAULT_DOCUMENTS_CONFIG.diagnosticProtocol.includePhotos,
        includeDates: typeof parsed?.diagnosticProtocol?.includeDates === "boolean" ? parsed.diagnosticProtocol.includeDates : DEFAULT_DOCUMENTS_CONFIG.diagnosticProtocol.includeDates,
      },
      warrantyCertificate: {
        includeServiceInfo: typeof parsed?.warrantyCertificate?.includeServiceInfo === "boolean" ? parsed.warrantyCertificate.includeServiceInfo : DEFAULT_DOCUMENTS_CONFIG.warrantyCertificate.includeServiceInfo,
        includeCustomerInfo: typeof parsed?.warrantyCertificate?.includeCustomerInfo === "boolean" ? parsed.warrantyCertificate.includeCustomerInfo : DEFAULT_DOCUMENTS_CONFIG.warrantyCertificate.includeCustomerInfo,
        includeDeviceInfo: typeof parsed?.warrantyCertificate?.includeDeviceInfo === "boolean" ? parsed.warrantyCertificate.includeDeviceInfo : DEFAULT_DOCUMENTS_CONFIG.warrantyCertificate.includeDeviceInfo,
        includeRepairs: typeof parsed?.warrantyCertificate?.includeRepairs === "boolean" ? parsed.warrantyCertificate.includeRepairs : DEFAULT_DOCUMENTS_CONFIG.warrantyCertificate.includeRepairs,
        includeDates: typeof parsed?.warrantyCertificate?.includeDates === "boolean" ? parsed.warrantyCertificate.includeDates : DEFAULT_DOCUMENTS_CONFIG.warrantyCertificate.includeDates,
        // Délka záruky se dřív z načteného configu ztrácela, takže na
        // záručním listu chybělo číslo, které si servis nastavil.
        warrantyType: parsed?.warrantyCertificate?.warrantyType,
        warrantyUnifiedDuration: parsed?.warrantyCertificate?.warrantyUnifiedDuration,
        warrantyUnifiedUnit: parsed?.warrantyCertificate?.warrantyUnifiedUnit,
        warrantyCustomText: parsed?.warrantyCertificate?.warrantyCustomText,
      },
      autoPrint: parsed?.autoPrint ? {
        ticketListOnCreate: !!parsed.autoPrint.ticketListOnCreate,
        ticketListOnStatusKey: parsed.autoPrint.ticketListOnStatusKey ?? null,
        warrantyOnCreate: !!parsed.autoPrint.warrantyOnCreate,
        warrantyOnStatusKey: parsed.autoPrint.warrantyOnStatusKey ?? null,
        prijetiReklamaceOnCreate: !!parsed.autoPrint.prijetiReklamaceOnCreate,
        prijetiReklamaceOnStatusKey: parsed.autoPrint.prijetiReklamaceOnStatusKey ?? null,
        vydaniReklamaceOnStatusKey: parsed.autoPrint.vydaniReklamaceOnStatusKey ?? null,
      } : undefined,
    };
    return { config, chyba: false };
  } catch {
    return { config: null, chyba: true };
  }
}

export function safeLoadDocumentsConfig(): any {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.DOCUMENTS_CONFIG);
    if (!raw) return { ...DEFAULT_DOCUMENTS_CONFIG };
    const parsed = JSON.parse(raw);
    return {
      ticketList: {
        includeServiceInfo: parsed?.ticketList?.includeServiceInfo !== false,
        includeCustomerInfo: parsed?.ticketList?.includeCustomerInfo !== false,
        includeDeviceInfo: parsed?.ticketList?.includeDeviceInfo !== false,
        includeRepairs: parsed?.ticketList?.includeRepairs !== false,
        includeDiagnostic: parsed?.ticketList?.includeDiagnostic === true,
        includePhotos: parsed?.ticketList?.includePhotos === true,
        includeDates: parsed?.ticketList?.includeDates !== false,
      },
      diagnosticProtocol: {
        includeServiceInfo: parsed?.diagnosticProtocol?.includeServiceInfo !== false,
        includeCustomerInfo: parsed?.diagnosticProtocol?.includeCustomerInfo !== false,
        includeDeviceInfo: parsed?.diagnosticProtocol?.includeDeviceInfo !== false,
        includeDiagnosticText: parsed?.diagnosticProtocol?.includeDiagnosticText !== false,
        includePhotos: parsed?.diagnosticProtocol?.includePhotos !== false,
        includeDates: parsed?.diagnosticProtocol?.includeDates !== false,
      },
      warrantyCertificate: {
        includeServiceInfo: parsed?.warrantyCertificate?.includeServiceInfo !== false,
        includeCustomerInfo: parsed?.warrantyCertificate?.includeCustomerInfo !== false,
        includeDeviceInfo: parsed?.warrantyCertificate?.includeDeviceInfo !== false,
        includeRepairs: parsed?.warrantyCertificate?.includeRepairs !== false,
        includeDates: parsed?.warrantyCertificate?.includeDates !== false,
      },
    };
  } catch {
    return { ...DEFAULT_DOCUMENTS_CONFIG };
  }
}
