import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Odpoved = { data: unknown; error: { message: string } | null };
const fronta: Odpoved[] = [];
let dotazu = 0;
vi.mock("./supabaseClient", () => ({
  supabase: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => { dotazu += 1; return fronta.shift(); } }) }) }) },
}));

import { nactiConfigAzPujde } from "./serviceSettingsSync";

const vypadek: Odpoved = { data: null, error: { message: "Failed to fetch" } };

describe("nastavení servisu při výpadku", () => {
  beforeEach(() => { vi.useFakeTimers(); fronta.length = 0; dotazu = 0; });
  afterEach(() => { vi.useRealTimers(); });

  it("po výpadku se dočte samo, výchozí stav platí jen do té doby", async () => {
    fronta.push(vypadek, vypadek, { data: { config: { zasilky: true } }, error: null });
    const videno: unknown[] = [];
    nactiConfigAzPujde("az-1", (c) => videno.push(c));
    await vi.advanceTimersByTimeAsync(0);
    expect(videno).toEqual([null]);
    await vi.advanceTimersByTimeAsync(3_000);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(videno).toEqual([null, { zasilky: true }]);
    await vi.advanceTimersByTimeAsync(300_000);
    expect(dotazu).toBe(3);
  });

  it("servis bez uloženého nastavení se neptá dokola a ukončení zastaví pokusy", async () => {
    fronta.push({ data: null, error: null });
    nactiConfigAzPujde("az-2", () => {});
    await vi.advanceTimersByTimeAsync(300_000);
    expect(dotazu).toBe(1);
    fronta.push(vypadek);
    const prestan = nactiConfigAzPujde("az-3", () => {});
    await vi.advanceTimersByTimeAsync(0);
    prestan();
    await vi.advanceTimersByTimeAsync(300_000);
    expect(dotazu).toBe(2);
  });
});
