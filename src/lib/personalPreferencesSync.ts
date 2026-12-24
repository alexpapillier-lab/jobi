/**
 * Sdílení osobních voleb napříč zařízeními a platformami.
 *
 * Do teď žily jen v localStorage – tedy zvlášť pro každé zařízení, ne pro
 * uživatele. Kdo si na desktopu zapnul výrazné zvýraznění stavu zakázek
 * nebo si vybral barvu loga, na webu to neměl.
 *
 * Řešení se schválně nenapojuje na jednotlivá místa, která dnes ukládají
 * (Settings.tsx má vlastní `saveUIConfig`, volané na patnácti místech).
 * Místo toho poslouchá stejné události, které se po každém uložení už
 * dneska posílají (`jobsheet:ui-updated`, `jobsheet:logo-preset-changed`)
 * – ty samé, na které reaguje App.tsx a Sidebar/AppLogo. Sync tak funguje
 * bez zásahu do existujících míst, která do localStorage zapisují.
 *
 * Server je zdroj pravdy jen při přihlášení/otevření appky (pull). Zápisy
 * za běhu jdou vždy z klienta ven (push) – nikdy ne obráceně, aby si
 * otevřená appka sama neplezla do rozdělané změny, kterou uživatel právě
 * dělá. Souběh dvou zařízení otevřených zároveň řeší merge v databázi
 * (viz merge_user_preferences), ne nic tady.
 */
import { supabase } from "./supabaseClient";
import { STORAGE_KEYS } from "../constants/storageKeys";
import { SHORTCUTS_CHANGED_EVENT } from "./keyboardShortcuts";
import { THEME_PREFERENCE_STORAGE_KEY } from "../theme/ThemeProvider";
import { KLIC_PORADI_ZAKAZEK, UDALOST_PORADI_ZAKAZEK } from "./poradiZakazek";
import { prihlasenyUzivatel } from "./prihlasenyUzivatel";
import { KLIC_VOLBY_VZHLEDU } from "../theme/novyVzhled";

/** Klíče v localStorage, které se sdílí. Přidat další stačí sem. */
const SYNCED_KEYS = [
  STORAGE_KEYS.UI_SETTINGS,
  STORAGE_KEYS.LOGO_PRESET,
  STORAGE_KEYS.THEME,
  // Volba „podle systému“ – přeložené ID je v THEME, tohle nese, že se má
  // překládat podle OS. Bez toho by druhé zařízení dostalo jen pevný motiv.
  THEME_PREFERENCE_STORAGE_KEY,
  STORAGE_KEYS.INVENTORY_DISPLAY_MODE,
  STORAGE_KEYS.KEYBOARD_SHORTCUTS,
  // Ruční pořadí zakázek ve stavech – každý má své, ať ho má i na telefonu.
  KLIC_PORADI_ZAKAZEK,
  // Původní / nový vzhled – zvlášť, aby volbu nepřepsala starší verze aplikace,
  // která ji v UI_SETTINGS nezná (viz theme/novyVzhled.ts).
  KLIC_VOLBY_VZHLEDU,
] as const;
type SyncedKey = (typeof SYNCED_KEYS)[number];

/** Kterou událost po zápisu daného klíče přeposlat, ať se UI překreslí. */
const REFRESH_EVENT: Record<SyncedKey, string> = {
  [STORAGE_KEYS.UI_SETTINGS]: "jobsheet:ui-updated",
  [STORAGE_KEYS.LOGO_PRESET]: "jobsheet:logo-preset-changed",
  [STORAGE_KEYS.THEME]: "jobsheet:theme-changed",
  [THEME_PREFERENCE_STORAGE_KEY]: "jobsheet:theme-changed",
  [STORAGE_KEYS.INVENTORY_DISPLAY_MODE]: "jobsheet:inventory-display-mode-changed",
  [STORAGE_KEYS.KEYBOARD_SHORTCUTS]: SHORTCUTS_CHANGED_EVENT,
  [KLIC_PORADI_ZAKAZEK]: UDALOST_PORADI_ZAKAZEK,
  [KLIC_VOLBY_VZHLEDU]: "jobsheet:ui-updated",
};

/**
 * Volby vázané na zařízení, ne na člověka: „Omezit efekty“ a měřítko
 * rozhraní. Slabý notebook s Windows je chce zapnuté, Mac vedle něj ne –
 * a web v prohlížeči zase jinak než desktopová aplikace. Dřív je sync
 * sdílel s ostatními: po přihlášení na webu přišla hodnota z desktopu
 * a volba „se nepamatovala“. Ven se neposílají a při pullu zůstává místní.
 */
const JEN_NA_ZARIZENI_V_APP = ["reducedEffects", "uiScale"] as const;

function bezVolebZarizeni(ui: unknown): unknown {
  if (!ui || typeof ui !== "object" || !("app" in ui) || !(ui as { app?: unknown }).app || typeof (ui as { app: unknown }).app !== "object") return ui;
  const app = { ...((ui as { app: Record<string, unknown> }).app) };
  for (const k of JEN_NA_ZARIZENI_V_APP) delete app[k];
  return { ...(ui as Record<string, unknown>), app };
}

