/**
 * Přehled a filtry seznamu faktur.
 *
 * Dlaždice nahoře a filtr pod nimi musí ukazovat stejné číslo – dřív
 * dlaždice „Nezaplaceno“ hlásila 21 faktur a po kliknutí na ni se ukázaly 3.
 * Koruny se nesmí sčítat s eury a export pro účetní musí sednout na haléř.
 */
import { describe, expect, it } from "vitest";
import {
  VYCHOZI_FILTR,
  exportCsv,
  filtruj,
  nazevExportu,
  odpovidaHledani,
  paidAtZDatumu,
  rozsahObdobi,
  sectiPoMenach,
  serad,
  spoctiPrehled,
  vraceniUhrady,
} from "./prehled";
import { daysOverdue, type Invoice } from "./types";

let n = 0;
const f = (o: Partial<Invoice>): Invoice =>
  ({
    id: `id-${++n}`,
    number: `FV2026-${String(n).padStart(4, "0")}`,
    kind: "invoice",
    status: "issued",
    currency: "CZK",
    total: 1000,
    subtotal: 826.45,
    vat_amount: 173.55,
    issue_date: "2026-12-01",
    due_date: "2026-12-15",
    taxable_date: "2026-12-01",
    paid_at: null,
    payment_method: null,
    customer_name: "Ukázková s.r.o.",
    customer_ico: "12345678",
    customer_dic: null,
    variable_symbol: "120260001",
    firma_id: null,
    related_invoice_id: null,
    created_at: "2026-12-01T09:00:00Z",
    ...o,
  }) as Invoice;

const TODAY = "2026-12-10";

describe("dlaždice a filtr počítají stejně", () => {
  const data = [
    f({ status: "issued" }),
    f({ status: "sent" }),
    f({ status: "overdue", due_date: "2026-11-20", total: 500 }),
    f({ status: "issued", kind: "credit_note", total: -300 }),
    f({ status: "paid", paid_at: "2026-12-05T10:00:00Z" }),
    f({ status: "draft" }),
  ];

  it("„K úhradě“ = vystavené, odeslané a po splatnosti, bez dobropisů", () => {
    const p = spoctiPrehled(data, TODAY, (d) => daysOverdue(d, TODAY));
    const { pocty } = filtruj(data, VYCHOZI_FILTR, TODAY);
    expect(p.kUhrade.pocet).toBe(3);
    expect(pocty.unpaid).toBe(3);
    expect(p.kUhrade.sumy).toEqual([{ mena: "CZK", castka: 2500 }]);
    expect(p.kUhrade.poSplatnostiPocet).toBe(1);
  });

  it("po splatnosti ukazuje i nejstarší dlužné dny", () => {
    const p = spoctiPrehled(data, TODAY, (d) => daysOverdue(d, TODAY));
    expect(p.poSplatnosti.pocet).toBe(1);
    expect(filtruj(data, { ...VYCHOZI_FILTR, stav: "overdue" }, TODAY).vysledek).toHaveLength(1);
    expect(p.poSplatnosti.nejstarsiDni).toBe(20);
  });

  it("zaplaceno tento měsíc sedí s filtrem Zaplacené + tento měsíc (podle data úhrady)", () => {
    const d = [...data, f({ status: "paid", issue_date: "2026-11-01", paid_at: "2026-12-02T10:00:00Z" }), f({ status: "paid", paid_at: "2026-11-28T10:00:00Z" })];
    const p = spoctiPrehled(d, TODAY, () => 0);
    const { vysledek } = filtruj(d, { ...VYCHOZI_FILTR, stav: "paid", obdobi: "tento-mesic" }, TODAY);
    expect(p.zaplacenoMesic.pocet).toBe(2);
    expect(vysledek).toHaveLength(2);
  });
});

describe("měny", () => {
  it("koruny a eura se nesčítají, koruna je první", () => {
    expect(sectiPoMenach([f({ total: 310, currency: "EUR" }), f({ total: 1000 }), f({ total: 500 })])).toEqual([
      { mena: "CZK", castka: 1500 },
      { mena: "EUR", castka: 310 },
    ]);
  });
});

describe("období", () => {
  it("minulý měsíc přes přelom roku", () => {
    expect(rozsahObdobi("minuly-mesic", "2027-01-15")).toEqual(["2026-12-01", "2027-01-01"]);
    expect(rozsahObdobi("tento-mesic", "2026-12-10")).toEqual(["2026-12-01", "2027-01-01"]);
    expect(rozsahObdobi("loni", "2026-12-10")).toEqual(["2025-01-01", "2026-01-01"]);
    expect(rozsahObdobi("vse", "2026-12-10")).toBeNull();
  });

  it("filtr období jde podle data vystavení", () => {
    const d = [f({ issue_date: "2026-11-30" }), f({ issue_date: "2026-12-01" })];
    expect(filtruj(d, { ...VYCHOZI_FILTR, obdobi: "tento-mesic" }, TODAY).vysledek).toHaveLength(1);
  });
});

