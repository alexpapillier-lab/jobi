/**
 * API klíče Supabase pro edge funkce.
 *
 * Supabase přechází ze starých JWT klíčů (`anon`, `service_role`) na nové
 * (`sb_publishable_…`, `sb_secret_…`). Platforma vkládá do každé funkce obě
 * sady: nové jako JSON slovníky `SUPABASE_PUBLISHABLE_KEYS` a
 * `SUPABASE_SECRET_KEYS` (klíč slovníku = název klíče v dashboardu, u nás
 * „default“), staré jako `SUPABASE_ANON_KEY` a `SUPABASE_SERVICE_ROLE_KEY`.
 *
 * Funkce berou nový klíč, a jen když chybí (starší lokální CLI, obnova do
 * projektu bez nových klíčů), sáhnou po starém. Po vypnutí starých klíčů
 * v dashboardu tak nic nepřestane fungovat a uniklý `service_role` klíč
 * přestane platit. Postup přechodu popisuje PR „Přechod na nové API klíče Supabase“.
 *
 * Když funkce jede na starém klíči, jednou za běh izolátu to zapíše do logu
 * („[klice] legacy …“, bez hodnoty klíče). Podle toho se před vypnutím
 * starých klíčů ověří, že už je nikdo nepotřebuje.
 */

export type Zdroj = "novy" | "legacy" | "chybi";
export type VybranyKlic = { klic: string | undefined; zdroj: Zdroj };

type CtiEnv = (nazev: string) => string | undefined;

/** Název klíče v dashboardu, který funkce používají. */
export const NAZEV_KLICE = "default";

/** Hodnota ze slovníku `{"default": "sb_…"}`; poškozený JSON = nic. */
export function zeSlovniku(json: string | undefined, nazev = NAZEV_KLICE): string | undefined {
  if (!json) return undefined;
  try {
    const d = JSON.parse(json) as unknown;
    if (!d || typeof d !== "object" || Array.isArray(d)) return undefined;
    const slovnik = d as Record<string, unknown>;
    const v = slovnik[nazev];
    return typeof v === "string" && v.trim() ? v.trim() : undefined;
  } catch {
    return undefined;
  }
}

/** Čistá logika výběru (testuje se bez Deno). */
export function vyberKlic(druh: "verejny" | "tajny", cti: CtiEnv): VybranyKlic {
  const novy = zeSlovniku(cti(druh === "verejny" ? "SUPABASE_PUBLISHABLE_KEYS" : "SUPABASE_SECRET_KEYS"));
  if (novy) return { klic: novy, zdroj: "novy" };
  const stary = cti(druh === "verejny" ? "SUPABASE_ANON_KEY" : "SUPABASE_SERVICE_ROLE_KEY")?.trim();
  if (stary) return { klic: stary, zdroj: "legacy" };
  return { klic: undefined, zdroj: "chybi" };
}

const ohlaseno = new Set<string>();

function ctiDeno(nazev: string): string | undefined {
  const deno = (globalThis as { Deno?: { env: { get(n: string): string | undefined } } }).Deno;
  return deno?.env.get(nazev);
}

function klic(druh: "verejny" | "tajny"): string | undefined {
  const v = vyberKlic(druh, ctiDeno);
  if (v.zdroj !== "novy" && !ohlaseno.has(druh)) {
    ohlaseno.add(druh);
    const co = druh === "verejny" ? "publishable (SUPABASE_PUBLISHABLE_KEYS)" : "secret (SUPABASE_SECRET_KEYS)";
    console.warn(v.zdroj === "legacy" ? `[klice] legacy: chybí nový ${co}, funkce jede na starém JWT klíči` : `[klice] chybí: ani nový ${co}, ani starý klíč`);
  }
  return v.klic;
}

/**
 * Veřejný klíč (publishable, dřív anon). Pro klienta jménem přihlášeného
 * uživatele – práva hlídá RLS podle JWT v hlavičce Authorization.
 */
export function verejnyKlic(): string | undefined {
  return klic("verejny");
}

/**
 * Tajný klíč (secret, dřív service_role). Obchází RLS – jen po ověření
 * oprávnění v kódu funkce. Nikdy ho nevracej v odpovědi ani nelogguj.
 */
export function tajnyKlic(): string | undefined {
  return klic("tajny");
}
