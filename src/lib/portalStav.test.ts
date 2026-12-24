/**
 * Stav zakázky v zákaznickém portálu (supabase/functions/_shared/portalStav.ts).
 *
 * Hlídá hlavně dvě věci: že zákazník bez zapnutí neuvidí nic a že skrytý stav
 * se navenek nijak neliší od vypnuté funkce. Do odpovědi portálu smí jen krok
 * a datum – nikdy klíč, název ani barva stavu servisu.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  KROKY_PORTALU,
  KLIC_PORTAL_STAV,
  NAZVY_KROKU,
  normalizujPortalStav,
  stavProPortal,
  volbaProStav,
  vychoziKrok,
} from "../../supabase/functions/_shared/portalStav";
import { sestavPayload, type TicketRow, type Zdroje } from "../../supabase/functions/_shared/portalPayload";

const OD = "2026-12-09T10:15:00.000Z";

describe("normalizujPortalStav", () => {
  it("bez nastavení je funkce vypnutá", () => {
    expect(normalizujPortalStav(undefined)).toEqual({ zapnuto: false, kroky: {} });
    expect(normalizujPortalStav("ano")).toEqual({ zapnuto: false, kroky: {} });
    expect(normalizujPortalStav({ zapnuto: "true" }).zapnuto).toBe(false);
  });

  it("neznámé volby zahodí, platné nechá", () => {
    expect(normalizujPortalStav({ zapnuto: true, kroky: { a: "oprava", b: "TAJNE", c: 3, d: "skryt" } }))
      .toEqual({ zapnuto: true, kroky: { a: "oprava", d: "skryt" } });
  });
});

describe("vychoziKrok – návrh pro stavy, o kterých servis nerozhodl", () => {
  it("výchozí stavy Jobi", () => {
    const ocekavane: Record<string, string> = {
      received: "prijato", diagnosis: "diagnostika", repair: "oprava", testing: "oprava",
      ready: "hotovo", completed: "predano", cancelled: "ukonceno",
    };
    for (const [key, krok] of Object.entries(ocekavane)) expect(vychoziKrok({ key }), key).toBe(krok);
  });

  it("vlastní stavy podle názvu", () => {
    expect(vychoziKrok({ key: "x1", label: "Čeká na díl" })).toBe("oprava");
    expect(vychoziKrok({ key: "x2", label: "Připraveno k vyzvednutí" })).toBe("hotovo");
    expect(vychoziKrok({ key: "x3", label: "Vyzvednuto" })).toBe("predano");
    expect(vychoziKrok({ key: "x4", label: "Vráceno neopravené", is_final: true })).toBe("ukonceno");
    expect(vychoziKrok({ key: "x5", label: "Cenová nabídka" })).toBe("diagnostika");
  });

  it("co se poznat nedá, zůstane skryté (finální stav jako předání)", () => {
    expect(vychoziKrok({ key: "x6", label: "Pepa" })).toBe("skryt");
    expect(vychoziKrok({ key: "x7", label: "Pepa", is_final: true })).toBe("predano");
  });

  it("volba servisu má přednost před návrhem", () => {
    expect(volbaProStav({ zapnuto: true, kroky: { repair: "skryt" } }, { key: "repair" })).toBe("skryt");
  });

  it("každý krok osy má název pro Nastavení", () => {
    for (const k of KROKY_PORTALU) expect(NAZVY_KROKU[k].length).toBeGreaterThan(3);
  });
});

describe("stavProPortal – co smí ven", () => {
  const zapnuto = (kroky = {}) => ({ [KLIC_PORTAL_STAV]: { zapnuto: true, kroky } });

  it("vypnuto → nic", () => {
    expect(stavProPortal({}, { key: "repair" }, OD)).toBeNull();
    expect(stavProPortal({ [KLIC_PORTAL_STAV]: { zapnuto: false, kroky: { repair: "oprava" } } }, { key: "repair" }, OD)).toBeNull();
  });

  it("zapnuto → krok a datum posledního posunu", () => {
    expect(stavProPortal(zapnuto(), { key: "repair" }, OD)).toEqual({ krok: "oprava", od: OD });
    expect(stavProPortal(zapnuto(), { key: "repair" }, null)).toEqual({ krok: "oprava", od: null });
    expect(stavProPortal(zapnuto(), { key: "repair" }, "nesmysl")).toEqual({ krok: "oprava", od: null });
  });

  it("skrytý stav vypadá úplně stejně jako vypnutá funkce", () => {
    expect(stavProPortal(zapnuto({ repair: "skryt" }), { key: "repair" }, OD)).toBe(stavProPortal({}, { key: "repair" }, OD));
    expect(stavProPortal(zapnuto(), null, OD)).toBeNull();
  });
});

describe("progress v odpovědi portálu", () => {
  const zakazka = { status: "x-tajny", status_changed_at: OD, performed_repairs: [], quote_status: "none" } as unknown as TicketRow;
  const zdroje = (config: Record<string, unknown>): Zdroje => ({
    ticket: zakazka,
    stav: { key: "x-tajny", label: "TAJNE-Čeká na Pepu", bg: "#TAJNE1", fg: "#TAJNE2", is_final: false },
    config,
    nazevServisu: "Servis",
    pobocka: null,
  });

  it("vypnuto i skryto → progress null a v odpovědi ani stopa po stavu", () => {
    for (const config of [{}, { [KLIC_PORTAL_STAV]: { zapnuto: true, kroky: { "x-tajny": "skryt" } } }]) {
      const p = sestavPayload(zdroje(config));
      expect(p.ticket.progress).toBeNull();
      const text = JSON.stringify(p);
      expect(text).not.toMatch(/TAJNE|x-tajny/);
      // Datum posunu taky ne – i to by prozradilo, že se se zakázkou něco děje.
      expect(text).not.toContain(OD);
    }
  });

  it("zapnuto → jen krok a datum, ne klíč, název ani barva", () => {
    const p = sestavPayload(zdroje({ [KLIC_PORTAL_STAV]: { zapnuto: true, kroky: { "x-tajny": "oprava" } } }));
    expect(p.ticket.progress).toEqual({ step: "oprava", since: OD });
    expect(JSON.stringify(p)).not.toMatch(/TAJNE|x-tajny/);
  });
});

describe("portál v prohlížeči zná všechny kroky", () => {
  it("web/z/portal.js má zákaznický text pro každý krok", () => {
    const js = readFileSync(join(__dirname, "..", "..", "web", "z", "portal.js"), "utf8");
    for (const k of [...KROKY_PORTALU, "ukonceno"]) expect(js, k).toMatch(new RegExp(`\\b${k}:\\s*\\{`));
  });
});

describe("podpis v portálu", () => {
  it("nepřekresluje se při změně stavu ani po schválení nabídky – zákazníkovi by zmizel rozkreslený podpis a souhlasy", () => {
    const zdroj = readFileSync(join(__dirname, "../../web/z/portal.js"), "utf-8");
    const otisk = zdroj.match(/\n\s*sign: fp\(.*\),/)?.[0] ?? "";
    expect(otisk).toContain("jeHotova(ticket)");
    expect(otisk).not.toMatch(/ticket\.progress|ticket\.status/);
    expect(zdroj).toMatch(/if \(first \|\| state\.fingerprints\.sign !== fps\.sign\) \{/);
  });
});
