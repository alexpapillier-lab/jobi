import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  KATEGORIE_APPLE,
  KATEGORIE_DYSON,
  KODY_ZARIZENI,
  OBECNA_SLOVA,
  ZNAK_DYSON,
  kategorieZarizeni,
  skupinyKategorie,
  vstupZeZakazky,
  vyberFirmy,
  zakaznikJeB2b,
  zarizeniNeurcene,
  type FirmaProVyber,
  type NastaveniPrirazeni,
  type PravidloPrirazeni,
} from "../../supabase/functions/_shared/kategorieZarizeni";
import { druhPredani } from "../../supabase/functions/_shared/zpusobPredani";

const koren = resolve(__dirname, "../..");
const migrace = readFileSync(resolve(koren, "supabase/migrations/20270115100000_firmy_pravidla.sql"), "utf8");
const pripady = JSON.parse(readFileSync(resolve(koren, "supabase/tests/firmy_pravidla_pripady.json"), "utf8")) as {
  kategorie: { brand?: string; model?: string; label?: string | null; type?: string; title?: string; ocekavano: string }[];
  predani: { text: string | null; ocekavano: string }[];
  b2b: { jmeno: string; firma?: string; priznak?: boolean; ocekavano: boolean }[];
  neurcene: { brand?: string; model?: string; label?: string | null; type?: string; title?: string; ocekavano: boolean }[];
};

describe("kategorie zařízení – shoda s migrací", () => {
  it("výrazy Dysonu a Applu jsou v SQL stejné a ve stejném pořadí", () => {
    for (const [seznam, odkud] of [[KATEGORIE_DYSON, "dyson"], [KATEGORIE_APPLE, "apple"]] as const) {
      seznam.forEach(([kod, vzor], i) => {
        expect(migrace, `${odkud} ${kod}`).toContain(`(${i + 1}, '${kod}', '${vzor}')`);
      });
    }
    expect(migrace).toContain(`if t ~ '${ZNAK_DYSON}' then`);
  });

  it("seznam kódů je stejný jako zarizeni_kody()", () => {
    const blok = migrace.slice(migrace.indexOf("function public.zarizeni_kody()"));
    const pole = blok.slice(blok.indexOf("array["), blok.indexOf("];"));
    const kody = [...pole.matchAll(/'([a-z0-9_]+)'/g)].map((m) => m[1]);
    expect(kody).toEqual([...KODY_ZARIZENI]);
  });
});

describe("kategorie zařízení – společné případy", () => {
  for (const p of pripady.kategorie) {
    it(`${p.label ?? "—"} / ${p.title ?? "—"} → ${p.ocekavano}`, () => {
      expect(kategorieZarizeni(p)).toBe(p.ocekavano);
    });
  }
  it("skupiny: 230 V a baterie", () => {
    expect(skupinyKategorie("dyson_airwrap")).toEqual(["dyson_airwrap", "dyson_230v", "dyson"]);
    expect(skupinyKategorie("dyson_tycovy")).toEqual(["dyson_tycovy", "dyson_baterie", "dyson"]);
    expect(skupinyKategorie("dyson_neurceno")).toEqual(["dyson_neurceno", "dyson"]);
    expect(skupinyKategorie("apple_mac")).toEqual(["apple_mac", "apple"]);
    expect(skupinyKategorie("ostatni")).toEqual(["ostatni"]);
  });
});

describe("druh předání a B2B – společné případy", () => {
  for (const p of pripady.predani) {
    it(`„${p.text}“ → ${p.ocekavano}`, () => expect(druhPredani(p.text)).toBe(p.ocekavano));
  }
  for (const p of pripady.neurcene) {
    it(`neurčené: ${p.brand ?? ""} ${p.label ?? "—"} / ${p.title ?? "—"} → ${p.ocekavano}`, () => expect(zarizeniNeurcene(p)).toBe(p.ocekavano));
  }
  it("obecná slova jsou v SQL stejná", () => {
    expect(migrace).toContain(`'\\m(${OBECNA_SLOVA})\\M'`);
  });
  for (const p of pripady.b2b) {
    it(`B2B ${p.jmeno} ${p.firma ?? ""} ${p.priznak ? "(příznak)" : ""}`, () => expect(zakaznikJeB2b(p.priznak, p.jmeno, p.firma)).toBe(p.ocekavano));
  }
});

// Vzorové nastavení servisu s více firmami (stejné jako v supabase/tests/firmy_pravidla.sql).
const BRNO = "pobocka-brno";
const PRAHA = "pobocka-praha";
const VELKOODBER = "zakaznik-velkoodber";
// Hlavní firma (Údaje firmy, firma_id null) je cílem pravidel 1, 2 a 4 i výchozí firmou.
const AA = "firma-apple";
const SRO = "firma-sro";
const BAT = "firma-baterie";
const firmy: FirmaProVyber[] = [
  { id: AA, archivovana: false, platnaOd: "2027-01-01" },
  { id: SRO, archivovana: false, platnaOd: "2027-01-01" },
  { id: BAT, archivovana: false, platnaOd: "2027-01-01" },
];
const p = (id: string, poradi: number, cast: Partial<PravidloPrirazeni>): PravidloPrirazeni => ({
  id, poradi, aktivni: true, pobocky: [], zakaznici: [], jenB2b: false, zarizeni: [], predani: [], firmaId: null, ...cast,
});
const pravidla: PravidloPrirazeni[] = [
  p("brno", 1, { pobocky: [BRNO], firmaId: null }),
  p("velkoodber", 2, { zakaznici: [VELKOODBER], firmaId: null }),
  p("apple", 3, { zarizeni: ["apple"], firmaId: AA }),
  p("b2b", 4, { jenB2b: true, firmaId: AA }),
  p("230v", 5, { zarizeni: ["dyson_230v"], firmaId: null }),
  p("posta", 6, { predani: ["posta"], firmaId: SRO }),
  p("baterie", 7, { zarizeni: ["dyson_baterie"], predani: ["osobne"], firmaId: BAT }),
];
const nastaveni: NastaveniPrirazeni = { zapnuto: true, platneOd: "2027-01-01", vychoziFirmaId: null };
const zakazka = (cast: Partial<Parameters<typeof vstupZeZakazky>[0]>) =>
  vstupZeZakazky({ den: "2027-01-05", pobockaId: PRAHA, zakaznikId: null, label: "", predani: "Osobní předání na pobočce", ...cast });

