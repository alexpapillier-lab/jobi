/**
 * Více firem (právních subjektů) v jednom servisu – migrace 20261203190000.
 *
 * Hlavní firma jsou dál Údaje firmy v Nastavení (`firmaId = null`). Další
 * firmy jsou v tabulce `firmy` a zakázka, reklamace i faktura nesou
 * `firma_id`. Doklady skládají údaje ve vrstvách: firma servisu → pobočka
 * (adresa provozovny, telefon) → firma zakázky (název, IČO, DIČ, sídlo, účet).
 *
 * Servis bez dalších firem se nechová nijak jinak než dřív.
 */
import { NIC_SE_NEZMENILO, nicSeNezmenilo } from "./nicSeNezmenilo";
import { useEffect, useState } from "react";
import { supabase } from "./supabaseClient";
import type { CompanyData } from "./companyData";
import { tr, trD, trText } from "../i18n/preklad";
import { jenPoVypadku, odebirejZmeny } from "./zivyOdber";

export type Firma = {
  id: string;
  serviceId: string;
  nazev: string;
  /** Zkratka do čísla faktury (FV + kód), A–Z, nejvýš 3. */
  kod: string;
  ico: string;
  dic: string;
  adresaUlice: string;
  adresaMesto: string;
  adresaPsc: string;
  email: string;
  telefon: string;
  bankAccount: string;
  iban: string;
  swift: string;
  /** RRRR-MM-DD, od kdy firma doklady vystavuje; prázdné = bez omezení. */
  platnaOd: string;
  /** Zápis v obchodním / živnostenském rejstříku – tiskne se na dokladech. */
  zapisRejstrik: string;
  /** Plátce DPH; neplátce = doklady bez DIČ a rekapitulace DPH. */
  platceDph: boolean;
  archivovana: boolean;
  poradi: number;
};

export type FirmaInput = Omit<Firma, "id" | "serviceId" | "poradi" | "archivovana"> & { id?: string; poradi?: number; archivovana?: boolean };

const str = (v: unknown): string => (typeof v === "string" ? v : "");

export function mapFirma(r: Record<string, unknown>): Firma {
  return {
    id: String(r.id),
    serviceId: String(r.service_id),
    nazev: str(r.nazev),
    kod: str(r.kod),
    ico: str(r.ico),
    dic: str(r.dic),
    adresaUlice: str(r.adresa_ulice),
    adresaMesto: str(r.adresa_mesto),
    adresaPsc: str(r.adresa_psc),
    email: str(r.email),
    telefon: str(r.telefon),
    bankAccount: str(r.bank_account),
    iban: str(r.iban),
    swift: str(r.swift),
    platnaOd: str(r.platna_od),
    zapisRejstrik: str(r.zapis_rejstrik),
    platceDph: r.platce_dph === true,
    archivovana: r.archivovana === true,
    poradi: typeof r.poradi === "number" ? r.poradi : 0,
  };
}

/** Zkratka firmy: velká písmena bez diakritiky, nejvýš 3. */
export function normalizujKodFirmy(raw: string): string {
  return raw.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 3);
}

/** Řada faktur firmy: „FV“ + kód („FVB“). Hlavní firma má řadu beze změny. */
export function prefixFaktury(prefixDruhu: string, firma: Pick<Firma, "kod"> | null | undefined): string {
  return firma?.kod ? `${prefixDruhu}${firma.kod}` : prefixDruhu;
}

/**
 * Je dodavatel dokladu plátce DPH? Servis plátce a firma dokladu není neplátce.
 * Platí pro sazbu položek i pro tisk. Zrcadlo platceDokladu v
 * supabase/functions/_shared/fakturyApi.ts.
 */
export function platceDokladu(servisPlatce: boolean, firma: Pick<Firma, "platceDph"> | null | undefined): boolean {
  return servisPlatce && (firma ? firma.platceDph : true);
}

/**
 * Položky dokladu po změně firmy na firmu s jiným plátcovstvím.
 * Neplátce: sazba 0; když má servis ceny s DPH, cena řádku se vrátí na cenu
 * s daní (zákazník platí stejně). Plátce: řádky se sazbou 0 dostanou výchozí
 * sazbu a z ceny s DPH se daň vyjme. Kvůli haléřům ze zaokrouhlení má
 * volající uživatele vyzvat ke kontrole cen.
 */
