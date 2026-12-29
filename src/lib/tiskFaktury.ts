/**
 * Tisk faktury mimo stránku Faktury.
 *
 * `dataFakturyProTisk` skládá doklad pro tisk, náhled i export na jednom
 * místě; `vytiskniFakturuPoZaplaceni` ji po platbě u pultu pošle rovnou na
 * tiskárnu (desktop přes JobiDocs, web přes tiskový dialog prohlížeče).
 */
import { typedSupabase } from "./typedSupabase";
import { companyDataForBranch, getCachedBranch } from "./branches";
import { companyDataForFirma, getCachedFirma, zajistiFirmuDokladu } from "./firmy";
import { safeLoadCompanyData } from "./companyData";
import { invoiceDocumentData, type DocumentData } from "./documentData";
import { formatJobiDocsErrorForUser, printDocument } from "./jobidocs";
import { printDocumentInBrowser } from "./webPrint";
import { isWeb } from "./platform";
import type { Invoice } from "../pages/Invoices/types";

export async function dataFakturyProTisk(inv: Invoice, serviceId: string | null, servisPlatce: boolean): Promise<DocumentData> {
  // Chyba čtení položek se musí vyhodit: doklad bez řádků by se s hlavičkou
  // a celkovou částkou vytiskl a nikdo by nepoznal, že v něm něco chybí.
  const { data: polozky, error } = await typedSupabase.from("invoice_items").select("*").eq("invoice_id", inv.id).order("sort_order");
  if (error) throw new Error("Položky dokladu se nepodařilo načíst, tisk jsem zastavil.");
  let souvisejici: string | undefined;
  if (inv.related_invoice_id) {
    const { data } = await typedSupabase.from("invoices").select("number").eq("id", inv.related_invoice_id).maybeSingle();
    souvisejici = data?.number ?? undefined;
  }
  // Prázdné pole dodavatele doplní doklad z firemních údajů – musí to být údaje
  // firmy faktury, jinak by neplátci bez DIČ přibylo DIČ hlavní firmy.
  const cd = companyDataForFirma(companyDataForBranch(safeLoadCompanyData(), getCachedBranch(serviceId, inv.branch_id)), getCachedFirma(serviceId, inv.firma_id));
  // Číslo zakázky na doklad; souhrnná faktura (víc zakázek) ho nemá.
  let kodZakazky: string | undefined;
  if (inv.ticket_id) {
    const { data } = await typedSupabase.from("tickets").select("code").eq("id", inv.ticket_id).maybeSingle();
    kodZakazky = data?.code?.trim() || undefined;
  }
  // Firma faktury, která není plátce DPH, vypne rekapitulaci i v servisu plátce.
  return invoiceDocumentData(inv, polozky ?? [], cd, servisPlatce && cd.vatPayer !== false, kodZakazky, souvisejici);
}

/** Tisknout jde jen vystavený doklad – koncept nemá platné číslo. */
const VYSTAVENE = new Set(["issued", "sent", "paid", "overdue"]);

export type VysledekTiskuFaktury = { stav: "vytisteno" } | { stav: "koncept" } | { stav: "chyba"; duvod: string };

export async function vytiskniFakturuPoZaplaceni(serviceId: string, invoiceId: string, zajistiJobiDocs: () => Promise<boolean>): Promise<VysledekTiskuFaktury> {
  const [{ data: inv, error }, { data: servis, error: chybaServisu }] = await Promise.all([
    typedSupabase.from("invoices").select("*").eq("id", invoiceId).maybeSingle(),
    typedSupabase.from("services").select("vat_payer").eq("id", serviceId).maybeSingle(),
  ]);
  if (error || chybaServisu || !inv) return { stav: "chyba", duvod: "fakturu se nepodařilo načíst" };
  if (!VYSTAVENE.has(inv.status)) return { stav: "koncept" };
  await zajistiFirmuDokladu(serviceId, inv.firma_id ?? null);
  const data = await dataFakturyProTisk(inv as Invoice, serviceId, (servis as { vat_payer?: boolean } | null)?.vat_payer !== false);
  if (isWeb()) {
    await printDocumentInBrowser("faktura", serviceId, data);
    return { stav: "vytisteno" };
  }
  if (!(await zajistiJobiDocs())) return { stav: "chyba", duvod: "JobiDocs se nepodařilo spustit" };
  const r = await printDocument("faktura", serviceId, data);
  return r.ok ? { stav: "vytisteno" } : { stav: "chyba", duvod: formatJobiDocsErrorForUser(r.error) };
}
