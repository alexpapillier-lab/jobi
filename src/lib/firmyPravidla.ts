/**
 * Pravidla přiřazení firmy (IČO) na zakázku – migrace 20270115100000.
 *
 * Nastavení → Firmy: seřazený seznam „podmínky → firma“, první shoda
 * vyhrává. Rozhoduje server (trigger na tickets a web_objednavky), takže
 * pravidla platí i pro web, API, rezervace a import. Aplikace tu jen čte
 * a ukládá pravidla a ukazuje náhled (stejný výpočet v TypeScriptu,
 * supabase/functions/_shared/kategorieZarizeni.ts).
 *
 * Bez řádku v firmy_prirazeni se nic neděje: servis bez pravidel nepozná
 * změnu a firmu volí ručně jako dřív.
 */
import { useEffect, useState } from "react";
import { supabase } from "./supabaseClient";
import {
  KODY_ZARIZENI,
  vstupZeZakazky,
  vyberFirmy,
  type FirmaProVyber,
  type KodZarizeni,
  type NastaveniPrirazeni,
  type PravidloPrirazeni,
  type VysledekVyberu,
} from "../../supabase/functions/_shared/kategorieZarizeni";
import { DRUHY_PREDANI, type DruhPredani } from "../../supabase/functions/_shared/zpusobPredani";
import type { Firma } from "./firmy";
import { tr } from "../i18n/preklad";

export type { KodZarizeni, NastaveniPrirazeni, PravidloPrirazeni, VysledekVyberu };
export { KODY_ZARIZENI, POPIS_ZARIZENI, zarizeniNeurcene } from "../../supabase/functions/_shared/kategorieZarizeni";

export type Pravidlo = PravidloPrirazeni & { nazev: string };

const pole = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

export function mapPravidlo(r: Record<string, unknown>): Pravidlo {
  return {
    id: String(r.id),
    poradi: typeof r.poradi === "number" ? r.poradi : 0,
    nazev: typeof r.nazev === "string" ? r.nazev : "",
    aktivni: r.aktivni !== false,
    pobocky: pole(r.pobocky),
    zakaznici: pole(r.zakaznici),
    jenB2b: r.jen_b2b === true,
    zarizeni: pole(r.zarizeni).filter((k): k is KodZarizeni => (KODY_ZARIZENI as readonly string[]).includes(k)),
    predani: pole(r.predani).filter((d): d is DruhPredani => (DRUHY_PREDANI as readonly string[]).includes(d)),
    firmaId: typeof r.firma_id === "string" ? r.firma_id : null,
  };
}

export function mapNastaveni(r: Record<string, unknown> | null | undefined): NastaveniPrirazeni | null {
  if (!r) return null;
  return {
    zapnuto: r.zapnuto !== false,
    platneOd: typeof r.platne_od === "string" ? r.platne_od : "",
    vychoziFirmaId: typeof r.vychozi_firma_id === "string" ? r.vychozi_firma_id : null,
  };
}

/** Pravidlo bez podmínek sedí na všechno – ostatní pod ním se nikdy nepoužijí. */
export function bezPodminek(p: Pick<Pravidlo, "pobocky" | "zakaznici" | "jenB2b" | "zarizeni" | "predani">): boolean {
  return p.pobocky.length === 0 && p.zakaznici.length === 0 && !p.jenB2b && p.zarizeni.length === 0 && p.predani.length === 0;
}

/** Firmy, které jsou v pravidlech nebo jako výchozí a nemají IČO. */
export function firmyBezIco(firmy: readonly Firma[], pravidla: readonly Pick<Pravidlo, "firmaId" | "aktivni">[], nastaveni: NastaveniPrirazeni | null): Firma[] {
  const ids = new Set<string>();
  for (const p of pravidla) if (p.aktivni && p.firmaId) ids.add(p.firmaId);
  if (nastaveni?.vychoziFirmaId) ids.add(nastaveni.vychoziFirmaId);
  return firmy.filter((f) => ids.has(f.id) && !f.ico.trim());
}

