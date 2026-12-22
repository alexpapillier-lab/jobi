import { describe, expect, it } from "vitest";
import type { PlatbaServisu } from "../lib/platbyServisu";
import { cisla, odpovidaHledani, odpovidaPohledu, seradServisy, seskupChyby, seskupUkoly, sestavSouhrny, sestavUkoly, type Narok, type Servis, type Zdroje } from "./prehled";

const TED = new Date(2026, 11, 20, 12, 0);
const A = "aaaaaaaa-0000-4000-8000-000000000001";
const B = "bbbbbbbb-0000-4000-8000-000000000002";
const C = "cccccccc-0000-4000-8000-000000000003";
const pred = (dni: number) => new Date(TED.getTime() - dni * 86_400_000).toISOString();

const servis = (id: string, nazev: string, dalsi: Partial<Servis> = {}): Servis => ({ service_id: id, service_name: nazev, active: true, member_count: 3, ...dalsi });
const pristup = (id: string, valid_until: string | null = null): Narok => ({ service_id: id, module: "access", active: true, valid_until });
const platba = (id: string, dalsi: Partial<PlatbaServisu> = {}): PlatbaServisu => ({
  serviceId: id, nazev: "Servis", aktivniServis: true, cenaMesicne: 990, denPlatby: 10, aktivni: true, poznamka: null,
  maNastaveni: true, obdobi: "2026-12", zaplacenoAt: null, zaplacenoCastka: null, posledniObdobi: null, vs: null, nahlasenoAt: null, ...dalsi,
});
const zdroje = (z: Partial<Zdroje>): Zdroje => ({ servisy: [], naroky: [], platby: [], chyby: [], sms: null, fakturace: null, zakazky: null, ...z });
const jeden = (z: Partial<Zdroje>) => sestavSouhrny(zdroje(z), TED)[0];

