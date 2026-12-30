import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
const insert = vi.fn(async (_radek: Record<string, unknown>) => ({ error: null }));
vi.mock("./supabaseClient", () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) }, supabaseUrl: "http://x", supabaseFetch: vi.fn() }));
vi.mock("./typedSupabase", () => ({ typedSupabase: { from: () => ({ insert }), auth: { getSession: async () => ({ data: { session: null } }) } } }));
const sendPortalSms = vi.fn(async (_p: { body: string }) => {});
vi.mock("./portal", () => ({ PORTAL_BASE_URL: "https://appjobi.com/z/", sendPortalSms: (p: { body: string }) => sendPortalSms(p) }));

const { odkazNaFakturu, posliOdkazNaFakturu, textSmsFaktury } = await import("./fakturaOdkaz");
const { rozborSms } = await import("../../supabase/functions/_shared/sms");
const { fakturaProZakaznika, TOKEN_ODKAZU } = await import("../../supabase/functions/_shared/fakturaOdkaz");
const { invoiceDocumentData } = await import("../../supabase/functions/_shared/fakturaDokument");

const TOKEN = "0123456789abcdef0123456789abcdef";
const FAKTURA = { id: "f1", serviceId: "s1", number: "2027-0123", kind: "invoice", telefon: "+420601000123", ticketId: "t1" };

describe("text SMS s odkazem na fakturu", () => {
  const text = textSmsFaktury("invoice", "2027-0123", odkazNaFakturu(TOKEN));
  it("je krátký a má token za #", () => {
    expect(text).toBe(`Faktura 2027-0123 v PDF: https://appjobi.com/z/f/#${TOKEN}`);
    expect(text).toHaveLength(82);
    expect(TOKEN).toMatch(TOKEN_ODKAZU);
  });
  it("vejde se do jedné SMS i s podpisem a odhlášením, z iPhonu i přes bránu", () => {
    for (const diakritika of [false, true]) {
      for (const kind of ["invoice", "proforma", "credit_note"]) {
        const r = rozborSms(textSmsFaktury(kind, "FV2027-0123", odkazNaFakturu(TOKEN)), "Mobil servis", false, { ucel: "servisni", diakritika });
        expect([r.segmentu, r.gsm7], r.text).toEqual([1, true]);
      }
    }
    expect(rozborSms(text, "Mobil servis", true, { ucel: "servisni" }).segmentu).toBe(1);
  });
});

describe("odeslání", () => {
  beforeEach(() => { rpc.mockReset(); sendPortalSms.mockReset(); insert.mockClear(); });
  it("po neúspěchu použije tentýž odkaz, po úspěchu nový", async () => {
    rpc.mockResolvedValueOnce({ data: { token: TOKEN }, error: null }).mockResolvedValueOnce({ data: { token: "f".repeat(32) }, error: null });
    sendPortalSms.mockRejectedValueOnce(new Error("síť"));
    await expect(posliOdkazNaFakturu(FAKTURA)).rejects.toThrow("síť");
    expect(insert).not.toHaveBeenCalled();
    await posliOdkazNaFakturu(FAKTURA);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(sendPortalSms.mock.calls[0][0].body).toBe(sendPortalSms.mock.calls[1][0].body);
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ type: "link_sent", payload: { konec_cisla: "123" } }));
    await posliOdkazNaFakturu(FAKTURA);
    expect(rpc).toHaveBeenCalledTimes(2);
  });
});

describe("co zákazník uvidí", () => {
  const radek = {
    id: "f1", kind: "invoice", status: "issued", number: "2027-0123", variable_symbol: "20270123", issue_date: "2027-01-04", due_date: "2027-01-18", taxable_date: "2027-01-04",
    paid_at: null, payment_method: null, currency: "CZK", subtotal: 1000, vat_amount: 210, total: 1210, rounding: 0, notes: "TAJNA_POZNAMKA",
    supplier_name: "Zkušební servis", supplier_ico: "00000000", supplier_bank_account: "19-2000145399/0800", customer_name: "TAJNY_ODBERATEL", customer_email: "tajny@example.com", customer_phone: "TAJNY_TELEFON",
    created_at: "2027-01-04T10:00:00Z", updated_at: null, supplier_vat_payer: true, ticket_id: "TAJNA_ZAKAZKA",
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ukaz = (zmena: Record<string, unknown> = {}) => { const f = { ...radek, ...zmena } as any; return fakturaProZakaznika(f, invoiceDocumentData(f, [], {}, true, "TAJNA_ZAKAZKA")); };

  it("nezaplacená má platbu a QR, nic o zákazníkovi ani zakázce", () => {
    const f = ukaz();
    expect(f).toMatchObject({ stav: "k_uhrade", castka: 1210, splatnost: "2027-01-18", pdf: "Faktura-2027-0123.pdf" });
    expect(f.platba?.qr).toMatch(/^SPD\*1\.0\*ACC:CZ/);
    expect(JSON.stringify(f)).not.toMatch(/TAJN|tajny/);
  });
  it("zaplacená, stornovaná a dobropis k platbě nevyzývají", () => {
    expect(ukaz({ status: "paid", paid_at: "2027-01-05" })).toMatchObject({ stav: "zaplaceno", platba: null, splatnost: null });
    expect(ukaz({ status: "cancelled" })).toMatchObject({ stav: "stornovano", platba: null, pdf: null });
    expect(ukaz({ kind: "credit_note", total: -1210 })).toMatchObject({ stav: "vystaveno", platba: null });
  });
});

describe("pojistky ve zdrojácích", () => {
  const cti = (p: string) => readFileSync(p, "utf8");
  it("neznámý odkaz, koncept i smazaná faktura mají stejnou odpověď a token není v adrese", () => {
    const fn = cti("supabase/functions/faktura-odkaz/index.ts");
    expect(fn.match(/return neplatny\(\)/g)).toHaveLength(3);
    expect(fn).not.toContain("searchParams");
    expect(fn).toMatch(/"Cache-Control": "no-store"[\s\S]+"X-Robots-Tag": "noindex/);
    expect(cti("web/z/f/faktura.js")).not.toMatch(/innerHTML|[?&]t=/);
    expect(cti("supabase/config.toml")).toMatch(/\[functions\.faktura-odkaz\]\nverify_jwt = false/);
  });
  it("SMS odejde jen z potvrzení v okně, nikde jinde se nevolá", () => {
    expect(cti("src/components/orders/PoslatFakturuSms.tsx")).toMatch(/onConfirm=\{async \(\) => \{[\s\S]+posliOdkazNaFakturu/);
    for (const f of ["src/pages/Pokladna/Okna.tsx", "src/pages/Orders/ZaplatitZakazku.tsx", "src/pages/Invoices.tsx", "supabase/functions/faktura-odkaz/index.ts"]) expect(cti(f)).not.toMatch(/posliOdkazNaFakturu|sms-send/);
  });
});
