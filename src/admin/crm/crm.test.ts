import { describe, expect, it } from "vitest";
import {
  denPraha, filtrujZajemce, jeAktivniPohled, mozneDuplicity, normalizujNazev, parsujOblibene, parsujPohledy, poDnech, popisAuditu, potencialPrilezitosti,
  prepniOblibeny, pridejPohled, rozdelUkoly, seradZajemce, signalyPrilezitosti, skupinaUkolu, slozCasovouOsu, souhrnPipeline, udalostiAuditu, udalostiCen,
  udalostiChyb, udalostiFaktur, udalostiPlateb, ukolyKVyrizeni, vyberParametry,
  type Prilezitost, type UkolCrm, type VstupSignalu, type Zajemce, type Zakaznik,
} from "./model";

const TED = new Date("2026-12-07T10:00:00Z");
const DNES = "2026-12-07";

const ukol = (p: Partial<UkolCrm>): UkolCrm => ({ id: p.id ?? "u", nazev: "Úkol", popis: null, termin: null, priorita: "normalni", stav: "otevreny", serviceId: null, zajemceId: null, prilezitostId: null, dokoncenoAt: null, createdAt: "2026-12-01T10:00:00Z", ...p });
const zajemce = (p: Partial<Zajemce>): Zajemce => ({ id: p.id ?? "z", nazev: "Zájemce", ico: null, mesto: null, web: null, faze: "novy", zdroj: null, poznamka: null, dalsiKrok: null, termin: null, hodnotaMesicne: null, duvodNeuspechu: null, serviceId: null, archivovano: false, verze: 1, createdAt: "2026-11-01T10:00:00Z", updatedAt: "2026-11-01T10:00:00Z", ...p });
const vstup = (p: Partial<VstupSignalu>): VstupSignalu => ({ serviceId: "s1", nazev: "Servis", obchodni: true, clenu: null, limitClenu: null, pobocek: null, limitPobocek: null, sms: null, zakazky30: null, zakazkyPred30: null, pozadavky: [], prilezitosti: [], ...p });

describe("CRM – úkoly", () => {
  it("den v Praze přes půlnoc UTC", () => {
    expect(denPraha(new Date("2026-12-06T23:30:00Z"))).toBe("2026-12-07");
    expect(denPraha(new Date("2026-07-06T22:30:00Z"))).toBe("2026-07-07");
  });

  it("skupiny: po splatnosti, dnes, nadcházející (i bez termínu), dokončené (hotovo i zrušeno)", () => {
    expect(skupinaUkolu({ stav: "otevreny", termin: "2026-12-06" }, DNES)).toBe("po_splatnosti");
    expect(skupinaUkolu({ stav: "rozpracovany", termin: DNES }, DNES)).toBe("dnes");
    expect(skupinaUkolu({ stav: "otevreny", termin: "2026-12-08" }, DNES)).toBe("nadchazejici");
    expect(skupinaUkolu({ stav: "otevreny", termin: null }, DNES)).toBe("nadchazejici");
    expect(skupinaUkolu({ stav: "hotovo", termin: "2026-12-01" }, DNES)).toBe("dokoncene");
    expect(skupinaUkolu({ stav: "zruseno", termin: null }, DNES)).toBe("dokoncene");
  });

  it("řazení: termín, pak priorita; bez termínu na konci; dokončené od nejnovějších", () => {
    const r = rozdelUkoly([
      ukol({ id: "a", termin: "2026-12-10", priorita: "nizka" }), ukol({ id: "b", termin: "2026-12-10", priorita: "vysoka" }), ukol({ id: "c" }),
      ukol({ id: "d", stav: "hotovo", dokoncenoAt: "2026-12-01T00:00:00Z" }), ukol({ id: "e", stav: "hotovo", dokoncenoAt: "2026-12-05T00:00:00Z" }),
    ], DNES);
    expect(r.nadchazejici.map((u) => u.id)).toEqual(["b", "a", "c"]);
    expect(r.dokoncene.map((u) => u.id)).toEqual(["e", "d"]);
  });

  it("K vyřízení: jen po termínu a dnes; vysoká priorita po termínu = problém; naplánované kontakty", () => {
    const zak: Zakaznik[] = [
      { serviceId: "s1", vztah: "aktivni", zdroj: null, zdrojDetail: null, prvniKontakt: null, zacatekSpoluprace: null, posledniKontakt: null, dalsiKontakt: "2026-12-05", stitky: [], podminky: null, duvodUkonceni: null, verze: 1, updatedAt: null },
      { serviceId: "s2", vztah: "ukonceny", zdroj: null, zdrojDetail: null, prvniKontakt: null, zacatekSpoluprace: null, posledniKontakt: null, dalsiKontakt: "2026-12-01", stitky: [], podminky: null, duvodUkonceni: "x", verze: 1, updatedAt: null },
      { serviceId: "s3", vztah: "aktivni", zdroj: null, zdrojDetail: null, prvniKontakt: null, zacatekSpoluprace: null, posledniKontakt: null, dalsiKontakt: "2026-12-20", stitky: [], podminky: null, duvodUkonceni: null, verze: 1, updatedAt: null },
    ];
    const u = ukolyKVyrizeni([
      ukol({ id: "po", termin: "2026-12-04", priorita: "vysoka", serviceId: "s1" }),
      ukol({ id: "dnes", termin: DNES, zajemceId: "z1" }),
      ukol({ id: "pozdeji", termin: "2026-12-09" }),
      ukol({ id: "hotovy", termin: "2026-12-01", stav: "hotovo" }),
    ], zak, TED, (id) => (id === "s1" ? "Alfa" : null), (id) => (id === "z1" ? "Zájemce Beta" : null));
    expect(u.map((x) => x.klic)).toEqual(["crm-ukol:po", "crm-ukol:dnes", "crm-kontakt:s1"]);
    expect(u[0]).toMatchObject({ ton: "problem", skupina: "crm", druh: "Úkol", stari: "3 dny", servis: "s1" });
    expect(u[0].detail).toContain("Alfa");
    expect(u[1]).toMatchObject({ ton: "pozor", stari: "dnes" });
    expect(u[1].detail).toContain("Zájemce Beta");
    expect(u[2].cil).toEqual({ sekce: "servisy", servis: "s1", zalozka: "crm" });
  });
});

