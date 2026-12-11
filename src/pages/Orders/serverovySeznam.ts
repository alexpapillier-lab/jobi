/**
 * Serverové stránkování seznamu zakázek (docs/SERVEROVE_STRANKOVANI.md).
 *
 * Přepínač pro jednotlivý servis: tabulka `serverove_strankovani` (rezim),
 * mění ho JEN majitel aplikace v Owner panelu (RPC nastav_serverove_strankovani,
 * databáze zápis nikomu jinému nepustí):
 *   – žádný řádek / "vypnuto" → seznam se stahuje celý a filtruje v prohlížeči
 *     přesně jako dřív,
 *   – "stin"    → zobrazuje se dnešní seznam, server se jen dotazuje stejně
 *     a rozdíly se zalogují (bez osobních údajů),
 *   – "zapnuto" → stránka a počty se berou ze serveru.
 * Vypnutí se projeví hned (realtime) a nic se nezapisuje, takže vrácení
 * zpět je bez ztráty dat.
 *
 * Pravidla jsou na serveru kopií pravidlaSeznamu.ts – shodu hlídá test
 * parity (pravidlaSeznamu.parita.test.ts → supabase/tests/zakazky_seznam_parita.sql).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ClaimsSubGroup, GroupKey } from "./typy";
import { PRAH_TERMINU_DNI } from "../../lib/terminZakazky";

export type RezimStrankovani = "vypnuto" | "stin" | "zapnuto";

export function rezimZRadku(radek: unknown): RezimStrankovani {
  const v = (radek as { rezim?: unknown } | null)?.rezim;
  return v === "zapnuto" || v === "stin" ? v : "vypnuto";
}

/** Nejvíc řádků na jeden dotaz (stejný strop jako v SQL). */
export const MAX_NA_DOTAZ = 500;

export type DotazSeznamu = {
  serviceId: string;
  pobockaId: string | null;
  skupina: GroupKey;
  stav: string | null;
  hledani: string;
  /** Známé klíče stavů servisu (+ převedeno na zakázku). */
  znameStavy: string[];
  /** Stav, kterým se nahradí neznámý (fallbackKey). */
  nahradniStav: string;
  finalniStavy: string[];
  stavyKPrevzeti: string[];
  mojeId: string | null;
  filtrPresunu: boolean;
  /** Termín před touto hranicí se hlásí v záložce Termíny (místní půlnoc). */
  hraniceTerminu: Date;
  sReklamacemi: boolean;
  podskupinaReklamaci: ClaimsSubGroup;
  /**
   * Hlídání „Dlouho ve stavu“ ({stav: dni}, dlouhoProServer); null = vypnuté.
   * Posílá se jen vyplněné – stará databáze bez parametru p_dlouho tak
   * funguje dál, dokud se filtr nepoužije.
   */
  hlidaniDlouho?: Record<string, number> | null;
  /** Filtr „Dlouho ve stavu“ zapnutý: stránka jen se zakázkami po limitu. */
  jenDlouho?: boolean;
  /**
   * Další filtry (dalsiFiltry.ts → filtryProServer). Posílá se jen vyplněné,
   * jinak dotaz beze změny i proti databázi bez parametru p_filtry.
   */
  filtry?: Record<string, unknown> | null;
};

export type RadekStranky = { typ: "ticket" | "claim"; id: string; radek: Record<string, unknown> };
export type StrankaSeznamu = { polozky: RadekStranky[]; celkem: number };
export type PoctySeznamu = {
  all: number;
  active: number;
  final: number;
  moje: number;
  presun: number;
  termin: number;
  reklamace: number;
  stavy: Record<string, number>;
  /** Zakázky po limitu stavu ve zvolené záložce a stavu; null = hlídání vypnuté. */
  dlouho: number | null;
};

/**
 * Hranice záložky Termíny: začátek dne `ted + PRAH + 1` v místním čase.
 * Termín před ní je „po termínu“, „dnes“ nebo „blíží se“ (stavTerminu).
 */
export function hraniceTerminu(ted: Date): Date {
  return new Date(ted.getFullYear(), ted.getMonth(), ted.getDate() + PRAH_TERMINU_DNI + 1);
}

function spolecne(d: DotazSeznamu) {
  return {
    p_service: d.serviceId,
    p_pobocka: d.pobockaId,
    p_skupina: d.skupina,
    p_stav: d.stav,
    p_hledani: d.hledani,
    p_znama: d.znameStavy,
    p_nahradni: d.nahradniStav,
    p_finalni: d.finalniStavy,
    p_k_prevzeti: d.stavyKPrevzeti,
    p_moje: d.mojeId,
    p_filtr_presunu: d.filtrPresunu,
    p_hranice_terminu: d.hraniceTerminu.toISOString(),
    p_s_reklamacemi: d.sReklamacemi,
  };
}

