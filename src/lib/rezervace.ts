import { odebirejZmeny } from "./zivyOdber";
import { supabase } from "./supabaseClient";
import { zavrenoZConfigu, type ZavrenoOdDo } from "../../supabase/functions/_shared/rezervaceTermin";
import type { AkceOznameni, ZaznamOznameni } from "../../supabase/functions/_shared/rezervaceOznameni";
import type { ZaznamHistorie } from "../../supabase/functions/_shared/rezervaceServis";
import { tr, trD, trText } from "../i18n/preklad";
import { datumText, denZkratka } from "../i18n/format";

export type { AkceOznameni, ZaznamOznameni, ZavrenoOdDo, ZaznamHistorie };

/**
 * Rezervace z webu servisu (tabulka bookings). Zvenku je zakládá edge funkce
 * public-booking; servis je tady čte, potvrzuje, převádí na zakázku a ruší.
 */
export type StavRezervace = "new" | "confirmed" | "converted" | "cancelled";

export type Rezervace = {
  id: string;
  service_id: string;
  status: StavRezervace;
  customer_name: string;
  customer_phone: string;
  customer_email: string | null;
  device_label: string;
  repair_name: string | null;
  /** Oprava a model z ceníku, když si je zákazník vybral; cena podle ceníku v době rezervace. */
  repair_id: string | null;
  /** Všechny opravy vybrané v rezervaci (cena a délka jsou jejich součty). */
  repair_ids: string[] | null;
  model_name: string | null;
  price_estimate: number | null;
  /** Odhad délky opravy z ceníku (minuty). */
  duration_min: number | null;
  note: string | null;
  preferred_at: string | null;
  /** Zákazník zvolil jen den („Kdykoliv během otevírací doby“) – čas v preferred_at (otevření) není skutečný. */
  preferred_kdykoliv?: boolean | null;
  ticket_id: string | null;
  created_at: string;
  /** Co a kudy zákazník dostal (edge funkce rezervace-oznameni), nejstarší první. */
  oznameni?: ZaznamOznameni[] | null;
  /** Změny, které zákazník udělal sám přes odkaz z e-mailu (rezervace-zakaznik). */
  historie?: ZaznamHistorie[] | null;
};

/** Nastavení online rezervací v service_settings.config.rezervace. */
export type NastaveniRezervaci = {
  zapnuto: boolean;
  /** 1 = pondělí … 7 = neděle. */
  dny: number[];
  od: string;
  do: string;
  krokMin: number;
  uvod: string;
  /** Státní svátky zavřeno (výchozí ano). */
  svatky: boolean;
  /** Vlastní zavřené dny – dovolená, inventura (od–do včetně). */
  zavreno: ZavrenoOdDo[];
  /** Připomínka den před termínem e-mailem (potvrzeným rezervacím). */
  pripominka: boolean;
  /** …a SMS (jen se SMS modulem a souhlasem zákazníka). */
  pripominkaSms: boolean;
};

export const VYCHOZI_NASTAVENI_REZERVACI: NastaveniRezervaci = { zapnuto: false, dny: [1, 2, 3, 4, 5], od: "09:00", do: "17:00", krokMin: 30, uvod: "", svatky: true, zavreno: [], pripominka: false, pripominkaSms: false };

export function nastaveniRezervaciZConfigu(raw: unknown): NastaveniRezervaci {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  /* Kontroluje se i rozsah, ne jen tvar: „25:99" by se jinak uložilo
     a rezervační formulář by z něj počítal nesmyslné časy. */
  const cas = (v: unknown, def: string) => {
    if (typeof v !== "string") return def;
    const m = /^(\d{1,2}):(\d{2})$/.exec(v);
    if (!m) return def;
    const h = Number(m[1]);
    const mi = Number(m[2]);
    if (h > 23 || mi > 59) return def;
    return v.padStart(5, "0");
  };
  const d = VYCHOZI_NASTAVENI_REZERVACI;
  return {
    zapnuto: r.zapnuto === true,
    // Kopie, ne odkaz: kdo výsledek upraví, přepsal by výchozí nastavení
    // pro celý běh aplikace.
    dny: Array.isArray(r.dny) ? r.dny.filter((x): x is number => typeof x === "number" && x >= 1 && x <= 7) : [...d.dny],
    od: cas(r.od, d.od),
    do: cas(r.do, d.do),
    krokMin: typeof r.krokMin === "number" && r.krokMin >= 10 && r.krokMin <= 120 ? r.krokMin : d.krokMin,
    uvod: typeof r.uvod === "string" ? r.uvod : "",
    svatky: r.svatky !== false,
    zavreno: zavrenoZConfigu(r.zavreno),
    pripominka: r.pripominka === true,
    pripominkaSms: r.pripominka === true && r.pripominkaSms === true,
  };
}

