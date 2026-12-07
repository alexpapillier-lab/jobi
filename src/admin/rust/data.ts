/**
 * Načítání dat pro obrazovky růstu (proud D): serverové agregace rust_*
 * (migrace 20261224100000), Feedback Center a oznámení. Bez agregace se nic
 * nepočítá z řádků v prohlížeči (350 000 zakázek se do prohlížeče nevejde) –
 * obrazovka řekne, že na serveru chybí migrace.
 */
import { useCallback, useEffect, useState } from "react";
import { agregace, klient } from "../analytika/cteni";
import { pulnocPraha } from "../analytika/rady";
import { posunMesic, type Mesic } from "../finance/model";
import { jeDemo } from "../demoRezim";
import type { AdopceMesicne, AktivitaObdobi, CilOznameni, Milniky, PouzitiServisu, Pozadavek, TydenniRada, ZdrojFeedbacku } from "./model";

type R = Record<string, unknown>;
export class Nenasazeno extends Error {
  constructor(public funkce: string) { super(`Na serveru chybí ${funkce} (migrace proudu D ještě neběží).`); }
}

async function rpc<T>(nazev: string, args: Record<string, unknown>): Promise<T> {
  if (jeDemo()) throw new Error("V ukázkovém režimu nedostupné – obrazovka potřebuje ostrá data a serverové agregace.");
  const r = await agregace<T>(nazev, args);
  if ("data" in r) return r.data;
  if ("chybi" in r) throw new Nenasazeno(nazev);
  throw new Error(r.chyba);
}

/** Pražská půlnoc prvního dne měsíce. */
export const zacatekMesice = (m: Mesic) => pulnocPraha(`${m}-01`);
/** Měsíc data (místní čas – stejně jako Ekonomika). */
export const mesicTed = (d: Date): Mesic => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
/** [od, do) pro měsíce od–do; konec nejvýš teď. */
export function hraniceMesicu(od: Mesic, doM: Mesic, ted: Date): { od: Date; do: Date; obsahujeDnes: boolean } {
  const konec = zacatekMesice(posunMesic(doM, 1));
  return { od: zacatekMesice(od), do: konec > ted ? ted : konec, obsahujeDnes: konec > ted };
}

export async function nactiTydenniRady(tydnu: number): Promise<Map<string, TydenniRada>> {
  const d = await rpc<R[]>("rust_tydenni_rady", { p_tydnu: tydnu });
  return new Map((d ?? []).map((r) => [r.service_id as string, { zalozene: (r.zalozene as number[]) ?? [], dokoncene: (r.dokoncene as number[]) ?? [], aktivniDny: (r.aktivni_dny as number[]) ?? [] }]));
}

export async function nactiMilniky(ids?: string[]): Promise<Map<string, Milniky>> {
  const d = await rpc<R[]>("rust_milniky_servisu", ids ? { p_ids: ids } : {});
  const s = (v: unknown) => (v === null || v === undefined ? null : String(v));
  return new Map((d ?? []).map((r) => [r.service_id as string, {
    serviceId: r.service_id as string, aktivni: (r.aktivni as boolean | null) ?? null, zalozen: s(r.zalozen), registrace: s(r.registrace),
    prvniZakazka: s(r.prvni_zakazka), prvniDokoncena: s(r.prvni_dokoncena), pravidelneOd: s(r.pravidelne_od), prvniPlatba: s(r.prvni_platba),
    placenyOd: s(r.placeny_od), ukoncenoK: s(r.ukonceno_k), nastaveniHotovo: s(r.nastaveni_hotovo), telemetrie: r.telemetrie === true,
  }]));
}

export async function nactiPouziti(od: Date | null, doD: Date | null, ids?: string[]): Promise<PouzitiServisu> {
  const d = await rpc<R[]>("rust_pouziti_obdobi", { p_od: od?.toISOString() ?? null, p_do: doD?.toISOString() ?? null, ...(ids ? { p_ids: ids } : {}) });
  const out: PouzitiServisu = new Map();
  for (const r of d ?? []) {
    const m = out.get(r.service_id as string) ?? new Map();
    m.set(r.mira as string, { pocet: Number(r.pocet), prvni: (r.prvni as string | null) ?? null, posledni: (r.posledni as string | null) ?? null });
    out.set(r.service_id as string, m);
  }
  return out;
}

export async function nactiAdopciMesicne(od: Date, ids: string[]): Promise<AdopceMesicne> {
  const d = await rpc<R[]>("rust_adopce_mesicne", { p_od: od.toISOString(), p_ids: ids });
  const out: AdopceMesicne = new Map();
  for (const r of d ?? []) {
    const m = out.get(r.mira as string) ?? new Map<Mesic, number>();
    m.set(String(r.mesic).slice(0, 7), Number(r.servisu));
    out.set(r.mira as string, m);
  }
  return out;
}

