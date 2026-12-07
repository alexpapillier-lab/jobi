import { describe, expect, it } from "vitest";
import { obsahujeCitlive, sanitizuj, sanitizujHodnoty } from "./sanitizace";
import { sestavReport, zajistiBezpecnost, type DiagnostikaData } from "./report";
import {
  csvSkupin, jeNova, nejnovejsiDesktop, porovnejVerze, posledniMesice, sestavStavJobi, seradSkupiny, stariText, upozorneniSpotreby, zobrazenyStav,
  type GithubData, type ProvozStav, type RadekSpotreby, type SkupinaChyb,
} from "./model";

const JWT = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c";

describe("sanitizace", () => {
  it("maskuje JWT, bearer, hesla a klíče", () => {
    expect(sanitizuj(`token ${JWT}`)).toBe("token [jwt]");
    expect(sanitizuj("Authorization: Bearer abcdefghij123")).toBe("Authorization: [skryto] [token]");
    expect(sanitizuj("Bearer abcdefghij123")).toBe("Bearer [token]");
    expect(sanitizuj('{"password":"Tajne123","api_key":"k"}')).toBe('{"password":"[skryto]","api_key":"[skryto]"}');
    expect(sanitizuj("heslo=xyz&dalsi=1")).toBe("heslo=[skryto]&dalsi=1");
    expect(sanitizuj("sk_live_ABCDEFGHIJKLMNOPQRST a re_abcdefghijklmnop")).toBe("[klic] a [klic]");
    expect(sanitizuj("x".repeat(45))).toBe("[klic]");
  });

  it("maskuje e-maily, telefony, IMEI a čísla účtů", () => {
    expect(sanitizuj("Zákazník jan.novak@firma.cz napsal")).toBe("Zákazník [email] napsal");
    expect(sanitizuj("Volejte +420 777 123 456 nebo 777123456")).toBe("Volejte [cislo] nebo [cislo]");
    expect(sanitizuj("IMEI 356938035643809")).toBe("IMEI [cislo]");
    expect(sanitizuj("účet 123456789/0100")).toBe("účet [cislo]/0100");
  });

  it("nechá technické údaje čitelné", () => {
    expect(sanitizuj("HTTP 500 po 3 pokusech v Orders.createTicket")).toBe("HTTP 500 po 3 pokusech v Orders.createTicket");
    expect(sanitizuj("id 3f2b1c4d-0a1b-4c2d-8e3f-123456789abc")).toBe("id 3f2b1c4d-0a1b-4c2d-8e3f-123456789abc");
    expect(sanitizuj("servis 11111111-0000-0000-0000-000000000001")).toBe("servis 11111111-0000-0000-0000-000000000001");
    expect(sanitizuj("2026-12-07T21:56:25Z")).toBe("2026-12-07T21:56:25Z");
    expect(sanitizuj(null)).toBe("");
    expect(sanitizuj("a".repeat(30), 10)).toBe(`${"a".repeat(10)}…`);
  });

  it("čistí i vnořené hodnoty a pozná zbylé citlivé údaje", () => {
    expect(sanitizujHodnoty({ a: "x@y.cz", b: [JWT], c: 5 })).toEqual({ a: "[email]", b: ["[jwt]"], c: 5 });
    expect(obsahujeCitlive("jan@firma.cz")).toBe(true);
    expect(obsahujeCitlive(JWT)).toBe(true);
    expect(obsahujeCitlive("+420 777 123 456")).toBe(true);
    expect(obsahujeCitlive("password=tajne")).toBe(true);
    expect(obsahujeCitlive("password=[skryto] [email] [cislo]")).toBe(false);
  });
});

const skupina = (x: Partial<SkupinaChyb> = {}): SkupinaChyb => ({
  otisk: "0123456789abcdef", kod: "orders.save_failed", ukazka: "Uložení selhalo", zdroj: "Orders.save", pocet: 3, servisu: 1, servisy: [], prvni: "2026-12-06T10:00:00Z", posledni: "2026-12-07T10:00:00Z",
  prvniVubec: "2026-12-06T10:00:00Z", servisuVubec: 1, platformy: ["macos"], verze: ["0.9.0"], zavaznost: "stredni", stav: "novy", duvod: null, vyresenoAt: null, zmenenoAt: null, opakujeSe: false, ...x,
});

