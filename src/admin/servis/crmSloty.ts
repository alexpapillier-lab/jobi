/**
 * Sloty profilu servisu pro interní CRM (proud A, src/admin/crm/…).
 *
 * Profil servisu CRM nevymýšlí – jen nabízí místa, kam se komponenty CRM
 * vloží. Proud A sem doplní import svých komponent (nebo zavolá
 * `zaregistrujCrmSlot` při načtení modulu). Prázdný slot se nevykreslí,
 * takže v profilu nikdy není nefunkční tlačítko ani fiktivní data.
 *
 *   akce          – rychlé akce v hlavičce profilu (Přidat poznámku, Nový úkol…), vedle hlavních akcí
 *   stav          – obchodní stav a kontakty (vedle karty Obchodní vztah)
 *   poznamky      – interní poznámky (připnuté nahoře)
 *   ukoly         – otevřené úkoly k servisu
 *   prilezitosti  – obchodní příležitosti
 *   historie      – časová osa / Owner Audit Trail servisu
 */
import type { ComponentType } from "react";

export type CrmSlotProps = {
  serviceId: string;
  nazev: string;
  /** Čas načtení dat Owneru (jednotný „teď“ pro celou obrazovku). */
  ted: Date;
  /** Po změně v CRM, která ovlivní profil (např. obchodní stav). */
  obnov: () => void;
};

export type CrmSlot = "akce" | "stav" | "poznamky" | "ukoly" | "prilezitosti" | "historie";

export const CRM_SLOTY: Partial<Record<CrmSlot, ComponentType<CrmSlotProps>>> = {};

export function zaregistrujCrmSlot(slot: CrmSlot, komponenta: ComponentType<CrmSlotProps>): void {
  CRM_SLOTY[slot] = komponenta;
}
