import { describe, expect, it } from "vitest";
import {
  dalsiNevyplaceneMesice,
  lzeVyplatit,
  prevodCloveka,
  radkyVyplaceni,
  vychoziMesicSpravce,
  zbyvaVyplatit,
  type MesicniSoucet,
  type VyplataZaznam,
} from "./odmenyVyplaty";

const m = (mesic: string, userId: string | null, castka: number, jmeno = userId ?? "Nepřiřazeno"): MesicniSoucet => ({ mesic, userId, jmeno, pocet: 1, castka });
const v = (obdobi: string, userId: string, castka: number, dalsi: Partial<VyplataZaznam> = {}): VyplataZaznam => ({ userId, obdobi, castka, vyplacenoAt: `${obdobi}-28T10:00:00Z`, odepsano: 0, pokladnaPohybId: null, ...dalsi });

describe("převod z vyplacených měsíců", () => {
  it("když vyplacená částka sedí, nic se nepřevádí", () => {
    expect(prevodCloveka("a", [m("2026-10", "a", 800)], [v("2026-10", "a", 800)])).toEqual({ castka: 0, zMesicu: [] });
  });

  it("co po vyplacení přibylo, přičte se k další výplatě", () => {
    const mesice = [m("2026-10", "a", 1000), m("2026-11", "a", 400)];
    const radek = radkyVyplaceni("2026-11", mesice, [v("2026-10", "a", 800)])[0];
    expect(radek).toMatchObject({ zaMesic: 400, prevod: 200, zMesicu: ["2026-10"], kVyplaceni: 600 });
  });

  it("doplatek vyplaceného měsíce se převede, ale součet měsíce nezmění", () => {
    const mesice = [{ ...m("2026-10", "a", 800), doplatek: 200 }, m("2026-11", "a", 400)];
    const vyplaty = [v("2026-10", "a", 800)];
    expect(radkyVyplaceni("2026-10", mesice, vyplaty)[0]).toMatchObject({ zaMesic: 800, prevod: 200, kVyplaceni: 0 });
    expect(radkyVyplaceni("2026-11", mesice, vyplaty)[0]).toMatchObject({ zaMesic: 400, prevod: 200, kVyplaceni: 600 });
    expect(prevodCloveka("a", mesice, [...vyplaty, v("2026-11", "a", 600)]).castka).toBe(0);
  });

  it("po vyplacení převodu se rozdíl sám vyrovná", () => {
    const mesice = [m("2026-10", "a", 1000), m("2026-11", "a", 400)];
    expect(prevodCloveka("a", mesice, [v("2026-10", "a", 800), v("2026-11", "a", 600)])).toEqual({ castka: 0, zMesicu: [] });
  });

  it("co po vyplacení ubylo, odečte se – i když z měsíce nezbylo nic", () => {
    const radek = radkyVyplaceni("2026-11", [m("2026-11", "a", 500)], [v("2026-10", "a", 200)])[0];
    expect(radek).toMatchObject({ prevod: -200, kVyplaceni: 300 });
  });

  it("přeplacení větší než měsíc: nic se nedává, jde zapsat nula a zbytek jde dál", () => {
    const mesice = [m("2026-11", "a", 100)];
    const pred = radkyVyplaceni("2026-11", mesice, [v("2026-10", "a", 300)])[0];
    expect(pred.kVyplaceni).toBe(0);
    expect(lzeVyplatit(pred)).toBe(true);
    expect(prevodCloveka("a", mesice, [v("2026-10", "a", 300), v("2026-11", "a", 0)]).castka).toBe(-200);
  });

  it("smazaný převod se už nenabízí", () => {
    expect(prevodCloveka("a", [m("2026-10", "a", 1000)], [v("2026-10", "a", 800, { odepsano: 200 })]).castka).toBe(0);
  });

  it("člověk jen s převodem je v seznamu i v měsíci bez odměn", () => {
    const radky = radkyVyplaceni("2026-12", [m("2026-10", "a", 1000, "Arman")], [v("2026-10", "a", 800)]);
    expect(radky).toHaveLength(1);
    expect(radky[0]).toMatchObject({ jmeno: "Arman", zaMesic: 0, kVyplaceni: 200 });
    expect(lzeVyplatit(radky[0])).toBe(true);
  });

  it("haléře se nerozsypou na zbytky po desetinných číslech", () => {
    expect(prevodCloveka("a", [m("2026-10", "a", 0.3)], [v("2026-10", "a", 0.1, { odepsano: 0.2 })]).castka).toBe(0);
  });
});

describe("karta Vyplácení", () => {
  const mesice = [m("2026-11", "a", 400), m("2026-11", "b", 900), m("2026-11", null, 50), m("2026-11", "c", 100)];
  const radky = radkyVyplaceni("2026-11", mesice, [v("2026-11", "c", 100)]);

  it("řadí nevyplacené podle částky, pak vyplacené a nepřiřazené", () => {
    expect(radky.map((r) => r.userId)).toEqual(["b", "a", "c", null]);
  });

  it("zbývá vyplatit jen nevyplacené s člověkem", () => {
    expect(zbyvaVyplatit(radky)).toBe(1300);
    expect(radky.filter(lzeVyplatit).map((r) => r.userId)).toEqual(["b", "a"]);
  });
});

describe("který měsíc otevřít správci", () => {
  const mesice = [m("2026-10", "a", 100), m("2026-11", "a", 200), m("2026-11", "b", 300)];

  it("minulý, dokud v něm někdo není vyplacený", () => {
    expect(vychoziMesicSpravce("2026-12", mesice, [v("2026-11", "a", 200)])).toBe("2026-11");
  });

  it("aktuální, když je minulý celý vyplacený", () => {
    expect(vychoziMesicSpravce("2026-12", mesice, [v("2026-11", "a", 200), v("2026-11", "b", 300)])).toBe("2026-12");
  });

  it("nepřiřazená odměna měsíc nedrží otevřený", () => {
    expect(vychoziMesicSpravce("2026-12", [m("2026-11", null, 100)], [])).toBe("2026-12");
  });

  it("starší nevyplacené měsíce jmenuje jen od první výplaty", () => {
    const data = [m("2026-08", "a", 100), m("2026-09", "a", 100), m("2026-10", "b", 100), m("2026-11", "a", 100)];
    expect(dalsiNevyplaceneMesice("2026-11", "2026-12", data, [v("2026-09", "a", 100)])).toEqual(["2026-10"]);
    expect(dalsiNevyplaceneMesice("2026-11", "2026-12", data, [])).toEqual([]);
  });
});
