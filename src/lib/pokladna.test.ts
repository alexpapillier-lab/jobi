import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  chybiUzaverka,
  csvPohybu,
  ctiCasPlatby,
  ctiCastku,
  firmaPokladny,
  kamSeZapsalo,
  mapPokladna,
  nactiFirmuPlatby,
  nazevSFirmou,
  pokladnyPodleFirem,
  ulozPokladnu,
  zaplatit,
  poleCasu,
  kategorieKNabidce,
  kolikVratit,
  normalizujNastaveniPokladny,
  poDnech,
  sestavKZaplaceni,
  soucetPlatidel,
  souhrnPohybu,
  stavPoZaplaceni,
  stornovane,
  zbyvaVratit,
  zaokrouhliHotovost,
  zaplacenoPodleZakazek,
  type FakturaProPokladnu,
  type PohybPokladny,
  type ZakazkaProPokladnu,
} from "./pokladna";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("./supabaseClient", () => ({ supabase: { rpc } }));

let n = 0;
const pohyb = (p: Partial<PohybPokladny>): PohybPokladny => ({
  id: `h${++n}`, pokladnaId: "a", smer: "prijem", castka: 100, zpusob: "cash", druh: "prijem", puvodniDruh: null, vracenoZId: null, eetEvidovat: null, kategorie: null, popis: null,
  ticketId: null, invoiceId: null, zaokrouhleni: 0, prevodId: null, stornoId: null, uzaverkaId: null, createdAt: "2026-11-04T10:00:00Z", createdBy: "u1", casPlatby: null, poznamka: null, poznamkaAt: null, poznamkaBy: null,
  ...p,
});

describe("částky", () => {
  it("hotovost na celé koruny, zaokrouhlení se pamatuje", () => {
    expect(zaokrouhliHotovost(1249.5)).toEqual({ castka: 1250, zaokrouhleni: 0.5 });
    expect(zaokrouhliHotovost(1249.49)).toEqual({ castka: 1249, zaokrouhleni: -0.49 });
    expect(zaokrouhliHotovost(990)).toEqual({ castka: 990, zaokrouhleni: 0 });
  });

  it("součet bankovek a mincí, nesmysly se ignorují", () => {
    expect(soucetPlatidel({ "5000": 1, "200": 3, "1": 4 })).toBe(5604);
    expect(soucetPlatidel({ "100": "2", "50": -1, "3": 10, "20": "x" })).toBe(200);
  });

  it("vrátit zákazníkovi", () => {
    expect(kolikVratit(1250, 2000)).toBe(750);
    expect(kolikVratit(1250, 1000)).toBeNull();
    expect(kolikVratit(1250, null)).toBeNull();
  });

  it("částka z pole", () => {
    expect(ctiCastku("1 250,50 Kč")).toBe(1250.5);
    expect(ctiCastku("99.9")).toBe(99.9);
    expect(ctiCastku("")).toBeNull();
    expect(ctiCastku("-5")).toBeNull();
    expect(ctiCastku("abc")).toBeNull();
  });
});

describe("souhrn pohybů", () => {
  it("tržba podle způsobu, výdaje, změna hotovosti; převod a rozdíl nejsou tržba", () => {
    const s = souhrnPohybu([
      pohyb({ druh: "zakazka", castka: 1250, zpusob: "cash" }),
      pohyb({ druh: "zakazka", castka: 800, zpusob: "card" }),
      pohyb({ druh: "vydej", smer: "vydej", castka: 150 }),
      pohyb({ druh: "prevod", smer: "vydej", castka: 300, prevodId: "p" }),
      pohyb({ druh: "rozdil", smer: "vydej", castka: 10 }),
      pohyb({ druh: "vklad", castka: 1000 }),
    ]);
    expect(s.trzba).toEqual({ cash: 1250, card: 800, transfer: 0 });
    expect(s.trzbaCelkem).toBe(2050);
    expect(s.vydaje).toBe(150);
    expect(s.zmenaHotovosti).toBe(1250 - 150 - 300 - 10 + 1000);
    expect(s.plateb).toBe(2);
  });

  it("storno se odečte od druhu, který ruší", () => {
    const s = souhrnPohybu([
      pohyb({ id: "x", druh: "zakazka", castka: 1250 }),
      pohyb({ druh: "storno", puvodniDruh: "zakazka", smer: "vydej", castka: 1250, stornoId: "x" }),
      pohyb({ id: "y", druh: "vydej", smer: "vydej", castka: 200 }),
      pohyb({ druh: "storno", puvodniDruh: "vydej", smer: "prijem", castka: 200, stornoId: "y" }),
    ]);
    expect(s.trzbaCelkem).toBe(0);
    expect(s.vydaje).toBe(0);
    expect(s.zmenaHotovosti).toBe(0);
  });

  it("stornované pohyby a dny", () => {
    const xs = [pohyb({ id: "x" }), pohyb({ druh: "storno", puvodniDruh: "prijem", smer: "vydej", stornoId: "x" })];
    expect([...stornovane(xs)]).toEqual(["x"]);
    const dny = poDnech([pohyb({ createdAt: "2026-11-03T10:00:00Z", castka: 50 }), pohyb({ createdAt: "2026-11-04T10:00:00Z", castka: 70 })]);
    expect(dny.map((d) => [d.den, d.trzba])).toEqual([["2026-11-04", 70], ["2026-11-03", 50]]);
  });
});

