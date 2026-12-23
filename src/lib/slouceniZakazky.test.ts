import { describe, it, expect } from "vitest";
import { podrzZmenyBehemDotazu, sloucZakazkuZDb, zapisZakazkyBezi, zacniZapis, ukonciZapis, type EvidenceZapisu } from "./slouceniZakazky";

/**
 * Chyba z 5. 9.: majitel přidal opravu (rezervace dílu vznikla hned), technik
 * mezitím změnil stav, realtime přinesl řádek s opravami o krok pozadu a
 * přepsal je. Rezervace zůstala bez opravy a při Dokončeno se odečetl díl
 * za opravu, kterou zakázka neměla. Tohle je jediné místo, které rozhoduje,
 * kdy se řádek z databáze převezme celý a kdy se opravy podrží místní.
 */

type Z = { id: string; status: string; performedRepairs?: string[]; testChecklist?: string; loaner?: string; discountType?: string | null; discountValue?: number | null };

const mistni: Z = { id: "z1", status: "received", performedRepairs: ["displej"], testChecklist: "ok", loaner: "iPhone" };
const zDb: Z = { id: "z1", status: "in_progress", performedRepairs: [], testChecklist: undefined, loaner: undefined };

function evidence(cast: Partial<{ bezici: [string, number][]; odlozene: string[]; neulozene: string[] }> = {}): EvidenceZapisu {
  return {
    bezici: new Map(cast.bezici ?? []),
    odlozene: new Set(cast.odlozene ?? []),
    neulozene: new Set(cast.neulozene ?? []),
  };
}

describe("sloučení zakázky z databáze s místním stavem", () => {
  it("bez rozpracovaného zápisu se řádek z databáze převezme celý", () => {
    expect(sloucZakazkuZDb(mistni, zDb, evidence(), "z1")).toBe(zDb);
  });

  it("dokud zápis oprav běží, změna stavu od kolegy nepřepíše místní opravy", () => {
    const v = sloucZakazkuZDb(mistni, zDb, evidence({ bezici: [["z1", 1]] }), "z1");
    expect(v.status).toBe("in_progress");
    expect(v.performedRepairs).toEqual(["displej"]);
    expect(v.testChecklist).toBe("ok");
    expect(v.loaner).toBe("iPhone");
  });

  it("odložený zápis (úprava ceny čeká 400 ms) drží místní opravy stejně", () => {
    expect(sloucZakazkuZDb(mistni, zDb, evidence({ odlozene: ["z1"] }), "z1").performedRepairs).toEqual(["displej"]);
  });

  it("sleva, jejíž zápis čeká nebo běží, se realtime ozvěnou nepřepíše (sleva „se neuložila“)", () => {
    const s: Z = { ...mistni, discountType: "percentage", discountValue: 10 };
    const db: Z = { ...zDb, discountType: null, discountValue: null };
    expect(sloucZakazkuZDb(s, db, evidence({ odlozene: ["z1"] }), "z1")).toMatchObject({ discountType: "percentage", discountValue: 10 });
    expect(sloucZakazkuZDb(s, db, evidence({ bezici: [["z1", 1]] }), "z1")).toMatchObject({ discountType: "percentage", discountValue: 10 });
    // Po dokončení zápisu platí databáze (už slevu má).
    expect(sloucZakazkuZDb(s, db, evidence(), "z1").discountType).toBeNull();
  });

  it("opravy po neúspěšném zápisu čekají na zavření detailu a realtime je nesmí zahodit", () => {
    expect(sloucZakazkuZDb(mistni, zDb, evidence({ neulozene: ["z1"] }), "z1").performedRepairs).toEqual(["displej"]);
  });

  it("evidence je podle zakázky – zápis jiné zakázky nic nedrží", () => {
    expect(sloucZakazkuZDb(mistni, zDb, evidence({ bezici: [["z2", 1]], odlozene: ["z2"], neulozene: ["z2"] }), "z1")).toBe(zDb);
  });

  it("při dotažení detailu se drží jen opravy – řádek seznamu kontrolu ani zápůjčku nenese", () => {
    const radekSeznamu: Z = { id: "z1", status: "received", performedRepairs: ["displej"] };
    const plna: Z = { ...zDb, testChecklist: "z databáze", loaner: "Galaxy" };
    const v = sloucZakazkuZDb(radekSeznamu, plna, evidence({ bezici: [["z1", 1]] }), "z1", ["performedRepairs"]);
    expect(v.performedRepairs).toEqual(["displej"]);
    expect(v.testChecklist).toBe("z databáze");
    expect(v.loaner).toBe("Galaxy");
  });

  it("bez místní verze se vrátí řádek z databáze, i když je zápis v evidenci", () => {
    expect(sloucZakazkuZDb(undefined, zDb, evidence({ bezici: [["z1", 1]] }), "z1")).toBe(zDb);
  });

  it("počítadlo přežije několik kliknutí za sebou a vyřadí zakázku až s posledním", () => {
    const bezici = new Map<string, number>();
    const ev: EvidenceZapisu = { bezici, odlozene: new Set(), neulozene: new Set() };
    zacniZapis(bezici, "z1");
    zacniZapis(bezici, "z1");
    ukonciZapis(bezici, "z1");
    expect(zapisZakazkyBezi("z1", ev)).toBe(true);
    ukonciZapis(bezici, "z1");
    expect(zapisZakazkyBezi("z1", ev)).toBe(false);
    expect(bezici.has("z1")).toBe(false);
  });

  it("odečet bez předchozího přičtení nezanechá záporné počítadlo", () => {
    const bezici = new Map<string, number>();
    ukonciZapis(bezici, "z1");
    expect(bezici.has("z1")).toBe(false);
  });
});

