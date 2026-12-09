import { describe, expect, it } from "vitest";
import { hodnotaKvoty, podilCyklu, projekce, stavMereni, vyhodnotKvoty, type KvotaDef, type KvotyData } from "./kvoty";

const KVOTY: KvotaDef[] = [
  { klic: "egress", nazev: "Egress", kvota: 250e9, jednotka: "bajty", druh: "kumulativni" },
  { klic: "storage", nazev: "Úložiště", kvota: 100e9, jednotka: "bajty", druh: "stav" },
  { klic: "db", nazev: "Databáze / disk", kvota: 8e9, jednotka: "bajty", druh: "stav" },
  { klic: "mau", nazev: "MAU", kvota: 100000, jednotka: "pocet", druh: "kumulativni" },
  { klic: "realtime_zpravy", nazev: "Realtime zprávy", kvota: 5e6, jednotka: "pocet", druh: "kumulativni" },
  { klic: "logy", nazev: "Log ingestion", kvota: 20e9, jednotka: "bajty", druh: "kumulativni", uctujeOd: "2027-01-01" },
];
// Cyklus 18. 11. – 18. 12. 2026, měřeno 9. 12. (21 z 30 dní = 0,7).
const OD = "2026-11-18T00:00:00Z", DO = "2026-12-18T00:00:00Z", MERENO = "2026-12-09T00:00:00Z";
const data = (z: Partial<KvotyData> = {}): KvotyData => ({
  ted: "2026-12-09T06:00:00Z", cyklusOd: OD, cyklusDo: DO, kvoty: KVOTY,
  ziva: { db: 145e6, storage: 0.22e9, mau: 9 },
  mereni: [{ mereno: MERENO, cyklusOd: OD, zdroj: "management_api", chyba: null, metriky: { egress: 38.9e9, storage: 0.2e9, db: 140e6, mau: 11, realtime_zpravy: 503_000, logy: 6.6e9 } }],
  ...z,
});

describe("kvóty Supabase – projekce", () => {
  it("podíl cyklu a projekce kumulativní metriky", () => {
    expect(podilCyklu(OD, DO, MERENO)).toBeCloseTo(0.7);
    expect(projekce({ druh: "kumulativni" }, 70, 0.7)).toBeCloseTo(100);
    expect(projekce({ druh: "stav" }, 70, 0.7)).toBe(70);
    // První den se neextrapoluje.
    expect(projekce({ druh: "kumulativni" }, 5, 0.01)).toBe(5);
  });

  it("stav k 9. 12. 2026: vše pod 80 %, log ingestion se v tomto cyklu neúčtuje", () => {
    const r = Object.fromEntries(vyhodnotKvoty(data()).map((x) => [x.klic, x]));
    expect(r.egress.ton).toBe("ok");
    expect(r.egress.podilProjekce).toBeCloseTo(38.9 / 0.7 / 250);
    expect(r.egress.zdroj).toBe("api");
    // Živá hodnota z DB je vyšší → bere se ona.
    expect(r.storage.hodnota).toBe(0.22e9);
    expect(r.storage.zdroj).toBe("databaze");
    // MAU z API (11) je vyšší než odhad z DB (9).
    expect(r.mau.hodnota).toBe(11);
    expect(r.logy.ton).toBe("klid");
    expect(r.logy.poznamka).toMatch(/účtuje se od/);
  });

  it("upozorní při projekci nad 80 % a nad 100 % je problém", () => {
    const m = data().mereni[0];
    const r = Object.fromEntries(vyhodnotKvoty(data({ mereni: [{ ...m, metriky: { ...m.metriky, egress: 180e9, realtime_zpravy: 3.0e6 } }] })).map((x) => [x.klic, x]));
    expect(r.egress.ton).toBe("problem"); // 180/0,7 = 257 GB > 250 GB
    expect(r.realtime_zpravy.ton).toBe("pozor");
  });

  it("bez měření z API jsou metriky mimo DB nedostupné, ne nulové", () => {
    const r = Object.fromEntries(vyhodnotKvoty(data({ mereni: [] })).map((x) => [x.klic, x]));
    expect(r.egress.ton).toBe("nezname");
    expect(r.egress.hodnota).toBeNull();
    expect(r.db.hodnota).toBe(145e6);
    expect(r.mau.poznamka).toMatch(/odhad/);
    expect(stavMereni(data({ mereni: [] })).stare).toBe(true);
  });

  it("měření z předchozího cyklu se nepočítá", () => {
    const m = data().mereni[0];
    const r = vyhodnotKvoty(data({ mereni: [{ ...m, cyklusOd: "2026-10-18T00:00:00Z" }] }));
    expect(r.find((x) => x.klic === "egress")!.hodnota).toBeNull();
  });

  it("formát hodnot", () => {
    expect(hodnotaKvoty("bajty", 38.9e9)).toBe("38,9 GB");
    expect(hodnotaKvoty("bajty", 145e6)).toBe("145 MB");
    expect(hodnotaKvoty("pocet", 503000)).toBe("503 000");
    expect(hodnotaKvoty("pocet", null)).toBe("–");
  });
});