describe("hledání", () => {
  it("najde podle IČO, VS, části jména bez diakritiky i podle částky", () => {
    const x = f({ customer_name: "Kavárna U Mlýna", customer_ico: "87654321", variable_symbol: "120260219", total: 8470 });
    expect(odpovidaHledani(x, "87654321")).toBe(true);
    expect(odpovidaHledani(x, "260219")).toBe(true);
    expect(odpovidaHledani(x, "mlyna")).toBe(true);
    expect(odpovidaHledani(x, "8 470")).toBe(true);
    expect(odpovidaHledani(x, "8470,00")).toBe(true);
    expect(odpovidaHledani(x, "9999")).toBe(false);
  });
});

describe("řazení", () => {
  it("výchozí řazení podle data vystavení, ne podle založení", () => {
    const a = f({ issue_date: "2026-12-01", created_at: "2026-12-09T00:00:00Z" });
    const b = f({ issue_date: "2026-12-08", created_at: "2026-12-01T00:00:00Z" });
    expect(serad([a, b], { klic: "vystaveno", smer: "desc" }).map((i) => i.id)).toEqual([b.id, a.id]);
    expect(serad([a, b], { klic: "castka", smer: "asc" })).toHaveLength(2);
  });
});

describe("export pro účetní", () => {
  it("CSV se středníkem, desetinnou čárkou a BOM; koncepty vynechá", () => {
    const zaloha = f({ kind: "proforma", number: "ZF2026-0001", status: "paid", paid_at: "2026-12-03T10:00:00Z", payment_method: "transfer" });
    const vyuct = f({ number: "FV2026-0100", related_invoice_id: zaloha.id, total: 1210.5, subtotal: 1000.41, vat_amount: 210.09 });
    const { csv, pocet } = exportCsv([zaloha, vyuct, f({ status: "draft" })], new Map([[zaloha.id, "ZF2026-0001"]]));
    expect(pocet).toBe(2);
    expect(csv.startsWith("﻿Číslo;Druh;Stav")).toBe(true);
    const radky = csv.trim().split("\r\n");
    expect(radky).toHaveLength(3);
    expect(radky[1]).toContain("ZF2026-0001;Zálohová faktura;Zaplaceno");
    expect(radky[1]).toContain("03.12.2026;Převodem");
    expect(radky[2]).toContain("1000,41;210,09;1210,50;CZK;ZF2026-0001");
  });

  it("text, který by Excel spustil jako vzorec, se zneškodní; záporná částka zůstane číslem", () => {
    const { csv } = exportCsv([f({ customer_name: "=HYPERLINK(\"x\")", kind: "credit_note", total: -500 })]);
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv).toContain(";-500,00;");
  });

  it("název souboru podle období", () => {
    expect(nazevExportu("minuly-mesic", TODAY)).toBe("faktury_2026-11.csv");
    expect(nazevExportu("letos", TODAY)).toBe("faktury_2026.csv");
  });
});

describe("datum úhrady", () => {
  it("jiný den než dnes se uloží v poledne místního času – uzávěrka ho dá ke správnému dni", () => {
    const iso = paidAtZDatumu("2026-12-03", TODAY);
    const d = new Date(iso);
    expect(d.getDate()).toBe(3);
    expect(d.getHours()).toBe(12);
  });
});

describe("vrácení úhrady", () => {
  const zaplacena = (o: Partial<Invoice> = {}) => f({ status: "paid", paid_at: "2026-12-09T12:00:00Z", due_date: "2026-12-20", ...o });
  const uhrada = (payload: Record<string, unknown>) => ({ type: "status_changed", payload: { to: "paid", ...payload } });

  it("úhradu z Pokladny vrátit nejde – musí se stornovat v Pokladně", () => {
    const v = vraceniUhrady(zaplacena(), [uhrada({ from: "issued", pokladna: "Hlavní kasa" })], TODAY);
    expect(v.lze).toBe(false);
    if (!v.lze) expect(v.duvod).toContain("Hlavní kasa");
  });

  it("doklad se vrátí do stavu před úhradou", () => {
    expect(vraceniUhrady(zaplacena(), [uhrada({ from: "sent" })], TODAY)).toEqual({ lze: true, novyStav: "sent" });
    expect(vraceniUhrady(zaplacena(), [uhrada({ from: "issued" })], TODAY)).toEqual({ lze: true, novyStav: "issued" });
  });

  it("po splatnosti se vrátí rovnou jako po splatnosti, dobropis nikdy", () => {
    expect(vraceniUhrady(zaplacena({ due_date: "2026-12-01" }), [uhrada({ from: "issued" })], TODAY)).toEqual({ lze: true, novyStav: "overdue" });
    expect(vraceniUhrady(zaplacena({ due_date: "2026-12-01", kind: "credit_note" }), [uhrada({ from: "issued" })], TODAY)).toEqual({ lze: true, novyStav: "issued" });
  });

  it("rozhoduje poslední úhrada a nezaplacený doklad nejde vrátit", () => {
    const udalosti = [uhrada({ from: "issued" }), uhrada({ from: "issued", pokladna: "Kasa" })];
    expect(vraceniUhrady(zaplacena(), udalosti, TODAY).lze).toBe(true);
    expect(vraceniUhrady(f({ status: "issued" }), [], TODAY).lze).toBe(false);
  });
});
