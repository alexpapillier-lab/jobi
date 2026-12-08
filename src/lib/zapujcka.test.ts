import { afterEach, describe, expect, it, vi } from "vitest";
import { dnesDatum, doplnKdo, jeVraceno, rozdelZapujcky, kdyPridano, MAX_HISTORIE_NAHRADNIHO, normalizujNahradni, pridejDoHistorie, rozdelPodlePobocky, vratitPriVydani, zapujckaPoVydani, type NahradniZarizeni, type ZapujckaData } from "./zapujcka";

describe("zápůjčka", () => {
  it("normalizace seznamu náhradních zařízení: nesmysly pryč, id pořadové, kauce jen kladné číslo", () => {
    expect(normalizujNahradni(undefined)).toEqual([]);
    expect(normalizujNahradni("x")).toEqual([]);
    expect(normalizujNahradni({})).toEqual([]);
    expect(normalizujNahradni([
      null, 1, { nazev: "" }, { nazev: "   " }, { seriove: "bez názvu" },
      { id: "", nazev: " iPhone SE ", seriove: " ", prislusenstvi: " kabel ", kauce: 0 },
      { id: "k1", nazev: "Pixel", kauce: "500", seriove: "SN1" },
      { nazev: "Nokia", kauce: -5, prislusenstvi: 7 },
      { nazev: "Moto", kauce: Number.NaN },
    ])).toEqual([
      { id: "n_0", nazev: "iPhone SE", seriove: undefined, prislusenstvi: "kabel", kauce: undefined },
      // kauce jako text („500“ z ručně upraveného configu) se tiše zahodí
      { id: "k1", nazev: "Pixel", seriove: "SN1", prislusenstvi: undefined, kauce: undefined },
      { id: "n_2", nazev: "Nokia", seriove: undefined, prislusenstvi: undefined, kauce: undefined },
      { id: "n_3", nazev: "Moto", seriove: undefined, prislusenstvi: undefined, kauce: undefined },
    ]);
  });

  it("pobočka u náhradního zařízení: jen neprázdný text, jinak společné", () => {
    expect(normalizujNahradni([{ nazev: "A", branchId: "b1" }, { nazev: "B", branchId: "" }, { nazev: "C", branchId: 5 }]).map((z) => z.branchId))
      .toEqual(["b1", undefined, undefined]);
  });

  it("rozdelPodlePobocky: vlastní pobočka a společná napřed, cizí zvlášť", () => {
    const katalog = normalizujNahradni([
      { id: "a", nazev: "A", branchId: "b1" },
      { id: "b", nazev: "B" },
      { id: "c", nazev: "C", branchId: "b2" },
    ]);
    const r = rozdelPodlePobocky(katalog, "b1");
    expect(r.vlastni.map((z) => z.id)).toEqual(["a", "b"]);
    expect(r.jine.map((z) => z.id)).toEqual(["c"]);
    // Servis bez poboček: všechno vlastní.
    expect(rozdelPodlePobocky(katalog, null).jine).toEqual([]);
    expect(rozdelPodlePobocky(katalog, null).vlastni).toHaveLength(3);
  });

  it("jeVraceno: jen neprázdné datum vrácení", () => {
    expect(jeVraceno(null)).toBe(false);
    expect(jeVraceno(undefined)).toBe(false);
    expect(jeVraceno({ nazev: "x", pujceno: "2026-09-01" })).toBe(false);
    expect(jeVraceno({ nazev: "x", pujceno: "2026-09-01", vraceno: null })).toBe(false);
    expect(jeVraceno({ nazev: "x", pujceno: "2026-09-01", vraceno: "" })).toBe(false);
    expect(jeVraceno({ nazev: "x", pujceno: "2026-09-01", vraceno: "2026-09-05" })).toBe(true);
  });

  describe("dnesDatum", () => {
    const puvodniTz = process.env.TZ;
    afterEach(() => {
      vi.useRealTimers();
      process.env.TZ = puvodniTz;
    });

    it("vrací YYYY-MM-DD", () => {
      expect(dnesDatum()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it("po půlnoci místního času vrací dnešek, ne včerejšek podle UTC (nález)", () => {
      process.env.TZ = "Europe/Prague";
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-07-02T00:30:00+02:00"));
      const d = new Date();
      const mistni = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      expect(mistni).toBe("2026-07-02");
      expect(dnesDatum()).toBe(mistni);
    });
  });
});

describe("historie náhradního zařízení", () => {
  it("normalizace historii zachová a vadné zápisy zahodí", () => {
    const [z] = normalizujNahradni([{ id: "n_x", nazev: "iPhone", historie: [
      { akce: "pridano", kdy: "2026-12-02T10:13:00.000Z", kdo: "u1", jmeno: " Alex ", branchId: "b1" },
      { akce: "smazano", kdy: "2026-12-02T10:14:00.000Z" },
      { akce: "presun", kdy: "" },
      null,
    ] }]);
    expect(z.historie).toEqual([{ akce: "pridano", kdy: "2026-12-02T10:13:00.000Z", kdo: "u1", jmeno: "Alex", branchId: "b1" }]);
    expect(normalizujNahradni([{ id: "n_y", nazev: "a" }])[0].historie).toBeUndefined();
  });

  it("pridejDoHistorie připojí zápis a drží limit", () => {
    let z: NahradniZarizeni = { id: "n_x", nazev: "a" };
    for (let i = 0; i < MAX_HISTORIE_NAHRADNIHO + 5; i++) z = pridejDoHistorie(z, { akce: "presun", kdy: `t${i}` });
    expect(z.historie).toHaveLength(MAX_HISTORIE_NAHRADNIHO);
    expect(z.historie!.at(-1)!.kdy).toBe(`t${MAX_HISTORIE_NAHRADNIHO + 4}`);
  });

  it("kdyPridano: z historie, jinak z id, nesmysl = null", () => {
    expect(kdyPridano({ id: "n_x", nazev: "a", historie: [{ akce: "pridano", kdy: "2026-12-02T10:13:00.000Z" }] })!.toISOString()).toBe("2026-12-02T10:13:00.000Z");
    const ms = Date.UTC(2026, 11, 2, 10, 13);
    expect(kdyPridano({ id: `n_${ms.toString(36)}`, nazev: "a" })!.getTime()).toBe(ms);
    expect(kdyPridano({ id: "n_3", nazev: "a" })).toBeNull();
    expect(kdyPridano({ id: "vlastni", nazev: "a" })).toBeNull();
  });
  it("vrácení při vydání: nastavení je výchozí vypnuté, zapíná ho jen true", () => {
    expect(vratitPriVydani(undefined)).toBe(false);
    expect(vratitPriVydani({})).toBe(false);
    expect(vratitPriVydani({ nahradni_vratit_pri_vydani: "true" })).toBe(false);
    expect(vratitPriVydani({ nahradni_vratit_pri_vydani: false })).toBe(false);
    expect(vratitPriVydani({ nahradni_vratit_pri_vydani: true })).toBe(true);
  });

  it("vrácení při vydání: doplní datum vydání jen zapnuté, při vydání a nevrácenému", () => {
    const pujcene: ZapujckaData = { nazev: "iPhone SE", pujceno: "2026-12-01" };
    const vydani = { zapnuto: true, vydano: true, datum: "2026-12-08" };
    expect(zapujckaPoVydani(pujcene, vydani)).toEqual({ ...pujcene, vraceno: "2026-12-08" });
    expect(zapujckaPoVydani({ ...pujcene, vraceno: null }, vydani)?.vraceno).toBe("2026-12-08");
    expect(zapujckaPoVydani({ ...pujcene, vraceno: "  " }, vydani)?.vraceno).toBe("2026-12-08");
    // Vypnuté nastavení nebo jiný než vydaný stav: nic se nemění.
    expect(zapujckaPoVydani(pujcene, { ...vydani, zapnuto: false })).toBe(pujcene);
    expect(zapujckaPoVydani(pujcene, { ...vydani, vydano: false })).toBe(pujcene);
    // Ruční datum vrácení se nikdy nepřepíše.
    const vracene = { ...pujcene, vraceno: "2026-12-03" };
    expect(zapujckaPoVydani(vracene, vydani)).toBe(vracene);
    // Bez náhradního zařízení není co vracet.
    expect(zapujckaPoVydani(null, vydani)).toBeNull();
    expect(zapujckaPoVydani(undefined, vydani)).toBeUndefined();
  });

  describe("kdo půjčil a kdo převzal zpět (doplnKdo)", () => {
    const ja = { id: "u1", jmeno: " Alex " };
    const kolega = { id: "u2", jmeno: "Tonda" };
    const base: ZapujckaData = { nazev: "iPhone SE", pujceno: "2026-12-01", katalogId: "k1" };

    it("nová zápůjčka: pujcil = kdo ji zadal, přezdívka oříznutá", () => {
      expect(doplnKdo(undefined, base, ja)).toEqual({ ...base, pujcil: "u1", pujcilJmeno: "Alex" });
    });

    it("úprava poznámky nepřepíše, kdo půjčil", () => {
      const pred = doplnKdo(undefined, base, ja);
      expect(doplnKdo(pred, { ...pred, poznamka: "škrábanec" }, kolega)).toMatchObject({ pujcil: "u1", pujcilJmeno: "Alex", poznamka: "škrábanec" });
    });

    it("vrácení: prevzal = kdo ho označil; další úprava ho nezmění", () => {
      const pujceno = doplnKdo(undefined, base, ja);
      const vraceno = doplnKdo(pujceno, { ...pujceno, vraceno: "2026-12-05" }, kolega);
      expect(vraceno).toMatchObject({ pujcil: "u1", prevzal: "u2", prevzalJmeno: "Tonda", vraceno: "2026-12-05" });
      expect(doplnKdo(vraceno, { ...vraceno, poznamka: "ok" }, ja)).toMatchObject({ prevzal: "u2", prevzalJmeno: "Tonda" });
    });

    it("zrušené datum vrácení: převzetí pryč", () => {
      const vraceno = doplnKdo(undefined, { ...base, vraceno: "2026-12-05" }, ja);
      expect(vraceno.prevzal).toBe("u1");
      const zpet = doplnKdo(vraceno, { ...vraceno, vraceno: null }, ja);
      expect(zpet.prevzal).toBeUndefined();
      expect(zpet.prevzalJmeno).toBeUndefined();
    });

    it("jiné zařízení = nová zápůjčka: staré údaje pryč", () => {
      const stara = doplnKdo(undefined, { ...base, vraceno: "2026-12-05" }, kolega);
      const nova = doplnKdo(stara, { ...stara, katalogId: "k2", nazev: "Pixel", vraceno: null }, ja);
      expect(nova).toMatchObject({ pujcil: "u1", pujcilJmeno: "Alex" });
      expect(nova.prevzal).toBeUndefined();
    });

    it("stará zápůjčka bez údajů zůstane bez nich; bez přihlášení se nic nedoplní", () => {
      expect(doplnKdo(base, { ...base, poznamka: "x" }, ja).pujcil).toBeUndefined();
      expect(doplnKdo(undefined, base, null)).toEqual(base);
      expect(doplnKdo(undefined, base, { id: "u3", jmeno: "  " })).toEqual({ ...base, pujcil: "u3" });
    });
  });

  it("zapujckaPoVydani s aktorem doplní, kdo převzal zpět", () => {
    const z: ZapujckaData = { nazev: "SE", pujceno: "2026-12-01", pujcil: "u1" };
    expect(zapujckaPoVydani(z, { zapnuto: true, vydano: true, datum: "2026-12-08", aktor: { id: "u2", jmeno: "Tonda" } }))
      .toEqual({ ...z, vraceno: "2026-12-08", prevzal: "u2", prevzalJmeno: "Tonda" });
    expect(zapujckaPoVydani(z, { zapnuto: true, vydano: true, datum: "2026-12-08", aktor: { id: null } }))
      .toEqual({ ...z, vraceno: "2026-12-08" });
  });

  it("rozdelZapujcky: nejnovější první, aktuální = nevrácená", () => {
    const r = (id: string, pujceno: string, vraceno?: string) => ({ ticketId: id, code: id, zakaznik: null, zapujcka: { nazev: "SE", pujceno, vraceno } });
    const { aktualni, historie } = rozdelZapujcky([r("a", "2026-10-01", "2026-10-05"), r("c", "2026-12-01"), r("b", "2026-11-01", "2026-11-03")]);
    expect(historie.map((x) => x.ticketId)).toEqual(["c", "b", "a"]);
    expect(aktualni?.ticketId).toBe("c");
    expect(rozdelZapujcky([r("a", "2026-10-01", "2026-10-05")]).aktualni).toBeNull();
    expect(rozdelZapujcky([])).toEqual({ aktualni: null, historie: [] });
  });
});
