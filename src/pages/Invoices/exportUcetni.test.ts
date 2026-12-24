/**
 * Exporty pro účetní: Pohoda XML, CSV s položkami, CSV s rozpisem DPH.
 *
 * Účetní soubor načte do programu bez kontroly řádek po řádku – co je
 * v něm špatně, je špatně v účetnictví. Proto: koncept se nesmí vyvézt,
 * dobropis musí zůstat záporný, neplátce nesmí mít v dávce daň a text
 * odběratele nesmí rozbít XML ani spustit vzorec v Excelu.
 */
import { describe, it, expect } from "vitest";
import { csvPolozky, csvRozpisDph, nazevSouboru, pohodaXml, rozdelAdresu, rozpisDph, type PolozkyDokladu } from "./exportUcetni";
import type { Invoice } from "./types";

function doklad(p: Partial<Invoice>): Invoice {
  return {
    id: "i1",
    service_id: "s1",
    number: "FV2026-0001",
    variable_symbol: "120260001",
    status: "issued",
    kind: "invoice",
    issue_date: "2026-12-01",
    due_date: "2026-12-15",
    taxable_date: "2026-12-01",
    currency: "CZK",
    subtotal: 1500,
    vat_amount: 315,
    total: 1815,
    rounding: 0,
    customer_name: "Novák & syn <s.r.o.>",
    customer_ico: "123 45 678",
    customer_dic: "CZ12345678",
    customer_address: "Dlouhá 12, 110 00 Praha 1",
    supplier_ico: "87654321",
    ...p,
  } as Invoice;
}

const polozka = (name: string, qty: number, unit_price: number, vat_rate: number, sort_order = 0) => ({ name, qty, unit: "ks", unit_price, vat_rate, sort_order });

const volby = { icoDodavatele: "876 54 321", platce: () => true, idDavky: "davka-1" };

