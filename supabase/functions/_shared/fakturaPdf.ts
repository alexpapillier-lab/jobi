/**
 * Faktura jako HTML a PDF na serveru – stejná šablona JobiDocs jako tisk v aplikaci.
 *
 * Používá API na faktury (api-invoices) i odkaz na fakturu pro zákazníka
 * (faktura-odkaz). Hotové PDF se uloží do soukromého bucketu faktury-pdf
 * a znovu se dělá jen po změně faktury nebo šablony.
 */
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { splatnostDni } from "./splatnost.ts";
import { pdfZHtml } from "./fakturaJobiOdeslani.ts";
import { invoiceDocumentData, type FirmaProDoklad, type PolozkaProDoklad } from "./fakturaDokument.ts";
import { documentsFromConfig, normalizeDocuments, renderDocument, templateFor } from "./generovane/jobidocs.js";
import { platceDokladu, udajeDodavatele, type RadekFaktury, type RadekFirmy, type RadekPobocky } from "./fakturyApi.ts";

const BUCKET = "faktury-pdf";
/** Zvýšit při změně výstupu PDF, který se nepozná z faktury ani šablony. */
const VERZE_PDF = "1";

// deno-lint-ignore no-explicit-any
type Svc = SupabaseClient<any, any, any>;
export type NastaveniFaktury = Awaited<ReturnType<typeof nastaveniServisu>>;

/** Nastavení servisu potřebné pro fakturu: DPH, údaje firmy, výchozí stav. */
export async function nastaveniServisu(svc: Svc, sid: string) {
  const [{ data: s }, { data: ss }] = await Promise.all([
    svc.from("services").select("vat_payer, default_vat_rate").eq("id", sid).maybeSingle(),
    svc.from("service_settings").select("config").eq("service_id", sid).maybeSingle(),
  ]);
  const servis = (s ?? {}) as { vat_payer?: boolean | null; default_vat_rate?: number | string | null };
  const config = ((ss as { config?: Record<string, unknown> } | null)?.config ?? {}) as Record<string, unknown>;
  const platceDph = servis.vat_payer ?? true;
  const sazba = Number(servis.default_vat_rate ?? 21);
  return {
    platceDph,
    vychoziSazba: platceDph ? (Number.isFinite(sazba) ? sazba : 21) : 0,
    vychoziStav: config.apiFakturyVychoziStav === "issued" ? "issued" as const : "draft" as const,
    firma: (config.companyData ?? {}) as FirmaProDoklad,
    splatnostDni: splatnostDni(config),
  };
}

export async function nactiPolozky(svc: Svc, invoiceId: string): Promise<PolozkaProDoklad[]> {
  const { data, error } = await svc.from("invoice_items")
    .select("sort_order, name, qty, unit, unit_price, vat_rate, line_total, unit_price_gross")
    .eq("invoice_id", invoiceId).order("sort_order");
  if (error) throw new Error(error.message);
  return (data ?? []) as PolozkaProDoklad[];
}