function lidskaChyba(msg: string): string {
  if (/row-level security/i.test(msg)) return tr("Pravidla může měnit jen majitel nebo správce servisu.");
  if (/zarizeni_check/i.test(msg)) return tr("Neznámý druh zařízení – obnovte stránku.");
  if (/nepatří tomuto servisu/i.test(msg)) return msg; // bez-prekladu: hlášení databáze
  return msg;
}

export type DataPravidel = { nastaveni: NastaveniPrirazeni | null; pravidla: Pravidlo[] };

export async function nactiPravidla(serviceId: string): Promise<{ data: DataPravidel | null; error?: string }> {
  if (!supabase) return { data: { nastaveni: null, pravidla: [] } };
  const [n, p] = await Promise.all([
    (supabase.from("firmy_prirazeni") as any).select("*").eq("service_id", serviceId).maybeSingle(),
    (supabase.from("firmy_pravidla") as any).select("*").eq("service_id", serviceId).order("poradi").order("created_at"),
  ]);
  const err = n.error ?? p.error;
  if (err) return { data: null, error: String(err.message ?? err) };
  return { data: { nastaveni: mapNastaveni(n.data), pravidla: ((p.data ?? []) as Record<string, unknown>[]).map(mapPravidlo) } };
}

/**
 * Uloží nastavení a celý seznam pravidel (pořadí = index). Smazaná pravidla
 * odstraní. `nastaveni = null` řádek nastavení smaže – přiřazení se vypne
 * úplně a servis se chová jako bez pravidel.
 */
export async function ulozPravidla(serviceId: string, nastaveni: NastaveniPrirazeni | null, pravidla: readonly Pravidlo[], puvodniIds: readonly string[]): Promise<{ error?: string }> {
  if (!supabase) return { error: tr("Supabase není k dispozici") };
  const radky = pravidla.map((p, i) => ({
    id: p.id,
    service_id: serviceId,
    poradi: i + 1,
    nazev: p.nazev.trim() || null,
    aktivni: p.aktivni,
    pobocky: p.pobocky,
    zakaznici: p.zakaznici,
    jen_b2b: p.jenB2b,
    zarizeni: p.zarizeni,
    predani: p.predani,
    firma_id: p.firmaId,
  }));
  if (radky.length > 0) {
    const { error } = await (supabase.from("firmy_pravidla") as any).upsert(radky, { onConflict: "id" });
    if (error) return { error: lidskaChyba(String(error.message ?? error)) };
  }
  const smazat = puvodniIds.filter((id) => !pravidla.some((p) => p.id === id));
  if (smazat.length > 0) {
    const { error } = await (supabase.from("firmy_pravidla") as any).delete().in("id", smazat);
    if (error) return { error: lidskaChyba(String(error.message ?? error)) };
  }
  if (nastaveni) {
    const { error } = await (supabase.from("firmy_prirazeni") as any).upsert({
      service_id: serviceId,
      zapnuto: nastaveni.zapnuto,
      platne_od: nastaveni.platneOd,
      vychozi_firma_id: nastaveni.vychoziFirmaId,
    }, { onConflict: "service_id" });
    if (error) return { error: lidskaChyba(String(error.message ?? error)) };
  } else {
    const { error } = await (supabase.from("firmy_prirazeni") as any).delete().eq("service_id", serviceId);
    if (error) return { error: lidskaChyba(String(error.message ?? error)) };
  }
  return {};
}

export type OdhadPravidla = { pravidloId: string | null; firmaId: string | null; zakazek: number; castka: number; neurceno: number };

/** Kolik vydaných zakázek a Kč by pravidla přiřadila za posledních 12 měsíců. */
export async function nactiOdhad(serviceId: string): Promise<{ odhad: OdhadPravidla[]; error?: string }> {
  if (!supabase) return { odhad: [] };
  const { data, error } = await (supabase as any).rpc("firmy_pravidla_odhad", { p_service_id: serviceId });
  if (error) return { odhad: [], error: String(error.message ?? error) };
  return {
    odhad: ((data ?? []) as Record<string, unknown>[]).map((r) => ({
      pravidloId: typeof r.pravidlo_id === "string" ? r.pravidlo_id : null,
      firmaId: typeof r.firma_id === "string" ? r.firma_id : null,
      zakazek: Number(r.zakazek) || 0,
      castka: Number(r.castka) || 0,
      neurceno: Number(r.neurceno) || 0,
    })),
  };
}

