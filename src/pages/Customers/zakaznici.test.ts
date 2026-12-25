import { describe, expect, it } from "vitest";
import type { CustomerRecord } from "./CustomerList";
import {
  bezDiakritiky, indexHledani, inicialy, najdiDuplicity, odpovidaFiltru, pocetZakazniku, relativneDatum,
  seradZakazniky, seskupZarizeni, shodaHledani, smazanoOpravdu, souhrnyZakazek, prazdnySouhrn, telOdkaz,
  type ZakazkaZakaznika,
  utracenoZakaznika,
} from "./zakaznici";
import { jeStornoStav } from "../../lib/stornoStav";

const z = (p: Partial<CustomerRecord> & { id: string; name: string }): CustomerRecord => ({
  ticketIds: [], createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z", ...p,
});
const zak = (p: Partial<ZakazkaZakaznika> & { customerId: string }): ZakazkaZakaznika => ({
  id: Math.random().toString(36), title: null, serial: null, status: "received", createdAt: "2026-05-01T00:00:00Z", ...p,
});
const konecny = (s: string) => s === "issued";

describe("hledání", () => {
  const martina = z({ id: "1", name: "Martina Dvořáková", phone: "+420601000112", email: "martina@example.test", ico: "00000019", addressCity: "Plzeň" });
  const souhrn = souhrnyZakazek([zak({ customerId: "1", title: "iPhone 13", serial: "IMEI3567890014471" })], konecny).get("1")!;
  const idx = indexHledani(martina, souhrn);
  const najdi = (q: string) => shodaHledani(martina, idx, souhrn, q);

  it("bez háčků a velikosti písmen", () => {
    expect(bezDiakritiky("Dvořáková Plzeň")).toBe("dvorakova plzen");
    expect(najdi("dvorakova")).not.toBeNull();
    expect(najdi("MARTINA plzen")).not.toBeNull();
  });
  it("telefon s mezerami i bez předvolby", () => {
    expect(najdi("601 000 112")).not.toBeNull();
    expect(najdi("+420 601 000 112")).not.toBeNull();
    expect(najdi("601 000 999")).toBeNull();
  });
  it("zařízení a IMEI s důvodem", () => {
    expect(najdi("iphone")?.duvod).toBe("zařízení: iPhone 13 · IMEI3567890014471");
    expect(najdi("4471")?.duvod).toContain("zařízení");
  });
  it("IČO a e-mail s důvodem", () => {
    expect(najdi("00000019")?.duvod).toBe("IČO 00000019");
    expect(najdi("martina@")).not.toBeNull();
  });
  it("nenajde nesouvisející", () => {
    expect(najdi("samsung")).toBeNull();
  });
});

describe("souhrn zakázek a zařízení", () => {
  it("počítá otevřené, poslední a seskupí zařízení podle sériového čísla", () => {
    const s = souhrnyZakazek([
      zak({ customerId: "a", title: "iPhone 13", serial: "SN1", status: "issued", createdAt: "2026-01-01T00:00:00Z" }),
      zak({ customerId: "a", title: "iPhone 13 Pro?", serial: "sn1", status: "received", createdAt: "2026-06-01T00:00:00Z" }),
      zak({ customerId: "a", title: "MacBook", serial: null, status: "issued" }),
    ], konecny).get("a")!;
    expect(s.pocet).toBe(3);
    expect(s.otevrene).toBe(1);
    expect(s.posledni).toBe("2026-06-01T00:00:00Z");
    expect(s.zarizeni).toEqual([{ nazev: "iPhone 13", serial: "SN1", pocet: 2 }, { nazev: "MacBook", serial: null, pocet: 1 }]);
  });
  it("přeskočí zakázky bez zařízení", () => {
    expect(seskupZarizeni([{ title: " ", serial: null }])).toEqual([]);
  });
});