type Klient = Pick<SupabaseClient, "rpc">;

export async function nactiStranku(klient: Klient, d: DotazSeznamu, offset: number, limit: number): Promise<StrankaSeznamu> {
  const zavolej = async (o: number, l: number) => {
    const { data, error } = await (klient.rpc as any)("zakazky_seznam", {
      ...spolecne(d),
      p_reklamace_podskupina: d.podskupinaReklamaci,
      p_offset: o,
      p_limit: l,
      ...(d.jenDlouho && d.hlidaniDlouho ? { p_dlouho: d.hlidaniDlouho } : {}),
      ...(d.filtry ? { p_filtry: d.filtry } : {}),
    });
    if (error) throw error;
    return (data ?? []) as { typ: "ticket" | "claim"; id: string; radek: Record<string, unknown>; celkem: number }[];
  };
  const radky = await zavolej(offset, limit);
  if (radky.length > 0) {
    return { polozky: radky.map(({ typ, id, radek }) => ({ typ, id, radek })), celkem: Number(radky[0].celkem) };
  }
  // Prázdná stránka za koncem seznamu (např. po smazání) nenese celkový počet.
  if (offset > 0) {
    const prvni = await zavolej(0, 1);
    return { polozky: [], celkem: prvni.length > 0 ? Number(prvni[0].celkem) : 0 };
  }
  return { polozky: [], celkem: 0 };
}

/** Celý seznam po dávkách – pro režimy bez stránkování (vše na jedné stránce, podle stavů). */
export async function nactiVse(klient: Klient, d: DotazSeznamu, jeAktualni: () => boolean): Promise<StrankaSeznamu> {
  const polozky: RadekStranky[] = [];
  let celkem = 0;
  for (let offset = 0; ; offset += MAX_NA_DOTAZ) {
    const s = await nactiStranku(klient, d, offset, MAX_NA_DOTAZ);
    if (!jeAktualni()) return { polozky, celkem };
    polozky.push(...s.polozky);
    celkem = s.celkem;
    if (s.polozky.length < MAX_NA_DOTAZ || polozky.length >= celkem) break;
  }
  return { polozky, celkem };
}

export async function nactiPocty(klient: Klient, d: DotazSeznamu): Promise<PoctySeznamu> {
  const { data, error } = await (klient.rpc as any)("zakazky_pocty", {
    ...spolecne(d),
    ...(d.hlidaniDlouho ? { p_dlouho: d.hlidaniDlouho } : {}),
  });
  if (error) throw error;
  const p = (data ?? {}) as Partial<PoctySeznamu>;
  return {
    all: Number(p.all ?? 0),
    active: Number(p.active ?? 0),
    final: Number(p.final ?? 0),
    moje: Number(p.moje ?? 0),
    presun: Number(p.presun ?? 0),
    termin: Number(p.termin ?? 0),
    reklamace: Number(p.reklamace ?? 0),
    stavy: (p.stavy ?? {}) as Record<string, number>,
    dlouho: d.hlidaniDlouho ? Number(p.dlouho ?? 0) : null,
  };
}

/**
 * Stínové porovnání: co z výsledků smí do logu. Jen počty, pořadí jako
 * index první neshody a technické klíče (záložka, klíč stavu) – žádný text
 * hledání, jména, telefony ani id zakázek.
 */
export function rozdilStinu(o: {
  klientIds: string[];
  serverIds: string[];
  klientCelkem: number;
  serverCelkem: number;
  klientPocty: Record<string, number>;
  serverPocty: Record<string, number>;
}): Record<string, string | number> | null {
  const rozdil: Record<string, string | number> = {};
  if (o.klientCelkem !== o.serverCelkem) {
    rozdil.celkem_klient = o.klientCelkem;
    rozdil.celkem_server = o.serverCelkem;
  }
  const delka = Math.max(o.klientIds.length, o.serverIds.length);
  for (let i = 0; i < delka; i++) {
    if (o.klientIds[i] !== o.serverIds[i]) {
      rozdil.prvni_neshoda_na_radku = i;
      rozdil.radku_klient = o.klientIds.length;
      rozdil.radku_server = o.serverIds.length;
      break;
    }
  }
  const pocty = Array.from(new Set([...Object.keys(o.klientPocty), ...Object.keys(o.serverPocty)])).sort();
  const lisici = pocty.filter((k) => (o.klientPocty[k] ?? 0) !== (o.serverPocty[k] ?? 0));
  if (lisici.length > 0) rozdil.pocty_lisi = lisici.map((k) => `${k}:${o.klientPocty[k] ?? 0}/${o.serverPocty[k] ?? 0}`).join(",").slice(0, 400);
  return Object.keys(rozdil).length > 0 ? rozdil : null;
}
