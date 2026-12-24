import { describe, expect, it } from "vitest";
import {
  dphServisu,
  jmenoTechnikaS,
  odberatelZeZakazky,
  slozFakturuZakazky,
  slozSouhrnyZakaznika,
  type KontextFaktury,
  type ZakazkaProFakturu,
} from "../../supabase/functions/_shared/fakturyAutomaticky";
import { mesicVPraze, minulyMesicVPraze, polozkyFakturyZeZakazky, pulnocVPraze } from "../../supabase/functions/_shared/fakturaZeZakazky";
import { computeTotals } from "./invoiceMath";
import { konecnaCena, hrubaCena } from "./slevaZakazky";
import { opravyZJsonu } from "./souhrnnaFaktura";
import { jeStornoStav } from "./stornoStav";

const NEPLATCE = { sazba: 0, cenySDph: true };
const PLATCE_S_DPH = { sazba: 21, cenySDph: true };

const zakazka = (prepis: Partial<ZakazkaProFakturu> = {}): ZakazkaProFakturu => ({
  id: "t1",
  service_id: "s1",
  code: "SRV27000001",
  status: "issued",
  created_at: "2027-01-10T08:00:00Z",
  updated_at: "2027-01-12T15:00:00Z",
  completed_at: "2027-01-12T15:00:00Z",
  customer_id: "c1",
  customer_name: "Jan Novák",
  customer_company: null,
  customer_ico: null,
  customer_email: "jan@example.com",
  customer_phone: "+420777000111",
  customer_address_street: "Hlavní 1",
  customer_address_city: "Plzeň",
  customer_address_zip: "30100",
  device_label: "iPhone 13",
  performed_repairs: [{ name: "Výměna displeje", price: 2490 }, { name: "Baterie", price: 990 }],
  discount_type: "percentage",
  discount_value: 10,
  branch_id: null,
  firma_id: "f2",
  ...prepis,
});

const kontext = (prepis: Partial<KontextFaktury> = {}): KontextFaktury => ({
  dph: NEPLATCE,
  firmaServisu: { name: "Servis Alfa s.r.o.", ico: "11111111" },
  pobocka: null,
  firma: { nazev: "Firma Beta s.r.o.", kod: "B", ico: "22222222", dic: "", bank_account: "123/0100" },
  jmenoTechnika: jmenoTechnikaS("root-id"),
  dnes: "2027-01-15",
  ...prepis,
});

describe("položky faktury ze zakázky (ruční i automatická)", () => {
  it("opravy s modelem zařízení a sleva jako záporný řádek – součet = konečná cena zakázky", () => {
    const opravy = opravyZJsonu(zakazka().performed_repairs);
    const items = polozkyFakturyZeZakazky({ deviceLabel: "iPhone 13", opravy, discountType: "percentage", discountValue: 10 }, NEPLATCE);
    expect(items.map((i) => i.name)).toEqual(["iPhone 13 · Výměna displeje", "iPhone 13 · Baterie", "Sleva 10 %"]);
    expect(items[2].unit_price).toBe(-348);
    const cena = konecnaCena(hrubaCena(opravy), "percentage", 10);
    expect(computeTotals(items, "CZK").total_rounded).toBe(cena);
  });

  it("hodinová práce jako hodiny × sazba, bez jména majitele aplikace", () => {
    const opravy = opravyZJsonu([{ name: "Práce", type: "hourly", hodiny: 1.5, sazba: 600, price: 900, technik: "Petr" }]);
    const items = polozkyFakturyZeZakazky({ deviceLabel: null, opravy, discountType: null, discountValue: null }, NEPLATCE);
    expect(items).toEqual([{ name: "Práce (Petr)", qty: 1.5, unit: "h", unit_price: 600, vat_rate: 0 }]);
    const root = jmenoTechnikaS("root-id");
    expect(root({ technik: "Majitel", technikUserId: "ROOT-ID" })).toBeNull();
    expect(root({ technik: " Petr ", technikUserId: "x" })).toBe("Petr");
  });

  it("plátce s cenami s DPH: ceny na faktuře bez DPH, celkem stejné jako u zakázky", () => {
    const opravy = opravyZJsonu([{ name: "Displej", price: 1210 }]);
    const items = polozkyFakturyZeZakazky({ deviceLabel: "Pixel", opravy, discountType: "amount", discountValue: 121 }, PLATCE_S_DPH);
    expect(items[0].unit_price).toBe(1000);
    expect(items[1]).toMatchObject({ name: "Sleva", unit_price: -100, vat_rate: 21 });
    expect(computeTotals(items, "CZK").total_rounded).toBe(1089);
  });

  it("zakázka bez cen dá prázdný součet (SQL ji přeskočí jako 0 Kč)", () => {
    const f = slozFakturuZakazky(zakazka({ performed_repairs: [], discount_type: null, discount_value: null }), null, kontext());
    expect(f.total).toBe(0);
    expect(f.polozky).toEqual([]);
  });
});

