import { describe, expect, it } from "vitest";
import { vstupCrm } from "./proAnalytiku";
import type { Poznamka, Prilezitost, Zakaznik } from "./model";

const poz = (serviceId: string | null, createdAt: string): Poznamka => ({ id: createdAt, serviceId, zajemceId: null, prilezitostId: null, typ: "pozadavek", text: "x", pripnuto: false, autorEmail: null, createdAt, upravenoAt: null });
const pril = (stav: Prilezitost["stav"], serviceId: string | null = "s1"): Prilezitost => ({ id: stav, serviceId, zajemceId: null, nazev: `P ${stav}`, typ: "upsell" as Prilezitost["typ"], signal: null, mrrNavyseni: 500, stav, termin: null, poznamka: null, duvod: null, uzavrenoAt: null, verze: 1, createdAt: "2026-12-01" });
const zak = (serviceId: string, zdroj: Zakaznik["zdroj"]): Zakaznik => ({ serviceId, vztah: "platici" as Zakaznik["vztah"], zdroj, zdrojDetail: null, prvniKontakt: null, zacatekSpoluprace: null, posledniKontakt: null, dalsiKontakt: null, stitky: [], podminky: null, duvodUkonceni: null, verze: 1, updatedAt: null });
const zaklad = { nacteno: true, nenasazeno: false, chyba: null };

describe("CRM → analytika růstu", () => {
  it("bez načtení, bez migrace nebo s chybou nic neposílá (obrazovka to vysvětlí)", () => {
    expect(vstupCrm({ ...zaklad, nacteno: false, pozadavky: [], zakaznici: [], prilezitosti: [] })).toBeNull();
    expect(vstupCrm({ ...zaklad, nenasazeno: true, pozadavky: [], zakaznici: [], prilezitosti: [] })).toBeNull();
    expect(vstupCrm({ ...zaklad, chyba: "x", pozadavky: [], zakaznici: [], prilezitosti: [] })).toBeNull();
  });
  it("požadavky po servisech, zdroje a jen otevřené příležitosti", () => {
    const v = vstupCrm({ ...zaklad, pozadavky: [poz("s1", "2026-11-20"), poz("s1", "2026-11-02"), poz(null, "2026-11-03")], zakaznici: [zak("s1", "doporuceni" as Zakaznik["zdroj"]), zak("s2", null)], prilezitosti: [pril("otevrena"), pril("nabidnuto"), pril("vyhrana"), pril("odlozena")] })!;
    expect(v.otevrenePozadavky?.get("s1")).toEqual({ pocet: 2, nejstarsi: "2026-11-02" });
    expect(v.otevrenePozadavky?.size).toBe(1);
    expect([...(v.zdrojeZiskani ?? new Map())]).toEqual([["s1", "doporuceni"]]);
    expect(v.prilezitosti?.map((p) => p.stav)).toEqual(["otevrena", "nabidnuto"]);
  });
});
