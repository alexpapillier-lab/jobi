import { describe, expect, it } from "vitest";
import { FORMATY, kameraNaCil, transformace } from "./format";
import { kameraVeSnimku, scenaVeSnimku, spocitejOsu } from "./osa";
import type { Scenar, ZaznamJson } from "./typy";

const zaznam: ZaznamJson = {
  nazev: "test", viewport: { width: 1280, height: 800 }, dsf: 2, fps: 30, delka: 20,
  udalosti: [
    { typ: "klik", id: "a", t: 1, x: 100, y: 100, cil: { x: 80, y: 90, w: 40, h: 20 } },
    { typ: "psani", id: "p", od: 2, do: 5 },
    { typ: "znacka", id: "b", t: 6, cil: { x: 600, y: 300, w: 200, h: 100 } },
    { typ: "klik", id: "c", t: 8, x: 700, y: 350 },
  ],
};

const scenar: Scenar = {
  id: "t", zaznam: "test",
  uvod: { showcase: { nadpis: "Úvod", delka: 1 }, tutorial: null },
  zaver: { delka: 2 },
  sceny: [
    { id: "s1", od: { id: "a" }, do: { id: "b" }, rychlost: 2, rychlostPsani: 3, kamera: { cil: "b" }, titulek: { nadpis: "Jedna" } },
    { id: "s2", od: { id: "b" }, do: { id: "c", posun: 1 }, drzet: 1.5, rezimy: ["tutorial"], titulek: { nadpis: "Dvě" } },
  ],
};

describe("časová osa videa", () => {
  it("zrychlí scénu i psaní a spočítá délku", () => {
    const osa = spocitejOsu(scenar, zaznam, "showcase", FORMATY["16x9"]);
    // 1–2 s a 5–6 s rychlostí 2 (1 s), 2–5 s rychlostí 6 (0,5 s) → 1,5 s = 45 snímků
    expect(osa.uvod).toBe(30);
    expect(osa.obsah).toBe(45);
    expect(osa.celkem).toBe(30 + 45 + 60);
    expect(osa.useky.map((u) => u.rychlost)).toEqual([2, 6, 2]);
    expect(osa.kliky).toEqual([{ snimek: 30, x: 100, y: 100, telefon: false }]);
    expect(osa.titulky).toEqual([{ od: 30, do: 75, titulek: { nadpis: "Jedna" }, rozvrzeni: "nahore" }]);
  });

  it("scéna jen pro tutorial a zastavený snímek", () => {
    const osa = spocitejOsu(scenar, zaznam, "tutorial", FORMATY["16x9"]);
    expect(osa.uvod).toBe(0);
    const drz = osa.useky.find((u) => u.rychlost === 0);
    expect(drz).toMatchObject({ zdroj: 9, delka: 45, sceneId: "s2" });
    expect(osa.kliky.map((k) => k.snimek)).toEqual([0, 45 + 60]);
  });

  it("neznámá značka ve scénáři je chyba", () => {
    expect(() => spocitejOsu({ ...scenar, sceny: [{ id: "x", od: { id: "nic" }, do: { id: "b" } }] }, zaznam, "showcase", FORMATY["16x9"])).toThrow(/nic/);
  });

  it("kamera drží poměr okna, nepřiblíží víc než dovoluje formát a nevyjede z aplikace", () => {
    for (const f of Object.values(FORMATY)) {
      for (const u of Object.values(f.rozvrzeni)) {
        const k = kameraNaCil({ x: 1250, y: 780, w: 20, h: 10 }, zaznam.viewport, f, u.okno);
        const t = transformace(k, u.okno, zaznam.viewport);
        const sirka = u.okno.w / t.meritko;
        expect(sirka).toBeGreaterThanOrEqual(Math.min(f.minVyrez, 800 * (u.okno.w / u.okno.h)) - 0.01);
        expect(t.x + sirka).toBeLessThanOrEqual(1280.01);
        expect(t.y + u.okno.h / t.meritko).toBeLessThanOrEqual(800.01);
      }
    }
  });

  it("kamera dojede na další klíč plynule", () => {
    const osa = spocitejOsu(scenar, zaznam, "showcase", FORMATY["16x9"]);
    const k = kameraVeSnimku(osa, osa.uvod);
    expect(k.w).toBeLessThan(1280);
  });

  it("okno přejede mezi rozvrženími scén", () => {
    const s: Scenar = { ...scenar, sceny: [
      { id: "s1", od: { id: "a" }, do: { id: "b" }, rozvrzeni: "vlevo" },
      { id: "s2", od: { id: "b" }, do: { id: "c" }, rozvrzeni: "detail", prechod: "posun" },
    ] };
    const osa = spocitejOsu(s, zaznam, "showcase", FORMATY["16x9"]);
    const druha = osa.sceny[1];
    expect(scenaVeSnimku(osa, druha.od).t).toBe(0);
    expect(scenaVeSnimku(osa, druha.od + 30).t).toBe(1);
    expect(osa.useky.find((u) => u.sceneId === "s2")?.prechod).toBe("posun");
  });
});
