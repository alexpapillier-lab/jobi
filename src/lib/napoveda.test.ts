import { existsSync, readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { dostupnost, inline, odTarifu, sestav, telo, ZAKAZANA_SLOVA } from "../../scripts/napoveda/sestav.ts";

/**
 * Veřejná nápověda (docs/napoveda → web/napoveda*): generovaný výstup
 * v repu musí odpovídat článkům, odkazy, obrazovky a průvodci musí
 * existovat a dostupnost v tarifech se bere jen z ceníku.
 * Po úpravě článku: npm run napoveda
 */
const koren = new URL("../../", import.meta.url);
const cti = (p: string) => readFileSync(new URL(p, koren), "utf8");
const clanky = Object.fromEntries(readdirSync(new URL("docs/napoveda/clanky/", koren)).filter((f) => f.endsWith(".md")).map((f) => [f, cti(`docs/napoveda/clanky/${f}`)]));
const zdroje = { settings: cti("src/pages/Settings/strukturaNastaveni.ts"), pruvodci: cti("src/lib/pruvodci.ts"), sidebar: cti("src/layout/Sidebar.tsx"), sablona: cti("docs/napoveda/_sablona.html"), clanky, synonyma: cti("docs/napoveda/synonyma.txt"), hledani: cti("src/lib/napovedaHledani.ts"), hledaniWeb: cti("src/lib/napovedaHledaniWeb.ts"), videa: existsSync(new URL("web/napoveda/videa/", koren)) ? readdirSync(new URL("web/napoveda/videa/", koren)) : [] };
const v = sestav(zdroje);

describe("nápověda – generování", () => {
  it("články projdou kontrolami (odkazy, obrazovky, průvodci, ceny, neveřejné pojmy)", () => {
    expect(v.chyby).toEqual([]);
  });

  it("vygenerované soubory v repu jsou aktuální (jinak spusť npm run napoveda)", () => {
    for (const [p, obsah] of Object.entries(v.soubory)) expect(cti(p), p).toBe(obsah);
    const naDisku = readdirSync(new URL("web/napoveda/", koren)).map((f) => `web/napoveda/${f}`).sort();
    expect(naDisku).toEqual(Object.keys(v.soubory).filter((p) => p.startsWith("web/napoveda/")).sort());
  });

  it("staré kotvy /napoveda#… mají cíl", () => {
    const html = v.soubory["web/napoveda.html"];
    for (const k of ["prvni-kroky", "prijem-zakazky", "stavy-a-automatizace", "tisk-dokumentu", "tisk-a-jobidocs", "nabidka-a-portal", "sms", "faktury", "sklad", "tym-a-pobocky", "import-a-api", "dalsi-moduly"]) {
      expect(html.includes(`id="${k}"`) || html.includes(`"${k}":"/napoveda/`), k).toBe(true);
    }
  });

  it("každý článek má SEO základ a datum ověření", () => {
    for (const c of v.index) {
      const html = v.soubory[`web/napoveda/${c.id}.html`];
      expect(html).toContain(`<link rel="canonical" href="https://appjobi.com/napoveda/${c.id}">`);
      expect(html).toMatch(/<title>[^<]+ – nápověda jobi<\/title>/);
      expect(html.match(/<h1>/g)).toHaveLength(1);
      expect(html).toContain("Ověřeno v&nbsp;aplikaci");
    }
  });
});

describe("nápověda – bezpečný Markdown a zdroj pravdy", () => {
  const k = () => ({ nastaveni: new Map([["service_sms", "Nastavení → Komunikace se zákazníkem → SMS"]]), chyby: [] as string[], soubor: "t.md", odkazy: [] as string[] });

  it("HTML z článku se nepropustí a nebezpečné odkazy zahodí", () => {
    const kk = k();
    const h = inline('<script>alert(1)</script> [x](javascript:alert(1)) [y](//zle.cz) [z](/napoveda/sms) <img src=x onerror="a">', kk);
    expect(h).not.toMatch(/<script|<img|javascript:|href="\/\/zle/);
    expect(h).toContain('<a href="/napoveda/sms">z</a>');
    expect(kk.chyby).toHaveLength(2);
    const t = telo('<div>blok</div>\n\n1. číslovaný', kk);
    expect(t.html).not.toContain("<div>");
  });

  it("zástupné značky: Nastavení a neznámé", () => {
    const kk = k();
    expect(inline("{{nastaveni:service_sms}} {{nastaveni:neni}}", kk)).toContain("Nastavení → Komunikace se zákazníkem → SMS");
    expect(kk.chyby).toEqual(["t.md: neznámá značka {{nastaveni:neni}}"]);
  });

  it("dostupnost a „od tarifu“ se počítají z ceníku", () => {
    expect(dostupnost("web")).toBe("Jobi Web je v ceně tarifů Business a Enterprise, ke Starteru se dokupuje jako doplněk.");
    expect(dostupnost("api")).toBe("API a webhooky jsou v ceně tarifu Enterprise, k tarifu Business se dokupují jako doplněk.");
    expect(dostupnost("sms")).toBe("SMS jsou v ceně tarifů Business a Enterprise, ve Starteru se dokupují.");
    expect(odTarifu("branches")).toBe("od tarifu Business");
    expect(odTarifu("access")).toBe("v každém tarifu");
    expect(dostupnost("neexistuje")).toBeNull();
  });

  it("video: líné načtení, MP4 i WebM s plakátem, chybějící soubory jsou chyba", () => {
    const kk = { ...k(), videa: new Set(["ukazka.mp4", "ukazka.webm", "ukazka.jpg"]) };
    const t = telo("{{video:ukazka|Příjem zakázky za minutu}}", kk);
    expect(kk.chyby).toEqual([]);
    expect(t.html).toContain('preload="none"');
    expect(t.html).toContain('<source src="/napoveda/videa/ukazka.mp4" type="video/mp4">');
    expect(t.html).toContain('poster="/napoveda/videa/ukazka.jpg"');
    const bez = k();
    telo("{{video:chybi|Nic}}", bez);
    expect(bez.chyby.join()).toContain("video „chybi“ nemá");
  });

  it("neveřejné pojmy se v článku odhalí", () => {
    const c = { ...clanky };
    c["tajne.md"] = "---\nid: tajne\nkategorie: problemy\nnazev: Test\nshrnuti: Test.\noverereno: x\novereno: 2026-12-07\n---\n\nData jsou v Supabase a cena 590 Kč.";
    const chyby = sestav({ ...zdroje, clanky: c }).chyby.join("\n");
    expect(chyby).toContain("„supabase“");
    expect(chyby).toContain("ručně psaná cena");
    expect(ZAKAZANA_SLOVA.length).toBeGreaterThan(5);
  });
});