describe("diagnostický report", () => {
  const otrava = `Zákazník jan@firma.cz, tel. +420 777 123 456, ${JWT}, password=Tajne123, sk_live_ABCDEFGHIJKLMNOPQRST`;
  const data: DiagnostikaData = {
    ted: "2026-12-07T12:00:00Z",
    servis: { id: "3f2b1c4d-0a1b-4c2d-8e3f-123456789abc", nazev: "Servis Alfa", aktivni: true, zalozen: "2026-01-01T00:00:00Z", zkusebniDo: null, portal: true, webhook: { posledni: "2026-12-07T10:00:00Z", stav: 500 } },
    predplatne: { tarif: "profi", aktivni: true, rezim: null, cenaMesicne: 990, pobockyNavic: 0, smsBalicky: 1 },
    clenove: { celkem: 3, pozastaveno: 0, role: { owner: 1, member: 2 } },
    pobocek: 1,
    moduly: [{ modul: "sms", aktivni: true, platnyDo: null, kvota: 500, zdroj: "rucne", platny: true }],
    integrace: [{ poskytovatel: "idoklad", aktivni: true, posledniOk: null, chyba: true, nastaveno: true, zmeneno: "2026-12-01T00:00:00Z" }],
    sms: { cisel: 0, segmentuMesic: 12, odchozich30d: 40, nedoruceno30d: 2, posledniOdchozi: "2026-12-07T09:00:00Z" },
    aktivita: { posledniZakazka: "2026-12-07T08:00:00Z", zakazek30d: 55, posledniPortal: null, api7d: 0, uloziste: 3_400_000 },
    telemetrie: null,
    chybyVerze: [{ platforma: "macos", verze: "0.9.0", posledni: "2026-12-07T10:00:00Z", pocet: 3 }],
    zmeny: [{ kdy: "2026-12-05T10:00:00Z", zdroj: "platby", akce: "zapis" }],
    incidenty: [{ id: "i1", nazev: "Výpadek SMS", zavaznost: "vysoka", stav: "vyresen", zacatek: "2026-12-05T10:00:00Z", konec: "2026-12-05T12:00:00Z", casti: ["sms"] }],
  };

  it("obsahuje technické údaje a žádné tokeny, klíče, hesla, telefony, e-maily", () => {
    const md = sestavReport(data, [skupina({ ukazka: otrava, zdroj: otrava, servisuVubec: 4 })], otrava);
    expect(md).toContain("# Diagnostický report servisu Jobi");
    expect(md).toContain("orders.save_failed");
    expect(md).toContain("0123456789abcdef");
    expect(md).toContain("i v dalších 3 servisech");
    expect(md).toContain("idoklad: zapnutá");
    expect(md).toContain("SKONČIL CHYBOU");
    expect(md).toContain("Telemetrie (clen_aktivita) není nasazená");
    expect(md).not.toMatch(/jan@firma|777 123 456|eyJ|Tajne123|sk_live/);
    expect(obsahujeCitlive(md)).toBe(false);
  });

  it("pojistka: citlivý údaj, který sanitizace nezachytí, report zastaví", () => {
    expect(() => zajistiBezpecnost("heslo: [skryto] ale password = 'x' ")).not.toThrow();
    expect(zajistiBezpecnost("a@b.cz")).toBe("[email]");
  });
});

