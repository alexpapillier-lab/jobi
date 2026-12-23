import { beforeEach, describe, expect, it, vi } from "vitest";

/* Doklad zakázky vyjde na firmu zakázky: tiskZakazky skládá firmu servisu →
   pobočku → firmu (Nastavení → Firmy). Moduly, které sahají na prohlížeč
   nebo síť, se tu nahrazují. */
vi.mock("../../lib/supabaseClient", () => ({ supabase: null }));
vi.mock("../../lib/jobidocs", () => ({ isJobiDocsRunning: vi.fn(), launchJobiDocsApp: vi.fn(), stavTisku: vi.fn(), printDocument: vi.fn(), exportDocument: vi.fn() }));
vi.mock("../../lib/webPrint", () => ({ printDocumentInBrowser: vi.fn() }));
vi.mock("../../lib/pdfServer", () => ({ stahnoutDokumentJakoPdf: vi.fn() }));
vi.mock("../../components/Toast", () => ({ showToast: vi.fn(), showPersistentToast: vi.fn() }));
vi.mock("../../lib/documentHelpers", () => ({ zarucniDobaProTisk: () => ({ months: 24 }) }));

const pamet = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => pamet.get(k) ?? null,
  setItem: (k: string, v: string) => void pamet.set(k, v),
  removeItem: (k: string) => void pamet.delete(k),
});

describe("doklady zakázky podle firmy", () => {
  beforeEach(async () => {
    const { STORAGE_KEYS } = await import("../../constants/storageKeys");
    pamet.set(STORAGE_KEYS.COMPANY, JSON.stringify({ name: "Ukázkový servis", ico: "11111111", dic: "CZ11111111", addressStreet: "Sídlo 1", phone: "+420 111" }));
    const { setCachedFirmy, mapFirma } = await import("../../lib/firmy");
    setCachedFirmy("s1", [mapFirma({ id: "fB", service_id: "s1", nazev: "Opravy B s.r.o.", kod: "B", ico: "22222222", dic: "", adresa_ulice: "Sídlo B 2", adresa_mesto: "Praha", adresa_psc: "11000" })]);
  });

  const zakazka = (firmaId: string | null) => ({ id: "t1", code: "IRP27000001", service_id: "s1", firmaId, branchId: null, customerName: "Jan", deviceLabel: "Dyson V15", createdAt: "2027-01-05T10:00:00Z", performedRepairs: [] }) as never;

  it("zakázka firmy B má na dokladu firmu B bez DIČ hlavní firmy, telefon prodejny zůstává", async () => {
    const { ticketDocData } = await import("./tiskZakazky");
    const d = ticketDocData(zakazka("fB"), "zakazkovy_list" as never);
    expect(d.service).toMatchObject({ name: "Opravy B s.r.o.", ico: "22222222", address: "Sídlo B 2, 11000 Praha", phone: "+420 111" });
    expect(d.service?.dic).toBeUndefined();
  });

  it("zakázka bez firmy zůstává na hlavní firmě", async () => {
    const { ticketDocData } = await import("./tiskZakazky");
    expect(ticketDocData(zakazka(null), "zakazkovy_list" as never).service).toMatchObject({ name: "Ukázkový servis", ico: "11111111", dic: "CZ11111111" });
  });
});
