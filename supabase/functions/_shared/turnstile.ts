/**
 * Cloudflare Turnstile pro veřejný rezervační formulář (D1).
 *
 * Formulář běží na webech servisů (stovky domén), ale Turnstile widget
 * povoluje jen vyjmenované domény. Widget proto běží v malém rámu na
 * appjobi.com/overeni/ (web/overeni) a token pošle formuláři přes
 * postMessage – v Cloudflare stačí povolit jedinou doménu appjobi.com.
 *
 * Zapnuté je to jen tehdy, když majitel nastaví OBA tajné údaje edge funkcí:
 *   TURNSTILE_SITE_KEY   – veřejný klíč widgetu (jde do adresy rámu)
 *   TURNSTILE_SECRET_KEY – tajný klíč pro ověření tokenu (siteverify)
 * Bez nich formulář funguje jako dřív (limity + skryté pole).
 * TURNSTILE_RAMEC_URL přepíše adresu rámu (lokálně / staging).
 */

export const RAMEC_OVERENI = "https://appjobi.com/overeni/";
const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export type TurnstileKonfig = { siteKey: string; secret: string; ramec: string };

export function turnstileKonfig(env: (k: string) => string | undefined): TurnstileKonfig | null {
  const siteKey = env("TURNSTILE_SITE_KEY")?.trim() ?? "";
  const secret = env("TURNSTILE_SECRET_KEY")?.trim() ?? "";
  if (!siteKey || !secret) return null;
  // Veřejný klíč jde do adresy – povolené jen bezpečné znaky.
  if (!/^[A-Za-z0-9_-]{8,100}$/.test(siteKey)) return null;
  const ramec = env("TURNSTILE_RAMEC_URL")?.trim() || RAMEC_OVERENI;
  return { siteKey, secret, ramec };
}

/** Adresa rámu s widgetem, kterou dostane formulář v nastavení (GET). */
export function adresaRamu(k: TurnstileKonfig): string {
  return `${k.ramec}?k=${encodeURIComponent(k.siteKey)}`;
}

export type VysledekOvereni = { ok: true } | { ok: false; nedostupne: boolean; duvod: string };

/**
 * Ověří token z widgetu u Cloudflare. `nedostupne` = Cloudflare neodpověděl;
 * volající pak rezervaci pustí (limity platí dál) – výpadek Cloudflare
 * nesmí zavřít rezervace všem servisům.
 */
export async function overTurnstile(
  k: TurnstileKonfig,
  token: string,
  ip: string | null,
  f: typeof fetch = fetch,
): Promise<VysledekOvereni> {
  if (!token || token.length > 2048) return { ok: false, nedostupne: false, duvod: "chybí token" };
  const telo = new URLSearchParams({ secret: k.secret, response: token });
  if (ip) telo.set("remoteip", ip);
  let data: { success?: boolean; hostname?: string; "error-codes"?: string[]; metadata?: { result_with_testing_key?: boolean } };
  try {
    const odp = await f(SITEVERIFY, { method: "POST", body: telo, signal: AbortSignal.timeout(5000) });
    if (!odp.ok) return { ok: false, nedostupne: true, duvod: `siteverify ${odp.status}` };
    data = await odp.json();
  } catch (e) {
    return { ok: false, nedostupne: true, duvod: String(e).slice(0, 200) };
  }
  if (data.success !== true) return { ok: false, nedostupne: false, duvod: (data["error-codes"] ?? []).join(",") || "neplatný token" };
  // Token musí pocházet z našeho rámu, ne z cizí stránky se stejným klíčem.
  const ocekavany = new URL(k.ramec).hostname;
  // Testovací klíče Cloudflare vrací vždy example.com (a pustí cokoli i bez toho).
  if (data.hostname && data.hostname !== ocekavany && data.metadata?.result_with_testing_key !== true) return { ok: false, nedostupne: false, duvod: `cizí doména ${data.hostname}` };
  return { ok: true };
}
