/**
 * Customer CRM – načítání a zápisy (jen majitel Jobi).
 *
 * Čtení: tabulky crm_* a owner_audit přes RLS „jen root“. Sdílená paměť (store)
 * drží zájemce, úkoly, příležitosti, CRM profily, kontakty a požadavky; načte se
 * jednou a po každém zápisu znovu – žádný polling.
 * Zápis: jen RPC crm_* s idempotentním klíčem (opakované odeslání nic nezdvojí).
 * Když migrace na serveru ještě není, store hlásí „nenasazeno“ a obrazovky to řeknou.
 *
 * Ukázkový režim: malá smyšlená data v paměti, zápisy mění jen paměť prohlížeče.
 */
import { useEffect, useSyncExternalStore } from "react";
import { supabase } from "../../lib/supabaseClient";
import { jeKonflikt } from "../../lib/konflikt";
import { jeDemo } from "../demoRezim";
import { demoData } from "../demo";
import {
  denPraha, posunDen,
  type AuditZaznam, type Faze, type Kontakt, type Poznamka, type Prilezitost, type UkolCrm, type Zajemce, type Zakaznik,
} from "./model";

type R = Record<string, unknown>;
type Odpoved<T = R[]> = { data: T | null; error: { code?: string; message: string; hint?: string; details?: string } | null };
type Dotaz = { from: (t: string) => any; rpc: (f: string, a?: R) => PromiseLike<Odpoved<unknown>> }; // eslint-disable-line @typescript-eslint/no-explicit-any

const klient = (): Dotaz => { const sb = supabase as unknown as Dotaz | null; if (!sb) throw new Error("Supabase není nastavený."); return sb; };
export const CHYBI_MIGRACE = (e: { code?: string; message?: string }) => e.code === "42P01" || e.code === "PGRST205" || e.code === "PGRST202" || /does not exist|Could not find the (table|function)/i.test(e.message ?? "");

