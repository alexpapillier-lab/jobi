import { describe, expect, it } from "vitest";
import {
  SABLONY, VOLBY_OBORU, normalizujVyberOboru, slozSablony, naplanujZmeny, typyZarizeniZConfigu,
  poleViditelnePriPrijmu, hodnotaZVstupu, chybyHodnot, textHodnoty, radkyPoli, textPoli, type TypZarizeni,
} from "../../supabase/functions/_shared/obory";
import { VYCHOZI_SABLONY } from "./kontrolniSeznamy";

describe("šablony oborů", () => {
  it("nabízí 7 voleb včetně Něco jiného a Vlastní nastavení", () => {
    expect(VOLBY_OBORU.map((v) => v.obor)).toEqual(["elektronika", "spotrebice", "kola", "naradi", "hodinky", "ostatni", "vlastni"]);
  });
  it("neobsahuje ceny ani duplicitní id polí", () => {
    for (const s of Object.values(SABLONY)) {
      expect(JSON.stringify(s)).not.toMatch(/cena|price/i);
      for (const t of s.typyZarizeni) {
        const ids = t.pole.map((p) => p.id);
        expect(new Set(ids).size).toBe(ids.length);
        for (const p of t.pole) {
          if (p.kdyz) expect(ids).toContain(p.kdyz.pole);
          if (p.typ === "vyber") expect(p.moznosti?.length).toBeGreaterThan(0);
          expect(p.povinne).toBeFalsy(); // konzervativní výchozí šablony
        }
        if (t.kontrolaId) {
          const kontroly = [...s.kontroly, ...VYCHOZI_SABLONY].map((k) => k.id);
          expect(kontroly).toContain(t.kontrolaId);
        }
      }
    }
  });
  it("každý obor má počáteční a koncové stavy", () => {
    for (const s of Object.values(SABLONY)) {
      expect(s.stavy[0].key).toBe("received");
      expect(s.stavy.filter((x) => x.isFinal).map((x) => x.key)).toEqual(["completed", "cancelled"]);
    }
  });
});

describe("výběr oborů", () => {
  it("odstraní neplatné a duplicitní, vlastní se nekombinuje", () => {
    expect(normalizujVyberOboru(["kola", "xx", "kola"])).toEqual(["kola"]);
    expect(normalizujVyberOboru(["vlastni", "kola"])).toEqual(["kola"]);
    expect(normalizujVyberOboru(["vlastni"])).toEqual(["vlastni"]);
    expect(normalizujVyberOboru(null)).toEqual([]);
  });
  it("sloučí kola a spotřebiče bez duplicit, koncové stavy na konci", () => {
    const s = slozSablony(["kola", "spotrebice"], VYCHOZI_SABLONY);
    const klice = s.stavy.map((x) => x.key);
    expect(new Set(klice).size).toBe(klice.length);
    expect(klice.slice(-2)).toEqual(["completed", "cancelled"]);
    expect(klice).toContain("waiting_visit");
    expect(s.typyZarizeni.map((t) => t.id)).toContain("elektrokolo");
    expect(s.typyZarizeni.map((t) => t.id)).toContain("kavovar");
    expect(s.typyZarizeni.find((t) => t.id === "kolo")?.zdroj).toEqual({ obor: "kola", verze: 1 });
    expect(s.kontroly.map((k) => k.id)).toEqual(expect.arrayContaining(["kolo", "kavovar", "obecne"]));
    expect(s.kontroly.filter((k) => k.id === "obecne")).toHaveLength(1);
  });
  it("vlastní nastavení nic nepřidá", () => {
    const s = slozSablony(["vlastni"]);
    expect(s.stavy).toEqual([]);
    expect(s.typyZarizeni).toEqual([]);
  });
});

