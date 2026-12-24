/**
 * EET 2.0 v aplikaci: nastavení po firmách, stav tržeb a odeslání.
 *
 * Tržby vznikají samy v databázi z pokladních pohybů (trigger eet_po_pohybu)
 * a odesílá je edge funkce `eet` – hned po platbě (eetPoPlatbe) a každou
 * minutu z cronu. Aplikace jen ukazuje stav a nabízí „Odeslat znovu“.
 */
import { useCallback, useEffect, useState } from "react";
import { supabase } from "./supabaseClient";
import { eicProZobrazeni, jednotkaVypadaPlatne } from "../../supabase/functions/_shared/eet.ts";

export { eicProZobrazeni, jednotkaVypadaPlatne };

export type EetRezim = "vypnuto" | "jobi" | "externi";
export type EetProstredi = "playground" | "produkce";
export type EetStavTrzby = "ceka" | "odesila" | "potvrzeno" | "chyba_docasna" | "chyba" | "zruseno";

export type EetNastaveni = {
  id: string;
  firmaId: string | null;
  /** Pobočka s vlastním IČO (samostatný poplatník); null u firem. */
  branchId: string | null;
  rezim: EetRezim;
  prostredi: EetProstredi;
  eic: string | null;
  aktivniOd: string | null;
  externiNazev: string | null;
  dyskoEvidovat: boolean;
  certCn: string | null;
  certPlatnyOd: string | null;
  certPlatnyDo: string | null;
  certNahranAt: string | null;
  /** Od kdy běží ostrá evidence; v budoucnosti u zkušebního režimu = naplánované zapnutí. */
  ostryOd?: string | null;
};

export type EetJednotka = { nastaveniId: string; branchId: string | null; idJednotky: string };

export type EetTrzba = {
  id: string;
  pohybId: string;
  firmaId: string | null;
  druh: "trzba" | "storno" | "vratka";
  prostredi: EetProstredi;
  eic: string;
  idJednotky: string | null;
  idPokl: string;
  poradCis: string;
  datTrzby: string;
  celkTrzba: number;
  stav: EetStavTrzby;
  pok: string | null;
  test: boolean | null;
  chybaText: string | null;
  varovani: Array<{ kod: number; text: string }> | null;
  zrusenoDuvod: string | null;
};

export type EetPrehled = { cekajici: number; kReseni: number; nejstarsi: string | null };

export const STAV_TEXT: Record<EetStavTrzby, string> = {
  ceka: "čeká na odeslání",
  odesila: "odesílá se",
  potvrzeno: "evidováno",
  chyba_docasna: "zkusí se znovu",
  chyba: "vyžaduje řešení",
  zruseno: "neodesílá se",
};

/** Tržba, kterou musí někdo vyřešit: chyba, nebo visí déle než hodinu (lhůta 48 h). */
export function trzbaKReseni(t: Pick<EetTrzba, "stav" | "datTrzby">, ted = new Date()): boolean {
  if (t.stav === "chyba") return true;
  if (t.stav === "potvrzeno" || t.stav === "zruseno") return false;
  return ted.getTime() - new Date(t.datTrzby).getTime() > 3_600_000;
}

/** Nastavení poplatníka: firma (null = hlavní firma), nebo pobočka s vlastním IČO; bez řádku = EET vypnutá. */
export function nastaveniFirmy(seznam: readonly EetNastaveni[], firmaId: string | null, branchId: string | null = null): EetNastaveni | null {
  return seznam.find((n) => n.firmaId === firmaId && n.branchId === branchId) ?? null;
}

/** Eviduje Jobi za nějakou firmu servisu? (ukáže volbu „převod na provozovně“ a stav EET.) */
export function eetVJobiZapnuta(seznam: readonly EetNastaveni[]): boolean {
  return seznam.some((n) => n.rezim === "jobi");
}

