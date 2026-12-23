import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { adresyEmbedu, cenikSkript, formularSkript } from "../../supabase/functions/_shared/embedy";

/**
 * Widgety ceníku a formuláře objednávky na web servisu (_shared/embedy.ts).
 * Chování v prohlížeči hlídá e2e/embedy.spec.ts; tady jde o to, co se dá
 * ověřit bez prohlížeče: platný JS, bezpečné vložení hodnot, izolované styly.
 */
const PROD = "https://ijtvcgolsdsrquqbvjrz.supabase.co";
const cenik = cenikSkript("ukazkovy-servis", adresyEmbedu(PROD).katalogVerejny);
const formular = formularSkript("ukazkovy-servis", adresyEmbedu(PROD).formular, adresyEmbedu(PROD).katalog);

function css(skript: string): string {
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  return new Function(`${skript.split('"use strict";')[1].split("\n").filter((r) => r.startsWith("  var CSS")).join("\n")}; return CSS;`)() as string;
}

describe("embedy na web servisu", () => {
  it("jsou platný JavaScript", () => {
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    expect(() => new Function(cenik)).not.toThrow();
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    expect(() => new Function(formular)).not.toThrow();
  });

  it("adresy: na produkci ceník přes api.appjobi.com, formulář přímo; lokálně vše na funkce", () => {
    expect(adresyEmbedu(PROD)).toEqual({
      katalogVerejny: "https://api.appjobi.com/v1/catalog",
      katalog: `${PROD}/functions/v1/public-catalog`,
      formular: `${PROD}/functions/v1/public-order-form`,
    });
    expect(adresyEmbedu("http://127.0.0.1:54321/").katalogVerejny).toBe("http://127.0.0.1:54321/functions/v1/public-catalog");
    expect(cenik).toContain('"https://api.appjobi.com/v1/catalog"');
    expect(formular).toContain(`"${PROD}/functions/v1/public-order-form"`);
  });

  it("slug se nedá použít k vylomení ze skriptu", () => {
    const zly = cenikSkript('x"; alert(1); "</script><script>', "https://api.appjobi.com/v1/catalog");
    expect(zly).not.toContain("</script>");
    expect(zly).toContain('var SLUG = "x\\"; alert(1); \\"\\u003c/script>\\u003cscript>";');
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    expect(() => new Function(zly)).not.toThrow();
  });

  it("String.raw zachoval zpětná lomítka (lekce z #150)", () => {
    expect(cenik).toContain("replace(/[\\u0300-\\u036f]/g");
    const re = new RegExp("[\\u0300-\\u036f]", "g");
    expect("Čištění".normalize("NFD").replace(re, "")).toBe("Cisteni");
  });

  it("styly jsou izolované prefixem a nepoužívají barevné schéma systému", () => {
    for (const [skript, prefix] of [[cenik, ".jobi-c"], [formular, ".jobi-o"]] as const) {
      const styly = css(skript);
      expect(styly).not.toContain("prefers-color-scheme");
      // Každé pravidlo (mimo @-bloky) začíná kořenovou třídou widgetu.
      const selektory = styly.replace(/@[^{]+\{/g, "").split("}").map((p) => p.split("{")[0].trim()).filter(Boolean);
      for (const sel of selektory) {
        for (const cast of sel.split(",")) expect(cast.trim().startsWith(prefix), `${prefix}: ${cast}`).toBe(true);
      }
      // Systémové bezpatkové písmo, ne převzaté z webu (přání majitele k náhledu).
      expect(styly).toMatch(new RegExp(`\\${prefix}\\{[^}]*font-family:system-ui`));
    }
  });

  it("formulář posílá stejná znění souhlasů se SMS, jaká server přijme", () => {
    const zdroj = readFileSync("supabase/functions/_shared/smsSouhlas.ts", "utf8");
    for (const kus of ["Souhlasím se zasíláním servisních SMS k mým zakázkám (stav opravy, vyzvednutí) od ", "Souhlasím se zasláním SMS se žádostí o hodnocení služeb ", "Souhlasím se zasíláním obchodních sdělení (nabídky, akce) formou SMS od "]) {
      expect(formular).toContain(kus);
      expect(zdroj).toContain(kus);
    }
  });

  it("formulář ukáže, kdo zakázku přijme, jen podle odpovědi serveru (víc firem)", () => {
    expect(formular).toContain('"&firma=1"');
    expect(formular).toContain("Zakázku přijímá: ");
    // Servis bez pravidel: server vrátí firma: null a řádek zůstane skrytý.
    expect(formular).toMatch(/if \(!f\) \{ prijemce\.hidden = true;/);
    // Náhled se neptá podle telefonu (nedá se jím zjišťovat, kdo je zákazník).
    expect(formular).not.toMatch(/firma=1[^;]*phone/);
    expect(readFileSync("supabase/functions/public-order-form/index.ts", "utf8")).toContain('searchParams.get("firma") === "1"');
  });

  it("edge funkce používají sdílený modul", () => {
    expect(readFileSync("supabase/functions/public-embed/index.ts", "utf8")).toContain("cenikSkript(");
    expect(readFileSync("supabase/functions/public-order-form/index.ts", "utf8")).toContain("formularSkript(");
  });
});
