import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
vi.mock("./supabaseClient", () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));

import { jeKonflikt } from "./konflikt";
import { pouzijPlan, ZmenaBehemNahledu } from "./oborPridat";
import { preloz } from "../admin/crm/data";

const plan = { noveStavy: [], config: {} } as unknown as Parameters<typeof pouzijPlan>[2];

describe("konflikt souběhu (PT409 / HTTP 409)", () => {
  beforeEach(() => rpc.mockReset());

  it("pozná PT409 i HTTP 409, 40001 už ne", () => {
    expect(jeKonflikt({ code: "PT409" })).toBe(true);
    expect(jeKonflikt({ status: 409 })).toBe(true);
    expect(jeKonflikt({ code: "40001" })).toBe(false);
    expect(jeKonflikt({ code: "22023", status: 400 })).toBe(false);
    expect(jeKonflikt(null)).toBe(false);
  });

  it("přidání oboru: PT409 → náhled se načte znovu", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "PT409", message: "Nastavení servisu se mezitím změnilo. Náhled se načte znovu." } });
    const chyba = await pouzijPlan("s1", "otisk", plan).catch((e) => e);
    expect(chyba).toBeInstanceOf(ZmenaBehemNahledu);
    expect(chyba.message).toMatch(/mezitím/);
  });

  it("přidání oboru: jiná chyba není konflikt", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "42501", message: "Jen vlastník nebo správce." } });
    const chyba = await pouzijPlan("s1", "otisk", plan).catch((e) => e);
    expect(chyba).toBeInstanceOf(Error);
    expect(chyba).not.toBeInstanceOf(ZmenaBehemNahledu);
  });

  it("CRM: PT409 je konflikt i bez známé hlášky", () => {
    expect(preloz({ code: "PT409", message: "Verze nesedí." })).toEqual({ ok: false, zprava: "Verze nesedí.", konflikt: true });
    expect(preloz({ code: "PT409", message: "CRM profil mezitím změnil někdo jiný (verze 3). Načtěte ho znovu." })).toMatchObject({ konflikt: true });
    expect(preloz({ code: "22023", message: "Neznámé pole CRM: x" })).not.toHaveProperty("konflikt");
  });
});