/** Veřejné testovací EIČ Playgroundu (zrcadlo TESTOVACI_EIC v _shared/eetOdeslani.ts). */
export const TESTOVACI_EIC: ReadonlySet<string> = new Set(["CZ00000019", "CZ683555118", "CZ8551015704"]);

/** Nahraný je veřejný testovací certifikát Playgroundu (zkušební provoz). */
export function testovaciCertifikat(n: Pick<EetNastaveni, "certCn">): boolean {
  return !!n.certCn && TESTOVACI_EIC.has(n.certCn);
}

/** Co chybí, aby firma mohla odesílat (pro Nastavení). */
export function coChybi(n: EetNastaveni, jednotky: readonly EetJednotka[], ted = new Date()): string[] {
  if (n.rezim !== "jobi") return [];
  const out: string[] = [];
  if (!n.eic) out.push("EIČ");
  if (!jednotky.some((j) => j.nastaveniId === n.id)) out.push("číslo evidenční jednotky");
  if (!n.certCn) out.push("certifikát");
  else if (n.certPlatnyDo && new Date(n.certPlatnyDo).getTime() < ted.getTime()) out.push("platný certifikát (vypršel)");
  else if (n.eic && n.certCn !== n.eic && !(n.prostredi === "playground" && testovaciCertifikat(n))) out.push(`certifikát pro ${eicProZobrazeni(n.eic)} (nahraný je pro ${eicProZobrazeni(n.certCn)})`);
  return out;
}

/** Krok přehledu v Nastavení → EET: hotovo / chybí (+ krátký popis). */
/**
 * Poplatník eviduje v Jobi, je ještě ve zkušebním režimu, ale má už ostrý
 * certifikát z DIS+. Zkušební prostředí takový certifikát nepřijímá, takže se
 * do zapnutí ostré evidence nic neposílá a tržby nevznikají (zrcadlo
 * eet_jen_pripraveno v databázi).
 */
export function pripravenoNaOstry(n: Pick<EetNastaveni, "rezim" | "prostredi" | "certCn">): boolean {
  return n.rezim === "jobi" && n.prostredi === "playground" && !!n.certCn && !testovaciCertifikat(n);
}

export const TEXT_PRIPRAVENO = "Připraveno na ostrý provoz, do zapnutí se nic neposílá.";
export const TEXT_ODESILANI_NEPOVOLENO = "Odesílání finanční správě zatím není v Jobi povolené. Ostré tržby počkají ve frontě a odešlou se samy, jakmile ho provozovatel Jobi povolí.";

export const TEXT_OSTRA_BEZ_CERTIFIKATU = "Chybí certifikát firmy – ostré tržby čekají a neodešlou se, dokud ho správce nenahraje v Nastavení → EET.";

/** Ostrá evidence běží, ale certifikát firmy chybí nebo je nahraný jen testovací. */
export function ostraBezCertifikatu(n: Pick<EetNastaveni, "rezim" | "prostredi" | "certCn">): boolean {
  return n.rezim === "jobi" && n.prostredi === "produkce" && (!n.certCn || testovaciCertifikat(n));
}

/** Výchozí začátek ostré evidence: povinnost platí od 1. 1. 2027. */
export const VYCHOZI_DEN_OSTRE = "2027-01-01";

/** Posun pražského času proti UTC v daném okamžiku (minuty; zima 60, léto 120). */
function posunPrahy(okamzik: number): number {
  const c = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Prague", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(okamzik));
  const h = (t: string) => Number(c.find((x) => x.type === t)?.value);
  return Math.round((Date.UTC(h("year"), h("month") - 1, h("day"), h("hour"), h("minute"), h("second")) - okamzik) / 60000);
}

/**
 * Půlnoc (začátek dne) pražského času jako okamžik v UTC – nezávisle na tom,
 * v jakém pásmu běží zařízení. Např. 2027-01-01 → 2026-12-31T23:00:00.000Z.
 * Vrací null pro neplatné datum.
 */
