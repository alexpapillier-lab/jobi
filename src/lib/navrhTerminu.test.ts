import { describe, expect, it } from "vitest";
import {
  bezExtremu,
  dobaVeDnech,
  klicovaSlova,
  median,
  nastaveniNavrhuZConfigu,
  spocitejNavrh,
  terminZaDni,
  textNavrhu,
  vzorekZRadku,
  type KalendarServisu,
  type VzorekTerminu,
} from "./navrhTerminu";

const KALENDARNI: KalendarServisu = { dny: null, konecDne: "17:00" };
const PO_PA: KalendarServisu = { dny: [1, 2, 3, 4, 5], konecDne: "17:00" };

/** Místní čas (testy nezávisí na časové zóně stroje). */
const d = (iso: string) => new Date(`${iso}T10:00:00`);

function vzorek(dni: number, navic: Partial<VzorekTerminu> = {}, od = "2026-11-02"): VzorekTerminu {
  const p = d(od);
  const h = new Date(p.getFullYear(), p.getMonth(), p.getDate() + dni, 15);
  return {
    prijato: p.toISOString(),
    hotovo: h.toISOString(),
    typ: "telefon",
    model: "iPhone 13",
    opravaNazvy: ["Výměna displeje"],
    opravaId: ["r-displej"],
    pozadavek: "Rozbitý displej",
    ...navic,
  };
}

describe("nastaveniNavrhuZConfigu", () => {
  it("výchozí: zapnuto, kalendářní dny, konec 17:00", () => {
    expect(nastaveniNavrhuZConfigu(undefined)).toEqual({ zapnuto: true, kalendar: { dny: null, konecDne: "17:00" } });
  });
  it("vypnuto jen výslovným false", () => {
    expect(nastaveniNavrhuZConfigu({ navrh_terminu: false }).zapnuto).toBe(false);
    expect(nastaveniNavrhuZConfigu({ navrh_terminu: "ne" }).zapnuto).toBe(true);
  });
  it("otevírací dny a zavírací doba z rezervací", () => {
    expect(nastaveniNavrhuZConfigu({ rezervace: { dny: [5, 1, 1, 9, 3], do: "18:30" } }).kalendar).toEqual({ dny: [1, 3, 5], konecDne: "18:30", zavreno: [], svatky: true });
  });
  it("prázdné otevírací dny = kalendářní počítání", () => {
    expect(nastaveniNavrhuZConfigu({ rezervace: { dny: [] } }).kalendar.dny).toBeNull();
  });
});

describe("dny", () => {
  it("kalendářní doba: týž den 0, další den 1", () => {
    expect(dobaVeDnech(d("2026-12-07"), new Date("2026-12-07T18:00:00"), KALENDARNI)).toBe(0);
    expect(dobaVeDnech(d("2026-12-07"), d("2026-12-08"), KALENDARNI)).toBe(1);
  });
  it("přes víkend se počítají jen otevřené dny", () => {
    // pá 11. 12. → po 14. 12. = 1 pracovní den
    expect(dobaVeDnech(d("2026-12-11"), d("2026-12-14"), PO_PA)).toBe(1);
    expect(dobaVeDnech(d("2026-12-11"), d("2026-12-14"), KALENDARNI)).toBe(3);
  });
  it("státní svátek se nepočítá (24.–26. 12.)", () => {
    // st 23. 12. → po 28. 12.: čt 24, pá 25 svátky, víkend → 1 den
    expect(dobaVeDnech(d("2026-12-23"), d("2026-12-28"), PO_PA)).toBe(1);
  });
  it("termín přeskočí víkend", () => {
    const t = terminZaDni(new Date("2026-12-11T09:00:00"), 1, PO_PA); // pá + 1
    expect(t.getDay()).toBe(1);
    expect(t.getDate()).toBe(14);
    expect(t.getHours()).toBe(17);
  });
  it("termín 0 dní po zavírací době = další otevřený den", () => {
    const t = terminZaDni(new Date("2026-12-11T18:00:00"), 0, PO_PA);
    expect(t.getDate()).toBe(14);
    expect(terminZaDni(new Date("2026-12-09T09:00:00"), 0, PO_PA).getDate()).toBe(9);
  });
  it("příjem v sobotu: termín v otevřený den", () => {
    expect(terminZaDni(new Date("2026-12-12T10:00:00"), 0, PO_PA).getDate()).toBe(14);
    expect(terminZaDni(new Date("2026-12-12T10:00:00"), 1, PO_PA).getDate()).toBe(14);
    expect(terminZaDni(new Date("2026-12-12T10:00:00"), 2, PO_PA).getDate()).toBe(15);
  });
});

describe("statistika", () => {
  it("extrémy pryč", () => {
    expect(bezExtremu([2, 1, 2, 3, 2, 40])).toEqual([1, 2, 2, 2, 3]);
  });
  it("medián – u sudého počtu horní", () => {
    expect(median([1, 2, 3])).toBe(2);
    expect(median([1, 2, 3, 4])).toBe(3);
  });
  it("klíčová slova bez diakritiky a výplňových slov", () => {
    expect([...klicovaSlova(["Výměna displeje", "oprava baterie"])].sort()).toEqual(["bater", "displ"]);
  });
});