export function novyKlic(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `k-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

// ── Převody řádků ──────────────────────────────────────────────────────────
const s = (v: unknown) => (v === null || v === undefined ? null : String(v));
const n = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));

export const zakaznikZRadku = (r: R): Zakaznik => ({
  serviceId: r.service_id as string, vztah: r.vztah as Zakaznik["vztah"], zdroj: (r.zdroj as Zakaznik["zdroj"]) ?? null, zdrojDetail: s(r.zdroj_detail),
  prvniKontakt: s(r.prvni_kontakt), zacatekSpoluprace: s(r.zacatek_spoluprace), posledniKontakt: s(r.posledni_kontakt), dalsiKontakt: s(r.dalsi_kontakt),
  stitky: (r.stitky as string[] | null) ?? [], podminky: s(r.podminky), duvodUkonceni: s(r.duvod_ukonceni), verze: Number(r.verze ?? 1), updatedAt: s(r.updated_at),
});
export const zajemceZRadku = (r: R): Zajemce => ({
  id: r.id as string, nazev: r.nazev as string, ico: s(r.ico), mesto: s(r.mesto), web: s(r.web), faze: r.faze as Faze, zdroj: (r.zdroj as Zajemce["zdroj"]) ?? null,
  poznamka: s(r.poznamka), dalsiKrok: s(r.dalsi_krok), termin: s(r.termin), hodnotaMesicne: n(r.hodnota_mesicne), duvodNeuspechu: s(r.duvod_neuspechu),
  serviceId: s(r.service_id), archivovano: !!r.archivovano_at, verze: Number(r.verze ?? 1), createdAt: r.created_at as string, updatedAt: r.updated_at as string,
});
export const kontaktZRadku = (r: R): Kontakt => ({ id: r.id as string, serviceId: s(r.service_id), zajemceId: s(r.zajemce_id), jmeno: r.jmeno as string, role: s(r.role), email: s(r.email), telefon: s(r.telefon), poznamka: s(r.poznamka), hlavni: !!r.hlavni });
export const poznamkaZRadku = (r: R): Poznamka => ({ id: r.id as string, serviceId: s(r.service_id), zajemceId: s(r.zajemce_id), prilezitostId: s(r.prilezitost_id), typ: r.typ as Poznamka["typ"], text: r.text as string, pripnuto: !!r.pripnuto, autorEmail: s(r.autor_email), createdAt: r.created_at as string, upravenoAt: s(r.upraveno_at) });
export const ukolZRadku = (r: R): UkolCrm => ({ id: r.id as string, nazev: r.nazev as string, popis: s(r.popis), termin: s(r.termin), priorita: r.priorita as UkolCrm["priorita"], stav: r.stav as UkolCrm["stav"], serviceId: s(r.service_id), zajemceId: s(r.zajemce_id), prilezitostId: s(r.prilezitost_id), dokoncenoAt: s(r.dokonceno_at), createdAt: r.created_at as string });
export const prilezitostZRadku = (r: R): Prilezitost => ({ id: r.id as string, serviceId: s(r.service_id), zajemceId: s(r.zajemce_id), nazev: r.nazev as string, typ: r.typ as Prilezitost["typ"], signal: s(r.signal), mrrNavyseni: n(r.mrr_navyseni), stav: r.stav as Prilezitost["stav"], termin: s(r.termin), poznamka: s(r.poznamka), duvod: s(r.duvod), uzavrenoAt: s(r.uzavreno_at), verze: Number(r.verze ?? 1), createdAt: r.created_at as string });
export const auditZRadku = (r: R): AuditZaznam => ({ id: Number(r.id), at: r.at as string, kdoEmail: s(r.kdo_email), serviceId: s(r.service_id), zajemceId: s(r.zajemce_id), entita: r.entita as string, entitaId: s(r.entita_id), akce: r.akce as string, puvodni: (r.puvodni as R | null) ?? null, nove: (r.nove as R | null) ?? null, duvod: s(r.duvod), vratitelne: !!r.vratitelne, vraciId: n(r.vraci_id) });

// ── Sdílený stav CRM ───────────────────────────────────────────────────────
export type CrmStav = {
  zajemci: Zajemce[];
  ukoly: UkolCrm[];
  prilezitosti: Prilezitost[];
  zakaznici: Zakaznik[];
  kontakty: Kontakt[];
  /** Poznámky typu „požadavek“ za 90 dní (pro signály příležitostí). */
  pozadavky: Poznamka[];
  nacitam: boolean;
  nacteno: boolean;
  chyba: string | null;
  /** Migrace CRM na serveru ještě není. */
  nenasazeno: boolean;
};
const PRAZDNY: CrmStav = { zajemci: [], ukoly: [], prilezitosti: [], zakaznici: [], kontakty: [], pozadavky: [], nacitam: false, nacteno: false, chyba: null, nenasazeno: false };
let stav: CrmStav = PRAZDNY;
let probiha: Promise<void> | null = null;
let verzeDat = 0;
const posluchaci = new Set<() => void>();
const nastav = (z: Partial<CrmStav>) => { stav = { ...stav, ...z }; verzeDat += 1; for (const f of posluchaci) f(); };

/**
 * Kdo čte. Vlastník čte tabulky přímo jako dřív. Pozvaný čte zájemce, příležitosti,
 * CRM profily a kontakty přes funkce crm_*_cti(): server v nich skryje částky (bez
 * pravomoci „trzby“) a kontakty vydá jen s pravomocí „kontakty“ – a čtení zapíše.
 */
let rezim = { pozvany: false, obchod: true, kontakty: true };
export function nastavRezimCrm(r: { pozvany: boolean; obchod: boolean; kontakty: boolean }): void {
  if (r.pozvany === rezim.pozvany && r.obchod === rezim.obchod && r.kontakty === rezim.kontakty) return;
  rezim = r;
  stav = PRAZDNY;
}

async function nacti(): Promise<void> {
  if (jeDemo()) { nastav({ ...demoStore(), nacitam: false, nacteno: true, chyba: null, nenasazeno: false }); return; }
  if (!supabase) return;
  // Bez pravomoci „obchod“ není co číst (server by odmítl).
  if (rezim.pozvany && !rezim.obchod) { nastav({ ...PRAZDNY, nacteno: true }); return; }
  const sb = klient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- stejné řetězení filtrů nad tabulkou i nad funkcí
  const zdroj = (tabulka: string): any => (rezim.pozvany ? sb.rpc(`${tabulka}_cti`) : sb.from(tabulka));
  nastav({ nacitam: true });
  const od90 = posunDen(denPraha(new Date()), -90);
  try {
    const [z, u, p, k, ko, po] = await Promise.all([
      zdroj("crm_zajemci").select("*").is("archivovano_at", null).order("updated_at", { ascending: false }).limit(5000),
      sb.from("crm_ukoly").select("*").or(`stav.in.(otevreny,rozpracovany),dokonceno_at.gte.${od90}`).order("termin", { ascending: true, nullsFirst: false }).limit(5000),
      zdroj("crm_prilezitosti").select("*").is("archivovano_at", null).order("created_at", { ascending: false }).limit(5000),
      zdroj("crm_zakaznici").select("*").limit(10000),
      rezim.pozvany && !rezim.kontakty ? Promise.resolve({ data: [], error: null }) : zdroj("crm_kontakty").select("*").is("archivovano_at", null).limit(20000),
      sb.from("crm_poznamky").select("*").eq("typ", "pozadavek").is("archivovano_at", null).gte("created_at", od90).limit(2000),
    ]) as Odpoved[];
    const chyba = [z, u, p, k, ko, po].find((x) => x.error)?.error;
    if (chyba) {
      if (CHYBI_MIGRACE(chyba)) { nastav({ ...PRAZDNY, nacteno: true, nenasazeno: true }); return; }
      throw new Error(chyba.message);
    }
    nastav({
      zajemci: (z.data ?? []).map(zajemceZRadku), ukoly: (u.data ?? []).map(ukolZRadku), prilezitosti: (p.data ?? []).map(prilezitostZRadku),
      zakaznici: (k.data ?? []).map(zakaznikZRadku), kontakty: (ko.data ?? []).map(kontaktZRadku), pozadavky: (po.data ?? []).map(poznamkaZRadku),
      nacitam: false, nacteno: true, chyba: null, nenasazeno: false,
    });
  } catch (e) {
    nastav({ nacitam: false, nacteno: true, chyba: e instanceof Error ? e.message : String(e) });
  }
}

/** Načte CRM znovu (po zápisu nebo tlačítkem Obnovit). Souběžná volání se spojí. */
export function obnovCrm(): Promise<void> {
  if (!probiha) probiha = nacti().finally(() => { probiha = null; });
  return probiha;
}

/** Sdílená CRM data; první použití je načte. */
export function useCrm(): CrmStav & { obnov: () => Promise<void> } {
  const snimek = useSyncExternalStore((f) => { posluchaci.add(f); return () => posluchaci.delete(f); }, () => stav);
  useEffect(() => { if (!stav.nacteno && !stav.nacitam) void obnovCrm(); }, []);
  return { ...snimek, obnov: obnovCrm };
}
/** Pořadové číslo dat (pro závislosti efektů, které se mají po zápisu načíst znovu). */
export function useVerzeCrm(): number {
  return useSyncExternalStore((f) => { posluchaci.add(f); return () => posluchaci.delete(f); }, () => verzeDat);
}

// ── Čtení na vyžádání ──────────────────────────────────────────────────────
export type Cil = { serviceId?: string | null; zajemceId?: string | null };

export async function nactiPoznamky(c: Cil): Promise<Poznamka[]> {
  if (jeDemo()) return demoPoznamky.filter((p) => (c.serviceId && p.serviceId === c.serviceId) || (c.zajemceId && p.zajemceId === c.zajemceId));
  const sb = klient();
  let q = sb.from("crm_poznamky").select("*").is("archivovano_at", null).order("pripnuto", { ascending: false }).order("created_at", { ascending: false }).limit(300);
  q = c.serviceId && c.zajemceId ? q.or(`service_id.eq.${c.serviceId},zajemce_id.eq.${c.zajemceId}`) : c.serviceId ? q.eq("service_id", c.serviceId) : q.eq("zajemce_id", c.zajemceId);
  const { data, error } = await q as Odpoved;
  if (error) throw new Error(CHYBI_MIGRACE(error) ? "CRM na serveru ještě není (migrace 20261221110000)." : error.message);
  return (data ?? []).map(poznamkaZRadku);
}

export type FiltrAuditu = { serviceId?: string | null; zajemceId?: string | null; entita?: string | null; predId?: number | null; limit?: number };
export async function nactiAudit(f: FiltrAuditu): Promise<{ zaznamy: AuditZaznam[]; vracene: Set<number> }> {
  if (jeDemo()) {
    const z = demoAudit.filter((a) => (!f.serviceId || a.serviceId === f.serviceId) && (!f.zajemceId || a.zajemceId === f.zajemceId) && (!f.entita || a.entita === f.entita)).sort((a, b) => b.id - a.id);
    return { zaznamy: z.slice(0, f.limit ?? 100), vracene: new Set(demoAudit.filter((a) => a.vraciId).map((a) => a.vraciId!)) };
  }
  const sb = klient();
  let q = sb.from("owner_audit").select("*").order("id", { ascending: false }).limit(f.limit ?? 100);
  if (f.serviceId && f.zajemceId) q = q.or(`service_id.eq.${f.serviceId},zajemce_id.eq.${f.zajemceId}`);
  else if (f.serviceId) q = q.eq("service_id", f.serviceId);
  else if (f.zajemceId) q = q.eq("zajemce_id", f.zajemceId);
  if (f.entita) q = q.eq("entita", f.entita);
  if (f.predId) q = q.lt("id", f.predId);
  const { data, error } = await q as Odpoved;
  if (error) throw new Error(CHYBI_MIGRACE(error) ? "Owner Audit Trail na serveru ještě není (migrace 20261221100000)." : error.message);
  const zaznamy = (data ?? []).map(auditZRadku);
  const ids = zaznamy.filter((a) => a.vratitelne).map((a) => a.id);
  const vracene = new Set<number>();
  if (ids.length) {
    const v = await sb.from("owner_audit").select("vraci_id").in("vraci_id", ids) as Odpoved;
    for (const r of v.data ?? []) vracene.add(Number(r.vraci_id));
  }
  return { zaznamy, vracene };
}

/** Surové zdroje časové osy servisu (čte existující tabulky, nic nekopíruje). Selhání jednoho zdroje nezastaví ostatní. */
export type ZdrojeOsy = {
  platby: R[]; platbyAudit: R[]; faktury: R[]; fakturaceAudit: R[]; ceny: R[]; naroky: R[]; clenove: R[]; pozvanky: R[]; naklady: R[];
  audit: AuditZaznam[]; poznamky: Poznamka[]; zalozen: string | null; nedostupne: string[];
};
export async function nactiZdrojeOsy(serviceId: string, zajemceId: string | null): Promise<ZdrojeOsy> {
  if (jeDemo()) return demoZdrojeOsy(serviceId);
  const sb = klient();
  const nedostupne: string[] = [];
  const cti = async (nazev: string, q: PromiseLike<Odpoved>): Promise<R[]> => {
    try { const { data, error } = await q; if (error) { nedostupne.push(nazev); return []; } return data ?? []; } catch { nedostupne.push(nazev); return []; }
  };
  const [platby, platbyAudit, faktury, fakturaceAudit, ceny, naroky, clenove, pozvanky, naklady, sluzba, auditR, pozn] = await Promise.all([
    cti("Platby", sb.from("platby").select("id, obdobi, castka, zaplaceno_at, poznamka").eq("service_id", serviceId).order("zaplaceno_at", { ascending: false }).limit(200)),
    cti("Opravy plateb", sb.from("platby_audit").select("id, obdobi, akce, duvod, at").eq("service_id", serviceId).order("at", { ascending: false }).limit(200)),
    cti("Faktury", sb.from("jobi_faktury").select("id, cislo, vystaveno, castka, stav, zaplaceno, uhrazeno, popis, created_at").eq("service_id", serviceId).order("vystaveno", { ascending: false }).limit(200)),
    cti("Audit fakturace", sb.from("jobi_fakturace_audit").select("id, at, akce").eq("service_id", serviceId).order("at", { ascending: false }).limit(200)),
    cti("Historie cen", sb.from("platby_ceny").select("id, platne_od, zdroj, cena_mesicne, tarif, aktivni, zruseno_k").eq("service_id", serviceId).order("platne_od").limit(200)),
    cti("Nároky", sb.from("service_entitlements").select("id, module, active, valid_until, zdroj, created_at, updated_at").eq("service_id", serviceId).limit(200)),
    cti("Členství", sb.from("service_memberships").select("user_id, role, created_at, skryty, pozastaveno").eq("service_id", serviceId).limit(500)),
    cti("Pozvánky", sb.from("service_invites").select("id, role, created_at, accepted_at").eq("service_id", serviceId).limit(200)),
    cti("Přímé náklady", sb.from("naklady").select("id, nazev, castka_czk, stav, created_at").eq("service_id", serviceId).neq("stav", "storno").limit(200)),
    cti("Servis", sb.from("services").select("created_at").eq("id", serviceId).limit(1)),
    cti("Audit Owneru", (zajemceId ? sb.from("owner_audit").select("*").or(`service_id.eq.${serviceId},zajemce_id.eq.${zajemceId}`) : sb.from("owner_audit").select("*").eq("service_id", serviceId)).order("id", { ascending: false }).limit(300)),
    cti("Poznámky", (zajemceId ? sb.from("crm_poznamky").select("*").or(`service_id.eq.${serviceId},zajemce_id.eq.${zajemceId}`) : sb.from("crm_poznamky").select("*").eq("service_id", serviceId)).is("archivovano_at", null).limit(300)),
  ]);
  return {
    platby, platbyAudit, faktury, fakturaceAudit, ceny, naroky, clenove, pozvanky, naklady,
    audit: auditR.map(auditZRadku), poznamky: pozn.map(poznamkaZRadku), zalozen: (sluzba[0]?.created_at as string | undefined) ?? null, nedostupne,
  };
}

export async function duplicityZajemce(nazev: string, ico: string | null, id?: string): Promise<{ druh: "zajemce" | "servis"; id: string; nazev: string; shoda: "ico" | "nazev" | "podobny" }[] | null> {
  if (jeDemo() || !nazev.trim()) return null;
  const { data, error } = await klient().rpc("crm_zajemce_duplicity", { p_nazev: nazev, p_ico: ico, p_id: id ?? null });
  if (error) return null;
  return (data as R[] | null ?? []).map((r) => ({ druh: r.druh as "zajemce" | "servis", id: r.id as string, nazev: r.nazev as string, shoda: r.shoda as "ico" | "nazev" | "podobny" }));
}

/** Faktury Jobi podle čísla (pro ⌘K). V ukázkovém režimu nic – faktury tam nejsou. */
export async function hledejFaktury(dotaz: string): Promise<{ id: string; cislo: string; serviceId: string | null; vystaveno: string | null }[]> {
  const d = dotaz.replace(/[^0-9A-Za-z/-]/g, "");
  if (jeDemo() || !supabase || d.length < 3) return [];
  try {
    const { data, error } = await klient().from("jobi_faktury").select("id, cislo, service_id, vystaveno").ilike("cislo", `%${d}%`).order("vystaveno", { ascending: false }).limit(6) as Odpoved;
    if (error) return [];
    return (data ?? []).map((r) => ({ id: r.id as string, cislo: String(r.cislo ?? ""), serviceId: s(r.service_id), vystaveno: s(r.vystaveno) }));
  } catch { return []; }
}

// ── Zápisy ─────────────────────────────────────────────────────────────────
export type Vysledek = { ok: true; zprava: string; id?: string; verze?: number } | { ok: false; zprava: string; duplicita?: boolean; konflikt?: boolean };

export function preloz(e: { code?: string; message: string; hint?: string }): Vysledek {
  if (e.code === "42501" || /Jen majitel|permission denied|row-level security/i.test(e.message)) return { ok: false, zprava: "Nemáte oprávnění (jen majitel aplikace)." };
  if (CHYBI_MIGRACE(e)) return { ok: false, zprava: "CRM na serveru ještě není (čeká na migraci)." };
  if (e.hint === "crm_duplicita" || /Možná duplicita/.test(e.message)) return { ok: false, zprava: e.message, duplicita: true };
  if (jeKonflikt(e) || /mezitím|od té doby/.test(e.message)) return { ok: false, zprava: e.message, konflikt: true };
  if (/crm_zakaznici_check/.test(e.message)) return { ok: false, zprava: "Ukončená spolupráce potřebuje důvod ukončení." };
  if (/crm_zajemci_ico/.test(e.message)) return { ok: false, zprava: "Zájemce se stejným IČO už existuje." };
  if (/violates check constraint/.test(e.message)) return { ok: false, zprava: "Některá hodnota je neplatná nebo příliš dlouhá." };
  return { ok: false, zprava: e.message };
}

async function rpc(f: string, a: R, uspech: string, demo: () => string | void): Promise<Vysledek> {
  if (jeDemo()) {
    await new Promise((r) => setTimeout(r, 150));
    try { const id = demo(); nastav({ ...demoStore() }); return { ok: true, zprava: `${uspech} (ukázka – jen v paměti prohlížeče)`, id: id ?? undefined }; }
    catch (e) { return { ok: false, zprava: e instanceof Error ? e.message : String(e), duplicita: /duplicita/i.test(String(e)) }; }
  }
  try {
    const { data, error } = await klient().rpc(f, a);
    if (error) return preloz(error);
    const d = (data ?? {}) as R;
    void obnovCrm();
    return { ok: true, zprava: d.opakovani ? "Už uloženo (opakované odeslání se nezapsalo dvakrát)." : d.bezeZmeny ? "Beze změny." : uspech, id: s(d.id) ?? undefined, verze: n(d.verze) ?? undefined };
  } catch (e) {
    return { ok: false, zprava: `Spojení selhalo – zkuste to znovu (bezpečné, nic se nezdvojí). ${e instanceof Error ? e.message : ""}`.trim() };
  }
}

export type ZmenyZakaznika = Partial<{ vztah: string; zdroj: string | null; zdroj_detail: string | null; prvni_kontakt: string | null; zacatek_spoluprace: string | null; posledni_kontakt: string | null; dalsi_kontakt: string | null; stitky: string[]; podminky: string | null; duvod_ukonceni: string | null }>;
export const ulozZakaznika = (serviceId: string, zmeny: ZmenyZakaznika, verze: number | null, klic: string, duvod?: string | null) =>
  rpc("crm_zakaznik_uloz", { p_service_id: serviceId, p_zmeny: zmeny, p_verze: verze, p_duvod: duvod ?? null, p_klic: klic }, "CRM profil uložen.", () => demoUlozZakaznika(serviceId, zmeny));

export type DataZajemce = Partial<{ nazev: string; ico: string | null; mesto: string | null; web: string | null; faze: Faze; zdroj: string | null; poznamka: string | null; dalsi_krok: string | null; termin: string | null; hodnota_mesicne: number | null; duvod_neuspechu: string | null; kontakt: { jmeno: string; role?: string | null; email?: string | null; telefon?: string | null } }>;
export const ulozZajemce = (id: string | null, data: DataZajemce, verze: number | null, vedome: boolean, klic: string) =>
  rpc("crm_zajemce_uloz", { p_id: id, p_data: data, p_verze: verze, p_vedome: vedome, p_klic: klic }, id ? "Zájemce uložen." : "Zájemce založen.", () => demoUlozZajemce(id, data, vedome));
export const archivujZajemce = (id: string, duvod: string | null, klic: string) =>
  rpc("crm_zajemce_archivuj", { p_id: id, p_duvod: duvod, p_klic: klic }, "Zájemce archivován.", () => { demo().zajemci = demo().zajemci.filter((z) => z.id !== id); });
export const propojZajemce = (id: string, serviceId: string, klic: string) =>
  rpc("crm_zajemce_propojit", { p_zajemce_id: id, p_service_id: serviceId, p_klic: klic }, "Zájemce propojen se servisem. Tarif ani nároky se nezměnily.", () => demoPropoj(id, serviceId));
export const odpojZajemce = (id: string, duvod: string, klic: string) =>
  rpc("crm_zajemce_odpojit", { p_zajemce_id: id, p_duvod: duvod, p_klic: klic }, "Vazba na servis zrušena.", () => { const z = demo().zajemci.find((x) => x.id === id); if (z) z.serviceId = null; });

export type DataKontaktu = { jmeno: string; role: string | null; email: string | null; telefon: string | null; poznamka: string | null; hlavni: boolean };
export const ulozKontakt = (id: string | null, cil: Cil, data: DataKontaktu, klic: string) =>
  rpc("crm_kontakt_uloz", { p_id: id, p_service_id: id ? null : cil.serviceId ?? null, p_zajemce_id: id ? null : cil.zajemceId ?? null, p_data: data, p_klic: klic }, "Kontakt uložen.", () => demoKontakt(id, cil, data));
export const archivujKontakt = (id: string, klic: string) =>
  rpc("crm_kontakt_archivuj", { p_id: id, p_klic: klic }, "Kontakt archivován.", () => { demo().kontakty = demo().kontakty.filter((k) => k.id !== id); });

export type DataPoznamky = { service_id?: string | null; zajemce_id?: string | null; prilezitost_id?: string | null; typ?: string; text?: string; pripnuto?: boolean };
export const ulozPoznamku = (id: string | null, data: DataPoznamky, klic: string) =>
  rpc("crm_poznamka_uloz", { p_id: id, p_data: data, p_klic: klic }, id ? "Poznámka upravena." : "Poznámka přidána.", () => demoPoznamka(id, data));
export const archivujPoznamku = (id: string, klic: string) =>
  rpc("crm_poznamka_archivuj", { p_id: id, p_klic: klic }, "Poznámka archivována.", () => { demoPoznamky = demoPoznamky.filter((p) => p.id !== id); });

export type DataUkolu = Partial<{ nazev: string; popis: string | null; termin: string | null; priorita: string; stav: string; service_id: string | null; zajemce_id: string | null; prilezitost_id: string | null }>;
export const ulozUkol = (id: string | null, data: DataUkolu, klic: string) =>
  rpc("crm_ukol_uloz", { p_id: id, p_data: data, p_klic: klic }, id ? (data.stav === "hotovo" ? "Úkol dokončen." : "Úkol uložen.") : "Úkol vytvořen.", () => demoUkol(id, data));

export type DataPrilezitosti = Partial<{ nazev: string; typ: string; signal: string | null; mrr_navyseni: number | null; stav: string; termin: string | null; poznamka: string | null; duvod: string | null; service_id: string | null; zajemce_id: string | null }>;
export const ulozPrilezitost = (id: string | null, data: DataPrilezitosti, verze: number | null, klic: string) =>
  rpc("crm_prilezitost_uloz", { p_id: id, p_data: data, p_verze: verze, p_klic: klic }, id ? "Příležitost uložena." : "Příležitost založena (do MRR se nezapočítává).", () => demoPrilezitost(id, data));

export const vratZmenu = (auditId: number, duvod: string, klic: string) =>
  rpc("owner_audit_vrat", { p_audit_id: auditId, p_duvod: duvod, p_klic: klic }, "Změna vrácena (zapsáno do auditu).", () => demoVrat(auditId, duvod));

// ── Ukázková data (jen vývojový server) ────────────────────────────────────
type DemoStore = Omit<CrmStav, "nacitam" | "nacteno" | "chyba" | "nenasazeno">;
let demoStav: DemoStore | null = null;
let demoPoznamky: Poznamka[] = [];
let demoAudit: AuditZaznam[] = [];
let demoId = 0;
const did = (p: string) => `${p}-${(++demoId).toString(16).padStart(4, "0")}`;
const demo = (): DemoStore => { if (!demoStav) demoStav = vytvorDemo(); return demoStav; };
function demoStore(): DemoStore { const d = demo(); return { ...d, zajemci: [...d.zajemci], ukoly: [...d.ukoly], prilezitosti: [...d.prilezitosti], zakaznici: [...d.zakaznici], kontakty: [...d.kontakty], pozadavky: demoPoznamky.filter((p) => p.typ === "pozadavek") }; }
const auditDemo = (a: Omit<AuditZaznam, "id" | "at" | "kdoEmail" | "vraciId"> & { vraciId?: number | null }) => { demoAudit.push({ id: demoAudit.length + 1, at: new Date().toISOString(), kdoEmail: "majitel@ukazka.cz", vraciId: null, ...a }); };

function vytvorDemo(): DemoStore {
  const d = demoData();
  const ted = new Date();
  const dnes = denPraha(ted);
  const servisy = (d?.servisy ?? []).slice(0, 12);
  const iso = (dni: number) => new Date(ted.getTime() - dni * 86_400_000).toISOString();
  const z = (nazev: string, faze: Faze, hodnota: number | null, termin: number | null, extra: Partial<Zajemce> = {}): Zajemce => ({
    id: did("demo-zaj"), nazev, ico: null, mesto: null, web: null, faze, zdroj: "doporuceni", poznamka: null, dalsiKrok: null, termin: termin === null ? null : posunDen(dnes, termin),
    hodnotaMesicne: hodnota, duvodNeuspechu: null, serviceId: null, archivovano: false, verze: 1, createdAt: iso(20), updatedAt: iso(2), ...extra,
  });
  const zajemci = [
    z("Servis Telefonů Hradec", "novy", 990, 2, { mesto: "Hradec Králové", zdroj: "web", dalsiKrok: "Zavolat a domluvit prezentaci" }),
    z("PC Pohotovost Kladno", "kontaktovano", 1490, -1, { mesto: "Kladno", dalsiKrok: "Poslat ceník Business" }),
    z("Hodinky & šperky Brož", "prezentace", 590, 4, { zdroj: "akce", dalsiKrok: "Prezentace online" }),
    z("Elektro Servis Jih", "rozhodovani", 2490, 7, { mesto: "České Budějovice", zdroj: "partner", dalsiKrok: "Čekáme na rozhodnutí jednatele" }),
    z("Kola Vysočina", "zkusebni", 1490, 10, { zdroj: "vyhledavani", dalsiKrok: "Kontrola po 14 dnech zkoušky" }),
    z("Opravna Spotřebičů Most", "neuspesna", 990, null, { duvodNeuspechu: "Zůstávají u Excelu" }),
  ];
  if (servisy[0]) zajemci.push(z(servisy[0].service_name, "platici", 1490, null, { serviceId: servisy[0].service_id, zdroj: "doporuceni" }));
  const kontakty: Kontakt[] = zajemci.slice(0, 5).map((x, i) => ({ id: did("demo-kon"), serviceId: null, zajemceId: x.id, jmeno: ["Petr Svoboda", "Jana Dvořáková", "Martin Brož", "Eva Králová", "Tomáš Černý"][i], role: i === 3 ? "jednatel" : "majitel", email: null, telefon: null, poznamka: null, hlavni: true }));
  if (servisy[1]) kontakty.push({ id: did("demo-kon"), serviceId: servisy[1].service_id, zajemceId: null, jmeno: "Lucie Nováková", role: "vedoucí servisu", email: "lucie@example.cz", telefon: null, poznamka: null, hlavni: true });
  const zakaznici: Zakaznik[] = servisy.slice(0, 6).map((sv, i) => ({
    serviceId: sv.service_id, vztah: (["aktivni", "rozvoj", "riziko", "onboarding", "aktivni", "novy"] as const)[i], zdroj: (["doporuceni", "web", "akce", "vyhledavani", "partner", "web"] as const)[i], zdrojDetail: null,
    prvniKontakt: posunDen(dnes, -400 + i * 40), zacatekSpoluprace: posunDen(dnes, -380 + i * 40), posledniKontakt: posunDen(dnes, -10 - i * 5), dalsiKontakt: i === 2 ? posunDen(dnes, -1) : i === 1 ? posunDen(dnes, 6) : null,
    stitky: i === 0 ? ["VIP", "reference"] : i === 2 ? ["pozor platby"] : [], podminky: i === 0 ? "Sleva 10 % na Business do konce roku 2027 (dohoda z veletrhu)." : null, duvodUkonceni: null, verze: 1, updatedAt: iso(3),
  }));
  const ukoly: UkolCrm[] = [
    { id: did("demo-uk"), nazev: "Zavolat kvůli prodloužení zkušebního období", popis: null, termin: posunDen(dnes, -2), priorita: "vysoka", stav: "otevreny", serviceId: servisy[2]?.service_id ?? null, zajemceId: null, prilezitostId: null, dokoncenoAt: null, createdAt: iso(6) },
    { id: did("demo-uk"), nazev: "Poslat ceník Business", popis: null, termin: dnes, priorita: "normalni", stav: "otevreny", serviceId: null, zajemceId: zajemci[1].id, prilezitostId: null, dokoncenoAt: null, createdAt: iso(3) },
    { id: did("demo-uk"), nazev: "Připravit prezentaci pro Brož", popis: "Ukázat zakázky hodinek a SMS", termin: posunDen(dnes, 3), priorita: "normalni", stav: "rozpracovany", serviceId: null, zajemceId: zajemci[2].id, prilezitostId: null, dokoncenoAt: null, createdAt: iso(2) },
    { id: did("demo-uk"), nazev: "Zkontrolovat fakturační údaje", popis: null, termin: null, priorita: "nizka", stav: "otevreny", serviceId: servisy[3]?.service_id ?? null, zajemceId: null, prilezitostId: null, dokoncenoAt: null, createdAt: iso(1) },
    { id: did("demo-uk"), nazev: "Odpovědět na dotaz k exportu", popis: null, termin: posunDen(dnes, -5), priorita: "normalni", stav: "hotovo", serviceId: servisy[0]?.service_id ?? null, zajemceId: null, prilezitostId: null, dokoncenoAt: iso(4), createdAt: iso(9) },
  ];
  const prilezitosti: Prilezitost[] = servisy[1] ? [
    { id: did("demo-pr"), serviceId: servisy[1].service_id, zajemceId: null, nazev: "Přechod na Enterprise (druhá pobočka)", typ: "tarif", signal: null, mrrNavyseni: 1000, stav: "nabidnuto", termin: posunDen(dnes, 14), poznamka: null, duvod: null, uzavrenoAt: null, verze: 1, createdAt: iso(8) },
  ] : [];
  demoPoznamky = [];
  if (servisy[0]) demoPoznamky.push(
    { id: did("demo-po"), serviceId: servisy[0].service_id, zajemceId: null, prilezitostId: null, typ: "pozadavek", text: "Chtěli by export zakázek do Pohody.", pripnuto: false, autorEmail: "majitel@ukazka.cz", createdAt: iso(5), upravenoAt: null },
    { id: did("demo-po"), serviceId: servisy[0].service_id, zajemceId: null, prilezitostId: null, typ: "telefonat", text: "Spokojenost s SMS, plánují druhou pobočku na jaře.", pripnuto: true, autorEmail: "majitel@ukazka.cz", createdAt: iso(12), upravenoAt: null },
  );
  if (servisy[2]) demoPoznamky.push({ id: did("demo-po"), serviceId: servisy[2].service_id, zajemceId: null, prilezitostId: null, typ: "technicky_problem", text: "Tisk štítků na macOS vynechává logo – předáno do vývoje.", pripnuto: false, autorEmail: "majitel@ukazka.cz", createdAt: iso(2), upravenoAt: null });
  demoPoznamky.push({ id: did("demo-po"), serviceId: null, zajemceId: zajemci[3].id, prilezitostId: null, typ: "schuzka", text: "Schůzka s jednatelem – zájem o 3 pobočky a API.", pripnuto: true, autorEmail: "majitel@ukazka.cz", createdAt: iso(4), upravenoAt: null });
  demoAudit = [];
  if (zakaznici[2]) demoAudit.push({ id: 1, at: iso(3), kdoEmail: "majitel@ukazka.cz", serviceId: zakaznici[2].serviceId, zajemceId: null, entita: "crm_zakaznik", entitaId: zakaznici[2].serviceId, akce: "vztah", puvodni: { vztah: "aktivni" }, nove: { vztah: "riziko" }, duvod: null, vratitelne: true, vraciId: null });
  demoAudit.push({ id: demoAudit.length + 1, at: iso(2), kdoEmail: "majitel@ukazka.cz", serviceId: null, zajemceId: zajemci[4].id, entita: "crm_zajemce", entitaId: zajemci[4].id, akce: "faze", puvodni: { faze: "rozhodovani" }, nove: { faze: "zkusebni" }, duvod: null, vratitelne: true, vraciId: null });
  return { zajemci, ukoly, prilezitosti, zakaznici, kontakty, pozadavky: [] };
}

function demoUlozZakaznika(serviceId: string, zmeny: ZmenyZakaznika) {
  const d = demo();
  let z = d.zakaznici.find((x) => x.serviceId === serviceId);
  if (!z) { z = { serviceId, vztah: "aktivni", zdroj: null, zdrojDetail: null, prvniKontakt: null, zacatekSpoluprace: null, posledniKontakt: null, dalsiKontakt: null, stitky: [], podminky: null, duvodUkonceni: null, verze: 1, updatedAt: null }; d.zakaznici.push(z); }
  if (zmeny.vztah === "ukonceny" && !(zmeny.duvod_ukonceni ?? z.duvodUkonceni)) throw new Error("Ukončená spolupráce potřebuje důvod ukončení.");
  const stare: R = {}, nove: R = {};
  const mapa: Record<string, keyof Zakaznik> = { vztah: "vztah", zdroj: "zdroj", zdroj_detail: "zdrojDetail", prvni_kontakt: "prvniKontakt", zacatek_spoluprace: "zacatekSpoluprace", posledni_kontakt: "posledniKontakt", dalsi_kontakt: "dalsiKontakt", stitky: "stitky", podminky: "podminky", duvod_ukonceni: "duvodUkonceni" };
  for (const [k, v] of Object.entries(zmeny)) { const pole = mapa[k]; if (JSON.stringify(z[pole]) !== JSON.stringify(v)) { stare[k] = z[pole]; nove[k] = v; (z as R)[pole] = v; } }
  if (Object.keys(nove).length) { z.verze += 1; auditDemo({ serviceId, zajemceId: null, entita: "crm_zakaznik", entitaId: serviceId, akce: "vztah" in nove ? "vztah" : "zmenen", puvodni: stare, nove, duvod: null, vratitelne: true }); }
}
function demoUlozZajemce(id: string | null, data: DataZajemce, vedome: boolean): string {
  const d = demo();
  const { kontakt, ...pole } = data;
  if (!id) {
    const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9]/g, "");
    const dup = d.zajemci.find((x) => norm(x.nazev) === norm(pole.nazev ?? ""));
    if (dup && !vedome) throw new Error(`Možná duplicita: zájemce „${dup.nazev}“ (shoda názvu).`);
    const novy: Zajemce = { id: did("demo-zaj"), nazev: pole.nazev ?? "", ico: pole.ico ?? null, mesto: pole.mesto ?? null, web: pole.web ?? null, faze: pole.faze ?? "novy", zdroj: (pole.zdroj as Zajemce["zdroj"]) ?? null, poznamka: pole.poznamka ?? null, dalsiKrok: pole.dalsi_krok ?? null, termin: pole.termin ?? null, hodnotaMesicne: pole.hodnota_mesicne ?? null, duvodNeuspechu: null, serviceId: null, archivovano: false, verze: 1, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    d.zajemci.unshift(novy);
    if (kontakt?.jmeno) d.kontakty.push({ id: did("demo-kon"), serviceId: null, zajemceId: novy.id, jmeno: kontakt.jmeno, role: kontakt.role ?? null, email: kontakt.email ?? null, telefon: kontakt.telefon ?? null, poznamka: null, hlavni: true });
    auditDemo({ serviceId: null, zajemceId: novy.id, entita: "crm_zajemce", entitaId: novy.id, akce: "vytvoren", puvodni: null, nove: { nazev: novy.nazev, faze: novy.faze }, duvod: null, vratitelne: false });
    return novy.id;
  }
  const z = d.zajemci.find((x) => x.id === id);
  if (!z) throw new Error("Zájemce neexistuje.");
  if (pole.faze === "neuspesna" && !(pole.duvod_neuspechu ?? z.duvodNeuspechu)) throw new Error("Neúspěšná příležitost potřebuje důvod.");
  const mapa: Record<string, keyof Zajemce> = { nazev: "nazev", ico: "ico", mesto: "mesto", web: "web", faze: "faze", zdroj: "zdroj", poznamka: "poznamka", dalsi_krok: "dalsiKrok", termin: "termin", hodnota_mesicne: "hodnotaMesicne", duvod_neuspechu: "duvodNeuspechu" };
  const stare: R = {}, nove: R = {};
  for (const [k, v] of Object.entries(pole)) { const p = mapa[k]; if (p && z[p] !== v) { stare[k] = z[p]; nove[k] = v; (z as R)[p] = v; } }
  if (Object.keys(nove).length) { z.verze += 1; z.updatedAt = new Date().toISOString(); auditDemo({ serviceId: z.serviceId, zajemceId: id, entita: "crm_zajemce", entitaId: id, akce: "faze" in nove ? "faze" : "zmenen", puvodni: stare, nove, duvod: null, vratitelne: true }); }
  return id;
}
function demoPropoj(id: string, serviceId: string) {
  const d = demo();
  if (d.zajemci.some((z) => z.serviceId === serviceId)) throw new Error("Servis už je propojený s jiným zájemcem.");
  const z = d.zajemci.find((x) => x.id === id);
  if (!z || z.serviceId) throw new Error("Zájemce už je propojený se servisem.");
  z.serviceId = serviceId;
  if (!d.zakaznici.some((x) => x.serviceId === serviceId)) d.zakaznici.push({ serviceId, vztah: "novy", zdroj: z.zdroj, zdrojDetail: null, prvniKontakt: z.createdAt.slice(0, 10), zacatekSpoluprace: null, posledniKontakt: null, dalsiKontakt: null, stitky: [], podminky: null, duvodUkonceni: null, verze: 1, updatedAt: null });
  auditDemo({ serviceId, zajemceId: id, entita: "crm_zajemce", entitaId: id, akce: "propojen", puvodni: null, nove: { service_id: serviceId }, duvod: null, vratitelne: false });
}
function demoKontakt(id: string | null, cil: Cil, data: DataKontaktu): string {
  const d = demo();
  if (id) { const k = d.kontakty.find((x) => x.id === id); if (k) Object.assign(k, data); return id; }
  const k: Kontakt = { id: did("demo-kon"), serviceId: cil.serviceId ?? null, zajemceId: cil.serviceId ? null : cil.zajemceId ?? null, ...data };
  if (k.hlavni) for (const x of d.kontakty) if ((x.serviceId && x.serviceId === k.serviceId) || (x.zajemceId && x.zajemceId === k.zajemceId)) x.hlavni = false;
  d.kontakty.push(k);
  return k.id;
}
function demoPoznamka(id: string | null, data: DataPoznamky): string {
  if (id) { const p = demoPoznamky.find((x) => x.id === id); if (p) Object.assign(p, { ...(data.text !== undefined ? { text: data.text } : {}), ...(data.typ ? { typ: data.typ } : {}), ...(data.pripnuto !== undefined ? { pripnuto: data.pripnuto } : {}) }); return id; }
  const p: Poznamka = { id: did("demo-po"), serviceId: data.service_id ?? null, zajemceId: data.zajemce_id ?? null, prilezitostId: data.prilezitost_id ?? null, typ: (data.typ as Poznamka["typ"]) ?? "poznamka", text: data.text ?? "", pripnuto: !!data.pripnuto, autorEmail: "majitel@ukazka.cz", createdAt: new Date().toISOString(), upravenoAt: null };
  demoPoznamky.unshift(p);
  return p.id;
}
function demoUkol(id: string | null, data: DataUkolu): string {
  const d = demo();
  if (id) {
    const u = d.ukoly.find((x) => x.id === id);
    if (u) { Object.assign(u, { ...(data.nazev !== undefined ? { nazev: data.nazev } : {}), ...(data.termin !== undefined ? { termin: data.termin } : {}), ...(data.priorita ? { priorita: data.priorita } : {}), ...(data.popis !== undefined ? { popis: data.popis } : {}) }); if (data.stav) { u.stav = data.stav as UkolCrm["stav"]; u.dokoncenoAt = data.stav === "hotovo" ? new Date().toISOString() : null; } }
    return id;
  }
  const u: UkolCrm = { id: did("demo-uk"), nazev: data.nazev ?? "", popis: data.popis ?? null, termin: data.termin ?? null, priorita: (data.priorita as UkolCrm["priorita"]) ?? "normalni", stav: "otevreny", serviceId: data.service_id ?? null, zajemceId: data.zajemce_id ?? null, prilezitostId: data.prilezitost_id ?? null, dokoncenoAt: null, createdAt: new Date().toISOString() };
  d.ukoly.push(u);
  return u.id;
}
function demoPrilezitost(id: string | null, data: DataPrilezitosti): string {
  const d = demo();
  if (data.stav === "prohrana" && !data.duvod) throw new Error("Prohraná příležitost potřebuje důvod.");
  if (id) { const p = d.prilezitosti.find((x) => x.id === id); if (p) { Object.assign(p, { ...(data.nazev ? { nazev: data.nazev } : {}), ...(data.stav ? { stav: data.stav } : {}), ...(data.mrr_navyseni !== undefined ? { mrrNavyseni: data.mrr_navyseni } : {}), ...(data.duvod !== undefined ? { duvod: data.duvod } : {}), ...(data.termin !== undefined ? { termin: data.termin } : {}) }); p.uzavrenoAt = p.stav === "vyhrana" || p.stav === "prohrana" ? new Date().toISOString() : null; p.verze += 1; } return id; }
  const p: Prilezitost = { id: did("demo-pr"), serviceId: data.service_id ?? null, zajemceId: data.zajemce_id ?? null, nazev: data.nazev ?? "", typ: (data.typ as Prilezitost["typ"]) ?? "jine", signal: data.signal ?? null, mrrNavyseni: data.mrr_navyseni ?? null, stav: "otevrena", termin: data.termin ?? null, poznamka: data.poznamka ?? null, duvod: null, uzavrenoAt: null, verze: 1, createdAt: new Date().toISOString() };
  d.prilezitosti.unshift(p);
  return p.id;
}
function demoVrat(auditId: number, duvod: string) {
  const a = demoAudit.find((x) => x.id === auditId);
  if (!a || !a.vratitelne) throw new Error("Tuto změnu nelze bezpečně vrátit.");
  if (demoAudit.some((x) => x.vraciId === auditId)) throw new Error("Změna už byla vrácena.");
  if (a.entita === "crm_zakaznik") demoUlozZakaznika(a.serviceId!, (a.puvodni ?? {}) as ZmenyZakaznika);
  else demoUlozZajemce(a.entitaId!, (a.puvodni ?? {}) as DataZajemce, true);
  const posl = demoAudit[demoAudit.length - 1];
  if (posl && posl.id !== auditId) Object.assign(posl, { akce: "vraceni", vraciId: auditId, duvod, vratitelne: false });
}
function demoZdrojeOsy(serviceId: string): ZdrojeOsy {
  const d = demoData();
  const ted = new Date();
  const p = d?.platby.find((x) => x.serviceId === serviceId);
  const platby: R[] = [];
  if (p?.aktivni) for (let i = 1; i <= 6; i++) { const m = new Date(ted.getFullYear(), ted.getMonth() - i, 8); platby.push({ id: `dp-${i}`, obdobi: `${m.getFullYear()}-${String(m.getMonth() + 1).padStart(2, "0")}`, castka: p.cenaMesicne, zaplaceno_at: m.toISOString(), poznamka: i === 3 ? "Faktura 2026-0042" : null }); }
  const faktury: R[] = p?.aktivni ? [{ id: "df-1", cislo: "2026-0042", vystaveno: new Date(ted.getFullYear(), ted.getMonth() - 3, 1).toISOString().slice(0, 10), castka: p.cenaMesicne, stav: "zaplacena", zaplaceno: new Date(ted.getFullYear(), ted.getMonth() - 3, 8).toISOString().slice(0, 10), uhrazeno: p.cenaMesicne }] : [];
  const ceny: R[] = p?.aktivni ? [{ id: 1, platne_od: new Date(ted.getFullYear(), ted.getMonth() - 8, 1).toISOString(), zdroj: "zavedeni", cena_mesicne: Math.max(590, p.cenaMesicne - 500), tarif: "starter" }, { id: 2, platne_od: new Date(ted.getFullYear(), ted.getMonth() - 2, 14).toISOString(), zdroj: "zmena", cena_mesicne: p.cenaMesicne, tarif: "business" }] : [];
  const naroky: R[] = (d?.naroky ?? []).filter((x) => x.service_id === serviceId).map((x, i) => ({ id: `dn-${i}`, module: x.module, active: x.active, valid_until: x.valid_until, zdroj: x.zdroj, created_at: new Date(ted.getTime() - (200 - i * 30) * 86_400_000).toISOString(), updated_at: new Date(ted.getTime() - (200 - i * 30) * 86_400_000).toISOString() }));
  const clenove: R[] = [{ user_id: "u1", role: "owner", created_at: new Date(ted.getTime() - 300 * 86_400_000).toISOString(), skryty: false }, { user_id: "u2", role: "member", created_at: new Date(ted.getTime() - 40 * 86_400_000).toISOString(), skryty: false }];
  return { platby, platbyAudit: [], faktury, fakturaceAudit: [], ceny, naroky, clenove, pozvanky: [], naklady: [], audit: demoAudit.filter((a) => a.serviceId === serviceId), poznamky: demoPoznamky.filter((x) => x.serviceId === serviceId), zalozen: new Date(ted.getTime() - 300 * 86_400_000).toISOString(), nedostupne: [] };
}
