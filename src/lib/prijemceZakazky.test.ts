import { describe, expect, it } from "vitest";
import { denVPraze, prijemceProApi, prijemceUplny, prijemceZakazky, textPrijemce } from "../../supabase/functions/_shared/prijemceZakazky";
import { companyDataForBranch, type Branch } from "./branches";
import { companyDataForFirma, mapFirma } from "./firmy";

/**
 * Kdo zakázku přijímá – náhled ve webovém formuláři objednávky a odpověď
 * po odeslání (víc firem v servisu). Musí sedět se zakázkovým listem:
 * firma bez vlastní adresy má sídlo provozovny, hlavní firma = Údaje firmy.
 */
const cd = { name: "Servis Praha", ico: "12345678", addressStreet: "Ulice 1", addressCity: "Praha", addressZip: "11000" };

describe("příjemce zakázky", () => {
  it("firma z pravidel: její název, IČO a adresa", () => {
    const p = prijemceZakazky({ nazev: "Firma A", ico: "87654321", adresa_ulice: "Jiná 2", adresa_mesto: "Brno", adresa_psc: "60200" }, cd);
    expect(p).toEqual({ nazev: "Firma A", ico: "87654321", sidlo: "Jiná 2, 60200 Brno" });
    expect(textPrijemce(p)).toBe("Zakázku přijímá: Firma A, IČO 87654321, sídlo Jiná 2, 60200 Brno.");
  });

  it("firma bez adresy a IČO: sídlo provozovny, IČO se nevypisuje", () => {
    const p = prijemceZakazky({ nazev: "Nová s.r.o.", ico: null }, cd);
    expect(p).toEqual({ nazev: "Nová s.r.o.", ico: null, sidlo: "Ulice 1, 11000 Praha" });
    expect(textPrijemce(p)).toBe("Zakázku přijímá: Nová s.r.o., sídlo Ulice 1, 11000 Praha.");
  });

  it("hlavní firma: Údaje firmy, bez názvu název servisu", () => {
    expect(prijemceZakazky(null, cd)).toEqual({ nazev: "Servis Praha", ico: "12345678", sidlo: "Ulice 1, 11000 Praha" });
    expect(prijemceZakazky(null, {}, "Jobi servis")).toEqual({ nazev: "Jobi servis", ico: null, sidlo: null });
  });
});

/**
 * Úplný příjemce pro API objednávek (preview=company): musí dát totéž, co
 * vytiskne aplikace – companyDataForFirma(companyDataForBranch(cd, pobočka), firma).
 */
