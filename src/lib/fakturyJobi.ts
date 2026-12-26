/**
 * Faktury za předplatné Jobi – měsíční faktura převodem s QR platbou.
 *
 * Servis si sám závazně objedná předplatné; automat (migrace
 * 20261214090000_fakturace_automat.sql) vystaví fakturu 14 dní předem,
 * pošle ji e-mailem a hlídá upomínky. Majitel aplikace jen potvrzuje
 * přijaté platby v Owner → Faktury za Jobi. PDF a e-mail: edge funkce
 * jobi-faktury (ručně) a jobi-fakturace-automat (fronta).
 */
import { supabase, supabaseUrl, supabaseAnonKey, supabaseFetch } from "./supabaseClient";
import { stahnoutSoubor } from "./stahnoutSoubor";
import { nazevMesice, posunKlicMesice } from "./odmeny";
import { tr, trText, type TextKPrekladu } from "../i18n/preklad";

import { TARIFY as CENIK_TARIFY, CENA_POBOCKY, CENA_SMS_BALICKU, SLEVA_ROCNI_PCT, cenaMesicne, cenaRocni, nazevTarifu, type DoplnekKod, type TarifKod } from "./cenik";

export type { TarifKod, DoplnekKod };
export { CENA_POBOCKY, CENA_SMS_BALICKU, SLEVA_ROCNI_PCT, cenaRocni, nazevTarifu };

/** Tarify z ceníku (src/lib/cenik.ts) – musí sedět s jobi_predplatne_cena v databázi. */
export const TARIFY: Array<{ kod: TarifKod; nazev: string; cena: number; popis: TextKPrekladu }> =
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

export type DruhFaktury = "predplatne" | "doplatek" | "jednorazova" | "opravna";

export const POPIS_DRUHU_FAKTURY: Record<DruhFaktury, TextKPrekladu> = {
  predplatne: trText("Předplatné"),
  doplatek: trText("Doplatek"),
  jednorazova: trText("Jednorázová"),
  opravna: trText("Opravný doklad"),
};

