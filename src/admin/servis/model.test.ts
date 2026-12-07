import { describe, expect, it } from "vitest";
import { TARIFY } from "../../lib/cenik";
import {
  OBLASTI_MODULU, VSECHNY_MODULY, akceClena, delkaVztahu, dopadZmenyNaroku, dopadZmenyPredplatneho, dopadZmenyRezimu,
  limitClenu, maIndividualniCenu, navrhProdlouzeniZkusebniho, nazevExportu, nazevSouhlasi, posledniAktivita, prectiOblibene,
  prehledModulu, prepniOblibeny, prevedPredplatne, radekPredplatneho, souhrnExportu, stavIntegraci, stavNaroku, stavPozvanky,
  type NarokRadek, type Predplatne, type ProfilServisu,
} from "./model";

const TED = new Date("2026-12-07T10:00:00Z");
const SID = "11111111-1111-1111-1111-111111111111";
const k = (o: Partial<Parameters<typeof dopadZmenyNaroku>[2]> = {}) => ({ serviceId: SID, vyuzito: null, vTarifu: false, tarif: null, ted: TED, ...o });

const predplatne = (o: Partial<Predplatne> = {}): Predplatne => ({
  serviceId: SID, maNastaveni: true, aktivni: true, tarif: "business", cenaMesicne: 1490, rocne: false, cenaRocne: null,
  pobockyNavic: 0, smsBalicky: 0, doplnky: [], doplnkyZdarma: [], cenaCenik: 1490, vyjimkaLimitu: false, rezim: "standard",
  automat: false, fakturacniEmail: null, zaplacenoDo: null, kredit: 0, zadostAt: null, ...o,
});

describe("oblasti modulů", () => {
  it("pokrývají každý známý modul právě jednou", () => {
    const vse = OBLASTI_MODULU.flatMap((o) => o.moduly);
    expect([...vse].sort()).toEqual([...VSECHNY_MODULY].sort());
    expect(new Set(vse).size).toBe(vse.length);
  });
});

describe("stavNaroku", () => {
  it("rozliší trvalý, do data, vypršelý, vypnutý a žádný", () => {
    expect(stavNaroku(undefined, TED).stav).toBe("zadny");
    expect(stavNaroku({ module: "sms", active: false, valid_until: null }, TED).stav).toBe("vypnuty");
    expect(stavNaroku({ module: "sms", active: true, valid_until: null }, TED)).toEqual({ stav: "trvaly", platny: true, dniDoKonce: null });
    expect(stavNaroku({ module: "sms", active: true, valid_until: "2026-12-10T10:00:00Z" }, TED)).toEqual({ stav: "do_data", platny: true, dniDoKonce: 3 });
    expect(stavNaroku({ module: "sms", active: true, valid_until: "2026-12-01T00:00:00Z" }, TED).platny).toBe(false);
  });
});

