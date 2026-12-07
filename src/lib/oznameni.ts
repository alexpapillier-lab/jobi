/**
 * Oznámení od Jobi (novinky, údržby, významné změny) pro členy servisů.
 *
 * ZATÍM NEZAPOJENO do aplikace – zapojení komponenty `OznameniZakaznikum`
 * je samostatný krok se schválením. Čte přes RPC oznameni_pro_servis: jen
 * zveřejněná oznámení v období zobrazení, jejichž zmrazení příjemci zahrnují
 * právě otevřený servis, a jen veřejné sloupce (bez cílení).
 * Zavření si pamatuje prohlížeč (localStorage), nic se neposílá zpět.
 */
import { supabase } from "./supabaseClient";

export type OznameniProClena = {
  id: string;
  typ: "novinka" | "udrzba" | "zmena" | string;
  nazev: string;
  text: string;
  odkaz: string | null;
  zobrazitOd: string;
  zobrazitDo: string;
};

export const KLIC_ZAVRENYCH = "jobi.oznameni.zavrena";
const MAX_ZAPAMATOVANYCH = 200;

/** Co se má právě ukázat: v období, nezavřené, nejnovější začátek první, bez nebezpečných odkazů. */
export function aktualniOznameni(seznam: readonly OznameniProClena[], ted: Date, zavrena: ReadonlySet<string>): OznameniProClena[] {
  const t = ted.getTime();
  return seznam
    .filter((o) => !zavrena.has(o.id) && new Date(o.zobrazitOd).getTime() <= t && t < new Date(o.zobrazitDo).getTime())
    .map((o) => ({ ...o, odkaz: o.odkaz && /^https:\/\/\S+$/.test(o.odkaz) ? o.odkaz : null }))
    .sort((a, b) => (a.typ === "udrzba" ? -1 : 0) - (b.typ === "udrzba" ? -1 : 0) || b.zobrazitOd.localeCompare(a.zobrazitOd));
}

/** Seznam zavřených z uložené hodnoty (poškozená hodnota = nic zavřeného). */
export function zavrenaZUloziste(raw: string | null): Set<string> {
  if (!raw) return new Set();
  try {
    const x: unknown = JSON.parse(raw);
    return new Set(Array.isArray(x) ? x.filter((v): v is string => typeof v === "string") : []);
  } catch {
    return new Set();
  }
}

/** Nová hodnota pro uložení po zavření (nejnovější na konci, nejvýš 200 id). */
export function pridejZavrene(raw: string | null, id: string): string {
  const s = [...zavrenaZUloziste(raw)].filter((x) => x !== id);
  s.push(id);
  return JSON.stringify(s.slice(-MAX_ZAPAMATOVANYCH));
}

export function nactiZavrena(): Set<string> {
  try { return zavrenaZUloziste(localStorage.getItem(KLIC_ZAVRENYCH)); } catch { return new Set(); }
}

export function zavritOznameni(id: string): void {
  try { localStorage.setItem(KLIC_ZAVRENYCH, pridejZavrene(localStorage.getItem(KLIC_ZAVRENYCH), id)); } catch { /* soukromý režim – jen do zavření okna */ }
}

type Radek = { id: string; typ: string; nazev: string; text: string; odkaz: string | null; zobrazit_od: string; zobrazit_do: string };

/**
 * Zveřejněná oznámení pro právě otevřený servis (RPC oznameni_pro_servis):
 * člen více servisů vidí oznámení jen v tom servisu, kterému bylo určeno.
 * Chyba nebo chybějící funkce = žádná oznámení.
 */
export async function nactiOznameniProClena(serviceId: string | null): Promise<OznameniProClena[]> {
  if (!supabase || !serviceId) return [];
  const { data, error } = await (supabase as unknown as { rpc: (n: string, a: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }> })
    .rpc("oznameni_pro_servis", { p_service_id: serviceId });
  if (error || !Array.isArray(data)) return [];
  return (data as Radek[]).map((r) => ({ id: r.id, typ: r.typ, nazev: r.nazev, text: r.text, odkaz: r.odkaz, zobrazitOd: r.zobrazit_od, zobrazitDo: r.zobrazit_do }));
}
