import { describe, expect, it } from "vitest";
import { NAZVY_PRAVOMOCI } from "../../../supabase/functions/_shared/adminMail.ts";
import { CASTI, SEKCE, kodPozvanky, parseCestu } from "../smerovani";
import { POPIS_PRAVOMOCI, PRAVOMOCI, SABLONY, VLASTNIK, castiProJa, jaZOdpovedi, normalizujPravomoci, potreba2fa, prepniPravomoc, sablonaPodle, sekceProJa, smi, smiNaAdresu, stropZkusebni, type Ja, pozvanySmiPrepnout } from "./pravomoci";
import { popisZaznamu, seznamPravomoci } from "./zaznam";
import type { Zaznam } from "./api";

const obchodnik: Ja = { vlastnik: false, pravomoci: ["servisy", "kontakty", "obchod"], jmeno: null };
const podpora: Ja = { vlastnik: false, pravomoci: ["servisy", "kontakty"], jmeno: null };
const vsechno: Ja = { vlastnik: false, pravomoci: PRAVOMOCI, jmeno: null };

describe("katalog pravomocí", () => {
  it("názvy v rozhraní jsou stejné jako v e-mailu s pozvánkou", () => {
    expect(Object.keys(NAZVY_PRAVOMOCI).sort()).toEqual([...PRAVOMOCI].sort());
    for (const p of PRAVOMOCI) expect(POPIS_PRAVOMOCI[p].nazev).toBe(NAZVY_PRAVOMOCI[p]);
  });

  it("normalizace jako v databázi: servisy má každý, tarify potřebují tržby, neznámé se zahodí", () => {
    expect(normalizujPravomoci([])).toEqual(["servisy"]);
    expect(normalizujPravomoci(["tarify"])).toEqual(["servisy", "trzby", "tarify"]);
    expect(normalizujPravomoci(["oznameni", "obchod", "provoz", "vlastnik"])).toEqual(["servisy", "obchod", "oznameni"]);
  });

  it("zaškrtávání drží závislosti", () => {
    expect(prepniPravomoc(["servisy"], "tarify")).toEqual(["servisy", "trzby", "tarify"]);
    expect(prepniPravomoc(["servisy", "trzby", "tarify"], "trzby")).toEqual(["servisy"]);
    expect(prepniPravomoc(["servisy", "trzby", "tarify"], "tarify")).toEqual(["servisy", "trzby"]);
    expect(prepniPravomoc(["servisy", "kontakty"], "servisy")).toEqual(["servisy", "kontakty"]);
  });

  it("šablony: Obchodník nevidí peníze, Podpora nic nemění", () => {
    expect(SABLONY.obchodnik.pravomoci).not.toContain("trzby");
    expect(SABLONY.obchodnik.pravomoci).not.toContain("tarify");
    expect(SABLONY.podpora.pravomoci).toEqual(["servisy", "kontakty"]);
    expect(sablonaPodle(["kontakty", "obchod"])).toBe("obchodnik");
    expect(sablonaPodle(["kontakty"])).toBe("podpora");
    expect(sablonaPodle(["kontakty", "trzby"])).toBe("vlastni");
  });
});

