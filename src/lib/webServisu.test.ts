/**
 * Web servisu: nastavení, profil, ceník a vykreslení.
 *
 * Testuje se odsud, protože edge funkce běží v Denu a vlastní testy nemá.
 * Soubory v _shared/webServisu jsou proto záměrně bez Deno API. Smyšlená data.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { sestavKatalog } from "../../supabase/functions/_shared/verejnyKatalog";
import {
  AKCENT_SABLONY, NAZVY_SABLON, REZERVOVANE_ADRESY, SABLONY, VYCHOZI_WEB, adresaWebu, barvaTextuNa, normalizujWeb, prekazkaAdresyWebu, profilWebu, type WebNastaveni,
} from "../../supabase/functions/_shared/webServisu/nastaveni";
import { SKRIPT_WEBU, adresaModelu, cspWebu, kc, otiskSkriptu, sitemapWebu, strankyModelu, stromCeniku, vykresliWeb, type VstupWebu } from "../../supabase/functions/_shared/webServisu/vykresli";
// @ts-expect-error – Worker je prostý JavaScript bez typů
import worker from "../../infra/cloudflare/jobi-api-worker.js";

const katalog = sestavKatalog(
  { vat_payer: true, default_vat_rate: 21, prices_include_vat: true },
  [{ id: "z1", name: "Apple" }, { id: "z2", name: "Samsung" }],
  [{ id: "k1", brand_id: "z1", name: "iPhone" }, { id: "k2", brand_id: "z1", name: "iPad" }, { id: "k3", brand_id: "z2", name: "Samsung" }],
  [
    { id: "m1", category_id: "k1", name: "iPhone 13" },
    { id: "m2", category_id: "k2", name: "iPad Air" },
    { id: "m3", category_id: "k3", name: "Galaxy S23" },
    { id: "m4", category_id: "k3", name: "Galaxy bez oprav" },
  ],
  [
    { id: "o1", name: "Výměna displeje", price: 3890, estimated_time: 60, details: "Včetně <b>dílu</b>", model_ids: ["m1", "m3"], model_order: { m1: 2 } },
    { id: "o2", name: "Výměna baterie", price: 1490, estimated_time: 30, model_ids: ["m1", "m2"], model_order: { m1: 1 } },
    { id: "o3", name: "Diagnostika", price: 0, estimated_time: null, model_ids: [] },
    { id: "o4", name: "Skrytá u iPadu", price: 500, estimated_time: 10, model_ids: ["m2"], public_hidden_model_ids: ["m2"] },
  ],
);

const profil = profilWebu("Opravna Lumen", { companyData: { name: "Lumen s.r.o.", ico: "00000000", bankAccount: "123/0100", phone: "+420 555 010 203", email: "servis@lumen.example.cz", addressStreet: "Příkladná 12", addressCity: "Brno", addressZip: "602 00" } }, [
  { name: "Hlavní pobočka", is_default: true, opening_hours: "Po–Pá 9–18", address_street: null, address_city: null },
]);

const vstup = (web: Partial<WebNastaveni> = {}, dalsi: Partial<VstupWebu> = {}): VstupWebu => ({
  profil,
  web: normalizujWeb({ ...VYCHOZI_WEB, zverejneno: true, ...web }),
  katalog,
  adresa: adresaWebu("lumen"),
  objednavkaSkript: null,
  fonty: "/_jobi/fonts/",
  ...dalsi,
});

describe("normalizujWeb", () => {
  it("z ničeho udělá výchozí nezveřejněný web", () => {
    expect(normalizujWeb(undefined)).toEqual(VYCHOZI_WEB);
    expect(normalizujWeb("nesmysl").zverejneno).toBe(false);
  });

  it("zveřejněno je jen přesné true", () => {
    expect(normalizujWeb({ zverejneno: "true" }).zverejneno).toBe(false);
    expect(normalizujWeb({ zverejneno: 1 }).zverejneno).toBe(false);
    expect(normalizujWeb({ zverejneno: true }).zverejneno).toBe(true);
  });

  it("neplatnou barvu, šablonu a písmo nahradí výchozími", () => {
    const w = normalizujWeb({ akcent: "red;}body{display:none", sablona: "cizi", pismo: "comic", rohy: 999 });
    expect(w.akcent).toBeNull();
    expect(w.sablona).toBe("dilna");
    expect(w.pismo).toBe("sablona");
    expect(w.rohy).toBe(20);
    expect(normalizujWeb({ akcent: "#2563EB" }).akcent).toBe("#2563eb");
  });

  it("texty ořízne na strop a zahodí řídicí znaky", () => {
    const w = normalizujWeb({ nadpis: "  A\u0000B  ", podtitul: "x".repeat(999) });
    expect(w.nadpis).toBe("AB");
    expect(w.podtitul).toHaveLength(300);
  });

  it("pořadí sekcí: jen známé, bez opakování, chybějící na konec", () => {
    const w = normalizujWeb({ poradi: ["kontakt", "cizi", "kontakt", "cenik"], sekce: { faq: false } });
    expect(w.poradi).toEqual(["kontakt", "cenik", "postup", "onas", "faq"]);
    expect(w.sekce.faq).toBe(false);
    expect(w.sekce.cenik).toBe(true);
  });

  it("otázky bez odpovědi zahodí a počet omezí", () => {
    const faq = [{ q: "A?", a: "" }, ...Array.from({ length: 20 }, (_, i) => ({ q: `Otázka ${i}?`, a: "Ano." }))];
    expect(normalizujWeb({ faq }).faq).toHaveLength(12);
  });
});

describe("adresa webu", () => {
  it("vyhrazené a nepoužitelné adresy odmítne", () => {
    expect(prekazkaAdresyWebu("lumen")).toBeNull();
    expect(prekazkaAdresyWebu("api")).toMatch(/vyhrazená/);
    expect(prekazkaAdresyWebu("www")).toMatch(/vyhrazená/);
    expect(prekazkaAdresyWebu(null)).toMatch(/nemá adresu/);
    expect(prekazkaAdresyWebu("a.b")).not.toBeNull();
    expect(adresaWebu("lumen")).toBe("https://lumen.appjobi.com");
  });

  it("text na akcentu je čitelný", () => {
    expect(barvaTextuNa("#c8ff3e")).toBe("#10141a");
    expect(barvaTextuNa("#1f4d3a")).toBe("#ffffff");
  });
});

describe("profilWebu", () => {
  it("bere název servisu, ne právní název firmy, a kontakty z údajů firmy", () => {
    expect(profil.nazev).toBe("Opravna Lumen");
    expect(profil.telefon).toBe("+420 555 010 203");
    expect(profil.pobocky).toHaveLength(1);
    expect(profil.pobocky[0]).toMatchObject({ nazev: null, ulice: "Příkladná 12", mesto: "Brno", oteviraci: "Po–Pá 9–18" });
  });

  it("nikdy nevydá IČO ani bankovní účet", () => {
    const vse = JSON.stringify(profil);
    expect(vse).not.toContain("00000000");
    expect(vse).not.toContain("123/0100");
    expect(vse).not.toContain("s.r.o.");
  });

  it("víc poboček: každá se svým názvem a adresou", () => {
    const p = profilWebu("Servis", { companyData: { phone: "+420 555 000 001" } }, [
      { name: "Centrum", address_street: "Ukázková 1", address_city: "Plzeň", phone: "+420 555 000 002" },
      { name: "Sever", address_street: "Vzorová 2", address_city: "Plzeň" },
    ]);
    expect(p.pobocky.map((x) => x.nazev)).toEqual(["Centrum", "Sever"]);
    expect(p.pobocky[1].telefon).toBe("+420 555 000 001");
    expect(p.telefon).toBe("+420 555 000 002");
  });
});

describe("stromCeniku", () => {
  const { skupiny, obecne } = stromCeniku(katalog);

  it("skupiny po kategoriích, název podle značky", () => {
    expect(skupiny.map((s) => s.nazev)).toEqual(["Apple · iPhone", "Apple · iPad", "Samsung"]);
  });

  it("opravy modelu řadí podle model_order a počítá cenu od", () => {
    const iphone = skupiny[0].modely[0];
    expect(iphone.opravy.map((o) => o.name)).toEqual(["Výměna baterie", "Výměna displeje"]);
    expect(iphone.od).toBe(1490);
  });

  it("model bez veřejné opravy a oprava skrytá u modelu ven nejdou", () => {
    expect(skupiny[2].modely.map((m) => m.nazev)).toEqual(["Galaxy S23"]);
    expect(skupiny[1].modely[0].opravy.map((o) => o.name)).toEqual(["Výměna baterie"]);
    expect(obecne.map((o) => o.name)).toEqual(["Diagnostika"]);
  });

  it("formát ceny", () => {
    expect(kc(3890)).toBe("3\u00a0890\u00a0Kč");
    expect(kc(1234567.5)).toBe("1\u00a0234\u00a0567,50\u00a0Kč");
  });
});

describe("vykresliWeb", () => {
  it("vypíše název, ceník s cenami a kontakt", () => {
    const html = vykresliWeb(vstup({ nadpis: "Telefon opravíme, než dopijete kávu." }));
    expect(html).toContain("<h1>Telefon opravíme, než dopijete kávu.</h1>");
    expect(html).toContain("iPhone 13");
    expect(html).toContain("3\u00a0890\u00a0Kč");
    expect(html).toContain("od 1\u00a0490\u00a0Kč");
    expect(html).toContain("na dotaz");
    expect(html).toContain('href="tel:+420555010203"');
    expect(html).toContain("Po–Pá 9–18");
    expect(html).toContain('<link rel="canonical" href="https://lumen.appjobi.com/">');
    expect(html).not.toContain("noindex");
  });

  it("texty servisu i ceníku escapuje – vlastní HTML se nevloží", () => {
    const html = vykresliWeb(vstup({ nadpis: '<script>alert(1)</script>', onas: '"><img src=x onerror=alert(1)>', faq: [{ q: "<b>?</b>", a: "</details><script>x</script>" }] }));
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("Včetně &lt;b&gt;dílu&lt;/b&gt;");
    // jediné skripty: JSON-LD a náš vložený skript
    expect(html.match(/<script/g)).toHaveLength(2);
  });

  it("JSON-LD nejde ukončit názvem servisu", () => {
    const html = vykresliWeb(vstup({}, { profil: { ...profil, nazev: "</script><script>alert(1)</script>" } }));
    expect(html).not.toContain("</script><script>alert(1)");
  });

  it("vypnutá sekce se nevykreslí a pořadí se dodrží", () => {
    const html = vykresliWeb(vstup({ sekce: { ...VYCHOZI_WEB.sekce, postup: false }, poradi: ["kontakt", "cenik", "postup", "onas", "faq"] }));
    expect(html).not.toContain('id="postup"');
    expect(html.indexOf('id="kontakt"')).toBeLessThan(html.indexOf('id="cenik"'));
  });

  it("prázdné O nás a otázky sekci vynechají i z navigace", () => {
    const html = vykresliWeb(vstup());
    expect(html).not.toContain('id="onas"');
    expect(html).not.toContain('href="#faq"');
  });

  it("bez formuláře nenabízí Objednat ani nenačítá cizí skript", () => {
    const html = vykresliWeb(vstup());
    expect(html).not.toContain("jobi-objednavka");
    expect(html).not.toContain("<script src=");
    expect(html).toContain(">Zavolat</a>");
  });

  it("s formulářem přidá tlačítka Objednat s modelem a opravou", () => {
    const html = vykresliWeb(vstup({ akcent: "#2563eb" }, { objednavkaSkript: "https://funkce.example.cz/public-order-form/embed.js?service=lumen" }));
    expect(html).toContain('<div id="jobi-objednavka" data-akcent="#2563eb">');
    expect(html).toContain('data-m="m1" data-o="o1"');
    expect(html).toContain('<script src="https://funkce.example.cz/public-order-form/embed.js?service=lumen" defer>');
  });

  it("náhled je noindex a formulář nenačítá", () => {
    const html = vykresliWeb(vstup({}, { nahled: true, objednavkaSkript: "https://funkce.example.cz/x.js" }));
    expect(html).toContain('<meta name="robots" content="noindex">');
    expect(html).not.toContain("<script src=");
  });

  it("barva, rohy a písmo jdou do proměnných stylu", () => {
    const html = vykresliWeb(vstup({ akcent: "#c8ff3e", rohy: 16, pismo: "patkove" }));
    expect(html).toContain("--akcent:#c8ff3e;--na:#10141a;--r:16px");
    expect(html).toContain("Iowan Old Style");
  });

  it("prázdný ceník řekne, ať se zákazník ozve", () => {
    const prazdny = sestavKatalog({}, [], [], [], []);
    expect(vykresliWeb(vstup({}, { katalog: prazdny }))).toContain("Ceník připravujeme");
  });
});

describe("CSP webu", () => {
  it("povolí jen náš skript otiskem a jobi", async () => {
    const otisk = await otiskSkriptu();
    expect(otisk).toMatch(/^sha256-[A-Za-z0-9+/]{43}=$/);
    const csp = cspWebu(otisk, "https://projekt.example.cz");
    expect(csp).toContain(`script-src '${otisk}' https://api.appjobi.com https://projekt.example.cz`);
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain("unsafe-inline' https");
    expect(SKRIPT_WEBU).not.toContain("</script");
  });
});

describe("Worker: <adresa>.appjobi.com", () => {
  afterEach(() => vi.unstubAllGlobals());

  function prostredi(odpovedPuvodu: () => Response) {
    const ulozeno = new Map<string, Response>();
    const volani: string[] = [];
    vi.stubGlobal("caches", { default: {
      match: async (r: Request) => ulozeno.get(r.url)?.clone(),
      put: async (r: Request, o: Response) => { ulozeno.set(r.url, o); },
    } });
    vi.stubGlobal("fetch", async (u: string | Request) => { volani.push(typeof u === "string" ? u : u.url); return odpovedPuvodu(); });
    const cekani: Promise<unknown>[] = [];
    const ctx = { waitUntil: (p: Promise<unknown>) => { cekani.push(p); } };
    return { volani, ctx, hotovo: () => Promise.all(cekani) };
  }
  const html = () => new Response("<!doctype html><h1>Lumen</h1>", { headers: { "Content-Type": "text/plain", "X-Jobi-Html": "1", "X-Jobi-Csp": "default-src 'none'", "Set-Cookie": "__cf_bm=x" } });

  it("vydá HTML s CSP, bez cookie, a podruhé z cache", async () => {
    const p = prostredi(html);
    const r1 = await worker.fetch(new Request("https://lumen.appjobi.com/?utm=1"), {}, p.ctx);
    await p.hotovo();
    expect(r1.status).toBe(200);
    expect(r1.headers.get("Content-Type")).toBe("text/html; charset=utf-8");
    expect(r1.headers.get("Content-Security-Policy")).toBe("default-src 'none'");
    expect(r1.headers.get("Set-Cookie")).toBeNull();
    expect(r1.headers.get("X-Jobi-Cache")).toBe("MISS");
    expect(await r1.text()).toContain("Lumen");
    expect(p.volani[0]).toContain("/functions/v1/public-site?service=lumen");

    const r2 = await worker.fetch(new Request("https://lumen.appjobi.com/?jine=2"), {}, p.ctx);
    expect(r2.headers.get("X-Jobi-Cache")).toBe("HIT");
    expect(p.volani).toHaveLength(1);

    // Cache nejde obejít hlavičkou – jinak by šel každým dotazem zatížit původ.
    const r3 = await worker.fetch(new Request("https://lumen.appjobi.com/", { headers: { "Cache-Control": "no-cache", "X-Jobi-Obnovit": "1" } }), {}, p.ctx);
    expect(r3.headers.get("X-Jobi-Cache")).toBe("HIT");
    expect(p.volani).toHaveLength(1);
  });

  it("www a další vlastní subdomény pustí dál beze změny", async () => {
    const p = prostredi(() => new Response("marketing", { status: 200 }));
    const r = await worker.fetch(new Request("https://www.appjobi.com/cenik?x=1"), {}, p.ctx);
    expect(await r.text()).toBe("marketing");
    expect(p.volani).toEqual(["https://www.appjobi.com/cenik?x=1"]);
    const r2 = await worker.fetch(new Request("https://a.b.appjobi.com/"), {}, p.ctx);
    expect(await r2.text()).toBe("marketing");
    expect(p.volani[1]).toBe("https://a.b.appjobi.com/");
  });

  it("nezveřejněný web je 404 a do cache nejde", async () => {
    const p = prostredi(() => new Response("Web není k dispozici", { status: 404 }));
    const r = await worker.fetch(new Request("https://neexistuje.appjobi.com/"), {}, p.ctx);
    expect(r.status).toBe(404);
    expect(r.headers.get("Cache-Control")).toBe("no-store");
    expect(await r.text()).toContain("noindex");
  });

  it("odpověď bez značky HTML nevydá jako stránku", async () => {
    const p = prostredi(() => new Response("<h1>cizí</h1>", { status: 200 }));
    const r = await worker.fetch(new Request("https://lumen.appjobi.com/"), {}, p.ctx);
    expect(r.status).toBe(503);
    expect(r.headers.get("Content-Type")).toContain("text/plain");
  });

  it("jiné cesty, metody a api.appjobi.com se webu netýkají", async () => {
    const p = prostredi(html);
    expect((await worker.fetch(new Request("https://lumen.appjobi.com/admin"), {}, p.ctx)).status).toBe(404);
    expect((await worker.fetch(new Request("https://lumen.appjobi.com/", { method: "POST" }), {}, p.ctx)).status).toBe(405);
    expect((await worker.fetch(new Request("https://lumen.appjobi.com/robots.txt"), {}, p.ctx)).status).toBe(200);
    expect(p.volani).toHaveLength(0);
    const api = await worker.fetch(new Request("https://api.appjobi.com/v1/neznama"), {}, p.ctx);
    expect(api.status).toBe(404);
    expect(await api.json()).toHaveProperty("known");
  });
});

describe("kdy public-site web vydá", () => {
  const ok = { slug: "lumen", servisExistuje: true, narok: true as unknown, web: { zverejneno: true } as unknown, zamceno: false };

  it("jen když platí všechno naráz", async () => {
    const { smiWebVen } = await import("../../supabase/functions/_shared/webServisu/nastaveni");
    expect(smiWebVen(ok)).toBe(true);
    expect(smiWebVen({ ...ok, narok: false })).toBe(false);
    expect(smiWebVen({ ...ok, narok: null })).toBe(false);
    expect(smiWebVen({ ...ok, narok: "true" })).toBe(false);
    expect(smiWebVen({ ...ok, web: {} })).toBe(false);
    expect(smiWebVen({ ...ok, web: undefined })).toBe(false);
    expect(smiWebVen({ ...ok, web: { zverejneno: "true" } })).toBe(false);
    expect(smiWebVen({ ...ok, zamceno: true })).toBe(false);
    expect(smiWebVen({ ...ok, servisExistuje: false })).toBe(false);
    expect(smiWebVen({ ...ok, slug: "admin" })).toBe(false);
    expect(smiWebVen({ ...ok, slug: null })).toBe(false);
  });

  it("funkce čte pobočky a ceník až za bránou a jen vyjmenované sloupce", async () => {
    const { readFileSync } = await import("node:fs");
    const kod = readFileSync("supabase/functions/public-site/index.ts", "utf8");
    const brana = kod.indexOf("if (!smiWebVen(");
    expect(brana).toBeGreaterThan(0);
    for (const t of ["branches", "device_brands", "device_categories", "device_models", "repairs"]) {
      expect(kod.indexOf(`.from("${t}")`), t).toBeGreaterThan(brana);
    }
    expect(kod.indexOf("servis.active === false")).toBeGreaterThan(0);
    expect(kod.indexOf("servis.active === false")).toBeLessThan(brana);
    // Žádné select("*"), žádné náklady, zákazníci ani zakázky.
    expect(kod).not.toMatch(/select\(\s*["'`]\*/);
    expect(kod).not.toMatch(/costs|customers|tickets|invoices/);
    const tabulky = [...kod.matchAll(/\.from\("([a-z_]+)"\)/g)].map((m) => m[1]).sort();
    expect([...new Set(tabulky)]).toEqual(["branches", "device_brands", "device_categories", "device_models", "repairs", "service_settings", "services"]);
  });
});

