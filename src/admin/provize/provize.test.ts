import { describe, expect, it } from "vitest";
import { druhPolozky, filtrujPolozky, jeVyloucena, krokVypocet, krokVyuctovani, vychoziServisProvizi, type PolozkaProvize, type VyuctovaniProvizi } from "./model";
import type { ProvizePrijem } from "../ekonomika/model";

const pol = (o: Partial<PolozkaProvize> & { id: number }): PolozkaProvize => ({
  kod: `Z-${o.id}`, poradi: 1, zaklad: 1000, provize: 100, status: "Vydáno", stav_ted: "Vydáno", zarizeni: "iPhone 13", poznamka: null,
  zaklad_plny: null, pocitat_vse: false, zapsano_at: `2026-11-${String(10 + o.id).padStart(2, "0")}T10:00:00Z`, vyuctovani_id: null, vyrazeno: false,
  importovano: false, ke_kontrole: false, nejasne_opravy: null, rucni_zaklad: null, zkontrolovano_at: null, zaklad_auto: null, opravy: null, ...o,
});
const vyu = (o: Partial<VyuctovaniProvizi> & { id: number }): VyuctovaniProvizi => ({
  oznaceni: `V${o.id}`, pocet: 3, soucet_zaklad: 10000, soucet_provize: 1000, importovano: false, created_at: `2026-0${o.id}-01T00:00:00Z`, vyplaceno_at: null, ...o,
});
const prijem = (vyuctovaniId: number, castka: number, zruseno = false): ProvizePrijem => ({ id: `p${vyuctovaniId}-${castka}`, vyuctovaniId, prijato: "2026-10-05", castka, zdroj: "ucet", fakturaId: null, zruseno, poznamka: null });

const polozky: PolozkaProvize[] = [
  pol({ id: 1 }),
  pol({ id: 2, provize: 50.555, zaklad: 505.55 }),
  pol({ id: 3, ke_kontrole: true, nejasne_opravy: ["výměna displeje + čištění"] }),
  pol({ id: 4, vyrazeno: true, provize: 70 }),
  pol({ id: 5, kod: "RUCNI-1", poradi: 0, zaklad: 0, provize: -600, poznamka: "Dluh za díl", zarizeni: null }),
  pol({ id: 6, kod: "MESICNI-2026-11", poradi: 0, zaklad: 0, provize: 2342, poznamka: "100 USD", zarizeni: null }),
  pol({ id: 7, vyuctovani_id: 9, provize: 300 }),
  pol({ id: 8, poradi: 0, poznamka: "jen vyloučené opravy", zaklad: 0, provize: 0, zaklad_plny: 1500 }),
];

describe("provize – krok 1 výpočet", () => {
  it("k vyúčtování jen nevyúčtované, nevyřazené a rozhodnuté (vč. záporných ručních)", () => {
    const k = krokVypocet(polozky);
    expect(k.kVyuctovani.pocet).toBe(5); // 1, 2, 5, 6, 8
    expect(k.kVyuctovani.provize).toBe(Math.round((100 + 50.555 - 600 + 2342 + 0) * 100) / 100);
    expect(k.keKontrole).toBe(1);
    expect(k.vyrazeno).toEqual({ pocet: 1, provize: 70 });
    expect(k.vyrazenoRucne).toEqual({ pocet: 1, provize: 70 });
    expect(k.vyrazenoAutomaticky).toBe(0);
    expect(k.rucnich).toBe(2);
    expect(k.nevyuctovanych).toBe(7);
  });

  it("druh a vyloučení položky", () => {
    expect(druhPolozky({ kod: "RUCNI-1" })).toBe("rucni");
    expect(druhPolozky({ kod: "MESICNI-2026-11" })).toBe("mesicni");
    expect(druhPolozky({ kod: "Z-1" })).toBe("zakazka");
    expect(jeVyloucena(polozky[7])).toBe(true);
    expect(jeVyloucena(polozky[0])).toBe(false);
  });

  it("filtry a hledání", () => {
    expect(filtrujPolozky(polozky, "nevyuctovane", "").map((p) => p.id)).toEqual([1, 2, 3, 4, 5, 6, 8]);
    expect(filtrujPolozky(polozky, "kontrola", "").map((p) => p.id)).toEqual([3]);
    expect(filtrujPolozky(polozky, "vyloucene", "").map((p) => p.id)).toEqual([8]);
    expect(filtrujPolozky(polozky, "vyrazene", "").map((p) => p.id)).toEqual([4]);
    expect(filtrujPolozky(polozky, 9, "").map((p) => p.id)).toEqual([7]);
    expect(filtrujPolozky(polozky, "vse", "dluh").map((p) => p.id)).toEqual([5]);
    expect(filtrujPolozky(polozky, "vse", "z-2").map((p) => p.id)).toEqual([2]);
  });

  it("filtr nemění vstupní pole (řazení v obrazovce probíhá nad kopií)", () => {
    const kopie = [...polozky];
    filtrujPolozky(polozky, "vse", "").sort((a, b) => b.id - a.id);
    expect(polozky).toEqual(kopie);
  });
});

