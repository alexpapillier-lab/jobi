/**
 * Připomínky pravidelného servisu (E5) – volání databáze z aplikace.
 * Zápis jen přes RPC (pripominka_ulozit / pripominka_zrusit), čtení přes RLS.
 */
import { supabase } from "./supabaseClient";
import { normalizeE164 } from "../../supabase/functions/_shared/sms";
import type { KanalPripominky, StavPripominky } from "../../supabase/functions/_shared/pripominky";

export type Pripominka = {
  id: string;
  ticket_id: string;
  datum: string;
  kanal: KanalPripominky;
  text: string;
  stav: StavPripominky;
  detail: string | null;
  odeslano_at: string | null;
  updated_at: string;
  tickets?: { code: string | null; device_label: string | null; customer_name: string | null } | null;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- tabulka a RPC nejsou v generovaných typech
const db = () => supabase as any;

const SLOUPCE = "id, ticket_id, datum, kanal, text, stav, detail, odeslano_at, updated_at";

export async function ulozPripominku(ticketId: string, datum: string, kanal: KanalPripominky, text: string): Promise<string> {
  const { data, error } = await db().rpc("pripominka_ulozit", { p_ticket_id: ticketId, p_datum: datum, p_kanal: kanal, p_text: text });
  if (error) throw new Error(error.message || "Připomínku se nepodařilo uložit.");
  return String(data);
}

export async function zrusPripominku(id: string): Promise<void> {
  const { error } = await db().rpc("pripominka_zrusit", { p_id: id });
  if (error) throw new Error(error.message || "Připomínku se nepodařilo zrušit.");
}

/** Čekající připomínka zakázky (po opakované opravě je u nejnovější zakázky). */
export async function pripominkaZakazky(ticketId: string): Promise<Pripominka | null> {
  const { data, error } = await db()
    .from("pripominky_servisu")
    .select(SLOUPCE)
    .eq("ticket_id", ticketId)
    .order("updated_at", { ascending: false })
    .limit(1);
  if (error) throw new Error(error.message);
  return (Array.isArray(data) && data[0]) ? (data[0] as Pripominka) : null;
}

/** Přehled: nadcházející (naplánované) a posledních pár vyřízených. */
export async function prehledPripominek(serviceId: string): Promise<{ nadchazejici: Pripominka[]; vyrizene: Pripominka[] }> {
  const sloupce = `${SLOUPCE}, tickets(code, device_label, customer_name)`;
  const [a, b] = await Promise.all([
    db().from("pripominky_servisu").select(sloupce).eq("service_id", serviceId).in("stav", ["planovano", "odesila"]).order("datum", { ascending: true }).limit(500),
    db().from("pripominky_servisu").select(sloupce).eq("service_id", serviceId).in("stav", ["odeslano", "preskoceno", "chyba"]).order("updated_at", { ascending: false }).limit(30),
  ]);
  if (a.error) throw new Error(a.error.message);
  if (b.error) throw new Error(b.error.message);
  return { nadchazejici: (a.data ?? []) as Pripominka[], vyrizene: (b.data ?? []) as Pripominka[] };
}

/**
 * Má zákazník souhlas s obchodními sděleními (evidence sms_souhlasy, druh
 * marketing)? Jen pro informaci v aplikaci – rozhoduje server při odeslání.
 */
export async function souhlasSPripominkou(serviceId: string, telefon: string | null | undefined): Promise<"ano" | "ne" | "odvolano" | "bez_telefonu"> {
  const e164 = telefon?.trim() ? normalizeE164(telefon) : null;
  if (!e164 || !/^\+[0-9]{8,15}$/.test(e164)) return "bez_telefonu";
  const { data, error } = await db().rpc("sms_souhlasy_stav", { p_service: serviceId, p_telefon: e164 });
  if (error) throw new Error(error.message);
  const aktualni = (data as { aktualni?: Record<string, { udelen: boolean }> } | null)?.aktualni ?? {};
  if (aktualni.servisni && !aktualni.servisni.udelen) return "odvolano";
  const m = aktualni.marketing;
  if (!m) return "ne";
  return m.udelen ? "ano" : "odvolano";
}