describe("souhrn servisu – čtyři nezávislé stavy", () => {
  it("obchodní stav: platící, zkušební, bez tarifu, vypnutý", () => {
    expect(jeden({ servisy: [servis(A, "Alfa")], naroky: [pristup(A)], platby: [platba(A, { zaplacenoAt: "2026-12-09" })] })).toMatchObject({ obchod: "platici", obchodni: true, cenaMesicne: 990, platba: "zaplaceno" });
    expect(jeden({ servisy: [servis(A, "Alfa")], naroky: [pristup(A, "2026-12-24T00:00:00Z")] })).toMatchObject({ obchod: "zkusebni", zkusebniDo: "2026-12-24T00:00:00Z", cenaMesicne: null });
    expect(jeden({ servisy: [servis(A, "Alfa")], naroky: [pristup(A, "2026-12-01T00:00:00Z")] }).obchod).toBe("bez_tarifu");
    expect(jeden({ servisy: [servis(A, "Alfa", { active: false })], naroky: [pristup(A)], platby: [platba(A)] })).toMatchObject({ obchod: "vypnuty", obchodni: false });
  });

  it("interní a testovací servis se nepočítá mezi zákazníky, i když má platbu", () => {
    const s = jeden({ servisy: [servis(A, "Alfa")], naroky: [pristup(A)], platby: [platba(A)], fakturace: [{ serviceId: A, rezim: "testovaci" }] });
    expect(s).toMatchObject({ obchod: "testovaci", obchodni: false });
    expect(odpovidaPohledu(s, "zakaznici")).toBe(false);
    expect(odpovidaPohledu(s, "interni")).toBe(true);
    expect(odpovidaPohledu(s, "testovaci")).toBe(true);
  });

  it("pohled Testovací ukazuje jen testovací servisy (interní ne)", () => {
    const s = jeden({ servisy: [servis(A, "Alfa")], fakturace: [{ serviceId: A, rezim: "interni" }] });
    expect(odpovidaPohledu(s, "testovaci")).toBe(false);
    expect(odpovidaPohledu(s, "interni")).toBe(true);
  });

  it("interní servis je vidět i v první záložce Zákazníci, ale nepočítá se mezi obchodní", () => {
    const s = jeden({ servisy: [servis(A, "Alfa")], fakturace: [{ serviceId: A, rezim: "interni" }] });
    expect(s).toMatchObject({ obchod: "interni", obchodni: false });
    expect(odpovidaPohledu(s, "zakaznici")).toBe(true);
  });

  it("platba je nezávislá na obchodním stavu: po splatnosti, k zaplacení, k ověření", () => {
    expect(jeden({ servisy: [servis(A, "Alfa")], platby: [platba(A)] })).toMatchObject({ obchod: "platici", platba: "po_splatnosti", dniPoSplatnosti: 10 });
    expect(jeden({ servisy: [servis(A, "Alfa")], platby: [platba(A, { denPlatby: 19 })] }).platba).toBe("splatne");
    expect(jeden({ servisy: [servis(A, "Alfa")], platby: [platba(A, { nahlasenoAt: pred(1) })] }).platbaOverit).toBe(true);
  });

  it("aktivita: bez dat je neznámá, ne nulová", () => {
    expect(jeden({ servisy: [servis(A, "Alfa")] })).toMatchObject({ zakazky30: null, zakazkyPred30: null, aktivita: "neznama" });
  });

  it("aktivita: aktivní, klesající a bez aktivity podle zakázek za 30 a předchozích 30 dní", () => {
    const radky = [
      ...Array.from({ length: 6 }, (_, i) => ({ service_id: A, created_at: pred(i + 1) })),
      ...Array.from({ length: 2 }, (_, i) => ({ service_id: B, created_at: pred(i + 2) })),
      ...Array.from({ length: 10 }, (_, i) => ({ service_id: B, created_at: pred(35 + i) })),
    ];
    const [a, b, c] = sestavSouhrny(zdroje({ servisy: [servis(A, "Alfa"), servis(B, "Beta"), servis(C, "Gama")], zakazky: { radky, dni: 60, uplne: true } }), TED);
    expect(a).toMatchObject({ zakazky30: 6, zakazkyPred30: 0, aktivita: "aktivni", posledniZakazka: pred(1) });
    expect(b).toMatchObject({ zakazky30: 2, zakazkyPred30: 10, aktivita: "klesa" });
    expect(c).toMatchObject({ zakazky30: 0, aktivita: "neaktivni", posledniZakazka: null });
    expect(odpovidaPohledu(b, "neaktivni")).toBe(true);
  });

  it("technický stav: chyby za 24 h na servis; chybějící fakturační údaje jen u platících", () => {
    const s = jeden({
      servisy: [servis(A, "Alfa")], platby: [platba(A, { zaplacenoAt: "2026-12-09" })],
      chyby: [{ service_id: A, service_name: "Alfa", code: "x", created_at: pred(0.5) }, { service_id: A, service_name: "Alfa", code: "x", created_at: pred(3) }],
      fakturace: [{ serviceId: A, rezim: "standard", firma: { ulice: "U 1", mesto: "Praha", ico: null, email: "a@b.cz" } }],
    });
    expect(s.chyb24h).toBe(1);
    expect(s.chybiFakturacni).toEqual(["IČO"]);
  });

  it("hledání a řazení", () => {
    const seznam = sestavSouhrny(zdroje({ servisy: [servis(A, "Žlutý kůň"), servis(B, "Alfa")], platby: [platba(A, { cenaMesicne: 500 }), platba(B, { cenaMesicne: 1500 })] }), TED);
    expect(odpovidaHledani(seznam[0], "zluty kun")).toBe(true);
    expect(odpovidaHledani(seznam[0], "AAAAAAAA")).toBe(true);
    expect(odpovidaHledani(seznam[0], "modry")).toBe(false);
    expect(seradServisy(seznam, { sloupec: "nazev", sestupne: false }).map((s) => s.nazev)).toEqual(["Alfa", "Žlutý kůň"]);
    expect(seradServisy(seznam, { sloupec: "cena", sestupne: true }).map((s) => s.cenaMesicne)).toEqual([1500, 500]);
  });

  it("zakladatel: e-mail a datum založení jdou do souhrnu, hledání i řazení", () => {
    const seznam = sestavSouhrny(zdroje({ servisy: [
      servis(A, "Alfa", { owner_email: "Zdenek@Priklad.cz", created_at: pred(3) }),
      servis(B, "Beta", { owner_email: "anna@priklad.cz", created_at: pred(30) }),
      servis(C, "Gama"),
    ] }), TED);
    const alfa = seznam.find((s) => s.id === A)!;
    expect(alfa.vlastnikEmail).toBe("Zdenek@Priklad.cz");
    expect(alfa.zalozeno).toBe(pred(3));
    expect(seznam.find((s) => s.id === C)).toMatchObject({ vlastnikEmail: null, zalozeno: null });
    expect(odpovidaHledani(alfa, "zdenek@")).toBe(true);
    expect(odpovidaHledani(alfa, "anna@")).toBe(false);
    expect(seradServisy(seznam, { sloupec: "vlastnik", sestupne: false }).map((s) => s.nazev)).toEqual(["Gama", "Beta", "Alfa"]);
    expect(seradServisy(seznam, { sloupec: "zalozeno", sestupne: true }).map((s) => s.nazev)).toEqual(["Alfa", "Beta", "Gama"]);
  });
});