export function polozkyPodlePlatcovstvi<T extends { unit_price: number; vat_rate: number }>(
  polozky: T[],
  platce: boolean,
  dph: { defaultVatRate: number; pricesIncludeVat: boolean },
): T[] {
  const naHalere = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
  return polozky.map((it) => {
    if (!platce) {
      if (!(it.vat_rate > 0)) return it;
      return { ...it, vat_rate: 0, unit_price: dph.pricesIncludeVat ? naHalere(it.unit_price * (1 + it.vat_rate / 100)) : it.unit_price };
    }
    if (it.vat_rate !== 0 || !(dph.defaultVatRate > 0)) return it;
    return { ...it, vat_rate: dph.defaultVatRate, unit_price: dph.pricesIncludeVat ? naHalere(it.unit_price / (1 + dph.defaultVatRate / 100)) : it.unit_price };
  });
}

/** Chyby formuláře firmy; prázdný objekt = v pořádku. */
export function chybyFirmy(f: Pick<FirmaInput, "nazev" | "kod" | "ico">, ostatniKody: string[]): Partial<Record<"nazev" | "kod" | "ico", string>> {
  const out: Partial<Record<"nazev" | "kod" | "ico", string>> = {};
  if (!f.nazev.trim()) out.nazev = tr("Chybí název firmy.");
  const kod = normalizujKodFirmy(f.kod);
  if (!kod) out.kod = tr("Zkratka je povinná (1–3 písmena), dává se do čísla faktury.");
  else if (ostatniKody.includes(kod)) out.kod = tr("Tuhle zkratku už má jiná firma.");
  if (f.ico.trim() && !/^\d{8}$/.test(f.ico.replace(/\s/g, ""))) out.ico = tr("IČO má 8 číslic.");
  return out;
}

/**
 * Údaje pro doklad: firma zakázky přepíše název, IČO, DIČ a účet; sídlo
 * jen když je vyplněné (jinak zůstane adresa pobočky / servisu). Telefon
 * a e-mail přepíše jen vyplněné – zákazník volá do prodejny.
 */
export function companyDataForFirma<T extends CompanyData | Record<string, unknown>>(cd: T, firma: Firma | null | undefined): T {
  if (!firma) return cd;
  const out: Record<string, unknown> = { ...(cd as Record<string, unknown>) };
  out.name = firma.nazev;
  // Jiné IČO = jiný subjekt; IČO a DIČ hlavní firmy by na dokladu byly špatně i prázdné.
  out.ico = firma.ico;
  // Neplátce DPH: DIČ na doklad nepatří (rekapitulaci DPH vypne vatPayer).
  out.dic = firma.platceDph ? firma.dic : "";
  out.vatPayer = firma.platceDph;
  // Zápis hlavní firmy by u jiného subjektu byl špatně – i prázdný přepíše.
  out.registration = firma.zapisRejstrik;
  out.bankAccount = firma.bankAccount;
  out.iban = firma.iban;
  out.swift = firma.swift;
  if (firma.adresaUlice.trim() || firma.adresaMesto.trim() || firma.adresaPsc.trim()) {
    out.addressStreet = firma.adresaUlice;
    out.addressCity = firma.adresaMesto;
    out.addressZip = firma.adresaPsc;
  }
  if (firma.telefon.trim()) out.phone = firma.telefon;
  if (firma.email.trim()) out.email = firma.email;
  return out as T;
}

export async function nactiFirmy(serviceId: string): Promise<{ firmy: Firma[]; error?: string; vypadek?: boolean }> {
  if (!supabase) return { firmy: [] };
  const { data, error } = await (supabase.from("firmy") as any)
    .select("*")
    .eq("service_id", serviceId)
    .order("poradi", { ascending: true })
    .order("created_at", { ascending: true });
  if (error) {
    // Starší databáze tabulku nezná – aplikace se chová jako s jednou firmou.
    const bezTabulky = ["42P01", "PGRST205"].includes(String((error as { code?: string }).code ?? ""));
    return { firmy: [], error: String(error.message ?? error), vypadek: !bezTabulky };
  }
  return { firmy: ((data ?? []) as Record<string, unknown>[]).map(mapFirma) };
}

function lidskaChyba(msg: string): string {
  if (/firmy_service_id_kod_key|duplicate key/i.test(msg)) return tr("Tuhle zkratku už má jiná firma.");
  if (/firmy_pravidla|firmy_prirazeni/i.test(msg)) return tr("Firma je v pravidlech přiřazení (Nastavení → Firmy) – nejdřív ji z pravidel odeberte.");
  if (/foreign key|violates foreign key/i.test(msg)) return tr("Firma už má zakázky, doklady, pokladnu nebo sklad – smazat ji nejde, můžete ji archivovat.");
  if (/row-level security/i.test(msg)) return tr("Firmy může měnit jen majitel nebo správce servisu.");
  if (/kod_check/i.test(msg)) return tr("Zkratka smí mít jen velká písmena A–Z, nejvýš tři.");
  return msg;
}

