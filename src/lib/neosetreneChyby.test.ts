import { describe, expect, it } from "vitest";
import { jeSum } from "./neosetreneChyby";
import { textToastuKZapisu } from "./zobrazeneChyby";

describe("neošetřené chyby", () => {
  it("skutečná chyba aplikace není šum", () => {
    expect(jeSum(new TypeError("Cannot read properties of undefined (reading 'id')"))).toBe(false);
    expect(jeSum({ code: "42501", message: "permission denied" })).toBe(false);
  });
  it("síť, rozšíření prohlížeče, zrušené dotazy a stará verze webu jsou šum", () => {
    for (const t of ["ResizeObserver loop completed with undelivered notifications.", "Script error.", "Failed to fetch", "Load failed",
      "Failed to fetch dynamically imported module: https://x/a.js"]) expect(jeSum(new Error(t))).toBe(true);
    expect(jeSum(new DOMException("x", "AbortError"))).toBe(true);
    expect(jeSum(new Error("x"), "chrome-extension://abc/a.js")).toBe(true);
    expect(jeSum(undefined)).toBe(true);
  });
});

describe("chybový toast k zápisu", () => {
  it("selhání ano, výzva k doplnění ne", () => {
    expect(textToastuKZapisu("Chyba při změně statusu: timeout")).toBe("Chyba při změně statusu: timeout");
    expect(textToastuKZapisu("Nepodařilo se uložit pořadí stavů.")).toBe("Nepodařilo se uložit pořadí stavů.");
    expect(textToastuKZapisu("Vyplňte jméno zákazníka")).toBeNull();
  });
  it("jméno v uvozovkách se nezapíše", () => {
    expect(textToastuKZapisu("Nepodařilo se smazat „Jan Novák“.")).toBe("Nepodařilo se smazat „…“.");
    expect(textToastuKZapisu('Chyba u "Jan Novák"')).toBe('Chyba u "…"');
  });
});