describe("provize – krok 2 vyúčtování vs. krok 3 přijato", () => {
  const v = [
    vyu({ id: 1, soucet_provize: 1000, vyplaceno_at: "2026-02-10T00:00:00Z" }), // značka, nic doloženo
    vyu({ id: 2, soucet_provize: 1000, vyplaceno_at: "2026-03-10T00:00:00Z" }), // značka + plně doloženo
    vyu({ id: 3, soucet_provize: 1000 }), // bez značky, částečně doloženo
    vyu({ id: 4, soucet_provize: 500 }), // nic
  ];
  const p = [prijem(2, 1000), prijem(3, 400), prijem(3, 600, true)];

  it("značka vyplaceno není příjem: jenZnacka jen bez plného dokladu", () => {
    const k = krokVyuctovani(v, p);
    const podleId = new Map(k.radky.map((r) => [r.id, r]));
    expect(podleId.get(1)).toMatchObject({ stav: "ceka_na_zaplaceni", prijato: 0, zbyva: 1000, jenZnacka: true });
    expect(podleId.get(2)).toMatchObject({ stav: "prijato", zbyva: 0, jenZnacka: false });
    expect(podleId.get(3)).toMatchObject({ stav: "castecne", prijato: 400, zbyva: 600, jenZnacka: false });
    expect(k.vyuctovano).toBe(3500);
    expect(k.cekaNaDoklad).toBe(1000 + 600 + 500);
    expect(k.jenZnackou).toBe(1000);
    expect(k.nevyplacenych).toBe(2);
  });

  it("zrušené přijetí se nepočítá a řádky jsou od nejnovějšího", () => {
    const k = krokVyuctovani(v, p);
    expect(k.radky.map((r) => r.id)).toEqual([4, 3, 2, 1]);
    expect(k.radky.find((r) => r.id === 3)?.prijato).toBe(400);
  });
});

describe("provize – vyřazené a výchozí servis", () => {
  it("vyřazené se dělí na ručně a automaticky (jen vyloučené opravy), součet se nemění", () => {
    const k = krokVypocet([pol({ id: 1, vyrazeno: true, provize: 30 }), pol({ id: 2, vyrazeno: true, provize: 0, poznamka: "jen vyloučené opravy", poradi: 0 }), pol({ id: 3, vyrazeno: true, provize: 0, poznamka: "jen vyloučené opravy", poradi: 0 })]);
    expect(k.vyrazeno).toEqual({ pocet: 3, provize: 30 });
    expect(k.vyrazenoRucne).toEqual({ pocet: 1, provize: 30 });
    expect(k.vyrazenoAutomaticky).toBe(2);
  });

  it("zakázka bez opravy (jen diagnostika / doprava) je vyřazená automaticky a patří mezi vyloučené", () => {
    const bez = pol({ id: 4, vyrazeno: true, provize: 0, zaklad: 0, zaklad_plny: 679, poradi: 0, poznamka: "bez opravy (jen diagnostika / doprava)" });
    const k = krokVypocet([pol({ id: 1, vyrazeno: true, provize: 30 }), bez]);
    expect(k.vyrazenoRucne).toEqual({ pocet: 1, provize: 30 });
    expect(k.vyrazenoAutomaticky).toBe(1);
    expect(jeVyloucena(bez)).toBe(true);
    expect(filtrujPolozky([bez], "vyloucene", "").map((p) => p.id)).toEqual([4]);
    expect(jeVyloucena(pol({ id: 5, poradi: 0, poznamka: "stav mimo sledované" }))).toBe(false);
  });

  it("výchozí servis = zapnutý s největší nevyúčtovanou provizí", () => {
    const sv = [{ serviceId: "a", zapnuto: true }, { serviceId: "b", zapnuto: true }, { serviceId: "c", zapnuto: false }];
    const p = (serviceId: string, provize: number, o: { vyuctovaniId?: number | null; vyrazeno?: boolean } = {}) => ({ serviceId, provize, vyuctovaniId: o.vyuctovaniId ?? null, vyrazeno: o.vyrazeno ?? false });
    expect(vychoziServisProvizi(sv, [p("a", 100), p("b", 300), p("c", 9999)])).toBe("b");
    expect(vychoziServisProvizi(sv, [p("a", 100), p("b", 300, { vyuctovaniId: 1 }), p("b", 500, { vyrazeno: true })])).toBe("a");
    expect(vychoziServisProvizi(sv, [])).toBe("a");
    expect(vychoziServisProvizi([{ serviceId: "c", zapnuto: false }], [])).toBe("c");
    expect(vychoziServisProvizi([], [])).toBeNull();
  });
});