export async function ulozFirmu(serviceId: string, f: FirmaInput): Promise<{ firma?: Firma; error?: string }> {
  if (!supabase) return { error: tr("Supabase není k dispozici") };
  const n = (v: string) => v.trim() || null;
  const row: Record<string, unknown> = {
    service_id: serviceId,
    nazev: f.nazev.trim(),
    kod: normalizujKodFirmy(f.kod),
    ico: f.ico.replace(/\s/g, "") || null,
    dic: n(f.dic.toUpperCase()),
    adresa_ulice: n(f.adresaUlice),
    adresa_mesto: n(f.adresaMesto),
    adresa_psc: n(f.adresaPsc),
    email: n(f.email),
    telefon: n(f.telefon),
    bank_account: n(f.bankAccount),
    iban: f.iban.replace(/\s/g, "").toUpperCase() || null,
    swift: n(f.swift.toUpperCase()),
    platna_od: f.platnaOd || null,
    zapis_rejstrik: n(f.zapisRejstrik ?? ""),
    platce_dph: f.platceDph === true,
  };
  if (typeof f.archivovana === "boolean") row.archivovana = f.archivovana;
  if (typeof f.poradi === "number") row.poradi = f.poradi;
  if (f.id) row.id = f.id;
  const { data, error } = await (supabase.from("firmy") as any).upsert(row, { onConflict: "id" }).select("*").single();
  if (error) return { error: lidskaChyba(String(error.message ?? error)) };
  return { firma: mapFirma(data as Record<string, unknown>) };
}

export async function archivujFirmu(id: string, archivovana: boolean): Promise<{ error?: string }> {
  if (!supabase) return { error: tr("Supabase není k dispozici") };
  const { data, error } = await (supabase.from("firmy") as any).update({ archivovana }).eq("id", id).select("id");
  if (error) return { error: lidskaChyba(String(error.message ?? error)) };
  return nicSeNezmenilo(data) ? { error: trD(NIC_SE_NEZMENILO) } : {};
}

export async function smazFirmu(id: string): Promise<{ error?: string }> {
  if (!supabase) return { error: tr("Supabase není k dispozici") };
  const { data, error } = await (supabase.from("firmy") as any).delete().eq("id", id).select("id");
  if (error) return { error: lidskaChyba(String(error.message ?? error)) };
  return nicSeNezmenilo(data) ? { error: trD(NIC_SE_NEZMENILO) } : {};
}

/** Firma zakázky / reklamace; null = hlavní firma. */
export async function nastavFirmuZakazky(tabulka: "tickets" | "warranty_claims", id: string, firmaId: string | null, rucne = false): Promise<{ error?: string }> {
  if (!supabase) return { error: tr("Supabase není k dispozici") };
  // `rucne`: servis má pravidla přiřazení – výběr se uloží jako ruční (i hlavní firma),
  // aby ho pravidla nepřepsala (migrace 20270115100000).
  const zmena = tabulka === "tickets" && rucne ? { firma_id: firmaId, firma_rucne: true } : { firma_id: firmaId };
  const { data, error } = await (supabase.from(tabulka) as any).update(zmena).eq("id", id).select("firma_id");
  if (error) return { error: lidskaChyba(String(error.message ?? error)) };
  // Hlásit úspěch jen tehdy, když databáze firmu opravdu změnila.
  const ulozeno = (data as { firma_id: string | null }[] | null)?.[0];
  return !ulozeno || (ulozeno.firma_id ?? null) !== firmaId ? { error: trD(NIC_SE_NEZMENILO) } : {};
}

// ---------------------------------------------------------------------------
// Synchronní cache pro skládání dokladů (stejně jako pobočky v branches.ts).

let cache = new Map<string, Firma[]>();
const UDALOST = "jobi:firmy";

export function setCachedFirmy(serviceId: string, firmy: Firma[]): void {
  cache = new Map(cache);
  cache.set(serviceId, firmy);
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(UDALOST, { detail: { serviceId } }));
}

