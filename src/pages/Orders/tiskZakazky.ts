/**
 * Tisk a export dokumentů zakázky (zakázkový list, záruční list, diagnostický
 * protokol, smlouva o zápůjčce). Vyneseno z Orders.tsx beze změny obsahu.
 */
import { isJobiDocsRunning, launchJobiDocsApp, printDocument, exportDocument, stavTisku, type DocTypeForPrint } from "../../lib/jobidocs";
import { ticketDocumentData, type DocumentData } from "../../lib/documentData";
import { showToast, showPersistentToast } from "../../components/Toast";
import { supabase } from "../../lib/supabaseClient";
import { fotkyDoDokumentu } from "../../lib/podepsaneFotky";
import { isWeb } from "../../lib/platform";
import { companyDataForBranch, getCachedBranch } from "../../lib/branches";
import { companyDataForFirma, getCachedFirma } from "../../lib/firmy";
import { printDocumentInBrowser, type WebPrintDocType } from "../../lib/webPrint";
import { stahnoutDokumentJakoPdf } from "../../lib/pdfServer";
import { nastartujJobiDocs, spustDesktopovyDokument, spustWebovyDokument, type ZavislostiDokumentu } from "../../lib/tiskDokumentu";
import { safeLoadCompanyData } from "../../lib/companyData";
import { trackDocumentAction } from "../../lib/documentTelemetry";
import { ensurePortalToken } from "../../lib/portal";
import { zarucniDobaProTisk } from "../../lib/documentHelpers";
import { nactiPodpisPrevzeti } from "../../lib/souhlasPrevzeti";
import type { TicketEx } from "./typy";
import { typyZarizeniServisu } from "../../lib/typyZarizeniCache";

import { textChyby } from "../../utils/errorNormalizer";
// Tisk a export PDF probíhají přes JobiDocs (localhost:3847); ve webové verzi přes tiskový dialog prohlížeče.
// Jobi posílá typovaná data dokumentu, šablonu i formátování drží JobiDocs.

export type DocMode = "print" | "export";

export function ticketDocData(ticket: TicketEx, docType: DocTypeForPrint): DocumentData {
  const t = ticket as TicketEx & { completed_at?: string | null };
  const completedAt = t.completed_at ?? (docType === "zarucni_list" ? new Date().toISOString() : undefined);
  const serviceId = (ticket as any).service_id as string | null | undefined;
  // Adresa, telefon a e-mail pobočky mají na dokumentu přednost před firemními.
  const branch = getCachedBranch(serviceId, ticket.branchId);
  // Délku záruky si servis nastavuje v dokumentech, ne u zakázky. Bez ní
  // zůstávala na záručním listu ve větě „poskytuje servis záruku … měsíců“
  // díra místo čísla.
  const zaruka = zarucniDobaProTisk(serviceId);
  // Firma zakázky (Nastavení → Firmy) přepíše subjekt: název, IČO, DIČ, sídlo a účet.
  const firma = getCachedFirma(serviceId, ticket.firmaId);
  return ticketDocumentData(ticket, companyDataForFirma(companyDataForBranch(safeLoadCompanyData(), branch), firma), {
    completedAt,
    warrantyMonths: zaruka?.months,
    warrantyDays: zaruka?.days,
    typyZarizeni: typyZarizeniServisu(serviceId),
    misto: docType === "zakazkovy_list" ? "zakazkovyList" : "protokol",
  });
}

/**
 * Skutečné napojení na okolí (JobiDocs, nativní dialog, hlášky).
 * Vlastní logika je v src/lib/tiskDokumentu.ts, aby šla otestovat – tady
 * zůstává jen to, co se v testu stejně nahradit nedá.
 */