describe("objednání na webu: formulář a rezervace termínu", () => {
  const F = "https://funkce.example.cz/public-order-form/embed.js?service=lumen";
  const R = "https://api.appjobi.com/v1/booking.js?service=lumen";

  it("jen rezervace: jeden blok, tlačítka v ceníku říkají Rezervovat", () => {
    const html = vykresliWeb(vstup({}, { rezervaceSkript: R }));
    expect(html).toContain('<div id="jobi-rezervace"></div>');
    expect(html).toContain(`<script src="${R}" defer></script>`);
    expect(html).not.toContain('id="jobi-objednavka"');
    expect(html).not.toContain('name="zp"');
    expect(html).toContain(">Rezervovat</a>");
    expect(html).toContain(">Rezervovat termín</a>");
    expect(html).toContain("<h3>Rezervace termínu</h3>");
  });

  it("obojí: přepínač bez skriptu, výchozí je termín, načtou se oba skripty", () => {
    const html = vykresliWeb(vstup({}, { objednavkaSkript: F, rezervaceSkript: R }));
    expect(html).toContain('<input class="sr" type="radio" name="zp" id="zp-r" checked>');
    expect(html).toContain('id="jobi-rezervace"');
    expect(html).toContain('id="jobi-objednavka"');
    expect(html).toContain(`<script src="${F}" defer></script>`);
    expect(html).toContain(`<script src="${R}" defer></script>`);
    expect(html.match(/id="objednavka"/g)).toHaveLength(1);
    expect(html).toContain(">Objednat</a>");
  });

  it("bez formuláře i rezervací se nic nenačítá a tlačítka Objednat nejsou", () => {
    const html = vykresliWeb(vstup({}, {}));
    expect(html).not.toContain("jobi-rezervace\"");
    expect(html).not.toContain('id="objednavka"');
    expect(html).not.toContain("data-o=");
  });

  it("vypnutá sekce ceníku vypne i objednání", () => {
    const html = vykresliWeb(vstup({ sekce: { ...VYCHOZI_WEB.sekce, cenik: false } }, { objednavkaSkript: F, rezervaceSkript: R }));
    expect(html).not.toContain("booking.js");
    expect(html).not.toContain("embed.js");
  });

  it("náhled žádný skript rezervací nenačítá", () => {
    const html = vykresliWeb(vstup({}, { nahled: true, rezervaceSkript: R }));
    expect(html).not.toContain("booking.js");
    expect(html).toContain("v náhledu se nenačítá");
  });

  it("CSP povolí rám ověření jen s rezervacemi", async () => {
    const otisk = await otiskSkriptu();
    expect(cspWebu(otisk, "https://projekt.example.cz")).not.toContain("frame-src");
    expect(cspWebu(otisk, "https://projekt.example.cz", true)).toContain("frame-src https://appjobi.com");
  });

  it("skript webu předá výběr z ceníku formuláři i rezervaci", () => {
    expect(SKRIPT_WEBU).toContain("jobi:objednat");
    expect(SKRIPT_WEBU).toContain("jobi:rezervovat");
  });

  it("widget rezervací umí předvyplnění a public-site bere stejnou podmínku jako public-booking", async () => {
    const { readFileSync } = await import("node:fs");
    const rez = readFileSync("supabase/functions/public-booking/index.ts", "utf8");
    expect(rez).toContain('document.addEventListener("jobi:rezervovat"');
    expect(rez).toContain("window.__jobiRezervovat");
    const web = readFileSync("supabase/functions/public-site/index.ts", "utf8");
    expect(web).toContain("nastaveniZConfigu(config.rezervace).zapnuto");
    expect(web.indexOf("nastaveniZConfigu(config.rezervace)")).toBeGreaterThan(web.indexOf("if (!smiWebVen("));
  });
});