export type PrehledVychozi = { od: string; zakazek: number; neurceno: number };

/** Kolik zakázek od „platí od“ skončilo ve výchozí firmě a kolik z nich s neurčeným zařízením. */
export async function nactiPrehledVychozi(serviceId: string): Promise<{ prehled: PrehledVychozi | null; error?: string }> {
  if (!supabase) return { prehled: null };
  const { data, error } = await (supabase as any).rpc("firmy_vychozi_prehled", { p_service_id: serviceId });
  if (error) return { prehled: null, error: String(error.message ?? error) };
  const r = ((data ?? []) as Record<string, unknown>[])[0];
  return { prehled: r ? { od: String(r.od ?? ""), zakazek: Number(r.zakazek) || 0, neurceno: Number(r.neurceno) || 0 } : null };
}

/** Pravidla servisu s živou aktualizací (pro náhled při příjmu). */
export function usePravidlaFirem(serviceId: string | null): DataPravidel {
  const [data, setData] = useState<DataPravidel>({ nastaveni: null, pravidla: [] });
  useEffect(() => {
    if (!serviceId || !supabase) { setData({ nastaveni: null, pravidla: [] }); return; }
    let zruseno = false;
    const nacti = () => void nactiPravidla(serviceId).then((r) => { if (!zruseno && r.data) setData(r.data); });
    nacti();
    const kanal = supabase
      .channel(`firmy-pravidla:${serviceId}:${Math.random().toString(36).slice(2, 8)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "firmy_pravidla", filter: `service_id=eq.${serviceId}` }, () => nacti())
      .on("postgres_changes", { event: "*", schema: "public", table: "firmy_prirazeni", filter: `service_id=eq.${serviceId}` }, () => nacti())
      .subscribe();
    return () => {
      zruseno = true;
      try { supabase?.removeChannel(kanal); } catch { /* ignore */ }
    };
  }, [serviceId]);
  return data;
}

/** Dnešní den v Praze (RRRR-MM-DD) – pravidla platí podle dne vzniku zakázky. */
export function dnesVPraze(ted: Date = new Date()): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Prague" }).format(ted);
}

export type VstupNahledu = {
  pobockaId: string | null;
  zakaznikId: string | null;
  zakaznikB2b?: boolean | null;
  zakaznikJmeno?: string | null;
  zakaznikFirma?: string | null;
  zarizeni: string;
  predani: string | null;
};

/** Náhled firmy pro novou zakázku (stejně jako trigger na serveru). */
export function nahledFirmy(data: DataPravidel, firmy: readonly Firma[], v: VstupNahledu, den = dnesVPraze()): VysledekVyberu {
  const proVyber: FirmaProVyber[] = firmy.map((f) => ({ id: f.id, archivovana: f.archivovana, platnaOd: f.platnaOd }));
  return vyberFirmy(data.nastaveni, data.pravidla, proVyber, vstupZeZakazky({
    den,
    pobockaId: v.pobockaId,
    zakaznikId: v.zakaznikId,
    zakaznikB2b: v.zakaznikB2b,
    zakaznikJmeno: v.zakaznikJmeno,
    zakaznikFirma: v.zakaznikFirma,
    label: v.zarizeni,
    predani: v.predani,
  }));
}

/** Zpět na pravidla: firma zakázky přestane být ruční a server ji přepočítá. */
export async function firmaZakazkyPodlePravidel(ticketId: string): Promise<{ firmaId?: string | null; pravidloId?: string | null; error?: string }> {
  if (!supabase) return { error: tr("Supabase není k dispozici") };
  const { data, error } = await (supabase.from("tickets") as any)
    .update({ firma_rucne: false })
    .eq("id", ticketId)
    .select("firma_id, firma_pravidlo_id")
    .single();
  if (error) return { error: String(error.message ?? error) };
  return { firmaId: data?.firma_id ?? null, pravidloId: data?.firma_pravidlo_id ?? null };
}
