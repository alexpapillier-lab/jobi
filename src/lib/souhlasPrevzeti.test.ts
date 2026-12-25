import { beforeEach, describe, expect, it, vi } from "vitest";

const odpovedi: Array<{ data: unknown; error: { code?: string; message: string } | null }> = [];
const dotazy: string[] = [];
vi.mock("./supabaseClient", () => ({
  supabase: { from: () => ({ select: (s: string) => { dotazy.push(s); return { eq: () => ({ maybeSingle: async () => odpovedi.shift() }) }; } }) },
}));

import { nactiPodpisPrevzeti } from "./souhlasPrevzeti";

const vypadek = { data: null, error: { code: "57014", message: "timeout" } };
const podpis = { data: { intake_signature_url: "data:image/png;base64,x", intake_consent: { id: "S1" } }, error: null };

describe("podpis zákazníka na zakázkovém listu", () => {
  beforeEach(() => { odpovedi.length = 0; dotazy.length = 0; });

  it("krátký výpadek: druhý pokus vrátí podpis i odsouhlasení z webu", async () => {
    odpovedi.push(vypadek, podpis);
    expect(await nactiPodpisPrevzeti("t1")).toMatchObject({ intakeSignatureUrl: "data:image/png;base64,x", intakeConsent: { id: "S1" } });
  });
  it("trvalý výpadek je chyba, ne zakázka bez podpisu", async () => {
    odpovedi.push(vypadek, vypadek, vypadek);
    await expect(nactiPodpisPrevzeti("t1")).rejects.toMatchObject({ code: "57014" });
  });
  it("starší databáze bez intake_consent vrátí aspoň ruční podpis", async () => {
    odpovedi.push({ data: null, error: { code: "42703", message: "column" } }, { data: { intake_signature_url: "u" }, error: null });
    expect(await nactiPodpisPrevzeti("t1")).toEqual({ intakeSignatureUrl: "u" });
    expect(dotazy).toHaveLength(2);
  });
  it("zakázka bez podpisu je v pořádku", async () => {
    odpovedi.push({ data: { intake_signature_url: null, intake_consent: null }, error: null });
    expect(await nactiPodpisPrevzeti("t1")).toEqual({});
  });
});