export const zavislostiDokumentu: ZavislostiDokumentu = {
  jobiDocsBezi: isJobiDocsRunning,
  spustJobiDocs: launchJobiDocsApp,
  stavTisku,
  tisk: printDocument,
  exportPdf: exportDocument,
  vyberCilovySoubor: async (vychoziNazev) => {
    const { save } = await import("@tauri-apps/plugin-dialog");
    return save({
      defaultPath: vychoziNazev,
      filters: [{ name: "PDF", extensions: ["pdf"] }, { name: "All Files", extensions: ["*"] }],
    });
  },
  tiskVProhlizeci: (docType, sid, data) => printDocumentInBrowser(docType as WebPrintDocType, sid, data),
  exportPdfVProhlizeci: (docType, sid, data) => stahnoutDokumentJakoPdf(docType as WebPrintDocType, sid, data),
  pripravFotky: async (data) => {
    let out = data;
    if (data.photos && data.photos.length > 0) out = { ...out, photos: await fotkyDoDokumentu(supabase, data.photos) };
    // Podpis převzetí jde do dokumentu jako data URL stejně jako fotky; když
    // se stáhnout nepovede, kolonka zůstane bez obrázku (text souhlasu ano).
    if (data.intakeSignature) {
      const [podpis] = await fotkyDoDokumentu(supabase, [data.intakeSignature]);
      out = { ...out, intakeSignature: podpis };
    }
    return out;
  },
  hlaska: showToast,
  hotovyExport: showExportSuccessToast,
  telemetrie: trackDocumentAction,
  ted: () => performance.now(),
};

/** Běží JobiDocs, nebo se ho podařilo spustit? Pro tisk mimo zakázky (faktury). */
export function zajistiJobiDocs(): Promise<boolean> {
  return nastartujJobiDocs(zavislostiDokumentu);
}

export async function runWebDocument(mode: DocMode, docType: DocTypeForPrint, sid: string, data: DocumentData) {
  return spustWebovyDokument(mode, docType, sid, data, zavislostiDokumentu);
}

export async function runDesktopDocument(mode: DocMode, docType: DocTypeForPrint, sid: string, data: DocumentData, defaultFileName: string) {
  return spustDesktopovyDokument(mode, docType, sid, data, defaultFileName, zavislostiDokumentu);
}

export const TICKET_DOC_FILE_PREFIX: Partial<Record<DocTypeForPrint, string>> = {
  zakazkovy_list: "zakazka",
  zarucni_list: "zarucni-list",
  diagnosticky_protokol: "diagnostika",
  smlouva_zapujcka: "zapujcka",
};

/**
 * Kdy se diagnostika zakázky naposledy změnila (z historie zakázky).
 * Dřív se na protokol dávalo „dnes“, takže každý tisk ukázal jiné datum
 * a u reklamace to s datem přijetí vůbec nesedělo. Bez záznamu v historii
 * (starší nebo importované zakázky) vrací undefined a řádek se skryje.
 */
export async function nactiDatumDiagnostiky(ticketId: string): Promise<string | undefined> {
  if (!supabase) return undefined;
  try {
    const { data } = await (supabase as any).from("ticket_history").select("created_at, details").eq("ticket_id", ticketId).order("created_at", { ascending: false }).limit(300);
    const radky = (data ?? []) as Array<{ created_at: string; details: { changes?: Record<string, unknown> } | null }>;
    return radky.find((r) => r.details?.changes && typeof r.details.changes === "object" && "diagnostic_text" in r.details.changes)?.created_at;
  } catch {
    return undefined;
  }
}

/**
 * `cisla` přepíše číslo dokladu – diagnostický protokol tištěný z reklamace
 * nese číslo reklamace a číslo zakázky jako „Původní zakázka“.
 */
