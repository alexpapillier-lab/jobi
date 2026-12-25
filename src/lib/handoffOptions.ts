/**
 * Přednastavené způsoby převzetí a předání zařízení (v Nastavení).
 * Uživatel může vybrat z listu nebo při zakládání zakázky napsat vlastní text.
 */

import { STORAGE_KEYS } from "../constants/storageKeys";
import { trD, trText } from "../i18n/preklad";

export type HandoffOptions = {
  receiveMethods: string[];
  returnMethods: string[];
};

const ZNAME_ZPUSOBY: string[] = [trText("Osobně"), trText("Poštou")];

/**
 * Text na obrazovku. Do zakázky se ukládá původní hodnota („Osobně“), v jiném
 * jazyce se jen ukáže přeložená; vlastní způsoby servisu zůstávají, jak si je napsal.
 */
export function nazevPredani(hodnota: string): string {
  return ZNAME_ZPUSOBY.includes(hodnota) ? trD(hodnota) : hodnota;
}

// bez-prekladu-od: hodnoty uložené v zakázkách
const DEFAULT_OPTIONS: HandoffOptions = {
  receiveMethods: ["Osobně", "Poštou"],
  returnMethods: ["Osobně", "Poštou"],
};
// bez-prekladu-do

function loadRaw(): Partial<HandoffOptions> {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.HANDOFF_OPTIONS);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return typeof parsed === "object" && parsed !== null ? parsed : {};
  } catch {
    return {};
  }
}

export function getHandoffOptions(): HandoffOptions {
  const raw = loadRaw();
  return {
    receiveMethods: Array.isArray(raw.receiveMethods) ? raw.receiveMethods : DEFAULT_OPTIONS.receiveMethods,
    returnMethods: Array.isArray(raw.returnMethods) ? raw.returnMethods : DEFAULT_OPTIONS.returnMethods,
  };
}

export function setHandoffOptions(options: Partial<HandoffOptions>): void {
  const current = getHandoffOptions();
  const next: HandoffOptions = {
    receiveMethods: options.receiveMethods ?? current.receiveMethods,
    returnMethods: options.returnMethods ?? current.returnMethods,
  };
  localStorage.setItem(STORAGE_KEYS.HANDOFF_OPTIONS, JSON.stringify(next));
}

const KLIC_SERVISU = `${STORAGE_KEYS.HANDOFF_OPTIONS}_servis`;

/**
 * Převezme způsoby z nastavení servisu do kopie, ze které čte příjem a úprava
 * zakázky. Dřív to dělala jen sekce v Nastavení, takže na počítači, kde ji
 * nikdo neotevřel, příjem dál nabízel výchozí „Osobně“ a „Poštou“.
 *
 * Servis bez vlastních způsobů dostane výchozí, pokud kopie patří jinému servisu;
 * jinak zůstane, co na tomto počítači je.
 */
export function prevezmiZpusobyServisu(serviceId: string, config: Record<string, unknown> | null | undefined): HandoffOptions {
  try {
    const zeServisu = config?.handoffOptions;
    const vlastnik = localStorage.getItem(KLIC_SERVISU);
    if (zeServisu && typeof zeServisu === "object") setHandoffOptions({ ...DEFAULT_OPTIONS, ...(zeServisu as Partial<HandoffOptions>) });
    else if (vlastnik && vlastnik !== serviceId) setHandoffOptions(DEFAULT_OPTIONS);
    if (vlastnik !== serviceId) localStorage.setItem(KLIC_SERVISU, serviceId);
  } catch { /* plné nebo zakázané úložiště – platí, co je v kopii */ }
  return getHandoffOptions();
}
