import { describe, expect, it } from "vitest";
import { vlozJednou, type PametPokusu } from "./vlozJednou";

/** Databáze s primárním klíčem; `ztrat` = uloží, ale odpověď se nedoručí. */
function databaze() {
  const radky = new Map<string, Record<string, unknown>>();
  const stav = { ztrat: false, spadni: false };
  const klient = {
    from: () => ({
      insert: (r: Record<string, unknown>) => ({ select: () => ({ single: async () => {
        if (stav.spadni) return { data: null, error: { message: "Failed to fetch" } };
        if (radky.has(String(r.id))) return { data: null, error: { code: "23505", message: 'duplicate key value violates unique constraint "tickets_pkey"' } };
        radky.set(String(r.id), r);
        return stav.ztrat ? { data: null, error: { message: "Failed to fetch" } } : { data: r, error: null };
      } }) }),
      select: () => ({ eq: (_s: string, id: string) => ({ maybeSingle: async () => ({ data: radky.get(id) ?? null, error: null }) }) }),
    }),
  };
  return { klient, radky, stav };
}

describe("vlozJednou", () => {
  it("uloženo, ale odpověď se ztratila: druhé kliknutí vrátí původní záznam", async () => {
    const { klient, radky, stav } = databaze();
    const pamet: PametPokusu = new Map();
    stav.ztrat = true;
    expect((await vlozJednou(klient, "tickets", { code: "A1" }, { pamet, podpis: "x" })).error?.message).toBe("Failed to fetch");
    stav.ztrat = false;
    const r = await vlozJednou<{ code: string }>(klient, "tickets", { code: "A2" }, { pamet, podpis: "x" });
    expect(r.error).toBeNull();
    expect(r.data?.code).toBe("A1");
    expect(radky.size).toBe(1);
  });

  it("neuloženo: opakování založí jeden záznam; další stejný po úspěchu je nový", async () => {
    const { klient, radky, stav } = databaze();
    const pamet: PametPokusu = new Map();
    stav.spadni = true;
    await vlozJednou(klient, "tickets", {}, { pamet, podpis: "x" });
    stav.spadni = false;
    await vlozJednou(klient, "tickets", {}, { pamet, podpis: "x" });
    expect(radky.size).toBe(1);
    await vlozJednou(klient, "tickets", {}, { pamet, podpis: "x" });
    expect(radky.size).toBe(2);
  });

  it("jiný obsah nebo starý pokus je nový záznam", async () => {
    const { klient, radky, stav } = databaze();
    const pamet: PametPokusu = new Map();
    stav.ztrat = true;
    await vlozJednou(klient, "tickets", {}, { pamet, podpis: "x", ted: 0 });
    stav.ztrat = false;
    await vlozJednou(klient, "tickets", {}, { pamet, podpis: "y", ted: 1000 });
    await vlozJednou(klient, "tickets", {}, { pamet, podpis: "x", ted: 3_600_000 });
    expect(radky.size).toBe(3);
  });
});
