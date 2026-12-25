/**
 * Náhled „Skutečné z jobi“ v editoru šablon musí ukázat totéž, co se
 * opravdu vytiskne.
 *
 * Editor si poslední zakázky a faktury čte sám (jobidocs/api/recent.ts),
 * tisk je skládá jinudy (mapSupabaseTicketToTicketEx + ticketDocumentData,
 * fakturaDokument.ts). Dvě cesty se rozešly: náhled ukazoval název zařízení
 * jako popis závady, neznal slevu ani hodinovou práci, záruku měl vždy
 * 12 měsíců a zaplacené faktuře nechal QR platbu.
 */
import { describe, it, expect } from "vitest";
import { claimToData, invoiceToData, ticketToData } from "../../jobidocs/api/recent";
import { claimDocumentData, ticketDocumentData, invoiceDocumentData } from "./documentData";
import type { WarrantyClaimRow } from "../pages/Orders/hooks/useWarrantyClaims";
import { mapSupabaseTicketToTicketEx } from "../pages/Orders/mapovani";
import { delkaZarukyOpravy, nastaveniZarukyZConfigu } from "./zarukaOpravy";

const FIRMA = { name: "Ukázkový servis", ico: "12345678", addressStreet: "Ukázková 12", addressCity: "Praha 1", addressZip: "110 00" };
const SERVIS = { name: "Ukázkový servis", ico: "12345678", address: "Ukázková 12, 110 00 Praha 1" };

const RADEK = {
  id: "t1",
  code: "Z-2026-0042",
  title: "iPhone 13 Pro",
  notes: "Nejde nabíjet, prasklé zadní sklo",
  customer_name: "Jana Vzorná",
  customer_email: "jana@example.cz",
  customer_company: "Vzor s.r.o.",
  customer_ico: "87654321",
  customer_address_street: "Dlouhá 5",
  customer_address_city: "Brno",
  customer_address_zip: "602 00",
  customer_info: "Volat odpoledne",
  device_serial: null,
  device_imei: "350000000000001",
  device_passcode: "bez kódu",
  device_condition: "Oděrky na rámu",
  device_accessories: "Kryt",
  device_note: "Spěchá",
  warranty_claim: false,
  find_my_off: true,
  purchase_date: "2025-03-01",
  purchase_proof: "Účtenka",
  handoff_method: "osobně",
  handback_method: "osobně",
  created_at: "2026-12-01T09:00:00.000Z",
  completed_at: "2026-12-05T15:00:00.000Z",
  expected_completion_at: "2026-12-06T12:00:00.000Z",
  estimated_price: 3000,
  performed_repairs: [
    { name: "Výměna konektoru", price: 1490 },
    { name: "Diagnostika", type: "hourly", hodiny: 1.5, sazba: 600, price: 900, technik: "Petr Vzorný", technikUserId: "u-technik" },
    { name: "Čištění", price: 19.99 },
    { name: "  " },
  ],
  discount_type: "percentage",
  discount_value: 10,
  test_checklist: { sablonaNazev: "Telefon", polozky: [{ text: "Nabíjení", stav: "ok" }, { text: "Mikrofon", stav: "chyba", poznamka: "Šumí" }, { text: "NFC", stav: null }] },
  loaner: { nazev: "iPhone SE", seriove: "ABC123", kauce: 500, pujceno: "2026-12-01" },
  diagnostic_photos: ["https://example.cz/a.jpg", " "],
};

/** Jen to, co se má shodovat – portál, podpisy a vlastní pole náhled nemá. */
function spolecne(d: ReturnType<typeof ticketToData>) {
  const { fields: _f, ...device } = d.device ?? {};
  return { number: d.number, service: d.service, customer: d.customer, device, handoff: d.handoff, items: d.items, discount: d.discount, totals: d.totals, checklist: d.checklist, loaner: d.loaner, note: d.note, photos: d.photos, warranty: d.warranty, eta: d.dates?.eta, received: d.dates?.received, completed: d.dates?.completed };
}