describe("Pohoda XML", () => {
  const polozky: PolozkyDokladu = new Map([["i1", [polozka("Díl", 2, 250, 21, 1), polozka("Výměna displeje", 1, 1000, 21, 0)]]]);

  it("vydaná faktura plátce: hlavička, odběratel a položky bez DPH se sazbou", () => {
    const v = pohodaXml([doklad({})], polozky, volby);
    expect(v.pocet).toBe(1);
    expect(v.xml).toContain('<dat:dataPack xmlns:dat="http://www.stormware.cz/schema/version_2/data.xsd"');
    expect(v.xml).toContain('version="2.0" id="davka-1" ico="87654321" application="Jobi"');
    expect(v.xml).toContain("<inv:invoiceType>issuedInvoice</inv:invoiceType>");
    expect(v.xml).toContain("<typ:numberRequested>FV2026-0001</typ:numberRequested>");
    expect(v.xml).toContain("<inv:symVar>120260001</inv:symVar>");
    expect(v.xml).toContain("<inv:date>2026-12-01</inv:date>");
    expect(v.xml).toContain("<inv:dateTax>2026-12-01</inv:dateTax>");
    expect(v.xml).toContain("<inv:dateDue>2026-12-15</inv:dateDue>");
    expect(v.xml).toContain("<typ:classificationVATType>inland</typ:classificationVATType>");
    expect(v.xml).toContain("<typ:ico>12345678</typ:ico>");
    expect(v.xml).toContain("<typ:street>Dlouhá 12</typ:street>");
    expect(v.xml).toContain("<typ:zip>11000</typ:zip>");
    expect(v.xml).toContain("<typ:city>Praha 1</typ:city>");
    expect(v.xml).toContain("<inv:quantity>2</inv:quantity>");
    expect(v.xml).toContain("<inv:rateVAT>high</inv:rateVAT>");
    expect(v.xml).toContain("<typ:unitPrice>250.00</typ:unitPrice>");
    expect(v.xml).toContain("<inv:payVAT>false</inv:payVAT>");
  });

  it("položky jdou v pořadí dokladu a text dokladu je první položka", () => {
    const v = pohodaXml([doklad({})], polozky, volby);
    expect(v.xml.indexOf("Výměna displeje</inv:text>")).toBeLessThan(v.xml.indexOf("<inv:text>Díl</inv:text>"));
    expect(v.xml).toContain("<inv:text>Výměna displeje</inv:text>\n    <inv:partnerIdentity>");
  });

  it("znaky & < > v názvu odběratele XML nerozbijí", () => {
    const v = pohodaXml([doklad({})], polozky, volby);
    expect(v.xml).toContain("<typ:company>Novák &amp; syn &lt;s.r.o.&gt;</typ:company>");
    expect(v.xml).not.toContain("<s.r.o.>");
  });

  it("neplátce: doklad se do DPH nezahrnuje a položky jsou bez sazby, i kdyby ji měly uloženou", () => {
    const v = pohodaXml([doklad({})], polozky, { ...volby, platce: () => false });
    expect(v.xml).toContain("<typ:classificationVATType>nonSubsume</typ:classificationVATType>");
    expect(v.xml).not.toContain("<inv:rateVAT>high</inv:rateVAT>");
    expect(v.xml).toContain("<inv:rateVAT>none</inv:rateVAT>");
  });

  it("dobropis zůstává záporný a odkazuje na původní fakturu", () => {
    const d = doklad({ id: "d1", number: "DB2026-0001", kind: "credit_note", related_invoice_id: "i1", total: -605 });
    const v = pohodaXml([d], new Map([["d1", [polozka("Oprava", 1, -500, 21)]]]), { ...volby, cislaSouvisejicich: new Map([["i1", "FV2026-0001"]]) });
    expect(v.xml).toContain("<inv:invoiceType>issuedCorrectiveTax</inv:invoiceType>");
    expect(v.xml).toContain("<inv:originalDocument>FV2026-0001</inv:originalDocument>");
    expect(v.xml).toContain("<typ:unitPrice>-500.00</typ:unitPrice>");
    expect(v.xml).toContain("<inv:quantity>1</inv:quantity>");
    expect(v.xml).toContain("<inv:text>Dobropis k faktuře FV2026-0001</inv:text>");
  });

  it("zálohová faktura nemá datum zdanitelného plnění", () => {
    const v = pohodaXml([doklad({ kind: "proforma", number: "ZF2026-0001", taxable_date: null })], polozky, volby);
    expect(v.xml).toContain("<inv:invoiceType>issuedAdvanceInvoice</inv:invoiceType>");
    expect(v.xml).not.toContain("<inv:dateTax>");
    expect(v.xml).toContain("<inv:dateAccounting>2026-12-01</inv:dateAccounting>");
  });

  it("koncept a stornovaný doklad v dávce nejsou – a ví se kolik", () => {
    const v = pohodaXml(
      [doklad({}), doklad({ id: "k", number: "KONCEPT-AAAA", status: "draft" }), doklad({ id: "s", number: "FV2026-0002", status: "cancelled" })],
      polozky,
      volby,
    );
    expect(v.pocet).toBe(1);
    expect(v.vynechano).toEqual({ koncepty: 1, stornovane: 1 });
    expect(v.ciziMena).toBe(0);
    expect(v.xml).not.toContain("KONCEPT-AAAA");
    expect(v.xml).not.toContain("FV2026-0002");
    // Příznak storna Pohoda při importu nepřijímá – v dávce nesmí být.
    expect(v.xml).not.toContain("inv:storno");
  });

  it("doklad v cizí měně jde s částkami v cizí měně a kódem měny, bez tuzemských částek", () => {
    const v = pohodaXml([doklad({ id: "e", number: "FV2026-0003", currency: "eur", rounding: 0 })], new Map([["e", polozky.get("i1") ?? []]]), volby);
    expect(v.pocet).toBe(1);
    expect(v.ciziMena).toBe(1);
    expect(v.xml).toContain("<inv:foreignCurrency><typ:currency><typ:ids>EUR</typ:ids></typ:currency><typ:amount>1</typ:amount></inv:foreignCurrency>");
    expect(v.xml).toMatch(/<inv:invoiceItem>[\s\S]*<inv:foreignCurrency><typ:unitPrice>[\d.]+<\/typ:unitPrice><\/inv:foreignCurrency>/);
    expect(v.xml).not.toContain("inv:homeCurrency");
    // Kurz Jobi neeviduje, do dávky se nevymýšlí.
    expect(v.xml).not.toContain("typ:rate");
  });

  it("dobropis plátce je opravný daňový doklad, neplátce prostý dobropis", () => {
    const d = doklad({ id: "d", number: "DB2026-0001", kind: "credit_note" });
    const p = new Map([["d", polozky.get("i1") ?? []]]);
    expect(pohodaXml([d], p, { ...volby, platce: () => true }).xml).toContain("<inv:invoiceType>issuedCorrectiveTax</inv:invoiceType>");
    expect(pohodaXml([d], p, { ...volby, platce: () => false }).xml).toContain("<inv:invoiceType>issuedCreditNotice</inv:invoiceType>");
  });

  it("úhrada hotově a kartou se přenese, jinak platební příkaz", () => {
    const zpusob = (p: Partial<Invoice>) => /<typ:paymentType>(\w+)</.exec(pohodaXml([doklad(p)], polozky, volby).xml)?.[1];
    expect(zpusob({ status: "paid", payment_method: "cash" })).toBe("cash");
    expect(zpusob({ status: "paid", payment_method: "card" })).toBe("creditcard");
    expect(zpusob({ status: "paid", payment_method: "transfer" })).toBe("draft");
    expect(zpusob({ status: "issued", payment_method: null })).toBe("draft");
  });

  it("zaokrouhlený doklad řekne Pohodě, ať zaokrouhlí také", () => {
    expect(pohodaXml([doklad({ rounding: 0.4 })], polozky, volby).xml).toContain("<inv:roundingDocument>math2one</inv:roundingDocument>");
    expect(pohodaXml([doklad({ rounding: 0 })], polozky, volby).xml).toContain("<inv:roundingDocument>none</inv:roundingDocument>");
  });

  it("jiná než dnešní sazba jde procentem", () => {
    const v = pohodaXml([doklad({})], new Map([["i1", [polozka("Kniha", 1, 100, 10)]]]), volby);
    expect(v.xml).toContain("<inv:percentVAT>10</inv:percentVAT>");
  });

  it("zkrácení nerozsekne emoji na neplatný znak", () => {
    const v = pohodaXml([doklad({})], new Map([["i1", [polozka("x".repeat(89) + "📱 displej", 1, 1, 21)]]]), volby);
    expect(v.xml).toContain(`<inv:text>${"x".repeat(89)}</inv:text>`);
    expect(() => encodeURIComponent(v.xml)).not.toThrow();
  });

  it("dlouhý text položky se zkrátí na délku, kterou Pohoda přijme", () => {
    const v = pohodaXml([doklad({})], new Map([["i1", [polozka("x".repeat(200), 1, 1, 21)]]]), volby);
    expect(v.xml).toContain(`<inv:text>${"x".repeat(90)}</inv:text>\n     <inv:quantity>`);
  });
});