describe("duplicity a filtry", () => {
  const seznam = [
    z({ id: "1", name: "Martina Dvořáková", phone: "+420601000112" }),
    z({ id: "2", name: "martina  dvorakova" }),
    z({ id: "7", name: "Jan Novák", phone: "+420601000111" }),
    z({ id: "8", name: "Jan Novák", phone: "+420601000222" }),
    z({ id: "3", name: "Jan", email: "jan@example.test" }),
    z({ id: "4", name: "Jan Novák", email: "JAN@example.test", company: "Novák s.r.o." }),
    z({ id: "5", name: "Anonymizovaný zákazník #ab12" }),
    z({ id: "6", name: "Anonymizovaný zákazník #ab12" }),
  ];
  const dup = najdiDuplicity(seznam);
  it("stejné celé jméno bez háčků i stejný e-mail", () => {
    expect(dup.get("1")).toEqual(["2"]);
    expect(dup.get("3")).toEqual(["4"]);
    expect(dup.has("5")).toBe(false);
    // stejné jméno, dva různé telefony = dva lidé
    expect(dup.get("7")).toEqual(["4"]);
    expect(dup.get("8")).toEqual(["4"]);
  });
  it("filtry", () => {
    const s = prazdnySouhrn();
    const k = (id: string) => seznam.find((c) => c.id === id)!;
    expect(odpovidaFiltru(k("4"), "firmy", s, dup)).toBe(true);
    expect(odpovidaFiltru(k("1"), "firmy", s, dup)).toBe(false);
    expect(odpovidaFiltru(k("3"), "bez_telefonu", s, dup)).toBe(true);
    expect(odpovidaFiltru(k("1"), "otevrena", { ...s, otevrene: 1 }, dup)).toBe(true);
    expect(odpovidaFiltru(k("1"), "duplicity", s, dup)).toBe(true);
    expect(odpovidaFiltru(k("7"), "duplicity", s, dup)).toBe(true); // kvůli kartě 4 bez telefonu
  });
});

describe("řazení", () => {
  const a = z({ id: "a", name: "Adam", createdAt: "2026-03-01T00:00:00Z" });
  const b = z({ id: "b", name: "Bára", createdAt: "2026-01-01T00:00:00Z" });
  const c = z({ id: "c", name: "Čeněk", createdAt: "2026-02-01T00:00:00Z" });
  const souhrny: Record<string, { pocet: number; posledni: string | null }> = { a: { pocet: 1, posledni: null }, b: { pocet: 5, posledni: "2026-12-01T00:00:00Z" }, c: { pocet: 0, posledni: null } };
  const s = (id: string) => ({ ...prazdnySouhrn(), ...souhrny[id] });
  const jmena = (r: Parameters<typeof seradZakazniky>[1]) => seradZakazniky([c, b, a], r, s).map((x) => x.name);
  it("podle jména česky (Č za C)", () => expect(jmena("jmeno")).toEqual(["Adam", "Bára", "Čeněk"]));
  it("naposledy v servisu, bez zakázky podle založení", () => expect(jmena("naposledy")).toEqual(["Bára", "Adam", "Čeněk"]));
  it("počet zakázek", () => expect(jmena("zakazky")).toEqual(["Bára", "Adam", "Čeněk"]));
  it("nově přidaní", () => expect(jmena("nove")).toEqual(["Adam", "Čeněk", "Bára"]));
});

describe("drobnosti", () => {
  it("iniciály", () => {
    expect(inicialy("Martina Dvořáková")).toBe("MD");
    expect(inicialy("Eva")).toBe("EV");
    expect(inicialy("  ")).toBe("?");
  });
  it("relativní datum", () => {
    const ted = new Date("2026-12-10T12:00:00");
    expect(relativneDatum("2026-12-10T08:00:00", ted)).toBe("dnes");
    expect(relativneDatum("2026-12-09T08:00:00", ted)).toBe("včera");
    expect(relativneDatum("2026-11-19T08:00:00", ted)).toBe("před 3 týdny");
    expect(relativneDatum("2026-07-01T08:00:00", ted)).toBe("před 5 měs.");
    expect(relativneDatum("2025-11-01T08:00:00", ted)).toBe("před rokem");
    expect(relativneDatum("2023-11-01T08:00:00", ted)).toBe("před 3 roky");
    expect(relativneDatum(null, ted)).toBe("");
  });
  it("počty a odkazy", () => {
    expect(pocetZakazniku(3214)).toMatch(/^3\s214 zákazníků$/);
    expect(pocetZakazniku(3)).toBe("3 zákazníci");
    expect(telOdkaz("+420 601 000 112")).toBe("tel:+420601000112");
  });
  it("mazání odmítnuté RLS (200 a prázdné pole) není smazání", () => {
    expect(smazanoOpravdu([])).toBe(false);
    expect(smazanoOpravdu(null)).toBe(false);
    expect(smazanoOpravdu([{ id: "x" }])).toBe(true);
  });
  it("utraceno nesčítá rozdělané ani stornované zakázky (i přejmenované storno)", () => {
    const nazvy: Record<string, string> = { completed: "Vydáno", cancelled: "Storno", vlastni: "Neopraveno", received: "Přijato" };
    const zakazky = [
      { status: "completed", cena: 1000 },
      { status: "cancelled", cena: 500 },
      { status: "vlastni", cena: 300 },
      { status: "received", cena: 200 },
    ];
    expect(utracenoZakaznika(zakazky, (k) => k !== "received", (k) => jeStornoStav(k, nazvy[k]))).toBe(1000);
  });
});
