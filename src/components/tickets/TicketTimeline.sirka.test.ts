import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Časová osa zakázek na telefonu roztahovala stránku do stran: řádek byl
 * jednořádkový a štítky, stav a cena se nesměly zalomit ani zkrátit.
 * Skutečnou šířku hlídá e2e/zakazky-sirka.spec.ts; tady se hlídá, že řádek
 * nepřijde o třídy a pravidla, na kterých zalomení stojí.
 */
const osa = readFileSync(join(__dirname, "TicketTimeline.tsx"), "utf-8");
const css = readFileSync(join(__dirname, "../../styles/theme.css"), "utf-8");

describe("časová osa – úzká šířka", () => {
  it("řádek má části, které se na úzké šířce skládají pod sebe", () => {
    for (const trida of ["zk-osa", "zk-osa__radek", "zk-osa__kdo", "zk-osa__stitky", "zk-osa__stav", "zk-osa__cena"]) {
      expect(osa, trida).toContain(trida);
    }
  });

  it("šířka se bere z osy samotné a řádek se smí zalomit", () => {
    expect(css).toMatch(/\.zk-osa\s*\{[^}]*container-type:\s*inline-size/);
    const uzke = css.slice(css.indexOf("@container (max-width: 700px)"));
    expect(uzke).toMatch(/\.zk-osa__radek\s*\{[^}]*flex-wrap:\s*wrap/);
    expect(uzke).toMatch(/\.zk-osa__stitky\s*\{[^}]*flex-wrap:\s*wrap/);
    expect(uzke).toMatch(/\.zk-osa__stav\s*\{[^}]*text-overflow:\s*ellipsis/);
  });

  it("na širokém řádku obaly rozložení nemění", () => {
    expect(css).toMatch(/\.zk-osa__kdo,\s*\.zk-osa__stitky\s*\{\s*display:\s*contents;/);
  });
});
