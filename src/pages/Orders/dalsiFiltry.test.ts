import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  B2B_ANO,
  B2B_NE,
  NIC,
  PRAZDNY_KONTEXT,
  VYCHOZI_FILTRY,
  cekaNaDil,
  filtryProServer,
  hraniceStari,
  type KontextFiltru,
  jeNejakyFiltr,
  jeZakazkaB2b,
  normalizujDostupneFiltry,
  odpovidaFiltrum,
  platneVybrane,
  type ZakazkaProFiltr,
} from "./dalsiFiltry";
import { mapSupabaseTicketToTicketEx } from "./mapovani";
import { SLOUPCE_SEZNAMU } from "../../lib/sloupceZakazky";

/** Společné případy druhu předání (vitest + SQL test pravidel firem). */
const pripady = JSON.parse(readFileSync(resolve(__dirname, "../../../supabase/tests/firmy_pravidla_pripady.json"), "utf8")) as {
  predani: { text: string; ocekavano: "osobne" | "posta" | "kuryr" }[];
};
const migrace = readFileSync(resolve(__dirname, "../../../supabase/migrations/20270124110000_zakazky_dalsi_filtry.sql"), "utf8");

const ZADNE_B2B: KontextFiltru = PRAZDNY_KONTEXT;
const sB2b = (ids: string[]): KontextFiltru => ({ ...PRAZDNY_KONTEXT, b2bZakaznici: new Set(ids) });
const z = (cast: Partial<ZakazkaProFiltr>): ZakazkaProFiltr => ({ ...cast });

describe("další filtry – předvolby", () => {
  it("dostupné filtry: jen známé klíče v pevném pořadí", () => {
    expect(normalizujDostupneFiltry(["b2b", "prevzeti", "neznamy", 3, "odevzdani"])).toEqual(["prevzeti", "odevzdani", "b2b"]);
    expect(normalizujDostupneFiltry([])).toEqual([]);
  });

  it("kdo předvolbu nemá, dostane malou výchozí sadu: převzetí a odevzdání", () => {
    expect(VYCHOZI_FILTRY).toEqual(["prevzeti", "odevzdani"]);
    expect(normalizujDostupneFiltry(undefined)).toEqual(["prevzeti", "odevzdani"]);
    expect(normalizujDostupneFiltry(null)).toEqual(["prevzeti", "odevzdani"]);
    expect(normalizujDostupneFiltry("prevzeti")).toEqual(["prevzeti", "odevzdani"]);
  });

  it("vybrané: jen zapnuté filtry a platné hodnoty", () => {
    expect(platneVybrane({ prevzeti: "posta", odevzdani: "kuryr", technik: "u1" }, ["prevzeti", "technik"])).toEqual({ prevzeti: "posta", technik: "u1" });
    expect(platneVybrane({ prevzeti: "letadlem", b2b: "mozna", firma: "", stari: "5", zaruka: "x" }, ["prevzeti", "b2b", "firma", "stari", "zaruka"])).toEqual({});
    expect(jeNejakyFiltr({})).toBe(false);
    expect(filtryProServer({}, PRAZDNY_KONTEXT)).toBeNull();
    expect(filtryProServer({ prevzeti: "posta", firma: NIC }, PRAZDNY_KONTEXT)).toEqual({ prevzeti: "posta", firma: NIC });
  });

  it("server dostane stáří jako hranici a čeká na díl se seznamem stavů", () => {
    const ted = new Date(2026, 11, 11, 15, 30);
    const k = { ...PRAZDNY_KONTEXT, ted, stavyCekaNaDil: new Set(["objednano", "ceka_dil"]) };
    expect(filtryProServer({ stari: "7", cekaNaDil: "ano" }, k)).toEqual({
      stariPred: new Date(2026, 11, 5).toISOString(),
      cekaNaDil: "ano",
      cekaNaDilStavy: ["ceka_dil", "objednano"],
    });
  });
});

