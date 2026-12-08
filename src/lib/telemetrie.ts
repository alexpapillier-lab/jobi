/**
 * Minimální provozní telemetrie pro majitele Jobi (jobi-interni:docs/OWNER_2.md, kap. 9).
 *
 * Posílá se jen: poslední den, kdy měl člen servis otevřený (+ platforma a verze
 * aplikace), a kdy servis poprvé splnil krok „První kroky“. Žádné kliky, stránky,
 * obsah ani identifikátory zařízení. Nejvýš jednou denně na servis; když funkce
 * na serveru ještě není nebo zápis selže, aplikace o tom nic neví a jede dál.
 */
import { supabase } from "./supabaseClient";
import { detectPlatform } from "./errorLog";

const KLIC = "jobi:telemetrie:v1:";

// Funkce nejsou ve vygenerovaných typech databáze, dokud migrace neběží na serveru.
type Rpc = (nazev: string, args: Record<string, unknown>) => PromiseLike<unknown>;
const rpc: Rpc = (nazev, args) => (supabase as unknown as { rpc: Rpc }).rpc(nazev, args);

function denPraha(d = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Prague", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

function precti(k: string): string | null {
  try { return localStorage.getItem(KLIC + k); } catch { return null; }
}
function uloz(k: string, v: string) {
  try { localStorage.setItem(KLIC + k, v); } catch { /* soukromý režim – nevadí */ }
}

/** Jednou za pražský den (nebo po změně verze) zapíše, že člen má servis otevřený. */
export function zaznamenejAktivitu(serviceId: string): void {
  if (!supabase || !serviceId) return;
  const verze = (import.meta.env.VITE_APP_VERSION as string | undefined) ?? null;
  const platforma = detectPlatform();
  const otisk = `${denPraha()}|${verze ?? ""}|${platforma}`;
  if (precti(`a:${serviceId}`) === otisk) return;
  uloz(`a:${serviceId}`, otisk); // i při chybě – zkusí se zase zítra, ne při každém načtení
  void rpc("telemetrie_aktivita", { p_service_id: serviceId, p_platforma: platforma, p_verze: verze }).then(() => undefined, () => undefined);
}

/** Pošle nově splněné kroky První kroky (server si ponechá čas prvního splnění). */
export function zaznamenejOnboarding(serviceId: string, hotove: readonly string[]): void {
  if (!supabase || !serviceId || hotove.length === 0) return;
  const znamo = new Set((precti(`o:${serviceId}`) ?? "").split(",").filter(Boolean));
  const nove = hotove.filter((k) => !znamo.has(k));
  if (nove.length === 0) return;
  uloz(`o:${serviceId}`, [...znamo, ...nove].join(","));
  void rpc("telemetrie_onboarding", { p_service_id: serviceId, p_kroky: nove }).then(() => undefined, () => undefined);
}