describe("adresa pro Pohodu", () => {
  it("rozdělí ulici, PSČ a město", () => {
    expect(rozdelAdresu("Dlouhá 12, 110 00 Praha 1")).toEqual({ ulice: "Dlouhá 12", psc: "11000", mesto: "Praha 1" });
    expect(rozdelAdresu("Nádražní 5 30100 Plzeň")).toEqual({ ulice: "Nádražní 5", psc: "30100", mesto: "Plzeň" });
  });
  it("bez PSČ vezme poslední část jako město", () => {
    expect(rozdelAdresu("Dlouhá 12, Praha")).toEqual({ ulice: "Dlouhá 12", psc: "", mesto: "Praha" });
  });
  it("co rozdělit nejde, nechá v ulici; prázdná adresa je prázdná", () => {
    expect(rozdelAdresu("Dlouhá 12")).toEqual({ ulice: "Dlouhá 12", psc: "", mesto: "" });
    expect(rozdelAdresu(null)).toEqual({ ulice: "", psc: "", mesto: "" });
  });
});

describe("rozpis DPH", () => {
  it("sečte základ a daň po sazbách", () => {
    expect(rozpisDph([polozka("A", 1, 1000, 21), polozka("B", 2, 250, 21), polozka("C", 1, 100, 12), polozka("D", 1, 50, 0)])).toEqual([
      { sazba: 0, zaklad: 50, dan: 0 },
      { sazba: 12, zaklad: 100, dan: 12 },
      { sazba: 21, zaklad: 1500, dan: 315 },
    ]);
  });

  it("CSV má sloupce jen pro sazby, které se ve výběru vyskytují, a koncept vynechá", () => {
    const { csv, pocet } = csvRozpisDph(
      [doklad({}), doklad({ id: "k", number: "KONCEPT-X", status: "draft" })],
      new Map([["i1", [polozka("A", 1, 1000, 21), polozka("B", 2, 250, 21)]], ["k", [polozka("K", 1, 1, 12)]]]),
    );
    expect(pocet).toBe(1);
    const [hlavicka, radek] = csv.replace("\uFEFF", "").trim().split("\r\n");
    expect(hlavicka).toContain("Základ 21 %;DPH 21 %;Základ celkem");
    expect(hlavicka).not.toContain("12 %");
    expect(radek).toContain(";1500,00;315,00;1500,00;315,00;0,00;1815,00;CZK");
    expect(csv).not.toContain("KONCEPT-X");
  });
});

