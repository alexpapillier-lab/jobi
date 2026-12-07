/**
 * Typy zařízení servisu pro místa, která je potřebují synchronně (tisk).
 * Plní je useNastaveniServisu při každém načtení a změně configu.
 */
import type { TypZarizeni } from "../../supabase/functions/_shared/obory";

const cache = new Map<string, TypZarizeni[]>();

export function nastavTypyZarizeni(serviceId: string | null | undefined, typy: TypZarizeni[]): void {
  if (serviceId) cache.set(serviceId, typy);
}

export function typyZarizeniServisu(serviceId: string | null | undefined): TypZarizeni[] {
  return (serviceId && cache.get(serviceId)) || [];
}
