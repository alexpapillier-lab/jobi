/**
 * API na faktury – validace těla, výpočet, dodavatel, tvar odpovědi
 * (supabase/functions/_shared/fakturyApi.ts) a průchod Workerem
 * api.appjobi.com (faktury se nesmí cachovat, HTML dostane text/html + CSP).
 *
 * Databázová část (číslování, vazby na cizí servis, stavy, webhooky) je
 * v supabase/tests/api_faktury.sql, izolace přes edge funkci v
 * supabase/tests/izolace_edge.json.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  adresaFaktury,
  cenaBezDph,
  dekodujKurzor,
  dnesVPraze,
  fakturaProApi,
  jeDatum,
  kodujKurzor,
  nazevPdf,
  overFiltr,
  overNovouFakturu,
  overZmenuStavu,
  polozkyDoDb,
  sloupceDodavatele,
  soucty,
  udajeDodavatele,
  vsZCisla,
  type Kontext,
  type RadekFaktury,
} from "../../supabase/functions/_shared/fakturyApi";
import { modulyProRozsah, ocistiRozsahy } from "../../supabase/functions/_shared/tokeny";
import { invoiceNumberToVS } from "./invoiceNumbering";
// @ts-expect-error -- Worker je čistý JS bez typů
import worker from "../../infra/cloudflare/jobi-api-worker.js";

const PLATCE: Kontext = { platceDph: true, vychoziSazba: 21, vychoziStav: "draft", dnes: "2027-01-06" };
const NEPLATCE: Kontext = { ...PLATCE, platceDph: false, vychoziSazba: 0 };
const polozka = { name: "Výměna displeje", qty: 1, unit_price: 1000, vat_rate: 21 };

describe("overNovouFakturu", () => {
  it("minimální faktura: výchozí stav ze servisu, splatnost 14 dní, DUZP = vystavení", () => {
    const r = overNovouFakturu({ customer: { name: "Jan Novák" }, items: [polozka] }, PLATCE);
    expect(r.chyby).toEqual([]);
    expect(r.faktura).toMatchObject({ kind: "invoice", status: "draft", issue_date: "2027-01-06", due_date: "2027-01-20", taxable_date: "2027-01-06", currency: "CZK" });
    expect(r.faktura!.items[0]).toEqual({ name: "Výměna displeje", qty: 1, unit: "ks", unit_price: 1000, vat_rate: 21 });
  });

  it("status v požadavku přebije výchozí stav servisu", () => {
    expect(overNovouFakturu({ status: "issued", customer: { name: "A" }, items: [polozka] }, PLATCE).faktura?.status).toBe("issued");
    expect(overNovouFakturu({ items: [polozka] }, { ...PLATCE, vychoziStav: "issued" }).chyby).toContain("Pro vystavení je povinný odběratel (customer.name nebo customer_id)");
    expect(overNovouFakturu({ status: "paid", items: [polozka] }, PLATCE).chyby[0]).toMatch(/status musí být draft/);
  });

  it("neplátce DPH: sazba 0 automaticky, jiná sazba je chyba (ne tichá oprava)", () => {
    expect(overNovouFakturu({ items: [{ name: "Oprava", unit_price: 500 }] }, NEPLATCE).faktura?.items[0].vat_rate).toBe(0);
    expect(overNovouFakturu({ items: [polozka] }, NEPLATCE).chyby[0]).toMatch(/není plátce DPH/);
  });

  it("plátce: jen sazby 0, 12, 21 %", () => {
    expect(overNovouFakturu({ items: [{ ...polozka, vat_rate: 15 }] }, PLATCE).chyby[0]).toMatch(/0, 12, 21/);
    expect(overNovouFakturu({ items: [{ ...polozka, vat_rate: 12 }] }, PLATCE).chyby).toEqual([]);
  });

  it("ceny s DPH se převedou na základ stejně jako v aplikaci", () => {
    const r = overNovouFakturu({ prices_include_vat: true, items: [{ name: "Displej", unit_price: 1210, vat_rate: 21 }] }, PLATCE);
    expect(r.faktura!.items[0].unit_price).toBe(1000);
    expect(soucty(r.faktura!.items, "CZK")).toEqual({ subtotal: 1000, vat_amount: 210, total: 1210, rounding: 0 });
    expect(cenaBezDph(99.9, 21, true)).toBe(82.56);
    expect(cenaBezDph(99.9, 0, true)).toBe(99.9);
  });

  it("dobropis: potřebuje původní fakturu a nekladnou částku; faktura nesmí být záporná", () => {
    expect(overNovouFakturu({ kind: "credit_note", items: [{ ...polozka, unit_price: -1000 }] }, PLATCE).chyby).toContain("Dobropis potřebuje related_invoice (id nebo číslo původní faktury)");
    expect(overNovouFakturu({ kind: "credit_note", related_invoice: "FV2027-0001", items: [polozka] }, PLATCE).chyby).toContain("Dobropis musí mít zápornou nebo nulovou částku");
    expect(overNovouFakturu({ kind: "credit_note", related_invoice: "FV2027-0001", items: [{ ...polozka, unit_price: -1000 }] }, PLATCE).chyby).toEqual([]);
    expect(overNovouFakturu({ items: [{ ...polozka, unit_price: -1 }] }, PLATCE).chyby[0]).toMatch(/zápornou částku/);
  });

  it("množství musí být kladné (záporná je cena)", () => {
    expect(overNovouFakturu({ items: [{ ...polozka, qty: 0 }] }, PLATCE).chyby[0]).toMatch(/větší než 0/);
    expect(overNovouFakturu({ items: [{ ...polozka, qty: -1 }] }, PLATCE).chyby[0]).toMatch(/qty musí být mezi/);
  });

  it("zálohová faktura nemá DUZP", () => {
    expect(overNovouFakturu({ kind: "proforma", items: [polozka] }, PLATCE).faktura?.taxable_date).toBeNull();
    expect(overNovouFakturu({ kind: "proforma", taxable_date: "2027-01-06", items: [polozka] }, PLATCE).chyby[0]).toMatch(/nemá taxable_date/);
  });

  it("data, splatnost, měna, e-mail a IČO se kontrolují", () => {
    const r = overNovouFakturu({
      issue_date: "2027-02-30", due_date: "2027-01-01", currency: "USD",
      customer: { name: "A", email: "nejde", ico: "123" }, items: [polozka],
    }, PLATCE);
    expect(r.chyby).toEqual(expect.arrayContaining([
      "issue_date musí být datum YYYY-MM-DD",
      "currency musí být jedno z: CZK, EUR",
      "customer.email není platný e-mail",
      "customer.ico musí mít 8 číslic",
    ]));
    expect(overNovouFakturu({ due_days: 30, items: [polozka] }, PLATCE).faktura?.due_date).toBe("2027-02-05");
    expect(overNovouFakturu({ due_days: 30, due_date: "2027-02-01", items: [polozka] }, PLATCE).chyby[0]).toMatch(/buď due_date, nebo due_days/);
    expect(overNovouFakturu({ issue_date: "2027-01-10", due_date: "2027-01-09", items: [polozka] }, PLATCE).chyby[0]).toMatch(/nesmí být před/);
  });

  it("nedovolí vlastní číslo ani service_id – takové klíče se ignorují", () => {
    const r = overNovouFakturu({ number: "FV1", service_id: "00000000-0000-0000-0000-000000000000", items: [polozka] }, PLATCE);
    expect(r.faktura).not.toHaveProperty("number");
    expect(r.faktura).not.toHaveProperty("service_id");
  });

  it("strop položek a prázdné tělo", () => {
    expect(overNovouFakturu({ items: Array.from({ length: 101 }, () => polozka) }, PLATCE).chyby[0]).toMatch(/nejvýš 100/);
    expect(overNovouFakturu(null, PLATCE).chyby[0]).toMatch(/objekt faktury/);
    expect(overNovouFakturu({ items: [] }, PLATCE).chyby[0]).toMatch(/neprázdné pole/);
    expect(overNovouFakturu({ items: [{ unit_price: 1 }] }, PLATCE).chyby[0]).toMatch(/name je povinné/);
  });

  it("vazby jen jako UUID; order_code jen u faktury", () => {
    expect(overNovouFakturu({ firma_id: "B", items: [polozka] }, PLATCE).chyby[0]).toMatch(/firma_id musí být id/);
    expect(overNovouFakturu({ kind: "proforma", order_code: "Z-1", items: [polozka] }, PLATCE).chyby[0]).toMatch(/jde jen u běžné faktury/);
  });
});

describe("výpočet a číslo", () => {
  it("položky do databáze s cenou řádku ze sdíleného výpočtu", () => {
    expect(polozkyDoDb([{ name: "A", qty: 0.5, unit: "h", unit_price: -100.01, vat_rate: 21 }])[0]).toMatchObject({ sort_order: 0, line_total: -50.01 });
  });
  it("koruny se zaokrouhlují, eura ne", () => {
    const it = [{ name: "A", qty: 1, unit: "ks", unit_price: 82.56, vat_rate: 21 }];
    expect(soucty(it, "CZK").total).toBe(100);
    expect(soucty(it, "EUR").total).toBe(99.9);
  });
  it("VS stejný jako v aplikaci", () => {
    for (const [c, k] of [["FV2027-0001", "invoice"], ["ZFB2027-0012", "proforma"], ["DB2027-0003", "credit_note"]] as const) {
      expect(vsZCisla(c, k)).toBe(invoiceNumberToVS(c, k));
    }
  });
  it("dnešek v Praze, ne v UTC", () => {
    expect(dnesVPraze(new Date("2027-01-06T23:30:00Z"))).toBe("2027-01-07");
    expect(jeDatum("2027-02-29")).toBe(false);
    expect(jeDatum("2028-02-29")).toBe(true);
  });
});

describe("dodavatel", () => {
  const firma = { name: "Servis s.r.o.", ico: "11111111", dic: "CZ11111111", addressStreet: "Hlavní 1", addressCity: "Plzeň", addressZip: "30100", bankAccount: "123/0100", email: "a@servis.cz" };
  it("pobočka s vlastním IČO přepíše i DIČ, firma (více IČO) přepíše vše", () => {
    const sPobockou = udajeDodavatele(firma, { ico: "22222222", dic: "", address_city: "Brno", address_street: "Nová 2", address_zip: "60200" }, null);
    expect(sPobockou).toMatchObject({ ico: "22222222", dic: "", addressCity: "Brno", name: "Servis s.r.o." });
    const sFirmou = udajeDodavatele(firma, null, { nazev: "Druhá s.r.o.", ico: "33333333", dic: null, bank_account: "999/0300" });
    expect(sFirmou).toMatchObject({ name: "Druhá s.r.o.", ico: "33333333", dic: "", bankAccount: "999/0300", addressCity: "Plzeň" });
    // Neplátce DPH bez DIČ, zápis v rejstříku firmy (companyDataForFirma).
    expect(udajeDodavatele(firma, null, { nazev: "Třetí s.r.o.", dic: "CZ44444444", platce_dph: false, zapis_rejstrik: "OR C 1" })).toMatchObject({ dic: "", registration: "OR C 1" });
    expect(udajeDodavatele(firma, null, { nazev: "Čtvrtá s.r.o.", dic: "CZ55555555", platce_dph: true })).toMatchObject({ dic: "CZ55555555" });
  });
  it("sloupce supplier_* jako dodavatelZFirmy v aplikaci", () => {
    expect(sloupceDodavatele(firma)).toMatchObject({ supplier_name: "Servis s.r.o.", supplier_address: "Hlavní 1, Plzeň, 30100", supplier_swift: null });
  });
});

describe("změna stavu, adresa, seznam", () => {
  it("akce a adresa faktury", () => {
    expect(overZmenuStavu({ number: "FV2027-0001", action: "paid", payment_method: "card" }).zmena).toMatchObject({ ref: { number: "FV2027-0001" }, action: "paid", payment_method: "card" });
    expect(overZmenuStavu({ number: "FV1", action: "delete" }).chyby[0]).toMatch(/action musí být/);
    expect(overZmenuStavu({ action: "paid" }).chyby).toContain("Chybí id, number nebo external_id faktury");
    expect(overZmenuStavu({ id: "x", action: "paid" }).chyby).toContain("id musí být UUID faktury");
    expect(overZmenuStavu({ number: "FV1", external_id: "E", action: "paid" }).chyby).toContain("Fakturu adresujte jen jedním z id, number, external_id");
    expect(overZmenuStavu({ number: "FV1", action: "cancel", payment_method: "card" }).chyby[0]).toMatch(/jen s action: paid/);
    const chyby: string[] = [];
    expect(adresaFaktury({ external_id: "  ESHOP-1 " }, chyby)).toEqual({ external_id: "ESHOP-1" });
  });
  it("filtr seznamu a kurzor", () => {
    const k = kodujKurzor("2027-01-06T10:00:00.000Z", "af000000-0000-0000-0000-000000000001");
    expect(k).not.toMatch(/[+/=]/);
    expect(dekodujKurzor(k)).toEqual({ at: "2027-01-06T10:00:00.000Z", id: "af000000-0000-0000-0000-000000000001" });
    expect(dekodujKurzor("nesmysl")).toBeNull();
    expect(overFiltr(new URLSearchParams("status=paid&limit=10")).filtr).toMatchObject({ status: "paid", limit: 10 });
    expect(overFiltr(new URLSearchParams("limit=1000")).chyby[0]).toMatch(/1–100/);
    expect(overFiltr(new URLSearchParams("status=smazano&cursor=xx")).chyby).toHaveLength(2);
  });
});

describe("odpověď", () => {
  const radek = {
    id: "af000000-0000-0000-0000-000000000001", kind: "invoice", status: "issued", number: "FV2027-0001", variable_symbol: "120270001",
    api_external_id: "ESHOP-1", zdroj: "api", customer_id: null, ticket_id: null, related_invoice_id: null, firma_id: null, branch_id: null,
    issue_date: "2027-01-06", due_date: "2027-01-20", taxable_date: "2027-01-06", paid_at: null, payment_method: null, currency: "CZK",
    subtotal: 1000, vat_amount: 210, total: 1210, rounding: 0, notes: null,
    supplier_name: "Servis", supplier_ico: null, supplier_dic: null, supplier_address: null, supplier_email: null, supplier_phone: null,
    supplier_bank_account: "19-2000145399/0800", supplier_iban: null, supplier_swift: null,
    customer_name: "Jan", customer_ico: null, customer_dic: null, customer_address: null, customer_email: null, customer_phone: null,
    created_at: "2027-01-06T10:00:00Z", updated_at: "2027-01-06T10:00:00Z",
  } as RadekFaktury;
  it("detail s položkami a QR platbou (IBAN z čísla účtu)", () => {
    const o = fakturaProApi(radek, [{ sort_order: 0, name: "A", qty: 1, unit: "ks", unit_price: 1000, vat_rate: 21, line_total: 1000 }], { platceDph: true });
    expect(o).toMatchObject({ source: "api", total: 1210, items: [{ name: "A", line_total: 1000 }] });
    expect(o.qr_payment).toMatch(/^SPD\*1\.0\*ACC:CZ\d{22}\*AM:1210\.00\*CC:CZK\*X-VS:120270001/);
  });
  it("seznam bez položek; dobropis bez QR", () => {
    expect(fakturaProApi(radek, null, { platceDph: true })).not.toHaveProperty("items");
    expect(fakturaProApi({ ...radek, kind: "credit_note", total: -1210 }, [], { platceDph: true }).qr_payment).toBeNull();
  });
  it("název PDF bez diakritiky a lomítek", () => {
    expect(nazevPdf("proforma", "ZF2027/1")).toBe("Zalohova-faktura-ZF2027-1.pdf");
  });
});

describe("rozsahy tokenu", () => {
  it("faktury potřebují doplněk API i Fakturaci", () => {
    expect(modulyProRozsah("invoices:write")).toEqual(["api_catalog", "invoices"]);
    expect(modulyProRozsah("invoices:read")).toEqual(["api_catalog", "invoices"]);
    expect(modulyProRozsah("orders")).toEqual(["api_catalog"]);
    expect(ocistiRozsahy(["invoices:read", "invoices:delete"])).toEqual(["invoices:read"]);
  });
});

describe("Worker api.appjobi.com – faktury", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("GET faktury jde vždy na původ, i s tokenem, a necachuje se", async () => {
    const fetchMock = vi.fn(async () => new Response('{"invoices":[]}', { headers: { "Content-Type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    const match = vi.fn();
    vi.stubGlobal("caches", { default: { match, put: vi.fn() } });
    const r = await worker.fetch(new Request("https://api.appjobi.com/v1/invoices?status=paid", { headers: { Authorization: "Bearer jobi_x" } }), {}, { waitUntil() {} });
    expect(r.headers.get("X-Jobi-Cache")).toBe("BYPASS");
    expect(r.headers.get("Cache-Control")).toBe("no-store");
    expect(match).not.toHaveBeenCalled();
    const pozadavek = (fetchMock.mock.calls[0] as unknown[])[0] as Request;
    expect(pozadavek.url).toBe("https://ijtvcgolsdsrquqbvjrz.supabase.co/functions/v1/api-invoices?status=paid");
    expect(pozadavek.headers.get("Authorization")).toBe("Bearer jobi_x");
  });

  it("tisknutelné HTML dostane text/html jen se sandbox CSP", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html></html>", { headers: { "Content-Type": "text/plain", "X-Jobi-Html": "1" } })));
    const r = await worker.fetch(new Request("https://api.appjobi.com/v1/invoices/html?id=x"), {}, { waitUntil() {} });
    expect(r.headers.get("Content-Type")).toBe("text/html; charset=utf-8");
    expect(r.headers.get("Content-Security-Policy")).toMatch(/^sandbox allow-scripts/);
  });

  it("jiná cesta HTML nedostane", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html></html>", { headers: { "Content-Type": "text/plain", "X-Jobi-Html": "1" } })));
    const r = await worker.fetch(new Request("https://api.appjobi.com/v1/invoices?id=x"), {}, { waitUntil() {} });
    expect(r.headers.get("Content-Type")).toBe("text/plain");
  });
});

describe("splatnost faktury z API", () => {
  const telo = { customer: { name: "Jan Novák" }, issue_date: "2027-01-15", items: [{ name: "Oprava", unit_price: 100 }] };
  it("bez due_date a due_days platí výchozí splatnost servisu, bez nastavení 14 dní", () => {
    expect(overNovouFakturu(telo, PLATCE).faktura?.due_date).toBe("2027-01-29");
    expect(overNovouFakturu(telo, { ...PLATCE, splatnostDni: 30 }).faktura?.due_date).toBe("2027-02-14");
  });
  it("co pošle program, má přednost před nastavením", () => {
    expect(overNovouFakturu({ ...telo, due_days: 7 }, { ...PLATCE, splatnostDni: 30 }).faktura?.due_date).toBe("2027-01-22");
    expect(overNovouFakturu({ ...telo, due_date: "2027-03-01" }, { ...PLATCE, splatnostDni: 30 }).faktura?.due_date).toBe("2027-03-01");
  });
});