export function pulnocPraha(den: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(den);
  if (!m) return null;
  const utc = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (new Date(utc).toISOString().slice(0, 10) !== den) return null;
  const okamzik = utc - posunPrahy(utc) * 60000;
  // Posun se počítá v cílovém okamžiku (kvůli dnům se změnou času).
  return new Date(utc - posunPrahy(okamzik) * 60000).toISOString();
}

/** Čas zapnutí česky v pražském čase, např. „1. 1. 2027 v 0:00“. */
export function casZapnuti(iso: string): string {
  const d = new Date(iso);
  const den = d.toLocaleDateString("cs-CZ", { timeZone: "Europe/Prague", day: "numeric", month: "numeric", year: "numeric" });
  const cas = d.toLocaleTimeString("cs-CZ", { timeZone: "Europe/Prague", hour: "numeric", minute: "2-digit" });
  return `${den} v ${cas}`;
}

/** Ostrá evidence je naplánovaná a ještě nezačala (zkušební režim s časem zapnutí). */
export function naplanovanaOstra(n: Pick<EetNastaveni, "rezim" | "prostredi" | "ostryOd">): boolean {
  return n.rezim === "jobi" && n.prostredi === "playground" && !!n.ostryOd;
}

/**
 * Proč poplatník ještě nemůže do ostré evidence; null = připraven. Zrcadlo
 * eet_ostra_prekazka v databázi (ta rozhoduje, tady jen pro tlačítko a text).
 */
export function ostraPrekazka(n: EetNastaveni, jednotky: readonly EetJednotka[], od: Date | null = null, ted = new Date()): string | null {
  if (n.rezim !== "jobi") return "Firma tržby v Jobi neeviduje.";
  if (n.prostredi === "produkce") return "Ostrá evidence už běží.";
  if (!n.certCn) return "Chybí certifikát.";
  if (testovaciCertifikat(n)) return "Nahraný je testovací certifikát – nahrajte certifikát firmy z DIS+.";
  const hranice = Math.max(ted.getTime(), od?.getTime() ?? 0);
  if (!n.certPlatnyDo || new Date(n.certPlatnyDo).getTime() <= hranice) return "Certifikát vypršel nebo vyprší dřív, než má ostrá evidence začít.";
  if (!n.eic) return "Chybí EIČ.";
  if (n.certCn !== n.eic) return "Certifikát patří jinému EIČ, než má firma vyplněné.";
  if (!jednotky.some((j) => j.nastaveniId === n.id && j.idJednotky.trim())) return "Chybí číslo provozovny.";
  return null;
}

/** nepotrebny = krok se u tohoto poplatníka nedělá (nezobrazuje se jako chybějící ani hotový). */
export type EetKrok = { klic: "certifikat" | "provozovna" | "zkouska" | "ostry"; nazev: string; hotovo: boolean; text: string; nepotrebny?: boolean };

/**
 * Přehled poplatníka, který eviduje v Jobi: certifikát (platnost), provozovna,
 * zkušební platba, ostrý provoz. zkusebnich = počet potvrzených zkušebních tržeb.
 */