describe("příjemce zakázky pro API – shoda s doklady z aplikace", () => {
  const udaje = { name: "Servis Praha", ico: "12345678", dic: "CZ12345678", registration: "zapsán v živnostenském rejstříku", addressStreet: "Ulice 1", addressCity: "Praha", addressZip: "11000" };
  const pobockaDb = { company_name: "Pobočka Jih s.r.o.", ico: "55555555", dic: "", address_street: "Jižní 5", address_city: "Brno", address_zip: "60200" };
  const pobockaBezSubjektu = { company_name: "", ico: "", dic: "", address_street: "Severní 9", address_city: "Liberec", address_zip: "46001" };
  const firmaDb = { id: "f1", service_id: "s1", nazev: "Opravy B s.r.o.", kod: "B", ico: "22222222", dic: "CZ22222222", adresa_ulice: "", adresa_mesto: "", adresa_psc: "", zapis_rejstrik: "C 12345 vedená u MS v Praze", platce_dph: false };
  const firmaPlatce = { ...firmaDb, id: "f2", platce_dph: true, adresa_ulice: "Sídlo B 2", adresa_mesto: "Praha", adresa_psc: "11000" };

  const pobockaApp = (b: typeof pobockaDb): Branch => ({ companyName: b.company_name, ico: b.ico, dic: b.dic, addressStreet: b.address_street, addressCity: b.address_city, addressZip: b.address_zip, phone: "", email: "", bankAccount: "", iban: "" }) as unknown as Branch;

  const pripady: [string, typeof firmaDb | null, typeof pobockaDb | null][] = [
    ["hlavní firma bez pobočky", null, null],
    ["hlavní firma na pobočce s vlastním subjektem", null, pobockaDb],
    ["hlavní firma na pobočce bez subjektu", null, pobockaBezSubjektu],
    ["další firma bez sídla na pobočce", firmaDb, pobockaDb],
    ["další firma se sídlem na pobočce", firmaPlatce, pobockaBezSubjektu],
    ["další firma bez pobočky", firmaDb, null],
  ];

  it.each(pripady)("%s", (_popis, firma, pobocka) => {
    const p = prijemceUplny(firma, udaje, { pobocka, servisPlatce: true });
    const doklad = companyDataForFirma(companyDataForBranch(udaje, pobocka ? pobockaApp(pobocka) : null), firma ? mapFirma(firma) : null) as Record<string, unknown>;
    expect({ nazev: p.nazev, ico: p.ico, dic: p.dic ?? "", ulice: p.ulice ?? "", mesto: p.mesto ?? "", psc: p.psc ?? "", zapis: p.zapis ?? "" }).toEqual({
      nazev: doklad.name, ico: doklad.ico, dic: doklad.dic ?? "", ulice: doklad.addressStreet ?? "", mesto: doklad.addressCity ?? "", psc: doklad.addressZip ?? "", zapis: doklad.registration ?? "",
    });
  });

  it("pobočka s vlastním subjektem: název a IČO pobočky, ne IČO hlavní firmy", () => {
    const p = prijemceUplny(null, udaje, { pobocka: pobockaDb, servisPlatce: true });
    expect(p).toMatchObject({ id: "main", nazev: "Pobočka Jih s.r.o.", ico: "55555555", dic: null, sidlo: "Jižní 5, 60200 Brno" });
  });

  it("další firma neplátce: bez DIČ, vat_payer false; plátce jen když je plátce i servis", () => {
    expect(prijemceUplny(firmaDb, udaje, { servisPlatce: true })).toMatchObject({ id: "f1", dic: null, platce: false, zapis: "C 12345 vedená u MS v Praze", sidlo: "Ulice 1, 11000 Praha" });
    expect(prijemceUplny(firmaPlatce, udaje, { servisPlatce: true })).toMatchObject({ id: "f2", dic: "CZ22222222", platce: true });
    expect(prijemceUplny(firmaPlatce, udaje, { servisPlatce: false }).platce).toBe(false);
  });

  it("tvar pro API: staré klíče name, ico, address zůstávají", () => {
    expect(prijemceProApi(prijemceUplny(firmaPlatce, udaje, { servisPlatce: true }), "2027-01-01")).toEqual({
      id: "f2", name: "Opravy B s.r.o.", ico: "22222222", dic: "CZ22222222", vat_payer: true,
      address: "Sídlo B 2, 11000 Praha", address_street: "Sídlo B 2", address_city: "Praha", address_zip: "11000",
      register_entry: "C 12345 vedená u MS v Praze", valid_on: "2027-01-01",
    });
    expect(prijemceProApi(prijemceUplny(null, {}, { nazevServisu: "Jobi servis", servisPlatce: false }), null)).toEqual({
      id: "main", name: "Jobi servis", ico: null, dic: null, vat_payer: false, address: null, address_street: null, address_city: null, address_zip: null, register_entry: null,
    });
  });

  it("den v Praze na hranici roku", () => {
    expect(denVPraze(new Date("2026-12-31T22:59:59Z"))).toBe("2026-12-31");
    expect(denVPraze(new Date("2026-12-31T23:00:00Z"))).toBe("2027-01-01");
    expect(denVPraze(new Date("2027-06-30T22:00:00Z"))).toBe("2027-07-01");
  });
});

describe("pobočka se stejným IČO jako hlavní firma je táž firma", () => {
  it("náhled firmy v API nechá DIČ i zápis v rejstříku hlavní firmy", () => {
    const p = prijemceUplny(null, { name: "Hlavní opravna s.r.o.", ico: "11111111", dic: "CZ11111111", registration: "OR C 1" }, { pobocka: { ico: "111 11 111", address_city: "Brno" }, servisPlatce: true });
    expect(p).toMatchObject({ dic: "CZ11111111", zapis: "OR C 1", mesto: "Brno" });
  });
});
