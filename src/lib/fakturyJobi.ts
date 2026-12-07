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

import { TARIFY as CENIK_TARIFY, CENA_POBOCKY, CENA_SMS_BALICKU, SLEVA_ROCNI_PCT, cenaMesicne, cenaRocni, nazevTarifu, type DoplnekKod, type TarifKod } from "./cenik";

export type { TarifKod, DoplnekKod };
export { CENA_POBOCKY, CENA_SMS_BALICKU, SLEVA_ROCNI_PCT, cenaRocni, nazevTarifu };

/** Tarify z ceníku (src/lib/cenik.ts) – musí sedět s jobi_predplatne_cena v databázi. */
export const TARIFY: Array<{ kod: TarifKod; nazev: string; cena: number; popis: string }> =
  CENIK_TARIFY.map((t) => ({ kod: t.kod, nazev: t.nazev, cena: t.cena, popis: t.proKoho }));

/** Měsíční cena podle ceníku včetně doplňků (doplněk v ceně tarifu se neúčtuje). */
export function cenaTarifu(kod: TarifKod | null, pobocky = 0, sms = 0, doplnky: readonly string[] = [], zdarma: readonly string[] = []): number {
  return cenaMesicne({ tarif: kod, pobocky, sms, doplnky, zdarma });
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
  /** Dokoupené doplňky (jen ty, které tarif nemá v ceně). */
  doplnky: DoplnekKod[];
  /** Doplňky poskytnuté zdarma majitelem aplikace. */
  doplnkyZdarma: DoplnekKod[];
  /** Cena podle ceníku – liší se od cenaMesicne, když má servis individuální cenu. */
  cenaCenik: number | null;
  /** Do kdy platí přístup (nárok access); null = bez konce. */
  platnostDo: string | null;
  /** Zdroj přístupu: rucne / zkusebni / faktura / stripe. */
  zdrojPristupu: string | null;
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

export async function pozadatOTarif(serviceId: string, tarif: TarifKod, email: string, doplnky: { pobocky?: number; sms?: number; rocne?: boolean; doplnky?: DoplnekKod[] } = {}): Promise<void> {
  // Přes edge funkci: zapíše žádost a pošle upozornění majiteli aplikace.
  const r = await volej({ action: "zadost", serviceId, tarif, email: email.trim(), pobocky: doplnky.pobocky ?? 0, sms: doplnky.sms ?? 0, rocne: doplnky.rocne === true, doplnky: doplnky.doplnky ?? [] });
  if (!r.ok) throw new Error(await chybaZOdpovedi(r));
}