describe("podrzZmenyBehemDotazu", () => {
  type Z = { id: string; status: string; version?: number; uplna?: boolean; opravy: string[]; adresa?: string };
  const zSeznamu: Z = { id: "z1", status: "received", version: 3, opravy: [] };
  const zDb: Z = { id: "z1", status: "received", version: 3, uplna: true, opravy: ["displej"], adresa: "Dlouhá 1" };

  it("řádek se během dotazu nezměnil → odpověď beze změny", () => {
    expect(podrzZmenyBehemDotazu(zSeznamu, zSeznamu, zDb)).toBe(zDb);
    expect(podrzZmenyBehemDotazu(undefined, zSeznamu, zDb)).toBe(zDb);
  });

  it("stav přepnutý během dotazu zůstane, zbytek je z databáze", () => {
    const ted: Z = { ...zSeznamu, status: "done" };
    expect(podrzZmenyBehemDotazu(zSeznamu, ted, zDb)).toEqual({ ...zDb, status: "done" });
  });

  it("stejné hodnoty v novém objektu (znovu načtený seznam) odpověď nepřepíšou", () => {
    const ted: Z = { ...zSeznamu, opravy: [] };
    expect(podrzZmenyBehemDotazu(zSeznamu, ted, zDb)).toBe(zDb);
  });

  it("celý řádek z realtime zůstane, není-li odpověď novější", () => {
    const zRealtime: Z = { ...zDb, status: "done", version: 4 };
    expect(podrzZmenyBehemDotazu(zSeznamu, zRealtime, zDb)).toBe(zRealtime);
    const novejsiOdpoved: Z = { ...zDb, version: 5 };
    expect(podrzZmenyBehemDotazu(zSeznamu, zRealtime, novejsiOdpoved)).toBe(novejsiOdpoved);
  });

  it("seznam mezitím přinesl novější verzi než odpověď → jeho sloupce platí", () => {
    const ted: Z = { ...zSeznamu, status: "done", version: 4 };
    expect(podrzZmenyBehemDotazu(zSeznamu, ted, zDb)).toEqual({ ...zDb, status: "done", version: 4 });
  });

  it("seznam mezitím přinesl verzi, kterou odpověď už zná → platí odpověď", () => {
    const ted: Z = { ...zSeznamu, status: "in_progress", version: 4 };
    const odpoved: Z = { ...zDb, status: "done", version: 5 };
    expect(podrzZmenyBehemDotazu(zSeznamu, ted, odpoved)).toBe(odpoved);
  });
});
