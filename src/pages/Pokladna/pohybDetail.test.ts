import { describe, expect, it } from "vitest";
import type { PohybPokladny } from "../../lib/pokladna";
import { lzeStornovat, lzeVratit, textDruhu } from "./pohybDetail";

function pohyb(x: Partial<PohybPokladny> & { id: string }): PohybPokladny {
  return {
    pokladnaId: "k", smer: "prijem", castka: 100, zpusob: "cash", druh: "prijem", puvodniDruh: null, vracenoZId: null,
    eetEvidovat: null, kategorie: null, popis: null, ticketId: null, invoiceId: null, zaokrouhleni: 0, prevodId: null,
    stornoId: null, uzaverkaId: null, createdAt: "2026-12-11T10:00:00Z", createdBy: null, casPlatby: null, poznamka: null, poznamkaAt: null, poznamkaBy: null, ...x,
  };
}

describe("detail platby v pokladně", () => {
  it("druh storna a vratky uvádí i původní druh", () => {
    expect(textDruhu(pohyb({ id: "s", druh: "storno", puvodniDruh: "prijem" }))).toBe("Storno · Příjem");
    expect(textDruhu(pohyb({ id: "p" }))).toBe("Příjem");
  });

  it("stornovat nejde storno, rozdíl ani už stornovanou platbu", () => {
    const p = pohyb({ id: "p" });
    const s = pohyb({ id: "s", druh: "storno", smer: "vydej", stornoId: "p" });
    expect(lzeStornovat(p, [p])).toBe(true);
    expect(lzeStornovat(p, [p, s])).toBe(false);
    expect(lzeStornovat(s, [p, s])).toBe(false);
    expect(lzeStornovat(pohyb({ id: "r", druh: "rozdil" }), [])).toBe(false);
  });

  it("vrátit jde jen zbytek příjmu, ne výdaj ani stornovanou platbu", () => {
    const p = pohyb({ id: "p", druh: "zakazka", castka: 1000 });
    const v = pohyb({ id: "v", druh: "vratka", smer: "vydej", castka: 300, vracenoZId: "p" });
    expect(lzeVratit(p, [p, v])).toBe(700);
    expect(lzeVratit(pohyb({ id: "x", druh: "vydej", smer: "vydej" }), [])).toBe(0);
    const s = pohyb({ id: "s", druh: "storno", smer: "vydej", stornoId: "p" });
    expect(lzeVratit(p, [p, s])).toBe(0);
  });
});