describe("náhled na skutečných datech = skutečný tisk", () => {
  // Zakázka má IČO, platí tedy délka pro firmu.
  it.each([
    ["délka z Nastavení", { zaruka_opravy_mesice: 24, zaruka_opravy_mesice_firma: 6 }, null, { months: 6 }],
    ["výchozí délka pro firmu", {}, null, { months: 12 }],
    ["bez záruky", { zaruka_opravy_mesice_firma: 0 }, null, undefined],
    ["zapsaná u zakázky", { zaruka_opravy_mesice_firma: 6 }, "2028-12-05", { months: 24, until: "2028-12-05" }],
  ])("zakázka: %s", (_n, config, warranty_until, ocekavano) => {
    const radek = { ...RADEK, warranty_until };
    const zaruka = nastaveniZarukyZConfigu(config);
    const tisk = ticketDocumentData(mapSupabaseTicketToTicketEx(radek), FIRMA, { completedAt: RADEK.completed_at, warrantyMonths: delkaZarukyOpravy(RADEK.performed_repairs, () => null, true, zaruka) });
    const nahled = ticketToData(radek, SERVIS, { zaruka, rootOwnerId: null });
    expect(spolecne(nahled)).toEqual(spolecne(tisk));
    if (ocekavano) expect(tisk.warranty).toMatchObject(ocekavano);
    else expect(tisk.warranty).toBeUndefined();
  });

  it("zakázka: sleva se odečte a název zařízení není popis závady", () => {
    const d = ticketToData(RADEK, SERVIS);
    expect(d.device?.name).toBe("iPhone 13 Pro");
    expect(d.device?.issue).toBe("Nejde nabíjet, prasklé zadní sklo");
    expect(d.discount).toEqual({ type: "percentage", value: 10 });
    expect(d.totals?.total).toBe(2168.99);
  });

  it("zakázka: jméno technika jen tam, kde je jisté, že se smí tisknout", () => {
    const radek = (d: ReturnType<typeof ticketToData>) => d.items?.[1].name;
    expect(radek(ticketToData(RADEK, SERVIS))).toBe("Diagnostika");
    expect(radek(ticketToData(RADEK, SERVIS, { rootOwnerId: "u-technik" }))).toBe("Diagnostika");
    expect(radek(ticketToData(RADEK, SERVIS, { rootOwnerId: "u-jiny" }))).toBe("Diagnostika (Petr Vzorný)");
  });

  it("neplátce DPH nemá rekapitulaci DPH", () => {
    expect(ticketToData(RADEK, SERVIS, { vatPayer: false }).totals?.vatPayer).toBe(false);
    expect(ticketToData(RADEK, SERVIS).totals).not.toHaveProperty("vatPayer");
  });

  const FAKTURA = {
    id: "f1", kind: "invoice", status: "issued", number: "FV-2026-0007", variable_symbol: "20260007", issue_date: "2026-12-05", due_date: "2026-12-19", taxable_date: "2026-12-05",
    currency: "CZK", subtotal: 1000, vat_amount: 210, total: 1210, rounding: 0, notes: "Děkujeme.", paid_at: null, payment_method: null,
    supplier_name: "Ukázkový servis", supplier_ico: "12345678", supplier_dic: "CZ12345678", supplier_address: "Ukázková 12, 110 00 Praha 1", supplier_email: null, supplier_phone: null,
    supplier_bank_account: "123456789/0100", supplier_iban: "CZ6501000000000123456789", supplier_swift: "KOMBCZPP",
    customer_name: "Jana Vzorná", customer_ico: null, customer_dic: null, customer_address: "Dlouhá 5, 602 00 Brno", customer_email: "jana@example.cz", customer_phone: null,
  };
  const POLOZKY = [
    { sort_order: 2, name: "Práce", qty: 1, unit: "h", unit_price: 400, vat_rate: 21, line_total: 484 },
    { sort_order: 1, name: "Displej", qty: 1, unit: "ks", unit_price: 600, vat_rate: 21, line_total: 726 },
  ];
  const zFaktury = (d: ReturnType<typeof invoiceToData>) => ({ title: d.title, number: d.number, customer: d.customer, dates: d.dates, items: d.items, note: d.note, spayd: d.payment?.spayd, vs: d.payment?.vs, total: d.totals?.total, vatPayer: d.totals?.vatPayer, extra: d.extra });

  it.each([
    ["vystavená faktura", {}, true],
    ["zaplacená faktura nemá QR platbu a říká to", { status: "paid", paid_at: "2026-12-06T10:00:00.000Z", payment_method: "card" }, true],
    ["zálohová faktura", { kind: "proforma" }, true],
    ["dobropis", { kind: "credit_note", total: -1210, subtotal: -1000, vat_amount: -210 }, true],
    ["neplátce DPH", {}, false],
  ])("faktura: %s", (_n, zmena, vatPayer) => {
    const inv = { ...FAKTURA, ...zmena };
    const tisk = invoiceDocumentData(inv as never, POLOZKY, FIRMA, vatPayer);
    const nahled = invoiceToData(inv, POLOZKY, SERVIS, { vatPayer });
    expect(zFaktury(nahled)).toEqual(zFaktury(tisk));
  });

  it("zaplacená faktura: QR pryč, „Uhrazeno“ v poznámce", () => {
    const d = invoiceToData({ ...FAKTURA, status: "paid", paid_at: "2026-12-06T10:00:00.000Z", payment_method: "card" }, POLOZKY, SERVIS);
    expect(d.payment?.spayd).toBeUndefined();
    expect(d.note).toContain("Uhrazeno 6. 12. 2026 kartou");
  });
});