describe("CRM – zájemci", () => {
  it("normalizace názvu odpovídá databázi (_crm_norm)", () => {
    expect(normalizujNazev("Opravna Beta s.r.o.")).toBe("opravnabeta");
    expect(normalizujNazev("ACME, spol. s r.o.")).toBe("acme");
    expect(normalizujNazev("Mobil  GAMA a.s.")).toBe("mobilgama");
    expect(normalizujNazev("Šicí stroje Dvořák")).toBe("sicistrojedvorak");
  });

  it("možné duplicity: IČO, stejný název, podobný název; archivované a vlastní záznam ne; krátké podřetězce ne", () => {
    const z = [zajemce({ id: "1", nazev: "Mobil Gama", ico: "12345678" }), zajemce({ id: "2", nazev: "Starý", archivovano: true }), zajemce({ id: "3", nazev: "Fixit Brno" })];
    const s = [{ id: "s", nazev: "Opravna Beta s.r.o." }];
    expect(mozneDuplicity("Jiný", "12345678", z, s).map((d) => d.shoda)).toEqual(["ico"]);
    expect(mozneDuplicity("MOBIL gama", null, z, s)[0]).toMatchObject({ id: "1", shoda: "nazev" });
    expect(mozneDuplicity("Opravna Beta", null, z, s)[0]).toMatchObject({ druh: "servis", shoda: "nazev" });
    expect(mozneDuplicity("Fixit Brno sever", null, z, s)[0]).toMatchObject({ id: "3", shoda: "podobny" });
    expect(mozneDuplicity("Gama", null, z, s)).toEqual([]);
    expect(mozneDuplicity("Mobil Gama", null, z, s, "1")).toEqual([]);
    expect(mozneDuplicity("Starý", null, z, s)).toEqual([]);
  });

  it("pipeline: počty po fázích, potenciál jen z otevřených fází, po termínu", () => {
    const p = souhrnPipeline([
      zajemce({ id: "a", faze: "novy", hodnotaMesicne: 990, termin: "2026-12-01" }), zajemce({ id: "b", faze: "rozhodovani", hodnotaMesicne: 1490 }),
      zajemce({ id: "c", faze: "platici", hodnotaMesicne: 2490 }), zajemce({ id: "d", faze: "neuspesna", hodnotaMesicne: 590 }),
      zajemce({ id: "e", faze: "novy" }), zajemce({ id: "f", faze: "novy", hodnotaMesicne: 100, archivovano: true }),
    ], DNES);
    expect(p.otevrenych).toBe(3);
    expect(p.potencial).toBe(2480);
    expect(p.poTerminu).toBe(1);
    expect(p.faze.find((f) => f.faze === "novy")).toMatchObject({ pocet: 2, hodnota: 990, bezHodnoty: 1 });
  });

  it("filtr a řazení", () => {
    const z = [zajemce({ id: "a", nazev: "Alfa", faze: "novy", termin: "2026-12-10", zdroj: "web" }), zajemce({ id: "b", nazev: "Beta", faze: "platici", hodnotaMesicne: 2000 }), zajemce({ id: "c", nazev: "Čáp", faze: "kontaktovano", termin: "2026-12-01", hodnotaMesicne: 500 })];
    expect(filtrujZajemce(z, {}, DNES).map((x) => x.id)).toEqual(["a", "c"]);
    expect(filtrujZajemce(z, { faze: "vse" }, DNES)).toHaveLength(3);
    expect(filtrujZajemce(z, { faze: "platici" }, DNES).map((x) => x.id)).toEqual(["b"]);
    expect(filtrujZajemce(z, { faze: "vse", q: "cap" }, DNES).map((x) => x.id)).toEqual(["c"]);
    expect(filtrujZajemce(z, { zdroj: "web" }, DNES).map((x) => x.id)).toEqual(["a"]);
    expect(filtrujZajemce(z, { poTerminu: true }, DNES).map((x) => x.id)).toEqual(["c"]);
    expect(seradZajemce(z, "termin").map((x) => x.id)).toEqual(["c", "a", "b"]);
    expect(seradZajemce(z, "hodnota", true).map((x) => x.id)).toEqual(["b", "c", "a"]);
  });
});

