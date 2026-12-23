/**
 * DPH u cen zadaných s daní („shora“, § 37 písm. b zákona o DPH): daň je
 * rozdíl ceny s daní a základu. Doklady bez ceny s daní se počítají jako dřív.
 */
import { describe, expect, it } from "vitest";
import { cenyZCenySDph, computeLine, computeTotals, pocitaSeShora } from "./invoiceMath";
import { cenyRadku } from "../../supabase/functions/_shared/fakturaZeZakazky";
import { overNovouFakturu, polozkyDoDb } from "../../supabase/functions/_shared/fakturyApi";
import { invoiceDocumentData } from "./documentData";

const radek = (cenaSDph: number, qty = 1, sazba = 21) => ({ name: "Oprava", qty, unit: "ks", vat_rate: sazba, ...cenyZCenySDph(cenaSDph, sazba) });

describe("výpočet DPH shora", () => {
  it("oprava za 100 Kč s daní dá doklad na 100 Kč", () => {
    const l = computeLine(radek(100));
    expect([l.line_total, l.line_vat]).toEqual([82.64, 17.36]);
    const t = computeTotals([radek(100)]);
    expect([t.subtotal, t.vat_amount, t.total, t.rounding]).toEqual([82.64, 17.36, 100, 0]);
  });
  it("deset oprav po 100 Kč dá 1 000 Kč bez zaokrouhlení", () => {
    const t = computeTotals(Array.from({ length: 10 }, () => radek(100)));
    expect([t.total, t.rounding]).toEqual([1000, 0]);
  });
  it("množství se násobí cenou s daní, základ se dopočítá z částky řádku", () => {
    const l = computeLine(radek(100, 3));
    expect([l.line_total, l.line_vat]).toEqual([247.93, 52.07]);
  });
  it("sleva a dobropis (záporná cena) vyjdou zrcadlově", () => {
    const l = computeLine(radek(-100));
    expect([l.line_total, l.line_vat]).toEqual([-82.64, -17.36]);
    expect(computeTotals([radek(100), radek(-100)]).total).toBe(0);
  });
  it("snížená sazba 12 %", () => {
    const l = computeLine(radek(112, 1, 12));
    expect([l.line_total, l.line_vat]).toEqual([100, 12]);
  });
  it("řádek bez ceny s daní se počítá jako dřív – starší doklady se nemění", () => {
    const l = computeLine({ name: "Oprava", qty: 1, unit: "ks", unit_price: 82.64, vat_rate: 21 });
    expect([l.line_total, l.line_vat]).toEqual([82.64, 17.35]);
    expect(computeLine({ name: "Oprava", qty: 1, unit: "ks", unit_price: 82.64, vat_rate: 21, unit_price_gross: null }).line_vat).toBe(17.35);
  });
  it("neplátce (sazba 0) cenu s daní nenese", () => {
    expect(cenyZCenySDph(100, 0)).toEqual({ unit_price: 100 });
    expect(pocitaSeShora({ unit_price_gross: 100, vat_rate: 0 })).toBe(false);
  });
});