describe("zaplaceno na zakázku", () => {
  it("bez zaokrouhlení, záloha se přičte, storno odečte stejnou částku", () => {
    const m = zaplacenoPodleZakazek([
      pohyb({ druh: "zaloha", ticketId: "t", castka: 500 }),
      pohyb({ druh: "zakazka", ticketId: "t", castka: 750, zaokrouhleni: 0.5 }),
      pohyb({ druh: "storno", puvodniDruh: "zakazka", smer: "vydej", ticketId: "t", castka: 750, zaokrouhleni: 0.5 }),
      pohyb({ druh: "prijem", ticketId: "t", castka: 99 }),
    ]);
    expect(m.get("t")).toBe(500);
  });
});

describe("k zaplacení", () => {
  const zakazka = (z: Partial<ZakazkaProPokladnu>): ZakazkaProPokladnu => ({
    id: "t1", code: "Z1", title: "iPhone 13", customerName: "Jan", status: "ready", branchId: null,
    performedRepairs: [{ price: 1000 }, { price: 500 }], discountType: "percentage", discountValue: 10, ...z,
  });
  const faktura = (f: Partial<FakturaProPokladnu>): FakturaProPokladnu => ({ id: "f1", number: "FV1", total: 1600, status: "issued", customerName: "Jan", branchId: null, ticketIds: [], ...f });

  it("cena zakázky po slevě, záloha snižuje zbytek", () => {
    const k = sestavKZaplaceni([zakazka({})], [], new Map([["t1", 350]]));
    expect(k).toHaveLength(1);
    expect(k[0]).toMatchObject({ ticketId: "t1", invoiceId: null, celkem: 1350, zaplaceno: 350, zbyva: 1000 });
  });

  it("vlastní nezaplacená faktura určuje částku; zaplacená zakázku vyřadí", () => {
    expect(sestavKZaplaceni([zakazka({})], [faktura({ ticketIds: ["t1"] })], new Map())[0]).toMatchObject({ invoiceId: "f1", celkem: 1600 });
    expect(sestavKZaplaceni([zakazka({})], [faktura({ ticketIds: ["t1"], status: "paid" })], new Map())).toEqual([]);
    // Symbol do terminálu jen z vystavené faktury, koncept se ještě může změnit.
    const sFakturou = (status: string) => sestavKZaplaceni([zakazka({})], [faktura({ ticketIds: ["t1"], number: "FV2027-0001", vs: "120270001", status })], new Map())[0].faktura;
    expect(sFakturou("issued")).toEqual({ cislo: "FV2027-0001", vs: "120270001" });
    expect(sFakturou("draft")).toBeUndefined();
  });

  it("částečně zaplacená faktura bez zakázky nabídne jen doplatek", () => {
    const k = sestavKZaplaceni([], [faktura({ total: 1000, zaplaceno: 100 })], new Map());
    expect(k[0]).toMatchObject({ invoiceId: "f1", celkem: 1000, zaplaceno: 100, zbyva: 900 });
  });

  it("souhrnná faktura se platí jako faktura, faktura bez zakázky taky", () => {
    const k = sestavKZaplaceni(
      [zakazka({}), zakazka({ id: "t2", code: "Z2" })],
      [faktura({ ticketIds: ["t1", "t2"] }), faktura({ id: "f2", number: "FV2", total: 300 })],
      new Map(),
    );
    expect(k.map((x) => x.klic)).toEqual(["f:f1", "f:f2"]);
    expect(k[0].nazev).toContain("Souhrnná");
  });

  it("zaplacená zakázka zmizí, zakázka bez ceny zůstane (cena se doplní při placení)", () => {
    expect(sestavKZaplaceni([zakazka({})], [], new Map([["t1", 1350]]))).toEqual([]);
    expect(sestavKZaplaceni([zakazka({ performedRepairs: [] })], [], new Map())).toHaveLength(1);
  });
});

