import { describe, it, expect } from "vitest";
import { dokladSouhlasu, druhyKZaskrtnuti, jeRecenzePredvyplnena, platneSouhlasy, predemZaskrtnuteDruhy, sPredvyplnenymiSouhlasy, servisniPredemZaskrtnout, souhlasyKZapisu, souhlasyPredvyplnit, zneniPredvyplnene, zneniRecenzePredvyplnene, type SouhlasyDraftu } from "./souhlasyPriPrijmu";
import { zneniSouhlasu } from "../../supabase/functions/_shared/smsSouhlas";

const at = "2026-11-01T10:00:00Z";

describe("dříve udělené souhlasy při příjmu", () => {
  it("výchozí stav: vypnuto", () => {
    expect(souhlasyPredvyplnit(null)).toBe(false);
    expect(souhlasyPredvyplnit({})).toBe(false);
    expect(souhlasyPredvyplnit({ souhlasyPriPrijmuZaskrtnute: "true" })).toBe(false);
    expect(souhlasyPredvyplnit({ souhlasyPriPrijmuZaskrtnute: true })).toBe(true);
  });

  it("nový zákazník bez záznamu: nic", () => {
    expect(platneSouhlasy({ aktualni: {}, historie: [] })).toEqual({});
    expect(platneSouhlasy(null)).toEqual({});
  });

  it("jen platné udělené souhlasy, poslední událost rozhoduje", () => {
    expect(platneSouhlasy({ aktualni: {
      servisni: { udelen: true, at },
      recenze: { udelen: false, at },
      marketing: { udelen: true, at },
    } })).toEqual({ servisni: at, marketing: at });
  });

  it("STOP / odvolané servisní SMS ruší i recenze a marketing", () => {
    expect(platneSouhlasy({ aktualni: {
      servisni: { udelen: false, at, zpusob: "sms_stop" },
      recenze: { udelen: true, at },
      marketing: { udelen: true, at },
    } })).toEqual({});
  });
});

describe("předem zaškrtnutý souhlas se servisními SMS", () => {
  it("výchozí stav: nic předem zaškrtnuté", () => {
    expect(servisniPredemZaskrtnout(null)).toBe(false);
    expect(servisniPredemZaskrtnout({ souhlasServisniPriPrijmuPredem: "true" })).toBe(false);
    expect(predemZaskrtnuteDruhy(null)).toEqual([]);
    expect(predemZaskrtnuteDruhy({})).toEqual([]);
    // Starší přepínač „dříve udělené souhlasy“ nic nového nezaškrtává.
    expect(predemZaskrtnuteDruhy({ souhlasyPriPrijmuZaskrtnute: true })).toEqual([]);
  });

  it("se zapnutým nastavením jen servisní", () => {
    expect(servisniPredemZaskrtnout({ souhlasServisniPriPrijmuPredem: true })).toBe(true);
    expect(predemZaskrtnuteDruhy({ souhlasServisniPriPrijmuPredem: true })).toEqual(["servisni"]);
  });

  it("zakázka z webové objednávky: hodnocení se nepředvyplní, servisní ano", () => {
    const c = { souhlasServisniPriPrijmuPredem: true, souhlasRecenzePriPrijmuPredem: true };
    expect(predemZaskrtnuteDruhy(c, {}, true)).toEqual(["servisni"]);
    expect(predemZaskrtnuteDruhy(c, {}, false)).toEqual(["servisni", "recenze"]);
  });

  it("bez nastavení recenzí se hodnocení nepředvyplní", () => {
    expect(predemZaskrtnuteDruhy({ souhlasServisniPriPrijmuPredem: true })).not.toContain("recenze");
  });

  it("s nastavením recenzí i hodnocení, marketing nikdy ani s cizími klíči v configu", () => {
    expect(predemZaskrtnuteDruhy({ souhlasRecenzePriPrijmuPredem: true })).toEqual(["recenze"]);
    const config = {
      souhlasServisniPriPrijmuPredem: true,
      souhlasyPriPrijmuZaskrtnute: true,
      souhlasRecenzePriPrijmuPredem: true,
      souhlasMarketingPriPrijmuPredem: true,
      marketing: true,
    };
    const druhy = predemZaskrtnuteDruhy(config);
    expect(druhy).not.toContain("marketing");
    expect(druhy).toEqual(["servisni", "recenze"]);
  });

  it("platný servisní souhlas se znovu nepředvyplňuje", () => {
    expect(predemZaskrtnuteDruhy({ souhlasServisniPriPrijmuPredem: true }, { servisni: at })).toEqual([]);
  });
});

