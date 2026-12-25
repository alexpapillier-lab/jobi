import { afterEach, describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import {
  PODSEKCE, SKUPINY, KATEGORIE_PODSEKCE, viditelneSkupiny, smiVidet, hledatStranky, isSubsection,
  type Viditelnost,
} from "./strukturaNastaveni";
import en from "../../i18n/en.json";
import { nastavJazykProTest } from "../../i18n/jazyk";
import { nastavSlovnikProTest } from "../../i18n/preklad";
import { polozkyZaciname, stavPodsekci } from "./stavNastaveni";

const admin: Viditelnost = { isAdmin: true, isRootOwner: false, canManageDocuments: true, maModul: () => true, maApi: true, desktop: false };
const technik: Viditelnost = { ...admin, isAdmin: false, canManageDocuments: false, maModul: () => false, maApi: false };

describe("struktura Nastavení", () => {
  it("každý klíč stránky je v právě jedné skupině", () => {
    const vsechny = SKUPINY.flatMap((s) => s.stranky.map((p) => p.key));
    expect(new Set(vsechny).size).toBe(vsechny.length);
    expect([...vsechny].sort()).toEqual([...PODSEKCE].sort());
  });

  /*
   * Hluboké odkazy z aplikace (App.tsx, průvodci, BottomNav, Sidebar,
   * TrialBanner, Customers) posílají tyhle klíče. Kdyby některý zmizel,
   * odkaz by tiše skončil na Začínáme.
   */
  it.each([
    "service_basic", "service_contact", "service_owner", "service_subscription", "service_odmeny", "service_team", "service_api",
    "service_branches", "service_gdpr", "about_help", "about_updates", "profile_me", "communication_kontakty",
    "communication_automations", "communication_chat", "communication_report", "orders_statuses", "orders_dni_ve_stavu",
    "orders_required_fields", "orders_detail", "orders_slevy", "orders_prace", "orders_kontrola", "orders_nahradni",
    "orders_rezervace", "orders_tisk_dokumentu", "documents_sablony",
  ])("starý klíč %s pořád vede na stránku", (k) => {
    expect(isSubsection(k)).toBe(true);
  });

  it("každý klíč, na který odkazují průvodci, existuje", () => {
    const pruvodci = readFileSync(new URL("../../lib/pruvodci.ts", import.meta.url), "utf-8");
    const klice = [...pruvodci.matchAll(/(?:ns|nast)\("[a-z]+", "([a-z_]+)"\)/g)].map((m) => m[1]);
    expect(klice.length).toBeGreaterThan(10);
    for (const k of klice) expect(isSubsection(k), k).toBe(true);
  });

  it("každá stránka má popis jednou větou a klíčová slova", () => {
    for (const s of SKUPINY) for (const p of s.stranky) {
      expect(p.popis.length, p.key).toBeGreaterThan(15);
      expect(p.popis.length, p.key).toBeLessThan(140);
      expect(p.keywords.length, p.key).toBeGreaterThan(0);
    }
  });

  it("technik nevidí správu servisu, ale vidí svoje volby", () => {
    expect(smiVidet("service_team", technik)).toBe(false);
    expect(smiVidet("service_sms", technik)).toBe(false);
    expect(smiVidet("service_contact", technik)).toBe(false);
    expect(smiVidet("appearance_ui", technik)).toBe(true);
    expect(smiVidet("profile_me", technik)).toBe(true);
    const skupiny = viditelneSkupiny(technik).map((s) => s.category);
    expect(skupiny).toContain("mine");
    expect(skupiny).not.toContain("team");
  });

  it("Owner jen pro majitele aplikace, aktualizace jen na desktopu, šablony jen ve webu", () => {
    expect(smiVidet("service_owner", admin)).toBe(false);
    expect(smiVidet("service_owner", { ...admin, isRootOwner: true })).toBe(true);
    expect(smiVidet("about_updates", admin)).toBe(false);
    expect(smiVidet("about_updates", { ...admin, desktop: true })).toBe(true);
    expect(smiVidet("documents_sablony", { ...admin, desktop: true })).toBe(false);
  });

  it("koš smazaných zakázek není mezi nastavením zakázek", () => {
    expect(KATEGORIE_PODSEKCE.orders_deleted).toBe("advanced");
  });

  it.each([
    ["hodinová sazba", "orders_prace"],
    ["zobrazení zakázek", "appearance_ui"],
    ["koš smazaných", "orders_deleted"],
    ["více ičo", "service_firmy"],
    ["souhlas se SMS", "orders_required_fields"],
    ["dvoufázové", "profile_me"],
    ["token", "service_api"],
    ["tiskarna", "orders_tisk_dokumentu"],
  ])("hledání „%s“ najde %s", (dotaz, klic) => {
    const nalezeno = hledatStranky(viditelneSkupiny({ ...admin, isRootOwner: true }), dotaz).map((x) => x.stranka.key);
    expect(nalezeno).toContain(klic);
  });
});

describe("Nastavení anglicky", () => {
  afterEach(() => { nastavJazykProTest(null); nastavSlovnikProTest(null); });
  const najdi = (dotaz: string) => hledatStranky(viditelneSkupiny({ ...admin, isRootOwner: true }), dotaz).map((x) => x.stranka.key);

  it.each([
    ["hourly rate", "orders_prace"], ["permissions", "service_team"], ["dark mode", "appearance_theme"],
    ["Job statuses", "orders_statuses"], ["vat", "service_billing"], ["tiskarna", "orders_tisk_dokumentu"],
  ])("hledání „%s“ najde %s", (dotaz, klic) => {
    nastavJazykProTest("en"); nastavSlovnikProTest(en);
    expect(najdi(dotaz)).toContain(klic);
  });
  it("v češtině anglická slova nic nepřidají a názvy zůstanou česky", () => {
    expect(najdi("hourly rate")).toEqual([]);
    expect(viditelneSkupiny(admin)[0].label).toBe("Začínáme");
    nastavJazykProTest("en"); nastavSlovnikProTest(en);
    expect(viditelneSkupiny(admin)[0].label).toBe("Getting started");
    expect(SKUPINY[0].label).toBe("Začínáme");
  });
});

describe("stav nastavení (Začínáme)", () => {
  const firma = { abbreviation: "SRV", name: "Servis", ico: "123", defaultPhonePrefix: "+420", addressStreet: "Ulice 1", addressCity: "Praha", addressZip: "11000", phone: "777", email: "a@b.cz" };
  const zaklad = { firma, hodinovaSazba: "", clenu: 1, smsCislo: false, desktop: false, jobiDocsBezi: false, sablonyUlozene: false, viditelnost: admin };

  it("vyplněná firma je hotová, chybějící sazba je jen doporučení", () => {
    const p = polozkyZaciname(zaklad);
    expect(p.find((x) => x.id === "firma")?.hotovo).toBe(true);
    expect(p.find((x) => x.id === "sazba")).toMatchObject({ hotovo: false, dulezitost: "doporucene" });
    const stav = stavPodsekci(p);
    expect(stav.service_basic).toBe("hotovo");
    expect(stav.orders_prace).toBe("doporuceno");
  });

  it("chybí-li povinné pole firmy, stránka je „chybí“", () => {
    const stav = stavPodsekci(polozkyZaciname({ ...zaklad, firma: { ...firma, addressZip: " " } }));
    expect(stav.service_basic).toBe("chybi");
  });

  it("kontakty: chybějící účet nepřebije chybějící e-mail", () => {
    const stav = stavPodsekci(polozkyZaciname({ ...zaklad, firma: { ...firma, email: "" } }));
    expect(stav.service_contact).toBe("chybi");
  });

  it("technik nedostane položky, které nesmí otevřít", () => {
    const ids = polozkyZaciname({ ...zaklad, viditelnost: technik }).map((x) => x.id);
    expect(ids).not.toContain("tym");
    expect(ids).not.toContain("sms");
    expect(ids).not.toContain("kontakt");
  });

  it("na desktopu je tisk přes JobiDocs nutný", () => {
    const p = polozkyZaciname({ ...zaklad, desktop: true, viditelnost: { ...admin, desktop: true } });
    expect(p.find((x) => x.id === "dokumenty")).toMatchObject({ cil: "orders_tisk_dokumentu", dulezitost: "nutne" });
  });
});

describe("nastaveni.css stojí na tokenech", () => {
  const css = readFileSync(new URL("./nastaveni.css", import.meta.url), "utf-8").replace(/\/\*[\s\S]*?\*\//g, "");
  it("bez barev napevno", () => {
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|\brgba?\(/i);
  });
});