export function krokyEet(n: EetNastaveni, jednotky: readonly EetJednotka[], zkusebnich: number, ted = new Date()): EetKrok[] {
  const dni = dniDoKonceCertifikatu(n, ted);
  const moje = jednotky.filter((j) => j.nastaveniId === n.id);
  const testovaci = testovaciCertifikat(n);
  const certOk = !!n.certCn && dni !== null && dni >= 0;
  const ostry = n.prostredi === "produkce";
  // Ostrý certifikát ve zkušebním režimu: zkouška na Playgroundu s ním nejde a není potřeba.
  const pripraveno = pripravenoNaOstry(n);
  return [
    {
      klic: "certifikat", nazev: "Certifikát", hotovo: certOk,
      text: !n.certCn ? "není nahraný" : dni !== null && dni < 0 ? "vypršel" : `${testovaci ? "testovací, " : ""}platí do ${new Date(n.certPlatnyDo as string).toLocaleDateString("cs-CZ")}`,
    },
    { klic: "provozovna", nazev: "Provozovna", hotovo: moje.length > 0, text: moje.length ? [...new Set(moje.map((j) => j.idJednotky))].join(", ") : "chybí číslo" },
    pripraveno && zkusebnich === 0
      ? { klic: "zkouska", nazev: "Zkušební platba", hotovo: false, nepotrebny: true, text: "není potřeba" }
      : { klic: "zkouska", nazev: "Zkušební platba", hotovo: zkusebnich > 0 || ostry, text: zkusebnich > 0 ? `prošla (${zkusebnich}×)` : ostry ? "přeskočena" : "zatím žádná" },
    { klic: "ostry", nazev: "Ostrý provoz", hotovo: ostry && certOk && !testovaci, text: ostry ? (testovaci ? "chybí certifikát firmy" : "zapnutý") : pripraveno && n.ostryOd ? `zapne se ${casZapnuti(n.ostryOd)}` : pripraveno && certOk ? "připraveno, čeká na zapnutí" : "zatím zkušební" },
  ];
}

/** Počet potvrzených zkušebních tržeb podle nastavení (pro přehled v Nastavení → EET). */
export async function nactiZkusebniPlatbyEet(nastaveniIds: readonly string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!supabase || !nastaveniIds.length) return out;
  await Promise.all(nastaveniIds.map(async (id) => {
    const { count, error } = await db().from("eet_trzby").select("id", { count: "exact", head: true })
      .eq("nastaveni_id", id).eq("prostredi", "playground").eq("stav", "potvrzeno");
    if (!error) out.set(id, count ?? 0);
  }));
  return out;
}

/** Dní do konce platnosti certifikátu (záporné = vypršel), null = bez certifikátu. */
export function dniDoKonceCertifikatu(n: Pick<EetNastaveni, "certPlatnyDo">, ted = new Date()): number | null {
  if (!n.certPlatnyDo) return null;
  return Math.floor((new Date(n.certPlatnyDo).getTime() - ted.getTime()) / 86_400_000);
}

// ---------------------------------------------------------------------------
// Databáze
// ---------------------------------------------------------------------------

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const strN = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

export function mapNastaveni(r: Record<string, unknown>): EetNastaveni {
  return {
    id: str(r.id),
    firmaId: strN(r.firma_id),
    branchId: strN(r.branch_id),
    rezim: r.rezim === "jobi" || r.rezim === "externi" ? r.rezim : "vypnuto",
    prostredi: r.prostredi === "produkce" ? "produkce" : "playground",
    eic: strN(r.eic),
    aktivniOd: strN(r.aktivni_od),
    externiNazev: strN(r.externi_nazev),
    dyskoEvidovat: r.dysko_evidovat === true,
    certCn: strN(r.cert_cn),
    certPlatnyOd: strN(r.cert_platny_od),
    certPlatnyDo: strN(r.cert_platny_do),
    certNahranAt: strN(r.cert_nahran_at),
    ostryOd: strN(r.ostry_od),
  };
}

export function mapTrzba(r: Record<string, unknown>): EetTrzba {
  const stav = str(r.stav) as EetStavTrzby;
  return {
    id: str(r.id),
    pohybId: str(r.pohyb_id),
    firmaId: strN(r.firma_id),
    druh: r.druh === "storno" || r.druh === "vratka" ? r.druh : "trzba",
    prostredi: r.prostredi === "produkce" ? "produkce" : "playground",
    eic: str(r.eic),
    idJednotky: strN(r.id_jednotky),
    idPokl: str(r.id_pokl),
    poradCis: str(r.porad_cis),
    datTrzby: str(r.dat_trzby_at) || str(r.dat_trzby),
    celkTrzba: Number(r.celk_trzba) || 0,
    stav: stav in STAV_TEXT ? stav : "ceka",
    pok: strN(r.pok),
    test: typeof r.test === "boolean" ? r.test : null,
    chybaText: strN(r.chyba_text),
    varovani: Array.isArray(r.varovani) ? (r.varovani as Array<{ kod: number; text: string }>) : null,
    zrusenoDuvod: strN(r.zruseno_duvod),
  };
}