export async function nactiAktivitu(od: Date, doD: Date, ids?: string[]): Promise<Map<string, AktivitaObdobi>> {
  const d = await rpc<R[]>("rust_aktivita_obdobi", { p_od: od.toISOString(), p_do: doD.toISOString(), ...(ids ? { p_ids: ids } : {}) });
  return new Map((d ?? []).map((r) => [r.service_id as string, { zalozene: Number(r.zalozene), dokoncene: Number(r.dokoncene), aktivniDny: Number(r.aktivni_dny), aktivniClenove: Number(r.aktivni_clenove), ukony: Number(r.ukony) }]));
}

export type ChybaObdobi = { serviceId: string; kod: string; pocet: number; posledni: string };
export async function nactiChyby(od: Date, doD: Date, ids?: string[]): Promise<ChybaObdobi[]> {
  const d = await rpc<R[]>("rust_chyby_obdobi", { p_od: od.toISOString(), p_do: doD.toISOString(), ...(ids ? { p_ids: ids } : {}) });
  return (d ?? []).map((r) => ({ serviceId: r.service_id as string, kod: r.kod as string, pocet: Number(r.pocet), posledni: r.posledni as string }));
}

export function chybyPoServisech(ch: readonly ChybaObdobi[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const c of ch) m.set(c.serviceId, (m.get(c.serviceId) ?? 0) + c.pocet);
  return m;
}

// ── Feedback Center ─────────────────────────────────────────────────────────

const CHYBI = (e: { code?: string; message?: string }) => e.code === "42P01" || e.code === "PGRST205" || e.code === "PGRST202" || /does not exist|Could not find/i.test(e.message ?? "");

export type FeedbackData = { pozadavky: Pozadavek[]; zdroje: ZdrojFeedbacku[] };

export async function nactiFeedback(): Promise<FeedbackData> {
  if (jeDemo()) throw new Error("V ukázkovém režimu nedostupné.");
  const sb = klient();
  if (!sb) throw new Error("Chybí připojení k databázi.");
  const [p, z] = await Promise.all([
    sb.from("feedback_pozadavky").select("id, typ, nazev, popis, priorita, stav, prijato, poznamka, github_url, roadmapa, sloucen_do, sloucen_duvod, created_at").order("prijato", { ascending: false }).limit(1000),
    sb.from("feedback_zdroje").select("id, pozadavek_id, service_id, zakaznik, kanal, prijato, poznamka, zruseno_at").order("prijato", { ascending: false }).limit(1000),
  ]);
  for (const r of [p, z]) if (r.error) { if (CHYBI(r.error)) throw new Nenasazeno("evidence Feedback Center (20261224110000)"); throw new Error(r.error.message); }
  return {
    pozadavky: ((p.data ?? []) as R[]).map((r) => ({ id: r.id as string, typ: r.typ as Pozadavek["typ"], nazev: r.nazev as string, popis: (r.popis as string | null) ?? null, priorita: r.priorita as Pozadavek["priorita"], stav: r.stav as Pozadavek["stav"], prijato: r.prijato as string, poznamka: (r.poznamka as string | null) ?? null, githubUrl: (r.github_url as string | null) ?? null, roadmapa: (r.roadmapa as Pozadavek["roadmapa"]) ?? null, sloucenDo: (r.sloucen_do as string | null) ?? null, sloucenDuvod: (r.sloucen_duvod as string | null) ?? null, createdAt: r.created_at as string })),
    zdroje: ((z.data ?? []) as R[]).map((r) => ({ id: r.id as string, pozadavekId: r.pozadavek_id as string, serviceId: (r.service_id as string | null) ?? null, zakaznik: (r.zakaznik as string | null) ?? null, kanal: r.kanal as string, prijato: r.prijato as string, poznamka: (r.poznamka as string | null) ?? null, zruseno: !!r.zruseno_at })),
  };
}

export type Vysledek = { ok: true; id?: string } | { ok: false; zprava: string };
async function zapis(nazev: string, args: Record<string, unknown>): Promise<Vysledek> {
  if (jeDemo()) return { ok: false, zprava: "V ukázkovém režimu se nic nezapisuje." };
  const sb = klient();
  if (!sb) return { ok: false, zprava: "Chybí připojení k databázi." };
  try {
    const { data, error } = await sb.rpc(nazev, args);
    if (error) return { ok: false, zprava: CHYBI(error) ? "Na serveru chybí migrace proudu D." : (error.message ?? "Uložení selhalo.") };
    return { ok: true, id: typeof data === "string" ? data : undefined };
  } catch (e) {
    return { ok: false, zprava: e instanceof Error ? e.message : "Uložení selhalo." };
  }
}

export const novyKlic = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `k-${Date.now()}-${Math.random().toString(36).slice(2)}`);

export const ulozPozadavek = (id: string | null, data: Record<string, unknown>, klic: string | null) => zapis("rust_feedback_uloz", { p_id: id, p_data: data, p_klic: klic });
export const pridejZdroj = (a: { pozadavek: string; serviceId: string | null; zakaznik: string | null; kanal: string; prijato: string; poznamka: string | null; klic: string }) =>
  zapis("rust_feedback_zdroj", { p_pozadavek: a.pozadavek, p_service_id: a.serviceId, p_zakaznik: a.zakaznik, p_kanal: a.kanal, p_prijato: a.prijato, p_poznamka: a.poznamka, p_klic: a.klic });