export function getCachedFirma(serviceId: string | null | undefined, firmaId: string | null | undefined): Firma | null {
  if (!serviceId || !firmaId) return null;
  return cache.get(serviceId)?.find((f) => f.id === firmaId) ?? null;
}

/** Hláška, když firmu dokladu nejde načíst – doklad se pak nevydá (ne na hlavní firmu). */
export const CHYBA_FIRMA_NENACTENA = trText("Firmu zakázky se nepodařilo načíst, doklad by vyšel na jinou firmu. Zkontrolujte připojení a zkuste to znovu.");

/**
 * Firma pro doklad – nikdy potichu hlavní firma místo nenačtené.
 *
 * getCachedFirma vrací null i ve chvíli, kdy se seznam firem ještě nenačetl
 * (hned po startu, po výpadku sítě); doklad zakázky jiné firmy by pak vyšel
 * s údaji hlavní firmy. Tady se v tom případě seznam načte, a když firma
 * pořád chybí, vyhodí se chyba.
 */
export async function zajistiFirmuDokladu(serviceId: string | null | undefined, firmaId: string | null | undefined): Promise<Firma | null> {
  if (!firmaId) return null;
  const zCache = getCachedFirma(serviceId, firmaId);
  if (zCache) return zCache;
  if (!serviceId) throw new Error(trD(CHYBA_FIRMA_NENACTENA));
  const { firmy, error } = await nactiFirmy(serviceId);
  if (!error) setCachedFirmy(serviceId, firmy);
  const firma = firmy.find((f) => f.id === firmaId);
  if (!firma) throw new Error(trD(CHYBA_FIRMA_NENACTENA));
  return firma;
}

export function getCachedFirmy(serviceId: string | null | undefined): Firma[] {
  if (!serviceId) return [];
  return cache.get(serviceId) ?? [];
}

/** Rozestupy dalších pokusů, když se seznam firem nepodaří načíst. */
const PAUZY_NACTENI_MS = [2_000, 5_000, 15_000, 60_000];

/**
 * Firmy servisu s živou aktualizací. Výpadek není „servis nemá další firmy“:
 * zůstane poslední známý seznam a načtení se zkouší znovu. Plní i synchronní cache pro doklady,
 * takže stačí, aby hook běžel někde nahoře (App).
 */
export function useFirmy(serviceId: string | null): { firmy: Firma[]; nacteno: boolean; obnov: () => void } {
  const [firmy, setFirmy] = useState<Firma[]>(() => getCachedFirmy(serviceId));
  const [nacteno, setNacteno] = useState(false);
  const [verze, setVerze] = useState(0);

  useEffect(() => {
    if (!serviceId || !supabase) { setFirmy([]); setNacteno(true); return; }
    let zruseno = false;
    let poradi = 0;
    let casovac: ReturnType<typeof setTimeout> | undefined;
    // Jiný servis nesmí ukazovat firmy předchozího.
    setFirmy(getCachedFirmy(serviceId));
    setNacteno(cache.has(serviceId));
    const nacti = async (pokus = 0) => {
      const muj = ++poradi;
      if (casovac) clearTimeout(casovac);
      const { firmy: f, vypadek } = await nactiFirmy(serviceId).catch(() => ({ firmy: [] as Firma[], vypadek: true }));
      if (zruseno || muj !== poradi) return;
      if (vypadek) {
        casovac = setTimeout(() => void nacti(pokus + 1), PAUZY_NACTENI_MS[Math.min(pokus, PAUZY_NACTENI_MS.length - 1)]);
        return;
      }
      setCachedFirmy(serviceId, f);
      setFirmy(f);
      setNacteno(true);
    };
    void nacti();
    const odhlas = odebirejZmeny(
      `firmy:${serviceId}`,
      (k) => k.on("postgres_changes", { event: "*", schema: "public", table: "firmy", filter: `service_id=eq.${serviceId}` }, () => void nacti()),
      jenPoVypadku(() => void nacti()),
    );
    const zJinehoMista = (e: Event) => {
      const d = (e as CustomEvent<{ serviceId?: string }>).detail;
      if (d?.serviceId === serviceId) setFirmy(getCachedFirmy(serviceId));
    };
    window.addEventListener(UDALOST, zJinehoMista);
    return () => {
      zruseno = true;
      if (casovac) clearTimeout(casovac);
      window.removeEventListener(UDALOST, zJinehoMista);
      odhlas();
    };
  }, [serviceId, verze]);

  return { firmy, nacteno, obnov: () => setVerze((v) => v + 1) };
}