// deno-lint-ignore no-explicit-any
const db = () => supabase as any;

function chyba(e: unknown, vychozi: string): Error {
  const m = (e as { message?: unknown } | null)?.message;
  return new Error(typeof m === "string" && m ? m : vychozi);
}

const SLOUPCE_TRZBY = "id, pohyb_id, firma_id, druh, prostredi, eic, id_jednotky, id_pokl, porad_cis, dat_trzby, dat_trzby_at, celk_trzba, stav, pok, test, chyba_text, varovani, zruseno_duvod";

export async function nactiNastaveniEet(serviceId: string): Promise<{ nastaveni: EetNastaveni[]; jednotky: EetJednotka[] }> {
  if (!supabase) return { nastaveni: [], jednotky: [] };
  const [n, j] = await Promise.all([
    db().from("eet_nastaveni").select("*").eq("service_id", serviceId),
    db().from("eet_jednotky").select("nastaveni_id, branch_id, id_jednotky").eq("service_id", serviceId),
  ]);
  if (n.error) throw chyba(n.error, "Nastavení EET se nepodařilo načíst.");
  if (j.error) throw chyba(j.error, "Evidenční jednotky se nepodařilo načíst.");
  return {
    nastaveni: ((n.data ?? []) as Record<string, unknown>[]).map(mapNastaveni),
    jednotky: ((j.data ?? []) as Record<string, unknown>[]).map((r) => ({ nastaveniId: str(r.nastaveni_id), branchId: strN(r.branch_id), idJednotky: str(r.id_jednotky) })),
  };
}

/** Nastavení EET servisu pro Pokladnu (jen čtení; bez práv = prázdné). */
export function useEetNastaveni(serviceId: string | null) {
  const [nastaveni, setNastaveni] = useState<EetNastaveni[]>([]);
  const nacti = useCallback(async () => {
    if (!serviceId) { setNastaveni([]); return; }
    try {
      setNastaveni((await nactiNastaveniEet(serviceId)).nastaveni);
    } catch {
      setNastaveni([]);
    }
  }, [serviceId]);
  useEffect(() => { void nacti(); }, [nacti]);
  return { nastaveni, nacti };
}

export async function ulozNastaveniEet(v: { serviceId: string; firmaId: string | null; branchId?: string | null; rezim: EetRezim; prostredi: EetProstredi; eic: string | null; externiNazev?: string | null; dyskoEvidovat?: boolean }): Promise<EetNastaveni> {
  if (!supabase) throw new Error("Není připojení k databázi.");
  const { data, error } = await db().rpc("eet_nastaveni_uloz", {
    p_service_id: v.serviceId, p_firma_id: v.firmaId, p_rezim: v.rezim, p_prostredi: v.prostredi, p_eic: v.eic,
    p_externi_nazev: v.externiNazev ?? null, p_dysko_evidovat: v.dyskoEvidovat ?? true,
    p_branch_id: v.branchId ?? null,
  });
  if (error) throw chyba(error, "Nastavení EET se nepodařilo uložit.");
  return mapNastaveni(data as Record<string, unknown>);
}

export async function ulozJednotkuEet(nastaveniId: string, branchId: string | null, idJednotky: string | null): Promise<void> {
  if (!supabase) throw new Error("Není připojení k databázi.");
  const { error } = await db().rpc("eet_jednotka_uloz", { p_nastaveni_id: nastaveniId, p_branch_id: branchId, p_id_jednotky: idJednotky });
  if (error) throw chyba(error, "Evidenční jednotku se nepodařilo uložit.");
}

