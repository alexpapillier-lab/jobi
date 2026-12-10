import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import {
  CENA_POBOCKY, CENA_SMS_BALICKU, DOPLNKY, SLEVA_ROCNI_PCT, SMS_V_BALICKU, TARIFY, ZKUSEBNI_MODULY,
  cenaMesicne, cenaRocni, doporuceniTarifu, narokyTarifu, normalizujDoplnky, usporaRocne,
  type Predplatne,
} from "./cenik";

const koren = join(__dirname, "..", "..");

/** Webová kalkulačka (web/kalkulacka.js) spuštěná bez prohlížeče. */
function kalkulacka() {
  const kod = readFileSync(join(koren, "web", "kalkulacka.js"), "utf8");
  const ctx: Record<string, unknown> = {};
  vm.runInNewContext(kod, { globalThis: ctx, window: ctx, Math, Number });
  return ctx.JobiKalkulacka as {
    CENIK: Record<string, unknown>;
    spocitej: (v: Predplatne) => { mesicne: number; rocne: number; uspora: number };
    doporuceni: (v: Predplatne) => { tarif: { kod: string }; mesicne: number } | null;
  };
}

// Zadání 7. 12. 2026, bod 11 – stejné scénáře ověřuje supabase/tests/tarify_doplnky.sql.
const SCENARE: Array<[string, Predplatne, number]> = [
  ["Starter bez doplňků", { tarif: "starter" }, 590],
  ["Starter + Jobi Web", { tarif: "starter", doplnky: ["web"] }, 789],
  ["Starter + účetní integrace", { tarif: "starter", doplnky: ["ucetni"] }, 789],
  ["Starter + Jobi Web + účetní", { tarif: "starter", doplnky: ["web", "ucetni"] }, 988],
  ["Business", { tarif: "business" }, 1490],
  ["Business + API", { tarif: "business", doplnky: ["api"] }, 1980],
  ["Enterprise", { tarif: "enterprise" }, 2490],
  // Dvojí fakturace: doplněk v ceně se neúčtuje, nedostupný se nedá koupit.
  ["Business + Jobi Web + účetní (v ceně)", { tarif: "business", doplnky: ["web", "ucetni"] }, 1490],
  ["Enterprise + všechny doplňky (v ceně)", { tarif: "enterprise", doplnky: ["web", "ucetni", "api"] }, 2490],
  ["Starter + API (nelze)", { tarif: "starter", doplnky: ["api"] }, 590],
  ["Starter + pobočky (nelze)", { tarif: "starter", pobocky: 3 }, 590],
  ["Business + 2 pobočky + 3× SMS + API", { tarif: "business", pobocky: 2, sms: 3, doplnky: ["api", "api"] }, 1490 + 980 + 747 + 490],
  ["Enterprise + 100 SMS", { tarif: "enterprise", sms: 1 }, 2739],
  ["Starter + 100 SMS", { tarif: "starter", sms: 1 }, 839],
];

