/**
 * Klíč pro opakovatelný požadavek (sms-send `idempotency_key`).
 * `crypto.randomUUID` je až od Safari 15.4 – starší WebView dostane náhradu.
 * Tvar musí projít kontrolou na serveru: [A-Za-z0-9_-]{8,100}.
 */
export function novyKlicPozadavku(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}_${Math.random().toString(36).slice(2, 12)}`;
}