describe("nastavení", () => {
  const stavy = [
    { key: "ready", label: "Připraveno k převzetí", isFinal: false },
    { key: "cancelled", label: "Stornováno", isFinal: true },
    { key: "done", label: "Vydáno", isFinal: true },
  ];

  it("výchozí hodnoty", () => {
    expect(normalizujNastaveniPokladny(undefined)).toEqual({ zapnuto: false, stavPoPlatbe: null, zaokrouhlovat: true, od: null, upozorneni: true });
    expect(normalizujNastaveniPokladny({ pokladna: true, pokladna_od: "2026-11-04", pokladna_zaokrouhlovat: false }).od).toBe("2026-11-04");
  });

  it("stav po zaplacení: vybraný, žádný, nebo sám najde Vydáno (ne storno)", () => {
    expect(stavPoZaplaceni({ stavPoPlatbe: null }, stavy)).toBe("done");
    expect(stavPoZaplaceni({ stavPoPlatbe: "" }, stavy)).toBeNull();
    expect(stavPoZaplaceni({ stavPoPlatbe: "ready" }, stavy)).toBe("ready");
    expect(stavPoZaplaceni({ stavPoPlatbe: "smazany" }, stavy)).toBe("done");
  });

  it("kategorie: naposledy použité první, bez duplicit", () => {
    const k = kategorieKNabidce([pohyb({ druh: "vydej", kategorie: "Nájem", createdAt: "2026-11-04T09:00:00Z" }), pohyb({ druh: "vydej", kategorie: "díly" })], "vydej");
    expect(k.slice(0, 3)).toEqual(["díly", "Nájem", "Poštovné"]);
  });
});

describe("export", () => {
  it("CSV se středníky, čárkou v číslech a stornem s druhem", () => {
    const csv = csvPohybu(
      [pohyb({ druh: "zakazka", castka: 1250, ticketId: "t", popis: 'a;"b"' }), pohyb({ druh: "storno", puvodniDruh: "zakazka", smer: "vydej", castka: 1250, createdAt: "2026-11-04T11:00:00Z" })],
      () => "Pult", () => "Jana", () => "Z1",
    );
    const radky = csv.replace("﻿", "").split("\r\n");
    expect(radky[0]).toContain("Datum;Čas;Pokladna");
    expect(radky[1]).toContain(';Platba zakázky;;"a;""b""";Z1;Hotově;1250,00;;;Jana');
    expect(radky[2]).toContain("Storno – Platba zakázky");
  });
});

describe("chybí uzávěrka", () => {
  it("jen když je starší hotovost po poslední uzávěrce", () => {
    expect(chybiUzaverka(null, undefined)).toBe(false);
    expect(chybiUzaverka(null, "2026-11-03T10:00:00Z")).toBe(true);
    expect(chybiUzaverka("2026-11-03T18:00:00Z", "2026-11-03T10:00:00Z")).toBe(false);
    expect(chybiUzaverka("2026-11-02T18:00:00Z", "2026-11-03T10:00:00Z")).toBe(true);
  });
});

