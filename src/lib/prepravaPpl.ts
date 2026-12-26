/**
 * Přeprava PPL ze Zásilek – klientská část (vedle DPD v prepravaDpd.ts).
 *
 * Volání PPL dělá edge funkce zasilka-ppl (client secret servisu je ve Vaultu,
 * klient ho nevidí). Tady je načtení nastavení a zásilek, volání funkce,
 * texty pro UI a výběr výchozího dopravce. Viz
 * supabase/migrations/20270121100000_zasilky_ppl.sql.
 */
import { supabase, supabaseUrl, supabaseAnonKey, supabaseFetch } from "./supabaseClient";
import { token } from "./prepravaDpd";
import { tr } from "../i18n/preklad";

export type StavPpl = "pending" | "created" | "in_transit" | "delivered" | "cancelled" | "error";

export type ZasilkaPpl = {
  id: string;
  shipmentId: string;
  parcels: number;
  produkt: string;
  reference: string;
  shipmentNumbers: string[];
  status: StavPpl;
  statusText: string | null;
  lastError: string | null;
  deliveredAt: string | null;
  trackingAt: string | null;
  createdAt: string;
  createdBy: string | null;
  cancelledAt: string | null;
  cancelledBy: string | null;
};

export type NastaveniPpl = { serviceId: string; zapnuto: boolean; clientId: string | null; produkt: string; maKlic: boolean; updatedAt: string | null };

const SLOUPCE = "id, shipment_id, parcels, produkt, reference, shipment_numbers, status, status_text, last_error, delivered_at, tracking_at, created_at, created_by, cancelled_at, cancelled_by";
const SLOUPCE_NASTAVENI = "service_id, zapnuto, client_id, produkt, ma_klic, updated_at";

export function mapZasilkaPpl(r: Record<string, any>): ZasilkaPpl {
  return {
    id: String(r.id),
    shipmentId: String(r.shipment_id),
    parcels: Number(r.parcels) || 1,
    produkt: String(r.produkt ?? ""),
    reference: String(r.reference ?? ""),
    shipmentNumbers: Array.isArray(r.shipment_numbers) ? r.shipment_numbers.map(String) : [],
    status: r.status as StavPpl,
    statusText: r.status_text ?? null,
    lastError: r.last_error ?? null,
    deliveredAt: r.delivered_at ?? null,
    trackingAt: r.tracking_at ?? null,
    createdAt: String(r.created_at),
    createdBy: r.created_by ?? null,
    cancelledAt: r.cancelled_at ?? null,
    cancelledBy: r.cancelled_by ?? null,
  };
}

function mapNastaveni(r: Record<string, any>): NastaveniPpl {
  return { serviceId: String(r.service_id), zapnuto: !!r.zapnuto, clientId: r.client_id ?? null, produkt: String(r.produkt || "PRIV"), maKlic: !!r.ma_klic, updatedAt: r.updated_at ?? null };
}

/** Je PPL pro servis zapnuté? Bez řádku (nebo bez přístupu) = ne. Výpadek vyhodí chybu – „nevím“ není „vypnuto“. */
export async function nactiNastaveniPpl(serviceId: string): Promise<NastaveniPpl | null> {
  if (!supabase) return null;
  const { data, error } = await (supabase.from("preprava_ppl") as any).select(SLOUPCE_NASTAVENI).eq("service_id", serviceId).maybeSingle();
  if (error) throw new Error(error.message);
  return data ? mapNastaveni(data) : null;
}

/** Všechna nastavení (Owner – root owner vidí všechny servisy). */
export async function nactiVsechnaNastaveniPpl(): Promise<NastaveniPpl[]> {
  if (!supabase) return [];
  const { data, error } = await (supabase.from("preprava_ppl") as any).select(SLOUPCE_NASTAVENI);
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, any>[]).map(mapNastaveni);
}

/** Uloží nastavení servisu; secret jen když je vyplněný (prázdný = nechat stávající). */
export async function ulozNastaveniPpl(v: { serviceId: string; zapnuto: boolean; clientId: string; produkt: string; secret?: string }): Promise<void> {
  if (!supabase) throw new Error(tr("Není připojení k databázi."));
  const { error } = await (supabase as any).rpc("preprava_ppl_nastav", {
    p_service_id: v.serviceId,
    p_zapnuto: v.zapnuto,
    p_client_id: v.clientId,
    p_produkt: v.produkt,
    p_secret: v.secret?.trim() || null,
  });
  if (error) throw new Error(error.message);
}