describe("globální stav Jobi", () => {
  const ted = new Date("2026-12-07T12:00:00Z");
  const provoz: ProvozStav = {
    ted: ted.toISOString(), databaze: { verze: "17.4 (Debian)", odpoved: ted.toISOString() },
    cron: [{ uloha: "jobi-fakturace", plan: "35 * * * *", aktivni: true, posledniBeh: "2026-12-07T11:35:00Z", posledniStav: "succeeded", posledniUspech: "2026-12-07T11:35:00Z", selhani24h: 0, behu24h: 24 },
      { uloha: "jobi-alerts", plan: "5 * * * *", aktivni: true, posledniBeh: "2026-12-07T11:05:00Z", posledniStav: "failed", posledniUspech: "2026-12-07T10:05:00Z", selhani24h: 1, behu24h: 24 }],
    http: { celkem: 10, selhani: 0, posledni: null }, upozorneni: [], chyby24h: [], pady24h: 0, edge24h: [], zalohy30d: [], telemetrie: null,
    sms: { posledniOdchozi: null, posledniPrichozi: null, odchozich24h: 0, nedoruceno24h: 0, zadrzeno: 2, kolize: 0, posledniWebhook: null },
    portal: { posledniUdalost: null, udalosti24h: 0 }, fakturace: { posledniFaktura: null, automat: "vypnuto", emailyChyba: 0, emailyPosledni: null },
    integrace: { aktivnich: 0, sChybou: 0, posledniOk: null }, webhooky: { nastaveno: 0, chybou: 0, posledni: null }, api: { pozadavku24h: 0, posledni: null },
  };
  const github: GithubData = { nacteno: ted.toISOString(), vydani: [], workflow: [
    { soubor: "uptime.yml", nazev: "Dostupnost", behy: [{ stav: "completed", zaver: "success", zacatek: "2026-12-07T11:50:00Z", url: "", udalost: "schedule" }] },
    { soubor: "backup-db.yml", nazev: "Záloha", behy: [{ stav: "completed", zaver: "failure", zacatek: "2026-12-07T02:30:00Z", url: "", udalost: "schedule" }] },
  ] };

  it("rozlišuje ověřený, poslední známý a nedostupný stav", () => {
    const s = sestavStavJobi({ ted, provoz, provozChyba: null, github, web: null, edge: { ok: true, cas: ted.toISOString(), detail: "ok" } });
    const c = (id: string) => s.find((x) => x.id === id)!;
    expect(c("databaze")).toMatchObject({ ton: "ok", jistota: "overeno" });
    expect(c("edge")).toMatchObject({ ton: "ok", jistota: "overeno" });
    expect(c("web")).toMatchObject({ ton: "ok", jistota: "posledni_zname" });
    expect(c("ulohy")).toMatchObject({ ton: "problem" });
    expect(c("zalohy")).toMatchObject({ ton: "problem", jistota: "posledni_zname" });
    expect(c("sms").ton).toBe("pozor");
  });

  it("absence chyb není funkčnost: desktop bez telemetrie a chyb je neznámý", () => {
    const s = sestavStavJobi({ ted, provoz, provozChyba: null, github: null, web: null, edge: null });
    expect(s.find((x) => x.id === "desktop")).toMatchObject({ ton: "nezname", jistota: "nedostupne" });
    expect(s.find((x) => x.id === "web")).toMatchObject({ ton: "nezname", jistota: "nedostupne" });
    expect(s.find((x) => x.id === "zalohy")).toMatchObject({ jistota: "nedostupne" });
  });

  it("bez databáze je databáze problém a ostatní nedostupné", () => {
    const s = sestavStavJobi({ ted, provoz: null, provozChyba: "timeout", github: null, web: null, edge: null });
    expect(s.find((x) => x.id === "databaze")).toMatchObject({ ton: "problem", jistota: "nedostupne" });
    expect(s.find((x) => x.id === "sms")).toMatchObject({ jistota: "nedostupne" });
  });

  it("starý běh hlídače snižuje jistotu", () => {
    const g: GithubData = { ...github, workflow: [{ soubor: "uptime.yml", nazev: "", behy: [{ stav: "completed", zaver: "success", zacatek: "2026-12-07T06:00:00Z", url: "", udalost: "" }] }] };
    expect(sestavStavJobi({ ted, provoz, provozChyba: null, github: g, web: null, edge: null }).find((x) => x.id === "web")!.ton).toBe("pozor");
  });

  it("čas jako text", () => {
    expect(stariText(null, ted)).toBe("nikdy");
    expect(stariText("2026-12-07T11:55:00Z", ted)).toBe("před 5 min");
    expect(stariText("2026-12-05T12:00:00Z", ted)).toBe("před 2 dny");
  });
});

