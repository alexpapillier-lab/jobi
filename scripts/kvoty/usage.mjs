/**
 * Převod odpovědi Supabase na metriky Jobi (bez sítě – testuje src/admin/provoz/kvoty.test.ts).
 *
 * Zdroj: GET https://api.supabase.com/platform/organizations/{slug}/usage
 * (stejný endpoint, ze kterého kreslí dashboard stránku Usage; bez start/end vrací
 * aktuální fakturační cyklus). Veřejné /v1 API egress, MAU ani realtime zprávy nemá.
 * Odpověď: { usages: [{ metric: "EGRESS", usage: 38.9, pricing_free_units: 250, … }] }.
 */

/** metric Supabase → klíč Jobi (shodný s _supabase_kvoty_definice v migraci). */
export const METRIKY = {
  EGRESS: "egress",
  CACHED_EGRESS: "cached_egress",
  STORAGE_SIZE: "storage",
  DATABASE_SIZE: "db",
  MONTHLY_ACTIVE_USERS: "mau",
  FUNCTION_INVOCATIONS: "edge",
  REALTIME_MESSAGE_COUNT: "realtime_zpravy",
  REALTIME_PEAK_CONNECTIONS: "realtime_spojeni",
  LOG_INGESTION: "logy",
};

/** Metriky ve velikosti – ukládají se v bajtech. */
const BAJTY = new Set(["egress", "cached_egress", "storage", "db", "logy"]);

/**
 * Souhrn usage vrací velikosti v GB (např. 38.9 při kvótě 250), denní statistiky
 * v bajtech. Hodnota pod 10^6 se proto bere jako GB, vyšší jako bajty – 1 MB
 * egressu ani 1 milion GB na tarifu Pro nedává smysl, takže se to nemůže splést.
 */
export function naBajty(hodnota) {
  return hodnota < 1e6 ? Math.round(hodnota * 1e9) : Math.round(hodnota);
}

/**
 * @param {unknown} odpoved JSON z /platform/organizations/{slug}/usage
 * @returns {{ metriky: Record<string, number>, nezname: string[] }}
 */
export function mapujUsage(odpoved) {
  const usages = odpoved && typeof odpoved === "object" && Array.isArray(odpoved.usages) ? odpoved.usages : null;
  if (!usages) throw new Error("Odpověď usage nemá pole usages – Supabase nejspíš změnil formát.");
  const metriky = {};
  for (const u of usages) {
    const klic = METRIKY[u?.metric];
    const h = typeof u?.usage === "number" ? u.usage : typeof u?.usage === "string" ? Number(u.usage) : NaN;
    if (!klic || !Number.isFinite(h) || h < 0) continue;
    metriky[klic] = BAJTY.has(klic) ? naBajty(h) : Math.round(h);
  }
  const nezname = Object.values(METRIKY).filter((k) => !(k in metriky));
  return { metriky, nezname };
}
