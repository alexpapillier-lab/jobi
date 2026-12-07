import { describe, expect, it } from "vitest";
import index from "../../web/napoveda/index.json";
import { NAPOVEDA_K_CHYBE, napovedaKChybe, urlNapovedy } from "./napovedaOdkazy";
import { clankyKObrazovce } from "./napovedaHledani";
import { KAPITOLY } from "../pages/Settings/HelpSupportSettings";

type C = { id: string; obrazovky: string[]; sekce: Array<{ id: string }> };
const clanky = (index as unknown as { clanky: C[] }).clanky;
const najdi = (id: string) => clanky.find((c) => c.id === id);

describe("odkazy z aplikace do nápovědy", () => {
  it("každý odkaz z chybové hlášky vede na existující článek a kotvu", () => {
    for (const [, o] of NAPOVEDA_K_CHYBE) {
      const c = najdi(o.clanek);
      expect(c, o.clanek).toBeDefined();
      if (o.kotva) expect(c!.sekce.map((s) => s.id), `${o.clanek}#${o.kotva}`).toContain(o.kotva);
    }
  });

  it("kapitoly v Nastavení → Nápověda a podpora existují", () => {
    for (const k of KAPITOLY) expect(najdi(k.id), k.id).toBeDefined();
  });

  it("mapuje kódy chyb", () => {
    expect(napovedaKChybe("invoices.print_failed")?.clanek).toBe("tisk-dokumentu");
    expect(napovedaKChybe("invoices.handle_print_failed")?.clanek).toBe("tisk-dokumentu");
    expect(napovedaKChybe("portal.link_sms_failed")?.clanek).toBe("sms");
    expect(napovedaKChybe("orders.save_failed")).toBeNull();
    expect(urlNapovedy({ clanek: "zakaznici", kotva: "x" })).toBe("https://appjobi.com/napoveda/zakaznici#x");
  });
});

describe("články k obrazovce", () => {
  it("najde články ke stránce i k podsekci Nastavení", () => {
    expect(clankyKObrazovce(clanky, "customers", null).map((c) => c.id)).toContain("zakaznici");
    expect(clankyKObrazovce(clanky, "settings", "service_sms").map((c) => c.id)).toContain("sms");
    expect(clankyKObrazovce(clanky, "settings", null)).toEqual([]);
  });

  it("konkrétnější článek má přednost a vrací se nejvýš limit", () => {
    const a = { id: "a", obrazovky: ["orders", "customers", "devices"] };
    const b = { id: "b", obrazovky: ["orders"] };
    expect(clankyKObrazovce([a, b], "orders", null).map((c) => c.id)).toEqual(["b", "a"]);
    expect(clankyKObrazovce([a, b], "orders", null, 1)).toHaveLength(1);
  });

  it("každá hlavní stránka aplikace má aspoň jeden návod", () => {
    for (const p of ["orders", "customers", "inventory", "invoices", "settings:service_team", "settings:service_sms"]) {
      const [page, sub] = p.includes(":") ? p.split(":") : [p, null];
      expect(clankyKObrazovce(clanky, page, sub).length, p).toBeGreaterThan(0);
    }
  });
});
