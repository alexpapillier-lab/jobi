/**
 * Ukázkový režim (?demo=…) nesmí zapsat nic na server: zápisy kroků toku Owneru (bod 35 –
 * platba, oprava, část, náklad, pravidelné náklady, provize, CRM) vrátí „ukázka“ a klient
 * Supabase se vůbec nezavolá. Doplňuje prohlížečový smoke scripts/owner-e2e-demo.mjs.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

const volani = vi.hoisted(() => {
  const seznam: string[] = [];
  // jeDemo() čte window.location.search; demoRezim při importu obalí fetch a WebSocket.
  (globalThis as unknown as { window: unknown }).window = {
    location: { search: "?demo=60", hash: "#/" },
    fetch: () => Promise.reject(new Error("fetch v testu")),
    WebSocket: class {},
  };
  return seznam;
});

vi.mock("../lib/supabaseClient", () => {
  const zakaz = (co: string) => () => { volani.push(co); throw new Error(`Supabase se v ukázce nesmí volat (${co})`); };
  const klient = { rpc: zakaz("rpc"), from: zakaz("from"), functions: { invoke: zakaz("functions") }, auth: { getSession: zakaz("auth") } };
  return { supabase: klient, getSupabaseClient: () => klient, supabaseUrl: "https://demo.invalid", supabaseAnonKey: "x", supabaseFetch: zakaz("fetch") };
});

import { jeDemo } from "./demoRezim";
import { opravitPlatbu, zapsatPlatbu, zrusitCastPlatby } from "./finance/zapis";
import { pripravitOcekavane, prijmoutProvizi, stornovatNaklad, ulozNaklad, zrusitPrijemProvize } from "./ekonomika/data";
import { propojZajemce, ulozPoznamku, ulozPrilezitost, ulozUkol, ulozZajemce } from "./crm/data";
import type { Povinnost } from "./finance/model";

beforeAll(() => { vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 50 }); });

const pov: Povinnost = {
  klic: "s|2026-11", serviceId: "s", nazev: "Servis", obdobi: "2026-11", ocekavano: 990, uhrazeno: 0, zbyva: 990, splatnost: "2026-11-05",
  zaplacenoAt: null, nahlasenoAt: null, stav: "po_splatnosti", dniPo: 30, zdroj: "evidence", faktura: null, duvod: "",
};

describe("ukázkový režim nic nezapisuje", () => {
  it("režim je zapnutý (vývojový build + ?demo)", () => {
    expect(jeDemo()).toBe(true);
  });
  it("platby: zápis, oprava a zrušení části", async () => {
    for (const r of [
      await zapsatPlatbu({ povinnost: pov, castka: 500, prijato: "2026-11-05", poznamka: "", klic: "demo-klic-0001" }),
      await opravitPlatbu({ serviceId: "s", obdobi: "2026-10", castka: 900, zaplaceno: null, duvod: "x", klic: "demo-klic-0002" }),
      await zrusitCastPlatby("c1", "x"),
    ]) {
      expect(r.ok).toBe(true);
      expect(r.zprava).toMatch(/Ukázka/);
    }
  });
  it("ekonomika: náklad v cizí měně, storno, pravidelné, provize", async () => {
    const naklad = { kategorieId: "k", dodavatelId: null, nazev: "Twilio", popis: null, castka: 40, mena: "EUR", castkaCzk: 1004, kurz: 25.1, kurzZdroj: "cnb", kurzDatum: "2026-11-30", dokladPrijat: null, uhrazeno: "2026-12-01", stav: "uhrazeny", obdobiOd: "2026-11-01", obdobiDo: "2026-11-30", rozpocitat: false, serviceId: "s", dphRezim: "bez_dph", dphSazba: null, poznamka: null };
    for (const r of [
      await ulozNaklad(naklad as unknown as Parameters<typeof ulozNaklad>[0], { klic: "demo-klic-0003" }),
      await stornovatNaklad("n1", "duplicita", true),
      await pripravitOcekavane("2026-12-31"),
      await prijmoutProvizi({ vyuctovaniId: 1, prijato: "2026-12-03", castka: 400, zdroj: "ucet", fakturaId: null, poznamka: null, klic: "demo-klic-0004" }),
      await zrusitPrijemProvize("p1", "omyl"),
    ]) {
      expect(r.ok).toBe(true);
      expect(r.zprava).toMatch(/Ukázka: .*Nic se neuložilo/);
    }
  });
  it("CRM: zájemce, propojení, poznámka, úkol, příležitost – jen v paměti prohlížeče", async () => {
    const z = await ulozZajemce(null, { nazev: "Demo zájemce E2E" }, null, true, "demo-klic-0005");
    expect(z.ok).toBe(true);
    for (const r of [
      z,
      await propojZajemce(z.ok && z.id ? z.id : "x", "demo-servis", "demo-klic-0006"),
      await ulozPoznamku(null, { zajemce_id: z.ok ? z.id ?? null : null, typ: "telefonat", text: "Ukázka" }, "demo-klic-0007"),
      await ulozUkol(null, { nazev: "Ukázkový úkol" }, "demo-klic-0008"),
      await ulozPrilezitost(null, { nazev: "Ukázková příležitost", typ: "tarif" }, null, "demo-klic-0009"),
    ]) { expect(r.ok).toBe(true); expect(r.zprava).toMatch(/ukázka – jen v paměti prohlížeče/); }
  });
  it("klient Supabase se ani jednou nezavolal", () => {
    expect(volani).toEqual([]);
  });
});
