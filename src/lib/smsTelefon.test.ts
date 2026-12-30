import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { prijemceTelefonu } from "../../supabase/functions/_shared/smsTelefon";

const ID = "a7000000-0000-0000-0000-000000000001";
const telo = { klic_brany: "klic", konverzace: ID, body: "Dobrý den", idempotency_key: ID };
const klient = (data: unknown, error: { code?: string } | null = null) => ({ rpc: vi.fn(async () => ({ data, error })) });

describe("odeslání SMS z aplikace Jobi SMS", () => {
  it("servis, příjemce a zakázka jsou z databáze, ne z požadavku", async () => {
    const svc = klient({ stav: "ok", service_id: "servis", telefon: "+420601000701", ticket_id: "zakazka", jmeno: "Jana", pobocka: "Brno" });
    const p = await prijemceTelefonu(svc, { ...telo, service_id: "cizi", to: "+420601000999", ticket_id: "cizi" });
    expect(p).toEqual({ ok: true, serviceId: "servis", to: "+420601000701", ticketId: "zakazka", customerName: "Jana", pobocka: "Brno" });
    expect(svc.rpc).toHaveBeenCalledWith("sms_app_prijemce", { p_klic: "klic", p_konverzace: ID, p_zakazka: null });
  });

  it.each([
    [null, { code: "28000" }, 401, "nesparovano"],
    [null, { code: "57014" }, 503, "pozdeji"],
    [null, null, 503, "pozdeji"],
    [{ stav: "vypnuto" }, null, 403, "vypnuto"],
    [{ stav: "zamceno" }, null, 403, "zamceno"],
    [{ stav: "cizi" }, null, 403, "pobocka"],
    [{ stav: "nenalezeno" }, null, 404, "nenalezeno"],
    [{ stav: "ok" }, null, 404, "nenalezeno"],
  ])("%j %j = %i %s", async (data, error, status, code) => {
    expect(await prijemceTelefonu(klient(data, error), telo)).toMatchObject({ ok: false, status, telo: { code } });
  });

  it.each([
    { klic_brany: "" }, { klic_brany: 1 }, { konverzace: undefined }, { konverzace: "x" }, { zakazka: ID }, { idempotency_key: undefined }, { idempotency_key: "krátký" },
  ])("neúplný požadavek %j se databáze ani neptá", async (zmena) => {
    const svc = klient({ stav: "ok" });
    expect(await prijemceTelefonu(svc, { ...telo, ...zmena })).toMatchObject({ ok: false, status: 400 });
    expect(svc.rpc).not.toHaveBeenCalled();
  });

  it("cesta telefonu v sms-send jde přes všechny společné kontroly", () => {
    const f = readFileSync(join(__dirname, "../../supabase/functions/sms-send/index.ts"), "utf8");
    const poradi = ["await prijemceTelefonu(", "povolenaPredvolba(", '.eq("ukazka", true)', "await zamceniServisu(", '"has_entitlement"', '"sms_smi_poslat"', "await rezervujSms(", "await vazbaProOdeslani(", "await odesliSms("];
    const mista = poradi.map((x) => f.indexOf(x));
    expect(mista.every((x) => x > 0)).toBe(true);
    expect(mista).toEqual([...mista].sort((a, b) => a - b));
    // Jediná kontrola jen pro uživatele je pobočka; telefonu ji dělá sms_app_prijemce.
    expect(f.match(/if \(uzivatel\)/g)).toHaveLength(1);
    // Náhradu neodeslané zprávy telefon žádat nemůže.
    expect(f).toContain("const nahrada = uzivatel ? zadostONahradu(body) : undefined;");
  });
});
