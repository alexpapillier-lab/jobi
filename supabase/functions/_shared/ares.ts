/**
 * Údaje firmy z ARES (veřejný registr MF ČR) pro registraci a údaje firmy (E4).
 * Čisté funkce bez sítě – sdílí je edge funkce ares-firma a testy (vitest).
 *
 * Zdroj: https://ares.gov.cz/ekonomicke-subjekty-v-be/rest/ekonomicke-subjekty/{ico}
 */

export const ARES_URL = "https://ares.gov.cz/ekonomicke-subjekty-v-be/rest/ekonomicke-subjekty/";

/** IČO: 8 číslic s kontrolní číslicí (mod 11). Kratší doplní nulami zleva. */
export function normalizujIco(vstup: unknown): string | null {
  if (typeof vstup !== "string" && typeof vstup !== "number") return null;
  const cisla = String(vstup).replace(/\s/g, "");
  if (!/^\d{1,8}$/.test(cisla)) return null;
  const ico = cisla.padStart(8, "0");
  let soucet = 0;
  for (let i = 0; i < 7; i++) soucet += Number(ico[i]) * (8 - i);
  const zbytek = soucet % 11;
  const kontrolni = zbytek === 0 ? 1 : zbytek === 1 ? 0 : 11 - zbytek;
  return kontrolni === Number(ico[7]) ? ico : null;
}

export type FirmaZAres = {
  ico: string;
  nazev: string;
  dic: string;
  addressStreet: string;
  addressCity: string;
  addressZip: string;
};

const text = (v: unknown) => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");

/** Odpověď ARES → údaje pro companyData. Neznámý tvar = null. */
export function prevedAres(json: unknown): FirmaZAres | null {
  if (!json || typeof json !== "object") return null;
  const o = json as Record<string, unknown>;
  const ico = normalizujIco(text(o.ico));
  const nazev = text(o.obchodniJmeno);
  if (!ico || !nazev) return null;
  const s = (o.sidlo && typeof o.sidlo === "object" ? o.sidlo : {}) as Record<string, unknown>;
  const cislo = [text(s.cisloDomovni), [text(s.cisloOrientacni), text(s.cisloOrientacniPismeno)].join("")].filter(Boolean).join("/");
  const ulice = text(s.nazevUlice) || text(s.nazevCastiObce) || text(s.nazevObce);
  const psc = text(s.psc).replace(/\s/g, "");
  return {
    ico,
    nazev: nazev.slice(0, 200),
    dic: text(o.dic),
    addressStreet: [ulice, cislo].filter(Boolean).join(" "),
    addressCity: text(s.nazevObce),
    addressZip: /^\d{5}$/.test(psc) ? `${psc.slice(0, 3)} ${psc.slice(3)}` : psc,
  };
}
