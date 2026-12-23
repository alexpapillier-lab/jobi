/**
 * Kdo zakázku přijímá – název, IČO a sídlo pro náhled ve webovém formuláři
 * a v odpovědi API (víc firem v servisu, migrace 20270115100000).
 *
 * Firma z pravidel: její údaje; bez vlastní adresy sídlo provozovny
 * (stejně jako companyDataForFirma v aplikaci). Hlavní firma (firma_id
 * null): Údaje firmy z Nastavení.
 */
export type FirmaPrijemce = {
  id?: string | null;
  nazev?: string | null;
  ico?: string | null;
  dic?: string | null;
  adresa_ulice?: string | null;
  adresa_mesto?: string | null;
  adresa_psc?: string | null;
  zapis_rejstrik?: string | null;
  platce_dph?: boolean | null;
};

/** Pobočka zakázky: adresa provozovny a případně vlastní subjekt (název, IČO, DIČ). */
export type PobockaPrijemce = {
  company_name?: string | null;
  ico?: string | null;
  dic?: string | null;
  address_street?: string | null;
  address_city?: string | null;
  address_zip?: string | null;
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

/** Identifikátor hlavní firmy servisu (firma_id = null) v API. */
export const ID_HLAVNI_FIRMY = "main";

/** Příjemce se vším, co web potřebuje na zakázkový list. */
export type PrijemceUplny = Prijemce & {
  /** Stabilní identifikátor: id firmy, nebo „main“ pro hlavní firmu. */
  id: string;
  /** DIČ tak, jak je na dokladech z jobi: neplátce z dalších firem ho nemá. */
  dic: string | null;
  platce: boolean;
  ulice: string | null;
  mesto: string | null;
  psc: string | null;
  zapis: string | null;
};

/**
 * Příjemce zakázky stejně, jako ho skládají doklady v aplikaci
 * (companyDataForFirma(companyDataForBranch(údaje servisu, pobočka), firma)
 * v src/lib/firmy.ts a branches.ts):
 *
 *   1. Údaje firmy servisu.
 *   2. Pobočka: adresa provozovny; když má vlastní subjekt, i název, IČO a DIČ.
 *   3. Firma zakázky: název, IČO, DIČ (jen plátce), zápis v rejstříku;
 *      sídlo jen když ho má vyplněné – jinak zůstává adresa z kroku 2.
 */
export function prijemceUplny(
  firma: FirmaPrijemce | null,
  companyData: Record<string, unknown> | null | undefined,
  volby: { nazevServisu?: string | null; pobocka?: PobockaPrijemce | null; servisPlatce: boolean },
): PrijemceUplny {
  const cd = companyData ?? {};
  const b = volby.pobocka ?? null;
  let nazev = s(cd.name) ?? s(volby.nazevServisu);
  let ico = s(cd.ico);
  let dic = s(cd.dic);
  let zapis = s(cd.registration);
  let platce = volby.servisPlatce;
  let [ulice, mesto, psc] = [s(cd.addressStreet), s(cd.addressCity), s(cd.addressZip)];
  if (b) {
    if (s(b.address_street) || s(b.address_city) || s(b.address_zip)) [ulice, mesto, psc] = [s(b.address_street), s(b.address_city), s(b.address_zip)];
    if (s(b.company_name)) nazev = s(b.company_name);
    // Jiné IČO = jiný subjekt; DIČ firmy servisu by u něj bylo špatně i prázdné.
    // … a zápis v rejstříku hlavní firmy k němu nepatří (companyDataForBranch).
    // Totéž IČO jako firma = stejný subjekt (jen jiná provozovna): DIČ a zápis firmy zůstávají.
    const stejnySubjekt = (s(b.ico) ?? "").replace(/\D/g, "") === (ico ?? "").replace(/\D/g, "");
    if (s(b.ico) && !stejnySubjekt) { ico = s(b.ico); dic = s(b.dic); zapis = null; }
    else {
      if (s(b.ico)) ico = s(b.ico);
      if (s(b.dic)) dic = s(b.dic);
    }
  }
  if (firma) {
    nazev = s(firma.nazev);
    ico = s(firma.ico);
    platce = volby.servisPlatce && firma.platce_dph === true;
    dic = firma.platce_dph === true ? s(firma.dic) : null;
    zapis = s(firma.zapis_rejstrik);
    if (s(firma.adresa_ulice) || s(firma.adresa_mesto) || s(firma.adresa_psc)) [ulice, mesto, psc] = [s(firma.adresa_ulice), s(firma.adresa_mesto), s(firma.adresa_psc)];
  }
  return { id: s(firma?.id) ?? ID_HLAVNI_FIRMY, nazev, ico, dic, platce, sidlo: adresa(ulice, mesto, psc), ulice, mesto, psc, zapis };
}

/** Tvar `company` v odpovědích API objednávek (docs/api/openapi.yaml, PrijemceZakazky). */
export function prijemceProApi(p: PrijemceUplny, den: string | null) {
  return {
    id: p.id,
    name: p.nazev,
    ico: p.ico,
    dic: p.dic,
    vat_payer: p.platce,
    address: p.sidlo,
    address_street: p.ulice,
    address_city: p.mesto,
    address_zip: p.psc,
    register_entry: p.zapis,
    ...(den ? { valid_on: den } : {}),
  };
}

/** Dnešní den v Praze (RRRR-MM-DD) – podle něj se vyhodnocují pravidla firem. */
export function denVPraze(kdy: Date = new Date()): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Prague", year: "numeric", month: "2-digit", day: "2-digit" }).format(kdy);
}