/** Nevyřízené rezervace (nové a potvrzené) plus posledních pár uzavřených, nejnovější první. */
export const SLOUPCE_REZERVACE = "id, service_id, status, customer_name, customer_phone, customer_email, device_label, repair_name, repair_id, repair_ids, model_name, price_estimate, duration_min, note, preferred_at, preferred_kdykoliv, ticket_id, created_at, oznameni, historie";

export async function nactiRezervace(serviceId: string): Promise<Rezervace[]> {
  if (!supabase) return [];
  // Nevyřízené všechny (u rušného servisu by jinak ty starší vypadly), uzavřené jen pár posledních.
  const [otevrene, uzavrene] = await Promise.all([
    (supabase.from("bookings") as any).select(SLOUPCE_REZERVACE).eq("service_id", serviceId).in("status", ["new", "confirmed"]).order("created_at", { ascending: false }),
    (supabase.from("bookings") as any).select(SLOUPCE_REZERVACE).eq("service_id", serviceId).in("status", ["converted", "cancelled"]).order("created_at", { ascending: false }).limit(20),
  ]);
  if (otevrene.error) throw otevrene.error;
  if (uzavrene.error) throw uzavrene.error;
  return [...((otevrene.data ?? []) as Rezervace[]), ...((uzavrene.data ?? []) as Rezervace[])];
}

/**
 * Změní stav rezervace, jen pokud je ještě otevřená (new/confirmed) – kolega ji
 * mohl mezitím zrušit nebo z ní založit zakázku. Vrací false, když už nebyla.
 * `videnyTermin`: co obsluha viděla (null = bez termínu); undefined = na termínu nezáleží.
 */
export async function nastavStavRezervace(id: string, status: StavRezervace, ticketId?: string | null, videnyTermin?: string | null): Promise<boolean> {
  if (!supabase) return false;
  const patch: Record<string, unknown> = { status };
  if (ticketId !== undefined) patch.ticket_id = ticketId;
  let dotaz = (supabase.from("bookings") as any).update(patch).eq("id", id).in("status", ["new", "confirmed"]);
  // Zákazník si mohl termín mezitím sám přesunout – nepotvrzovat čas, který obsluha neviděla.
  if (videnyTermin !== undefined) dotaz = videnyTermin ? dotaz.eq("preferred_at", videnyTermin) : dotaz.is("preferred_at", null);
  const { data, error } = await dotaz.select("id");
  if (error) throw error;
  return Array.isArray(data) && data.length > 0;
}

/**
 * Přesune termín otevřené rezervace. Vrací false, když už otevřená nebyla
 * (kolega ji mezitím zrušil nebo převedl) nebo si ji zákazník sám přesunul.
 */
export async function presunRezervaci(id: string, iso: string, videnyTermin?: string | null): Promise<boolean> {
  if (!supabase) return false;
  let dotaz = (supabase.from("bookings") as any).update({ preferred_at: iso, preferred_kdykoliv: false, pripominka_at: null }).eq("id", id).in("status", ["new", "confirmed"]);
  if (videnyTermin !== undefined) dotaz = videnyTermin ? dotaz.eq("preferred_at", videnyTermin) : dotaz.is("preferred_at", null);
  const { data, error } = await dotaz.select("id");
  if (error) throw error;
  return Array.isArray(data) && data.length > 0;
}

export type VysledekOznameni = { ok: boolean; zaznam?: ZaznamOznameni; chyba?: string };

/**
 * Pošle zákazníkovi oznámení o potvrzení / přesunu / zrušení (edge funkce
 * rezervace-oznameni). Text skládá server ze šablony; SMS jde přes sms-send
 * se souhlasem zákazníka a balíčkem. Nevyhazuje – chyba se vrací.
 */
