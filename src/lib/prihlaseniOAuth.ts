/**
 * Přihlášení přes Google a Apple (OAuth v Supabase Auth) – společná logika.
 *
 * Tok na webu (appjobi.com/servis, servisadmin): `signInWithOAuth` pošle
 * prohlížeč na `…supabase.co/auth/v1/authorize?provider=google`, odtud na
 * Google a zpátky přes callback Supabase do aplikace s jednorázovým kódem
 * `?code=…` (PKCE). Klient (detectSessionInUrl) kód vymění za relaci.
 *
 * Tok v aplikaci (Tauri): přihlášení se otevře v systémovém prohlížeči
 * (`skipBrowserRedirect` + plugin-opener) a Supabase se vrátí odkazem
 * `jobi://prihlaseni?code=…`. Aplikace ho dostane přes plugin deep-link
 * (src-tauri: tauri-plugin-deep-link) a kód vymění sama – ověřovač PKCE
 * zůstal v jejím úložišti, takže kód ukradený z prohlížeče jinde nefunguje.
 *
 * Co se přihlášením přes Google NEMĚNÍ:
 *  - Dvoufázové ověření: OAuth dá relaci aal1. Kdo má ověřovací aplikaci,
 *    musí zadat kód (AuthProvider → `cekaNaKod`), server bez aal2 odmítá
 *    data (public._mfa_splneno, edge _shared/pristup.ts).
 *  - Pozvánky: kód pozvánky leží v localStorage (lib/pendingInvite) a
 *    přesměrování přežije. App ho po přihlášení předá `invite-accept`,
 *    které kontroluje, že pozvánka patří e-mailu přihlášeného účtu.
 */
import { supabase, supabaseAnonKey, supabaseFetch, supabaseUrl } from "./supabaseClient";
import { adresaAplikace } from "./overeniEmailu";
import { isDesktop } from "./platform";
import { ohlasChybuOAuth, textChybyOAuth } from "./chybaOAuth";
import { tr } from "../i18n/preklad";

export type Poskytovatel = "apple" | "google";

/** Kam se Supabase vrací v aplikaci Tauri. Musí být v Supabase → Redirect URLs. */
export const NAVRAT_TAURI = "jobi://prihlaseni";

let nastaveni: Promise<Partial<Record<string, boolean>>> | null = null;

/** Které poskytovatele má Supabase Auth zapnuté (`/auth/v1/settings`, jednou za načtení). */
function zapnutiPoskytovatelu(): Promise<Partial<Record<string, boolean>>> {
  if (!supabaseUrl || !supabaseAnonKey) return Promise.resolve({});
  nastaveni ??= supabaseFetch(`${supabaseUrl}/auth/v1/settings`, { headers: { apikey: supabaseAnonKey }, credentials: "omit" })
    .then((r) => (r.ok ? r.json() : null))
    .then((j: { external?: Partial<Record<string, boolean>> } | null) => j?.external ?? {})
    .catch(() => ({}));
  return nastaveni;
}

/** Je poskytovatel v Supabase zapnutý? Dokud ho majitel nezapne, tlačítko se neukáže. */
export async function poskytovatelZapnuty(p: Poskytovatel): Promise<boolean> {
  return (await zapnutiPoskytovatelu())[p] === true;
}

/** Kam se po přihlášení vrátit: web → kořen aplikace (na appjobi.com /servis/), Tauri → jobi://prihlaseni. */
export function adresaNavratuOAuth(desktop: boolean = isDesktop()): string {
  return desktop ? NAVRAT_TAURI : adresaAplikace();
}

export type NavratOAuth = { kod: string } | { chyba: string } | null;

/**
 * Rozebere odkaz `jobi://prihlaseni?code=…` (nebo s chybou). Jiné odkazy
 * (jiné schéma, jiná cesta) vrací `null` – aplikace je nezpracuje.
 */