describe("dopadZmenyNaroku", () => {
  it("vypnutí přístupu = zamčený servis, revoke tělo", () => {
    const r = dopadZmenyNaroku({ module: "access", active: true, valid_until: null, zdroj: "rucne" }, { modul: "access", akce: "vypnout" }, k());
    expect(r.telo).toEqual({ action: "revoke", serviceId: SID, module: "access" });
    expect(r.dopady.some((d) => d.oblast === "pristup" && d.ton === "problem" && /jen pro čtení/.test(d.text))).toBe(true);
  });
  it("vypnutí nároku z faktury varuje, že ho přepočet vrátí", () => {
    const r = dopadZmenyNaroku({ module: "tym", active: true, valid_until: "2027-01-10T00:00:00Z", zdroj: "faktura" }, { modul: "tym", akce: "vypnout" }, k({ vTarifu: true }));
    expect(r.dopady.some((d) => d.oblast === "zdroj" && /přepočet nároků ho znovu zapne/.test(d.text))).toBe(true);
  });
  it("vypnout neplatný nárok nejde", () => {
    expect(dopadZmenyNaroku(undefined, { modul: "sms", akce: "vypnout" }, k()).chyba).toMatch(/neplatí/);
  });
  it("zapnutí doplňkového modulu bez tarifu upozorní, že se neúčtuje", () => {
    const r = dopadZmenyNaroku(undefined, { modul: "web_formulare", akce: "zapnout" }, k({ tarif: "starter" }));
    expect(r.telo).toEqual({ action: "grant", serviceId: SID, module: "web_formulare" });
    expect(r.dopady.find((d) => d.oblast === "cena")?.text).toMatch(/Jobi Web.*NEÚČTUJE/);
    expect(r.dopady.some((d) => d.oblast === "zdroj" && /ruční výjimka/i.test(d.text))).toBe(true);
  });
  it("zapnutí vypršelého nároku bez data pošle výslovně „trvale“", () => {
    const r = dopadZmenyNaroku({ module: "sms", active: true, valid_until: "2026-11-01T00:00:00Z", zdroj: "zkusebni" }, { modul: "sms", akce: "zapnout" }, k());
    expect(r.telo).toMatchObject({ validUntil: null });
  });
  it("snížení limitu pod využití = nad limitem", () => {
    const r = dopadZmenyNaroku({ module: "members", active: true, valid_until: null, zdroj: "rucne", quota: 5 }, { modul: "members", akce: "upravit", limit: 2 }, k({ vyuzito: 4 }));
    expect(r.telo).toMatchObject({ action: "grant", quota: 2 });
    expect(r.dopady.some((d) => d.oblast === "limit" && d.ton === "problem")).toBe(true);
  });
  it("validace limitu a platnosti", () => {
    expect(dopadZmenyNaroku(undefined, { modul: "tym", akce: "zapnout", limit: 3 }, k()).chyba).toMatch(/nepočítá na kusy/);
    expect(dopadZmenyNaroku(undefined, { modul: "members", akce: "zapnout", limit: 0 }, k()).chyba).toMatch(/aspoň 1/);
    expect(dopadZmenyNaroku(undefined, { modul: "sms", akce: "zapnout", platnostDo: "2026-12-01" }, k()).chyba).toMatch(/v budoucnu/);
    const ok = dopadZmenyNaroku(undefined, { modul: "sms", akce: "zapnout", platnostDo: "2027-01-31" }, k());
    expect(typeof ok.telo?.validUntil).toBe("string");
  });
  it("beze změny u ruční výjimky = nic se neposílá", () => {
    expect(dopadZmenyNaroku({ module: "sms", active: true, valid_until: null, zdroj: "rucne" }, { modul: "sms", akce: "upravit" }, k()).chyba).toBe("Nic se nemění.");
  });
  it("poznámka se ořízne, prázdná = smazat", () => {
    const r = dopadZmenyNaroku({ module: "sms", active: true, valid_until: null, zdroj: "rucne", note: "x" }, { modul: "sms", akce: "upravit", poznamka: "  " }, k());
    expect(r.telo).toMatchObject({ note: null });
  });
});

describe("prodloužení zkušebního období", () => {
  const naroky: NarokRadek[] = [
    { module: "access", active: true, valid_until: "2026-12-20T00:00:00Z", zdroj: "zkusebni" },
    { module: "invoices", active: true, valid_until: "2026-12-20T00:00:00Z", zdroj: "zkusebni" },
    { module: "sms", active: true, valid_until: null, zdroj: "rucne" },
  ];
  it("prodlouží zkušební období servisu (zdroj zůstává zkušební)", () => {
    const r = navrhProdlouzeniZkusebniho(naroky, "2027-01-15", { serviceId: SID, ted: TED });
    expect(r.chyba).toBeNull();
    expect(r.prodlouzit?.serviceId).toBe(SID);
    expect(new Date(r.prodlouzit!.do).getTime()).toBeGreaterThan(new Date("2027-01-15T00:00:00Z").getTime());
    expect(r.dopady[0].text).toMatch(/2 moduly/);
    expect(r.dopady.some((d) => /Zůstává zkušební/.test(d.text))).toBe(true);
  });
  it("nedovolí zkrátit ani minulost", () => {
    expect(navrhProdlouzeniZkusebniho(naroky, "2026-12-10", { serviceId: SID, ted: TED }).chyba).toMatch(/dřív/);
    expect(navrhProdlouzeniZkusebniho(naroky, "2026-12-01", { serviceId: SID, ted: TED }).chyba).toMatch(/budoucnu/);
    expect(navrhProdlouzeniZkusebniho([], "2027-01-01", { serviceId: SID, ted: TED }).chyba).toMatch(/nemá/);
  });
});

