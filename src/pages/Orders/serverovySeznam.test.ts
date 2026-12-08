import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { SLOUPCE_SEZNAMU } from "../../lib/sloupceZakazky";
import { hraniceTerminu, rezimZRadku, rozdilStinu } from "./serverovySeznam";

describe("serverovySeznam", () => {
  it("přepínač: jen \"zapnuto\" a \"stin\", cokoli jiného = vypnuto", () => {
    expect(rezimZRadku(null)).toBe("vypnuto");
    expect(rezimZRadku({})).toBe("vypnuto");
    expect(rezimZRadku({ rezim: "vypnuto" })).toBe("vypnuto");
    expect(rezimZRadku({ rezim: true })).toBe("vypnuto");
    expect(rezimZRadku({ rezim: "stin" })).toBe("stin");
    expect(rezimZRadku({ rezim: "zapnuto" })).toBe("zapnuto");
  });

  it("hranice Termínů = místní půlnoc dne dnes + 3 (práh 2 dny)", () => {
    const h = hraniceTerminu(new Date(2026, 11, 7, 23, 59));
    expect([h.getFullYear(), h.getMonth(), h.getDate(), h.getHours(), h.getMinutes()]).toEqual([2026, 11, 10, 0, 0]);
  });

  it("stín loguje jen počty a pozici, žádná id ani text", () => {
    expect(rozdilStinu({ klientIds: ["a", "b"], serverIds: ["a", "b"], klientCelkem: 2, serverCelkem: 2, klientPocty: { all: 2 }, serverPocty: { all: 2 } })).toBeNull();
    const r = rozdilStinu({ klientIds: ["a", "b", "c"], serverIds: ["a", "c"], klientCelkem: 3, serverCelkem: 2, klientPocty: { all: 3, active: 1 }, serverPocty: { all: 2, active: 1 } })!;
    expect(r).toEqual({ celkem_klient: 3, celkem_server: 2, prvni_neshoda_na_radku: 1, radku_klient: 3, radku_server: 2, pocty_lisi: "all:3/2" });
    expect(JSON.stringify(r)).not.toMatch(/"[abc]"/);
  });

  it("server vrací v řádku stránky všechny sloupce seznamu (SLOUPCE_SEZNAMU)", () => {
    // Poslední migrace, která funkci zakazky_seznam definuje (platí ta).
    const slozka = resolve(__dirname, "../../../supabase/migrations");
    const posledni = readdirSync(slozka)
      .filter((f) => f.endsWith(".sql"))
      .sort()
      .filter((f) => readFileSync(resolve(slozka, f), "utf8").includes("create or replace function public.zakazky_seznam("))
      .pop()!;
    const sql = readFileSync(resolve(slozka, posledni), "utf8");
    const zacatek = sql.indexOf("select jsonb_build_object(\n             'id'");
    const radek = sql.slice(zacatek, sql.indexOf("from public.tickets t", zacatek));
    const klice = [...radek.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
    expect(zacatek, "sestavení řádku v migraci").toBeGreaterThan(0);
    expect(SLOUPCE_SEZNAMU.split(",").filter((c) => !klice.includes(c))).toEqual([]);
  });
});