describe("CRM – signály obchodních příležitostí", () => {
  it("interní a testovací servis žádné signály", () => {
    expect(signalyPrilezitosti(vstup({ obchodni: false, sms: { segmenty: 500, limit: 300 } }))).toEqual([]);
  });

  it("bez zdroje dat (null) signál nevznikne", () => {
    expect(signalyPrilezitosti(vstup({}))).toEqual([]);
  });

  it("limit členů: 80 % u limitu 3+, u malého limitu jen překročení", () => {
    expect(signalyPrilezitosti(vstup({ clenu: 4, limitClenu: 5 }))[0]).toMatchObject({ kod: "clenove-limit", nazev: "Blíží se limit členů" });
    expect(signalyPrilezitosti(vstup({ clenu: 3, limitClenu: 5 }))).toEqual([]);
    expect(signalyPrilezitosti(vstup({ clenu: 1, limitClenu: 1 }))).toEqual([]);
    expect(signalyPrilezitosti(vstup({ clenu: 2, limitClenu: 1 }))[0]).toMatchObject({ nazev: "Plný limit členů" });
  });

  it("pobočky, SMS a růst", () => {
    expect(signalyPrilezitosti(vstup({ pobocek: 2, limitPobocek: 2 }))[0].kod).toBe("pobocky-limit");
    expect(signalyPrilezitosti(vstup({ pobocek: 1, limitPobocek: 1 }))).toEqual([]);
    expect(signalyPrilezitosti(vstup({ sms: { segmenty: 250, limit: 300 } }))[0]).toMatchObject({ kod: "sms-limit", nazev: "Blíží se limit SMS" });
    expect(signalyPrilezitosti(vstup({ sms: { segmenty: 310, limit: 300 } }))[0].nazev).toBe("Vyčerpaný limit SMS");
    expect(signalyPrilezitosti(vstup({ sms: { segmenty: 200, limit: null } }))).toEqual([]);
    expect(signalyPrilezitosti(vstup({ zakazky30: 26, zakazkyPred30: 20 }))[0].kod).toBe("rust-30");
    expect(signalyPrilezitosti(vstup({ zakazky30: 24, zakazkyPred30: 20 }))).toEqual([]);
    expect(signalyPrilezitosti(vstup({ zakazky30: 8, zakazkyPred30: 2 }))).toEqual([]);
    const dlouho = signalyPrilezitosti(vstup({ zakazky30: 26, zakazkyPred30: 20, zakazky3x30: [15, 20, 26] }));
    expect(dlouho.map((s) => s.kod)).toEqual(["rust-90"]);
  });

  it("nedokončený modul, požadavky a příznak už založené příležitosti", () => {
    const s = signalyPrilezitosti(vstup({
      nedokonceneFunkce: ["Jobi Web"],
      pozadavky: [{ id: "p1", text: "Chtěli by export do Pohody", createdAt: "2026-12-01T10:00:00Z", serviceId: "s1", typ: "pozadavek" }, { id: "p2", text: "Starší", createdAt: "2026-11-01T10:00:00Z", serviceId: "s1", typ: "pozadavek" }],
      prilezitosti: [{ serviceId: "s1", signal: "pozadavek", stav: "otevrena" }, { serviceId: "s1", signal: "nedokonceno:jobiweb", stav: "prohrana" }],
    }));
    expect(s.map((x) => [x.kod, x.zalozena])).toEqual([["nedokonceno:jobiweb", false], ["pozadavek", true]]);
    expect(s[1].duvod).toContain("export do Pohody");
    expect(s[1].nazev).toBe("2 požadavky zákazníka");
  });

  it("potenciál příležitostí se počítá jen z otevřených a nikdy jako MRR", () => {
    const p = (stav: Prilezitost["stav"], mrr: number | null): Prilezitost => ({ id: stav + mrr, serviceId: "s", zajemceId: null, nazev: "x", typ: "tarif", signal: null, mrrNavyseni: mrr, stav, termin: null, poznamka: null, duvod: null, uzavrenoAt: null, verze: 1, createdAt: "" });
    expect(potencialPrilezitosti([p("otevrena", 1000), p("nabidnuto", 500), p("nabidnuto", null), p("vyhrana", 9000), p("prohrana", 100)])).toEqual({ pocet: 3, mrr: 1500, bezCastky: 1 });
  });
});

