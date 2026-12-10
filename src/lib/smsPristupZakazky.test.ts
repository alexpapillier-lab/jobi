import { describe, expect, it } from "vitest";
import { smiPsatKZakazce, zakazkyKOvereni, type KlientUzivatele, type KlientZakazek } from "../../supabase/functions/_shared/smsPristupZakazky";

const S = "servis-a";
function svc(radek: { service_id: string; branch_id: string | null; location_branch_id: string | null } | null, error: unknown = null): KlientZakazek {
  return { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: radek, error }) }) }) }) };
}
function uzivatel(vysledek: unknown, error: unknown = null, volani: unknown[] = []): KlientUzivatele {
  return { rpc: async (fn, args) => { volani.push({ fn, args }); return { data: vysledek, error }; } };
}

describe("smiPsatKZakazce", () => {
  it("rozhoduje databázová funkce z RLS zakázek, s pobočkou i místem zakázky", async () => {
    const volani: unknown[] = [];
    const r = await smiPsatKZakazce(svc({ service_id: S, branch_id: "b1", location_branch_id: "b2" }), uzivatel(true, null, volani), S, "t");
    expect(r).toBe("ano");
    expect(volani).toEqual([{ fn: "zakazka_viditelna_podle_mista", args: { p_service_id: S, p_branch_id: "b1", p_location_branch_id: "b2" } }]);
  });
  it("cizí pobočka = ne", async () => {
    expect(await smiPsatKZakazce(svc({ service_id: S, branch_id: "b1", location_branch_id: null }), uzivatel(false), S, "t")).toBe("ne");
  });
  it("zakázka jiného servisu nebo neexistující = ne, databáze se ani neptá", async () => {
    const volani: unknown[] = [];
    expect(await smiPsatKZakazce(svc({ service_id: "jiny", branch_id: null, location_branch_id: null }), uzivatel(true, null, volani), S, "t")).toBe("ne");
    expect(await smiPsatKZakazce(svc(null), uzivatel(true, null, volani), S, "t")).toBe("ne");
    expect(volani).toEqual([]);
  });
  it("chyba čtení nebo ověření = chyba (neposílat)", async () => {
    expect(await smiPsatKZakazce(svc(null, { message: "x" }), uzivatel(true), S, "t")).toBe("chyba");
    expect(await smiPsatKZakazce(svc({ service_id: S, branch_id: null, location_branch_id: null }), uzivatel(null, { message: "x" }), S, "t")).toBe("chyba");
  });
});

describe("zakazkyKOvereni", () => {
  it("zakázka z požadavku i z konverzace, bez duplicit a prázdných", () => {
    expect(zakazkyKOvereni("a", "b")).toEqual(["a", "b"]);
    expect(zakazkyKOvereni("a", "a")).toEqual(["a"]);
    expect(zakazkyKOvereni(null, null)).toEqual([]);
  });
});
