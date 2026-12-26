import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * Drobnosti vstupních obrazovek, které se snadno vrátí zpět při úpravě
 * formuláře: jednotný popisek „E-mail“, pravidlo hesla jen jednou
 * a tlačítko pro zobrazení hesla u každého pole hesla.
 */
const zdroj = (soubor: string) => readFileSync(fileURLToPath(new URL(soubor, import.meta.url)), "utf8");
const login = zdroj("./Login.tsx");

describe("vstupní obrazovky – texty a pole hesla", () => {
  it("popisek je všude „E-mail“, nikde samotné „Email“", () => {
    expect(login).not.toMatch(/^\s*Email\s*$|tr\("Email"\)/m);
    expect(login.match(/^\s*\{tr\("E-mail"\)\}\s*$/gm)?.length).toBeGreaterThanOrEqual(3);
  });

  it("pravidlo hesla není zároveň v poli i pod ním", () => {
    expect(login).not.toContain("PLACEHOLDER_HESLA");
    expect(login).toContain("PRAVIDLO_HESLA");
  });

  it("každé pole hesla jde zobrazit čitelně", () => {
    expect(login).not.toContain('type="password"');
    const poli = login.match(/type=\{hesloVidet \? "text" : "password"\}/g)?.length ?? 0;
    const tlacitek = login.match(/<OkoHesla /g)?.length ?? 0;
    expect(poli).toBe(4);
    expect(tlacitek).toBe(poli);
  });

  it("úvodní text neříká „do systému“", () => {
    expect(login).not.toContain("Přihlaste se do systému");
  });

  it("hlavní tlačítko na konci zkušební doby má barvu vstupních obrazovek", () => {
    expect(zdroj("./TrialEnded.tsx")).toContain("B.brand");
  });
});