describe("předplatné", () => {
  it("převod z RPC", () => {
    const p = prevedPredplatne({ serviceId: SID, tarif: "enterprise", cenaMesicne: "2490", doplnky: ["api", 3], rezim: "xxx" });
    expect(p?.tarif).toBe("enterprise");
    expect(p?.cenaMesicne).toBe(2490);
    expect(p?.doplnky).toEqual(["api"]);
    expect(p?.rezim).toBe("standard");
    expect(prevedPredplatne(null)).toBeNull();
  });
  it("individuální cena", () => {
    expect(maIndividualniCenu(predplatne())).toBe(false);
    expect(maIndividualniCenu(predplatne({ cenaMesicne: 990 }))).toBe(true);
    expect(maIndividualniCenu(predplatne({ tarif: null, cenaMesicne: 500, cenaCenik: null }))).toBe(true);
  });
  it("změna tarifu u ceníkové ceny přepočítá cenu podle cenik.ts", () => {
    const { radek } = radekPredplatneho(predplatne(), { tarif: "enterprise" });
    expect(radek?.cena_mesicne).toBe(TARIFY.find((t) => t.kod === "enterprise")!.cena);
  });
  it("individuální cenu změna skladby nepřepočítá, „přepočítat“ ano", () => {
    const p = predplatne({ cenaMesicne: 990 });
    expect(radekPredplatneho(p, { smsBalicky: 1 }).radek?.cena_mesicne).toBe(990);
    expect(radekPredplatneho(p, { smsBalicky: 1, prepocitat: true }).radek?.cena_mesicne).toBe(1490 + 249);
  });
  it("doplněk v ceně tarifu se neúčtuje podruhé", () => {
    expect(radekPredplatneho(predplatne(), { doplnky: ["web", "api"] }).radek?.doplnky).toEqual(["api"]);
  });
  it("limity bez výjimky", () => {
    expect(radekPredplatneho(predplatne(), { pobockyNavic: 51 }).chyba).toMatch(/výjimkou/);
    expect(radekPredplatneho(predplatne(), { pobockyNavic: 51, vyjimkaLimitu: true }).chyba).toBeNull();
  });
  it("dopad: cena, fakturace, ztráta modulů a limit členů při přechodu na Starter", () => {
    const r = dopadZmenyPredplatneho(predplatne(), { tarif: "starter" }, { clenu: 3, pobocek: 1 });
    const texty = r.dopady.map((d) => d.text).join("\n");
    expect(texty).toMatch(/1\s490\sKč → 590\sKč/);
    expect(texty).toMatch(/příští vystavené faktury/);
    expect(texty).toMatch(/přijde o: .*Týmové funkce/);
    expect(r.dopady.some((d) => d.oblast === "limit" && /3/.test(d.text))).toBe(true);
    expect(r.dopady.some((d) => d.oblast === "historie")).toBe(true);
  });
  it("dopad: automat a individuální cena", () => {
    const r = dopadZmenyPredplatneho(predplatne({ cenaMesicne: 990, automat: true }), { smsBalicky: 2 }, { clenu: 1, pobocek: 1 });
    expect(r.dopady.some((d) => /individuální cenu/.test(d.text))).toBe(true);
    expect(r.dopady.some((d) => /automatickou fakturaci/.test(d.text))).toBe(true);
  });
  it("dopad režimu", () => {
    expect(dopadZmenyRezimu("standard", "standard", false)).toEqual([]);
    expect(dopadZmenyRezimu("standard", "testovaci", true).map((d) => d.text).join(" ")).toMatch(/obchodních čísel.*vypne/s);
  });
});

describe("přehled modulů", () => {
  it("rozpor tarif × nárok a využití limitu", () => {
    const sk = prehledModulu({
      naroky: [
        { module: "access", active: true, valid_until: null, zdroj: "faktura" },
        { module: "members", active: true, valid_until: null, zdroj: "rucne", quota: 2 },
        { module: "consolidated", active: true, valid_until: "2027-01-01T00:00:00Z", zdroj: "faktura" },
      ],
      predplatne: predplatne(),
      vyuziti: { members: 3 },
      pouziti: {},
      ted: TED,
    });
    const m = Object.fromEntries(sk.flatMap((s) => s.moduly).map((x) => [x.modul, x]));
    expect(m.tym.vTarifu).toBe(true);
    expect(m.tym.rozpor).toMatch(/čeká na zaplacení/);
    expect(m.members.nadLimitem).toBe(true);
    expect(m.consolidated.rozpor).toMatch(/dřívější faktury/);
    expect(m.access.rozpor).toBeNull();
  });
});

describe("tým", () => {
  it("pozvánka, limit a akce člena", () => {
    expect(stavPozvanky({ id: "1", email: "a@b.cz", role: "member", created_at: "", expires_at: "2026-12-01T00:00:00Z" }, TED)).toBe("prosla");
    expect(stavPozvanky({ id: "1", email: "a@b.cz", role: "member", created_at: "", expires_at: null }, TED)).toBe("plati");
    expect(limitClenu(2147483647)).toBeNull();
    expect(limitClenu(3)).toBe(3);
    const vlastnik = { user_id: "u", role: "owner", email: null, created_at: "", capabilities: null };
    expect(akceClena(vlastnik, 1).odebrat).toBe(false);
    expect(akceClena(vlastnik, 2).odebrat).toBe(true);
    expect(akceClena({ ...vlastnik, role: "member" }, 1).opravneni).toBe(true);
  });
});