describe("plán změn jen přidává", () => {
  it("nový servis s elektronikou: zachová výchozí kontroly", () => {
    const p = naplanujZmeny({ klicoveStavu: ["received", "diagnosis", "repair", "testing", "ready", "completed", "cancelled"], config: {} }, ["elektronika"], undefined, VYCHOZI_SABLONY, "2026-12-07T00:00:00Z");
    expect(p.noveStavy.map((s) => s.key)).toEqual(["waiting_approval", "waiting_part"]);
    expect(p.noveStavy[0].orderIndex).toBe(7);
    expect(p.config.kontrolniSeznamy).toBeUndefined(); // nic nového – výchozí stačí
    expect(p.config.obory).toEqual([{ obor: "elektronika", verze: 1, pouzito: "2026-12-07T00:00:00Z", casti: ["stavy", "typyZarizeni", "typyUkonu", "kontroly", "seznamyPrijmu"] }]);
  });
  it("nepřepíše přejmenovaný typ, pole ani vlastní položky", () => {
    const config = {
      typyZarizeni: [{ id: "kolo", nazev: "Moje kola", pole: [{ id: "typ_kola", nazev: "Druh", typ: "text", viditelnost: { portal: true, zakazkovyList: true, protokol: true } }] }],
      typyUkonu: ["Seřízení brzd", "Můj úkon"],
      deviceOptions: { deviceConditions: ["Odřený rám"], deviceAccessories: ["Zvonek"] },
      kontrolniSeznamy: [{ id: "kolo", nazev: "Moje kontrola", klicovaSlova: [], polozky: ["A"] }],
    };
    const p = naplanujZmeny({ klicoveStavu: [], config }, ["kola"], undefined, VYCHOZI_SABLONY);
    const typy = p.config.typyZarizeni as TypZarizeni[];
    const kolo = typy.find((t) => t.id === "kolo")!;
    expect(kolo.nazev).toBe("Moje kola");
    expect(kolo.pole[0]).toEqual(config.typyZarizeni[0].pole[0]);
    expect(kolo.pole.map((x) => x.id)).toContain("brzdy");
    expect((p.config.typyUkonu as string[]).slice(0, 2)).toEqual(["Seřízení brzd", "Můj úkon"]);
    expect((p.config.typyUkonu as string[]).filter((u) => u === "Seřízení brzd")).toHaveLength(1);
    const ks = p.config.kontrolniSeznamy as Array<{ id: string; nazev: string }>;
    expect(ks.find((k) => k.id === "kolo")?.nazev).toBe("Moje kontrola");
    expect(ks.map((k) => k.id)).toContain("elektrokolo");
    const dop = p.config.deviceOptions as { deviceAccessories: string[]; deviceConditions: string[] };
    expect(dop.deviceAccessories[0]).toBe("Zvonek");
    expect(dop.deviceConditions.filter((x) => x === "Odřený rám")).toHaveLength(1);
    expect(p.preskoceno).toContain("typ Kolo");
    // vstupní config se nezmění
    expect(config.typyZarizeni[0].pole).toHaveLength(1);
  });
  it("druhé použití stejného oboru už nic nepřidá", () => {
    const p1 = naplanujZmeny({ klicoveStavu: [], config: {} }, ["hodinky"], undefined, VYCHOZI_SABLONY);
    const config = { ...p1.config };
    const p2 = naplanujZmeny({ klicoveStavu: p1.noveStavy.map((s) => s.key), config }, ["hodinky"], undefined, VYCHOZI_SABLONY);
    expect(p2.noveStavy).toEqual([]);
    expect(p2.config).toEqual({});
    expect(p2.souhrn).toEqual({ stavy: 0, typyZarizeni: 0, pole: 0, typyUkonu: 0, kontroly: 0, seznamy: 0 });
  });
  it("respektuje vybrané části", () => {
    const p = naplanujZmeny({ klicoveStavu: [], config: {} }, ["kola"], ["typyUkonu"]);
    expect(p.noveStavy).toEqual([]);
    expect(Object.keys(p.config).sort()).toEqual(["obory", "typyUkonu"]);
  });
});

