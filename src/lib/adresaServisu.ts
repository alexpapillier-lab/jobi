/**
 * Adresa servisu (services.public_slug) – krátký název v odkazech na web:
 * ceník, formulář objednávky, online rezervace a veřejné API.
 *
 * Nastavuje se jen v Nastavení → Jobi Web a API; ostatní místa ji jen
 * ukazují a odkazují tam. Stejné omezení má CHECK constraint v databázi –
 * tady jde jen o to, ať se chyba ukáže hned u pole.
 */
import { tr } from "../i18n/preklad";
export const ADRESA_SERVISU_RE = /^[a-z0-9]([a-z0-9-]{1,48}[a-z0-9])?$/;

/** Očistí zadání: bez mezer kolem, malými písmeny. */
export function upravAdresuServisu(zadani: string): string {
  return zadani.trim().toLowerCase();
}

/** Chybová hláška pro neplatnou adresu, jinak null. Prázdná adresa je platná (= zrušit). */
export function chybaAdresyServisu(adresa: string): string | null {
  if (!adresa) return null;
  return ADRESA_SERVISU_RE.test(adresa) ? null : tr("Adresa smí obsahovat jen malá písmena, číslice a pomlčky (2–50 znaků).");
}

/** Podsekce Nastavení, kde se adresa servisu mění. */
export const PODSEKCE_ADRESY_SERVISU = "service_api";

/** Přepne aplikaci na podsekci Nastavení (stejná událost jako odkazy v postranním panelu). */
export function otevriNastaveni(subsection: string): void {
  window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "settings", subsection } }));
}
