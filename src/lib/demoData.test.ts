import { describe, it, expect, vi } from "vitest";

vi.mock("./supabaseClient", () => ({ supabase: null }));
vi.mock("./serviceSettingsSync", () => ({ loadServiceConfig: vi.fn(), mergeServiceConfig: vi.fn() }));

import { ukazkoveZakazky } from "./demoData";

const stavy = { prijato: "received", rozpracovano: "repair", pripraveno: "ready", vydano: "completed" };

describe("ukázkové zakázky", () => {
  const zakazky = ukazkoveZakazky(stavy, Date.parse("2026-12-07T10:00:00Z"));

  it("jsou označené jako ukázka", () => {
    expect(zakazky.length).toBeGreaterThan(0);
    for (const z of zakazky) expect(z.ukazka).toBe(true);
  });

  it("nemají žádný kontakt, zákazníka ani firmu – nic se nemá kam poslat", () => {
    for (const z of zakazky) {
      for (const k of ["customer_phone", "customer_email", "customer_id", "firma_id", "customer_ico", "external_id"]) {
        expect(z[k], `ukázka nesmí mít ${k}`).toBeUndefined();
      }
    }
  });

  it("v textech není nic, co vypadá jako telefon nebo e-mail", () => {
    const text = JSON.stringify(zakazky);
    expect(text).not.toMatch(/\+?\d{3}[ ]?\d{3}[ ]?\d{3}/);
    expect(text).not.toMatch(/@/);
  });

  it("drží značení, podle kterého migrace poznala starší ukázky", () => {
    for (const z of zakazky) {
      expect(String(z.customer_name)).toMatch(/^Ukázka – /);
      expect(String(z.notes)).toContain("(ukázková zakázka)");
    }
  });
});
