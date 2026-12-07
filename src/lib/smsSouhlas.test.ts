/**
 * Souhlasy se SMS: server uloží jen oficiální znění. Portál (web/z/portal.js)
 * a webový formulář (public-order-form) ho skládají v prohlížeči sami –
 * text tam musí být přesně stejný jako v _shared/smsSouhlas.ts.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { DRUHY_SOUHLASU, jePlatneZneni, zneniSouhlasu, zvoleneSouhlasy } from "../../supabase/functions/_shared/smsSouhlas";

describe("znění souhlasů", () => {
  it("oficiální znění projde, s jakýmkoli názvem servisu", () => {
    for (const d of DRUHY_SOUHLASU) {
      expect(jePlatneZneni(d, zneniSouhlasu(d, "Servis Novák"))).toBe(true);
      expect(jePlatneZneni(d, zneniSouhlasu(d, ""))).toBe(true);
    }
  });
  it("jiný text, jiný druh nebo nesmysl neprojde", () => {
    expect(jePlatneZneni("marketing", "Souhlasím se vším.")).toBe(false);
    expect(jePlatneZneni("marketing", zneniSouhlasu("servisni", "X"))).toBe(false);
    expect(jePlatneZneni("recenze", true)).toBe(false);
    expect(jePlatneZneni("recenze", zneniSouhlasu("recenze", "a\nb"))).toBe(false);
  });
  it("volba z formuláře: jen známé druhy s true", () => {
    expect(zvoleneSouhlasy({ servisni: true, marketing: "ano", hack: true })).toEqual(["servisni"]);
  });
  for (const [soubor, cesta] of [["portál", "web/z/portal.js"], ["webový formulář", "supabase/functions/public-order-form/index.ts"]]) {
    it(`${soubor} skládá stejné znění jako server`, () => {
      const zdroj = readFileSync(cesta, "utf8");
      for (const d of DRUHY_SOUHLASU) {
        const [pred, za] = zneniSouhlasu(d, "\u0000").split("\u0000");
        expect(zdroj, `${cesta}: ${d}`).toContain(pred);
        expect(zdroj, `${cesta}: ${d}`).toContain(`+ "${za}"`.replace(/"/g, cesta.endsWith(".js") ? "'" : '"'));
      }
    });
  }
});