describe("odpověď admin_ja()", () => {
  it("vlastník, pozvaný a nikdo", () => {
    expect(jaZOdpovedi({ vlastnik: true, pravomoci: [] })).toBe(VLASTNIK);
    expect(jaZOdpovedi({ vlastnik: false, pravomoci: ["servisy", "obchod"], jmeno: " Jana " })).toEqual({ vlastnik: false, pravomoci: ["servisy", "obchod"], jmeno: "Jana" });
    expect(jaZOdpovedi(null)).toBeNull();
    expect(jaZOdpovedi("vlastnik")).toBeNull();
  });
  it("pozvaný bez dvoufázového ověření: žádné pravomoci, jen informace proč", () => {
    const odp = { vlastnik: false, pravomoci: [], jmeno: null, potreba2fa: true };
    expect(jaZOdpovedi(odp)).toBeNull();
    expect(potreba2fa(odp)).toBe(true);
    expect(potreba2fa({ vlastnik: true, potreba2fa: true })).toBe(false);
    expect(potreba2fa({ vlastnik: false, pravomoci: ["servisy"] })).toBe(false);
    expect(potreba2fa(null)).toBe(false);
  });
  it("popisy pravomocí říkají, co server opravdu dovolí", () => {
    expect(POPIS_PRAVOMOCI.obchod.popis).toContain("Kontaktní osoby uvidí jen spolu");
    expect(POPIS_PRAVOMOCI.obchod.popis).toContain("částky");
    expect(POPIS_PRAVOMOCI.tarify.popis).toContain("30 dní");
    expect(POPIS_PRAVOMOCI.tarify.popis).toContain("Přístup servisu do aplikace");
    expect(POPIS_PRAVOMOCI.trzby.popis).toContain("poznámky k platbám nevidí");
    // Strop zkušební doby v rozhraní je o den přísnější než server (30 dní), ať konec dne nepřeteče.
    expect(stropZkusebni(new Date("2026-12-23T10:00:00Z"))).toBe("2027-01-21");
  });
  it("neznámá pravomoc nic neodemkne a „vlastnik“ musí být přesně true", () => {
    expect(jaZOdpovedi({ vlastnik: "true", pravomoci: ["servisy", "provoz", "lide"] })).toEqual({ vlastnik: false, pravomoci: ["servisy"], jmeno: null });
    expect(jaZOdpovedi({ vlastnik: false, pravomoci: ["obchod"] })).toBeNull();
    expect(jaZOdpovedi({ vlastnik: false, pravomoci: "servisy" })).toBeNull();
  });
});

describe("co kdo v rozhraní vidí", () => {
  it("vlastník vidí všechny sekce a podstránky", () => {
    expect(sekceProJa(VLASTNIK)).toEqual([...SEKCE]);
    for (const s of SEKCE) expect(castiProJa(s, VLASTNIK)).toEqual(CASTI[s]);
  });

  it("pozvaný nikdy nevidí peníze, analytiku, provoz, nastavení ani lidi – ani se všemi pravomocemi", () => {
    for (const ja of [obchodnik, podpora, vsechno]) {
      for (const s of ["penize", "analytika", "provoz", "nastaveni", "lide"] as const) {
        expect(sekceProJa(ja), s).not.toContain(s);
        expect(smiNaAdresu(ja, s, CASTI[s][0]?.id)).toBe(false);
      }
    }
    expect(sekceProJa(vsechno)).toEqual(["prehled", "servisy", "obchod", "oznameni"]);
  });

  it("obchodník má Obchod bez auditu změn, podpora jen servisy", () => {
    expect(sekceProJa(obchodnik)).toEqual(["prehled", "servisy", "obchod"]);
    expect(castiProJa("obchod", obchodnik).map((c) => c.id)).toEqual(["zajemci", "ukoly", "prilezitosti"]);
    expect(smiNaAdresu(obchodnik, "obchod", "audit")).toBe(false);
    expect(smiNaAdresu(obchodnik, "obchod", "ukoly")).toBe(true);
    expect(sekceProJa(podpora)).toEqual(["prehled", "servisy"]);
    expect(smiNaAdresu(podpora, "obchod", "zajemci")).toBe(false);
  });

  it("nikdo (null) nevidí nic", () => {
    expect(sekceProJa(null)).toEqual([]);
    expect(smi(null, "servisy")).toBe(false);
    expect(smiNaAdresu(null, "prehled")).toBe(false);
  });
});

describe("adresy", () => {
  it("stará adresa oznámení vede na novou sekci", () => {
    expect(parseCestu("#/analytika/oznameni")).toEqual({ sekce: "oznameni" });
    expect(parseCestu("#/analytika/oznameni?id=1")).toEqual({ sekce: "oznameni", parametry: { id: "1" } });
    expect(parseCestu("#/oznameni")).toEqual({ sekce: "oznameni" });
    expect(parseCestu("#/lide")).toEqual({ sekce: "lide" });
  });
  it("kód pozvánky: jen 64 šestnáctkových znaků", () => {
    const kod = "0123456789abcdef".repeat(4);
    expect(kodPozvanky(`#/pozvanka/${kod}`)).toBe(kod);
    expect(kodPozvanky(`#/pozvanka/${kod.toUpperCase()}`)).toBe(kod);
    expect(kodPozvanky(`#/pozvanka/${kod.slice(1)}`)).toBeNull();
    expect(kodPozvanky(`#/pozvanka/${kod}/x`)).toBeNull();
    expect(kodPozvanky("#/pozvanka/<script>")).toBeNull();
    expect(kodPozvanky("#/prehled")).toBeNull();
    // Adresa pozvánky není sekce – bez přijetí vede na Přehled.
    expect(parseCestu(`#/pozvanka/${kod}`).sekce).toBe("prehled");
  });
});