export async function oznamZakaznikovi(bookingId: string, akce: AkceOznameni, kanaly: { email: boolean; sms: boolean }): Promise<VysledekOznameni> {
  if (!supabase) return { ok: false, chyba: tr("Nejste připojeni.") };
  try {
    const { data, error } = await supabase.functions.invoke("rezervace-oznameni", { body: { booking_id: bookingId, akce, email: kanaly.email, sms: kanaly.sms } });
    if (error) {
      let zprava = tr("Oznámení se nepodařilo odeslat.");
      const ctx = (error as { context?: Response }).context;
      if (ctx && typeof ctx.json === "function") {
        const t = await ctx.json().catch(() => null) as { error?: string } | null;
        if (t?.error) zprava = t.error;
      }
      return { ok: false, chyba: zprava };
    }
    const d = (data ?? {}) as { ok?: boolean; zaznam?: ZaznamOznameni };
    return { ok: d.ok === true, zaznam: d.zaznam };
  } catch {
    return { ok: false, chyba: tr("Oznámení se nepodařilo odeslat.") };
  }
}

const NAZEV_AKCE: Record<ZaznamOznameni["akce"], string> = { potvrzeno: trText("potvrzení"), presunuto: trText("oznámení o změně termínu"), zruseno: trText("zrušení"), pripomenuto: trText("připomínku") };