describe("náhled reklamace = tisk", () => {
  const REKLAMACE = {
    id: "r1", code: "R26000007", source_ticket_id: "t1",
    customer_name: "Jana Vzorná", customer_company: "Vzor s.r.o.", customer_ico: "87654321", customer_email: "jana@example.cz",
    customer_address_street: "Dlouhá 5", customer_address_city: "Brno", customer_address_zip: "602 00",
    device_label: null, device_brand: "Apple", device_model: "iPhone 13", device_imei: "350000000000001", device_passcode: "bez kódu",
    device_condition: "Oděrky", device_accessories: "Kryt", device_note: "Spěchá", notes: "Znovu nenabíjí",
    received_at: "2026-12-01T09:00:00.000Z", created_at: "2026-12-01T09:00:00.000Z", completed_at: "2026-12-05T15:00:00.000Z", released_at: null,
    expected_completion_at: "2026-12-06T12:00:00.000Z", handoff_method: "osobně",
    claimed_repairs: [{ id: "a", name: "Výměna konektoru", price: 1490 }, { id: "b", name: "Čištění" }],
    resolution_summary: JSON.stringify([{ id: "x", name: "Výměna konektoru", price: 0, cost: 200 }]),
  };

  it.each([
    ["prijemka_reklamace", REKLAMACE],
    ["vydejka_reklamace", REKLAMACE],
    ["vydejka_reklamace", { ...REKLAMACE, customer_ico: null, released_at: "2026-12-07T10:00:00.000Z" }],
    ["vydejka_reklamace", { ...REKLAMACE, resolution_summary: "Reklamace neuznána" }],
  ] as const)("%s", (docType, radek) => {
    const zaruka = nastaveniZarukyZConfigu({});
    const claim = radek as unknown as WarrantyClaimRow;
    const tisk = claimDocumentData(claim, FIRMA, "Z-2026-0042", docType === "vydejka_reklamace"
      ? { warrantyMonths: delkaZarukyOpravy([], () => null, !!radek.customer_ico, zaruka), releasedAt: radek.completed_at }
      : undefined);
    const { service: _s, ...cekano } = tisk;
    const { service: _n, ...nahled } = claimToData(radek, SERVIS, docType, { zaruka, rootOwnerId: null }, "Z-2026-0042");
    expect(JSON.parse(JSON.stringify(nahled))).toEqual(JSON.parse(JSON.stringify(cekano)));
    expect(tisk.warranty?.months).toBe(docType === "prijemka_reklamace" || !radek.resolution_summary.startsWith("[") ? undefined : radek.customer_ico ? 12 : 24);
  });
});
