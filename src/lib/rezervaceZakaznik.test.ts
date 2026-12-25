import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  htmlPripominky,
  htmlZmenyServisu,
  jeCasPripominky,
  MAX_ZMEN_ZAKAZNIKEM,
  muzeZmenit,
  nastaveniZConfigu,
  odkazZmeny,
  smsPripominky,
  type ZaznamHistorie,
} from "../../supabase/functions/_shared/rezervaceServis";
import { mailZakaznikoviHtml } from "../../supabase/functions/_shared/bookingMail";
import { htmlOznameni } from "../../supabase/functions/_shared/rezervaceOznameni";
import { adresaRamu, overTurnstile, turnstileKonfig } from "../../supabase/functions/_shared/turnstile";
import { popisHistorie, popisOznameni } from "./rezervace";

const servis = { name: "Servis <b>", email: "s@example.com", telefon: "777 111 222", adresa: "Hlavní 1, Plzeň" };
const zdroj = (p: string) => readFileSync(p, "utf8");

describe("B2 – odkaz pro zákazníka", () => {
  const ted = new Date("2026-12-10T08:00:00Z");
  const r = (o: Partial<Parameters<typeof muzeZmenit>[0]> = {}) => ({ status: "confirmed", preferred_at: "2026-12-11T09:00:00Z", created_at: "2026-12-01T00:00:00Z", historie: [], ...o });

  it("platí jen pro otevřenou rezervaci a jen do hodiny před termínem", () => {
    expect(muzeZmenit(r(), ted).ok).toBe(true);
    expect(muzeZmenit(r({ status: "new" }), ted).ok).toBe(true);
    expect(muzeZmenit(r({ status: "cancelled" }), ted).ok).toBe(false);
    expect(muzeZmenit(r({ status: "converted" }), ted).ok).toBe(false);
    expect(muzeZmenit(r({ preferred_at: "2026-12-10T08:50:00Z" }), ted).ok).toBe(false);
    expect(muzeZmenit(r({ preferred_at: "2026-12-10T09:05:00Z" }), ted).ok).toBe(true);
  });

  it("bez termínu 30 dní od vytvoření, nejvýš 5 změn", () => {
    expect(muzeZmenit(r({ preferred_at: null, created_at: "2026-11-20T00:00:00Z" }), ted).ok).toBe(true);
    expect(muzeZmenit(r({ preferred_at: null, created_at: "2026-11-01T00:00:00Z" }), ted).ok).toBe(false);
    const h: ZaznamHistorie[] = Array.from({ length: MAX_ZMEN_ZAKAZNIKEM }, () => ({ at: "x", kdo: "zakaznik", akce: "presunul", z: null, na: null }));
    expect(muzeZmenit(r({ historie: h }), ted).ok).toBe(false);
  });

  it("odkaz je v potvrzení i v oznámení o potvrzení, ne u zrušení", () => {
    const odkaz = odkazZmeny("3e2e0000-1111-4111-8111-000000000001");
    expect(odkaz).toBe("https://appjobi.com/rezervace/?t=3e2e0000-1111-4111-8111-000000000001");
    const data = { preferred_at: "2026-12-14T09:00:00Z", model_name: null, repair_name: null, oprava_z_ceniku: false };
    expect(htmlOznameni("potvrzeno", servis, data, odkaz)).toContain(`href="${odkaz}"`);
    expect(htmlOznameni("zruseno", servis, data, odkaz)).not.toContain(odkaz);
    const potvrzeni = mailZakaznikoviHtml(servis, { customer_name: "x", customer_phone: "1", customer_email: null, device_label: "d", repair_name: null, model_name: null, price_estimate: null, preferred_at: null, note: null, odkaz_zmeny: odkaz });
    expect(potvrzeni).toContain(`href="${odkaz}"`);
  });

  it("e-mail servisu escapuje údaje z formuláře", () => {
    const z: ZaznamHistorie = { at: "2026-12-10T08:00:00Z", kdo: "zakaznik", akce: "presunul", z: "2026-12-11T09:00:00Z", na: "2026-12-14T13:00:00Z" };
    const html = htmlZmenyServisu(z, { customer_name: "<img src=x onerror=alert(1)>", customer_phone: "1", device_label: "<script>" });
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<script>");
    expect(html).toContain("pondělí 14. prosince 2026 v 14:00");
    const zrusil = (kdy: string | null) => htmlZmenyServisu({ ...z, akce: "zrusil", z: kdy, na: null }, { customer_name: "A", customer_phone: "1", device_label: "B" });
    expect(zrusil("2026-12-16T09:00:00Z")).toContain("Zákazník zrušil rezervaci na středu 16. prosince 2026 v 10:00.");
    expect(zrusil(null)).toContain("Zákazník zrušil rezervaci bez termínu.");
    expect(popisHistorie(z)).toMatch(/^Zákazník sám přesunul termín z .* na .* – potvrďte ho · /);
    expect(popisHistorie({ ...z, akce: "zrusil" })).toMatch(/^Zákazník sám zrušil rezervaci/);
  });

  it("rezervace-zakaznik: limit, pravidla termínu a podmíněný zápis", () => {
    const f = zdroj("supabase/functions/rezervace-zakaznik/index.ts");
    expect(f).toContain('p_kanal: "booking-zmena"');
    expect(f.indexOf("chybaTerminu(d, nastaveni)")).toBeLessThan(f.indexOf(".update(zmena)"));
    expect(f).toMatch(/\.update\(zmena\)[\s\S]{0,120}\.eq\("zmena_token", token\)[\s\S]{0,60}\.in\("status", \["new", "confirmed"\]\)/);
    // GET nic nemění (skenery odkazů)
    expect(f.indexOf('if (req.method === "GET")')).toBeLessThan(f.indexOf(".update("));
  });
});

