/**
 * Sběr chyb do centrální tabulky `error_logs`.
 *
 * Účel: majitel aplikace vidí napříč všemi servisy, komu co nefunguje,
 * aniž by musel obvolávat zákazníky.
 *
 * ZÁSADNÍ PRAVIDLO – OSOBNÍ ÚDAJE:
 * Chybové hlášky běžně obsahují jména zákazníků, telefony, IMEI nebo texty
 * diagnostiky. Servisy jsou správci těch dat, my bychom se jejich centrálním
 * sbíráním stali zpracovatelem. Proto se každá hláška před odesláním čistí
 * (scrubPII) a do `context` patří jen technické identifikátory – nikdy
 * celé objekty zakázek nebo zákazníků.
 */

import { getSupabaseClient } from "./supabaseClient";
import { textChybyBezZapisu } from "../utils/errorNormalizer";

/**
 * ID běhu aplikace. Vzniká jednou při načtení a drží se do zavření okna.
 *
 * K čemu: uživatel napíše „kolem druhé mi nešlo uložit zakázku". Bez
 * společného ID se v logu hledá podle času a odhadu. S ním stačí najít
 * jeden záznam a všechny chyby z téhož běhu jsou pohromadě – včetně těch,
 * které se staly předtím a mohly být příčinou.
 *
 * Není to identifikátor uživatele; při každém spuštění je jiné.
 */