describe("tržba po firmách", () => {
  it("platba jde firmě zakázky nebo faktury, ruční příjem bez dokladu", async () => {
    const { trzbaPoFirmach } = await import("./pokladna");
    const pohyb = (o: Record<string, unknown>) => ({ id: String(Math.random()), pokladnaId: "p", smer: "prijem", castka: 100, zpusob: "cash", druh: "zakazka", puvodniDruh: null, kategorie: null, popis: null, ticketId: null, invoiceId: null, zaokrouhleni: 0, prevodId: null, stornoId: null, uzaverkaId: null, createdAt: "2027-01-02T10:00:00Z", createdBy: null, ...o }) as never;
    const m = trzbaPoFirmach(
      [pohyb({ ticketId: "t1" }), pohyb({ ticketId: "t2", castka: 50 }), pohyb({ invoiceId: "i1", druh: "faktura", castka: 30 }), pohyb({ druh: "prijem", castka: 7 })],
      (t) => ({ t1: "hlavni", t2: "B" } as Record<string, string>)[t],
      (i) => ({ i1: "B" } as Record<string, string>)[i],
    );
    expect(m.get("hlavni")?.trzbaCelkem).toBe(100);
    expect(m.get("B")?.trzbaCelkem).toBe(80);
    expect(m.get("bez")?.trzbaCelkem).toBe(7);
  });
});

describe("vratky", () => {
  it("vratka snižuje tržbu i zaplaceno na zakázku, storno vratky je vrací", () => {
    const platba = pohyb({ druh: "zakazka", castka: 800, ticketId: "t1" });
    const vratka = pohyb({ druh: "vratka", puvodniDruh: "zakazka", smer: "vydej", castka: 300, ticketId: "t1", vracenoZId: platba.id });
    expect(souhrnPohybu([platba, vratka])).toMatchObject({ trzbaCelkem: 500, plateb: 1, zmenaHotovosti: 500 });
    expect(zaplacenoPodleZakazek([platba, vratka]).get("t1")).toBe(500);
    expect(zbyvaVratit(platba, [platba, vratka])).toBe(500);
    const storno = pohyb({ druh: "storno", puvodniDruh: "zakazka", smer: "prijem", castka: 300, ticketId: "t1", stornoId: vratka.id });
    expect(souhrnPohybu([platba, vratka, storno]).trzbaCelkem).toBe(800);
    expect(zbyvaVratit(platba, [platba, vratka, storno])).toBe(800);
  });

  it("v CSV je vratka s druhem vrácené platby", () => {
    const csv = csvPohybu([pohyb({ druh: "vratka", puvodniDruh: "zaloha", smer: "vydej", castka: 50 })], () => "A", () => "", () => "");
    expect(csv).toContain("Vratka – Záloha");
  });
});

describe("skutečný čas platby (zápis po výpadku)", () => {
  const ted = new Date(2026, 11, 11, 14, 30);
  it("prázdné pole = teď (server vezme čas zápisu)", () => {
    expect(ctiCasPlatby("", ted)).toEqual({ cas: null, chyba: null });
    expect(ctiCasPlatby("   ", ted)).toEqual({ cas: null, chyba: null });
  });
  it("místní čas z pole se pošle jako ISO", () => {
    const r = ctiCasPlatby("2026-12-11T09:15", ted);
    expect(r.chyba).toBeNull();
    expect(new Date(r.cas!).getTime()).toBe(new Date(2026, 11, 11, 9, 15).getTime());
  });
  it("ne do budoucnosti (minuta rezerva na hodiny zařízení)", () => {
    expect(ctiCasPlatby("2026-12-11T14:31", ted).chyba).toBeNull();
    expect(ctiCasPlatby("2026-12-11T14:40", ted).chyba).toBe("Čas platby nemůže být v budoucnosti.");
  });
  it("nejvýš 48 hodin zpátky", () => {
    expect(ctiCasPlatby("2026-12-09T14:30", ted).chyba).toBeNull();
    expect(ctiCasPlatby("2026-12-09T14:29", ted).chyba).toBe("Čas platby může být nejvýš 48 hodin zpátky.");
  });
  it("nesmysl odmítne", () => {
    expect(ctiCasPlatby("včera", ted).chyba).toBe("Čas platby není platný.");
    expect(ctiCasPlatby("2026-02-30T10:00", ted).chyba).toBe("Čas platby není platný.");
  });
  it("předvyplnění pole je místní čas na minuty", () => {
    expect(poleCasu(new Date(2026, 0, 5, 7, 3, 59))).toBe("2026-01-05T07:03");
  });
});