describe("ceník: zadané scénáře", () => {
  for (const [nazev, p, cena] of SCENARE) {
    it(`${nazev}: ${cena} Kč`, () => expect(cenaMesicne(p)).toBe(cena));
  }

  it("roční sleva 15 % i z doplňků, zaokrouhluje se až součet (jako jobi_cena_rocni)", () => {
    expect(SLEVA_ROCNI_PCT).toBe(15);
    expect(cenaRocni(590)).toBe(6018);
    expect(cenaRocni(789)).toBe(8048);
    expect(cenaRocni(988)).toBe(10078);
    expect(cenaRocni(1980)).toBe(20196);
    expect(cenaRocni(2490)).toBe(25398);
    expect(usporaRocne(1490)).toBe(2682);
  });

  it("balíček 100 SMS segmentů stojí 249 Kč, v ceně zůstává 300 (Business) a 600 (Enterprise)", () => {
    expect(CENA_SMS_BALICKU).toBe(249);
    expect(SMS_V_BALICKU).toBe(100);
    expect(TARIFY.map((t) => t.smsVCene)).toEqual([0, 300, 600]);
    expect(cenaRocni(839)).toBe(8558);
    expect(cenaRocni(2739)).toBe(27938);
  });

  it("migrace nepřepočítává uložené ceny servisů (individuální podmínky zůstávají)", () => {
    const sql = readFileSync(join(koren, "supabase", "migrations", "20261210100000_tarify_doplnky.sql"), "utf8");
    // Jediný zápis do platby_nastaveni je uvnitř jobi_faktura_vystav (smaže žádost), cenu nemění nic.
    const zapisy = [...sql.matchAll(/update\s+public\.platby_nastaveni\s+set\s+([^;]*);/gi)].map((m) => m[1]);
    expect(zapisy.every((z) => /^zadost_at = null/.test(z))).toBe(true);
  });

  it("doplněk zdarma dává nárok, ale neúčtuje se", () => {
    expect(cenaMesicne({ tarif: "starter", doplnky: ["web", "ucetni"], zdarma: ["web"] })).toBe(789);
    expect(narokyTarifu({ tarif: "starter", doplnky: ["web"] })).toHaveProperty("web_cenik");
  });

  it("evidují se jen doplňky, které se k tarifu dokupují", () => {
    expect(normalizujDoplnky("starter", ["api", "web", "web", "ucetni"])).toEqual(["ucetni", "web"]);
    expect(normalizujDoplnky("business", ["web", "api"])).toEqual(["api"]);
    expect(normalizujDoplnky("enterprise", ["web", "ucetni", "api"])).toEqual([]);
    expect(normalizujDoplnky(null, ["web"])).toEqual([]);
  });
});

describe("nároky tarifů (jako jobi_tarif_naroky)", () => {
  it("Starter: bez týmu, Jobi Webu, účetních a API; 1 uživatel", () => {
    expect(narokyTarifu({ tarif: "starter" })).toEqual({ access: null, invoices: null, members: 1 });
  });
  it("Jobi Web nedává API a API nedává Jobi Web", () => {
    const web = narokyTarifu({ tarif: "starter", doplnky: ["web"] });
    expect(Object.keys(web)).toEqual(expect.arrayContaining(["web_formulare", "web_cenik", "rezervace_ceny"]));
    expect(web).not.toHaveProperty("api_catalog");
    expect(web).not.toHaveProperty("api_inventory");
    const api = narokyTarifu({ tarif: "business", doplnky: ["api"] });
    expect(api).toHaveProperty("api_catalog");
    expect(api).toHaveProperty("api_inventory");
  });
  it("Business: tým, IČO, reporty, účetní a Jobi Web v ceně, uživatelé bez omezení", () => {
    const n = narokyTarifu({ tarif: "business" });
    for (const m of ["tym", "vice_ico", "pdf_reporty", "accounting", "web_formulare", "web_cenik", "rezervace_ceny"]) expect(n).toHaveProperty(m, null);
    expect(n.members).toBeNull();
    expect(n.sms).toBe(300);
    expect(n.branches).toBe(1);
    expect(n).not.toHaveProperty("api_catalog");
    expect(n).not.toHaveProperty("consolidated");
  });
  it("Enterprise: API, souhrnné statistiky, 2 pobočky, 600 SMS", () => {
    const n = narokyTarifu({ tarif: "enterprise", pobocky: 1, sms: 2 });
    expect(n).toHaveProperty("api_catalog", null);
    expect(n).toHaveProperty("consolidated", null);
    expect(n.branches).toBe(3);
    expect(n.sms).toBe(800);
  });
  it("zkušební období: vše kromě SMS a souhrnných statistik", () => {
    expect(ZKUSEBNI_MODULY).toEqual(expect.arrayContaining(["web_formulare", "web_cenik", "rezervace_ceny", "accounting", "api_catalog", "api_inventory", "tym", "vice_ico", "pdf_reporty"]));
    expect(ZKUSEBNI_MODULY).not.toContain("sms");
    expect(ZKUSEBNI_MODULY).not.toContain("consolidated");
  });
});

