/** Délka záruky na dokladu = Nastavení → Reklamace a záruka, ne stará šablona dokumentů. */
import { beforeEach, describe, expect, it, vi } from "vitest";

let nastaveni: unknown;
let opravy: { data: unknown; error: unknown };
const dotazy: string[][] = [];
vi.mock("./serviceSettingsSync", () => ({ nactiServiceConfig: async () => nastaveni }));
vi.mock("./supabaseClient", () => ({
  supabase: { from: () => ({ select: () => ({ eq: () => ({ in: async (_s: string, ids: string[]) => { dotazy.push(ids); return opravy; } }) }) }) },
}));
const { zarukaZNastaveniProTisk } = await import("./zarukaProTisk");
const A = "11111111-1111-4111-8111-111111111111";

beforeEach(() => { nastaveni = { stav: "ok", config: {} }; opravy = { data: [], error: null }; dotazy.length = 0; });

describe("délka záruky pro tisk", () => {
  it("nenastavený servis: lidé 24, firmy 12", async () => {
    expect(await zarukaZNastaveniProTisk("s", [], null)).toBe(24);
    expect(await zarukaZNastaveniProTisk("s", [], "12345678")).toBe(12);
    nastaveni = { stav: "prazdno" };
    expect(await zarukaZNastaveniProTisk("s", [], "")).toBe(24);
  });

  it("platí nastavená délka a delší vlastní záruka opravy", async () => {
    nastaveni = { stav: "ok", config: { zaruka_opravy_mesice: 6 } };
    opravy = { data: [{ id: A, warranty_months: 18 }], error: null };
    expect(await zarukaZNastaveniProTisk("s", [{ name: "Displej" }], null)).toBe(6);
    expect(await zarukaZNastaveniProTisk("s", [{ name: "Displej", repairId: A }, { name: "Ruční", repairId: "rucni-1" }], null)).toBe(18);
    expect(dotazy).toEqual([[A]]);
  });

  it("nenačtené nastavení ani ceník nic neslibují", async () => {
    opravy = { data: null, error: { message: "výpadek" } };
    expect(await zarukaZNastaveniProTisk("s", [{ name: "Displej", repairId: A }], null)).toBeUndefined();
    nastaveni = { stav: "chyba" };
    expect(await zarukaZNastaveniProTisk("s", [], null)).toBeUndefined();
  });
});
