/**
 * Kdo zakázku přijímá – název, IČO a sídlo pro náhled ve webovém formuláři
 * a v odpovědi API (víc firem v servisu, migrace 20270115100000).
 *
 * Firma z pravidel: její údaje; bez vlastní adresy sídlo provozovny
 * (stejně jako companyDataForFirma v aplikaci). Hlavní firma (firma_id
 * null): Údaje firmy z Nastavení.
 */
export type FirmaPrijemce = {
  nazev?: string | null;
  ico?: string | null;
  adresa_ulice?: string | null;
  adresa_mesto?: string | null;
  adresa_psc?: string | null;
};

export type Prijemce = { nazev: string | null; ico: string | null; sidlo: string | null };

const s = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

function adresa(ulice: unknown, mesto: unknown, psc: unknown): string | null {
  return [s(ulice), [s(psc), s(mesto)].filter(Boolean).join(" ")].filter(Boolean).join(", ") || null;
}

export function prijemceZakazky(firma: FirmaPrijemce | null, companyData: Record<string, unknown> | null | undefined, nazevServisu?: string | null): Prijemce {
  const cd = companyData ?? {};
  const provozovna = adresa(cd.addressStreet, cd.addressCity, cd.addressZip);
  if (firma) {
    return {
      nazev: s(firma.nazev),
      ico: s(firma.ico),
      sidlo: adresa(firma.adresa_ulice, firma.adresa_mesto, firma.adresa_psc) ?? provozovna,
    };
  }
  return { nazev: s(cd.name) ?? s(nazevServisu), ico: s(cd.ico), sidlo: provozovna };
}

/** „Zakázku přijímá: Název, IČO 123, sídlo Ulice 1, Město.“ */
export function textPrijemce(p: Prijemce): string {
  const casti = [p.nazev ?? "servis"];
  if (p.ico) casti.push(`IČO ${p.ico}`);
  if (p.sidlo) casti.push(`sídlo ${p.sidlo}`);
  return `Zakázku přijímá: ${casti.join(", ")}.`;
}