describe("doporučení vyššího tarifu", () => {
  it("Starter s doplňky a SMS: Business vyjde levněji", () => {
    const d = doporuceniTarifu({ tarif: "starter", doplnky: ["web", "ucetni"], sms: 3 });
    expect(d?.tarif).toBe("business");
    expect(d?.mesicne).toBe(1490);
    expect(d?.soucasne).toBe(590 + 398 + 747);
  });
  it("Business s API a pobočkami: Enterprise vyjde levněji", () => {
    const d = doporuceniTarifu({ tarif: "business", doplnky: ["api"], pobocky: 1, sms: 3 });
    expect(d?.tarif).toBe("enterprise");
    expect(d?.mesicne).toBe(2490);
  });
  it("když se nevyplatí, nic nedoporučí", () => {
    expect(doporuceniTarifu({ tarif: "starter", doplnky: ["web", "ucetni"] })).toBeNull();
    expect(doporuceniTarifu({ tarif: "business", doplnky: ["api"] })).toBeNull();
    expect(doporuceniTarifu({ tarif: "enterprise", sms: 5 })).toBeNull();
  });
});

describe("web/kalkulacka.js má stejný ceník a počítá stejně jako aplikace", () => {
  const k = kalkulacka();

  it("blok CENIK odpovídá src/lib/cenik.ts", () => {
    expect(k.CENIK).toEqual({
      tarify: TARIFY,
      doplnky: DOPLNKY.map(({ kod, nazev, cena, dokoupitK, vCene }) => ({ kod, nazev, cena, dokoupitK, vCene })),
      cenaPobocky: CENA_POBOCKY,
      cenaSmsBalicku: CENA_SMS_BALICKU,
      smsVBalicku: SMS_V_BALICKU,
      slevaRocniPct: SLEVA_ROCNI_PCT,
    });
  });

  for (const [nazev, p, cena] of SCENARE) {
    it(`kalkulačka: ${nazev}`, () => {
      const r = k.spocitej(p);
      expect(r.mesicne).toBe(cena);
      expect(r.rocne).toBe(cenaRocni(cena));
      expect(r.uspora).toBe(usporaRocne(cena));
    });
  }

  it("kalkulačka: všechny kombinace tarifů, doplňků, poboček, SMS a ročního předplatného", () => {
    // Doplněk, který se k tarifu nedokupuje (zvolený u jiného tarifu), se nikdy nezapočítá.
    const kody = DOPLNKY.map((d) => d.kod);
    let n = 0;
    for (const t of TARIFY) for (let m = 0; m < 1 << kody.length; m++) for (const pobocky of [0, 1, 3]) for (const sms of [0, 2]) {
      const doplnky = kody.filter((_, i) => m & (1 << i));
      const p: Predplatne = { tarif: t.kod, doplnky, pobocky, sms };
      const r = k.spocitej(p);
      const mesicne = cenaMesicne({ ...p, doplnky: normalizujDoplnky(t.kod, doplnky) });
      expect(r.mesicne, JSON.stringify(p)).toBe(mesicne);
      expect(r.rocne).toBe(cenaRocni(mesicne));
      expect(r.uspora).toBe(usporaRocne(mesicne));
      const nekupovane = DOPLNKY.filter((d) => doplnky.includes(d.kod) && !d.dokoupitK.includes(t.kod));
      for (const d of nekupovane) expect(JSON.stringify(r)).not.toContain(`"nazev":"${d.nazev}","cena"`);
      n++;
    }
    expect(n).toBe(TARIFY.length * 8 * 6);
  });

  it("kalkulačka doporučuje stejně jako aplikace", () => {
    for (const p of [
      { tarif: "starter", doplnky: ["web", "ucetni"], sms: 3 },
      { tarif: "business", doplnky: ["api"], pobocky: 1, sms: 3 },
      { tarif: "starter", doplnky: ["web"] },
      { tarif: "business", sms: 4 },
    ] as Predplatne[]) {
      const a = doporuceniTarifu(p);
      const w = k.doporuceni(p);
      expect(w?.tarif.kod ?? null).toBe(a?.tarif ?? null);
      expect(w?.mesicne ?? null).toBe(a?.mesicne ?? null);
    }
  });
});

