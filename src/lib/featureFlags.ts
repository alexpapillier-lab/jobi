/**
 * Feature flags – čtečka pro běžnou aplikaci (Owner 2.0, proud C, bod 15).
 *
 * ZATÍM NENÍ ZAPOJENÁ do aplikace servisů. Až se zapojí, platí:
 *   - Flag jen ZPŘÍSTUPŇUJE novou funkci; výchozí stav je vypnuto a vypnutý flag
 *     znamená dosavadní chování. Nic bezpečnostního ani účetního se flagem nevypíná.
 *   - Efektivní dostupnost = flag AND nárok. Flag nikdy neobchází placený modul:
 *     `jeDostupne` vyžaduje platný nárok, pokud ho flag nebo volající uvádí, a server
 *     (feature_flagy_servisu) flag s `vyzaduje_modul` bez nároku vůbec nevrátí.
 *   - Flag neobchází RLS: o datech rozhoduje databáze, flag řídí jen zobrazení.
 *   - Když čtení selže nebo funkce na serveru není, všechno je vypnuté (fail closed).
 *
 * Pravidla vyhodnocení (stejná jako SQL `_flag_zapnuty`) jsou ve `vyhodnotFlag`,
 * aby je šlo otestovat a ukázat v Owneru náhled „komu se flag zapne“.
 */
import { supabase } from "./supabaseClient";

export type StavFlagu = "vypnuto" | "interni" | "beta" | "vybrane" | "vsichni";
export type SkupinaServisu = "interni" | "beta";

export type DefiniceFlagu = {
  klic: string;
  stav: StavFlagu;
  zavislosti: readonly string[];
  vyzadujeModul: string | null;
  /** Servisy pro stav „vybrané“. */
  vybrane: readonly string[];
};

export type KontextServisu = {
  serviceId: string;
  skupina: SkupinaServisu | null;
  /** Moduly s platným nárokem (aktivní a neprošlé). */
  naroky: ReadonlySet<string>;
};

const MAX_HLOUBKA = 5;

/** Je flag pro servis zapnutý? Cyklus nebo neznámá závislost = vypnuto. */
export function vyhodnotFlag(klic: string, flagy: ReadonlyMap<string, DefiniceFlagu>, s: KontextServisu, hloubka = 0): boolean {
  if (hloubka > MAX_HLOUBKA) return false;
  const f = flagy.get(klic);
  if (!f || f.stav === "vypnuto") return false;
  const vRozsahu =
    f.stav === "vsichni" ? true
      : f.stav === "beta" ? s.skupina === "interni" || s.skupina === "beta"
        : f.stav === "interni" ? s.skupina === "interni"
          : f.stav === "vybrane" ? s.skupina === "interni" || f.vybrane.includes(s.serviceId)
            : false;
  if (!vRozsahu) return false;
  if (f.vyzadujeModul && !s.naroky.has(f.vyzadujeModul)) return false;
  return f.zavislosti.every((d) => vyhodnotFlag(d, flagy, s, hloubka + 1));
}

/** Efektivní dostupnost funkce: flag zapnutý AND (pokud je modul placený) platný nárok. */
export function jeDostupne(klic: string, zapnute: ReadonlySet<string>, modul?: string | null, naroky?: ReadonlySet<string>): boolean {
  if (!zapnute.has(klic)) return false;
  if (modul) return !!naroky?.has(modul);
  return true;
}

// ── Čtení ze serveru ─────────────────────────────────────────────────────────

const PLATNOST_MS = 5 * 60_000;
const mezipamet = new Map<string, { kdy: number; flagy: ReadonlySet<string> }>();
const PRAZDNE: ReadonlySet<string> = new Set();

type Rpc = (nazev: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>;

/**
 * Klíče flagů zapnutých pro servis (nejvýš jednou za 5 minut na servis).
 * Chyba, nepřihlášený uživatel nebo chybějící funkce = prázdná množina.
 */
export async function nactiFlagy(serviceId: string, rpc?: Rpc): Promise<ReadonlySet<string>> {
  if (!serviceId) return PRAZDNE;
  const m = mezipamet.get(serviceId);
  if (m && Date.now() - m.kdy < PLATNOST_MS) return m.flagy;
  const volani: Rpc | null = rpc ?? (supabase ? (n, a) => (supabase as unknown as { rpc: Rpc }).rpc(n, a) : null);
  if (!volani) return PRAZDNE;
  try {
    const { data, error } = await volani("feature_flagy_servisu", { p_service_id: serviceId });
    const flagy: ReadonlySet<string> = error || !Array.isArray(data) ? PRAZDNE : new Set(data.filter((x): x is string => typeof x === "string"));
    mezipamet.set(serviceId, { kdy: Date.now(), flagy });
    return flagy;
  } catch {
    return PRAZDNE;
  }
}

/** Pro testy a odhlášení: zapomene načtené flagy. */
export function zapomenFlagy(): void {
  mezipamet.clear();
}
