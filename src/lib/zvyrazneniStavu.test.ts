/**
 * Zvýraznění stavu ve výpisu zakázek.
 *
 * Nejdůležitější je dopočet barvy písma: barvy stavů si nastavuje servis
 * sám, takže plná výplň libovolnou barvou nesmí skončit bílým textem na
 * žluté.
 */
import { kontrast, parseBarva } from "./barvyStavu";
import { STATUS_COLOR_PALETTE } from "../utils/statusColors";
import { describe, it, expect } from "vitest";
import { barvaTextu, jas, rozlozBarvu, stylStavu, jeZvyrazneni, promenneRadku, promenneOvladani } from "./zvyrazneniStavu";

const CERNA = "#10171A";
const BILA = "#FFFFFF";

describe("rozlozBarvu", () => {
  it("umí #rrggbb i zkrácené #rgb", () => {
    expect(rozlozBarvu("#ff8800")).toEqual({ r: 255, g: 136, b: 0 });
    expect(rozlozBarvu("#f80")).toEqual({ r: 255, g: 136, b: 0 });
    expect(rozlozBarvu("#FF8800")).toEqual({ r: 255, g: 136, b: 0 });
  });

  it("na cokoli jiného vrátí null", () => {
    expect(rozlozBarvu("var(--border)")).toBeNull();
    expect(rozlozBarvu("rgb(1,2,3)")).toBeNull();
    expect(rozlozBarvu("")).toBeNull();
    expect(rozlozBarvu("#12345")).toBeNull();
  });
});

describe("barvaTextu", () => {
  it("na světlém pozadí černá, na tmavém bílá", () => {
    expect(barvaTextu("#FFFFFF")).toBe(CERNA);
    expect(barvaTextu("#000000")).toBe(BILA);
  });

  // Přesně ty případy, kvůli kterým se to počítá.
  it("žlutá chce černý text, tmavě modrá bílý", () => {
    expect(barvaTextu("#FFE500")).toBe(CERNA);
    expect(barvaTextu("#F2C744")).toBe(CERNA);
    expect(barvaTextu("#1B3A6B")).toBe(BILA);
    expect(barvaTextu("#0E7C6B")).toBe(BILA);
  });

  it("zelená váží víc než modrá – čistě modrá je tmavší než čistě zelená", () => {
    expect(jas("#00FF00")!).toBeGreaterThan(jas("#0000FF")!);
    expect(barvaTextu("#00FF00")).toBe(CERNA);
    expect(barvaTextu("#0000FF")).toBe(BILA);
  });

  it("u neznámé barvy nehádá a nechá barvu z motivu", () => {
    expect(barvaTextu("var(--border)")).toBe("var(--text)");
  });
});

describe("stylStavu", () => {
  it("bez zvýraznění nechá panel a jen tenký proužek", () => {
    const s = stylStavu("#0E7C6B", "zadne");
    expect(s.pozadi).toBe("var(--panel)");
    expect(s.barvaPisma).toBe("var(--text)");
    expect(s.sirkaProuzku).toBe(4);
  });

  it("jemné obarví podklad s nízkým krytím a text nechá z motivu", () => {
    const s = stylStavu("#0E7C6B", "jemne");
    expect(s.pozadi).toBe("#0E7C6B1F");
    expect(s.barvaPisma).toBe("var(--text)");
    expect(s.sirkaProuzku).toBe(6);
  });

  it("výrazné vyplní barvou a dopočítá čitelný text", () => {
    expect(stylStavu("#FFE500", "vyrazne").pozadi).toBe("#FFE500");
    expect(stylStavu("#FFE500", "vyrazne").barvaPisma).toBe(CERNA);
    expect(stylStavu("#1B3A6B", "vyrazne").barvaPisma).toBe(BILA);
  });

  // Hotové zakázky nemají křičet stejně jako ty, co čekají na práci.
  it("konečný stav ztlumí", () => {
    expect(stylStavu("#0E7C6B", "jemne", true).pozadi).toBe("#0E7C6B0A");
    const v = stylStavu("#FFE500", "vyrazne", true);
    expect(v.pozadi).toBe("#FFE50055");
    expect(v.barvaPisma).toBe("var(--text)");
  });

  // Zakázkový list: plná barva bez průhlednosti, hotové zakázky stejně syté.
  it("plné vyplní každý řádek plnou barvou, i hotový", () => {
    const s = stylStavu("#111111", "plne", true);
    expect(s.pozadi).toBe("#111111");
    expect(s.barvaPisma).toBe(BILA);
    expect(s.ramecek).toBe("#111111");
    expect(s.plnaVyplne).toBe(true);
    expect(stylStavu("#FFE500", "plne").barvaPisma).toBe(CERNA);
  });

  it("na proměnnou CSS se chová jako bez zvýraznění – nedá se z ní počítat", () => {
    const s = stylStavu(undefined, "vyrazne");
    expect(s.pozadi).toBe("var(--panel)");
    expect(s.barvaPisma).toBe("var(--text)");
  });
});

