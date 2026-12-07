/**
 * Podpis webhooků Twilia (`X-Twilio-Signature`).
 *
 * Twilio podepisuje PŘESNOU veřejnou URL, na kterou posílá POST, a k ní
 * parametry formuláře seřazené podle klíče (klíč + hodnota za sebou),
 * HMAC-SHA1 klíčem Auth Token, výsledek v base64.
 *
 * Proxy Supabase může URL i hlavičky přepsat (jiný host, lomítko na konci),
 * proto se zkouší víc kandidátů – stejně jako to `sms-incoming` dělalo dřív
 * po svém. Teď ji sdílí `sms-incoming` i `sms-status`.
 *
 * Soubor nesmí sáhnout na `Deno` (importuje ho i vitest) – proměnné prostředí
 * předává volající.
 */

/** Podpis jedné URL. */
export async function podpisTwilio(authToken: string, url: string, params: Record<string, string>): Promise<string> {
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join("");
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(authToken),
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data));
  return btoa(String.fromCharCode(...new Uint8Array(sig)));
}

/** Porovnání v konstantním čase (podpis se nesmí dát hádat po znacích). */
export function stejneRetezce(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let rozdil = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) rozdil |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return rozdil === 0;
}

/**
 * Kandidáti URL, kterou mohl Twilio podepsat.
 *
 * @param funkce   název edge funkce (`sms-incoming`, `sms-status`)
 * @param env      `zUrl` = explicitní URL z Edge secrets (má přednost),
 *                 `supabaseUrl` = SUPABASE_URL projektu
 */
export function kandidatiUrl(
  req: Request,
  funkce: string,
  env: { zUrl?: string | null; supabaseUrl?: string | null },
): string[] {
  const out: string[] = [];
  const extra = env.zUrl?.replace(/\/$/, "").trim();
  if (extra) {
    out.push(extra);
    out.push(`${extra}/`);
  }
  const base = env.supabaseUrl?.replace(/\/$/, "") ?? "";
  if (base) {
    out.push(`${base}/functions/v1/${funkce}`);
    out.push(`${base}/functions/v1/${funkce}/`);
  }
  const host = (req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "").split(",")[0].trim();
  const proto = (req.headers.get("x-forwarded-proto") ?? "https").split(",")[0].trim() || "https";
  if (host && !host.startsWith("127.") && host !== "localhost") {
    out.push(`${proto}://${host}/functions/v1/${funkce}`);
    out.push(`${proto}://${host}/functions/v1/${funkce}/`);
  }
  try {
    const u = new URL(req.url);
    if (u.hostname && u.hostname.length > 4 && u.pathname.includes(funkce)) {
      const path = u.pathname.replace(/\/$/, "") || `/functions/v1/${funkce}`;
      out.push(`${u.protocol}//${u.host}${path}`);
    }
  } catch {
    /* ignore */
  }
  return [...new Set(out)];
}

/** Sedí podpis na některou z kandidátních URL? Prázdný podpis nikdy. */
export async function podpisTwilioPlati(
  authToken: string,
  signature: string,
  urls: readonly string[],
  params: Record<string, string>,
): Promise<boolean> {
  if (!signature || !authToken) return false;
  for (const url of urls) {
    try {
      if (stejneRetezce(await podpisTwilio(authToken, url, params), signature)) return true;
    } catch {
      /* další kandidát */
    }
  }
  return false;
}

/** Tělo formuláře (application/x-www-form-urlencoded) jako objekt. */
export function parametryFormulare(telo: string): Record<string, string> {
  const params: Record<string, string> = {};
  new URLSearchParams(telo).forEach((value, key) => {
    params[key] = value;
  });
  return params;
}