describe("B3 – připomínka den předem", () => {
  it("zítřejší termín, od 9:00 pražského času, ne těsně před termínem", () => {
    const termin = "2026-12-11T09:00:00Z"; // pá 11. 12. 10:00 Praha
    expect(jeCasPripominky(termin, new Date("2026-12-10T07:30:00Z"))).toBe(false); // 8:30
    expect(jeCasPripominky(termin, new Date("2026-12-10T08:15:00Z"))).toBe(true); // 9:15
    expect(jeCasPripominky(termin, new Date("2026-12-10T18:15:00Z"))).toBe(true); // 19:15
    expect(jeCasPripominky(termin, new Date("2026-12-10T21:15:00Z"))).toBe(false); // 22:15 – v noci se nepíše
    expect(jeCasPripominky(termin, new Date("2026-12-09T10:15:00Z"))).toBe(false); // dva dny předem
    expect(jeCasPripominky("2026-12-11T00:30:00Z", new Date("2026-12-10T22:15:00Z"))).toBe(false); // za 2 h 15
  });

  it("text bez volného textu formuláře, s odkazem", () => {
    const html = htmlPripominky(servis, { preferred_at: "2026-12-11T09:00:00Z", model_name: "iPhone <13>", repair_name: "ručně psaný podvod.cz", oprava_z_ceniku: false }, odkazZmeny("abc"));
    expect(html).toContain("iPhone &lt;13&gt;");
    expect(html).not.toContain("podvod.cz");
    expect(html).toContain("https://appjobi.com/rezervace/?t=abc");
    expect(smsPripominky(servis, "2026-12-11T09:00:00Z")).toBe("Servis <b>: připomínáme zítřejší rezervaci – pá 11. 12. v 10:00. Těšíme se na vás. Tel. 777 111 222");
    expect(popisOznameni({ akce: "pripomenuto", at: "2026-12-10T08:15:00Z", termin: null, email: "odeslano", sms: "nepozadano" }).text).toMatch(/^Zákazník dostal připomínku e-mailem/);
  });

  it("SMS připomínky jen se zapnutou připomínkou", () => {
    expect(nastaveniZConfigu({ pripominkaSms: true }).pripominkaSms).toBe(false);
    expect(nastaveniZConfigu({ pripominka: true, pripominkaSms: true }).pripominkaSms).toBe(true);
    expect(nastaveniZConfigu(undefined).pripominka).toBe(false);
  });

  it("funkce: tajemství, zabrání rezervace před odesláním, nastavení servisu", () => {
    const f = zdroj("supabase/functions/rezervace-pripominka/index.ts");
    expect(f.indexOf("overitTajemstvi(svc")).toBeLessThan(f.indexOf('.from("bookings")'));
    const zabrani = f.indexOf('.is("pripominka_at", null).eq("preferred_at"');
    expect(zabrani).toBeGreaterThan(-1);
    expect(zabrani).toBeLessThan(f.indexOf("resendFetch("));
    expect(zabrani).toBeLessThan(f.indexOf("await posliSms(svc"));
    expect(f).toContain("servis.nastaveni.pripominka");
    // Servisy s vypnutou připomínkou nesmí zaplnit strop jednoho běhu.
    expect(f.indexOf('.in("service_id", servisyId)')).toBeGreaterThan(-1);
    expect(f.indexOf('.in("service_id", servisyId)')).toBeLessThan(f.indexOf(".limit(MAX_NA_BEH)"));
    expect(f).toContain('druh: "rezervace"');
    expect(f).toContain('p_ucel: "servisni"');
  });

  it("plánovač: tik s tajemstvím z Vaultu, jen když je co připomínat", () => {
    const m = zdroj("supabase/migrations/20270105100000_rezervace_zakaznik.sql");
    expect(m).toContain("cron.schedule('jobi-rezervace-pripominka'");
    expect(m).toContain("revoke all on function public.rezervace_pripominka_cron_secret() from public, anon, authenticated");
    expect(m).toMatch(/if not exists \(\s*select 1 from public\.bookings/);
  });
});

describe("D1 – roboti", () => {
  const env = (o: Record<string, string>) => (k: string) => o[k];
  it("bez klíčů vypnuto, s klíči adresa rámu na appjobi.com", () => {
    expect(turnstileKonfig(env({}))).toBeNull();
    expect(turnstileKonfig(env({ TURNSTILE_SITE_KEY: "0x4AAAAAAA" }))).toBeNull();
    expect(turnstileKonfig(env({ TURNSTILE_SITE_KEY: "zlý\"klíč", TURNSTILE_SECRET_KEY: "s" }))).toBeNull();
    const k = turnstileKonfig(env({ TURNSTILE_SITE_KEY: "0x4AAAAAAA", TURNSTILE_SECRET_KEY: "tajne" }))!;
    expect(adresaRamu(k)).toBe("https://appjobi.com/overeni/?k=0x4AAAAAAA");
  });

  it("ověření tokenu: úspěch, cizí doména, odmítnutí, výpadek", async () => {
    const k = turnstileKonfig(env({ TURNSTILE_SITE_KEY: "0x4AAAAAAA", TURNSTILE_SECRET_KEY: "tajne" }))!;
    const odpoved = (telo: unknown, status = 200) => (async () => new Response(JSON.stringify(telo), { status })) as unknown as typeof fetch;
    expect(await overTurnstile(k, "tok", null, odpoved({ success: true, hostname: "appjobi.com" }))).toEqual({ ok: true });
    expect((await overTurnstile(k, "tok", null, odpoved({ success: true, hostname: "zly.cz" }))).ok).toBe(false);
    const ne = await overTurnstile(k, "tok", null, odpoved({ success: false, "error-codes": ["invalid-input-response"] }));
    expect(ne).toEqual({ ok: false, nedostupne: false, duvod: "invalid-input-response" });
    expect(await overTurnstile(k, "", null, odpoved({ success: true }))).toMatchObject({ ok: false, nedostupne: false });
    const pad = (async () => { throw new Error("síť"); }) as unknown as typeof fetch;
    expect(await overTurnstile(k, "tok", null, pad)).toMatchObject({ ok: false, nedostupne: true });
    expect(await overTurnstile(k, "tok", null, odpoved({}, 503))).toMatchObject({ ok: false, nedostupne: true });
  });

  it("public-booking: denní strop na servis a ověření před zápisem", () => {
    const f = zdroj("supabase/functions/public-booking/index.ts");
    expect(f).toContain("LIMIT_NA_SERVIS_DEN = 100");
    expect(f).toMatch(/pocet\(svc, "booking", `servis:\$\{servis\.id\}`, 24 \* 60\)/);
    expect(f.indexOf("overTurnstile(turnstile")).toBeLessThan(f.indexOf('.from("bookings").insert('));
    expect(f).toContain("overeni: turnstile ? adresaRamu(turnstile) : null");
  });

  it("rám pro widget smí do cizích stránek, stránka rezervace ne", () => {
    const h = zdroj("web/_headers");
    const blok = (cesta: string) => h.slice(h.indexOf(`\n${cesta}\n`), h.indexOf("\n\n", h.indexOf(`\n${cesta}\n`) + 2));
    expect(blok("/overeni/*")).toContain("frame-ancestors *");
    expect(blok("/overeni/*")).toContain("script-src 'self' https://challenges.cloudflare.com");
    expect(blok("/overeni/*")).not.toContain("X-Frame-Options");
    expect(blok("/rezervace/*")).toContain("frame-ancestors 'none'");
    expect(blok("/rezervace/*")).toContain("Referrer-Policy: no-referrer");
  });
});