function sMistnimiVolbamiZarizeni(prichozi: unknown, mistniRaw: string | null): unknown {
  if (!prichozi || typeof prichozi !== "object") return prichozi;
  let mistni: unknown = null;
  try { mistni = mistniRaw ? JSON.parse(mistniRaw) : null; } catch { mistni = null; }
  const mistniApp = mistni && typeof mistni === "object" && (mistni as { app?: unknown }).app && typeof (mistni as { app: unknown }).app === "object"
    ? ((mistni as { app: Record<string, unknown> }).app)
    : {};
  const prichoziApp = (prichozi as { app?: Record<string, unknown> }).app;
  const maMistni = JEN_NA_ZARIZENI_V_APP.some((k) => k in mistniApp);
  // Bez `app` v příchozích datech a bez místních voleb se nic nevymýšlí.
  if ((!prichoziApp || typeof prichoziApp !== "object") && !maMistni) return prichozi;
  const app: Record<string, unknown> = { ...(prichoziApp ?? {}) };
  for (const k of JEN_NA_ZARIZENI_V_APP) {
    if (k in mistniApp) app[k] = mistniApp[k];
    else delete app[k];
  }
  return { ...(prichozi as Record<string, unknown>), app };
}

export function readSyncedKeys(): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of SYNCED_KEYS) {
    const raw = localStorage.getItem(key);
    if (raw === null) continue;
    // UI_SETTINGS je JSON, LOGO_PRESET holý řetězec ("auto", "blue"...) –
    // obojí se do jsonb sloupce uloží stejně přes JSON.parse/hodnotu.
    try {
      out[key] = key === STORAGE_KEYS.UI_SETTINGS ? bezVolebZarizeni(JSON.parse(raw)) : JSON.parse(raw);
    } catch {
      out[key] = raw;
    }
  }
  return out;
}

export function writeSyncedKeys(data: Record<string, unknown>): void {
  for (const key of SYNCED_KEYS) {
    if (!(key in data)) continue;
    const value = key === STORAGE_KEYS.UI_SETTINGS ? sMistnimiVolbamiZarizeni(data[key], localStorage.getItem(key)) : data[key];
    const raw = typeof value === "string" ? value : JSON.stringify(value);
    if (localStorage.getItem(key) === raw) continue; // beze změny, ať se zbytečně nepřekresluje
    localStorage.setItem(key, raw);
    window.dispatchEvent(new CustomEvent(REFRESH_EVENT[key]));
  }
}

/** Stáhne uložené volby a napíše je do localStorage. Volá se jednou po přihlášení. */
export async function pullPersonalPreferences(): Promise<void> {
  if (!supabase) return;
  const uzivatel = await prihlasenyUzivatel();
  if (!uzivatel) return;
  const { data, error } = await (supabase.from("user_preferences") as any)
    .select("data")
    .eq("user_id", uzivatel.id)
    .maybeSingle();
  if (error || !data?.data) return;
  writeSyncedKeys(data.data as Record<string, unknown>);
}

let odlozeno: ReturnType<typeof setTimeout> | null = null;

function naplanujOdeslani() {
  if (odlozeno) clearTimeout(odlozeno);
  odlozeno = setTimeout(() => {
    odlozeno = null;
    if (!supabase) return;
    const patch = readSyncedKeys();
    if (Object.keys(patch).length === 0) return;
    // PostgrestBuilder je „thenable“ a požadavek odešle až při await/.then –
    // samotné `void rpc(...)` nikdy nic neposlalo, takže se na server nikdy
    // nedostala žádná změna a každý start appky stáhl stará nastavení
    // (zobrazení zakázek „skákalo“ zpátky na mřížku).
    void (supabase as any)
      .rpc("merge_user_preferences", { p_patch: patch })
      .then(({ error }: { error: { message?: string } | null }) => {
        if (error) console.warn("[preferences] push selhal:", error.message);
      }, (e: unknown) => console.warn("[preferences] push selhal:", e));
  }, 1000);
}

/**
 * Zapne sync pro dobu, po kterou je uživatel přihlášený. Vrací funkci na
 * úklid (odregistrování posluchačů) – volat při odhlášení/odmontování.
 *
 * Po pullu se schválně NEposílá nic zpátky. Dřív se to dělalo kvůli změnám,
 * které se stihly udělat během stahování, jenže to mělo horší následek: druhá
 * otevřená aplikace (desktop vedle webu) po svém startu poslala na server svůj
 * starý stav a přepsala tím čerstvou změnu z prvního zařízení. Projevilo se to
 * tak, že se zobrazení zakázek vracelo na mřížku. Na server se teď píše jen
 * tehdy, když uživatel opravdu něco změní.
 *
 * `poNacteni` se zavolá jednou, když jsou stažené volby zapsané (nebo se
 * stáhnout nepodařily) – pro kroky, které se mají řídit už volbami z účtu.
 */
export function startPersonalPreferencesSync(poNacteni?: () => void): () => void {
  let zruseno = false;

  const events = Object.values(REFRESH_EVENT);
  const handler = () => naplanujOdeslani();

  pullPersonalPreferences().finally(() => {
    if (zruseno) return;
    for (const ev of events) window.addEventListener(ev, handler);
    // Až s posluchači: co `poNacteni` uloží, se rovnou pošle na server.
    try { poNacteni?.(); } catch { /* volitelný krok nesmí shodit sync */ }
  });

  return () => {
    zruseno = true;
    for (const ev of events) window.removeEventListener(ev, handler);
    if (odlozeno) clearTimeout(odlozeno);
  };
}