describe("pokladny podle firem", () => {
  const radek = { id: "p1", service_id: "s1", branch_id: null, nazev: "Hlavní", pocatecni_stav: 0, poradi: 0, archivovana_at: null };
  beforeEach(() => rpc.mockReset());

  it("bez nových sloupců je pokladna pro všechny firmy", () => {
    expect(mapPokladna(radek)).toMatchObject({ firmaRezim: "vsechny", firmaId: null });
    expect(mapPokladna({ ...radek, firma_rezim: "hlavni", firma_id: null })).toMatchObject({ firmaRezim: "hlavni", firmaId: null });
    expect(mapPokladna({ ...radek, firma_rezim: "firma", firma_id: "f1" })).toMatchObject({ firmaRezim: "firma", firmaId: "f1" });
  });

  it("uložení posílá firmu jen když je zadaná", async () => {
    rpc.mockResolvedValue({ data: radek, error: null });
    const v = { id: "p1", serviceId: "s1", nazev: "Hlavní", branchId: null, pocatecniStav: 0 };
    await ulozPokladnu(v);
    expect(Object.keys(rpc.mock.calls[0][1]).filter((k) => k.startsWith("p_firma"))).toEqual([]);
    await ulozPokladnu({ ...v, firmaRezim: "firma", firmaId: "f1" });
    expect(rpc.mock.calls[1][1]).toMatchObject({ p_firma_rezim: "firma", p_firma_id: "f1" });
    await ulozPokladnu({ ...v, firmaRezim: "vsechny", firmaId: null });
    expect(rpc.mock.calls[2][1]).toMatchObject({ p_firma_rezim: "vsechny", p_firma_id: null });
  });

  it("firma platby nese cílovou pokladnu, starší server ji nevrací", async () => {
    const dotaz = { pokladnaId: "p1", ticketId: "t1", invoiceId: null };
    rpc.mockResolvedValueOnce({ data: { nazev: "Firma Beta", kod: "B", eet: false }, error: null });
    expect(await nactiFirmuPlatby(dotaz)).toEqual({ nazev: "Firma Beta", kod: "B", eet: false });
    rpc.mockResolvedValueOnce({ data: { nazev: "Firma Beta", kod: "B", eet: false, pokladna_id: "p2", pokladna_nazev: "Beta", pokladna_sedi: false }, error: null });
    expect(await nactiFirmuPlatby(dotaz)).toMatchObject({ pokladnaId: "p2", pokladnaNazev: "Beta", pokladnaSedi: false });
  });

  it("zaplacení vrací pokladnu, kam platbu zapsal server", async () => {
    rpc.mockResolvedValue({ data: { id: "h1", pokladna_id: "p2" }, error: null });
    const p = await zaplatit({ pokladnaId: "p1", druh: "zakazka", castka: 100, zpusob: "cash", ticketId: "t1" });
    const pokladny = [{ id: "p1", nazev: "Hlavní" }, { id: "p2", nazev: "Beta" }];
    expect(kamSeZapsalo(p, "p1", pokladny)).toBe(" do pokladny Beta");
    expect(kamSeZapsalo(p, "p2", pokladny)).toBe("");
    expect(kamSeZapsalo(p, "p1", [])).toBe(" do jiné pokladny");
    expect(kamSeZapsalo({ pokladnaId: "" }, "p1", pokladny)).toBe("");
  });

  it("rozdělené pokladny pozná podle nearchivovaných", () => {
    expect(pokladnyPodleFirem([{ firmaRezim: "vsechny", archivovana: false }, { firmaRezim: "firma", archivovana: true }])).toBe(false);
    expect(pokladnyPodleFirem([{ firmaRezim: "hlavni", archivovana: false }])).toBe(true);
  });

  it("firma u názvu pokladny", () => {
    const firmy = [{ id: "f1", nazev: "Firma Beta" }];
    expect(firmaPokladny({ firmaRezim: "vsechny", firmaId: null }, firmy, "Alfa")).toBeNull();
    expect(firmaPokladny({ firmaRezim: "hlavni", firmaId: null }, firmy, "")).toBe("Hlavní firma");
    expect(firmaPokladny({ firmaRezim: "hlavni", firmaId: null }, firmy, "Alfa")).toBe("Alfa");
    expect(firmaPokladny({ firmaRezim: "firma", firmaId: "f1" }, firmy, "Alfa")).toBe("Firma Beta");
    expect(nazevSFirmou("Pult", "Firma Beta")).toBe("Pult · Firma Beta");
    expect(nazevSFirmou("Pokladna firma beta", "Firma Beta")).toBe("Pokladna firma beta");
    expect(nazevSFirmou("Pult", null)).toBe("Pult");
  });
});
