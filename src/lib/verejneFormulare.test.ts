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
