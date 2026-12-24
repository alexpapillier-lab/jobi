import fs from "fs/promises";
import path from "path";

export type ServiceSettings = {
  preferred_printer_name?: string;
  /** Kolik kopií se tiskne podle typu dokladu (klíč = typ dokladu). Chybí = jedna. */
  copies?: Record<string, number>;
};

export const MAX_KOPII = 10;

/** Počet kopií v povolených mezích; cokoli jiného než celé číslo 1–10 je jedna kopie. */
export function pocetKopii(v: unknown): number {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isInteger(n) && n >= 1 ? Math.min(n, MAX_KOPII) : 1;
}

/** Uložené kopie: jen známé tvary, jedna kopie se neukládá (je to výchozí stav). */
export function ocisteneKopie(v: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!v || typeof v !== "object" || Array.isArray(v)) return out;
  for (const [typ, n] of Object.entries(v as Record<string, unknown>)) {
    if (!/^[a-z_]{1,40}$/.test(typ)) continue;
    const k = pocetKopii(n);
    if (k > 1) out[typ] = k;
  }
  return out;
}

type SettingsFile = {
  services: Record<string, ServiceSettings>;
};

const DEFAULT_SETTINGS: SettingsFile = { services: {} };

let settingsPath: string | null = null;

export function setSettingsPath(baseDir: string) {
  settingsPath = path.join(baseDir, "settings.json");
}

async function ensureSettingsDir(): Promise<string> {
  if (!settingsPath) throw new Error("Settings path not set");
  const dir = path.dirname(settingsPath);
  await fs.mkdir(dir, { recursive: true });
  return settingsPath;
}

async function readSettings(): Promise<SettingsFile> {
  const p = await ensureSettingsDir();
  try {
    const data = await fs.readFile(p, "utf-8");
    return { ...DEFAULT_SETTINGS, ...JSON.parse(data) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

async function writeSettings(settings: SettingsFile): Promise<void> {
  const p = await ensureSettingsDir();
  await fs.writeFile(p, JSON.stringify(settings, null, 2), "utf-8");
}

export async function getSettings(serviceId: string): Promise<ServiceSettings> {
  const s = await readSettings();
  return s.services[serviceId] || {};
}

export async function putSettings(
  serviceId: string,
  updates: Partial<ServiceSettings>
): Promise<ServiceSettings> {
  const s = await readSettings();
  const current = s.services[serviceId] || {};
  s.services[serviceId] = { ...current, ...updates };
  await writeSettings(s);
  return s.services[serviceId];
}
