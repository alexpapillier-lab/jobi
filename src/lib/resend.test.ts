import { afterEach, describe, expect, it, vi } from "vitest";
import { jeTestovaciEmail, resendFetch, type PojistkaEmailu } from "../../supabase/functions/_shared/resend";

/** Pojistka, která vše pustí; volání si pamatuje. */
function pojistka(odpoved: { data?: unknown; error?: unknown } = { data: { ok: true } }, druh = "faktura") {
  const volani: Array<{ fn: string; args?: Record<string, unknown> }> = [];
  const p: PojistkaEmailu = {
    svc: { rpc: async (fn: string, args?: Record<string, unknown>) => { volani.push({ fn, args }); return { data: odpoved.data ?? null, error: odpoved.error ?? null }; } },
    serviceId: "s1",
    druh,
  };
  return { p, volani };
}

describe("testovací adresy se přes Resend neposílají", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("pozná testovací domény (RFC 2606) i se jménem", () => {
    for (const a of ["e2e@jobi.test", "x@foo.example", "a@b.invalid", "dev@localhost", "jan@example.com", "Jan <jan@EXAMPLE.org>", "x@sub.jobi.test."]) {
      expect(jeTestovaciEmail(a), a).toBe(true);
    }
    for (const a of ["jan@gmail.com", "servis@servis-praha.cz", "hlidac@appjobi.com", "x@testy.cz", "x@example.com.cz", "", null]) {
      expect(jeTestovaciEmail(a), String(a)).toBe(false);
    }
  });

  it("jen testovací příjemce → Resend se nevolá, vrátí se 200", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    const { p, volani } = pojistka();
    const r = await resendFetch({ method: "POST", body: JSON.stringify({ to: ["e2e-pozvany@jobi.test"], subject: "x" }) }, p);
    expect(volani).toHaveLength(0); // testovací e-mail se do stropu nepočítá
    expect(f).not.toHaveBeenCalled();
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ id: null, skipped: "test" });
  });

  it("smíšení příjemci → testovací se vyřadí, zbytek odejde", async () => {
    const f = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", f);
    const { p, volani } = pojistka();
    await resendFetch({ method: "POST", body: JSON.stringify({ to: ["a@jobi.test", "jan@gmail.com"], bcc: ["b@example.com"], subject: "x" }) }, p);
    expect(volani[0]).toEqual({ fn: "email_rezervuj", args: { p_service_id: "s1", p_druh: "faktura", p_prijemcu: 1 } });
    const telo = JSON.parse((f.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(telo.to).toEqual(["jan@gmail.com"]);
    expect(telo.bcc).toEqual([]);
  });
});

describe("pojistka e-mailů (vypínač a stropy)", () => {
  afterEach(() => vi.unstubAllGlobals());
  const init = { method: "POST", body: JSON.stringify({ to: ["jan@gmail.com", "eva@seznam.cz"], cc: ["x@firma.cz"], subject: "x" }) };

  it("počítá všechny skutečné příjemce", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
    const { p, volani } = pojistka();
    await resendFetch(init, p);
    expect(volani[0].args?.p_prijemcu).toBe(3);
  });

  it("zastaveno pojistkou → 429, Resend se nevolá", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    const { p } = pojistka({ data: { ok: false, duvod: "strop_den_servis", pocet: 200, strop: 200 } });
    const r = await resendFetch(init, p);
    expect(f).not.toHaveBeenCalled();
    expect(r.status).toBe(429);
    expect(await r.json()).toMatchObject({ pojistka: "strop_den_servis" });
  });

  it("pojistku nejde ověřit → neposílá se (fail closed)", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    const { p } = pojistka({ error: { message: "db down" } });
    const r = await resendFetch(init, p);
    expect(f).not.toHaveBeenCalled();
    expect(r.status).toBe(503);
  });

  it("poplach majiteli odejde i při chybě pojistky", async () => {
    const f = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", f);
    const { p } = pojistka({ error: { message: "db down" } }, "poplach");
    const r = await resendFetch(init, p);
    expect(f).toHaveBeenCalledTimes(1);
    expect(r.status).toBe(200);
  });

  it("každé volání resendFetch v edge funkcích předává pojistku", async () => {
    const { readFileSync, readdirSync, existsSync } = await import("node:fs");
    const koren = new URL("../../supabase/functions/", import.meta.url);
    const bezPojistky: string[] = [];
    for (const d of readdirSync(koren)) {
      const soubor = new URL(`${d}/index.ts`, koren);
      if (!existsSync(soubor)) continue;
      const s = readFileSync(soubor, "utf8");
      // Volání = „resendFetch(“ s objektem; druhý argument musí existovat.
      let i = s.indexOf("resendFetch({");
      while (i >= 0) {
        let hloubka = 0;
        let j = i + "resendFetch(".length;
        for (; j < s.length; j++) {
          if (s[j] === "{") hloubka++;
          else if (s[j] === "}" && --hloubka === 0) break;
        }
        if (s[j + 1] !== ",") bezPojistky.push(d);
        i = s.indexOf("resendFetch({", j);
      }
      if (/odesli:\s*resendFetch\b/.test(s)) bezPojistky.push(d);
    }
    expect(bezPojistky).toEqual([]);
  });
});