describe("tlačítko Zákazník souhlasí se vším", () => {
  it("zaškrtne všechny druhy bez platného souhlasu", () => {
    expect(druhyKZaskrtnuti({}, undefined)).toEqual(["servisni", "recenze", "marketing"]);
    expect(druhyKZaskrtnuti({ servisni: at }, {})).toEqual(["recenze", "marketing"]);
    expect(druhyKZaskrtnuti({}, { servisni: "x" })).toEqual(["recenze", "marketing"]);
  });

  it("když je vše zaškrtnuté nebo platné, nic (tlačítko se skryje)", () => {
    expect(druhyKZaskrtnuti({ servisni: at }, { recenze: "x", marketing: "y" })).toEqual([]);
  });
});

describe("předvyplnění v konceptu a zápis do evidence", () => {
  const zneni = (d: string) => `znění ${d}`;
  const prazdny: SouhlasyDraftu = {};

  it("předvyplní servisní a uloží se", () => {
    const d = sPredvyplnenymiSouhlasy(prazdny, predemZaskrtnuteDruhy({ souhlasServisniPriPrijmuPredem: true }), zneni);
    expect(d.smsSouhlasy).toEqual({ servisni: "znění servisni" });
    expect(souhlasyKZapisu(d.smsSouhlasy)).toEqual([["servisni", "znění servisni"]]);
  });

  it("předem zaškrtnutý a pak odškrtnutý servisní se neuloží a znovu nezaškrtne", () => {
    const d = sPredvyplnenymiSouhlasy(prazdny, ["servisni"], zneni);
    const odskrtnuto = { ...d, smsSouhlasy: {} };
    const znovu = sPredvyplnenymiSouhlasy(odskrtnuto, ["servisni"], zneni);
    expect(znovu.smsSouhlasy).toEqual({});
    expect(souhlasyKZapisu(znovu.smsSouhlasy)).toEqual([]);
  });

  it("bez nastavení nic", () => {
    const d = sPredvyplnenymiSouhlasy(prazdny, predemZaskrtnuteDruhy({}), zneni);
    expect(d.smsSouhlasy).toBeUndefined();
    expect(souhlasyKZapisu(d.smsSouhlasy)).toEqual([]);
  });

  it("marketing nepředvyplní, ani kdyby ho dostal", () => {
    const d = sPredvyplnenymiSouhlasy(prazdny, ["marketing"], zneni);
    expect(d.smsSouhlasy).toBeUndefined();
    const d2 = sPredvyplnenymiSouhlasy(prazdny, ["recenze", "marketing"], zneni);
    expect(d2.smsSouhlasy).toEqual({ recenze: "znění recenze" });
  });

  it("předvyplněné hodnocení se zapíše jako neodmítnutí, ne jako souhlas", () => {
    const d = sPredvyplnenymiSouhlasy(prazdny, ["servisni", "recenze"], (x) => zneniPredvyplnene(x, "Servis X"));
    expect(d.smsSouhlasy?.servisni).toBe(zneniSouhlasu("servisni", "Servis X"));
    expect(d.smsSouhlasy?.recenze).toBe(zneniRecenzePredvyplnene("Servis X"));
    expect(d.smsSouhlasy?.recenze).not.toMatch(/^Souhlasím/);
    expect(jeRecenzePredvyplnena(d.smsSouhlasy?.recenze)).toBe(true);
    expect(dokladSouhlasu("recenze", d.smsSouhlasy!.recenze!, "t1")).toMatchObject({ ticket_id: "t1", predvyplneno: true });
    // Aktivně zaškrtnutý souhlas má běžné znění a běžný doklad.
    expect(jeRecenzePredvyplnena(zneniSouhlasu("recenze", "Servis X"))).toBe(false);
    expect(dokladSouhlasu("recenze", zneniSouhlasu("recenze", "Servis X"), "t1")).toEqual({ ticket_id: "t1" });
    expect(dokladSouhlasu("servisni", zneniSouhlasu("servisni", "Servis X"), "t1")).toEqual({ ticket_id: "t1" });
  });

  it("znění se ukládá přesně, jak bylo zobrazené", () => {
    expect(souhlasyKZapisu({ marketing: "M", servisni: "S", recenze: "" })).toEqual([["servisni", "S"], ["marketing", "M"]]);
  });
});