describe("spocitejNavrh", () => {
  const ted = new Date("2026-12-09T10:00:00");
  const pozadavek = { typ: "telefon", model: "iPhone 13", opravaNazvy: ["Výměna displeje"], opravaId: ["r-displej"], pozadavek: "" };

  it("méně než 5 podobných = žádný návrh", () => {
    const vzorky = [1, 2, 2, 3].map((n) => vzorek(n));
    expect(spocitejNavrh(pozadavek, vzorky, KALENDARNI, ted)).toBeNull();
  });

  it("stejný model a oprava, extrém se nepočítá", () => {
    const vzorky = [1, 2, 2, 2, 3, 60].map((n) => vzorek(n));
    const n = spocitejNavrh(pozadavek, vzorky, KALENDARNI, ted)!;
    expect(n).toMatchObject({ medianDni: 2, pocet: 5, uroven: "model", pracovniDny: false });
    expect(new Date(n.termin).getDate()).toBe(11);
  });

  it("jiný model → úroveň typu zařízení", () => {
    const vzorky = [1, 1, 1, 2, 2].map((n) => vzorek(n, { model: "iPhone 12" }));
    expect(spocitejNavrh(pozadavek, vzorky, KALENDARNI, ted)?.uroven).toBe("typ");
  });

  it("jiná oprava s podobným názvem → úroveň „podobná“", () => {
    const vzorky = [3, 3, 3, 4, 4].map((n) => vzorek(n, { model: "Galaxy S21", opravaNazvy: ["Displej OLED"], opravaId: [], pozadavek: null }));
    expect(spocitejNavrh(pozadavek, vzorky, KALENDARNI, ted)).toMatchObject({ uroven: "podobna", medianDni: 3 });
  });

  it("jiný typ zařízení ani úplně jiná oprava se nepočítají", () => {
    const vzorky = [
      ...[1, 1, 1, 1, 1].map((n) => vzorek(n, { typ: "notebook" })),
      ...[1, 1, 1, 1, 1].map((n) => vzorek(n, { opravaNazvy: ["Výměna baterie"], opravaId: ["r-baterie"], pozadavek: "baterie" })),
    ];
    expect(spocitejNavrh(pozadavek, vzorky, KALENDARNI, ted)).toBeNull();
  });

  it("bez opravy nebo bez zařízení nic nenavrhuje", () => {
    const vzorky = [1, 2, 2, 2, 3].map((n) => vzorek(n));
    expect(spocitejNavrh({ typ: "telefon", model: "iPhone 13" }, vzorky, KALENDARNI, ted)).toBeNull();
    expect(spocitejNavrh({ opravaNazvy: ["Výměna displeje"] }, vzorky, KALENDARNI, ted)).toBeNull();
  });

  it("jen text požadavku bez ceníku", () => {
    const vzorky = [2, 2, 2, 2, 2].map((n) => vzorek(n, { opravaNazvy: [], opravaId: [] }));
    expect(spocitejNavrh({ typ: "telefon", model: "iPhone 13", pozadavek: "rozbitý displej" }, vzorky, KALENDARNI, ted)?.uroven).toBe("model");
  });

  it("v otevřených dnech: příjem v pátek, hotovo v pondělí = 1 den", () => {
    const vzorky = [0, 0, 0, 0, 0].map(() => vzorek(3, {}, "2026-11-06")); // pá → po
    const n = spocitejNavrh(pozadavek, vzorky, PO_PA, ted)!;
    expect(n).toMatchObject({ medianDni: 1, pracovniDny: true });
    expect(new Date(n.termin).getDate()).toBe(10);
  });
});

describe("textNavrhu", () => {
  it("věta pro příjem", () => {
    const termin = new Date("2026-12-11T17:00:00").toISOString();
    expect(textNavrhu({ termin, medianDni: 2, pocet: 37, uroven: "typ", pracovniDny: false })).toBe("Obvykle hotovo do pá 11. 12. (medián 2 dny, 37 podobných zakázek)");
    expect(textNavrhu({ termin, medianDni: 1, pocet: 5, uroven: "typ", pracovniDny: true })).toBe("Obvykle hotovo do pá 11. 12. (medián 1 pracovní den, 5 podobných zakázek)");
    expect(textNavrhu({ termin, medianDni: 0, pocet: 6, uroven: "typ", pracovniDny: true })).toContain("medián týž den");
  });
});

describe("vzorekZRadku", () => {
  it("řádek z RPC", () => {
    expect(vzorekZRadku({ prijato: "2026-11-01T10:00:00Z", hotovo: "2026-11-02T10:00:00Z", typ: null, model: "X", oprava_nazvy: ["a", 1], oprava_id: null, pozadavek: "p" }))
      .toEqual({ prijato: "2026-11-01T10:00:00Z", hotovo: "2026-11-02T10:00:00Z", typ: null, model: "X", opravaNazvy: ["a"], opravaId: [], pozadavek: "p" });
    expect(vzorekZRadku({ prijato: null })).toBeNull();
  });
});