/** Chyba edge funkce `eet` s kódem (např. eic_nesedi), podle kterého UI nabídne další krok. */
export class ChybaEet extends Error {
  constructor(message: string, public kod: string | null = null) {
    super(message);
  }
}

async function volatEet<T>(body: Record<string, unknown>, vychozi: string): Promise<T> {
  if (!supabase) throw new Error("Není připojení k databázi.");
  const { data, error } = await supabase.functions.invoke("eet", { body });
  if (error) {
    // FunctionsHttpError nese odpověď funkce ({ error: "…", kod? }) v context.
    let telo: { error?: string; kod?: string } | null = null;
    try {
      const ctx = (error as { context?: Response }).context;
      if (ctx && typeof ctx.json === "function") telo = (await ctx.json()) as { error?: string; kod?: string };
    } catch { /* bez těla */ }
    throw new ChybaEet(telo?.error || vychozi, typeof telo?.kod === "string" ? telo.kod : null);
  }
  return data as T;
}

/**
 * Nahraje / vymění certifikát (.p12 z DIS+). Heslo jde jen do edge funkce a nikam se neukládá.
 * EIČ se doplní z certifikátu, když ještě není vyplněné. Je-li vyplněné jiné,
 * funkce odmítne (ChybaEet s kódem eic_nesedi); s prepsatEic se EIČ přepíše.
 */
export async function nahratCertifikatEet(nastaveniId: string, soubor: File, heslo: string, prepsatEic = false): Promise<{ cn: string; platnyDo: string; eicDoplneno?: boolean }> {
  if (soubor.size > 20_000) throw new Error("Soubor je na pokladní certifikát příliš velký – vyberte .p12 z DIS+.");
  const bajty = new Uint8Array(await soubor.arrayBuffer());
  let s = "";
  for (let i = 0; i < bajty.length; i += 0x8000) s += String.fromCharCode(...bajty.subarray(i, i + 0x8000));
  return volatEet({ action: "certifikat", nastaveniId, p12: btoa(s), heslo, ...(prepsatEic ? { prepsatEic: true } : {}) }, "Certifikát se nepodařilo nahrát.");
}

export type VysledekZapnuti = { nastaveniId: string; zapnuto: boolean; od: string | null; duvod: string | null };

/**
 * Zapne ostrou evidenci (od = null hned, jinak naplánuje). nastaveniIds = null
 * znamená všechny poplatníky servisu ve zkušebním režimu; server u každého
 * ověří připravenost a nepřipravené vrátí s důvodem.
 */
export async function zapnoutOstrouEet(serviceId: string, nastaveniIds: readonly string[] | null, od: string | null): Promise<VysledekZapnuti[]> {
  if (!supabase) throw new Error("Není připojení k databázi.");
  const { data, error } = await db().rpc("eet_zapnout_ostrou", { p_service_id: serviceId, p_nastaveni_ids: nastaveniIds ? [...nastaveniIds] : null, p_od: od });
  if (error) throw chyba(error, "Ostrou evidenci se nepodařilo zapnout.");
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({ nastaveniId: str(r.nastaveni_id), zapnuto: r.zapnuto === true, od: strN(r.od), duvod: strN(r.duvod) }));
}

export async function zrusitPlanOstreEet(serviceId: string, nastaveniId: string): Promise<boolean> {
  if (!supabase) throw new Error("Není připojení k databázi.");
  const { data, error } = await db().rpc("eet_zrusit_plan_ostre", { p_service_id: serviceId, p_nastaveni_id: nastaveniId });
  if (error) throw chyba(error, "Plán se nepodařilo zrušit.");
  return data === true;
}