describe("CRM – časová osa", () => {
  it("sloučí zdroje, odstraní duplicity, řadí od nejnovějších a filtruje druhy", () => {
    const a = [{ id: "x", at: "2026-12-01T10:00:00Z", druh: "platba" as const, nazev: "A" }, { id: "y", at: "2026-12-05T10:00:00Z", druh: "faktura" as const, nazev: "B" }];
    const b = [{ id: "x", at: "2026-12-01T10:00:00Z", druh: "platba" as const, nazev: "A" }, { id: "z", at: "2026-12-03", druh: "obchod" as const, nazev: "C" }, { id: "bad", at: "nesmysl", druh: "obchod" as const, nazev: "D" }];
    expect(slozCasovouOsu([a, b]).map((u) => u.id)).toEqual(["y", "z", "x"]);
    expect(slozCasovouOsu([a, b], ["platba", "obchod"]).map((u) => u.id)).toEqual(["z", "x"]);
    expect(poDnech(slozCasovouOsu([a, b])).map((d) => d.den)).toEqual(["2026-12-05", "2026-12-03", "2026-12-01"]);
  });

  it("platby: zrcadlový řádek faktury není nová platba (bez částky)", () => {
    const u = udalostiPlateb([
      { id: "1", obdobi: "2026-11", castka: 990, zaplaceno_at: "2026-11-05T10:00:00Z", poznamka: null },
      { id: "2", obdobi: "2026-10", castka: 990, zaplaceno_at: "2026-10-05T10:00:00Z", poznamka: "Faktura 2026-0001" },
      { id: "3", obdobi: "2026-09", castka: 990, zaplaceno_at: null, poznamka: null },
    ]);
    expect(u.map((x) => [x.nazev, x.castka])).toEqual([["Platba za 2026-11", 990], ["Měsíc 2026-10 uhrazen fakturou", null]]);
  });

  it("faktury: vystavení a úhrada; změny cen proti předchozímu snímku", () => {
    expect(udalostiFaktur([{ id: "f", cislo: "2026-0007", vystaveno: "2026-11-01", castka: 1490, stav: "zaplacena", zaplaceno: "2026-11-09", uhrazeno: 1490 }]).map((u) => u.nazev)).toEqual(["Faktura 2026-0007 vystavena", "Faktura 2026-0007 uhrazena"]);
    const c = udalostiCen([
      { id: 2, platne_od: "2026-11-14T10:00:00Z", zdroj: "zmena", cena_mesicne: 1490, tarif: "business" },
      { id: 1, platne_od: "2026-08-01T10:00:00Z", zdroj: "zavedeni", cena_mesicne: 990, tarif: "starter" },
    ]);
    expect(c.map((u) => u.nazev)).toEqual(["Evidence cen zahájena: 990 Kč/měs.", "Cena 990 Kč → 1 490 Kč/měs."]);
  });

  it("chyby seskupené po dni a kódu", () => {
    const u = udalostiChyb([{ code: "a", created_at: "2026-12-07T08:00:00Z" }, { code: "a", created_at: "2026-12-07T09:00:00Z" }, { code: "b", created_at: "2026-12-07T09:00:00Z" }]);
    expect(u.map((x) => [x.nazev, x.detail])).toEqual([["Chyba a", "2× v ten den"], ["Chyba b", "1× v ten den"]]);
  });

  it("audit: přeložené hodnoty; kontakt bez osobních údajů", () => {
    expect(popisAuditu({ entita: "crm_zajemce", akce: "faze", puvodni: { faze: "novy" }, nove: { faze: "zkusebni" } })).toEqual({ nazev: "Zájemce: změna fáze", zmeny: [{ pole: "Fáze", puvodni: "Nový zájemce", nove: "Zkušební období" }] });
    expect(popisAuditu({ entita: "crm_kontakt", akce: "zmenen", puvodni: null, nove: { pole: ["email"] } }).zmeny).toEqual([{ pole: "email", puvodni: "", nove: "změněno" }]);
    const u = udalostiAuditu([{ id: 1, at: "2026-12-01T10:00:00Z", kdoEmail: null, serviceId: "s", zajemceId: null, entita: "crm_zakaznik", entitaId: "s", akce: "vztah", puvodni: { vztah: "aktivni" }, nove: { vztah: "riziko" }, duvod: "Neplatí", vratitelne: true, vraciId: null }]);
    expect(u[0]).toMatchObject({ druh: "obchod", nazev: "CRM profil: změna vztahu", detail: "Obchodní vztah: Aktivní spolupráce → Riziko odchodu · důvod: Neplatí" });
  });
});

