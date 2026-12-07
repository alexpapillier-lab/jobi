import { describe, expect, it } from "vitest";
import { odpovidaPohleduFaktur, souhrnFaktur, stavFakturyPrehled, type FakturaPrehled } from "./faktury";

const DNES = new Date("2026-12-07T12:00:00");
const f = (z: Partial<FakturaPrehled>): FakturaPrehled => ({
  id: "f", cislo: "1", serviceId: "s", druh: "predplatne", obdobi: "2026-12", mesicu: 1, castka: 990, uhrazeno: 0, vystaveno: "2026-12-01",
  splatnost: "2026-12-14", stav: "odeslana", zaplaceno: null, odeslano: null, opravuje: null, platby: [], ...z,
});

describe("faktury v přehledu", () => {
  it("stavy: čeká, částečně, po splatnosti má přednost, zaplacená, storno, dobropis", () => {
    expect(stavFakturyPrehled(f({}), DNES)).toBe("ceka");
    expect(stavFakturyPrehled(f({ uhrazeno: 500 }), DNES)).toBe("castecne");
    expect(stavFakturyPrehled(f({ uhrazeno: 500, splatnost: "2026-12-01" }), DNES)).toBe("po_splatnosti");
    expect(stavFakturyPrehled(f({ uhrazeno: 990 }), DNES)).toBe("zaplacena");
    expect(stavFakturyPrehled(f({ stav: "stornovana", splatnost: "2026-11-01" }), DNES)).toBe("stornovana");
    expect(stavFakturyPrehled(f({ druh: "opravna", castka: -300 }), DNES)).toBe("opravna");
    expect(odpovidaPohleduFaktur("castecne", "neuhrazene")).toBe(true);
    expect(odpovidaPohleduFaktur("zaplacena", "neuhrazene")).toBe(false);
  });
  it("souhrn bez storen, přeplatek se nepočítá do uhrazeného, dobropis zvlášť", () => {
    const s = souhrnFaktur([
      f({ uhrazeno: 1200 }), f({ uhrazeno: 400, splatnost: "2026-11-20" }), f({ stav: "stornovana" }), f({ druh: "opravna", castka: -200 }),
    ], DNES);
    expect(s).toEqual({ vystaveno: 1980, uhrazeno: 1390, zbyva: 590, poSplatnosti: 590, poSplatnostiPocet: 1, opravy: -200 });
  });
});