export function rozeberNavratTauri(odkaz: string): NavratOAuth {
  let url: URL;
  try {
    url = new URL(odkaz);
  } catch {
    return null;
  }
  // jobi://prihlaseni → host „prihlaseni“; jobi:/prihlaseni → cesta „/prihlaseni“.
  const cil = (url.host || url.pathname.replace(/^\/+/, "")).replace(/\/+$/, "");
  if (url.protocol !== "jobi:" || cil !== "prihlaseni") return null;
  const hash = new URLSearchParams(url.hash.replace(/^#/, ""));
  const hodnota = (k: string) => url.searchParams.get(k) ?? hash.get(k);
  const chyba = hodnota("error");
  const kodChyby = hodnota("error_code");
  if (chyba || kodChyby) return { chyba: textChybyOAuth(kodChyby ?? chyba, hodnota("error_description")) };
  const kod = (hodnota("code") ?? "").trim();
  return /^[A-Za-z0-9_-]{8,256}$/.test(kod) ? { kod } : null;
}

/* ---------- spuštění ---------- */

/**
 * Spustí přihlášení (nebo propojení přihlášeného účtu) přes poskytovatele.
 * Web: prohlížeč odejde na Supabase → Google. Tauri: otevře systémový
 * prohlížeč, návrat přijde odkazem jobi://prihlaseni. Vrací chybu nebo null.
 */
export async function spustOAuth(p: Poskytovatel, { propojit = false }: { propojit?: boolean } = {}): Promise<string | null> {
  if (!supabase) return tr("Přihlášení teď není dostupné.");
  const desktop = isDesktop();
  const options = {
    redirectTo: adresaNavratuOAuth(desktop),
    skipBrowserRedirect: desktop,
    ...(p === "apple" ? { scopes: "name email" } : {}),
  };
  const { data, error } = propojit
    ? await supabase.auth.linkIdentity({ provider: p, options })
    : await supabase.auth.signInWithOAuth({ provider: p, options });
  if (error) {
    if (propojit && /manual.*link.*disabled|linking.*disabled/i.test(error.message)) return tr("Propojení účtů zatím není zapnuté. Napište nám na info@appjobi.com.");
    return tr("Přihlášení se nepodařilo spustit. Zkuste to znovu nebo se přihlaste e-mailem.");
  }
  if (desktop) {
    const url = data?.url;
    if (!url) return tr("Přihlášení se nepodařilo spustit. Zkuste to znovu nebo se přihlaste e-mailem.");
    try {
      const { openUrl } = await import("@tauri-apps/plugin-opener");
      await openUrl(url);
    } catch {
      return tr("Prohlížeč se nepodařilo otevřít. Zkuste to znovu nebo se přihlaste e-mailem.");
    }
  }
  return null;
}

/* ---------- návrat v aplikaci Tauri ---------- */

const zpracovaneKody = new Set<string>();

/** Zpracuje odkazy z deep linku: kód vymění za relaci, chybu ukáže na přihlášení. */
export async function zpracujOdkazyTauri(odkazy: readonly string[]): Promise<void> {
  for (const odkaz of odkazy) {
    const navrat = rozeberNavratTauri(odkaz);
    if (!navrat) continue;
    if ("chyba" in navrat) {
      ohlasChybuOAuth(navrat.chyba);
      continue;
    }
    // get_current vrací pořád poslední odkaz – tentýž kód se nesmí měnit dvakrát.
    if (zpracovaneKody.has(navrat.kod)) continue;
    zpracovaneKody.add(navrat.kod);
    if (!supabase) continue;
    const { error } = await supabase.auth.exchangeCodeForSession(navrat.kod);
    if (error) ohlasChybuOAuth(textChybyOAuth((error as { code?: string }).code ?? null, error.message));
  }
}

/**
 * Tauri: poslouchá odkazy jobi://prihlaseni. Odkaz, kterým se aplikace
 * spustila (byla zavřená), vrátí `get_current`; další chodí událostí.
 * Na webu nedělá nic.
 */
export function poslouchejNavratTauri(): () => void {
  if (!isDesktop()) return () => {};
  let konec: (() => void) | null = null;
  let zruseno = false;
  void (async () => {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const { listen } = await import("@tauri-apps/api/event");
      const odhlasit = await listen<string[]>("deep-link://new-url", (e) => void zpracujOdkazyTauri(e.payload ?? []));
      if (zruseno) odhlasit();
      else konec = odhlasit;
      const aktualni = await invoke<string[] | null>("plugin:deep-link|get_current");
      if (aktualni?.length) await zpracujOdkazyTauri(aktualni);
    } catch {
      /* bez pluginu deep-link (např. testy) se návrat jen nezpracuje */
    }
  })();
  return () => {
    zruseno = true;
    konec?.();
  };
}