describe("výběr firmy – vzorový servis s více firmami", () => {
  const firma = (cast: Partial<Parameters<typeof vstupZeZakazky>[0]>) => vyberFirmy(nastaveni, pravidla, firmy, zakazka(cast));

  it("iPhone poštou → Firma Apple", () => {
    expect(firma({ label: "iPhone 13", predani: "Pomocí poštovní zásilky" })).toEqual({ pouzit: true, firmaId: AA, pravidloId: "apple" });
  });
  it("Airwrap poštou → hlavní firma (pravidlo 230 V)", () => {
    expect(firma({ label: "Dyson Airwrap", predani: "Poštou – DPD – podání na pobočce" })).toEqual({ pouzit: true, firmaId: null, pravidloId: "230v" });
  });
  it("V15 poštou → s.r.o.", () => {
    expect(firma({ label: "Dyson V15", predani: "Poštou" })).toEqual({ pouzit: true, firmaId: SRO, pravidloId: "posta" });
  });
  it("V15 osobně → firma pro baterie", () => {
    expect(firma({ label: "Dyson V15" })).toEqual({ pouzit: true, firmaId: BAT, pravidloId: "baterie" });
  });
  it("V15 kurýrem → výchozí (baterie platí jen osobně)", () => {
    expect(firma({ label: "Dyson V15", predani: "Prostřednictvím kurýra po Praze" })).toEqual({ pouzit: true, firmaId: null, pravidloId: null });
  });
  it("„Ostatní“ bez značky → výchozí hlavní firma a zařízení je neurčené", () => {
    expect(firma({ label: "Ostatní" })).toEqual({ pouzit: true, firmaId: null, pravidloId: null });
    expect(zarizeniNeurcene({ label: "Ostatní" })).toBe(true);
  });
  it("výchozí firma jde nastavit", () => {
    expect(vyberFirmy({ ...nastaveni, vychoziFirmaId: SRO }, pravidla, firmy, zakazka({ label: "Ostatní" }))).toEqual({ pouzit: true, firmaId: SRO, pravidloId: null });
  });
  it("Brno cokoli → hlavní firma", () => {
    expect(firma({ pobockaId: BRNO, label: "iPhone 13", predani: "Poštou" })).toEqual({ pouzit: true, firmaId: null, pravidloId: "brno" });
    expect(firma({ pobockaId: BRNO, label: "Dyson V15" })).toEqual({ pouzit: true, firmaId: null, pravidloId: "brno" });
  });
  it("Velkoodběr (i s iPhonem) → hlavní firma", () => {
    expect(firma({ zakaznikId: VELKOODBER, zakaznikJmeno: "Velkoodběr (B2B)", label: "iPhone 13" })).toEqual({ pouzit: true, firmaId: null, pravidloId: "velkoodber" });
  });
  it("B2B zákazník s Dysonem poštou → Firma Apple", () => {
    expect(firma({ zakaznikJmeno: "Jan Ondič (B2B)", label: "Dyson V15", predani: "Poštou" })).toEqual({ pouzit: true, firmaId: AA, pravidloId: "b2b" });
  });
  it("zakázka před platností pravidel se nemění", () => {
    expect(firma({ den: "2026-12-31", label: "iPhone 13" })).toEqual({ pouzit: false });
  });
  it("vypnutá pravidla / bez nastavení nic nemění", () => {
    expect(vyberFirmy(null, pravidla, firmy, zakazka({ label: "iPhone 13" }))).toEqual({ pouzit: false });
    expect(vyberFirmy({ ...nastaveni, zapnuto: false }, pravidla, firmy, zakazka({ label: "iPhone 13" }))).toEqual({ pouzit: false });
  });
  it("pravidlo s archivovanou firmou se přeskočí", () => {
    const arch = firmy.map((f) => (f.id === AA ? { ...f, archivovana: true } : f));
    expect(vyberFirmy(nastaveni, pravidla, arch, zakazka({ label: "iPhone 13", predani: "Poštou" }))).toEqual({ pouzit: true, firmaId: SRO, pravidloId: "posta" });
  });
  it("firma, která ještě nevystavuje (platná od), se přeskočí", () => {
    const pozdeji = firmy.map((f) => (f.id === SRO ? { ...f, platnaOd: "2027-02-01" } : f));
    expect(vyberFirmy(nastaveni, pravidla, pozdeji, zakazka({ label: "Dyson V15", predani: "Poštou" }))).toEqual({ pouzit: true, firmaId: null, pravidloId: null });
  });
  it("pořadí rozhoduje – druh zařízení před poštou", () => {
    const obracene = pravidla.map((x) => (x.id === "posta" ? { ...x, poradi: 0 } : x));
    expect(vyberFirmy(nastaveni, obracene, firmy, zakazka({ label: "Dyson Airwrap", predani: "Poštou" }))).toMatchObject({ firmaId: SRO });
  });
});