describe("kde se cena s daní bere a kam se zapisuje", () => {
  it("faktura ze zakázky: jen když má servis ceny oprav s DPH", () => {
    expect(cenyRadku(100, { sazba: 21, cenySDph: true })).toEqual({ unit_price: 82.64, unit_price_gross: 100 });
    expect(cenyRadku(100, { sazba: 21, cenySDph: false })).toEqual({ unit_price: 100 });
    expect(cenyRadku(100, { sazba: 0, cenySDph: true })).toEqual({ unit_price: 100 });
  });
  it("API s prices_include_vat počítá shora, bez něj zdola", () => {
    const k = { platceDph: true, vychoziSazba: 21, vychoziStav: "draft", dnes: "2027-01-06" } as never;
    const telo = { customer: { name: "Jan Novák" }, items: [{ name: "Oprava", unit_price: 100 }] };
    const s = overNovouFakturu({ ...telo, prices_include_vat: true }, k).faktura!;
    expect(computeTotals(s.items, "EUR").total).toBe(100);
    expect(polozkyDoDb(s.items)[0]).toMatchObject({ unit_price: 82.64, line_total: 82.64, unit_price_gross: 100 });
    const z = overNovouFakturu(telo, k).faktura!;
    expect(computeTotals(z.items, "EUR").total).toBe(121);
    expect(polozkyDoDb(z.items)[0]).not.toHaveProperty("unit_price_gross");
  });
  it("rekapitulace DPH na dokladu sedí s hlavičkou i u řádku s množstvím", () => {
    const polozky = polozkyDoDb([radek(100, 3)]);
    const d = invoiceDocumentData({ number: "FV1", kind: "invoice", currency: "CZK", issue_date: "2027-01-05", subtotal: 247.93, vat_amount: 52.07, total: 300, rounding: 0 } as never, polozky as never, { name: "Servis", ico: "12345678" } as never, true);
    expect(d.totals?.vatBreakdown).toEqual([{ rate: 21, base: 247.93, vat: 52.07 }]);
  });
});

describe("datum zdanitelného plnění", () => {
  it("je den, kdy plnění skončilo, v pražském čase", async () => {
    const { duzp } = await import("./souhrnnaFaktura");
    expect(duzp("2027-01-12T15:00:00Z", "2027-01-15")).toBe("2027-01-12");
    // 31. 1. 23:30 UTC je v Praze už 1. 2.
    expect(duzp("2027-01-31T23:30:00Z", "2027-02-03")).toBe("2027-02-01");
    // Měsíční souhrn vzniká prvního dne dalšího měsíce: plnění je poslední den období.
    expect(duzp(new Date("2027-01-31T22:59:59.999Z"), "2027-02-01")).toBe("2027-01-31");
  });
  it("nejpozději den vystavení; bez známého dne plnění také", async () => {
    const { duzp } = await import("./souhrnnaFaktura");
    expect(duzp("2027-03-01T10:00:00Z", "2027-02-20")).toBe("2027-02-20");
    expect(duzp(null, "2027-02-20")).toBe("2027-02-20");
    expect(duzp("nesmysl", "2027-02-20")).toBe("2027-02-20");
  });
});

describe("data konceptu při vystavení", () => {
  const koncept = { created_at: "2027-01-05T09:00:00Z", issue_date: "2027-01-05", due_date: "2027-01-19" };
  it("starší koncept dostane dnešní datum vystavení a splatnost posunutou o stejný počet dní", async () => {
    const { dataPriVystaveni } = await import("./souhrnnaFaktura");
    expect(dataPriVystaveni(koncept, "2027-01-26")).toEqual({ issue_date: "2027-01-26", due_date: "2027-02-09" });
    // Přes hranici roku i měsíce s 28 dny.
    expect(dataPriVystaveni({ created_at: "2026-12-30T09:00:00Z", issue_date: "2026-12-30", due_date: "2027-01-13" }, "2027-02-27")).toEqual({ issue_date: "2027-02-27", due_date: "2027-03-13" });
  });
  it("dnešní koncept, datum před vznikem konceptu a datum do budoucna se nemění", async () => {
    const { dataPriVystaveni } = await import("./souhrnnaFaktura");
    expect(dataPriVystaveni(koncept, "2027-01-05")).toBeNull();
    expect(dataPriVystaveni({ ...koncept, issue_date: "2026-12-31" }, "2027-01-26")).toBeNull();
    expect(dataPriVystaveni({ ...koncept, issue_date: "2027-02-10" }, "2027-01-26")).toBeNull();
    expect(dataPriVystaveni({ issue_date: "2027-01-05" }, "2027-01-26")).toBeNull();
  });
  it("bez splatnosti se posune jen datum vystavení", async () => {
    const { dataPriVystaveni } = await import("./souhrnnaFaktura");
    expect(dataPriVystaveni({ ...koncept, due_date: null }, "2027-01-26")).toEqual({ issue_date: "2027-01-26", due_date: null });
  });
});
