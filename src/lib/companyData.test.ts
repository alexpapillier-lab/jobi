import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
const loadServiceConfig = vi.fn();
vi.mock("./serviceSettingsSync", () => ({ loadServiceConfig: (...a: unknown[]) => loadServiceConfig(...a) }));

import { safeLoadCompanyData, defaultCompanyData, doplnFiremniUdajeZDb, nastavServisOkna, ulozKopiiFirmy } from "./companyData";

const mockStorage: Record<string, string> = {};
const mockLocalStorage = {
  getItem: vi.fn((key: string) => mockStorage[key] ?? null),
  setItem: vi.fn((key: string, value: string) => { mockStorage[key] = value; }),
  removeItem: vi.fn((key: string) => { delete mockStorage[key]; }),
  clear: vi.fn(() => { for (const k in mockStorage) delete mockStorage[k]; }),
  get length() { return Object.keys(mockStorage).length; },
  key: vi.fn((_: number) => null),
};

describe("defaultCompanyData", () => {
  it("returns all fields with empty/default values", () => {
    const d = defaultCompanyData();
    expect(d.name).toBe("");
    expect(d.language).toBe("cs");
    expect(d.defaultPhonePrefix).toBe("+420");
    expect(d.ico).toBe("");
  });
});

describe("safeLoadCompanyData", () => {
  beforeEach(() => {
    for (const k in mockStorage) delete mockStorage[k];
    vi.stubGlobal("localStorage", mockLocalStorage);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns defaults when localStorage is empty", () => {
    const data = safeLoadCompanyData();
    expect(data.name).toBe("");
    expect(data.language).toBe("cs");
  });

  it("parses valid JSON from localStorage", () => {
    mockStorage["jobsheet_company_v1"] = JSON.stringify({ name: "My Company", ico: "999", phone: "+420111" });
    const data = safeLoadCompanyData();
    expect(data.name).toBe("My Company");
    expect(data.ico).toBe("999");
    expect(data.phone).toBe("+420111");
    expect(data.email).toBe("");
  });

  it("returns defaults for invalid JSON", () => {
    mockStorage["jobsheet_company_v1"] = "not-json";
    const data = safeLoadCompanyData();
    expect(data.name).toBe("");
  });

  it("ignores non-string field values", () => {
    mockStorage["jobsheet_company_v1"] = JSON.stringify({ name: 42, ico: true });
    const data = safeLoadCompanyData();
    expect(data.name).toBe("");
    expect(data.ico).toBe("");
  });
});

describe("doplnFiremniUdajeZDb", () => {
  beforeEach(() => {
    for (const k in mockStorage) delete mockStorage[k];
    vi.stubGlobal("localStorage", mockLocalStorage);
    nastavServisOkna("s1");
  });
  afterEach(() => { nastavServisOkna(null); vi.unstubAllGlobals(); });

  it("obnoví i kopii, která servisu už patří", async () => {
    ulozKopiiFirmy("s1", { name: "Servis", addressCity: "Stará" });
    loadServiceConfig.mockResolvedValueOnce({ companyData: { name: "Servis", addressCity: "Nová" } });
    await doplnFiremniUdajeZDb("s1");
    expect(safeLoadCompanyData().addressCity).toBe("Nová");
  });

  it("pozdní odpověď nepřepíše to, co se mezitím uložilo, ani jiný servis", async () => {
    ulozKopiiFirmy("s1", { name: "Servis" });
    loadServiceConfig.mockImplementationOnce(async () => { ulozKopiiFirmy("s1", { name: "Přejmenovaný" }); return { companyData: { name: "Servis" } }; });
    await doplnFiremniUdajeZDb("s1");
    expect(safeLoadCompanyData().name).toBe("Přejmenovaný");
    loadServiceConfig.mockImplementationOnce(async () => { nastavServisOkna("s2"); return { companyData: { name: "Cizí" } }; });
    await doplnFiremniUdajeZDb("s1");
    nastavServisOkna("s1");
    expect(safeLoadCompanyData().name).toBe("Přejmenovaný");
  });

  it("výpadek ani prázdná odpověď údaje nesmaže", async () => {
    ulozKopiiFirmy("s1", { name: "Servis" });
    loadServiceConfig.mockResolvedValueOnce(null);
    await doplnFiremniUdajeZDb("s1");
    loadServiceConfig.mockResolvedValueOnce({ companyData: {} });
    await doplnFiremniUdajeZDb("s1");
    expect(safeLoadCompanyData().name).toBe("Servis");
  });
});
