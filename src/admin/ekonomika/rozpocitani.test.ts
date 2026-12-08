/** A11: roční (vícměsíční) faktura předplatného se v manažerském pohledu rozpočítá po měsících. */
import { describe, expect, it } from "vitest";
import { posunMesic, type Faktura, type Povinnost } from "../finance/model";
import { rozpocitejViceMesicni } from "./vypocet";

const faktura = (z: Partial<Faktura> = {}): Faktura => ({
  id: "f1", cislo: "2026001", serviceId: "s1", druh: "predplatne", obdobi: "2026-03", mesicu: 12,
  castka: 11880, uhrazeno: 11880, splatnost: "2026-03-14", stav: "zaplacena", zaplaceno: "2026-03-10", ...z,
});
const pov = (obdobi: string, z: Partial<Povinnost> = {}): Povinnost => ({
  klic: `s1|${obdobi}`, serviceId: "s1", nazev: "Servis", obdobi, ocekavano: null, uhrazeno: 0, zbyva: 0,
  splatnost: null, zaplacenoAt: null, nahlasenoAt: null, stav: "bez_povinnosti", dniPo: null, zdroj: "zadny",
  faktura: null, duvod: "Kryto fakturou", ...z,
});
const mesice = (od: string, n: number) => Array.from({ length: n }, (_, i) => posunMesic(od, i));

describe("rozpočítání vícměsíčních faktur (manažersky)", () => {
  it("kryté měsíce dostanou 1/12 částky i úhrady, i když faktura začala před obdobím", () => {
    const m = mesice("2026-11", 2);
    const r = rozpocitejViceMesicni(m.map((x) => pov(x)), [faktura()], m);
    expect(r.map((p) => [p.obdobi, p.ocekavano, p.uhrazeno, p.stav])).toEqual([["2026-11", 990, 990, "zaplaceno"], ["2026-12", 990, 990, "zaplaceno"]]);
  });
  it("první měsíc s celou fakturou se sníží na díl; součet přes celé krytí = částka faktury", () => {
    const f = faktura({ castka: 1000, uhrazeno: 400, mesicu: 3, obdobi: "2026-01" });
    const m = mesice("2026-01", 3);
    const vstup = [pov("2026-01", { ocekavano: 1000, uhrazeno: 400, zbyva: 600, stav: "castecne", zdroj: "faktura", faktura: { id: "f1", cislo: "2026001", stav: "vystavena" } }), pov("2026-02"), pov("2026-03")];
    const r = rozpocitejViceMesicni(vstup, [f], m);
    expect(r.map((p) => p.ocekavano)).toEqual([333.33, 333.33, 333.34]);
    expect(r.reduce((a, p) => a + (p.ocekavano ?? 0), 0)).toBeCloseTo(1000, 2);
    expect(r.reduce((a, p) => a + p.uhrazeno, 0)).toBeCloseTo(400, 2);
    expect(r[0].stav).toBe("castecne");
  });
  it("měsíční faktura, storno a jiný servis se nemění", () => {
    const m = ["2026-05"];
    const zaklad = [pov("2026-05", { ocekavano: 990, uhrazeno: 990, stav: "zaplaceno", zdroj: "faktura" })];
    expect(rozpocitejViceMesicni(zaklad, [faktura({ mesicu: 1, obdobi: "2026-05" })], m)).toEqual(zaklad);
    expect(rozpocitejViceMesicni(zaklad, [faktura({ stav: "stornovana" })], m)).toEqual(zaklad);
    expect(rozpocitejViceMesicni(zaklad, [faktura({ serviceId: "jiny" })], m)).toEqual(zaklad);
  });
});
