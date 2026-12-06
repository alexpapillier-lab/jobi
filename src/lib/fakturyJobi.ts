/**
 * Faktury za předplatné Jobi – měsíční faktura převodem s QR platbou.
 *
 * Majitel aplikace vystavuje servisům faktury v Owner → Faktury za Jobi;
 * servis si na konci zkušební doby vybere tarif (žádost) a pak dostává
 * faktury e-mailem. Čísla, nároky a zápis platby řeší databáze
 * (migrace 20261205120000_faktury_za_jobi.sql), PDF a e-mail edge funkce
 * jobi-faktury.
 */
import { supabase, supabaseUrl, supabaseAnonKey, supabaseFetch } from "./supabaseClient";
import { stahnoutSoubor } from "./stahnoutSoubor";
import { nazevMesice, posunKlicMesice } from "./odmeny";

export type TarifKod = "starter" | "business" | "enterprise";

/** Ceník z webu (web/index.html) – musí sedět s jobi_tarif_cena v databázi. */
export const TARIFY: Array<{ kod: TarifKod; nazev: string; cena: number; popis: string }> = [
  { kod: "starter", nazev: "Starter", cena: 590, popis: "Pro jednoho člověka. Zakázky, faktury, ceník a sklad." },
  { kod: "business", nazev: "Business", cena: 1490, popis: "Celý tým, 300 SMS měsíčně, účetní exporty, pobočka v ceně." },
  { kod: "enterprise", nazev: "Enterprise", cena: 2490, popis: "600 SMS, dvě pobočky, rezervace s ceníkem a napojení webu." },
];
export const CENA_POBOCKY = 490;
export const CENA_SMS_BALICKU = 199;

export function nazevTarifu(kod: string | null | undefined): string {
  return TARIFY.find((t) => t.kod === kod)?.nazev ?? "";
}

export function cenaTarifu(kod: TarifKod | null, pobocky = 0, sms = 0): number {
  return (TARIFY.find((t) => t.kod === kod)?.cena ?? 0) + CENA_POBOCKY * pobocky + CENA_SMS_BALICKU * sms;
}

/** Sleva při roční platbě (web: „ročně o 15 % levněji“). Skutečnou hodnotu drží jobi_fakturace.sleva_rocni_pct. */
export const SLEVA_ROCNI_PCT = 15;

/** Roční cena z měsíční – stejně jako jobi_cena_rocni v databázi (celé koruny). */
export function cenaRocni(cenaMesicne: number, slevaPct = SLEVA_ROCNI_PCT): number {
  return Math.round((cenaMesicne * 12 * (100 - slevaPct)) / 100);
}

/** Pokrývá faktura daný měsíc? Roční faktura (mesicu 12) pokrývá 12 měsíců od svého období. */
export function fakturaPokryva(f: Pick<FakturaJobi, "obdobi" | "mesicu">, obdobi: string): boolean {
  return f.obdobi <= obdobi && obdobi < posunKlicMesice(f.obdobi, f.mesicu ?? 1);
}

/** „Prosinec 2026“, u roční faktury „Prosinec 2026 – listopad 2027“. */
export function obdobiFaktury(f: Pick<FakturaJobi, "obdobi" | "mesicu">): string {
  const od = nazevMesice(f.obdobi);
  if ((f.mesicu ?? 1) <= 1) return od;
  return `${od} – ${nazevMesice(posunKlicMesice(f.obdobi, (f.mesicu ?? 1) - 1)).toLowerCase()}`;
}

export type StavFaktury = "vystavena" | "odeslana" | "zaplacena" | "stornovana";
export type StavZobrazeni = StavFaktury | "po_splatnosti";

export type FakturaJobi = {
  id: string;
  cislo: string;
  vs: string;
  service_id: string | null;
  obdobi: string;
  /** 1 = měsíční faktura, 12 = roční. */
  mesicu: number;
  tarif: string | null;
  popis: string;
  castka: number;
  odberatel: { nazev?: string; ico?: string; dic?: string; ulice?: string; mesto?: string; psc?: string };
  email: string | null;
  vystaveno: string;
  splatnost: string;
  stav: StavFaktury;
  odeslano_at: string | null;
  odeslano_na: string | null;
  zaplaceno: string | null;
};

