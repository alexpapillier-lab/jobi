import { STORAGE_KEYS } from "../constants/storageKeys";
import { loadServiceConfig } from "./serviceSettingsSync";

export type CompanyData = {
  abbreviation: string;
  name: string;
  ico: string;
  dic: string;
  language: string;
  defaultPhonePrefix: string;
  addressStreet: string;
  addressCity: string;
  addressZip: string;
  phone: string;
  email: string;
  website: string;
  bankAccount: string;
  iban: string;
  swift: string;
  /** Zápis v rejstříku (u s.r.o. povinný na faktuře); další firma ho přepíše svým (companyDataForFirma). */
  registration?: string;
  /** false = doklady bez DIČ a rekapitulace DPH – nastavuje companyDataForFirma. */
  vatPayer?: boolean;
};

export function defaultCompanyData(): CompanyData {
  return {
    abbreviation: "",
    name: "",
    ico: "",
    dic: "",
    language: "cs",
    defaultPhonePrefix: "+420",
    addressStreet: "",
    addressCity: "",
    addressZip: "",
    phone: "",
    email: "",
    website: "",
    bankAccount: "",
    iban: "",
    swift: "",
  };
}

/**
 * Kterému servisu patří firemní údaje uložené v prohlížeči.
 *
 * Bez toho si nově založený servis převzal zkratku posledního otevřeného
 * servisu – a kdo pak dal Uložit, zapsal si cizí zkratku do čísel zakázek.
 */
const COMPANY_OWNER_KEY = "jobsheet_company_owner_v1";

export function setCompanyCacheOwner(serviceId: string | null): void {
  try {
    if (serviceId) localStorage.setItem(COMPANY_OWNER_KEY, serviceId);
    else localStorage.removeItem(COMPANY_OWNER_KEY);
  } catch {
    /* prohlížeč bez úložiště */
  }
}

/**
 * Servis otevřený v tomhle okně.
 *
 * Kopie firemních údajů je v prohlížeči jedna pro všechna okna. Kdo měl v jednom
 * okně jeden servis a ve druhém jiný, dostal v prvním na dokladech údaje druhého.
 * Každý servis má proto i vlastní kopii a okno si bere tu svoji.
 */
let servisOkna: string | null = null;
export function nastavServisOkna(serviceId: string | null): void {
  servisOkna = serviceId;
}

const klicServisu = (serviceId: string) => `${STORAGE_KEYS.COMPANY}__${serviceId}`;

/** Kolikrát se kopie zapsala – pozdní odpověď databáze nesmí přepsat novější uložení. */
let zapisuKopie = 0;

/** Uloží kopii firemních údajů servisu (společnou i jeho vlastní). */
export function ulozKopiiFirmy(serviceId: string | null, data: unknown): void {
  zapisuKopie++;
  try {
    const text = JSON.stringify(data);
    localStorage.setItem(STORAGE_KEYS.COMPANY, text);
    if (serviceId) localStorage.setItem(klicServisu(serviceId), text);
    setCompanyCacheOwner(serviceId);
  } catch {
    /* prohlížeč bez úložiště */
  }
}

/** Společná kopie, jen když nepatří servisu z jiného okna; jinak vlastní kopie servisu. */
function kopieTohotoOkna(): string | null {
  const vlastnik = localStorage.getItem(COMPANY_OWNER_KEY);
  if (servisOkna && vlastnik && vlastnik !== servisOkna) return localStorage.getItem(klicServisu(servisOkna));
  return localStorage.getItem(STORAGE_KEYS.COMPANY);
}

/** Patří uložená kopie tomuhle servisu? U neznámého původu vrací false. */
export function companyCacheBelongsTo(serviceId: string | null): boolean {
  if (!serviceId) return false;
  try {
    return localStorage.getItem(COMPANY_OWNER_KEY) === serviceId;
  } catch {
    return false;
  }
}