describe("záznam", () => {
  const z = (akce: string, nove: Record<string, unknown> | null, entita = "admin_clovek", puvodni: Record<string, unknown> | null = null): Zaznam =>
    ({ id: 1, at: "2026-12-23T10:00:00Z", kdoEmail: "a@b.cz", entita, akce, serviceId: entita === "admin_akce" ? "s1" : null, puvodni, nove, duvod: null });
  it("věty pro pozvání, změnu, odebrání a citlivé akce", () => {
    expect(popisZaznamu(z("pozvani", { email: "x@y.cz", pravomoci: ["servisy", "obchod"] }))).toBe("Pozval(a) x@y.cz (vidět servisy a jejich stav, pracovat s obchodem)");
    expect(popisZaznamu(z("pravomoci", { email: "x@y.cz", pravomoci: ["servisy"] }, "admin_clovek", { pravomoci: ["servisy", "trzby"] }))).toContain("dřív vidět servisy a jejich stav, vidět tarify a tržby");
    expect(popisZaznamu(z("odebrani", { email: "x@y.cz" }))).toBe("Odebral(a) přístup: x@y.cz");
    expect(popisZaznamu(z("narok_udelen", { modul: "sms" }, "admin_akce"), () => "Servis A")).toBe("Zapnul(a) modul „sms“ – Servis A");
    expect(popisZaznamu(z("neco_noveho", null, "admin_akce"))).toBe("neco noveho – servis");
    expect(popisZaznamu(z("narok_udelen", { modul: "pobocky", platnost: "2027-03-01", kvota: 5 }, "admin_akce"), () => "Servis A")).toBe("Zapnul(a) modul „pobocky“, platí do 1. 3. 2027, počet 5 – Servis A");
    expect(popisZaznamu({ ...z("kontakty_zobrazeni", { zdroj: "crm" }, "admin_akce"), serviceId: null })).toBe("Zobrazil(a) kontakty v obchodu (zapisuje se jednou denně)");
  });
  it("neúspěšné pokusy a oznámení", () => {
    expect(popisZaznamu({ ...z("sprava_lidi", { funkce: "admin_clovek_pozvi" }, "admin_pokus"), serviceId: null })).toContain("Odmítnutý pokus spravovat lidi");
    expect(popisZaznamu({ ...z("prijeti", { duvod: "jiny_ucet" }, "admin_pokus"), serviceId: null })).toBe("Odmítnutý pokus přijmout pozvánku (účet s jiným e-mailem)");
    expect(popisZaznamu({ ...z("prijeti", { duvod: "<b>" }, "admin_pokus"), serviceId: null })).toBe("Odmítnutý pokus přijmout pozvánku (neplatná pozvánka)");
    expect(popisZaznamu({ ...z("zverejneni", null, "oznameni", { nazev: "Novinka", stav: "koncept" }), serviceId: null })).toBe("Zveřejnil(a) oznámení „Novinka“");
    expect(popisZaznamu({ ...z("ulozeni", null, "oznameni"), serviceId: null })).toBe("Založil(a) oznámení");
  });
  it("neznámé kódy pravomocí se do věty nedostanou", () => {
    expect(seznamPravomoci(["servisy", "<b>"])).toBe("vidět servisy a jejich stav");
    expect(seznamPravomoci(null)).toBe("nic");
  });
});

describe("po druhé bezpečnostní kontrole", () => {
  it("pozvaný nevypne modul počítaný na kusy ani přístup do aplikace", () => {
    expect(pozvanySmiPrepnout("access", true)).toBe(false);
    expect(pozvanySmiPrepnout("access", false)).toBe(false);
    for (const m of ["members", "branches", "sms"]) {
      expect(pozvanySmiPrepnout(m, true)).toBe(false);
      expect(pozvanySmiPrepnout(m, false)).toBe(true);
    }
    expect(pozvanySmiPrepnout("invoices", true)).toBe(true);
  });
  it("popisy říkají, co server nedovolí", () => {
    expect(POPIS_PRAVOMOCI.tarify.popis).toContain("nesnižuje ani neruší");
    expect(POPIS_PRAVOMOCI.servisy.popis).toContain("bez názvů API tokenů");
  });
});