export const POPIS_STAVU_FAKTURY: Record<StavZobrazeni, string> = {
  vystavena: "Vystavená",
  odeslana: "Odeslaná",
  zaplacena: "Zaplacená",
  stornovana: "Stornovaná",
  po_splatnosti: "Po splatnosti",
};

/** „Po splatnosti“ se neukládá – je to nezaplacená faktura po dni splatnosti. */
export function stavFaktury(f: Pick<FakturaJobi, "stav" | "splatnost">, dnes = new Date()): StavZobrazeni {
  if ((f.stav === "vystavena" || f.stav === "odeslana") && f.splatnost < dnesIso(dnes)) return "po_splatnosti";
  return f.stav;
}

export function dnesIso(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

async function token(): Promise<string | null> {
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data?.session?.access_token ?? null;
}

async function volej(telo: Record<string, unknown>): Promise<Response> {
  const t = await token();
  if (!t || !supabaseUrl || !supabaseAnonKey) throw new Error("Nejste přihlášeni.");
  return supabaseFetch(`${supabaseUrl}/functions/v1/jobi-faktury`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${t}`, apikey: supabaseAnonKey },
    body: JSON.stringify(telo),
  });
}

async function chybaZOdpovedi(r: Response): Promise<string> {
  const j = await r.json().catch(() => null) as { error?: string } | null;
  return j?.error || `Chyba ${r.status}`;
}

/** Stáhne PDF faktury (majitel aplikace, nebo vlastník/admin servisu). */
export async function stahnoutFakturuPdf(f: Pick<FakturaJobi, "id" | "cislo">): Promise<void> {
  const r = await volej({ action: "pdf", fakturaId: f.id });
  if (!r.ok) throw new Error(await chybaZOdpovedi(r));
  const blob = await r.blob();
  stahnoutSoubor(blob, `faktura-jobi-${f.cislo}.pdf`, "application/pdf");
}

/** Pošle fakturu e-mailem (PDF + QR). Vrací adresu, kam odešla. */
export async function odeslatFakturu(fakturaId: string, email?: string): Promise<string> {
  const r = await volej({ action: "odeslat", fakturaId, ...(email ? { email } : {}) });
  if (!r.ok) throw new Error(await chybaZOdpovedi(r));
  const j = await r.json() as { email?: string };
  return j.email ?? "";
}

// ── Servis: můj tarif a faktury ─────────────────────────────────────────────
export type MojePredplatne = {
  tarif: TarifKod | null;
  aktivni: boolean;
  cenaMesicne: number | null;
  rocne: boolean;
  cenaRocne: number | null;
  slevaRocniPct: number;
  pobockyNavic: number;
  smsBalicky: number;
  fakturacniEmail: string | null;
  zadostAt: string | null;
  faktury: Array<{ id: string; cislo: string; obdobi: string; mesicu: number; popis: string; castka: number; vystaveno: string; splatnost: string; stav: StavFaktury; zaplaceno: string | null }>;
};

export async function nactiMojePredplatne(serviceId: string): Promise<MojePredplatne | null> {
  if (!supabase) return null;
  // deno-lint-ignore no-explicit-any
  const { data, error } = await (supabase as any).rpc("jobi_predplatne_moje", { p_service_id: serviceId });
  if (error || !data) return null;
  return data as MojePredplatne;
}

export async function pozadatOTarif(serviceId: string, tarif: TarifKod, email: string, doplnky: { pobocky?: number; sms?: number; rocne?: boolean } = {}): Promise<void> {
  // Přes edge funkci: zapíše žádost a pošle upozornění majiteli aplikace.
  const r = await volej({ action: "zadost", serviceId, tarif, email: email.trim(), pobocky: doplnky.pobocky ?? 0, sms: doplnky.sms ?? 0, rocne: doplnky.rocne === true });
  if (!r.ok) throw new Error(await chybaZOdpovedi(r));
}