export async function runTicketDocument(mode: DocMode, docType: DocTypeForPrint, ticket: TicketEx, serviceId?: string | null, cisla?: { number: string; relatedNumber?: string; prijato?: string }) {
  const sid = serviceId ?? undefined;
  if (!sid) {
    showToast(mode === "print" ? "Vyberte servis pro tisk." : "Vyberte servis pro export.", "error");
    return;
  }
  // Odkaz na zákaznický portál do dokumentu (QR „Stav zakázky online“ v JobiDocs).
  // Token vzniká při prvním tisku; když RPC selže (starší server), tiskne se bez něj.
  let withToken = ticket;
  if (!ticket.portalToken) {
    try {
      const token = await ensurePortalToken(ticket.id);
      withToken = { ...ticket, portalToken: token };
    } catch {
      /* bez portálu */
    }
  }
  // Zakázkový list: podpis zákazníka a elektronické odsouhlasení z webu do
  // kolonky převzetí. Čte se zvlášť – v seznamu ani v detailu nejsou.
  if (docType === "zakazkovy_list") {
    try {
      withToken = { ...withToken, ...(await nactiPodpisPrevzeti(ticket.id)) };
    } catch {
      /* tiskne se bez podpisu */
    }
  }
  const zakladData = ticketDocData(withToken, docType);
  let data = cisla ? { ...zakladData, number: cisla.number, relatedNumber: cisla.relatedNumber } : zakladData;
  if (docType === "diagnosticky_protokol") {
    // „Přijato“ u reklamace = přijetí reklamace (ne založení původní zakázky);
    // „Diagnostika provedena“ = poslední úprava diagnostiky, ne den tisku.
    const diagnosed = ticket.diagnosticText ? await nactiDatumDiagnostiky(ticket.id) : undefined;
    data = { ...data, dates: { ...data.dates, ...(cisla?.prijato ? { received: cisla.prijato } : {}), diagnosed } };
  }
  if (isWeb()) return runWebDocument(mode, docType, sid, data);
  return runDesktopDocument(mode, docType, sid, data, `${TICKET_DOC_FILE_PREFIX[docType] ?? docType}-${cisla?.number ?? ticket.code}.pdf`);
}

export async function exportTicketToPDF(ticket: TicketEx, serviceId?: string | null) {
  return runTicketDocument("export", "zakazkovy_list", ticket, serviceId);
}

export async function printTicket(ticket: TicketEx, serviceId?: string | null) {
  return runTicketDocument("print", "zakazkovy_list", ticket, serviceId);
}

export async function exportDiagnosticProtocolToPDF(ticket: TicketEx, serviceId?: string | null, cisla?: { number: string; relatedNumber?: string; prijato?: string }) {
  return runTicketDocument("export", "diagnosticky_protokol", ticket, serviceId, cisla);
}

export async function printDiagnosticProtocol(ticket: TicketEx, serviceId?: string | null, cisla?: { number: string; relatedNumber?: string; prijato?: string }) {
  return runTicketDocument("print", "diagnosticky_protokol", ticket, serviceId, cisla);
}

export async function printZapujcku(ticket: TicketEx, serviceId?: string | null) {
  return runTicketDocument("print", "smlouva_zapujcka", ticket, serviceId);
}

export async function exportZapujckuToPDF(ticket: TicketEx, serviceId?: string | null) {
  return runTicketDocument("export", "smlouva_zapujcka", ticket, serviceId);
}

export async function exportWarrantyToPDF(ticket: TicketEx, serviceId?: string | null) {
  return runTicketDocument("export", "zarucni_list", ticket, serviceId);
}

export async function printWarranty(ticket: TicketEx, serviceId?: string | null) {
  return runTicketDocument("print", "zarucni_list", ticket, serviceId);
}

export function showExportSuccessToast(filePath: string) {
  const shortPath = filePath.replace(/^.*[/\\]/, "");
  // Ve webu soubor jen spadne do složky Stažené – není co otevírat ve Finderu.
  if (isWeb()) {
    showToast(`PDF uložen: ${shortPath}`, "success");
    return;
  }
  showPersistentToast(`PDF uložen: ${shortPath}`, "success", {
    actionLabel: "Otevřít složku",
    onAction: async () => {
      try {
        const { revealItemInDir } = await import("@tauri-apps/plugin-opener");
        await revealItemInDir(filePath);
      } catch (err) {
        showToast("Nelze otevřít složku: " + (textChyby(err)), "error");
      }
    },
  });
}

export async function quickPrintFromList(
  ticket: TicketEx,
  docType: "ticket" | "diagnostic" | "warranty",
  serviceId: string | null
) {
  if (docType === "ticket") await printTicket(ticket, serviceId);
  else if (docType === "diagnostic") await printDiagnosticProtocol(ticket, serviceId);
  else await printWarranty(ticket, serviceId);
}
