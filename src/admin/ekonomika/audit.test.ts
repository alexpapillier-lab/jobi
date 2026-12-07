/**
 * Audit finančních výpočtů (proud F, bod 27 a 31): předběžný výsledek, peněžní × manažerský
 * pohled na ukázkových datech, dostatečnost historie pro CAC / LTV / bod zvratu.
 */
import { describe, expect, it } from "vitest";
import type { AdminData } from "../data";
import { posunMesic, type Vstup } from "../finance/model";
import { demoEkonomika } from "./demo";
import { jednotkovaEkonomika, souhrnNakladu, uplnostVysledku, type MesicNakladu, type Obdobi, type PohybMrr, type Pravidelny } from "./model";
import { spocitejObdobi } from "./vypocet";

const DNES = new Date("2026-12-07T12:00:00");
const M = (m: string): Obdobi => ({ druh: "mesic", od: m, do: m, nazev: m });
const BEZ = new Map<string, Pravidelny>();

const admin = (platby: { serviceId: string; cenaMesicne: number; aktivni: boolean; nazev: string }[] = []) =>
  ({ servisy: [], naroky: [], platby, chyby: [], sms: null, fakturace: [], zakazky: null, pobocek: {}, selhalo: {}, nacteno: DNES, nacitam: false }) as unknown as AdminData;
const prazdnyVstup: Vstup = { nastaveni: [], platby: [], nahlaseni: [], faktury: [], prijate: [], kredity: {} };

describe("peněžní × manažerský pohled na ukázce", () => {
  const e = demoEkonomika(admin());
  const minuly = posunMesic("2026-12", -1);
  it("roční licence a neuhrazený doklad dají v minulém měsíci jiné náklady", () => {
    const s = souhrnNakladu(e.naklady, new Map(e.pravidelne.map((p) => [p.id, p])), M(minuly), DNES);
    // peněžně: celá roční licence (≈ 312 USD), manažersky 1/12 + doklad k úhradě 1 800 Kč
    expect(s.zaplaceno - s.evidovano).toBeGreaterThan(3000);
    const licence = e.naklady.find((n) => n.nazev.startsWith("Sentry"))!;
    expect(licence.castkaCzk).toBeGreaterThan(6000);
    const kUhrade = e.naklady.find((n) => n.nazev === "Mimořádná konzultace účetní")!;
    expect(kUhrade.stav).toBe("k_uhrade");
  });
  it("výsledek celé Ekonomiky se mezi pohledy liší", () => {
    const v = spocitejObdobi(prazdnyVstup, e, admin(), M(minuly), M(posunMesic(minuly, -1)), DNES, false);
    expect(v.prehled.penezni.naklady).not.toBeCloseTo(v.prehled.manazersky.naklady, 0);
    expect(v.prehled.penezni.vysledek).not.toBeNull();
    expect(v.prehled.manazersky.vysledek).not.toBeNull();
    expect(Math.abs(v.prehled.penezni.vysledek! - v.prehled.manazersky.vysledek!)).toBeGreaterThan(3000);
  });
});

describe("předběžný výsledek – žádná zdánlivě potvrzená 100% marže", () => {
  const n = (z: Partial<ReturnType<typeof souhrnNakladu>>) => ({ ...souhrnNakladu([], BEZ, M("2026-10"), DNES), neuplnost: [], ...z });
  it("probíhající měsíc je vždy předběžný", () => {
    expect(uplnostVysledku(n({}), M("2026-12"), DNES).predbezny).toBe(true);
  });
  it("ukončený měsíc s úplnou evidencí není předběžný", () => {
    expect(uplnostVysledku(n({}), M("2026-10"), DNES)).toEqual({ predbezny: false, duvody: [] });
  });
  it("očekávané nepotvrzené nebo neúplné náklady → předběžný s důvodem", () => {
    expect(uplnostVysledku(n({ ocekavano: 500 }), M("2026-10"), DNES).duvody[0]).toMatch(/Očekávané/);
    expect(uplnostVysledku(n({ ocekavanychBezCastky: 1 }), M("2026-10"), DNES).predbezny).toBe(true);
    expect(uplnostVysledku(n({ neuplnost: ["Bez evidovaného nákladu: říjen 2026."] }), M("2026-10"), DNES).predbezny).toBe(true);
  });
});

describe("CAC, LTV a bod zvratu jen s dostatečnou historií", () => {
  const mes = (m: string, z: Partial<MesicNakladu> = {}): MesicNakladu => ({ mesic: m, evidovano: 10000, fixni: 8000, variabilni: 2000, marketing: 1000, neuplnost: [], ...z });
  const poh = (m: string, z: Partial<PohybMrr> = {}): PohybMrr => ({ mesic: m, mrr: 20000, platicich: 20, nove: 0, rozsireni: 0, snizeni: 0, odchod: 0, cisty: 0, novychServisu: 1, ukoncenych: 0, ...z });
  const mesice = ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"];
  const plne = { naklady: mesice.map((m) => mes(m)), pohyby: mesice.map((m, i) => poh(m, { ukoncenych: i % 2 })), arpa: 1000, platicich: 20, maMarketing: true };

  it("úplná data: bod zvratu, CAC i LTV", () => {
    const j = jednotkovaEkonomika(plne);
    expect(j.zvrat?.servisu).toBe(9); // 8000 / (1000 − 2000/20)
    expect(j.cac).toBe(1000); // 6000 / 6 nových
    expect(j.churn).toBeCloseTo(3 / 120);
    expect(j.ltv).toBeCloseTo((1000 * 0.9) / (3 / 120));
  });
  it("neúplný měsíc nákladů → bez bodu zvratu", () => {
    const j = jednotkovaEkonomika({ ...plne, naklady: plne.naklady.map((x, i) => (i === 5 ? { ...x, neuplnost: ["1 očekávaná platba čeká"] } : x)) });
    expect(j.zvrat).toBeNull();
    expect(j.zvratDuvod).toMatch(/nejsou úplné/);
  });
  it("krátká historie cen → CAC ani LTV", () => {
    const j = jednotkovaEkonomika({ ...plne, pohyby: plne.pohyby.slice(-3) });
    expect(j.cac).toBeNull();
    expect(j.ltv).toBeNull();
    expect(j.cacDuvod).toMatch(/6 měsíců/);
  });
  it("málo nových / žádný odchod → číslo se neukáže", () => {
    const j = jednotkovaEkonomika({ ...plne, pohyby: mesice.map((m) => poh(m, { novychServisu: 0, ukoncenych: 0 })) });
    expect(j.cac).toBeNull();
    expect(j.cacDuvod).toMatch(/nových|nový/);
    expect(j.ltv).toBeNull();
    expect(j.ltvDuvod).toMatch(/odchod/);
  });
  it("bez marketingu CAC není nula, ale nedostupné", () => {
    const j = jednotkovaEkonomika({ ...plne, naklady: plne.naklady.map((x) => ({ ...x, marketing: 0 })) });
    expect(j.cac).toBeNull();
    expect(j.cacDuvod).toMatch(/marketingový/);
  });
});