describe("promenneRadku", () => {
  it("bez podbarvení nic nepřepisuje", () => {
    expect(promenneRadku(stylStavu("#0E7C6B", "zadne"))).toEqual({});
  });

  it("na jemném podbarvení jen zvýrazní tlumený text, písmo zůstává z motivu", () => {
    // Ztlumený hotový stav není plná výplň.
    for (const stav of [stylStavu("#0E7C6B", "jemne"), stylStavu("#0E7C6B", "vyrazne", true)]) {
      expect(Object.keys(promenneRadku(stav))).toEqual(["--muted"]);
    }
  });

  // Sdílené prvky karty berou barvu z proměnných, ne z rodiče. Bez přepisu
  // by na sytě modrém řádku zůstalo šedé datum a jméno zákazníka.
  it("na plné výplni přepíše text, tlumený text i akcent podle písma", () => {
    const tmave = promenneRadku(stylStavu("#1B3A6B", "vyrazne"));
    expect(tmave["--text"]).toBe(BILA);
    expect(tmave["--muted"]).toContain("255,255,255");
    expect(tmave["--accent"]).toBe(BILA);

    const svetle = promenneRadku(stylStavu("#FFE500", "vyrazne"));
    expect(svetle["--text"]).toBe(CERNA);
    expect(svetle["--muted"]).toContain("16,23,26");
  });
});

describe("čitelnost tlumeného písma", () => {
  it("na každé barvě z palety má aspoň 4,5 : 1 (nebo je to plné písmo)", () => {
    for (const { bg } of STATUS_COLOR_PALETTE) {
      const muted = promenneRadku(stylStavu(bg, "plne"))["--muted"];
      const [r, g, b, a = 1] = muted.match(/[\d.]+/g)!.map(Number);
      const p = parseBarva(bg)!;
      const smes = [r, g, b].map((x, i) => x * a + p[i] * (1 - a)) as [number, number, number];
      expect(a === 1 || kontrast(smes, p) >= 4.45, `${bg} ${muted}`).toBe(true);
    }
  });
});

describe("promenneOvladani", () => {
  // Pilulka stavu má světlý podklad – na tmavém řádku nesmí zdědit bílé písmo.
  it("na plné výplni vrátí ovládání k barvám motivu, jinak nic", () => {
    const o = promenneOvladani(stylStavu("#111111", "plne"));
    expect(o["--text"]).toBe("var(--text-puvodni)");
    expect(o["--accent"]).toBe("var(--accent-puvodni)");
    expect(o.color).toBe("var(--text-puvodni)");
    expect(promenneOvladani(stylStavu("#111111", "jemne"))).toEqual({});
  });
});

describe("jeZvyrazneni", () => {
  it("propustí jen známé hodnoty", () => {
    expect(jeZvyrazneni("jemne")).toBe(true);
    expect(jeZvyrazneni("vyrazne")).toBe(true);
    expect(jeZvyrazneni("zadne")).toBe(true);
    expect(jeZvyrazneni("plne")).toBe(true);
    expect(jeZvyrazneni("silne")).toBe(false);
    expect(jeZvyrazneni(null)).toBe(false);
  });
});