const SESSION_ID = (() => {
  try {
    const buf = new Uint8Array(8);
    crypto.getRandomValues(buf);
    return Array.from(buf, (b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    return Math.random().toString(16).slice(2, 18);
  }
})();

/** Pro zobrazení uživateli, ať ho může nadiktovat do hlášení. */
export function getSessionId(): string {
  return SESSION_ID;
}

/** Maximální délka hlášky a stacku, aby tabulka nebobtnala. */
const MAX_MESSAGE = 500;
const MAX_STACK = 2000;

/** Kolik chyb nejvýš odešleme za minutu (ochrana před smyčkou). */
const RATE_LIMIT_PER_MIN = 10;
let sentTimestamps: number[] = [];

/** Stejná chyba se neposílá znovu dřív než za 5 minut. */
const DEDUPE_MS = 5 * 60 * 1000;
const lastSentByKey = new Map<string, number>();

export type ErrorLogContext = Record<string, string | number | boolean | null>;

/**
 * Odstraní z textu osobní údaje.
 *
 * Záměrně konzervativní: radši zamaskovat víc než pustit ven telefon
 * zákazníka. Hláška zůstane čitelná – nahrazuje se typem údaje.
 */
export function scrubPII(input: string): string {
  if (!input) return "";
  return (
    input
      // e-maily
      .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[email]")
      // IMEI a dlouhá sériová čísla (12+ číslic v řadě) – dřív než telefony,
      // aby se patnáctimístné IMEI neoznačilo jako telefon
      .replace(/\b\d{12,}\b/g, "[imei]")
      // Telefonní čísla: běh číslic a mezer, který má aspoň 9 číslic.
      // Počítá se až v callbacku, protože regulárním výrazem se to přes
      // volitelnou předvolbu spolehlivě zachytit nedá.
      .replace(/\+?\d[\d ]{7,}\d/g, (m) =>
        m.replace(/\D/g, "").length >= 9 ? "[telefon]" : m
      )
      // UUID zůstávají: jsou to technické identifikátory, ne osobní údaj
      .slice(0, MAX_MESSAGE)
  );
}

/** Na jaké platformě aplikace běží. */
export function detectPlatform(): string {
  if (typeof window === "undefined") return "unknown";
  const isTauri = !!(window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  if (!isTauri) return "web";
  const ua = navigator.userAgent || "";
  if (/Windows|Win64|Win32/i.test(ua)) return "windows";
  if (/Mac OS X|Macintosh/i.test(ua)) return "macos";
  return "unknown";
}

function allowedByRateLimit(): boolean {
  const now = Date.now();
  sentTimestamps = sentTimestamps.filter((t) => now - t < 60_000);
  if (sentTimestamps.length >= RATE_LIMIT_PER_MIN) return false;
  sentTimestamps.push(now);
  return true;
}

export type LogErrorInput = {
  /** Strojový kód pro seskupování, např. "orders.create_failed". */
  code: string;
  error: unknown;
  /** Kde v aplikaci, např. "Orders.createTicket". */
  source?: string;
  serviceId?: string | null;
  /** Jen technické údaje – ticket_id, http status. Žádná osobní data. */
  context?: ErrorLogContext;
};

/**
 * Zaloguje chybu. Nikdy nevyhazuje výjimku a nic neblokuje – logování
 * se nesmí stát příčinou další chyby.
 */
export async function logError({ code, error, source, serviceId, context }: LogErrorInput): Promise<void> {
  try {
    if (!allowedByRateLimit()) return;

    // Supabase vrací chybu jako obyčejný objekt – String() z něj dělal „[object Object]“.
    const rawMessage = error == null ? "" : textChybyBezZapisu(error);
    const message = scrubPII(rawMessage) || "(bez hlášky)";

    const dedupeKey = `${code}|${message}`;
    const last = lastSentByKey.get(dedupeKey);
    if (last && Date.now() - last < DEDUPE_MS) return;

    const client = getSupabaseClient();
    if (!client) return;

    const stack = error instanceof Error && error.stack ? scrubPII(error.stack).slice(0, MAX_STACK) : null;
    // Automatické testy (Playwright nastaví navigator.webdriver) chyby
    // vyvolávají schválně – výpadek sítě, odmítnutý zápis. Označí se, aby je
    // přehled chyb ani hlídač provozu nebral jako skutečné.
    const automat = typeof navigator !== "undefined" && navigator.webdriver === true;
    const znacky = { session_id: SESSION_ID, ...(import.meta.env.DEV ? { dev: true } : {}), ...(automat ? { automat: true } : {}) };

    // getUser ověřuje token na serveru: prošlé nebo zrušené přihlášení dá chybu
    // a žádného uživatele – stejně jako nepřihlášený člověk.
    const { data: userRes } = await client.auth.getUser().catch(() => ({ data: null }));
    const userId = userRes?.user?.id;

    lastSentByKey.set(dedupeKey, Date.now());

    /** Zápis přes server bez vazby na člověka a servis (s předponou anon.). */
    const zapisPresServer = (navic: ErrorLogContext = {}) =>
      client.functions.invoke("error-log-anon", {
        body: {
          code,
          message,
          stack,
          source: source ?? null,
          context: { ...(context ?? {}), ...znacky, ...navic },
          app_version: import.meta.env.VITE_APP_VERSION ?? null,
          platform: detectPlatform(),
        },
      });

    if (!userId) {
      // RLS bez platného přihlášení zápis nepustí. Chyby z přihlašovací
      // obrazovky, z prošlého přihlášení nebo z PINu jdou přes veřejnou
      // funkci error-log-anon (bez uživatele a servisu, s předponou anon.).
      await zapisPresServer();
      return;
    }

    // Servis: když ho volající nepředal, vezme se aktivní z prohlížeče – bez
    // něj se v Owner → Chyby nedá filtrovat, komu co padá.
    let servis = serviceId ?? null;
    if (!servis) {
      try { servis = localStorage.getItem("jobsheet_active_service_id_v1"); } catch { /* bez úložiště */ }
    }
    const zaznam = {
      service_id: servis,
      user_id: userId,
      code,
      message,
      stack,
      source: source ?? null,
      // Vývojový server sype chyby, které zákazník nikdy neuvidí (hlavně
      // „Should have a queue“ po hot reloadu). Nemažou se, jen se označí,
      // aby je hlídač provozu nebral jako výpadek.
      context: { ...(context ?? {}), ...znacky },
      app_version: import.meta.env.VITE_APP_VERSION ?? null,
      platform: detectPlatform(),
    };
    const tabulka = client.from("error_logs") as unknown as {
      insert: (v: Record<string, unknown>) => Promise<{ error: unknown } | null>;
    };
    const vysledek = await tabulka.insert(zaznam);
    // RLS pustí jen servis, kde je člověk členem. Uložený aktivní servis může
    // být starý (odebraný člen) – pak radši zápis bez servisu než žádný.
    const druhy = vysledek?.error && servis ? await tabulka.insert({ ...zaznam, service_id: null }) : vysledek;
    // Databáze odmítla i tohle: v prosinci 2026 kvůli chybějícímu právu mlčky
    // zahazovala všechny chyby přihlášených. Ať je to příště vidět, jde
    // záznam přes server a nese kód odmítnutí.
    if (druhy?.error) await zapisPresServer({ zapis_odmitnut: String((druhy.error as { code?: string }).code || "neznamy") });
  } catch {
    // Logování chyb nesmí samo shodit aplikaci.
  }
}
