/**
 * Připomínky pravidelného servisu (E5) – volání databáze z aplikace.
 * Zápis jen přes RPC (pripominka_ulozit / pripominka_zrusit), čtení přes RLS.
 */
import { nazevZarizeniZakazky } from "../../supabase/functions/_shared/zarizeniZakazky.ts";
import { supabase } from "./supabaseClient";
import { normalizeE164 } from "../../supabase/functions/_shared/sms";
import { emailProSouhlas, type KanalPripominky, type StavPripominky } from "../../supabase/functions/_shared/pripominky";
import { tr } from "../i18n/preklad";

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
  tickets?: { code: string | null; title: string | null; device_label: string | null; customer_name: string | null } | null;
};

/** Název zařízení připomínky, jak ho servis vidí v zakázce. */
export const zarizeniPripominky = (p: Pick<Pripominka, "tickets">): string => (p.tickets ? nazevZarizeniZakazky(p.tickets) : "");

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- tabulka a RPC nejsou v generovaných typech
const db = () => supabase as any;

const SLOUPCE = "id, ticket_id, datum, kanal, text, stav, detail, odeslano_at, updated_at";

/**
 * Uloží připomínku. `nahradit` = id jiné čekající připomínky, kterou obsluha
 * výslovně nahrazuje (totéž zařízení bez sériového čísla).
 */
export async function ulozPripominku(ticketId: string, datum: string, kanal: KanalPripominky, text: string, nahradit?: string | null): Promise<string> {
  const { data, error } = await db().rpc("pripominka_ulozit", { p_ticket_id: ticketId, p_datum: datum, p_kanal: kanal, p_text: text, p_nahradit: nahradit ?? null });
  if (error) throw new Error(error.message || tr("Připomínku se nepodařilo uložit."));
  return String(data);
}

export async function zrusPripominku(id: string): Promise<void> {
  const { error } = await db().rpc("pripominka_zrusit", { p_id: id });
  if (error) throw new Error(error.message || tr("Připomínku se nepodařilo zrušit."));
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
  const sloupce = `${SLOUPCE}, tickets(code, title, device_label, customer_name)`;
  const [a, b] = await Promise.all([
    db().from("pripominky_servisu").select(sloupce).eq("service_id", serviceId).in("stav", ["planovano", "odesila"]).order("datum", { ascending: true }).limit(500),
    db().from("pripominky_servisu").select(sloupce).eq("service_id", serviceId).in("stav", ["odeslano", "preskoceno", "chyba"]).order("updated_at", { ascending: false }).limit(30),
  ]);
  if (a.error) throw new Error(a.error.message);
  if (b.error) throw new Error(b.error.message);
  return { nadchazejici: (a.data ?? []) as Pripominka[], vyrizene: (b.data ?? []) as Pripominka[] };
}

export type StavSouhlasu = "ano" | "ne" | "odvolano" | "bez_kontaktu";

/**
 * Souhlas s obchodními sděleními pro KANÁL a KONTAKT připomínky (evidence
 * sms_souhlasy): SMS podle telefonu, e-mail podle adresy. Souhlas jednoho
 * kanálu neplatí pro druhý. Jen pro informaci – rozhoduje server před odesláním.
 */
// bez-prekladu-od: hodnoty stavu, ne text
export async function souhlasSPripominkou(
  serviceId: string,
  kanal: KanalPripominky,
  kontakt: { telefon?: string | null; email?: string | null },
): Promise<StavSouhlasu> {
  if (kanal === "email") {
    const email = emailProSouhlas(kontakt.email);
    if (!email) return "bez_kontaktu";
    const { data, error } = await db().rpc("email_souhlas_stav", { p_service: serviceId, p_email: email });
    if (error) throw new Error(error.message);
    const v = data as { udelen?: boolean } | null;
    if (!v || v.udelen === undefined) return "ne";
    return v.udelen ? "ano" : "odvolano";
  }
  const e164 = kontakt.telefon?.trim() ? normalizeE164(kontakt.telefon) : null;
  if (!e164 || !/^\+[0-9]{8,15}$/.test(e164)) return "bez_kontaktu";
  const { data, error } = await db().rpc("sms_souhlasy_stav", { p_service: serviceId, p_telefon: e164 });
  if (error) throw new Error(error.message);
  const aktualni = (data as { aktualni?: Record<string, { udelen: boolean }> } | null)?.aktualni ?? {};
  if (aktualni.servisni && !aktualni.servisni.udelen) return "odvolano";
  const m = aktualni.marketing;
  if (!m) return "ne";
  return m.udelen ? "ano" : "odvolano";
}
// bez-prekladu-do

/** Znění souhlasu s marketingovými e-maily – ukáže se zákazníkovi a uloží do evidence. */
export function zneniEmailSouhlasu(nazevServisu: string, email: string): string {
  const s = nazevServisu.trim() || "servisu";
  // bez-prekladu: znění souhlasu, které zákazník odsouhlasil (ukládá se jako doklad)
  return `Souhlasím se zasíláním připomínek servisu a dalších obchodních sdělení od ${s} e-mailem na adresu ${email}. Souhlas mohu kdykoli odvolat odkazem v e-mailu.`;
}

/**
 * Zaznamená souhlas s e-maily, který zákazník právě dal u této zakázky
 * (doklad = zakázka). Nikdy se nedomýšlí ani nepředvyplňuje.
 */
export async function zaznamenejEmailSouhlas(serviceId: string, email: string, ticketId: string, zneni: string): Promise<void> {
  const { error } = await db().rpc("email_souhlas_zapis", {
    p_service: serviceId,
    p_email: email,
    p_udelen: true,
    p_zpusob: "prijem_zakazky",
    p_zneni: zneni,
    p_doklad: { ticket_id: ticketId },
  });
  if (error) throw new Error(error.message || tr("Souhlas se nepodařilo uložit."));
}

/**
 * Čekající připomínky téhož zákazníka se stejným názvem zařízení u jiných
 * zakázek. Bez sériového čísla nejde poznat, jestli jde o totéž zařízení –
 * obsluha rozhodne, nic se nepřepisuje samo.
 */
export async function podobnePripominky(serviceId: string, ticketId: string, customerId: string | null | undefined, deviceLabel: string | null | undefined): Promise<Pripominka[]> {
  const nazev = (deviceLabel ?? "").trim();
  if (!customerId || !nazev) return [];
  const { data, error } = await db()
    .from("pripominky_servisu")
    .select(`${SLOUPCE}, tickets!inner(code, title, device_label, customer_name, customer_id)`)
    .eq("service_id", serviceId)
    .eq("stav", "planovano")
    .neq("ticket_id", ticketId)
    .eq("tickets.customer_id", customerId);
  if (error) throw new Error(error.message);
  return ((data ?? []) as Pripominka[]).filter((p) => zarizeniPripominky(p).toLowerCase() === nazev.toLowerCase());
}