describe("složení automatické faktury", () => {
  it("odběratel ze zakázky, dodavatel z firmy zakázky, splatnost 14 dní", () => {
    const f = slozFakturuZakazky(zakazka(), { id: "c1", dic: "CZ123", address_street: "Jiná 2" }, kontext());
    expect(f.faktura).toMatchObject({
      customer_name: "Jan Novák",
      customer_dic: "CZ123",
      customer_address: "Hlavní 1, Plzeň, 30100",
      customer_email: "jan@example.com",
      supplier_name: "Firma Beta s.r.o.",
      supplier_ico: "22222222",
      supplier_bank_account: "123/0100",
      issue_date: "2027-01-15",
      taxable_date: "2027-01-12",
      due_date: "2027-01-29",
      total: 3132,
    });
    expect(f.polozky.map((p) => p.sort_order)).toEqual([0, 1, 2]);
    expect(f.polozky.reduce((s, p) => s + p.line_total, 0)).toBe(3132);
  });

  it("firma odběratele, když zakázka nemá jméno; IČO bez mezer", () => {
    const o = odberatelZeZakazky(zakazka({ customer_name: " ", customer_company: "Alza a.s.", customer_ico: "2708 2440" }), null);
    expect(o.customer_name).toBe("Alza a.s.");
    expect(o.customer_ico).toBe("27082440");
  });

  it("s IČO je odběratelem firma, ne kontaktní osoba; bez IČO člověk", () => {
    const karta = { id: "c", name: "Jan Ukázka", company: "Ukázka s.r.o.", ico: "27082440", dic: "CZ27082440" };
    expect(odberatelZeZakazky(zakazka({ customer_name: "Jan Ukázka", customer_company: null, customer_ico: "27082440" }), karta)).toMatchObject({ customer_name: "Ukázka s.r.o.", customer_dic: "CZ27082440" });
    expect(odberatelZeZakazky(zakazka({ customer_name: "Jan Ukázka", customer_company: "Ukázka s.r.o.", customer_ico: null }), null).customer_name).toBe("Jan Ukázka");
  });

  it("karta s jiným IČO než zakázka: její firma ani DIČ se nepoužijí", () => {
    const karta = { id: "c", name: "Jan Ukázka", company: "Jiná s.r.o.", ico: "22222222", dic: "CZ22222222" };
    expect(odberatelZeZakazky(zakazka({ customer_name: "Jan Ukázka", customer_company: null, customer_ico: "27082440" }), karta)).toMatchObject({ customer_name: "Jan Ukázka", customer_ico: "27082440", customer_dic: null });
  });

  it("bez firmy zakázky je dodavatel firma servisu (přepsaná pobočkou)", () => {
    const f = slozFakturuZakazky(zakazka({ firma_id: null }), null, kontext({ firma: null, pobocka: { company_name: "Pobočka Praha", ico: "33333333" } }));
    expect(f.faktura.supplier_name).toBe("Pobočka Praha");
    expect(f.faktura.supplier_ico).toBe("33333333");
  });

  it("DPH servisu: neplátce má sazbu 0, chybějící nastavení = výchozí jako aplikace", () => {
    expect(dphServisu({ vat_payer: false, default_vat_rate: 21, prices_include_vat: true })).toEqual({ sazba: 0, cenySDph: true });
    expect(dphServisu(null)).toEqual({ sazba: 21, cenySDph: true });
    expect(dphServisu({ vat_payer: true, default_vat_rate: "12", prices_include_vat: false })).toEqual({ sazba: 12, cenySDph: false });
  });
});