/** Je v Jobi povolené odesílání do ostré EET? null = nepodařilo se zjistit. */
export async function nactiOstreOdesilaniEet(serviceId: string): Promise<boolean | null> {
  try {
    const r = await volatEet<{ ostreOdesilaniPovoleno?: unknown }>({ action: "stav", serviceId }, "Stav EET se nepodařilo načíst.");
    return typeof r.ostreOdesilaniPovoleno === "boolean" ? r.ostreOdesilaniPovoleno : null;
  } catch {
    return null;
  }
}

export async function smazatCertifikatEet(nastaveniId: string): Promise<void> {
  await volatEet({ action: "certifikat_smazat", nastaveniId }, "Certifikát se nepodařilo smazat.");
}

export async function nactiTrzbyPohybu(pohybIds: readonly string[]): Promise<Map<string, EetTrzba>> {
  const m = new Map<string, EetTrzba>();
  if (!supabase || !pohybIds.length) return m;
  for (let i = 0; i < pohybIds.length; i += 200) {
    const { data, error } = await db().from("eet_trzby").select(SLOUPCE_TRZBY).in("pohyb_id", pohybIds.slice(i, i + 200));
    if (error) throw chyba(error, "Stav EET se nepodařilo načíst.");
    for (const r of (data ?? []) as Record<string, unknown>[]) {
      const t = mapTrzba(r);
      m.set(t.pohybId, t);
    }
  }
  return m;
}

export async function nactiTrzbyKReseni(serviceId: string): Promise<EetTrzba[]> {
  if (!supabase) return [];
  const { data, error } = await db().from("eet_trzby").select(SLOUPCE_TRZBY).eq("service_id", serviceId)
    .in("stav", ["ceka", "odesila", "chyba_docasna", "chyba"]).order("dat_trzby_at").limit(200);
  if (error) throw chyba(error, "Tržby EET se nepodařilo načíst.");
  return ((data ?? []) as Record<string, unknown>[]).map(mapTrzba);
}

export async function nactiPrehledEet(serviceId: string): Promise<EetPrehled> {
  if (!supabase) return { cekajici: 0, kReseni: 0, nejstarsi: null };
  const { data, error } = await db().rpc("eet_stav", { p_service_id: serviceId });
  if (error) throw chyba(error, "Stav EET se nepodařilo načíst.");
  const r = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | undefined;
  return { cekajici: Number(r?.cekajici) || 0, kReseni: Number(r?.k_reseni) || 0, nejstarsi: strN(r?.nejstarsi) };
}

/** Poplatník bez nastavené EET, jehož platby se od zapnutí EET v servisu neevidovaly (funkce eet_neevidovano). */
export type EetNeevidovano = { firmaId: string | null; branchId: string | null; pocet: number; castka: number; prvni: string | null; posledni: string | null };

/**
 * Platby, které se měly evidovat, ale jejich firma (nebo pobočka s vlastním
 * IČO) EET nastavenou nemá. Prázdné = vše v pořádku, nebo servis v jobi
 * neeviduje vůbec. Chybu polyká – varování nesmí shodit Pokladnu.
 */
export async function nactiNeevidovanoEet(serviceId: string): Promise<EetNeevidovano[]> {
  if (!supabase) return [];
  try {
    const { data, error } = await db().rpc("eet_neevidovano", { p_service_id: serviceId });
    if (error) return [];
    return ((data ?? []) as Record<string, unknown>[])
      .map((r) => ({ firmaId: strN(r.firma_id), branchId: strN(r.branch_id), pocet: Number(r.pocet) || 0, castka: Number(r.castka) || 0, prvni: strN(r.prvni), posledni: strN(r.posledni) }))
      .filter((r) => r.pocet > 0);
  } catch {
    return [];
  }
}

/** „1 platba“ / „3 platby“ / „5 plateb“. */
export function pocetPlateb(n: number): string {
  return `${n} ${n === 1 ? "platba" : n >= 2 && n <= 4 ? "platby" : "plateb"}`;
}