/** Popisek firmy do výběru: „Název (IČO …)“. */
export function popisFirmy(f: Pick<Firma, "nazev" | "ico" | "archivovana">): string {
  return `${f.ico ? tr("{nazev} (IČO {ico})", { nazev: f.nazev, ico: f.ico }) : f.nazev}${f.archivovana ? ` – ${tr("archivovaná")}` : ""}`;
}

// ---------------------------------------------------------------------------
// Obrat firem a limit plátce DPH (krok 3).

/** Limit obratu za kalendářní rok, nad kterým se firma stává plátcem DPH od 1. 1. dalšího roku. */
export const LIMIT_DPH = 2_000_000;
/** Při překročení se firma stává plátcem hned (od následujícího dne). */
export const LIMIT_DPH_IHNED = 2_536_500;
/** Kde upozornit: 70, 85 a 95 % limitu. */
export const PRAHY_UPOZORNENI = [0.7, 0.85, 0.95] as const;

/** Klíč hlavní firmy v mapách obratu (firma_id = null). */
export const HLAVNI = "hlavni";
export const KLIC_OBRATU_MIMO = "firmyObratMimo";

export type ObratFirmy = { klic: string; obratJobi: number; zakazek: number; faktur: number };

/** `{ [firmaId | "hlavni"]: { [rok]: Kč } }` z configu; vadné hodnoty pryč. */
export function normalizujObratMimo(raw: unknown): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [k, roky] of Object.entries(raw as Record<string, unknown>)) {
    if (!roky || typeof roky !== "object" || Array.isArray(roky)) continue;
    for (const [rok, v] of Object.entries(roky as Record<string, unknown>)) {
      const n = typeof v === "number" ? v : Number(v);
      if (/^\d{4}$/.test(rok) && Number.isFinite(n) && n >= 0) (out[k] ??= {})[rok] = n;
    }
  }
  return out;
}

export type StavLimitu = { podil: number; uroven: 0 | 1 | 2 | 3 | 4; zbyva: number };

/** Jak blízko je obrat limitu: úroveň 0 = pod 70 %, 1–3 = prahy, 4 = přes limit. */
export function stavLimitu(obrat: number, limit = LIMIT_DPH): StavLimitu {
  const podil = limit > 0 ? obrat / limit : 0;
  const uroven = (podil >= 1 ? 4 : PRAHY_UPOZORNENI.filter((p) => podil >= p).length) as StavLimitu["uroven"];
  return { podil, uroven, zbyva: Math.max(0, Math.round((limit - obrat) * 100) / 100) };
}

export async function nactiObratFirem(serviceId: string, rok: number): Promise<{ obraty: ObratFirmy[]; error?: string }> {
  if (!supabase) return { obraty: [] };
  const { data, error } = await (supabase as any).rpc("firmy_obrat", { p_service_id: serviceId, p_rok: rok });
  if (error) return { obraty: [], error: String(error.message ?? error) };
  return {
    obraty: ((data ?? []) as Record<string, unknown>[]).map((r) => ({
      klic: typeof r.firma_id === "string" ? r.firma_id : HLAVNI,
      obratJobi: Number(r.obrat) || 0,
      zakazek: Number(r.zakazek) || 0,
      faktur: Number(r.faktur) || 0,
    })),
  };
}

/** Firma pohybu pokladny: přes zakázku nebo fakturu; bez nich `null` (ruční pohyb). */
export async function nactiFirmyPohybu(ticketIds: string[], invoiceIds: string[]): Promise<{ zakazky: Map<string, string>; faktury: Map<string, string> }> {
  const zakazky = new Map<string, string>();
  const faktury = new Map<string, string>();
  if (!supabase) return { zakazky, faktury };
  const davky = <T,>(xs: T[]) => Array.from({ length: Math.ceil(xs.length / 150) }, (_, i) => xs.slice(i * 150, i * 150 + 150));
  for (const d of davky([...new Set(ticketIds)])) {
    const { data } = await (supabase.from("tickets") as any).select("id, firma_id").in("id", d);
    for (const r of (data ?? []) as { id: string; firma_id: string | null }[]) zakazky.set(r.id, r.firma_id ?? HLAVNI);
  }
  for (const d of davky([...new Set(invoiceIds)])) {
    const { data } = await (supabase.from("invoices") as any).select("id, firma_id").in("id", d);
    for (const r of (data ?? []) as { id: string; firma_id: string | null }[]) faktury.set(r.id, r.firma_id ?? HLAVNI);
  }
  return { zakazky, faktury };
}