describe("CRM – uložené pohledy a oblíbené", () => {
  it("parsování je odolné vůči poškozenému úložišti", () => {
    expect(parsujPohledy("nesmysl")).toEqual([]);
    expect(parsujPohledy('[{"id":"a","nazev":"Dluží","parametry":{"pohled":"dluzici","x":1}},{"id":5}]')).toEqual([{ id: "a", nazev: "Dluží", parametry: { pohled: "dluzici" } }]);
    expect(parsujOblibene('["a",1,"b"]')).toEqual(["a", "b"]);
    expect(parsujOblibene("{")).toEqual([]);
  });

  it("ukládá jen parametry pohledu (ne náhled a stránku), stejný název přepíše", () => {
    expect(vyberParametry("servisy", { pohled: "dluzici", nahled: "x", strana: "2", q: "" })).toEqual({ pohled: "dluzici" });
    const a = pridejPohled([], { id: "1", nazev: "Dluží", parametry: { pohled: "dluzici" } });
    const b = pridejPohled(a, { id: "2", nazev: "dluží", parametry: { pohled: "dluzici", razeni: "cena" } });
    expect(b).toHaveLength(1);
    expect(b[0].id).toBe("2");
    expect(pridejPohled(b, { id: "3", nazev: "  ", parametry: {} })).toHaveLength(1);
  });

  it("aktivní pohled: shoda parametrů i sloupců", () => {
    const p = { id: "1", nazev: "x", parametry: { pohled: "dluzici" }, skryteSloupce: ["chyby", "clenu"] };
    expect(jeAktivniPohled(p, "servisy", { pohled: "dluzici", nahled: "abc" }, ["clenu", "chyby"])).toBe(true);
    expect(jeAktivniPohled(p, "servisy", { pohled: "dluzici" }, ["clenu"])).toBe(false);
    expect(jeAktivniPohled(p, "servisy", { pohled: "platici" }, ["clenu", "chyby"])).toBe(false);
  });

  it("oblíbené se přepínají", () => {
    expect(prepniOblibeny(["a"], "b")).toEqual(["a", "b"]);
    expect(prepniOblibeny(["a", "b"], "a")).toEqual(["b"]);
  });
});