/** Ví se, kterému servisu společná kopie patří? */
export function companyCacheHasOwner(): boolean {
  try { return !!localStorage.getItem(COMPANY_OWNER_KEY); } catch { return false; }
}

export function safeLoadCompanyData(): CompanyData {
  try {
    const raw = kopieTohotoOkna();
    if (!raw) return defaultCompanyData();
    const parsed = JSON.parse(raw);
    const d = defaultCompanyData();
    return {
      abbreviation: typeof parsed?.abbreviation === "string" ? parsed.abbreviation : d.abbreviation,
      name: typeof parsed?.name === "string" ? parsed.name : d.name,
      ico: typeof parsed?.ico === "string" ? parsed.ico : d.ico,
      dic: typeof parsed?.dic === "string" ? parsed.dic : d.dic,
      language: typeof parsed?.language === "string" ? parsed.language : d.language,
      defaultPhonePrefix: typeof parsed?.defaultPhonePrefix === "string" ? parsed.defaultPhonePrefix : d.defaultPhonePrefix,
      addressStreet: typeof parsed?.addressStreet === "string" ? parsed.addressStreet : d.addressStreet,
      addressCity: typeof parsed?.addressCity === "string" ? parsed.addressCity : d.addressCity,
      addressZip: typeof parsed?.addressZip === "string" ? parsed.addressZip : d.addressZip,
      phone: typeof parsed?.phone === "string" ? parsed.phone : d.phone,
      email: typeof parsed?.email === "string" ? parsed.email : d.email,
      website: typeof parsed?.website === "string" ? parsed.website : d.website,
      bankAccount: typeof parsed?.bankAccount === "string" ? parsed.bankAccount : d.bankAccount,
      iban: typeof parsed?.iban === "string" ? parsed.iban : d.iban,
      swift: typeof parsed?.swift === "string" ? parsed.swift : d.swift,
      ...(typeof parsed?.registration === "string" && parsed.registration.trim() ? { registration: parsed.registration.trim() } : {}),
    };
  } catch {
    return defaultCompanyData();
  }
}

/**
 * Doplní kopii firemních údajů v prohlížeči z databáze.
 *
 * Do dokumentů se firemní údaje berou z localStorage (`safeLoadCompanyData`),
 * protože skládání dokumentu je synchronní. Kopii tam ale zapisuje teprve
 * obrazovka Nastavení. Kdo ji nikdy neotevřel, tiskl zakázkový list úplně bez
 * údajů o svém servisu – ani název firmy tam nebyl, přestože ho zadal při
 * zakládání a v databázi je. Přesně tohle potká nového zákazníka u prvního
 * papíru, který podá zákazníkovi, a stejně tak kohokoli na druhém počítači
 * téhož servisu.
 *
 * Obnovuje i kopii, která už tomuhle servisu patří: do databáze se ukládá dřív
 * než do ní, takže novější nikdy není. Dřív se nechávala být a druhý počítač
 * tiskl starou adresu nebo účet, dokud na něm někdo neotevřel Nastavení.
 */
export async function doplnFiremniUdajeZDb(serviceId: string | null): Promise<void> {
  if (!serviceId) return;
  if (companyCacheBelongsTo(serviceId)) {
    try {
      const spolecna = localStorage.getItem(STORAGE_KEYS.COMPANY);
      if (spolecna) localStorage.setItem(klicServisu(serviceId), spolecna);
    } catch { /* prohlížeč bez úložiště */ }
  }
  const predtim = zapisuKopie;
  const config = await loadServiceConfig(serviceId);
  const zDb = (config?.companyData ?? null) as Partial<CompanyData> | null;
  if (!zDb || typeof zDb !== "object" || Object.keys(zDb).length === 0) return;
  // Mezitím se uložilo něco nového, nebo okno přešlo do jiného servisu.
  if (zapisuKopie !== predtim || (servisOkna && servisOkna !== serviceId)) return;
  ulozKopiiFirmy(serviceId, { ...defaultCompanyData(), ...zDb });
}
