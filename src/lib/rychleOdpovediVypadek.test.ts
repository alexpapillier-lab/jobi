import { beforeEach, describe, expect, it, vi } from "vitest";

/** Odpovědi databáze podle tabulky; co tu není, vrací prázdno. */
const odpovedi: Record<string, { data: unknown; error: unknown }> = {};
vi.mock("./supabaseClient", () => ({
  supabase: { from: (t: string) => {
    const q = { select: () => q, eq: () => q, maybeSingle: async () => odpovedi[t] ?? { data: null, error: null } };
    return q;
  } },
  supabaseFetch: vi.fn(),
}));
vi.mock("./serviceSettingsSync", async (puvodni) => ({
  ...(await puvodni<Record<string, unknown>>()),
  loadServiceConfig: async () => ({ companyData: { name: "Servis", phone: "+420 000 000 000", addressStreet: "Hlavní 1", addressCity: "Praha", addressZip: "110 00" } }),
}));
const { nactiPromenne } = await import("./rychleOdpovedi");

const vstup = { serviceId: "s", ticketId: "t", sablona: "{{code}} {{service_address}}" };
beforeEach(() => {
  odpovedi.tickets = { data: { code: "A1", status: "hotovo", branch_id: "b" }, error: null };
  odpovedi.service_statuses = { data: { label: "Hotovo" }, error: null };
  odpovedi.branches = { data: { phone: null, address_street: "Brněnská 5", address_city: "Brno", address_zip: "602 00" }, error: null };
});

describe("rychlá odpověď při výpadku databáze", () => {
  it("bere adresu pobočky zakázky", async () => {
    expect((await nactiPromenne(vstup)).service_address).toContain("Brněnská 5");
  });
  it.each(["tickets", "service_statuses", "branches"])("nenačtená tabulka %s text nepřipraví", async (tabulka) => {
    odpovedi[tabulka] = { data: null, error: { message: "service unavailable" } };
    await expect(nactiPromenne(vstup)).rejects.toBeTruthy();
  });
});
