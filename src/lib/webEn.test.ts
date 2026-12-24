/**
 * Anglická verze marketingového webu (web/en/).
 *
 * Hlídá, aby se anglické stránky nerozešly s českými a s ceníkem:
 *  - hreflang cs/en/x-default jsou na obou stranách a navzájem se odkazují,
 *  - kanonická adresa odpovídá souboru, stránky mají lang="en",
 *  - počty SMS a poboček v tarifech sedí na src/lib/cenik.ts,
 *  - anglické stránky neukazují ceny tarifů (rozhodnutí majitele 24. 12. 2026:
 *    struktura bez částek, dokud nebude anglická aplikace a ceny v EUR),
 *  - interní odkazy vedou na existující stránky.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { TARIFY, tarif } from "./cenik";

const web = join(__dirname, "..", "..", "web");
const cti = (rel: string) => readFileSync(join(web, rel), "utf8");
const enSoubory = readdirSync(join(web, "en")).filter((f) => f.endsWith(".html"));
const cestaEn = (f: string) => (f === "index.html" ? "/en/" : `/en/${f.replace(/\.html$/, "")}`);

/** Anglická stránka → česká protějšková (bez protějšku: early-access). */
const PAROVANI: Record<string, string> = {
  "/en/": "/",
  "/en/features": "/funkce",
  "/en/pricing": "/cenik",
  "/en/repair-ticketing-software": "/funkce/zakazky",
  "/en/phone-repair-software": "/servis-mobilu",
  "/en/computer-repair-software": "/servis-pocitacu",
  "/en/electronics-repair-software": "/opravna-elektroniky",
  "/en/bike-shop-software": "/servis-kol",
  "/en/watch-repair-software": "/servis-hodinek",
  "/en/about": "/o-nas",
};
const souborCs = (cesta: string) => (cesta === "/" ? "index.html" : `${cesta.slice(1)}.html`);
const alternativy = (html: string) =>
  Object.fromEntries([...html.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="https:\/\/appjobi\.com([^"]*)">/g)].map((m) => [m[1], m[2]]));

describe("anglický web", () => {
  it("má všechny očekávané stránky", () => {
    expect(enSoubory.map(cestaEn).sort()).toEqual([...Object.keys(PAROVANI), "/en/early-access"].sort());
  });

  for (const f of enSoubory) {
    const cesta = cestaEn(f);
    const html = cti(`en/${f}`);
    it(`${cesta}: lang, kanonická adresa, titulek a popis`, () => {
      expect(html).toMatch(/<html lang="en">/);
      expect(html).toContain(`<link rel="canonical" href="https://appjobi.com${cesta}">`);
      expect(html).toContain('<meta property="og:site_name" content="jobi">');
      const titulek = html.match(/<title>([^<]+)<\/title>/)?.[1] ?? "";
      const popis = html.match(/<meta name="description" content="([^"]+)">/)?.[1] ?? "";
      expect(titulek.length).toBeGreaterThan(20);
      expect(titulek.length).toBeLessThanOrEqual(65);
      expect(popis.length).toBeGreaterThan(80);
      expect(popis.length).toBeLessThanOrEqual(160);
      expect((html.match(/<h1[ >]/g) ?? []).length).toBe(1);
    });

    it(`${cesta}: JSON-LD jde načíst`, () => {
      const bloky = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
      expect(bloky.length).toBeGreaterThan(0);
      if (html.includes('class="body faq"')) expect(bloky.some((b) => b["@type"] === "FAQPage")).toBe(true);
      if (cesta !== "/en/") expect(bloky.some((b) => b["@type"] === "BreadcrumbList")).toBe(true);
    });

    it(`${cesta}: přepínač do češtiny v hlavičce i patičce`, () => {
      const cs = PAROVANI[cesta] ?? "/";
      expect(html).toContain(`<a class="nav-login" href="${cs}" hreflang="cs" lang="cs">Česky</a>`);
      expect(html.split(`href="${cs}" hreflang="cs" lang="cs"`).length - 1).toBeGreaterThanOrEqual(4);
    });

    it(`${cesta}: neukazuje ceny tarifů`, () => {
      const text = html.replace(/&nbsp;/g, " ");
      for (const t of TARIFY) expect(text).not.toContain(`${t.cena.toLocaleString("cs-CZ").replace(/\s/g, " ")} Kč`);
      expect(text).not.toMatch(/€\s?\d|\d\s?€|EUR\s?\d/);
    });

    it(`${cesta}: interní odkazy vedou na existující soubory`, () => {
      for (const [, href] of html.matchAll(/href="(\/[^"#?]*)/g)) {
        if (href.startsWith("/servis/")) continue;
        const kandidati = href.endsWith("/")
          ? [join(web, href, "index.html")]
          : [join(web, `${href}.html`), join(web, href)];
        expect(kandidati.some((k) => existsSync(k)), `${cesta} → ${href}`).toBe(true);
      }
    });
  }

  for (const [en, cs] of Object.entries(PAROVANI)) {
    it(`hreflang ${en} ↔ ${cs} se odkazují navzájem`, () => {
      const ocekavane = { cs, en, "x-default": en };
      expect(alternativy(cti(`en/${en === "/en/" ? "index" : en.slice(4)}.html`))).toEqual(ocekavane);
      expect(alternativy(cti(souborCs(cs)))).toEqual(ocekavane);
      expect(cti(souborCs(cs))).toContain(`<a class="nav-login" href="${en}" hreflang="en" lang="en">English</a>`);
    });
  }

  it("počty SMS a poboček v tarifech sedí na cenik.ts", () => {
    const html = cti("en/pricing.html").replace(/&nbsp;/g, " ");
    const b = tarif("business")!;
    const e = tarif("enterprise")!;
    expect(html).toContain(`${b.smsVCene} SMS a month included`);
    expect(html).toContain(`everything in Business, with ${e.smsVCene} SMS a month included`);
    expect(html).toContain(`${b.pobocekVCene} location included`);
    expect(html).toContain(`${e.pobocekVCene} locations included`);
    expect(html).toContain(`${tarif("starter")!.uzivatelu} user, 1 location`);
  });

  it("formulář early access má anglické texty a vlastní předmět", () => {
    const html = cti("en/early-access.html");
    expect(html).toContain('id="konzultace-form"');
    expect(html).toContain('data-predmet="Early access to jobi in English"');
    expect(html).toContain('data-endpoint="https://ijtvcgolsdsrquqbvjrz.supabase.co/functions/v1/kontakt-web"');
  });
});