describe("kontakty na webu", () => {
  it("telefon bez číslic a e-mail bez zavináče se neukážou", () => {
    const p = profilWebu("Lumen", { companyData: { phone: "abc", email: "napiste nam" } }, []);
    expect(p.telefon).toBeNull();
    expect(p.email).toBeNull();
    expect(p.pobocky[0].telefon).toBeNull();
    const ok = profilWebu("Lumen", { companyData: { phone: "+420 555 010 020", email: "servis@example.cz" } }, [{ phone: "viz web", email: "x" }]);
    expect(ok.telefon).toBe("+420 555 010 020");
    expect(ok.email).toBe("servis@example.cz");
  });
});

describe("šablona Ateliér", () => {
  it("má vlastní barvy, patkové písmo a oblouk v úvodu; Dílna zůstává stejná", () => {
    const a = vykresliWeb(vstup({ sablona: "atelier" }));
    expect(a).toContain('<body class="s-atelier">');
    expect(a).toContain("--bg:#f5efe4");
    expect(a).toContain("--akcent:#1f4d3a");
    expect(a).toContain("--nadpis:\"Iowan Old Style\"");
    expect(a).toContain(".s-atelier .oblouk{display:block");
    expect(a).toContain('<meta name="theme-color" content="#f5efe4">');
    const d = vykresliWeb(vstup({}));
    expect(d).toContain('<body class="s-dilna">');
    expect(d).toContain("--bg:#f3f2ee");
    expect(d).toContain("--akcent:#ff4f1a");
    expect(d).toContain("--nadpis:\"Plex Sans\"");
    expect(d).not.toContain(".s-atelier");
  });

  it("písmo nadpisů a akcent jdou v šabloně přebít", () => {
    const a = vykresliWeb(vstup({ sablona: "atelier", pismo: "technicke", akcent: "#7c3aed" }));
    expect(a).toContain("--nadpis:\"Plex Mono\"");
    expect(a).toContain("--akcent:#7c3aed");
  });

  it("obsah a pořadí sekcí jsou v obou šablonách stejné", () => {
    const bezStylu = (h: string) => h.replace(/<style>[\s\S]*?<\/style>/, "").replace(/class="s-[a-z]+"/, "").replace(/theme-color" content="[^"]+"/, "");
    expect(bezStylu(vykresliWeb(vstup({ sablona: "atelier" })))).toBe(bezStylu(vykresliWeb(vstup({}))));
  });
});

describe("šablona Puls", () => {
  it("je tmavá se svítivým akcentem a tmavým textem na něm", () => {
    const h = vykresliWeb(vstup({ sablona: "puls" }));
    expect(h).toContain('<body class="s-puls">');
    expect(h).toContain("--bg:#0c0e11");
    expect(h).toContain("--akcent:#c8ff3e;--na:#10141a");
    expect(h).toContain(".s-puls{color-scheme:dark}");
    expect(h).not.toContain(".s-atelier");
  });

  it("každá šablona má název, popis, barvu i vzhled", () => {
    for (const s of SABLONY) {
      expect(NAZVY_SABLON[s].nazev).toBeTruthy();
      expect(AKCENT_SABLONY[s]).toMatch(/^#[0-9a-f]{6}$/);
      expect(vykresliWeb(vstup({ sablona: s }))).toContain(`class="s-${s}"`);
    }
  });
});

describe("stránky modelů a sitemap", () => {
  it("adresa modelu je bez diakritiky a zvláštních znaků", () => {
    expect(adresaModelu("iPhone 15 Pro Max")).toBe("iphone-15-pro-max");
    expect(adresaModelu("  Žehlička (2024) / č. 5 ")).toBe("zehlicka-2024-c-5");
    expect(adresaModelu("???")).toBe("");
    expect(adresaModelu("a".repeat(100)).length).toBe(60);
  });

  it("stránku mají jen modely s veřejnou opravou; stejné názvy dostanou příponu", () => {
    expect(strankyModelu(katalog).map((x) => x.adresa)).toEqual(["iphone-13", "ipad-air", "galaxy-s23"]);
    const dva = sestavKatalog({}, [{ id: "z", name: "A" }, { id: "y", name: "B" }],
      [{ id: "k", brand_id: "z", name: "A" }, { id: "l", brand_id: "y", name: "B" }],
      [{ id: "m1", category_id: "k", name: "Mini 2" }, { id: "m2", category_id: "l", name: "mini-2" }, { id: "m3", category_id: "l", name: "!!!" }],
      [{ id: "o", name: "Oprava", price: 100, estimated_time: null, model_ids: ["m1", "m2", "m3"] }]);
    expect(strankyModelu(dva).map((x) => x.adresa)).toEqual(["mini-2", "mini-2-2"]);
  });

  it("stránka modelu má vlastní titulek, kanonickou adresu a jen svůj ceník", () => {
    const stranka = strankyModelu(katalog)[0];
    const h = vykresliWeb(vstup({ onas: "Text o nás", faq: [{ q: "Otázka?", a: "Odpověď." }] }, { stranka }));
    expect(h).toContain("<title>Oprava iPhone 13 – ceník, Brno | Opravna Lumen</title>");
    expect(h).toContain('<link rel="canonical" href="https://lumen.appjobi.com/oprava/iphone-13">');
    expect(h).toContain("<h1>Oprava iPhone 13 – Brno</h1>");
    expect(h).toContain("Ceník oprav iPhone 13");
    expect(h).toContain("Výměna baterie");
    expect(h).not.toContain("Galaxy S23");
    expect(h).not.toContain("Text o nás");
    expect(h).toContain('href="/#cenik"');
    expect(h).toContain('href="/#faq"');
    expect(h).toContain('href="#kontakt"');
    expect(h).toContain('"makesOffer"');
    expect(h).toContain(`Výměna baterie ${kc(1490)}`);
  });

  it("úvodní stránka na stránky modelů odkazuje, náhled v aplikaci ne", () => {
    expect(vykresliWeb(vstup())).toContain('href="/oprava/galaxy-s23"');
    expect(vykresliWeb(vstup({}, { nahled: true }))).not.toContain("/oprava/");
  });

  it("bez sekce ceníku stránka modelu není a sitemap má jen úvod", () => {
    const bezCeniku = { sekce: { ...VYCHOZI_WEB.sekce, cenik: false } };
    const h = vykresliWeb(vstup(bezCeniku, { stranka: strankyModelu(katalog)[0] }));
    expect(h).toContain('<link rel="canonical" href="https://lumen.appjobi.com/">');
    expect(sitemapWebu("https://lumen.appjobi.com", normalizujWeb(bezCeniku), katalog).match(/<loc>/g)).toHaveLength(1);
  });

  it("sitemap vypíše úvod a všechny stránky modelů", () => {
    const x = sitemapWebu("https://lumen.appjobi.com", VYCHOZI_WEB, katalog);
    expect(x.startsWith('<?xml version="1.0"')).toBe(true);
    expect(x).toContain("<loc>https://lumen.appjobi.com/</loc>");
    expect(x).toContain("<loc>https://lumen.appjobi.com/oprava/ipad-air</loc>");
    expect(x.match(/<loc>/g)).toHaveLength(4);
  });
});

describe("Worker: cesty webu servisu", () => {
  afterEach(() => vi.unstubAllGlobals());

  function prostredi(odpoved: (u: string) => Response) {
    const ulozeno = new Map<string, Response>();
    const volani: string[] = [];
    vi.stubGlobal("caches", { default: {
      match: async (r: Request) => ulozeno.get(r.url)?.clone(),
      put: async (r: Request, o: Response) => { ulozeno.set(r.url, o); },
    } });
    vi.stubGlobal("fetch", async (u: string | Request) => { const a = typeof u === "string" ? u : u.url; volani.push(a); return odpoved(a); });
    const cekani: Promise<unknown>[] = [];
    return { volani, ctx: { waitUntil: (p: Promise<unknown>) => { cekani.push(p); } }, hotovo: () => Promise.all(cekani) };
  }
  const puvod = (u: string) => u.includes("sitemap")
    ? new Response("<urlset/>", { headers: { "X-Jobi-Xml": "1" } })
    : new Response("<!doctype html><h1>x</h1>", { headers: { "X-Jobi-Html": "1", "X-Jobi-Csp": "default-src 'none'" } });

  it("stránka modelu jde k původu s cestou a má vlastní záznam v cache", async () => {
    const p = prostredi(puvod);
    const r1 = await worker.fetch(new Request("https://lumen.appjobi.com/oprava/iphone-13?x=1"), {}, p.ctx);
    await p.hotovo();
    expect(r1.status).toBe(200);
    expect(r1.headers.get("Content-Type")).toContain("text/html");
    expect(p.volani[0]).toContain("service=lumen&path=%2Foprava%2Fiphone-13");
    expect((await worker.fetch(new Request("https://lumen.appjobi.com/oprava/iphone-13"), {}, p.ctx)).headers.get("X-Jobi-Cache")).toBe("HIT");
    expect((await worker.fetch(new Request("https://lumen.appjobi.com/"), {}, p.ctx)).headers.get("X-Jobi-Cache")).toBe("MISS");
    expect(p.volani).toHaveLength(2);
  });

  it("sitemap je XML a robots.txt na ni odkazuje", async () => {
    const p = prostredi(puvod);
    const r = await worker.fetch(new Request("https://lumen.appjobi.com/sitemap.xml"), {}, p.ctx);
    expect(r.status).toBe(200);
    expect(r.headers.get("Content-Type")).toContain("application/xml");
    expect(r.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(await (await worker.fetch(new Request("https://lumen.appjobi.com/robots.txt"), {}, p.ctx)).text()).toContain("Sitemap: https://lumen.appjobi.com/sitemap.xml");
  });

  it("HTML místo sitemapy nevydá a nesmyslné cesty k původu nepustí", async () => {
    const p = prostredi(() => new Response("<h1>x</h1>", { headers: { "X-Jobi-Html": "1" } }));
    expect((await worker.fetch(new Request("https://lumen.appjobi.com/sitemap.xml"), {}, p.ctx)).status).toBe(503);
    const pred = p.volani.length;
    for (const c of ["/oprava/", "/oprava/A", "/oprava/a/b", "/oprava/..%2f", `/oprava/${"a".repeat(81)}`, "/sitemap.xml/x"]) {
      expect((await worker.fetch(new Request(`https://lumen.appjobi.com${c}`), {}, p.ctx)).status).toBe(404);
    }
    expect(p.volani).toHaveLength(pred);
  });
});

describe("Worker: vyhrazené subdomény nejsou weby servisů", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("každou vyhrazenou adresu pustí beze změny na její původ, 404 webu nevrací", async () => {
    const volani: string[] = [];
    vi.stubGlobal("caches", { default: { match: async () => undefined, put: async () => {} } });
    vi.stubGlobal("fetch", async (u: string | Request) => { volani.push(typeof u === "string" ? u : u.url); return new Response("puvod", { status: 200 }); });
    const ctx = { waitUntil: () => {} };
    expect(REZERVOVANE_ADRESY.has("capture")).toBe(true);
    for (const nazev of REZERVOVANE_ADRESY) {
      if (nazev === "api") continue; // api.appjobi.com obsluhuje Worker sám
      volani.length = 0;
      const adresa = `https://${nazev}.appjobi.com/?ticket=1&token=2`;
      const r = await worker.fetch(new Request(adresa), {}, ctx);
      expect(r.status, nazev).toBe(200);
      expect(await r.text(), nazev).toBe("puvod");
      expect(volani, nazev).toEqual([adresa]);
    }
  });

  it("nevyhrazená adresa je dál web servisu", async () => {
    const volani: string[] = [];
    vi.stubGlobal("caches", { default: { match: async () => undefined, put: async () => {} } });
    vi.stubGlobal("fetch", async (u: string | Request) => { volani.push(typeof u === "string" ? u : u.url); return new Response("x", { status: 404 }); });
    const r = await worker.fetch(new Request("https://lumen.appjobi.com/"), {}, { waitUntil: () => {} });
    expect(r.status).toBe(404);
    expect(volani[0]).toContain("public-site?service=lumen");
  });

  it("servis s vyhrazenou adresou web mít nemůže", () => {
    for (const nazev of ["capture", "admin", "staging", "servisadmin", "rezervace"]) expect(prekazkaAdresyWebu(nazev), nazev).toContain("vyhrazená");
  });
});
