import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { aktualniOznameni, pridejZavrene, zavrenaZUloziste, type OznameniProClena } from "./oznameni";

const TED = new Date("2026-12-07T12:00:00Z");
const o = (id: string, z: Partial<OznameniProClena> = {}): OznameniProClena => ({
  id, typ: "novinka", nazev: id, text: "Text", odkaz: null, zobrazitOd: "2026-12-01T00:00:00Z", zobrazitDo: "2026-12-31T00:00:00Z", ...z,
});

describe("oznámení pro členy", () => {
  it("jen v období zobrazení a nezavřená", () => {
    const s = [o("a"), o("budouci", { zobrazitOd: "2026-12-08T00:00:00Z" }), o("skoncilo", { zobrazitDo: "2026-12-07T11:59:59Z" }), o("zavrene")];
    expect(aktualniOznameni(s, TED, new Set(["zavrene"])).map((x) => x.id)).toEqual(["a"]);
  });
  it("údržba první, pak nejnovější", () => {
    const s = [o("stare", { zobrazitOd: "2026-12-01T00:00:00Z" }), o("nove", { zobrazitOd: "2026-12-05T00:00:00Z" }), o("udrzba", { typ: "udrzba", zobrazitOd: "2026-11-30T00:00:00Z" })];
    expect(aktualniOznameni(s, TED, new Set()).map((x) => x.id)).toEqual(["udrzba", "nove", "stare"]);
  });
  it("odkaz jen https", () => {
    const s = [o("a", { odkaz: "javascript:alert(1)" }), o("b", { odkaz: "https://jobi.cz/x" })];
    const r = aktualniOznameni(s, TED, new Set());
    expect(r.find((x) => x.id === "a")?.odkaz).toBeNull();
    expect(r.find((x) => x.id === "b")?.odkaz).toBe("https://jobi.cz/x");
  });
  it("zavřená v úložišti: poškozená hodnota nevadí, limit 200", () => {
    expect(zavrenaZUloziste("{rozbite")).toEqual(new Set());
    expect(zavrenaZUloziste('["a", 3, "b"]')).toEqual(new Set(["a", "b"]));
    let raw: string | null = null;
    for (let i = 0; i < 250; i++) raw = pridejZavrene(raw, `id${i}`);
    const s = zavrenaZUloziste(raw);
    expect(s.size).toBe(200);
    expect(s.has("id249")).toBe(true);
    expect(s.has("id0")).toBe(false);
  });
  it("komponenta je zapojená jen v AppLayout", () => {
    const soubory: string[] = [];
    const projdi = (d: string) => {
      for (const f of readdirSync(d)) {
        const p = join(d, f);
        if (statSync(p).isDirectory()) { if (f !== "node_modules") projdi(p); } else if (/\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f)) soubory.push(p);
      }
    };
    projdi(join(__dirname, ".."));
    const pouziti = soubory.filter((p) => !p.endsWith("OznameniZakaznikum.tsx") && /(from ["'][^"']*OznameniZakaznikum["']|<OznameniZakaznikum\b)/.test(readFileSync(p, "utf8")));
    expect(pouziti.map((p) => p.replace(/\\/g, "/").replace(/^.*\/src\//, "src/"))).toEqual(["src/layout/AppLayout.tsx"]);
  });
});
