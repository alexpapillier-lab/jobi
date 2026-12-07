/**
 * Čtení dat pro analytiku Owneru přímo z tabulek (jen čtení, přes RLS –
 * majitel Jobi je skrytým členem každého servisu).
 *
 * Dvě zásady, kvůli kterým tenhle modul vznikl:
 *
 * 1. Žádné tiché ořezávání. PostgREST vrací nejvýš 1000 řádků na dotaz
 *    (`max_rows`), takže `limit(5000)` ve skutečnosti vracel 1000 a výsledek
 *    vypadal úplně. Tady se čte po stránkách až do konce; když by čtení
 *    přesáhlo rozpočet, výsledek se označí `uplne: false` a volající ho
 *    nesmí ukázat jako číslo (je to „nedostupné“, ne dolní odhad).
 * 2. Počty bez přenosu řádků. `count: "exact"` s `head: true` vrátí jen
 *    hlavičku s počtem – žádný obsah zakázek ani zpráv neopustí databázi.
 */
import { bezAgregaci } from "../vyvojMereni";
import { supabase } from "../../lib/supabaseClient";

/** Strop PostgREST na jeden dotaz (supabase/config.toml → max_rows). */
export const STRANKA = 1000;

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- tabulky mimo generované typy
type Dotaz = any;

export type Filtr = readonly [sloupec: string, op: "eq" | "neq" | "is" | "not.is" | "gt" | "gte" | "lt", hodnota: string | number | boolean | null];

export function klient(): Dotaz | null {
  return supabase as Dotaz;
}

function pouzijFiltry(q: Dotaz, filtry: readonly Filtr[] = []): Dotaz {
  for (const [s, op, v] of filtry) {
    if (op === "not.is") q = q.not(s, "is", v);
    else q = q[op](s, v);
  }
  return q;
}

export type Pocet = { pocet: number; posledni: string | null } | { chyba: string };

/**
 * Počet řádků v období a čas posledního řádku – jedním dotazem (počet z hlavičky,
 * jeden nejnovější řádek jako tělo). Když v období nic není, druhý dotaz zjistí
 * poslední výskyt kdykoli dřív, aby „naposledy“ nebylo prázdné jen kvůli období.
 */
export async function spocitej(o: {
  tabulka: string;
  cas: string;
  servis?: { sloupec: string; id: string };
  od?: Date;
  filtry?: readonly Filtr[];
  /** Vnořený filtr přes cizí klíč (např. SMS → konverzace → servis). */
  pres?: { vazba: string; sloupec: string; id: string };
}): Promise<Pocet> {
  const sb = klient();
  if (!sb) return { chyba: "Chybí připojení k databázi" };
  const vyber = o.pres ? `${o.cas}, ${o.pres.vazba}!inner(${o.pres.sloupec})` : o.cas;
  const zaklad = () => {
    let q = sb.from(o.tabulka).select(vyber, { count: "exact" });
    if (o.servis) q = q.eq(o.servis.sloupec, o.servis.id);
    if (o.pres) q = q.eq(`${o.pres.vazba}.${o.pres.sloupec}`, o.pres.id);
    q = pouzijFiltry(q, o.filtry);
    return q;
  };
  let q = zaklad().not(o.cas, "is", null);
  if (o.od) q = q.gte(o.cas, o.od.toISOString());
  const { data, error, count } = await q.order(o.cas, { ascending: false }).limit(1);
  if (error) return { chyba: error.message ?? "Dotaz selhal" };
  let posledni: string | null = (data?.[0]?.[o.cas] as string | undefined) ?? null;
  if (!posledni && o.od) {
    const r = await zaklad().not(o.cas, "is", null).order(o.cas, { ascending: false }).limit(1);
    if (!r.error) posledni = (r.data?.[0]?.[o.cas] as string | undefined) ?? null;
  }
  return { pocet: count ?? 0, posledni };
}

export type Radky<T> = { radky: T[]; uplne: boolean; chyba?: string; dotazu: number };

/**
 * Přečte všechny řádky po stránkách. Řadí se podle času a id (nebo podle
 * `razeni`), aby se stránky nepřekrývaly. Rozpočet chrání prohlížeč
 * i databázi: když se do něj čtení nevejde, vrátí `uplne: false` a volající
 * data zahodí jako nedostupná.
 */
export async function nactiVse<T>(o: {
  tabulka: string;
  sloupce: string;
  cas?: string;
  od?: Date;
  filtry?: readonly Filtr[];
  /** Sloupce řazení (sestupně); výchozí [cas, "id"]. */
  razeni?: readonly string[];
  rozpocet: number;
}): Promise<Radky<T>> {
  const sb = klient();
  if (!sb) return { radky: [], uplne: false, chyba: "Chybí připojení k databázi", dotazu: 0 };
  const razeni = o.razeni ?? [o.cas ?? "id", "id"];
  const radky: T[] = [];
  let dotazu = 0;
  for (let od = 0; od < o.rozpocet; od += STRANKA) {
    let q = sb.from(o.tabulka).select(o.sloupce);
    if (o.cas && o.od) q = q.gte(o.cas, o.od.toISOString());
    q = pouzijFiltry(q, o.filtry);
    for (const r of razeni) q = q.order(r, { ascending: false });
    const { data, error } = await q.range(od, od + STRANKA - 1);
    dotazu++;
    if (error) return { radky: [], uplne: false, chyba: error.message ?? "Dotaz selhal", dotazu };
    radky.push(...((data ?? []) as T[]));
    if ((data ?? []).length < STRANKA) return { radky, uplne: true, dotazu };
  }
  return { radky, uplne: false, dotazu };
}

/** Filtry, bez kterých se zakázky nepočítají: ukázkové a smazané nejsou práce servisu. */
export const ZAKAZKY_SKUTECNE: readonly Filtr[] = [["ukazka", "eq", false], ["deleted_at", "is", null]];

/**
 * Volání serverové agregace (supabase/migrations/…_owner_agregace.sql).
 * `chybi` = funkce na serveru ještě není (migrace nenasazená) → volající se
 * vrátí ke čtení z prohlížeče. Jiná chyba je skutečná chyba.
 */
export type VysledekAgregace<T> = { data: T } | { chybi: true } | { chyba: string };

const nenasazene = new Set<string>();

export async function agregace<T>(nazev: string, args: Record<string, unknown>): Promise<VysledekAgregace<T>> {
  const sb = klient();
  if (!sb || nenasazene.has(nazev) || bezAgregaci()) return { chybi: true };
  try {
    const { data, error } = await sb.rpc(nazev, args);
    if (!error) return { data: data as T };
    // PGRST202 = funkce v API neexistuje (migrace ještě není na serveru).
    if (error.code === "PGRST202" || error.code === "42883") { nenasazene.add(nazev); return { chybi: true }; }
    return { chyba: error.message ?? "Agregace selhala" };
  } catch (e) {
    return { chyba: e instanceof Error ? e.message : "Agregace selhala" };
  }
}
