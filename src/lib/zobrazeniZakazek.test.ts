import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { prevedZobrazeniZakazek } from "./zobrazeniZakazek";

describe("zrušené zobrazení zakázek „Pruhy“", () => {
  it("uložené „stripe“ se čte jako „Kompaktní“", () => {
    expect(prevedZobrazeniZakazek("stripe")).toBe("compact");
  });

  it("ostatní hodnoty zůstávají, i neplatné – ty vyřadí kontrola platných zobrazení", () => {
    for (const v of ["list", "grid", "compact", "compact-extra", "timeline", "status-grouped", "nesmysl", undefined, null, 3]) {
      expect(prevedZobrazeniZakazek(v)).toBe(v);
    }
  });

  it("převod dělá každé místo, které uložené zobrazení čte, a „stripe“ nikde není platné", () => {
    for (const soubor of ["../App.tsx", "../pages/Settings.tsx", "../pages/Orders/uiConfig.ts"]) {
      const kod = readFileSync(join(__dirname, soubor), "utf-8");
      expect(kod, soubor).toContain("prevedZobrazeniZakazek(parsed?.orders?.displayMode)");
      expect(kod, soubor).not.toContain('"stripe", "status-grouped"');
    }
  });

  it("v Nastavení se „Pruhy“ už nenabízejí", () => {
    expect(readFileSync(join(__dirname, "../pages/Settings.tsx"), "utf-8")).not.toContain('label: "Pruhy"');
  });
});