describe("ceník na webu (/cenik) odpovídá ceníku aplikace", () => {
  const html = readFileSync(join(koren, "web", "cenik.html"), "utf8").replace(/&nbsp;/g, " ");
  const uvod = readFileSync(join(koren, "web", "index.html"), "utf8").replace(/&nbsp;/g, " ");
  const kc = (n: number) => `${n.toLocaleString("cs-CZ").replace(/\s/g, " ")} Kč`;

  it("ceny tarifů měsíčně i ročně (na /cenik i v kartách tarifů na úvodu)", () => {
    for (const t of TARIFY) {
      for (const h of [html, uvod]) {
        expect(h).toContain(kc(t.cena));
        expect(h).toContain(kc(cenaRocni(t.cena)));
      }
    }
  });
  it("ceny doplňků, pobočky a SMS", () => {
    for (const d of DOPLNKY) expect(html).toMatch(new RegExp(`${d.nazev}[\\s\\S]{0,400}${d.cena} Kč`));
    expect(html).toContain(`${CENA_POBOCKY} Kč`);
    expect(html).toContain(`${CENA_SMS_BALICKU} Kč`);
  });
  it("kalkulačka je na stránce", () => {
    expect(html).toContain('id="kalkulacka"');
    expect(html).toMatch(/<script src="\/kalkulacka\.js/);
  });
  it("kalkulačka: karta pro každý tarif a doplněk, tlačítka −/+ a CTA", () => {
    for (const t of TARIFY) expect(html).toContain(`name="k-tarif" value="${t.kod}"`);
    for (const d of DOPLNKY) expect(html).toContain(`name="k-doplnek" value="${d.kod}"`);
    expect(html.match(/class="cp-btn" data-krok/g)?.length).toBe(4);
    expect(html).toMatch(/class="btn btn-primary calc-cta" href="\/servis\/\?registrace=1">Vyzkoušet na 30 dní zdarma/);
    expect(html).toMatch(/<link rel="stylesheet" href="\/kalkulacka\.css/);
  });
});

describe("serverové brány v edge funkcích (tarify a doplňky 12/2026)", () => {
  const cti = (p: string) => readFileSync(join(koren, p), "utf8");
  it("PDF reporty: plánované i ruční odeslání vyžaduje pdf_reporty", () => {
    const k = cti("supabase/functions/statistics-report-send/index.ts");
    expect(k).toContain('p_module: "pdf_reporty"');
    expect(k.match(/await maReporty\(svc,/g)?.length).toBe(2);
  });
  it("pokročilá oprávnění: přidání vyžaduje tym, odebrání ne", () => {
    const k = cti("supabase/functions/team-set-capabilities/index.ts");
    expect(k).toMatch(/v === true && stare\[k\] !== true/);
    expect(k).toContain('p_module: "tym"');
  });
  it("Jobi Web a API jsou oddělené nároky", () => {
    expect(cti("supabase/functions/public-order-form/index.ts")).toContain('p_module: "web_formulare"');
    expect(cti("supabase/functions/public-catalog/index.ts")).toContain('["web_cenik", "rezervace_ceny", "api_catalog"]');
    expect(cti("supabase/functions/public-booking/index.ts")).toContain('["rezervace_ceny", "api_catalog"]');
    expect(cti("supabase/functions/public-inventory/index.ts")).toContain("api_inventory");
    expect(cti("supabase/functions/public-inventory/index.ts")).not.toContain("web_cenik");
  });
});
