import { describe, expect, it, vi } from "vitest";

vi.mock("./supabaseClient", () => ({ supabase: null, supabaseUrl: "", supabaseAnonKey: "", supabaseFetch: vi.fn() }));

import { csvPole, exportDoCsv } from "./fakturyJobi";

describe("export faktur pro účetnictví", () => {
  it("formátuje pole pro český Excel", () => {
    expect(csvPole(null)).toBe("");
    expect(csvPole(1234.5)).toBe("1234,5");
    expect(csvPole("Servis; s.r.o.")).toBe('"Servis; s.r.o."');
    expect(csvPole('Řekl "ano"')).toBe('"Řekl ""ano"""');
    expect(csvPole("a\nb")).toBe('"a\nb"');
  });

  it("neumožní vložit vzorec do tabulky", () => {
    expect(csvPole("=HYPERLINK(\"x\")")).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvPole("+420 123")).toBe("'+420 123");
    expect(csvPole("-5")).toBe("'-5");
    expect(csvPole("@SUM")).toBe("'@SUM");
  });

  it("sestaví faktury a platby s BOM a CRLF", () => {
    const csv = exportDoCsv({
      faktury: [{
        cislo: "2026-0001", druh: "jednorazova", vystaveno: "2026-12-01", splatnost: "2026-12-15", vs: "20260001",
        odberatel: "Servis Novák", ico: "12345678", castka: 1500, uhrazeno: 500, stav: "odeslana", zaplaceno: null, opravuje: null,
        polozky: [{ nazev: "Import dat", mnozstvi: 2, cena: 750, castka: 1500, druh: "jednorazova", dph: "neplatce" }],
      }],
      platby: [{ prijato: "2026-12-05", castka: 500, vs: "20260001", zdroj: "rucne", stav: "sparovana", protiucet: null, servis: "Servis Novák", faktury: "2026-0001" }],
    });
    expect(csv.faktury.startsWith("﻿")).toBe(true);
    const radky = csv.faktury.slice(1).split("\r\n");
    expect(radky).toHaveLength(2);
    expect(radky[1]).toContain("2026-0001;");
    expect(radky[1]).toContain(";1500;500;");
    expect(radky[1]).toContain("Import dat 2× 750");
    expect(csv.platby.slice(1).split("\r\n")[1]).toBe("2026-12-05;500;20260001;rucne;sparovana;;Servis Novák;2026-0001");
  });
});