describe("ostatní služby", async () => {
  const { stavDnu, stavBuildu, nactiTerminy, klicZ, limitBuildu, pravidlaVetvi, stavimeVetev } = await import("../../../scripts/kvoty/sluzby.mjs");
  const { sluzbyZMereni } = await import("./kvoty");

  it("expirace → stav", () => {
    expect(stavDnu(70)).toBe("ok");
    expect(stavDnu(20)).toBe("pozor");
    expect(stavDnu(3)).toBe("problem");
    expect(stavDnu(-1)).toBe("problem");
    expect(stavDnu(null)).toBe("nezname");
    expect(stavDnu(10, { pozor: 14, problem: 5 })).toBe("pozor");
  });

  it("buildy Pages: projekce za měsíc, pozor od 60 % limitu", () => {
    const ted = new Date("2026-12-09T08:00:00Z");
    expect(stavBuildu(394, 500, ted).stav).toBe("problem");
    expect(stavBuildu(90, 500, ted).stav).toBe("pozor"); // 90 za 8,3 dne → ~335 = 67 %
    expect(stavBuildu(30, 500, ted).stav).toBe("ok");
    expect(stavBuildu(394, 5000, ted).stav).toBe("ok");
  });

  it("limit buildů: prázdná proměnná = výchozí 500", () => {
    expect(limitBuildu("")).toEqual({ limit: 500, vychozi: true });
    expect(limitBuildu(undefined)).toEqual({ limit: 500, vychozi: true });
    expect(limitBuildu("abc")).toEqual({ limit: 500, vychozi: true });
    expect(limitBuildu(" 5000 ")).toEqual({ limit: 5000, vychozi: false });
  });

  it("náhledové větve Pages podle Branch control", () => {
    const p = pravidlaVetvi("nastaveni-redesign, !snimky/*, !todo/*, !dependabot/*");
    expect(stavimeVetev("main", p)).toBe(true);
    expect(stavimeVetev("nastaveni-redesign", p)).toBe(true);
    expect(stavimeVetev("admin/kvoty-logs-endpoint", p)).toBe(false);
    expect(stavimeVetev("snimky/x", p)).toBe(false);
    const vse = pravidlaVetvi("*, !dependabot/*");
    expect(stavimeVetev("todo/a", vse)).toBe(true);
    expect(stavimeVetev("dependabot/npm/x", vse)).toBe(false);
    // Bez proměnné jen main.
    expect(stavimeVetev("nastaveni-redesign", pravidlaVetvi(undefined))).toBe(false);
    expect(stavimeVetev("main", pravidlaVetvi(""))).toBe(true);
  });

  it("termíny z proměnné JOBI_TERMINY", () => {
    expect(nactiTerminy("")).toEqual([]);
    expect(nactiTerminy('[{"nazev":"A","datum":"2027-06-06"},{"nazev":"B","datum":"nesmysl"},{"datum":"2027-01-01"}]')).toHaveLength(1);
    expect(() => nactiTerminy("{")).toThrow(/JSON/);
    expect(klicZ("Apple client secret – přihlášení")).toBe("apple_client_secret_prihlaseni");
  });

  it("admin řadí nejhorší nahoru", () => {
    const m = data().mereni[0];
    const s = sluzbyZMereni(data({ mereni: [{ ...m, sluzby: [
      { klic: "a", nazev: "A", hodnota: "", stav: "ok", detail: null },
      { klic: "b", nazev: "B", hodnota: "", stav: "problem", detail: null },
    ] }] }));
    expect(s.sluzby.map((x) => x.klic)).toEqual(["b", "a"]);
  });
});

describe("kvóty Supabase – scoped token", () => {
  it("metriky mimo /v1 jsou nezjištěné, ne chyba; edge z logů má poznámku", () => {
    const r = Object.fromEntries(vyhodnotKvoty(data({ kvoty: [...KVOTY, { klic: "edge", nazev: "Volání edge funkcí", kvota: 2e6, jednotka: "pocet", druh: "kumulativni" }], mereni: [{ mereno: MERENO, cyklusOd: OD, zdroj: "management_api", chyba: null, metriky: { edge: 38_600, db: 140e6, mau: 11 } }] })).map((x) => [x.klic, x]));
    expect(r.egress.ton).toBe("nezname");
    expect(r.egress.poznamka).toMatch(/dashboardu/);
    expect(r.edge.hodnota).toBe(38_600);
    expect(r.edge.ton).toBe("ok");
    expect(r.edge.poznamka).toMatch(/odhad z logů/);
  });
});
