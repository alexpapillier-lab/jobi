/**
 * Oznámení do iPhonu s aplikací Jobi SMS (Apple Push Notification service).
 * V oznámení nikdy není text SMS ani číslo zákazníka – jen „vyzvedni si práci“.
 */
export const APNS_TEMA = "cz.papillier.jobisms";
export type DruhBudiku = "sms" | "upominka" | "kontrola";
export type KlicApns = { klicId: string; tymId: string; p8: string };

const b64url = (d: Uint8Array | string) =>
  btoa(typeof d === "string" ? d : String.fromCharCode(...d)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** Podepsaný průkaz pro Apple; platí hodinu, Apple nechce nový častěji než po 20 minutách. */
export async function prukazApns(k: KlicApns, ted = Date.now()): Promise<string> {
  const der = Uint8Array.from(atob(k.p8.replace(/-----[^-]+-----/g, "").replace(/\\n|\s/g, "")), (z) => z.charCodeAt(0));
  const klic = await crypto.subtle.importKey("pkcs8", der, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const obsah = `${b64url(JSON.stringify({ alg: "ES256", kid: k.klicId }))}.${b64url(JSON.stringify({ iss: k.tymId, iat: Math.floor(ted / 1000) }))}`;
  const podpis = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, klic, new TextEncoder().encode(obsah));
  return `${obsah}.${b64url(new Uint8Array(podpis))}`;
}

/**
 * Nová SMS: tiché řádkové oznámení (iOS je doručuje spolehlivěji než čistě tichá),
 * aplikace ho po odeslání sama uklidí. Upomínka zazvoní, ať telefon někdo otevře.
 * Kontrola je úplně neviditelná.
 */
export function zpravaApns(druh: DruhBudiku, budik?: string | null): { hlavicky: Record<string, string>; telo: Record<string, unknown> } {
  // Id měření: aplikace jím ohlásí, kdy se opravdu probudila (sms_brana_probuzeno).
  const data = { druh, ...(budik ? { budik } : {}) };
  const platnost = (s: number) => String(Math.floor(Date.now() / 1000) + s);
  if (druh === "kontrola") {
    return { hlavicky: { "apns-push-type": "background", "apns-priority": "5", "apns-expiration": platnost(3600), "apns-collapse-id": "kontrola" }, telo: { aps: { "content-available": 1 }, ...data } };
  }
  const alert = druh === "sms"
    ? { title: "Jobi SMS", body: "Odesílá se SMS." }
    : { title: "SMS čeká na odeslání", body: "Otevřete aplikaci Jobi SMS, zpráva se odešle hned." };
  return {
    hlavicky: { "apns-push-type": "alert", "apns-priority": "10", "apns-expiration": platnost(7200), "apns-collapse-id": "sms" },
    telo: { aps: { alert, "content-available": 1, "interruption-level": druh === "sms" ? "passive" : "active", ...(druh === "upominka" ? { sound: "default" } : {}) }, ...data },
  };
}

/** http a apnsId jen pro měření; o tom, co dál, rozhoduje stav. */
export type VysledekApns = { http: number; apnsId: string | null } & ({ stav: "ok" } | { stav: "neplatny_token" | "chyba"; duvod: string });

export async function posliApns(p: { token: string; vyvoj: boolean; prukaz: string; druh: DruhBudiku; budik?: string | null }, f: typeof fetch = fetch): Promise<VysledekApns> {
  const { hlavicky, telo } = zpravaApns(p.druh, p.budik);
  const r = await f(`https://${p.vyvoj ? "api.sandbox" : "api"}.push.apple.com/3/device/${p.token}`, {
    method: "POST",
    headers: { authorization: `bearer ${p.prukaz}`, "apns-topic": APNS_TEMA, ...hlavicky },
    body: JSON.stringify(telo),
    signal: AbortSignal.timeout(10_000),
  });
  const odpoved = { http: r.status, apnsId: r.headers.get("apns-id") };
  if (r.ok) { await r.body?.cancel(); return { ...odpoved, stav: "ok" }; }
  const duvod = ((await r.json().catch(() => null)) as { reason?: string } | null)?.reason ?? "";
  return { ...odpoved, stav: r.status === 410 || duvod === "BadDeviceToken" ? "neplatny_token" : "chyba", duvod };
}
