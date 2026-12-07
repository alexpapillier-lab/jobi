/**
 * Připomínky pravidelného servisu (E5) – sdílené mezi aplikací a edge
 * funkcí automations-run. Bez závislostí, ať jde importovat z obou stran.
 *
 * Nastavení je v service_settings.config.pripominkyServisu a výchozí stav je
 * vypnuto. Souhlas se nikde neeviduje zvlášť: připomínka je obchodní sdělení,
 * odejde jen se souhlasem „marketing“ v evidenci sms_souhlasy.
 */

export type KanalPripominky = "sms" | "email";

export type NastaveniPripominek = {
  zapnuto: boolean;
  /** Výchozí interval v měsících pro nové připomínky. */
  intervalMesicu: number;
  kanal: KanalPripominky;
  /** Výchozí text; proměnné jako u automatizací ({{customer_name}}, {{device_label}}, {{service_name}}…). */
  text: string;
  /** Předmět e-mailu. */
  predmet: string;
};

export const PRIPOMINKY_VYCHOZI: NastaveniPripominek = {
  zapnuto: false,
  intervalMesicu: 12,
  kanal: "sms",
  text: "Dobrý den, od posledního servisu zařízení {{device_label}} uplynul zhruba rok. Rádi ho u nás znovu zkontrolujeme. {{service_name}}, {{service_phone}}",
  predmet: "Připomínka servisu – {{service_name}}",
};

export const MAX_DELKA_TEXTU = 640;
export const INTERVALY_MESICU = [3, 6, 12, 24] as const;

export function nastaveniPripominek(config: Record<string, unknown> | null | undefined): NastaveniPripominek {
  const r = (config?.pripominkyServisu && typeof config.pripominkyServisu === "object" ? config.pripominkyServisu : {}) as Record<string, unknown>;
  const interval = Number(r.intervalMesicu);
  const text = typeof r.text === "string" && r.text.trim() ? r.text.trim().slice(0, MAX_DELKA_TEXTU) : PRIPOMINKY_VYCHOZI.text;
  return {
    zapnuto: r.zapnuto === true,
    intervalMesicu: Number.isInteger(interval) && interval >= 1 && interval <= 60 ? interval : PRIPOMINKY_VYCHOZI.intervalMesicu,
    kanal: r.kanal === "email" ? "email" : "sms",
    text,
    predmet: typeof r.predmet === "string" && r.predmet.trim() ? r.predmet.trim().slice(0, 200) : PRIPOMINKY_VYCHOZI.predmet,
  };
}

/**
 * Datum za N měsíců (YYYY-MM-DD). Konec měsíce se zarovná: 31. 1. + 1 měsíc
 * = 28./29. 2., ne 3. 3.
 */
export function datumPoIntervalu(odIso: string, mesicu: number): string {
  const [r, m, d] = odIso.slice(0, 10).split("-").map(Number);
  const cil = new Date(Date.UTC(r, m - 1 + mesicu, 1));
  const posledni = new Date(Date.UTC(cil.getUTCFullYear(), cil.getUTCMonth() + 1, 0)).getUTCDate();
  cil.setUTCDate(Math.min(d, posledni));
  return cil.toISOString().slice(0, 10);
}

/** Dnešní datum v časové zóně servisu (YYYY-MM-DD). */
export function mistniDatum(ted: Date, zona = "Europe/Prague"): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: zona, year: "numeric", month: "2-digit", day: "2-digit" }).format(ted);
  } catch {
    return ted.toISOString().slice(0, 10);
  }
}

/** Platné datum příštího servisu: zítra až za 5 let (stejně hlídá databáze). */
export function chybaData(datum: string, dnes: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(datum)) return "Zadejte datum.";
  if (datum <= dnes) return "Datum musí být v budoucnu.";
  if (datum > datumPoIntervalu(dnes, 60)) return "Nejvýš 5 let dopředu.";
  return null;
}

export type StavPripominky = "planovano" | "odesila" | "odeslano" | "preskoceno" | "chyba" | "zruseno";

export const NAZVY_STAVU: Record<StavPripominky, string> = {
  planovano: "Naplánováno",
  odesila: "Odesílá se",
  odeslano: "Odesláno",
  preskoceno: "Neodesláno",
  chyba: "Chyba",
  zruseno: "Zrušeno",
};