export type FakturaJobi = {
  id: string;
  druh: DruhFaktury;
  /** Součet přijatých úhrad. Zaplacená = uhrazeno ≥ castka. */
  uhrazeno: number;
  /** Část za předplatné/doplatek – úhrada se započítává nejdřív na ni. */
  castka_predplatne: number;
  obdobi_od: string | null;
  obdobi_do: string | null;
  /** Předplatné začne až úhradou (první faktura, obnovení po přerušení, doplatek). */
  start_po_uhrade: boolean;
  automat: boolean;
  opravuje_id: string | null;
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

export const POPIS_STAVU_FAKTURY: Record<StavZobrazeni, TextKPrekladu> = {
  vystavena: trText("Vystavená"),
  odeslana: trText("Odeslaná"),
  zaplacena: trText("Zaplacená"),
  stornovana: trText("Stornovaná"),
  po_splatnosti: trText("Po splatnosti"),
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
  if (!t || !supabaseUrl || !supabaseAnonKey) throw new Error(tr("Nejste přihlášeni."));
  return supabaseFetch(`${supabaseUrl}/functions/v1/jobi-faktury`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${t}`, apikey: supabaseAnonKey },
    body: JSON.stringify(telo),
  });
}

async function chybaZOdpovedi(r: Response): Promise<string> {
  const j = await r.json().catch(() => null) as { error?: string } | null;
  return j?.error || tr("Chyba {status}", { status: r.status });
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
  /** standard | individualni | interni | testovaci */
  rezim: string;
  zkusebniDo: string | null;
  /** Závazná objednávka předplatného. */
  objednanoAt: string | null;
  /** Předplatné zrušené ke dni (konec zaplaceného období). */
  zrusenoK: string | null;
  /** Snížení tarifu od dalšího období. */
  zmenaDalsi: { tarif: TarifKod; pobocky: number; sms: number; doplnky: DoplnekKod[]; rocne: boolean } | null;
  /** Konec zaplaceného předplatného. */
  zaplacenoDo: string | null;
  kredit: number;
  faktury: Array<{
    id: string; cislo: string; druh: DruhFaktury; obdobi: string; mesicu: number; popis: string; castka: number; uhrazeno: number;
    vystaveno: string; splatnost: string; stav: StavFaktury; zaplaceno: string | null; vs: string; ucet: string;
    obdobiOd: string | null; obdobiDo: string | null; startPoUhrade: boolean;
  }>;
};

export type VolbyPredplatneho = { pobocky?: number; sms?: number; rocne?: boolean; doplnky?: DoplnekKod[] };

/** Co se stane po objednávce: ihned (bez zaplaceného období), doplatek (upgrade), od_dalsiho (downgrade), zadost (Jobi potvrdí). */
export type PlanObjednavky = {
  plan: "ihned" | "doplatek" | "od_dalsiho" | "zadost" | "beze_zmeny";
  cenaMesicne?: number;
  cenaObdobi?: number;
  doplatek?: number | null;
  odDne?: string | null;
  zaplacenoDo?: string | null;
  popis?: string;
};

export async function nactiMojePredplatne(serviceId: string): Promise<MojePredplatne | null> {
  if (!supabase) return null;
  // deno-lint-ignore no-explicit-any
  const { data, error } = await (supabase as any).rpc("jobi_predplatne_moje", { p_service_id: serviceId });
  if (error || !data) return null;
  return data as MojePredplatne;
}

/** Závazná objednávka / změna předplatného. Přes edge funkci (žádost pošle upozornění majiteli aplikace). */
export async function pozadatOTarif(serviceId: string, tarif: TarifKod, email: string, doplnky: VolbyPredplatneho = {}): Promise<PlanObjednavky & { cislo?: string | null; castka?: number | null }> {
  const r = await volej({ action: "zadost", serviceId, tarif, email: email.trim(), pobocky: doplnky.pobocky ?? 0, sms: doplnky.sms ?? 0, rocne: doplnky.rocne === true, doplnky: doplnky.doplnky ?? [] });
  if (!r.ok) throw new Error(await chybaZOdpovedi(r));
  return await r.json() as PlanObjednavky;
}

/** Náhled objednávky bez zápisu: co se stane a kolik se zaplatí. */
export async function nahledObjednavky(serviceId: string, tarif: TarifKod, volby: VolbyPredplatneho = {}): Promise<PlanObjednavky> {
  if (!supabase) throw new Error(tr("Nejste přihlášeni."));
  // deno-lint-ignore no-explicit-any
  const { data, error } = await (supabase as any).rpc("jobi_predplatne_objednat", {
    p_service_id: serviceId, p_tarif: tarif, p_pobocky: volby.pobocky ?? 0, p_sms: volby.sms ?? 0,
    p_doplnky: volby.doplnky ?? [], p_rocne: volby.rocne === true, p_email: null, p_nanecisto: true,
  });
  if (error) throw new Error(error.message);
  return data as PlanObjednavky;
}

/** Zrušení předplatného ke konci zaplaceného období (zrusit=false odvolá). */
export async function zrusitPredplatne(serviceId: string, zrusit = true): Promise<{ zruseno: boolean; k?: string }> {
  return await rpc("jobi_predplatne_zrusit", { p_service_id: serviceId, p_zrusit: zrusit });
}

// ── Owner: automat, platby, kredity, jednorázové služby, přehled ────────────
// deno-lint-ignore no-explicit-any
async function rpc<T = any>(nazev: string, args: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error(tr("Nejste přihlášeni."));
  // deno-lint-ignore no-explicit-any
  const { data, error } = await (supabase as any).rpc(nazev, args);
  if (error) throw new Error(error.message);
  return data as T;
}

/**
 * Přepínač přechodu (feature flag podle schématu): web z main se nasazuje
 * sám, migrace až schváleným workflow. Dokud v databázi není migrace
 * automatu (sloupec jobi_faktury.druh), Owner panely jedou postaru a panel
 * Finance jen oznámí, že čeká na databázi. Kladná odpověď se pamatuje,
 * záporná ne – po nasazení migrace stačí obrazovku otevřít znovu.
 */
let automatNasazen = false;
export async function fakturaceAutomatNasazena(): Promise<boolean> {
  if (automatNasazen) return true;
  if (!supabase) return false;
  // deno-lint-ignore no-explicit-any
  const { error } = await (supabase as any).from("jobi_faktury").select("druh").limit(1);
  automatNasazen = !error;
  return automatNasazen;
}

export type RezimAutomatu = "vypnuto" | "nahled" | "ostry";
export type RezimServisu = "standard" | "individualni" | "interni" | "testovaci";
// bez-prekladu-od: interní přehled majitele aplikace
export const POPIS_REZIMU_SERVISU: Record<RezimServisu, string> = {
  standard: "Standardní (ceník)",
  individualni: "Individuální",
  interni: "Interní",
  testovaci: "Testovací",
};
// bez-prekladu-do

/** Klíč idempotence: opakované kliknutí / požadavek nezapíše platbu dvakrát. */
export function novyKlic(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export const prijmoutPlatbu = (a: { castka: number; prijato: string; vs?: string | null; fakturaId?: string | null; klic: string; poznamka?: string | null }) =>
  rpc<{ platbaId: string; stav: string; zapocteno?: number; kredit?: number; zbyva?: number; opakovani?: boolean }>("jobi_platba_prijmi", {
    p_castka: a.castka, p_prijato: a.prijato, p_vs: a.vs ?? null, p_faktura_id: a.fakturaId ?? null, p_zdroj: "rucne", p_klic: a.klic, p_poznamka: a.poznamka ?? null,
  });
export const priraditPlatbu = (platbaId: string, cil: { fakturaId?: string; serviceId?: string }) =>
  rpc("jobi_platba_prirad", { p_platba_id: platbaId, p_faktura_id: cil.fakturaId ?? null, p_service_id: cil.serviceId ?? null });
export const zrusitPlatbu = (platbaId: string, duvod: string) => rpc("jobi_platba_zrus", { p_platba_id: platbaId, p_duvod: duvod });
export const pouzitKredit = (fakturaId: string, castka?: number) => rpc("jobi_kredit_pouzij", { p_faktura_id: fakturaId, p_castka: castka ?? null });
export const vratitKredit = (serviceId: string, castka: number, poznamka: string) => rpc<number>("jobi_kredit_vrat", { p_service_id: serviceId, p_castka: castka, p_poznamka: poznamka });
export const vystavitDobropis = (fakturaId: string, castka: number, duvod: string) => rpc("jobi_faktura_dobropis", { p_faktura_id: fakturaId, p_castka: castka, p_duvod: duvod });
export const vystavitDalsiPredplatne = (serviceId: string) => rpc<FakturaJobi>("jobi_predplatne_vystav", { p_service_id: serviceId });
export const nastavitRezimServisu = (serviceId: string, rezim: RezimServisu, automat: boolean) =>
  rpc("jobi_servis_fakturace_nastav", { p_service_id: serviceId, p_rezim: rezim, p_automat: automat });
export const nastavitAutomat = (rezim: RezimAutomatu) => rpc<RezimAutomatu>("jobi_fakturace_automat_nastav", { p_rezim: rezim });
export const overitUdajeDodavatele = (overeno: boolean) => rpc("jobi_fakturace_udaje_overit", { p_overeno: overeno });
export const spustitTik = () => rpc<{ rezim: string; vystaveno: Array<{ cislo: string; nazev: string; castka: number }>; chyby: Array<{ nazev: string; chyba: string }>; upominky: number }>("jobi_fakturace_tik", { p_dnes: null });

export type PolozkaJednorazova = { nazev: string; popis?: string; mnozstvi: number; jednotka?: string; cena: number };
export const vystavitJednorazove = (a: { serviceId: string; polozky: PolozkaJednorazova[]; zpusob: "samostatne" | "k_predplatnemu"; splatnost?: string | null; interniPoznamka?: string | null; nanecisto?: boolean }) =>
  rpc("jobi_jednorazove_vystav", {
    p_service_id: a.serviceId, p_polozky: a.polozky.map((p) => ({ ...p, dph_rezim: "neplatce" })), p_zpusob: a.zpusob,
    p_splatnost: a.splatnost || null, p_interni_poznamka: a.interniPoznamka || null, p_nanecisto: a.nanecisto === true,
  });
export const zrusitJednorazove = (id: string) => rpc("jobi_jednorazove_zrus", { p_id: id });

export type NavrhFaktury = {
  ok: boolean; serviceId: string; nazev: string; duvod?: string; automatServisu?: boolean; rezim?: string;
  od?: string; do?: string; mesicu?: number; startPoUhrade?: boolean; vystavitDne?: string; castka?: number; castkaPredplatne?: number; tarif?: string | null;
  polozky?: Array<{ druh: string; nazev: string; popis?: string; mnozstvi: number; cena: number }>;
};
export const nahledVarky = (doDne?: string) => rpc<{ dnes: string; do: string; navrhy: NavrhFaktury[] }>("jobi_fakturace_nahled", { p_do: doDne ?? null });

export type FinancniPrehled = {
  dnes: string; mrr: number; arr: number; automat: RezimAutomatu; udajeOvereny: string | null;
  aktivniPredplatne: Array<{ serviceId: string; nazev: string; tarif: string | null; cenaMesicne: number; rocne: boolean; rezim: string; automat: boolean; zrusenoK: string | null; zaplacenoDo: string }>;
  nezaplacene: { pocet: number; castka: number };
  poSplatnosti: { pocet: number; castka: number };
  vystavenoTentoMesic: { pocet: number; castka: number };
  ocekavane30: number;
  prijatoTentoMesic: number;
  kredity: Array<{ serviceId: string; nazev: string; zustatek: number }>;
  nesparovane: Array<{ id: string; prijato: string; castka: number; vs: string | null; zprava: string | null; protiucet: string | null; zdroj: string }>;
  prijmyMesice: Array<{ mesic: string; predplatne: number; jednorazove: number }>;
  jednorazoveCekaji: Array<{ id: string; serviceId: string; nazev: string; polozka: string; castka: number; interniPoznamka: string | null }>;
  emailyChyby: Array<{ fakturaId: string; cislo: string; druh: string; chyba: string | null; pokusy: number }>;
  audit: Array<{ at: string; akce: string; data: Record<string, unknown> | null; fakturaId: string | null; platbaId: string | null; servis: string | null; kdo: string | null }>;
};
export const nactiFinancniPrehled = () => rpc<FinancniPrehled>("jobi_fakturace_prehled", {});

type ExportData = {
  faktury: Array<{ cislo: string; druh: string; vystaveno: string; splatnost: string; vs: string; odberatel: string; ico: string; castka: number; uhrazeno: number; stav: string; zaplaceno: string | null; opravuje: string | null; polozky: Array<{ nazev: string; mnozstvi: number; cena: number; castka: number; druh: string; dph: string }> }>;
  platby: Array<{ prijato: string; castka: number; vs: string | null; zdroj: string; stav: string; protiucet: string | null; servis: string | null; faktury: string | null }>;
};

/** CSV pole: středník jako oddělovač (český Excel), uvozovky kolem textu. */
export function csvPole(v: unknown): string {
  if (v == null) return "";
  if (typeof v === "number") return String(v).replace(".", ",");
  // Text začínající =, +, -, @ by Excel vyhodnotil jako vzorec.
  const t = /^[=+\-@\t]/.test(String(v)) ? `'${String(v)}` : String(v);
  return /[;"\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}

// bez-prekladu-od: účetní export majitele aplikace
export function exportDoCsv(d: ExportData): { faktury: string; platby: string } {
  const r = (pole: unknown[]) => pole.map(csvPole).join(";");
  const faktury = [
    r(["Číslo", "Druh", "Vystaveno", "Splatnost", "VS", "Odběratel", "IČO", "Částka", "Uhrazeno", "Stav", "Zaplaceno", "Opravuje", "Položky"]),
    ...d.faktury.map((f) => r([f.cislo, POPIS_DRUHU_FAKTURY[f.druh as DruhFaktury] ?? f.druh, f.vystaveno, f.splatnost, f.vs, f.odberatel, f.ico, Number(f.castka), Number(f.uhrazeno), f.stav, f.zaplaceno, f.opravuje,
      (f.polozky ?? []).map((p) => `${p.nazev} ${p.mnozstvi}× ${p.cena}`).join(" | ")])),
  ].join("\r\n");
  const platby = [
    r(["Přijato", "Částka", "VS", "Zdroj", "Stav", "Protiúčet", "Servis", "Faktury"]),
    ...d.platby.map((p) => r([p.prijato, Number(p.castka), p.vs, p.zdroj, p.stav, p.protiucet, p.servis, p.faktury])),
  ].join("\r\n");
  return { faktury: "\uFEFF" + faktury, platby: "\uFEFF" + platby };
}
// bez-prekladu-do

export async function exportUcetnictvi(od: string, doDne: string): Promise<void> {
  const d = await rpc<ExportData>("jobi_fakturace_export", { p_od: od, p_do: doDne });
  const csv = exportDoCsv(d);
  stahnoutSoubor(new Blob([csv.faktury], { type: "text/csv;charset=utf-8" }), `jobi-faktury-${od}-${doDne}.csv`, "text/csv");
  stahnoutSoubor(new Blob([csv.platby], { type: "text/csv;charset=utf-8" }), `jobi-platby-${od}-${doDne}.csv`, "text/csv");
}