/** „Zákazník dostal potvrzení e-mailem a SMS · 9. 12. 14:30“ / proč nedostal nic. */
export function popisOznameni(z: ZaznamOznameni): { text: string; bezCasu: string; ok: boolean } {
  const kdy = datumText(new Date(z.at), { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" });
  const vysledek = (bezCasu: string, ok: boolean) => ({ text: `${bezCasu} · ${kdy}`, bezCasu, ok });
  const co = trD(NAZEV_AKCE[z.akce]);
  const email = z.email === "odeslano", sms = z.sms === "odeslano";
  if (email || sms) return vysledek(tr("Zákazník dostal {co} {cim}", { co, cim: email && sms ? tr("e-mailem a SMS") : email ? tr("e-mailem") : tr("SMS", undefined, "čím") }), true);
  if (z.email === "nepozadano" && z.sms === "nepozadano") return vysledek(tr("Zákazníkovi se {co} neposílalo", { co }), false);
  // Důvod ze serveru je česky; přeloží se, když je ve slovníku.
  const proc = z.pozn ? trD(z.pozn) : z.email === "bez_kontaktu" ? tr("Zákazník nevyplnil e-mail.") : tr("Oznámení se nepodařilo odeslat.");
  return vysledek(tr("Zákazníkovi nic neodešlo ({co}): {proc}", { co, proc }), false);
}

/** „Zákazník sám přesunul termín z út 10. 12. 10:00 na čt 12. 12. 14:00 · 9. 12. 18:05“. */
export function popisHistorie(z: ZaznamHistorie): string {
  const f = (iso: string | null) =>
    iso ? datumText(new Date(iso), { weekday: "short", day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" }) : tr("bez termínu");
  const kdy = datumText(new Date(z.at), { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" });
  const puvodni = z.z && z.z_kdykoliv ? denKdykoliv(z.z) : f(z.z);
  return z.akce === "zrusil"
    ? tr("Zákazník sám zrušil rezervaci (termín {puvodni}) · {kdy}", { puvodni: puvodni, kdy })
    : tr("Zákazník sám přesunul termín z {puvodni} na {novy} – potvrďte ho · {kdy}", { puvodni: puvodni, novy: f(z.na), kdy });
}

/** Výchozí délka návštěvy, když rezervace nemá odhad délky opravy. */
const VYCHOZI_DELKA_MIN = 30;

type Termin = Pick<Rezervace, "preferred_at" | "preferred_kdykoliv">;

/** Zákazník přijde v daný den kdykoliv – hodina v `preferred_at` nic neznamená. */
export const jeKdykoliv = (r: Termin): boolean => !!r.preferred_at && r.preferred_kdykoliv === true;

/**
 * Okamžik pro řazení a „termín minul“: konkrétní čas je sám sebou, „kdykoliv“
 * trvá do konce dne (v seznamu je tak až za návštěvami s hodinou). null = bez termínu.
 */
export function casTerminu(r: Termin): number | null {
  if (!r.preferred_at) return null;
  const d = new Date(r.preferred_at);
  if (jeKdykoliv(r)) d.setHours(23, 59, 59, 999);
  return Number.isNaN(d.getTime()) ? null : d.getTime();
}

/**
 * Interval rezervace v ms (termín + délka opravy, aspoň 30 min), nebo null bez
 * termínu a u „kdykoliv“ – bez hodiny se nedá s ničím časově překrývat.
 */
export function intervalRezervace(r: Termin & Pick<Rezervace, "duration_min">): [number, number] | null {
  if (!r.preferred_at || jeKdykoliv(r)) return null;
  const od = new Date(r.preferred_at).getTime();
  if (Number.isNaN(od)) return null;
  return [od, od + Math.max(VYCHOZI_DELKA_MIN, r.duration_min ?? 0) * 60_000];
}

/**
 * Otevřené rezervace, které se časově překrývají s jinou otevřenou rezervací
 * (id → id těch ostatních). Servis tak vidí dva zákazníky na stejný čas.
 */
export function kolizeRezervaci(rezervace: Rezervace[]): Map<string, string[]> {
  const otevrene = rezervace
    .filter((r) => r.status === "new" || r.status === "confirmed")
    .map((r) => ({ r, i: intervalRezervace(r) }))
    .filter((x): x is { r: Rezervace; i: [number, number] } => x.i !== null)
    .sort((a, b) => a.i[0] - b.i[0]);
  const out = new Map<string, string[]>();
  for (let a = 0; a < otevrene.length; a++) {
    for (let b = a + 1; b < otevrene.length && otevrene[b].i[0] < otevrene[a].i[1]; b++) {
      out.set(otevrene[a].r.id, [...(out.get(otevrene[a].r.id) ?? []), otevrene[b].r.id]);
      out.set(otevrene[b].r.id, [...(out.get(otevrene[b].r.id) ?? []), otevrene[a].r.id]);
    }
  }
  return out;
}

/** Realtime: každá změna v rezervacích servisu zavolá callback (stačí znovu načíst). */
export function sledujRezervace(serviceId: string, onZmena: (typ: "INSERT" | "UPDATE" | "DELETE") => void): () => void {
  if (!supabase) return () => {};
  return odebirejZmeny(`bookings:${serviceId}`, (kanal) =>
    kanal.on("postgres_changes", { event: "*", schema: "public", table: "bookings", filter: `service_id=eq.${serviceId}` }, (payload) => {
      onZmena(payload.eventType as "INSERT" | "UPDATE" | "DELETE");
    }), () => onZmena("UPDATE"));
}

/** „út 8. 9. kdykoliv“ */
function denKdykoliv(iso: string): string {
  return tr("{den} kdykoliv", { den: datumText(new Date(iso), { weekday: "short", day: "numeric", month: "numeric" }) });
}

/**
 * Předpokládané dokončení zakázky z rezervace: příchod + délka opravy. U „kdykoliv“
 * hodinu příchodu neznáme, termín zůstane prázdný a den je v poznámce.
 */
export function dokonceniZRezervace(r: Termin & Pick<Rezervace, "duration_min">): string | undefined {
  if (!r.preferred_at || jeKdykoliv(r)) return undefined;
  return new Date(new Date(r.preferred_at).getTime() + (r.duration_min ?? 0) * 60_000).toISOString();
}

/** Poznámka k zařízení ze zakázky z rezervace. Ukládá se k zakázce, proto vždy česky. */
export function poznamkaZRezervace(r: Termin & Pick<Rezervace, "model_name" | "device_label" | "note">): string {
  // bez-prekladu-od: poznámka se ukládá k zakázce
  const den = jeKdykoliv(r) ? new Date(r.preferred_at!).toLocaleDateString("cs-CZ", { weekday: "short", day: "numeric", month: "numeric", year: "numeric" }) : "";
  return [
    r.model_name && r.model_name !== r.device_label ? `Zákazník uvedl: ${r.device_label}` : "",
    den ? `Objednán na ${den} kdykoliv` : "",
    r.note ? `Z rezervace: ${r.note}` : "",
  ].filter(Boolean).join(" · ");
  // bez-prekladu-do
}

export function popisTerminu(r: Termin): string {
  if (!r.preferred_at) return tr("kdykoliv");
  if (jeKdykoliv(r)) return denKdykoliv(r.preferred_at);
  return datumText(new Date(r.preferred_at), { weekday: "short", day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** „Po–Pá“, „Po, St, Pá“, „Po–So, Ne“ – tři a víc dnů za sebou zkrátí pomlčkou. Dny 1 = pondělí … 7 = neděle. */
export function souhrnDnu(dny: number[]): string {
  const serazene = [...new Set(dny)].filter((d) => d >= 1 && d <= 7).sort((a, b) => a - b);
  const useky: string[] = [];
  let i = 0;
  while (i < serazene.length) {
    let j = i;
    while (j + 1 < serazene.length && serazene[j + 1] === serazene[j] + 1) j++;
    const od = denZkratka(serazene[i] - 1);
    const doo = denZkratka(serazene[j] - 1);
    useky.push(j - i >= 2 ? `${od}–${doo}` : j === i ? od : `${od}, ${doo}`);
    i = j + 1;
  }
  return useky.join(", ");
}
