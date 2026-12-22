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

/** Patří uložená kopie tomuhle servisu? U neznámého původu vrací false. */
export function companyCacheBelongsTo(serviceId: string | null): boolean {
  if (!serviceId) return false;
  try {
    return localStorage.getItem(COMPANY_OWNER_KEY) === serviceId;
  } catch {
    return false;
  }
}

export function safeLoadCompanyData(): CompanyData {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.COMPANY);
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
 * Kopii, která už tomuhle servisu patří, nepřepisuje: ta je čerstvější než
 * databáze (uživatel v Nastavení právě něco změnil) a přepsáním by se ztratila.
 */
export async function doplnFiremniUdajeZDb(serviceId: string | null): Promise<void> {
  if (!serviceId || companyCacheBelongsTo(serviceId)) return;
  const config = await loadServiceConfig(serviceId);
  const zDb = (config?.companyData ?? null) as Partial<CompanyData> | null;
  if (!zDb || typeof zDb !== "object") return;
  try {
    localStorage.setItem(STORAGE_KEYS.COMPANY, JSON.stringify({ ...defaultCompanyData(), ...zDb }));
    setCompanyCacheOwner(serviceId);
  } catch {
    /* prohlížeč bez úložiště – dokumenty pak vyjdou bez firemních údajů jako dosud */
  }
}
