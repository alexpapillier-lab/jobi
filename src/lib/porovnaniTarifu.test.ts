import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SKUPINY, klic, porovnaniHtml, ZNACKA_KONEC, ZNACKA_START } from "../../scripts/web/porovnani.ts";
import { CENA_POBOCKY, CENA_SMS_BALICKU, DOPLNKY, TARIFY, cenaRocni, narokyTarifu } from "./cenik";

/**
 * Detailní porovnání tarifů na webu se generuje ze src/lib/cenik.ts
 * (scripts/web/porovnani.ts). Po změně ceníku: node scripts/web/porovnani.ts
 */
const koren = join(__dirname, "..", "..");
const cenik = readFileSync(join(koren, "web", "cenik.html"), "utf8");
const uvod = readFileSync(join(koren, "web", "index.html"), "utf8");

describe("porovnání tarifů na webu", () => {
  it("web/cenik.html obsahuje aktuálně vygenerované porovnání", () => {
    const a = cenik.indexOf(ZNACKA_START) + ZNACKA_START.length;
    const b = cenik.indexOf(ZNACKA_KONEC);
    expect(cenik.slice(a, b).trim(), "spusťte: node scripts/web/porovnani.ts").toBe(porovnaniHtml().trim());
  });

  it("porovnání je jen na /cenik, úvod na něj odkazuje", () => {
    expect(uvod).not.toContain(ZNACKA_START);
    expect(uvod).not.toContain('id="porovnani"');
    expect(uvod).toContain('href="/cenik#porovnani"');
    expect(uvod).toContain('id="cenik"');
  });

  it("ceny tarifů měsíčně i ročně v záhlaví", () => {
    const html = porovnaniHtml().replace(/&nbsp;/g, " ");
    for (const t of TARIFY) {
      expect(html).toContain(`${t.cena.toLocaleString("cs-CZ").replace(/\s/g, " ")} Kč`);
      expect(html).toContain(`${cenaRocni(t.cena).toLocaleString("cs-CZ").replace(/\s/g, " ")} Kč`);
    }
    expect(html).toContain(`${CENA_POBOCKY} Kč`);
    expect(html).toContain(`${CENA_SMS_BALICKU} Kč`);
  });

  it("dostupnost modulů odpovídá narokyTarifu a doplňkům", () => {
    // Tarif bez nároku smí mít v buňce jen doplněk, který se k němu opravdu dokupuje.
    for (const s of SKUPINY) for (const r of s.radky) for (const t of TARIFY) {
      const b = r.bunka(t);
      if (b.k === "doplnek" && DOPLNKY.some((d) => d.nazev === b.nazev)) {
        const d = DOPLNKY.find((x) => x.nazev === b.nazev)!;
        expect(d.dokoupitK, `${r.nazev} / ${t.kod}`).toContain(t.kod);
        expect(b.cena).toBe(d.cena);
      }
    }
    const najdi = (nazev: string) => SKUPINY.flatMap((s) => s.radky).find((r) => r.nazev.startsWith(nazev))!;
    const starter = TARIFY[0], business = TARIFY[1], enterprise = TARIFY[2];
    expect(najdi("Více firem").bunka(starter).k).toBe("ne");
    expect("vice_ico" in narokyTarifu({ tarif: "business" })).toBe(true);
    expect(najdi("Více firem").bunka(business).k).toBe("ano");
    expect(najdi("API a webhooky").bunka(business).k).toBe("doplnek");
    expect(najdi("API a webhooky").bunka(enterprise).k).toBe("ano");
    expect(najdi("API a webhooky").bunka(starter).k).toBe("ne");
    expect(najdi("Souhrnné statistiky").bunka(business).k).toBe("ne");
    expect(najdi("Export faktur").bunka(starter).k).toBe("doplnek");
  });

  it("řádky bez rozdílu jsou označené pro filtr Jen rozdíly", () => {
    const stejnych = SKUPINY.flatMap((s) => s.radky).filter((r) => new Set(TARIFY.map((t) => klic(r.bunka(t)))).size === 1).length;
    expect((porovnaniHtml().match(/<tr data-stejne>/g) ?? []).length).toBe(stejnych);
    expect(stejnych).toBeGreaterThan(0);
    expect(stejnych).toBeLessThan(SKUPINY.flatMap((s) => s.radky).length);
  });
});

describe("veřejný web: konzistence tarifů na ostatních stránkách", () => {
  const cti = (f: string) => readFileSync(join(koren, "web", f), "utf8").replace(/&nbsp;/g, " ");
  it("více IČO není ve všech tarifech", () => {
    for (const f of ["index.html", "funkce.html", "o-nas.html", "integrace.html"]) {
      expect(cti(f), f).not.toMatch(/IČO\)?[^.<]{0,40}v každém tarifu/);
    }
  });
  it("kočárky nejsou mezi obory ani v ukázce", () => {
    expect(cti("index.html")).not.toMatch(/Kočár/i);
    expect(cti("ukazky.css")).not.toContain("ic-stroller");
  });
  it("Úpravy na míru: Jobi Web a API podle ceníku", () => {
    const h = cti("upravy-na-miru.html");
    expect(h).not.toContain("Zapnete sami v Nastavení. Tarif Enterprise.");
    expect(h).toContain("Business s doplňkem API a webhooky");
  });
});