const profil = (o: Partial<ProfilServisu> = {}): ProfilServisu => ({
  servis: { id: SID, nazev: "X", aktivni: true, zalozen: "2025-01-01T00:00:00Z", zkusebniDo: null, verejnySlug: null },
  aktivita: { posledniZakazka: "2026-12-01T00:00:00Z", posledniPrihlaseni: "2026-12-05T00:00:00Z", clenu: 2, pozastavenych: 0 },
  pobocky: [], sms: { cisla: [], posledniOdeslana: null, chyb30: 0 }, ucetnictvi: [], dpd: null, api: { tokeny: [] }, webhooky: [], verejnyWebhook: null,
  ...o,
});

describe("integrace", () => {
  it("bez dat = neevidováno, ne falešný úspěch", () => {
    const s = stavIntegraci(profil(), [], TED);
    expect(s.every((i) => i.posledniUspech === null)).toBe(true);
    expect(s.find((i) => i.id === "verejny_webhook")).toBeUndefined();
  });
  it("chyba novější než úspěch je problém; DPD bez klíče je problém", () => {
    const s = stavIntegraci(profil({
      ucetnictvi: [{ provider: "idoklad", aktivni: true, posledniUspech: "2026-12-01T00:00:00Z", chyba: "401", zmeneno: "2026-12-03T00:00:00Z" }],
      dpd: { zapnuto: true, testovaci: false, maKlic: false, dsw: "1", zmeneno: null, posledniZasilka: null, zasilek30: 0 },
      webhooky: [{ id: "w", host: "a.cz", aktivni: true, udalosti: [], posledniUspech: "2026-12-06T00:00:00Z", chyba: "500", chybaAt: "2026-12-01T00:00:00Z", nedorucenych7: 0 }],
      verejnyWebhook: { host: "b.cz", posledni: "2026-12-02T00:00:00Z", status: 500 },
    }), [], TED);
    const m = Object.fromEntries(s.map((i) => [i.id, i]));
    expect(m.ucetnictvi.ton).toBe("problem");
    expect(m.ucetnictvi.narok).toBe(false);
    expect(m.dpd.ton).toBe("problem");
    expect(m.webhooky.ton).toBe("ok");
    expect(m.verejny_webhook.posledniUspech).toBeNull();
    expect(m.verejny_webhook.chyba).toMatch(/500/);
  });
  it("API tokeny bez nároku", () => {
    const s = stavIntegraci(profil({ api: { tokeny: [{ id: "t", nazev: "a", rozsah: [], posledniPouziti: "2026-12-06T00:00:00Z", zrusen: null, zalozen: "" }] } }), [], TED);
    expect(s.find((i) => i.id === "api")?.chyba).toMatch(/nemá nárok/);
  });
});

describe("životní cyklus a profil", () => {
  it("smazání vyžaduje přesný název", () => {
    expect(nazevSouhlasi("Servis A", "Servis A")).toBe(true);
    expect(nazevSouhlasi(" Servis A ", "Servis A")).toBe(true);
    expect(nazevSouhlasi("servis a", "Servis A")).toBe(false);
    expect(nazevSouhlasi("", "")).toBe(false);
  });
  it("export: název souboru a souhrn", () => {
    expect(nazevExportu("Oprava Žluťoučký kůň", TED)).toBe("jobi-export-oprava-zlutoucky-kun-2026-12-07.json");
    expect(souhrnExportu({ tickets: 2, customers: 1 }, 2048)).toBe("2 zakázky · 1 zákazník — soubor 2 kB");
    expect(souhrnExportu({}, 3 * 1024 * 1024)).toBe("Servis je prázdný — soubor 3,0 MB");
  });
  it("poslední doložená aktivita a délka vztahu", () => {
    expect(posledniAktivita(profil())).toEqual({ kdy: "2026-12-05T00:00:00Z", co: "přihlášení člena" });
    expect(posledniAktivita(profil({ aktivita: { posledniZakazka: null, posledniPrihlaseni: null, clenu: 0, pozastavenych: 0 } }))).toBeNull();
    expect(delkaVztahu("2024-10-01T00:00:00Z", TED)).toBe("2 roky 2 měsíce");
    expect(delkaVztahu("2026-12-01T00:00:00Z", TED)).toBe("6 dní");
  });
  it("oblíbené", () => {
    expect(prepniOblibeny([], SID)).toEqual([SID]);
    expect(prepniOblibeny([SID], SID)).toEqual([]);
    expect(prectiOblibene(JSON.stringify([SID, SID, "x", 3]))).toEqual([SID]);
    expect(prectiOblibene("{")).toEqual([]);
  });
});