describe("k vyřízení", () => {
  const servisy = [servis(A, "Alfa"), servis(B, "Beta")];
  const ukolyZ = (z: Partial<Zdroje>) => { const zd = zdroje(z); return sestavUkoly(zd, sestavSouhrny(zd, TED), TED); };

  it("řadí problémy před upozornění a míří na správnou obrazovku", () => {
    const ukoly = ukolyZ({
      servisy,
      naroky: [pristup(A), pristup(B, "2026-12-22T12:00:00Z")],
      platby: [platba(A)],
      chyby: [
        { service_id: A, service_name: "Alfa", code: "ui.neco", created_at: pred(0.2) },
        { service_id: A, service_name: "Alfa", code: "ui.neco", created_at: pred(0.1) },
        { service_id: null, service_name: null, code: "stare", created_at: pred(9) },
      ],
      sms: { kolize: [], neprirazene: [{}, {}] },
    });
    expect(ukoly.map((u) => u.klic)).toEqual([`platba:${A}`, `zkusebni:${B}`, "sms:zadrzene", "chyba:ui.neco"]);
    expect(ukoly[0]).toMatchObject({ text: "Alfa je po splatnosti", stari: "10 dní", servis: A, cil: { sekce: "penize", cast: "platby" } });
    expect(ukoly[1].cil).toEqual({ sekce: "servisy", servis: B, zalozka: "moduly" });
    expect(ukoly[2].text).toBe("2 zadržené zprávy čekají na rozhodnutí");
    expect(ukoly[3]).toMatchObject({ text: "ui.neco · 2×", detail: "Alfa", servis: A });
  });

  it("skupiny: kritické první, počty, finanční dopad a dotčené servisy", () => {
    const ukoly = ukolyZ({
      servisy, naroky: [pristup(A), pristup(B, "2026-12-22T12:00:00Z")], platby: [platba(A)],
      chyby: [{ service_id: A, service_name: "Alfa", code: "edge.sms_send_failed", created_at: pred(0.2) }],
      sms: { kolize: [], neprirazene: [{}] },
    });
    const g = seskupUkoly(ukoly);
    expect(g.map((x) => x.id)).toEqual(["po_splatnosti", "technicke", "zkusebni", "sms"]);
    expect(g[0]).toMatchObject({ ton: "problem", castka: 990, servisu: 1 });
    expect(g[1]).toMatchObject({ ton: "problem", castka: null });
  });

  it("nahlášené zaplacení je úkol k ověření, ne dluh", () => {
    const ukoly = ukolyZ({ servisy, platby: [platba(A, { nahlasenoAt: pred(2) })] });
    expect(ukoly).toHaveLength(1);
    expect(ukoly[0]).toMatchObject({ klic: `overit:${A}`, ton: "pozor", stari: "2 dní", akce: "Zapsat platbu" });
  });

  it("nic nehlásí u vypnutého servisu ani u zaplacené platby", () => {
    expect(ukolyZ({ servisy: [servis(A, "Alfa", { active: false })], naroky: [pristup(A, "2026-12-22T12:00:00Z")], platby: [platba(A)] })).toEqual([]);
    expect(ukolyZ({ servisy, naroky: [pristup(A)], platby: [platba(A, { zaplacenoAt: "2026-12-10" })] })).toEqual([]);
  });

  it("stejné chyby seskupí a vážné označí", () => {
    const sk = seskupChyby([
      { service_id: A, service_name: "Alfa", code: "edge.sms", created_at: pred(0.3), app_version: "2.1" },
      { service_id: B, service_name: "Beta", code: "edge.sms", created_at: pred(0.1), app_version: "2.2" },
      { service_id: A, service_name: "Alfa", code: "ui.x", created_at: pred(0.2) },
    ], TED);
    expect(sk[0]).toMatchObject({ kod: "edge.sms", pocet: 2, servisu: 2, servis: null, vazna: true, verze: ["2.1", "2.2"], posledni: pred(0.1) });
    expect(sk[1]).toMatchObject({ kod: "ui.x", pocet: 1, servisu: 1, servis: A, vazna: false });
  });
});

describe("čísla přehledu", () => {
  it("MRR a přijaté platby jen za zákazníky; výsledek bez nákladů není číslo", () => {
    const z = zdroje({
      servisy: [servis(A, "Alfa"), servis(B, "Beta"), servis(C, "Test")],
      platby: [platba(A, { zaplacenoAt: "2026-12-10", zaplacenoCastka: 990 }), platba(B, { cenaMesicne: 500 }), platba(C, { cenaMesicne: 9999, zaplacenoAt: "2026-12-10", zaplacenoCastka: 9999 })],
      fakturace: [{ serviceId: C, rezim: "interni" }],
    });
    expect(cisla(z, sestavSouhrny(z, TED), false)).toEqual({ mrr: 1490, platicich: 2, zkusebnich: 0, prijato: 990, ocekavano: 1490, vysledek: null });
  });

  it("testovací servis bez tarifu se nepočítá do zákazníků ani přijatých plateb", () => {
    const z = zdroje({
      servisy: [servis(A, "Alfa"), servis(C, "Servis kol")],
      platby: [platba(A, { zaplacenoAt: "2026-12-10", zaplacenoCastka: 990 }), platba(C, { cenaMesicne: 500, zaplacenoAt: "2026-12-10", zaplacenoCastka: 500 })],
      fakturace: [{ serviceId: C, rezim: "testovaci" }],
    });
    expect(cisla(z, sestavSouhrny(z, TED), false)).toMatchObject({ mrr: 990, platicich: 1, prijato: 990 });
  });

  it("když se platby nenačtou, čísla jsou nedostupná, ne nulová", () => {
    const z = zdroje({ servisy: [servis(A, "Alfa")] });
    expect(cisla(z, sestavSouhrny(z, TED), true)).toMatchObject({ mrr: null, platicich: null, prijato: null });
  });
});
