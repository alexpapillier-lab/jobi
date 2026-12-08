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
  /**
   * Časové pásmo servisu (IANA, např. Europe/Prague) – podle něj se počítá
   * „dnes“ a okno 9–19 h. Uloží se z prohlížeče toho, kdo připomínky zapne.
   */
  casovaZona: string;
};

export const PRIPOMINKY_VYCHOZI: NastaveniPripominek = {
  zapnuto: false,
  intervalMesicu: 12,
  kanal: "sms",
  text: "Dobrý den, od posledního servisu zařízení {{device_label}} uplynul zhruba rok. Rádi ho u nás znovu zkontrolujeme. {{service_name}}, {{service_phone}}",
  predmet: "Připomínka servisu – {{service_name}}",
  casovaZona: "Europe/Prague",
};

/** Platné IANA pásmo, jinak výchozí Europe/Prague. */
export function platnaZonaPripominek(z: unknown): string {
  const t = typeof z === "string" ? z.trim() : "";
  if (!t || t.length > 64) return PRIPOMINKY_VYCHOZI.casovaZona;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: t });
    return t;
  } catch {
    return PRIPOMINKY_VYCHOZI.casovaZona;
  }
}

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
    casovaZona: platnaZonaPripominek(r.casovaZona),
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
export function mistniDatum(ted: Date, zona: string = PRIPOMINKY_VYCHOZI.casovaZona): string {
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

/** Normalizovaná e-mailová adresa pro evidenci souhlasů (malá písmena, bez mezer), jinak null. */
export function emailProSouhlas(v: unknown): string | null {
  const e = typeof v === "string" ? v.trim().toLowerCase() : "";
  return e.length <= 254 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) ? e : null;
}

/** Patička marketingového e-mailu s odkazem na odhlášení. */
export function patickaOdhlaseni(odkaz: string): string {
  return `\n\n—\nTuto připomínku dostáváte, protože jste souhlasili se zasíláním obchodních sdělení. Odhlásit se můžete zde: ${odkaz}`;
}

/** Okno odeslání v místním čase servisu: od 9:00 do 19:00. */
export const OKNO_PRIPOMINEK = { od: 9, do: 19 } as const;

function mistniHodina(ted: Date, zona: string): number {
  try {
    const h = new Intl.DateTimeFormat("en-GB", { timeZone: zona, hour: "2-digit", hourCycle: "h23" }).format(ted);
    return Number(h);
  } catch {
    return ted.getUTCHours();
  }
}

/** Smí připomínka s datem `datum` odejít teď? V pásmu servisu: datum nastalo a je okno 9–19 h. */
export function jeCasPripominky(datum: string, zona: string, ted: Date): boolean {
  const z = platnaZonaPripominek(zona);
  if (mistniDatum(ted, z) < datum) return false;
  const h = mistniHodina(ted, z);
  return h >= OKNO_PRIPOMINEK.od && h < OKNO_PRIPOMINEK.do;
}
