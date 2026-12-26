import { vetaServeru } from "./vetyServeru";
import { ohlasZobrazenouChybu } from "./zobrazeneChyby";

/**
 * Text chyby z volání edge funkce, který je k něčemu.
 *
 * Při odpovědi mimo 2xx vrátí supabase-js obecnou větu „Edge Function returned
 * a non-2xx status code“ a skutečný důvod, který funkce poslala v těle
 * (`{"error":"Pozvánka nenalezena"}`), schová do `error.context` – což je
 * neotevřená `Response`. Kdo jen přepošle `error.message`, ukáže uživateli
 * větu, ze které se nedá poznat, co je špatně.
 */
export async function textChybyFunkce(err: unknown, vychozi: string): Promise<string> {
  const text = await textChybyFunkceBezZapisu(err, vychozi);
  ohlasZobrazenouChybu(err, text);
  return vetaServeru(text);
}

/** Chyba s důvodem ze serveru – k vyhození tam, kde ji volající zobrazí i zapíše sám. */
export async function chybaFunkce(err: unknown, vychozi: string): Promise<Error> {
  return new Error(vetaServeru(await textChybyFunkceBezZapisu(err, vychozi)), { cause: err });
}

async function textChybyFunkceBezZapisu(err: unknown, vychozi: string): Promise<string> {
  const ctx = (err as { context?: unknown } | null)?.context;
  if (ctx && typeof (ctx as Response).clone === "function") {
    try {
      const telo = await (ctx as Response).clone().json();
      if (telo && typeof telo.error === "string" && telo.error.trim()) return telo.error.trim();
    } catch {
      // tělo není JSON – spadneme na zprávu chyby níž
    }
  }
  if (err instanceof Error && err.message && !/non-2xx/i.test(err.message)) return err.message;
  return vychozi;
}

/**
 * Strojový kód chyby z těla odpovědi (`{"error":"…","code":"invite_expired"}`);
 * null, když ho funkce neposlala nebo tělo není JSON.
 */
export async function kodChybyFunkce(err: unknown): Promise<string | null> {
  const ctx = (err as { context?: unknown } | null)?.context;
  if (ctx && typeof (ctx as Response).clone === "function") {
    try {
      const telo = await (ctx as Response).clone().json();
      if (telo && typeof telo.code === "string" && telo.code) return telo.code;
    } catch {
      // tělo není JSON
    }
  }
  return null;
}