describe("převzetí a odevzdání – stejné rozpoznání jako přiřazení firem", () => {
  for (const p of pripady.predani) {
    it(`převzetí „${p.text}“ → ${p.ocekavano}`, () => {
      const t = z({ handoffMethod: p.text });
      expect(odpovidaFiltrum(t, { prevzeti: p.ocekavano }, ZADNE_B2B)).toBe(true);
      for (const jiny of ["osobne", "posta", "kuryr"].filter((d) => d !== p.ocekavano)) {
        expect(odpovidaFiltrum(t, { prevzeti: jiny }, ZADNE_B2B)).toBe(false);
      }
    });
  }

  it("odevzdání se řídí handback_method, ne převzetím", () => {
    const t = z({ handoffMethod: "Osobně", handbackMethod: "Poštou – DPD" });
    expect(odpovidaFiltrum(t, { prevzeti: "osobne", odevzdani: "posta" }, ZADNE_B2B)).toBe(true);
    expect(odpovidaFiltrum(t, { odevzdani: "osobne" }, ZADNE_B2B)).toBe(false);
  });

  it("nevyplněný způsob = osobně (jako automatizace i pravidla firem)", () => {
    expect(odpovidaFiltrum(z({}), { prevzeti: "osobne", odevzdani: "osobne" }, ZADNE_B2B)).toBe(true);
    expect(odpovidaFiltrum(z({ handbackMethod: "" }), { odevzdani: "posta" }, ZADNE_B2B)).toBe(false);
  });

  it("kurýr", () => {
    expect(odpovidaFiltrum(z({ handoffMethod: "Kurýrem po Praze" }), { prevzeti: "kuryr" }, ZADNE_B2B)).toBe(true);
    // Zásilka přepravcem se svozem kurýrem je pořád pošta.
    expect(odpovidaFiltrum(z({ handoffMethod: "Poštou – DPD – svoz kurýrem" }), { prevzeti: "posta" }, ZADNE_B2B)).toBe(true);
  });
});

describe("technik, typ zařízení, firma, B2B", () => {
  it("technik: konkrétní člověk i nepřiděleno", () => {
    expect(odpovidaFiltrum(z({ assignedTo: "u1" }), { technik: "u1" }, ZADNE_B2B)).toBe(true);
    expect(odpovidaFiltrum(z({ assignedTo: "u2" }), { technik: "u1" }, ZADNE_B2B)).toBe(false);
    expect(odpovidaFiltrum(z({ assignedTo: null }), { technik: NIC }, ZADNE_B2B)).toBe(true);
    expect(odpovidaFiltrum(z({ assignedTo: "u1" }), { technik: NIC }, ZADNE_B2B)).toBe(false);
  });

  it("typ zařízení: konkrétní typ i bez typu", () => {
    expect(odpovidaFiltrum(z({ deviceType: "kolo" }), { typZarizeni: "kolo" }, ZADNE_B2B)).toBe(true);
    expect(odpovidaFiltrum(z({ deviceType: "telefon" }), { typZarizeni: "kolo" }, ZADNE_B2B)).toBe(false);
    expect(odpovidaFiltrum(z({ deviceType: null }), { typZarizeni: NIC }, ZADNE_B2B)).toBe(true);
    expect(odpovidaFiltrum(z({ deviceType: "" }), { typZarizeni: NIC }, ZADNE_B2B)).toBe(true);
  });

  it("firma: další firma i hlavní (bez firmy na zakázce)", () => {
    expect(odpovidaFiltrum(z({ firmaId: "f1" }), { firma: "f1" }, ZADNE_B2B)).toBe(true);
    expect(odpovidaFiltrum(z({ firmaId: null }), { firma: NIC }, ZADNE_B2B)).toBe(true);
    expect(odpovidaFiltrum(z({ firmaId: "f1" }), { firma: NIC }, ZADNE_B2B)).toBe(false);
  });

  it("B2B: podle jména či firmy na zakázce nebo podle karty zákazníka", () => {
    const karty = sB2b(["k-b2b"]);
    const zadne = new Set<string>();
    expect(jeZakazkaB2b(z({ customerName: "Velkoodběr (B2B)" }), zadne)).toBe(true);
    expect(jeZakazkaB2b(z({ customerName: "Jan Novák", customerCompany: "Ukázka B2B s.r.o." }), zadne)).toBe(true);
    expect(jeZakazkaB2b(z({ customerName: "Jan Novák", customerId: "k-b2b" }), karty.b2bZakaznici)).toBe(true);
    expect(jeZakazkaB2b(z({ customerName: "Jan Novák", customerId: "k-jiny" }), karty.b2bZakaznici)).toBe(false);
    // „B2B“ musí být samostatné slovo.
    expect(jeZakazkaB2b(z({ customerName: "AB2BC" }), zadne)).toBe(false);
    expect(odpovidaFiltrum(z({ customerId: "k-b2b" }), { b2b: B2B_ANO }, karty)).toBe(true);
    expect(odpovidaFiltrum(z({ customerId: "k-b2b" }), { b2b: B2B_NE }, karty)).toBe(false);
    expect(odpovidaFiltrum(z({ customerName: "Jan Novák" }), { b2b: B2B_NE }, karty)).toBe(true);
  });

  it("víc filtrů najednou = všechny musí platit", () => {
    const t = z({ handoffMethod: "Poštou", assignedTo: "u1", firmaId: "f1" });
    expect(odpovidaFiltrum(t, { prevzeti: "posta", technik: "u1", firma: "f1" }, ZADNE_B2B)).toBe(true);
    expect(odpovidaFiltrum(t, { prevzeti: "posta", technik: "u2" }, ZADNE_B2B)).toBe(false);
  });
});

