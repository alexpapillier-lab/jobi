import { describe, expect, it } from "vitest";
import { naplanuj, popisPlanu, popisPreskoceneho, pouziteObory, TEXTY_OBORU } from "./oborPridat";
import { VOLBY_OBORU, VSECHNY_CASTI } from "../../supabase/functions/_shared/obory";

describe("náhled přidání oboru", () => {
  const stav = {
    otisk: "x",
    klicoveStavu: ["received", "diagnosis", "repair", "ready", "completed", "cancelled"],
    config: {
      typyUkonu: ["Diagnostika"],
      typyZarizeni: [{ id: "kolo", nazev: "Moje kolo", pole: [{ id: "typ_kola", nazev: "Druh", typ: "text", viditelnost: { portal: false, zakazkovyList: true, protokol: true } }] }],
      obory: [{ obor: "elektronika", verze: 1, pouzito: "2026-12-01T00:00:00Z", casti: [] }],
    } as Record<string, unknown>,
  };

  it("zná všechny názvy a popisy oborů pro překlad", () => {
    expect(TEXTY_OBORU).toEqual(VOLBY_OBORU.flatMap((o) => [o.nazev, o.popis]));
  });

  it("vypíše, co zůstalo beze změny, stejně jako společná funkce", () => {
    const { preskoceno } = naplanuj(stav, ["kola"], VSECHNY_CASTI);
    expect(preskoceno.length).toBeGreaterThan(0);
    expect(preskoceno.map(popisPreskoceneho)).toEqual(preskoceno);
  });

  it("popíše jen to, co přibude", () => {
    const plan = naplanuj(stav, ["kola"], VSECHNY_CASTI);
    const popis = popisPlanu(plan, stav.config);
    const typy = popis.find((p) => p.cast.startsWith("Typy zařízení"))!;
    expect(typy.polozky.some((x) => x.startsWith("Moje kolo: nová pole"))).toBe(true);
    expect(typy.polozky.some((x) => x.startsWith("Elektrokolo"))).toBe(true);
    expect(popis.find((p) => p.cast === "Stavy zakázek")!.polozky).toEqual(["Čeká na schválení", "Čeká na díl"]);
    expect(popis.find((p) => p.cast.startsWith("Návrhy úkonů"))!.polozky).not.toContain("Diagnostika");
    expect(popis.find((p) => p.cast === "Kontroly po opravě")!.polozky).toEqual(["Kolo", "Elektrokolo"]);
  });

  it("vybraná část jen ona", () => {
    const plan = naplanuj(stav, ["kola"], ["typyUkonu"]);
    expect(popisPlanu(plan, stav.config).map((p) => p.cast)).toEqual(["Návrhy úkonů (bez cen)"]);
  });

  it("použité obory s verzí", () => {
    expect(pouziteObory(stav.config)).toEqual([{ obor: "elektronika", nazev: "Elektronika a IT", verze: 1, novejsi: false, pouzito: "2026-12-01T00:00:00Z" }]);
    expect(pouziteObory({ obory: [{ obor: "kola", verze: 0, pouzito: "x" }] })[0].novejsi).toBe(true);
  });
});
