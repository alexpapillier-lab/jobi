/**
 * Proud F: kontext platebního dialogu (faktura, roční historie, pohledávka) a jednotná
 * definice „po splatnosti“ mezi Platbami, Pohledávkami a Ekonomikou.
 */
import { describe, expect, it } from "vitest";
import { jePoSplatnosti, sestavPovinnosti, souhrnPovinnosti, stariPohledavek, vyberPovinnost, type Faktura, type NastaveniPlatby, type Vstup } from "./model";
import { sestavPrehled, souhrnNakladu } from "../ekonomika/model";

const DNES = new Date(2026, 11, 7, 12);
const n = (z: Partial<NastaveniPlatby> & { serviceId: string }): NastaveniPlatby => ({
  nazev: z.serviceId, aktivniServis: true, cenaMesicne: 400, denPlatby: 1, aktivni: true, rezim: "standard", objednanoAt: "2026-01-01T00:00:00Z", zrusenoK: null, ...z,
});
const vstup = (z: Partial<Vstup>): Vstup => ({ nastaveni: [], platby: [], nahlaseni: [], faktury: [], prijate: [], kredity: {}, ...z });
const fa = (z: Partial<Faktura> & { id: string }): Faktura => ({ cislo: z.id, serviceId: "a", druh: "predplatne", obdobi: "2026-11", mesicu: 1, castka: 990, uhrazeno: 0, splatnost: "2026-11-14", stav: "vystavena", zaplaceno: null, ...z });
const MESICE = ["2026-10", "2026-11", "2026-12"];

describe("kontext formuláře Zapsat platbu", () => {
  // Servis má v listopadu předplatné (faktura F1) i jednorázovou fakturu (F2) se splatností v listopadu.
  const v = vstup({ nastaveni: [n({ serviceId: "a" })], faktury: [fa({ id: "F1" }), fa({ id: "F2", druh: "jednorazova", castka: 2500, splatnost: "2026-11-20" })] });
  const pov = sestavPovinnosti(v, MESICE, DNES).filter((p) => p.zbyva > 0);

  it("z faktury se předvybere přesně ta faktura, ne první povinnost měsíce", () => {
    const k1 = vyberPovinnost(pov, { obdobi: "2026-11", fakturaId: "F1" }, "2026-12");
    const k2 = vyberPovinnost(pov, { obdobi: "2026-11", fakturaId: "F2" }, "2026-12");
    expect(pov.find((p) => p.klic === k1.klic)?.faktura?.id).toBe("F1");
    expect(pov.find((p) => p.klic === k2.klic)?.faktura?.id).toBe("F2");
  });
  it("neznámá faktura nebo měsíc → nic nepředvybrat (žádný tichý zápis jinam)", () => {
    expect(vyberPovinnost(pov, { fakturaId: "F-stornovana" }, "2026-12")).toEqual({ klic: null, nenalezeno: true });
    expect(vyberPovinnost(pov, { obdobi: "2025-01" }, "2026-12")).toEqual({ klic: null, nenalezeno: true });
  });
  it("roční historie (jen měsíc) → otevřená povinnost toho měsíce; bez kontextu nejstarší otevřená", () => {
    expect(pov.find((p) => p.klic === vyberPovinnost(pov, { obdobi: "2026-12" }, "2026-12").klic)?.obdobi).toBe("2026-12");
    expect(pov.find((p) => p.klic === vyberPovinnost(pov, {}, "2026-12").klic)?.obdobi).toBe("2026-10");
  });
});

describe("po splatnosti: jedna definice napříč obrazovkami", () => {
  const v = vstup({
    nastaveni: [n({ serviceId: "a", denPlatby: 1 }), n({ serviceId: "b", denPlatby: 5 }), n({ serviceId: "c", denPlatby: 1 })],
    nahlaseni: [{ serviceId: "c", obdobi: "2026-12", nahlasenoAt: "2026-12-02T10:00:00Z" }],
    platby: [{ serviceId: "a", obdobi: "2026-10", castka: 400, zaplacenoAt: "2026-10-02T10:00:00Z", poznamka: null }, { serviceId: "b", obdobi: "2026-10", castka: 100, zaplacenoAt: "2026-10-02T10:00:00Z", poznamka: null }],
  });
  const pov = sestavPovinnosti(v, MESICE, DNES);

  it("Platby (souhrnPovinnosti) a Ekonomika (sestavPrehled) dávají stejnou částku", () => {
    const platby = souhrnPovinnosti(pov, DNES).poSplatnosti;
    const ek = sestavPrehled({
      prijatoPredplatne: 0, povinnosti: pov, jednorazove: [], provize: { externi: nula(), interni: nula() }, vcetneInternich: false,
      naklady: souhrnNakladu([], new Map(), { druh: "mesic", od: "2026-12", do: "2026-12", nazev: "" }, DNES), o: { druh: "vlastni", od: "2026-10", do: "2026-12", nazev: "" }, dnes: DNES,
    }).pohledavky;
    expect(ek).toEqual(platby);
    expect(platby.castka).toBe(pov.filter(jePoSplatnosti).reduce((s, p) => s + p.zbyva, 0));
  });
  it("v toleranci a „k ověření“ nejsou po splatnosti; stáří pohledávek je počítá (vysvětleno v UI)", () => {
    const b12 = pov.find((p) => p.serviceId === "b" && p.obdobi === "2026-12")!; // 2 dny po splatnosti – tolerance
    const c12 = pov.find((p) => p.serviceId === "c" && p.obdobi === "2026-12")!; // nahlášeno
    expect(jePoSplatnosti(b12)).toBe(false);
    expect(jePoSplatnosti(c12)).toBe(false);
    const kose = stariPohledavek(pov, DNES);
    const poDni = kose["1_7"].castka + kose["8_30"].castka + kose.nad_30.castka;
    expect(poDni).toBeGreaterThan(souhrnPovinnosti(pov, DNES).poSplatnosti.castka);
  });
  it("míra inkasa má vlastní základ (jen splatné) a ten se vrací pro vysvětlení", () => {
    const s = souhrnPovinnosti(pov, DNES);
    expect(s.miraInkasa).toBeCloseTo(s.inkaso.uhrazeno / s.inkaso.ocekavano);
    expect(s.inkaso.ocekavano).toBeLessThanOrEqual(s.ocekavano);
  });
});

function nula() { return { vypocteno: 0, nevyuctovano: 0, vyuctovano: 0, cekaNaZaplaceni: 0, prijato: 0, prijatoFakturou: 0, oznacenoVyplaceno: 0 }; }