/** Zásilky PPL servisu: ke každé zásilce ta poslední (živá má přednost před zrušenou a odmítnutou). */
export async function nactiZasilkyPpl(serviceId: string): Promise<Map<string, ZasilkaPpl>> {
  const out = new Map<string, ZasilkaPpl>();
  if (!supabase) return out;
  const { data, error } = await (supabase.from("ticket_shipment_ppl") as any).select(SLOUPCE).eq("service_id", serviceId).order("created_at", { ascending: false }).limit(1000);
  if (error) throw new Error(error.message);
  // Databáze vrací nejvýš 1000 řádků: berou se nejnovější a projdou se od nejstaršího.
  for (const r of ((data ?? []) as Record<string, any>[]).reverse()) {
    const o = mapZasilkaPpl(r);
    const dosavadni = out.get(o.shipmentId);
    if (!dosavadni || !jeZiva(dosavadni) || jeZiva(o)) out.set(o.shipmentId, o);
  }
  return out;
}

/** Všechny zásilky PPL k zásilkám (i zrušené) – pro historii zakázky. */
export async function nactiZasilkyPplZasilek(shipmentIds: string[]): Promise<ZasilkaPpl[]> {
  if (!supabase || shipmentIds.length === 0) return [];
  const { data, error } = await (supabase.from("ticket_shipment_ppl") as any).select(SLOUPCE).in("shipment_id", shipmentIds).order("created_at");
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, any>[]).map(mapZasilkaPpl);
}

/** Chyba z funkce zasilka-ppl se strojovým kódem (např. „ppl_stitek_pripravuje“). */
export class ChybaPpl extends Error {
  constructor(message: string, public kod: string | null) {
    super(message);
  }
}

async function zavolej<T>(body: Record<string, unknown>): Promise<T> {
  const r = await supabaseFetch(`${supabaseUrl}/functions/v1/zasilka-ppl`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${await token()}`, apikey: supabaseAnonKey },
    body: JSON.stringify(body),
  });
  const d = (await r.json().catch(() => ({}))) as { error?: string; code?: string } & T;
  if (!r.ok) throw new ChybaPpl(d.error ?? tr("Server odpověděl {status}.", { status: r.status }), d.code ?? null);
  return d;
}

export async function zalozitPpl(v: { shipmentId: string; parcels: number; note?: string }): Promise<{ zasilka: ZasilkaPpl; labelBase64: string | null; varovani: string | null }> {
  const d = await zavolej<{ objednavka: Record<string, any>; labelBase64: string | null; varovani: string | null }>({ action: "create", ...v });
  return { zasilka: mapZasilkaPpl(d.objednavka), labelBase64: d.labelBase64, varovani: d.varovani };
}

export async function sledovatPpl(shipmentId: string): Promise<ZasilkaPpl> {
  const d = await zavolej<{ objednavka: Record<string, any> }>({ action: "track", shipmentId });
  return mapZasilkaPpl(d.objednavka);
}

export async function zrusitPpl(shipmentId: string): Promise<void> {
  await zavolej<{ ok: boolean }>({ action: "cancel", shipmentId });
}

export async function stitekPpl(shipmentId: string): Promise<string> {
  const d = await zavolej<{ labelBase64: string }>({ action: "label", shipmentId });
  return d.labelBase64;
}

/** Živá = brání nové přepravě (založená, na cestě i doručená). */
export function jeZiva(o: Pick<ZasilkaPpl, "status">): boolean {
  return o.status !== "cancelled" && o.status !== "error";
}

/** Zrušit u PPL jde jen do převzetí. */
export function jdeZrusitPpl(o: Pick<ZasilkaPpl, "status">): boolean {
  return o.status === "pending" || o.status === "created";
}

export function stavPplText(o: Pick<ZasilkaPpl, "status">): string {
  switch (o.status) {
    case "pending": return tr("PPL zásilku zpracovává");
    case "created": return tr("štítek připraven");
    case "in_transit": return tr("na cestě");
    case "delivered": return tr("doručeno");
    case "cancelled": return tr("zrušeno");
    case "error": return tr("PPL odmítlo");
  }
}

export type Dopravce = "dpd" | "ppl";

/**
 * Kterého dopravce nabídnout u zásilky. Jen zapnutí dopravci; když jsou oba,
 * rozhoduje nejdřív dopravce nastavený pro trasu (Nastavení → Přesuny mezi
 * pobočkami), bez něj svoz: z pobočky s pravidelným svozem PPL jede PPL,
 * odjinud DPD (PPL tam nesváží, DPD pošle kurýra).
 */
export function vychoziDopravce(v: { dpd: boolean; ppl: boolean; pobockaMaSvozPpl: boolean; dopravceTrasy?: Dopravce | null }): Dopravce | null {
  if (v.ppl && v.dpd) return v.dopravceTrasy ?? (v.pobockaMaSvozPpl ? "ppl" : "dpd");
  if (v.ppl) return "ppl";
  if (v.dpd) return "dpd";
  return null;
}

/** Odkaz na veřejné sledování zásilky PPL. */
export function odkazSledovaniPpl(cislo: string): string {
  return `https://www.ppl.cz/vyhledat-zasilku?shipmentId=${encodeURIComponent(cislo)}`;
}
