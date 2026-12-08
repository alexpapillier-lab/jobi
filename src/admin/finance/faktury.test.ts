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

describe("zdroje příjmů", () => {
  it("odděluje zdroje, vynechá interní servisy, storna a zrcadlové řádky; provize zvlášť", async () => {
    const { spocitejZdroje } = await import("./zdrojePrijmu");
    const z = spocitejZdroje("2026-01-01", new Set(["int"]),
      [
        { faktura_id: "a", druh: "predplatne", castka: 990, jobi_faktury: { stav: "zaplacena", service_id: "s" } },
        { faktura_id: "a", druh: "jednorazova", castka: 500, jobi_faktury: { stav: "zaplacena", service_id: "s" } },
        { faktura_id: "b", druh: "predplatne", castka: 990, jobi_faktury: { stav: "stornovana", service_id: "s" } },
        { faktura_id: "c", druh: "predplatne", castka: 990, jobi_faktury: { stav: "odeslana", service_id: "int" } },
        { faktura_id: "d", druh: "oprava", castka: -200, jobi_faktury: { stav: "vystavena", service_id: "s" } },
      ],
      [{ service_id: "s", castka: 400, poznamka: null }, { service_id: "s", castka: 0, poznamka: "Faktura 2026001" }, { service_id: "int", castka: 400, poznamka: null }],
      [{ service_id: "s", mnozstvi: 2, cena_jednotkova: 150 }],
      [{ service_id: "int", soucet_provize: 1000, vyplaceno_at: "2026-05-01" }, { service_id: "s", soucet_provize: 50, vyplaceno_at: null }],
    );
    expect(z.faktury).toEqual({ predplatne: 990, jednorazove: 500, opravy: -200, pocetFaktur: 2 });
    expect(z.evidence).toEqual({ castka: 400, pocet: 1 });
    expect(z.cekaNaFakturu).toEqual({ castka: 300, pocet: 1 });
    expect(z.provize).toEqual({ vzniklo: 1050, vyplaceno: 1000, vyuctovani: 2, zInternich: 1000, servisu: 2 });
  });
});