describe("stáří, záruka, faktura, čeká na díl", () => {
  const ted = new Date(2026, 11, 11, 15, 30);
  const k: KontextFiltru = {
    ...PRAZDNY_KONTEXT,
    ted,
    vyfakturovane: new Set(["t-fakt"]),
    dilNaCeste: new Set(["t-dil"]),
    stavyCekaNaDil: new Set(["ceka_dil"]),
  };

  it("stáří kalendářně: přijatá před 7 dny v jakoukoli hodinu je starší než 7 dní", () => {
    expect(hraniceStari(ted, 7)).toEqual(new Date(2026, 11, 5));
    expect(odpovidaFiltrum(z({ createdAt: new Date(2026, 11, 4, 23, 59).toISOString() }), { stari: "7" }, k)).toBe(true);
    expect(odpovidaFiltrum(z({ createdAt: new Date(2026, 11, 5, 0, 1).toISOString() }), { stari: "7" }, k)).toBe(false);
    expect(odpovidaFiltrum(z({ createdAt: new Date(2026, 10, 1).toISOString() }), { stari: "30" }, k)).toBe(true);
    expect(odpovidaFiltrum(z({ createdAt: null }), { stari: "7" }, k)).toBe(false);
  });

  it("záruka: zaškrtnutá záruka při příjmu = záruční, jinak pozáruční", () => {
    expect(odpovidaFiltrum(z({ warrantyClaim: true }), { zaruka: "ano" }, k)).toBe(true);
    expect(odpovidaFiltrum(z({ warrantyClaim: false }), { zaruka: "ano" }, k)).toBe(false);
    expect(odpovidaFiltrum(z({ warrantyClaim: null }), { zaruka: "ne" }, k)).toBe(true);
  });

  it("faktura: jen aktivní faktura, ne záloha", () => {
    expect(odpovidaFiltrum(z({ id: "t-fakt" }), { faktura: "ano" }, k)).toBe(true);
    expect(odpovidaFiltrum(z({ id: "t-jina" }), { faktura: "ano" }, k)).toBe(false);
    expect(odpovidaFiltrum(z({ id: "t-jina" }), { faktura: "ne" }, k)).toBe(true);
  });

  it("čeká na díl: stav typu Čeká na díl nebo díl na cestě (jako Dnes)", () => {
    expect(cekaNaDil(z({ id: "t1", status: "ceka_dil" }), k)).toBe(true);
    expect(cekaNaDil(z({ id: "t-dil", status: "oprava" }), k)).toBe(true);
    expect(cekaNaDil(z({ id: "t1", status: "oprava" }), k)).toBe(false);
    expect(odpovidaFiltrum(z({ id: "t1", status: "oprava" }), { cekaNaDil: "ne" }, k)).toBe(true);
    expect(odpovidaFiltrum(z({ id: "t-dil", status: "oprava" }), { cekaNaDil: "ne" }, k)).toBe(false);
  });
});

describe("napojení na seznam", () => {
  it("zakázka ze seznamu (SLOUPCE_SEZNAMU) nese všechna pole pro filtry", () => {
    const sloupce = SLOUPCE_SEZNAMU.split(",");
    for (const c of ["handoff_method", "handback_method", "assigned_to", "device_type", "firma_id", "customer_id", "customer_name", "customer_company", "warranty_claim", "created_at", "status"]) {
      expect(sloupce, c).toContain(c);
    }
    const t = mapSupabaseTicketToTicketEx({
      id: "t1", status: "received", title: "", notes: "", created_at: "2026-12-01T10:00:00Z",
      handoff_method: "Poštou – PPL", handback_method: "Kurýrem", assigned_to: "u1", device_type: "kolo",
      firma_id: "f1", customer_id: "k1", customer_name: "Jan Novák", customer_company: "Ukázka B2B s.r.o.",
    } as any);
    expect(odpovidaFiltrum(t, { prevzeti: "posta", odevzdani: "kuryr", technik: "u1", typZarizeni: "kolo", firma: "f1", b2b: B2B_ANO }, ZADNE_B2B)).toBe(true);
  });

  it("SQL kopie používá sdílené funkce druh_predani a zakaznik_je_b2b a stejné klíče", () => {
    expect(migrace).toContain("public.druh_predani(t.handoff_method)");
    expect(migrace).toContain("public.druh_predani(t.handback_method)");
    expect(migrace).toContain("public.zakaznik_je_b2b(c.b2b, c.name, c.company)");
    for (const k of ["prevzeti", "odevzdani", "technik", "typZarizeni", "firma", "b2b", "stariPred", "zaruka", "faktura", "cekaNaDil"]) expect(migrace).toContain(`p ? '${k}'`);
    expect(migrace).toContain("public.invoice_tickets it where it.ticket_id = t.id and it.aktivni");
    expect(migrace).toContain("o.status in ('draft', 'ordered') and i.received_qty < i.qty");
    expect(migrace).toContain(`'${NIC}'`);
  });
});