/**
 * Je pobočka s vlastním IČO samostatným poplatníkem EET? Ne, když se její IČO
 * shoduje s hlavní firmou nebo s některou firmou servisu – pak eviduje pod
 * nastavením té firmy (zrcadlo eet_poplatnik_pobocky v databázi). IČO se
 * porovnává jen podle číslic.
 */
export function samostatnyPoplatnik(icoPobocky: string | null | undefined, icoHlavni: string | null | undefined, icaFirem: ReadonlyArray<string | null | undefined>): boolean {
  const c = (v: string | null | undefined) => String(v ?? "").replace(/\D/g, "");
  const ico = c(icoPobocky);
  if (!ico) return false;
  return ico !== c(icoHlavni) && !icaFirem.some((f) => c(f) === ico);
}

/** Jméno poplatníka do varování: firma, pobočka s vlastním IČO, nebo hlavní firma. */
export function nazevPoplatnika(
  r: Pick<EetNeevidovano, "firmaId" | "branchId">,
  firmy: ReadonlyArray<{ id: string; nazev: string }>,
  pobocky: ReadonlyArray<{ id: string; name: string; companyName?: string }>,
): string {
  if (r.firmaId) return firmy.find((f) => f.id === r.firmaId)?.nazev.trim() || "další firma servisu";
  if (r.branchId) {
    const b = pobocky.find((x) => x.id === r.branchId);
    return b ? `${(b.companyName ?? "").trim() || b.name} (pobočka ${b.name})` : "pobočka s vlastním IČO";
  }
  return "hlavní firma";
}

type VysledekOdeslani = { id: string; stav: EetStavTrzby | null; pok: string | null; chyba: string | null };

/**
 * Hned po platbě: najde tržby nových pohybů a pošle je. Nikdy nevyhazuje –
 * co se nepovede teď, dopošle cron. Vrací tržby, které potřebují zásah.
 */
export async function eetPoPlatbe(pohybIds: readonly string[]): Promise<VysledekOdeslani[]> {
  try {
    const trzby = await nactiTrzbyPohybu(pohybIds);
    const out: VysledekOdeslani[] = [];
    for (const t of trzby.values()) {
      if (t.stav !== "ceka") continue;
      const r = await volatEet<{ trzby?: VysledekOdeslani[] }>({ action: "odeslat", trzbaId: t.id }, "EET se nepodařilo odeslat.").catch(() => null);
      out.push(...(r?.trzby ?? []));
    }
    return out.filter((v) => v.stav === "chyba");
  } catch {
    return [];
  }
}

/** „Odeslat znovu“ u jedné tržby (po opravě certifikátu, jednotky…). */
export async function odeslatZnovuEet(trzbaId: string): Promise<VysledekOdeslani | null> {
  if (!supabase) throw new Error("Není připojení k databázi.");
  const { error } = await db().rpc("eet_znovu", { p_trzba_id: trzbaId });
  if (error) throw chyba(error, "Tržbu se nepodařilo zařadit k odeslání.");
  const r = await volatEet<{ trzby?: VysledekOdeslani[] }>({ action: "odeslat", trzbaId }, "EET se nepodařilo odeslat.");
  return r?.trzby?.[0] ?? null;
}

/** „Odeslat čekající“: popožene frontu servisu (jinak ji dopošle cron do minuty). */
export async function odeslatCekajiciEet(serviceId: string): Promise<VysledekOdeslani[]> {
  const r = await volatEet<{ trzby?: VysledekOdeslani[] }>({ action: "odeslat", serviceId }, "EET se nepodařilo odeslat.");
  return r?.trzby ?? [];
}

export async function vyraditTrzbuEet(trzbaId: string, duvod: string): Promise<void> {
  if (!supabase) throw new Error("Není připojení k databázi.");
  const { error } = await db().rpc("eet_vyradit", { p_trzba_id: trzbaId, p_duvod: duvod });
  if (error) throw chyba(error, "Tržbu se nepodařilo vyřadit.");
}
