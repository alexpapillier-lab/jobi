import { describe, expect, it, vi } from "vitest";

const chybne = new Set<string>();
vi.mock("./supabaseClient", () => ({
  supabase: {
    from: (tabulka: string) => {
      const q: any = new Proxy({}, {
        get: (_, k) => {
          if (k === "then") return (ok: (v: unknown) => void) => ok(chybne.has(tabulka) ? { data: null, error: { message: "výpadek" } } : { data: [], error: null });
          if (k === "maybeSingle") return () => Promise.resolve({ data: { id: "t1", code: "A1", performed_repairs: [{ price: 900 }], status: "ready" }, error: null });
          return () => q;
        },
      });
      return q;
    },
  },
}));

import { nactiPolozkuZakazky } from "./pokladna";

describe("platba zakázky, když se nenačtou dosavadní platby", () => {
  it.each(["pokladna_pohyby", "invoice_tickets", "invoices"])("výpadek %s je chyba, ne „zbývá celá částka“", async (tabulka) => {
    chybne.clear();
    chybne.add(tabulka);
    await expect(nactiPolozkuZakazky("s", "t1")).rejects.toThrow();
  });
  it("bez výpadku položku vrátí", async () => {
    chybne.clear();
    expect((await nactiPolozkuZakazky("s", "t1"))?.zaplaceno).toBe(0);
  });
});