describe("CSV s položkami", () => {
  it("jeden řádek na položku se základem, daní a součtem", () => {
    const { csv, pocet } = csvPolozky([doklad({})], new Map([["i1", [polozka("Díl", 2, 250, 21, 1), polozka("Práce", 1.5, 400, 21, 0)]]]));
    expect(pocet).toBe(1);
    const radky = csv.replace("\uFEFF", "").trim().split("\r\n");
    expect(radky).toHaveLength(3);
    expect(radky[1]).toContain(";Práce;1,500;ks;400,00;21;600,00;126,00;726,00;CZK");
    expect(radky[2]).toContain(";Díl;2,000;ks;250,00;21;500,00;105,00;605,00;CZK");
  });

  it("text začínající rovnítkem se v Excelu nespustí jako vzorec", () => {
    const { csv } = csvPolozky([doklad({ customer_name: "=HYPERLINK(1)" })], new Map([["i1", [polozka("=1+1", 1, 1, 0)]]]));
    expect(csv).toContain(";'=HYPERLINK(1);");
    expect(csv).toContain(";'=1+1;");
  });
});

describe("název souboru", () => {
  it("bez diakritiky, s datem a správnou příponou", () => {
    expect(nazevSouboru("pohoda", "2026-12-22")).toBe("faktury_pohoda_2026-12-22.xml");
    expect(nazevSouboru("polozky", "2026-12-22")).toBe("faktury_polozky_2026-12-22.csv");
    expect(nazevSouboru("dph", "2026-12-22")).toBe("faktury_dph_2026-12-22.csv");
  });
});

describe("řádek s cenou zadanou s daní (počítaný shora)", () => {
  const shora = { name: "Oprava", qty: 1, unit: "ks", unit_price: 82.64, vat_rate: 21, sort_order: 0, unit_price_gross: 100 };
  it("rozpis DPH dá daň jako rozdíl ceny s daní a základu", () => {
    expect(rozpisDph([shora])).toEqual([{ sazba: 21, zaklad: 82.64, dan: 17.36 }]);
    expect(rozpisDph([{ ...shora, unit_price_gross: null }])).toEqual([{ sazba: 21, zaklad: 82.64, dan: 17.35 }]);
  });
  it("do Pohody jde s cenou včetně DPH a příznakem payVAT", () => {
    const v = pohodaXml([doklad({})], new Map([["i1", [shora]]]), volby);
    expect(v.xml).toContain("<inv:payVAT>true</inv:payVAT>");
    expect(v.xml).toContain("<typ:unitPrice>100.00</typ:unitPrice>");
  });
});
