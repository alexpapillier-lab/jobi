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

/* Doklad se počítá jako vydaný jen tehdy, když opravdu vyšel. */
describe("sledování vydaného dokladu", () => {
  const zaklad = () => ({
    jobiDocsBezi: async () => true,
    tisk: vi.fn(async () => ({ ok: true })),
    exportPdf: vi.fn(async () => ({ ok: true })),
    vyberCilovySoubor: async () => "/tmp/x.pdf",
    tiskVProhlizeci: vi.fn(async () => {}),
    exportPdfVProhlizeci: vi.fn(async () => ({ stav: "hotovo" as const, nazev: "x.pdf" })),
    pripravFotky: async (d: never) => d,
    hlaska: vi.fn(),
    hotovyExport: vi.fn(),
    telemetrie: vi.fn(),
    ted: () => 0,
  });

  it("úspěšný tisk, export i tiskový dialog = vydáno", async () => {
    const { sledujVydani } = await import("./tiskZakazky");
    for (const akce of ["tisk", "exportPdf", "tiskVProhlizeci", "exportPdfVProhlizeci"] as const) {
      const s = sledujVydani(zaklad() as never);
      expect(s.vydano()).toBe(false);
      await (s.z[akce] as (...a: unknown[]) => Promise<unknown>)("zakazkovy_list", "s1", {}, "/tmp/x.pdf");
      expect(s.vydano(), akce).toBe(true);
    }
  });

  it("chyba tiskárny, nepovedený export ani PDF ze serveru mimo provoz se nepočítají", async () => {
    const { sledujVydani } = await import("./tiskZakazky");
    const z = zaklad();
    z.tisk = vi.fn(async () => ({ ok: false, error: "tiskárna" }));
    z.exportPdf = vi.fn(async () => ({ ok: false, error: "disk" }));
    z.exportPdfVProhlizeci = vi.fn(async () => ({ stav: "nedostupne" as never, nazev: "" }));
    z.tiskVProhlizeci = vi.fn(async () => { throw new Error("šablony"); });
    const s = sledujVydani(z as never);
    await s.z.tisk("zakazkovy_list" as never, "s1", {} as never);
    await s.z.exportPdf("zakazkovy_list" as never, "s1", {} as never, "/tmp/x.pdf");
    await s.z.exportPdfVProhlizeci?.("zakazkovy_list" as never, "s1", {} as never);
    await expect(s.z.tiskVProhlizeci("zakazkovy_list" as never, "s1", {} as never)).rejects.toThrow();
    expect(s.vydano()).toBe(false);
  });
});

/* Nenačtený seznam firem nesmí doklad potichu převést na hlavní firmu. */
describe("firma dokladu při nenačteném seznamu firem", () => {
  it("bez firmy (hlavní) nic nenačítá; nenačtená firma je chyba", async () => {
    const { zajistiFirmuDokladu, setCachedFirmy, CHYBA_FIRMA_NENACTENA } = await import("../../lib/firmy");
    await expect(zajistiFirmuDokladu("s1", null)).resolves.toBeNull();
    await expect(zajistiFirmuDokladu("s1", "fB")).resolves.toMatchObject({ id: "fB" });
    setCachedFirmy("s1", []);
    // supabase je v testu null → načtení vrátí prázdný seznam → chyba, ne hlavní firma.
    await expect(zajistiFirmuDokladu("s1", "fB")).rejects.toThrow(CHYBA_FIRMA_NENACTENA);
    await expect(zajistiFirmuDokladu(null, "fB")).rejects.toThrow(CHYBA_FIRMA_NENACTENA);
  });
});