describe("souhrnná faktura za měsíc", () => {
  const leden = mesicVPraze(2027, 1);
  const volby = (vyfakturovano = new Map<string, string>()) => ({
    obdobi: leden.obdobi,
    popisObdobi: leden.popis,
    jeKoncovy: (s: string) => s === "issued" || s === "cancelled",
    jeStorno: (s: string) => jeStornoStav(s),
    vyfakturovano,
    kontext: (firmaId: string | null) => kontext({ firma: firmaId ? { nazev: `Firma ${firmaId}`, kod: "B" } : null }),
  });
  const karta = { id: "c2", name: "Nákupčí", company: "Alza a.s.", ico: "27082440" };

  it("jedna faktura na firmu; storno, 0 Kč, mimo měsíc a vyfakturované se nezahrnou", () => {
    const zakazky = [
      zakazka({ id: "a", customer_id: "c2", firma_id: null, discount_type: null }),
      zakazka({ id: "b", customer_id: null, customer_ico: "2708 2440", firma_id: "f2", discount_type: null }),
      zakazka({ id: "c", customer_id: "c2", status: "cancelled", firma_id: null }),
      zakazka({ id: "d", customer_id: "c2", performed_repairs: [], firma_id: null }),
      zakazka({ id: "e", customer_id: "c2", completed_at: "2027-02-01T00:30:00+01:00", firma_id: null }),
      zakazka({ id: "f", customer_id: "c2", firma_id: null }),
      zakazka({ id: "g", customer_id: "jiny", firma_id: null }),
    ];
    const souhrny = slozSouhrnyZakaznika(zakazky, karta, volby(new Map([["f", "FV2027-0007"]])));
    expect(souhrny.map((s) => [s.firmaId, s.vazby.map((v) => v.ticket_id)])).toEqual([[null, ["a"]], ["f2", ["b"]]]);
    expect(souhrny[0].slozena.faktura).toMatchObject({ customer_name: "Alza a.s.", customer_ico: "27082440", supplier_name: "Servis Alfa s.r.o." });
    expect(souhrny[1].slozena.faktura.supplier_name).toBe("Firma f2");
    expect(souhrny[0].slozena.faktura.notes).toBe("Souhrnná faktura za 1 zakázku vydané v období 1. 1. 2027 – 31. 1. 2027.");
    expect(souhrny[0].vazby[0].castka).toBe(3480);
  });

  it("měsíc v pražském čase, i přes letní čas", () => {
    expect(leden.obdobi.start.toISOString()).toBe("2026-12-31T23:00:00.000Z");
    expect(leden.obdobi.end.toISOString()).toBe("2027-01-31T22:59:59.999Z");
    expect(pulnocVPraze(2027, 7, 1).toISOString()).toBe("2027-06-30T22:00:00.000Z");
    expect(mesicVPraze(2026, 12).klic).toBe("2026-12");
    expect(minulyMesicVPraze(new Date("2027-01-01T00:30:00+01:00"))).toEqual({ rok: 2026, mesic: 12 });
    expect(minulyMesicVPraze(new Date("2027-03-31T22:30:00Z"))).toEqual({ rok: 2027, mesic: 3 });
  });
});

describe("splatnost automatické faktury", () => {
  it("bere výchozí splatnost servisu z nastavení, bez ní 14 dní", () => {
    expect(slozFakturuZakazky(zakazka(), null, kontext()).faktura.due_date).toBe("2027-01-29");
    expect(slozFakturuZakazky(zakazka(), null, kontext({ splatnostDni: 30 })).faktura.due_date).toBe("2027-02-14");
    expect(slozFakturuZakazky(zakazka(), null, kontext({ splatnostDni: 0 })).faktura.due_date).toBe("2027-01-15");
  });
});
