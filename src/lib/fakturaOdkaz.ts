/**
 * Odkaz na fakturu do SMS: zákazník otevře appjobi.com/z/f/ a stáhne PDF bez
 * přihlášení. Databáze zná jen otisk tokenu (migrace 20270309100000), token
 * samotný je jen v odeslané SMS. SMS odejde vždy jen po kliknutí obsluhy.
 */
import { supabase } from "./supabaseClient";
import { typedSupabase } from "./typedSupabase";
import { PORTAL_BASE_URL, sendPortalSms } from "./portal";
import { normalizePhone } from "./phone";
import { reportSilent } from "./reportError";
import { tr } from "../i18n/preklad";

export type StavOdkazuFaktury = { platnych: number; platiDo: string | null; otevrenoAt: string | null };

export type FakturaKOdeslani = { id: string; serviceId: string; number: string; kind: string | null; telefon: string; ticketId: string | null };

/** Token za # neposílá prohlížeč serveru webu, takže nezůstane v jeho záznamech. */
export function odkazNaFakturu(token: string): string {
  return `${PORTAL_BASE_URL}f/#${token}`;
}

/** Schválně bez písmen, která v SMS stojí víc: celé se to vejde do jedné zprávy i z iPhonu. */
export function textSmsFaktury(kind: string | null, number: string, url: string): string {
  // bez-prekladu: zpráva zákazníkovi
  const druh = kind === "proforma" ? "Proforma" : kind === "credit_note" ? "Dobropis" : "Faktura";
  return `${druh} ${number} v PDF: ${url}`;
}

function rpc(nazev: string, invoiceId: string) {
  if (!supabase) throw new Error(tr("Supabase není k dispozici"));
  // Nové funkce nejsou v generovaných typech.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (supabase as any).rpc(nazev, { p_invoice_id: invoiceId }) as PromiseLike<{ data: unknown; error: { message: string } | null }>;
}

/** Faktura a číslo zákazníka: napřed telefon ze zakázky (tomu se servis ozývá), pak z faktury. */
export async function nactiFakturuKOdeslani(invoiceId: string): Promise<FakturaKOdeslani> {
  const { data: f, error } = await typedSupabase.from("invoices")
    .select("id, service_id, number, kind, status, customer_phone, ticket_id").eq("id", invoiceId).is("deleted_at", null).maybeSingle();
  if (error) throw error;
  if (!f) throw new Error(tr("Faktura nenalezena."));
  if (f.status === "draft") throw new Error(tr("Koncept zákazníkovi poslat nejde – nejdřív fakturu vystavte."));
  if (f.status === "cancelled") throw new Error(tr("Stornovanou fakturu zákazníkovi poslat nejde."));
  let telefon = "";
  if (f.ticket_id) {
    const { data: t, error: chybaZakazky } = await typedSupabase.from("tickets").select("customer_phone").eq("id", f.ticket_id).maybeSingle();
    if (chybaZakazky) throw chybaZakazky;
    telefon = normalizePhone(t?.customer_phone ?? "") ?? "";
  }
  telefon ||= normalizePhone(f.customer_phone ?? "") ?? "";
  if (!telefon) throw new Error(tr("U faktury ani zakázky není telefonní číslo zákazníka."));
  return { id: f.id, serviceId: f.service_id, number: f.number, kind: f.kind ?? null, telefon, ticketId: f.ticket_id ?? null };
}

/**
 * Token, se kterým se SMS nepodařila: další pokus použije tentýž odkaz, a tím
 * i stejný klíč odeslání. Když první pokus ve skutečnosti odešel, server
 * druhou zprávu nepošle.
 */
const rozeslane = new Map<string, string>();

export async function posliOdkazNaFakturu(f: FakturaKOdeslani): Promise<void> {
  let token = rozeslane.get(f.id);
  if (!token) {
    const { data, error } = await rpc("faktura_odkaz_vytvor", f.id);
    if (error) throw error;
    token = (data as { token?: string } | null)?.token;
    if (!token) throw new Error(tr("Odkaz na fakturu se nepodařilo vytvořit."));
    rozeslane.set(f.id, token);
  }
  await sendPortalSms({ serviceId: f.serviceId, to: f.telefon, body: textSmsFaktury(f.kind, f.number, odkazNaFakturu(token)), ticketId: f.ticketId });
  rozeslane.delete(f.id);
  // Celé číslo je v chatu; do historie faktury stačí konec.
  const { data: sezeni } = await typedSupabase.auth.getSession();
  const { error } = await typedSupabase.from("invoice_events").insert({
    invoice_id: f.id, type: "link_sent", payload: { konec_cisla: f.telefon.slice(-3) }, created_by: sezeni.session?.user.id ?? null,
  });
  if (error) reportSilent({ code: "invoices.log_event_failed", error, source: "fakturaOdkaz" });
}

export async function stavOdkazuFaktury(invoiceId: string): Promise<StavOdkazuFaktury> {
  const { data, error } = await rpc("faktura_odkaz_stav", invoiceId);
  if (error) throw error;
  const d = (data ?? {}) as { platnych?: number; plati_do?: string | null; otevreno_at?: string | null };
  return { platnych: d.platnych ?? 0, platiDo: d.plati_do ?? null, otevrenoAt: d.otevreno_at ?? null };
}

export async function zrusOdkazyFaktury(invoiceId: string): Promise<void> {
  const { error } = await rpc("faktura_odkaz_zrus", invoiceId);
  if (error) throw error;
  rozeslane.delete(invoiceId);
}