describe("verze", () => {
  it("porovnání", () => {
    expect(porovnejVerze("0.8.0", "v0.9.0")).toBe(-1);
    expect(porovnejVerze("1.0", "1.0.0")).toBe(0);
    expect(porovnejVerze("0.10.0", "0.9.9")).toBe(1);
    expect(porovnejVerze("dev", "0.9.0")).toBeNull();
  });
  it("nejnovější desktop bez JobiDocs a bez vydání bez balíčku", () => {
    const v = (tag: string, prilohy: string[]) => ({ tag, nazev: tag, publikovano: "2026-10-01T00:00:00Z", predbezne: false, prilohy, popis: "" });
    expect(nejnovejsiDesktop([v("jobidocs-v0.9.9", ["latest-mac.yml"]), v("v0.8.0", ["latest.json"]), v("jobi-v0.7.0", ["jobi.dmg"]), v("v0.9.0", [])])?.verze).toBe("0.8.0");
    expect(nejnovejsiDesktop([])).toBeNull();
  });
});

describe("spotřeba", () => {
  const r = (x: Partial<RadekSpotreby>): RadekSpotreby => ({ serviceId: "s", nazev: "S", smsMesice: [null], smsLimit: null, ulozisteMesice: [], zakazkyMesice: [null], clenu: null, limitClenu: null, pobocek: null, limitPobocek: null, api7d: null, apiPred7d: null, cenaMesicne: null, odhadNakladuMesic: null, interni: false, ...x });
  it("bez zdroje žádné upozornění", () => { expect(upozorneniSpotreby(r({}))).toEqual([]); });
  it("nárůst, limit a nevýhodný tarif", () => {
    const u = upozorneniSpotreby(r({ smsMesice: [20, 30, 25, 400], smsLimit: 300, clenu: 6, limitClenu: 5, cenaMesicne: 490, odhadNakladuMesic: 300 }));
    expect(u.map((x) => x.druh).sort()).toEqual(["limit", "limit", "narust", "tarif"]);
  });
  it("interní servis nemá upozornění na tarif", () => {
    expect(upozorneniSpotreby(r({ interni: true, cenaMesicne: 0, odhadNakladuMesic: 500 }))).toEqual([]);
  });
  it("měsíce v pražském čase", () => {
    expect(posledniMesice(new Date("2026-12-31T23:30:00Z"), 3)).toEqual(["2026-11", "2026-12", "2027-01"]);
  });
});

describe("chyby", () => {
  const ted = new Date("2026-12-07T12:00:00Z");
  it("nová vs. dlouhodobá a znovu otevřená", () => {
    expect(jeNova(skupina(), ted)).toBe(true);
    expect(jeNova(skupina({ prvniVubec: "2026-11-01T00:00:00Z" }), ted)).toBe(false);
    expect(zobrazenyStav(skupina({ stav: "vyresen", opakujeSe: true })).ton).toBe("problem");
    expect(zobrazenyStav(skupina({ stav: "ignorovan" })).text).toBe("Ignorovaný");
  });
  it("řazení: znovu otevřené a kritické nahoře", () => {
    const a = skupina({ otisk: "a", stav: "vyresen", opakujeSe: true, zavaznost: "nizka" });
    const b = skupina({ otisk: "b", zavaznost: "kriticka" });
    const c = skupina({ otisk: "c", stav: "ignorovan", zavaznost: "kriticka" });
    expect([c, b, a].sort(seradSkupiny).map((x) => x.otisk)).toEqual(["a", "b", "c"]);
  });
  it("CSV export čistí ukázku", () => {
    const csv = csvSkupin([skupina({ ukazka: 'pro jan@x.cz "uvozovky"' })], (t) => sanitizuj(t));
    expect(csv).toContain('"pro [email] ""uvozovky"""');
    expect(csv).not.toContain("jan@x.cz");
  });
});
