/** Veřejné formuláře a portál: co zákazník uvidí a co se nesmí ztratit. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { cenaSDphServisu } from "../../supabase/functions/_shared/ceny";
import { jeVydanoNeboZruseno } from "../../supabase/functions/_shared/portalStav";
import { formularSkript } from "../../supabase/functions/_shared/embedy";

const zdroj = (c: string) => readFileSync(c, "utf8");
const booking = zdroj("supabase/functions/public-booking/index.ts");
const objednavka = zdroj("supabase/functions/public-order-form/index.ts");

describe("rezervace – jazyk, který vidí zákazník", () => {
  it("den dokončení má správnou předložku a počet oprav správný tvar", () => {
    expect(booking).toContain('["v neděli", "v pondělí", "v úterý", "ve středu", "ve čtvrtek", "v pátek", "v sobotu"]');
    expect(booking).not.toContain('s dokončením v "');
    expect(booking).toContain('" opravy" : "Vybráno "');
  });
});

describe("cena pro zákazníka", () => {
  it("ceník bez DPH se ukáže s DPH", () => {
    expect(cenaSDphServisu([2000, 500], { vat_payer: true, default_vat_rate: "21", prices_include_vat: false })).toBe(3025);
  });
  it("ceník s DPH a neplátce beze změny, neznámá cena nic", () => {
    expect(cenaSDphServisu([2420], { vat_payer: true, default_vat_rate: 21, prices_include_vat: true })).toBe(2420);
    expect(cenaSDphServisu([2000], { vat_payer: false, default_vat_rate: 21, prices_include_vat: false })).toBe(2000);
    expect(cenaSDphServisu([0], { vat_payer: true })).toBeNull();
  });
});

describe("limit celého servisu", () => {
  it.each([["rezervace", booking, '.from("bookings").insert('], ["objednávka", objednavka, '.from("web_objednavky").insert(']])(
    "%s: počítá se až po kontrole údajů, limit návštěvníka hned", (_n, f, zapis) => {
      const klient = f.indexOf("p_klic: klic }");
      const servis = f.indexOf("p_klic: `servis:");
      const kontrola = f.lastIndexOf("}, 400);", f.indexOf(zapis));
      expect(klient).toBeGreaterThan(-1);
      expect(klient).toBeLessThan(kontrola);
      expect(servis).toBeGreaterThan(kontrola);
      expect(servis).toBeLessThan(f.indexOf(zapis));
      // Opakované odeslání se pozná dřív, než vznikne druhý záznam.
      expect(f.indexOf("OKNO_OPAKOVANI_MS).toISOString()")).toBeLessThan(f.indexOf(zapis));
    });
});

it("vlastní popis zákazníka se s vybranou opravou neztratí", () => {
  expect(booking).toMatch(/if \(repair\) note = \[`Popis od zákazníka: \$\{repair\}`, note\]/);
});

it("„Kdykoliv“ dnes pošle první volný čas, ne začátek otevírací doby", () => {
  expect(booking).toContain("casSel.vstup.value || prvniCas");
  expect(booking).not.toContain("casSel.vstup.value || n.od");
});

it("objednávkový formulář nehlásí výpadek anglicky a hlídá délku polí", () => {
  const js = formularSkript("s", "https://x/formular", "https://x/katalog");
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  expect(() => new Function(js)).not.toThrow();
  expect(js).not.toContain("Failed to fetch");
  expect(js.match(/max: \d+/g)?.length).toBe(10);
});

describe("platba na portálu podle stavu", () => {
  const s = (label: string, is_final = true) => ({ key: "k", label, is_final });
  it.each(["Vydáno", "Předáno zákazníkovi", "Zrušeno", "Stornováno", "Vráceno bez opravy", "Neopraveno / neopravitelné"])("%s: už se neplatí", (l) => {
    expect(jeVydanoNeboZruseno(null, s(l))).toBe(true);
  });
  it.each(["Opraveno", "Dokončeno", "Nevyzvednuto"])("%s: zákazník teprve přijde", (l) => {
    expect(jeVydanoNeboZruseno(null, s(l))).toBe(false);
  });
  it("neuzavřený stav platbu nechá", () => {
    expect(jeVydanoNeboZruseno(null, s("Předáno technikovi", false))).toBe(false);
  });
});

it("výpadek databáze není neplatný odkaz", () => {
  const f = zdroj("supabase/functions/portal-ticket/index.ts");
  expect(f).toMatch(/ticket lookup error:", error\);\s+throw new VypadekDatabaze/);
  expect(f).toMatch(/instanceof VypadekDatabaze\) return json\([^\n]+503\)/);
});

describe("výpadek čtení na veřejných adresách a u předplatného", () => {
  const fn = (n: string) => zdroj(`supabase/functions/${n}/index.ts`);
  it.each(["public-catalog", "public-inventory", "public-site"])("%s: výpadek je 503, ne „neexistuje“", (n) => {
    const f = fn(n);
    expect(f).toMatch(/if \(chybaServisu\) return docasne\(\);/);
    expect(f.indexOf("if (chybaServisu)")).toBeLessThan(f.indexOf("if (!servis"));
    expect(f).toMatch(/if \(chyba(Modulu|Naroku)\) return docasne\(\);/);
  });
  it("rezervace a objednávka nevzniknou bez opravy, modelu nebo ceny, které zákazník vybral", () => {
    for (const f of [booking, objednavka]) {
      expect(f).toMatch(/docasne = \(\) => json\([^\n]+503\)/);
      expect(f.match(/if \(chyba(Oprav|Dph|Modelu|Ceniku)\) return docasne\(\);/g)?.length).toBeGreaterThanOrEqual(2);
    }
    expect(objednavka.indexOf("if (chybaCeniku)")).toBeLessThan(objednavka.indexOf("delete v.hodnoty[klicSloupce]"));
  });
  it.each(["api-orders", "api-write"])("%s: výpadek není neplatný token", (n) => {
    const f = fn(n);
    expect(f.indexOf("if (chybaZaznamu) return docasne()")).toBeGreaterThan(-1);
    expect(f.indexOf("if (chybaZaznamu) return docasne()")).toBeLessThan(f.indexOf("if (!zaznam ||"));
    expect(f).toContain("if (chybaServisu) return docasne()");
  });
  it("úprava modulu bez načtených původních hodnot nic nezapíše", () => {
    const f = fn("entitlements-manage");
    expect(f.indexOf("if (chybaExisting) return")).toBeGreaterThan(-1);
    expect(f.indexOf("if (chybaExisting) return")).toBeLessThan(f.indexOf(".upsert("));
  });
  it("formulář při výpadku neřekne, že není k dispozici", () => {
    for (const f of [booking, objednavka]) {
      expect(f.match(/if \(servis === "vypadek"\) return json\([^\n]+503/g)?.length).toBe(2);
      expect(f).toContain('zamceni.chyba ? "vypadek" : null');
    }
  });
  it("obnova hesla: neodeslaný e-mail se nehlásí jako odeslaný a výpadek není špatný kód", () => {
    expect(fn("password-reset-request")).toMatch(/if \(!odeslani\.ok\) \{[\s\S]+?status: 502/);
    const potvrzeni = fn("password-reset-confirm");
    expect(potvrzeni.indexOf("status: 503")).toBeGreaterThan(-1);
    expect(potvrzeni.indexOf("status: 503")).toBeLessThan(potvrzeni.indexOf("Kód je neplatný"));
  });
  it("portál neukáže platbu, když nezná firmu, pobočku nebo úhradu", () => {
    const f = fn("portal-ticket");
    expect(f).toMatch(/\[settingsRes, serviceRes, branchRes, firmaRes, firmyRes\]\.find\(\(r\) => r\.error\)[\s\S]+?throw new VypadekDatabaze\(\)/);
    expect(f).toMatch(/if \(fakturyRes\.error\) \{[^}]+throw new VypadekDatabaze\(\)/);
    expect(f).toContain("Vaše volba je uložená");
    const portal = zdroj("web/z/portal.js");
    expect(portal.indexOf("status === 503 && data && data.error")).toBeGreaterThan(-1);
    expect(portal.indexOf("status === 503 && data")).toBeLessThan(portal.indexOf("if (status >= 500)"));
  });
  it("naplánovaná zpráva se při výpadku zkusí znovu, nezruší se", () => {
    const f = fn("automations-run");
    expect(f).toMatch(/if \(error\) throw new CteniSelhalo\(`Zakázku/);
    expect(f.match(/e instanceof CteniSelhalo && (attempts|pokusy) < MAX_SCHEDULE_ATTEMPTS/g)?.length).toBe(2);
  });
  it("předplatné: neověřený stav nezaloží druhé a neukončí to platné", () => {
    const koupe = fn("billing-checkout");
    expect(koupe.indexOf("if (chybaBilling) return zkusitZnovu()")).toBeGreaterThan(-1);
    expect(koupe.indexOf("if (chybaBilling) return zkusitZnovu()")).toBeLessThan(koupe.indexOf('"/checkout/sessions"'));
    expect(koupe).toContain("if (chybaPristupu) return zkusitZnovu()");
    expect(fn("billing-webhook")).toMatch(/if \(chybaTed\) throw new ZapisError/);
  });
});