/** Číslo zakázky a související faktury pro odpověď. */
export async function souvisejici(svc: Svc, sid: string, f: RadekFaktury, platceDph: boolean) {
  const [zak, rel] = await Promise.all([
    f.ticket_id ? svc.from("tickets").select("code").eq("id", f.ticket_id).eq("service_id", sid).maybeSingle() : Promise.resolve({ data: null }),
    f.related_invoice_id ? svc.from("invoices").select("number").eq("id", f.related_invoice_id).eq("service_id", sid).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  return {
    order_code: (zak.data as { code?: string } | null)?.code ?? null,
    related_number: (rel.data as { number?: string } | null)?.number ?? null,
    platceDph,
  };
}

/** Data dokladu pro šablonu a uložené šablony servisu. */
export async function dataDokladu(svc: Svc, sid: string, f: RadekFaktury, nast: NastaveniFaktury) {
  const [polozky, { data: ds }, pob, firma, s] = await Promise.all([
    nactiPolozky(svc, f.id),
    svc.from("service_document_settings").select("config, version").eq("service_id", sid).maybeSingle(),
    f.branch_id ? svc.from("branches").select("address_street, address_city, address_zip, phone, email, company_name, ico, dic, bank_account, iban").eq("id", f.branch_id).eq("service_id", sid).maybeSingle() : Promise.resolve({ data: null }),
    f.firma_id ? svc.from("firmy").select("nazev, kod, ico, dic, adresa_ulice, adresa_mesto, adresa_psc, email, telefon, bank_account, iban, swift, zapis_rejstrik, platce_dph").eq("id", f.firma_id).eq("service_id", sid).maybeSingle() : Promise.resolve({ data: null }),
    souvisejici(svc, sid, f, nast.platceDph),
  ]);
  const cd = udajeDodavatele(nast.firma, (pob.data as RadekPobocky | null) ?? null, (firma.data as RadekFirmy | null) ?? null);
  const platce = platceDokladu(nast.platceDph, (firma.data as RadekFirmy | null) ?? null);
  const data = invoiceDocumentData(f, polozky, cd, platce, s.order_code ?? undefined, s.related_number ?? undefined);
  return { data, ds };
}

/** HTML faktury ze šablony JobiDocs servisu – stejně jako tisk v aplikaci. */
export async function htmlFaktury(svc: Svc, sid: string, f: RadekFaktury, nast: NastaveniFaktury, proProhlizec: boolean) {
  const { data, ds } = await dataDokladu(svc, sid, f, nast);
  const docs = normalizeDocuments(documentsFromConfig((ds as { config?: unknown } | null)?.config ?? null));
  const html = renderDocument({
    template: templateFor(docs, "faktura"), data, brand: docs.brand, theme: docs.theme,
    options: { mode: "print", browserPrint: proProhlizec },
  });
  return { html, verzeSablony: (ds as { version?: number } | null)?.version ?? 0 };
}

async function sha(text: string): Promise<string> {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export type VysledekPdf =
  | { ok: true; pdf: Uint8Array<ArrayBuffer> | Blob; ulozene: boolean }
  | { ok: false; duvod: "limit" | "neni" | "chyba" };

/** PDF faktury: uložené, jinak nové (to platí čas prohlížeče v Cloudflare, proto limit na servis). */
export async function pdfFaktury(
  svc: Svc,
  sid: string,
  f: RadekFaktury,
  nast: NastaveniFaktury,
  limit: { kanal: string; zaMinutu: number; zaDen: number },
): Promise<VysledekPdf> {
  const { data: ds } = await svc.from("service_document_settings").select("version").eq("service_id", sid).maybeSingle();
  const otiskPdf = (await sha(`${f.updated_at ?? f.created_at}|${(ds as { version?: number } | null)?.version ?? 0}|${nast.platceDph}|${VERZE_PDF}`)).slice(0, 16);
  const cestaPdf = `${sid}/${f.id}-${otiskPdf}.pdf`;
  const { data: ulozene } = await svc.storage.from(BUCKET).download(cestaPdf);
  if (ulozene) return { ok: true, pdf: ulozene, ulozene: true };

  const { data: zaMinutu } = await svc.rpc("zapocitej_udalost", { p_kanal: limit.kanal, p_klic: sid });
  const { data: zaDen } = await svc.rpc("pocet_udalosti", { p_kanal: limit.kanal, p_klic: sid, p_minut: 1440 });
  if ((typeof zaMinutu === "number" && zaMinutu > limit.zaMinutu) || (typeof zaDen === "number" && zaDen > limit.zaDen)) return { ok: false, duvod: "limit" };

  const { html } = await htmlFaktury(svc, sid, f, nast, false);
  const v = await pdfZHtml(html, { cekatNaDorovnani: true });
  if (!v.ok) {
    console.error(`[${limit.kanal}] PDF:`, v.chyba);
    return { ok: false, duvod: v.status === 503 ? "neni" : "chyba" };
  }
  const { error: chybaUlozeni } = await svc.storage.from(BUCKET).upload(cestaPdf, v.pdf, { contentType: "application/pdf", upsert: true });
  if (chybaUlozeni) console.error(`[${limit.kanal}] uložení PDF:`, chybaUlozeni.message);
  else {
    // Starší verze PDF téže faktury pryč.
    const { data: stare } = await svc.storage.from(BUCKET).list(sid, { search: `${f.id}-` });
    const smazat = ((stare ?? []) as { name: string }[]).map((o) => `${sid}/${o.name}`).filter((p) => p !== cestaPdf);
    if (smazat.length) await svc.storage.from(BUCKET).remove(smazat);
  }
  return { ok: true, pdf: v.pdf, ulozene: false };
}