export const zrusZdroj = (id: string, duvod: string) => zapis("rust_feedback_zdroj_zrus", { p_id: id, p_duvod: duvod });
export const sloucit = (id: string, doId: string, duvod: string | null) => zapis("rust_feedback_sloucit", { p_id: id, p_do: doId, p_duvod: duvod });
export const rozdelit = (id: string) => zapis("rust_feedback_rozdelit", { p_id: id });

// ── Oznámení ────────────────────────────────────────────────────────────────

export type OznameniOwner = {
  id: string; typ: string; nazev: string; text: string; odkaz: string | null; zobrazitOd: string; zobrazitDo: string;
  cil: CilOznameni; cilServisy: string[]; cilModul: string | null; stav: "koncept" | "zverejneno" | "stazeno";
  prijemcu: number | null; zverejnenoAt: string | null; stazenoAt: string | null; stazenoDuvod: string | null; createdAt: string;
};

export async function nactiOznameni(): Promise<OznameniOwner[]> {
  const d = await rpc<R[]>("rust_oznameni_seznam", {});
  return (d ?? []).map((r) => ({
    id: r.id as string, typ: r.typ as string, nazev: r.nazev as string, text: r.text as string, odkaz: (r.odkaz as string | null) ?? null,
    zobrazitOd: r.zobrazit_od as string, zobrazitDo: r.zobrazit_do as string, cil: r.cil as CilOznameni, cilServisy: (r.cil_servisy as string[]) ?? [],
    cilModul: (r.cil_modul as string | null) ?? null, stav: r.stav as OznameniOwner["stav"], prijemcu: (r.prijemcu as number | null) ?? null,
    zverejnenoAt: (r.zverejneno_at as string | null) ?? null, stazenoAt: (r.stazeno_at as string | null) ?? null, stazenoDuvod: (r.stazeno_duvod as string | null) ?? null, createdAt: r.created_at as string,
  }));
}

export async function nactiPrijemce(id: string): Promise<{ serviceId: string; nazev: string }[]> {
  const d = await rpc<R[]>("rust_oznameni_prijemci", { p_id: id });
  return (d ?? []).map((r) => ({ serviceId: r.service_id as string, nazev: (r.nazev as string) ?? "" }));
}

export const ulozOznameni = (id: string | null, data: Record<string, unknown>, klic: string | null) => zapis("rust_oznameni_uloz", { p_id: id, p_data: data, p_klic: klic });
export const zverejnitOznameni = (id: string, pocet: number) => zapis("rust_oznameni_zverejnit", { p_id: id, p_pocet: pocet, p_potvrzeni: "ZVEŘEJNIT" });
export const stahnoutOznameni = (id: string, duvod: string) => zapis("rust_oznameni_stahnout", { p_id: id, p_duvod: duvod });

// ── Hook s krátkou cache ────────────────────────────────────────────────────

const PLATNOST_MS = 5 * 60_000;
const cache = new Map<string, { kdy: number; data: unknown }>();

export type Nacteni<T> = { data: T | null; chyba: string | null; nenasazeno: boolean; nacitam: boolean; obnov: () => void };

/** Načte data pro klíč (null = zatím nenačítat); stejný klíč do 5 minut z paměti. */
export function useNacteni<T>(klic: string | null, nacti: () => Promise<T>): Nacteni<T> {
  const [stav, setStav] = useState<{ klic: string | null; data: T | null; chyba: string | null; nenasazeno: boolean }>({ klic: null, data: null, chyba: null, nenasazeno: false });
  const [verze, setVerze] = useState(0);
  useEffect(() => {
    if (!klic) return;
    let zije = true;
    const c = cache.get(klic);
    if (c && Date.now() - c.kdy < PLATNOST_MS && verze === 0) {
      queueMicrotask(() => { if (zije) setStav({ klic, data: c.data as T, chyba: null, nenasazeno: false }); });
      return () => { zije = false; };
    }
    nacti().then(
      (d) => { cache.set(klic, { kdy: Date.now(), data: d }); if (zije) setStav({ klic, data: d, chyba: null, nenasazeno: false }); },
      (e: unknown) => { if (zije) setStav({ klic, data: null, chyba: e instanceof Error ? e.message : "Načtení selhalo", nenasazeno: e instanceof Nenasazeno }); },
    );
    return () => { zije = false; };
    // nacti se mění s každým renderem; klíč nese vše podstatné.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [klic, verze]);
  const obnov = useCallback(() => { if (klic) cache.delete(klic); setVerze((v) => v + 1); }, [klic]);
  const aktualni = stav.klic === klic;
  return { data: aktualni ? stav.data : null, chyba: aktualni ? stav.chyba : null, nenasazeno: aktualni && stav.nenasazeno, nacitam: !!klic && !aktualni, obnov };
}

/** Stáhne text jako soubor (nic se neodesílá). */
export function stahni(nazev: string, obsah: string, typ: string): void {
  const url = URL.createObjectURL(new Blob([obsah], { type: typ }));
  const a = document.createElement("a");
  a.href = url; a.download = nazev;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
