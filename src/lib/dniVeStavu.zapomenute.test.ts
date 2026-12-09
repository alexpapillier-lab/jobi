import { afterEach, describe, expect, it, vi } from "vitest";
import {
  UDALOST_FILTRU_DLOUHO,
  dlouhoProServer,
  jeDlouhoVeStavu,
  pozadejFiltrDlouho,
  spoctiZapomenute,
  vezmiPozadavekFiltruDlouho,
  VYPNUTO_DNI_VE_STAVU,
} from "./dniVeStavu";

const ted = new Date("2026-12-08T10:00:00Z");
const preDni = (n: number, minut = 0) => new Date(ted.getTime() - n * 86_400_000 + minut * 60_000).toISOString();
const nastaveni = { dniPodleStavu: { done: 3, received: 5 } };

describe("Zapomenuté zakázky – pravidlo", () => {
  it("po limitu = aspoň N celých dní (stejně jako zakazka_dlouho_ve_stavu na serveru)", () => {
    expect(jeDlouhoVeStavu({ status: "done", statusChangedAt: preDni(3) }, nastaveni, ted)).toBe(true);
    expect(jeDlouhoVeStavu({ status: "done", statusChangedAt: preDni(3, 1) }, nastaveni, ted)).toBe(false);
    expect(jeDlouhoVeStavu({ status: "ready", statusChangedAt: preDni(30) }, nastaveni, ted)).toBe(false);
    expect(jeDlouhoVeStavu({ status: "done", statusChangedAt: null }, nastaveni, ted)).toBe(false);
    expect(jeDlouhoVeStavu({ status: "done", statusChangedAt: preDni(30) }, VYPNUTO_DNI_VE_STAVU, ted)).toBe(false);
  });

  it("parametr pro server: vypnuté hlídání se neposílá, jinak kopie mapy", () => {
    expect(dlouhoProServer(VYPNUTO_DNI_VE_STAVU)).toBeNull();
    const p = dlouhoProServer(nastaveni)!;
    expect(p).toEqual({ done: 3, received: 5 });
    p.done = 99;
    expect(nastaveni.dniPodleStavu.done).toBe(3);
  });
});

describe("Zapomenuté zakázky – karta na Dnes", () => {
  const zakazky = [
    { status: "done", statusChangedAt: preDni(7) },
    { status: "done", statusChangedAt: preDni(4) },
    { status: "done", statusChangedAt: preDni(1) },
    { status: "received", statusChangedAt: preDni(5) },
    { status: "ready", statusChangedAt: preDni(40) },
    { status: null, statusChangedAt: preDni(40) },
  ];

  it("počty podle stavů v pořadí stavů servisu, s nejdelší dobou", () => {
    expect(spoctiZapomenute(zakazky, nastaveni, ["received", "done", "ready"], ted)).toEqual([
      { stav: "received", pocet: 1, nejdeleDni: 5 },
      { stav: "done", pocet: 2, nejdeleDni: 7 },
    ]);
  });

  it("vypnuté hlídání nebo nic po limitu = prázdné (karta se neukáže)", () => {
    expect(spoctiZapomenute(zakazky, VYPNUTO_DNI_VE_STAVU, ["done"], ted)).toEqual([]);
    expect(spoctiZapomenute([{ status: "done", statusChangedAt: preDni(1) }], nastaveni, ["done"], ted)).toEqual([]);
  });

  it("stav, který servis nemá v pořadí, jde na konec", () => {
    const r = spoctiZapomenute([{ status: "x", statusChangedAt: preDni(9) }, { status: "done", statusChangedAt: preDni(9) }], { dniPodleStavu: { x: 1, done: 1 } }, ["done"], ted);
    expect(r.map((z) => z.stav)).toEqual(["done", "x"]);
  });
});

describe("Zapomenuté zakázky – proklik do seznamu", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vezmiPozadavekFiltruDlouho();
  });

  it("požadavek počká na seznam a vyzvedne se jen jednou; otevře Zakázky", () => {
    const udalosti: { typ: string; detail: unknown }[] = [];
    vi.stubGlobal("window", { dispatchEvent: (e: CustomEvent) => udalosti.push({ typ: e.type, detail: e.detail }) });
    pozadejFiltrDlouho("done");
    expect(udalosti).toEqual([
      { typ: UDALOST_FILTRU_DLOUHO, detail: null },
      { typ: "jobsheet:navigate", detail: { page: "orders" } },
    ]);
    expect(vezmiPozadavekFiltruDlouho()).toEqual({ stav: "done" });
    expect(vezmiPozadavekFiltruDlouho()).toBeNull();
  });
});
