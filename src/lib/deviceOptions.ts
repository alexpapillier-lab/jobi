/**
 * Přednastavené možnosti pro stav zařízení a příslušenství (v Nastavení).
 * Uživatel může vybrat z listu nebo při zakládání zakázky napsat vlastní text.
 */

import { STORAGE_KEYS } from "../constants/storageKeys";

export type DeviceOptions = {
  deviceConditions: string[];
  deviceAccessories: string[];
};

const DEFAULT_OPTIONS: DeviceOptions = {
  deviceConditions: [],
  deviceAccessories: [],
};

function loadRaw(): Partial<DeviceOptions> {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.DEVICE_OPTIONS);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return typeof parsed === "object" && parsed !== null ? parsed : {};
  } catch {
    return {};
  }
}

export function getDeviceOptions(): DeviceOptions {
  const raw = loadRaw();
  return {
    deviceConditions: Array.isArray(raw.deviceConditions) ? raw.deviceConditions : DEFAULT_OPTIONS.deviceConditions,
    deviceAccessories: Array.isArray(raw.deviceAccessories) ? raw.deviceAccessories : DEFAULT_OPTIONS.deviceAccessories,
  };
}

export function setDeviceOptions(options: Partial<DeviceOptions>): void {
  const current = getDeviceOptions();
  const next: DeviceOptions = {
    deviceConditions: options.deviceConditions ?? current.deviceConditions,
    deviceAccessories: options.deviceAccessories ?? current.deviceAccessories,
  };
  localStorage.setItem(STORAGE_KEYS.DEVICE_OPTIONS, JSON.stringify(next));
}

export function getDefaultDeviceOptions(): DeviceOptions {
  return { ...DEFAULT_OPTIONS };
}

/**
 * Sjednocení seznamů bez duplicit (bez ohledu na velikost písmen), pořadí:
 * nejdřív první seznam, pak co v něm chybí z druhého.
 */
export function sjednotMoznosti(a: Partial<DeviceOptions> | null | undefined, b: Partial<DeviceOptions> | null | undefined): DeviceOptions {
  const spoj = (x?: unknown, y?: unknown) => {
    const vysledek: string[] = [];
    const videno = new Set<string>();
    for (const s of [...(Array.isArray(x) ? x : []), ...(Array.isArray(y) ? y : [])]) {
      if (typeof s !== "string" || !s.trim()) continue;
      const k = s.trim().toLocaleLowerCase("cs");
      if (videno.has(k)) continue;
      videno.add(k);
      vysledek.push(s.trim());
    }
    return vysledek;
  };
  return {
    deviceConditions: spoj(a?.deviceConditions, b?.deviceConditions),
    deviceAccessories: spoj(a?.deviceAccessories, b?.deviceAccessories),
  };
}

const PREDPONA_PRESUNUTO = "jobsheet_device_options_presunuto_";
const KLIC_PRESUNUTO = (serviceId: string) => `${PREDPONA_PRESUNUTO}${serviceId}`;
const KLIC_VLASTNIK = "jobsheet_device_options_vlastnik";

/**
 * Patří seznam z tohoto počítače tomuhle servisu? Kopie je společná pro všechny
 * servisy na počítači, takže smí jen do toho, který se tu otevřel jako první;
 * jinak by druhý servis natrvalo dostal seznam prvního.
 */
function mistniPatri(serviceId: string): boolean {
  let vlastnik = localStorage.getItem(KLIC_VLASTNIK);
  if (vlastnik === null) {
    let jinyUzPresunut = false;
    for (let i = 0; i < localStorage.length; i++) if (localStorage.key(i)?.startsWith(PREDPONA_PRESUNUTO)) jinyUzPresunut = true;
    vlastnik = jinyUzPresunut ? "-" : serviceId;
  } else if (vlastnik !== serviceId) {
    // Kopii teď přepíše tenhle servis, původnímu už nepatří ani po návratu.
    vlastnik = "-";
  }
  localStorage.setItem(KLIC_VLASTNIK, vlastnik);
  return vlastnik === serviceId;
}

/**
 * Jednorázový přesun seznamů z tohoto počítače do nastavení servisu (E2).
 *
 * Dřív žily seznamy jen v localStorage a do configu se dostaly, až když
 * někdo otevřel jejich sekci v Nastavení – a to místní seznam přepsalo.
 * Teď se při prvním načtení servisu na tomhle počítači sjednotí: co je
 * jen tady, přibude do servisu, nic se neztratí. Potom je zdrojem pravdy
 * config (smazání v Nastavení se už místním seznamem nevrátí).
 *
 * Vrací sjednocený seznam, který má aplikace hned použít. `uloz` dostane
 * patch configu jen tehdy, když místní seznam něco přidal; když uložení
 * selže (člověk bez práva měnit nastavení), přesun se zkusí příště znovu.
 */
export async function presunMistniMoznosti(
  serviceId: string,
  config: Record<string, unknown> | null | undefined,
  uloz: (patch: { deviceOptions: DeviceOptions }) => Promise<{ error?: string }>,
): Promise<DeviceOptions> {
  const vzdalene = sjednotMoznosti((config?.deviceOptions ?? null) as Partial<DeviceOptions> | null, null);
  let presunuto = false;
  try {
    presunuto = localStorage.getItem(KLIC_PRESUNUTO(serviceId)) === "1" || !mistniPatri(serviceId);
  } catch {
    presunuto = true;
  }
  if (presunuto) return vzdalene;
  const mistni = getDeviceOptions();
  const spojene = sjednotMoznosti(vzdalene, mistni);
  const pribylo = spojene.deviceConditions.length !== vzdalene.deviceConditions.length
    || spojene.deviceAccessories.length !== vzdalene.deviceAccessories.length;
  if (pribylo) {
    const r = await uloz({ deviceOptions: spojene });
    if (r.error) return spojene; // uvidí je aspoň tenhle počítač, uloží se příště
  }
  try {
    localStorage.setItem(KLIC_PRESUNUTO(serviceId), "1");
  } catch { /* soukromý režim – zkusí se příště */ }
  return spojene;
}
