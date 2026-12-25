import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const volani = vi.hoisted(() => vi.fn());
vi.mock("../../lib/supabaseClient", () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: "x" } } }) } },
  supabaseUrl: "http://test",
  supabaseFetch: volani,
}));
import { pripojFotkyZTelefonu } from "./fotkyZTelefonu";

const odpoved = (status: number) => ({ ok: status < 300, status });
const spust = async () => { const p = pripojFotkyZTelefonu("t", "z"); await vi.runAllTimersAsync(); return p; };

beforeEach(() => { vi.useFakeTimers(); volani.mockReset(); vi.spyOn(console, "warn").mockImplementation(() => {}); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

it("krátký výpadek: druhý pokus fotky připojí", async () => {
  volani.mockResolvedValueOnce(odpoved(503)).mockResolvedValueOnce(odpoved(200));
  expect(await spust()).toBe(true);
  expect(volani).toHaveBeenCalledTimes(2);
});

it("„nenalezeno“ po výpadku se nevydává za připojené fotky", async () => {
  volani.mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValueOnce(odpoved(404));
  expect(await spust()).toBe(false);
});

it("funkce focení hlásí výpadek databáze jako 503, ne jako chybějící odkaz nebo oprávnění", () => {
  for (const f of ["capture-claim-draft", "capture-list-draft", "capture-create-token", "capture-upload"]) {
    const zdroj = readFileSync(join(__dirname, "../../../supabase/functions", f, "index.ts"), "utf8");
    expect(zdroj, f).toContain("status: 503");
    expect(zdroj, f).not.toContain(".single()");
    expect(zdroj, f).not.toMatch(/if \((tokenErr|ticketErr) \|\|/);
  }
});