describe("hodnoty polí", () => {
  const typ = typyZarizeniZConfigu({ typyZarizeni: [SABLONY.kola.typyZarizeni[2], { ...SABLONY.kola.typyZarizeni[1] }] })[1];
  const kolobezka = typyZarizeniZConfigu({ typyZarizeni: [SABLONY.kola.typyZarizeni[2]] })[0];

  it("podmíněné pole se ukáže jen při splnění podmínky", () => {
    const sn = kolobezka.pole.find((p) => p.id === "sn_baterie")!;
    expect(poleViditelnePriPrijmu(sn, {})).toBe(false);
    expect(poleViditelnePriPrijmu(sn, { elektricka: { v: true, n: "Elektrická", t: "ano_ne" } })).toBe(true);
    expect(poleViditelnePriPrijmu(sn, { elektricka: { v: false, n: "Elektrická", t: "ano_ne" } })).toBe(false);
  });
  it("převede vstup a nese si název a jednotku", () => {
    const kap = typ.pole.find((p) => p.id === "kapacita_baterie")!;
    expect(hodnotaZVstupu(kap, "500,5")).toEqual({ v: 500.5, n: "Kapacita baterie", t: "cislo", j: "Wh" });
    expect(hodnotaZVstupu(kap, "abc")).toBeNull();
    expect(hodnotaZVstupu(kap, "  ")).toBeNull();
    expect(hodnotaZVstupu(kap, null, true)).toEqual({ v: null, n: "Kapacita baterie", t: "cislo", j: "Wh", neznamo: true });
  });
  it("povinné pole splní i „zákazník neví“", () => {
    const t: TypZarizeni = { id: "x", nazev: "X", pole: [{ id: "a", nazev: "A", typ: "text", povinne: true, viditelnost: { portal: false, zakazkovyList: true, protokol: true } }] };
    expect(chybyHodnot(t, {})).toHaveProperty("a");
    expect(chybyHodnot(t, { a: { v: null, n: "A", t: "text", neznamo: true } })).toEqual({});
    expect(chybyHodnot(t, {}, false)).toEqual({});
  });
  it("hlídá typ a nabídku", () => {
    const t = typyZarizeniZConfigu({ typyZarizeni: [SABLONY.kola.typyZarizeni[0]] })[0];
    expect(chybyHodnot(t, { typ_kola: { v: "Plážové", n: "Typ kola", t: "vyber" } })).toHaveProperty("typ_kola");
    expect(chybyHodnot(t, { typ_kola: { v: "Horské", n: "Typ kola", t: "vyber" } })).toEqual({});
  });
  it("formátuje hodnoty", () => {
    expect(textHodnoty({ v: 3200, n: "K", t: "cislo", j: "Wh" })).toBe("3 200 Wh");
    expect(textHodnoty({ v: true, n: "Z", t: "ano_ne" })).toBe("ano");
    expect(textHodnoty({ v: "2026-03-12", n: "D", t: "datum" })).toBe("12. 3. 2026");
    expect(textHodnoty({ v: null, n: "D", t: "datum", neznamo: true })).toBe("zákazník neví");
  });
});

describe("viditelnost a historie", () => {
  const typy: TypZarizeni[] = [{
    id: "t", nazev: "T", pole: [
      { id: "verejne", nazev: "Veřejné", typ: "text", viditelnost: { portal: true, zakazkovyList: true, protokol: true } },
      { id: "list", nazev: "Jen list", typ: "text", viditelnost: { portal: false, zakazkovyList: true, protokol: false } },
      { id: "kod", nazev: "Kód zámku", typ: "text", citlive: true, viditelnost: { portal: true, zakazkovyList: true, protokol: true } },
      { id: "stare", nazev: "Nový název", typ: "cislo", jednotka: "kg", archivovano: true, viditelnost: { portal: false, zakazkovyList: true, protokol: true } },
    ],
  }];
  const hodnoty = {
    verejne: { v: "A", n: "Veřejné", t: "text" as const },
    list: { v: "B", n: "Jen list", t: "text" as const },
    kod: { v: "1234", n: "Kód zámku", t: "text" as const },
    stare: { v: 5, n: "Původní název", t: "cislo" as const, j: "g" },
    smazane: { v: "Z", n: "Pole bez definice", t: "text" as const },
  };
  it("citlivé pole nikdy ven, ani když má viditelnost zapnutou", () => {
    for (const m of ["portal", "zakazkovyList", "protokol", "hledani"] as const) {
      expect(radkyPoli(typy, "t", hodnoty, m).map((r) => r.id)).not.toContain("kod");
    }
    expect(radkyPoli(typy, "t", hodnoty, "interne").map((r) => r.id)).toContain("kod");
  });
  it("viditelnost po místech", () => {
    expect(radkyPoli(typy, "t", hodnoty, "portal").map((r) => r.id)).toEqual(["verejne"]);
    expect(radkyPoli(typy, "t", hodnoty, "protokol").map((r) => r.id)).toEqual(["verejne", "stare"]);
    expect(radkyPoli(typy, "t", hodnoty, "zakazkovyList").map((r) => r.id)).toEqual(["verejne", "list", "stare"]);
  });
  it("archivované a přejmenované pole drží původní název a jednotku", () => {
    const r = radkyPoli(typy, "t", hodnoty, "protokol").find((x) => x.id === "stare")!;
    expect(r).toEqual({ id: "stare", nazev: "Původní název", hodnota: "5 g" });
  });
  it("hodnota bez definice je jen interní", () => {
    expect(radkyPoli(typy, "t", hodnoty, "zakazkovyList").map((r) => r.id)).not.toContain("smazane");
    expect(radkyPoli(typy, "t", hodnoty, "interne").map((r) => r.id)).toContain("smazane");
    expect(textPoli([{ nazev: "A", hodnota: "1" }, { nazev: "B", hodnota: "2" }])).toBe("A: 1 · B: 2");
  });
});
