import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { dokumentyZIndexu, hledej, kmen, nactiSynonyma, normalizuj, pripravIndex, shoda, vzdalenost } from "./napovedaHledani";

const data = JSON.parse(readFileSync(new URL("../../web/napoveda/index.json", import.meta.url), "utf8"));
const index = pripravIndex(dokumentyZIndexu(data), data.synonyma);
const top = (q: string, n = 3) => hledej(index, q, n).map((v) => v.dokument.id);

describe("hledání v nápovědě – základy", () => {
  it("diakritika, kmen a překlepy", () => {
    expect(normalizuj("Účetní Ř")).toBe("ucetni r");
    expect(kmen("fakturou")).toBe(kmen("faktury"));
    expect(vzdalenost("faktrua", "faktura", 1)).toBe(1);
    expect(vzdalenost("faktura", "pokladna", 2)).toBe(3);
    expect(shoda("fakturu", "faktura")).toBeGreaterThan(0.8);
    expect(shoda("tisk", "pisk")).toBe(0.6);
    expect(shoda("ab", "ac")).toBe(0);
  });

  it("synonyma jsou obousměrná", () => {
    const s = nactiSynonyma("# komentář\nsms, esemeska, textovka\n\nkasa, pokladna");
    expect(s.get("esemeska")).toEqual(["sms", "textovka"]);
    expect(s.get("pokladna")).toEqual(["kasa"]);
  });

  it("krátký nebo prázdný dotaz nic nevrací", () => {
    expect(hledej(index, "a")).toEqual([]);
    expect(hledej(index, "   ")).toEqual([]);
  });
});

/**
 * Testovací otázky: očekávaný článek musí být mezi prvními třemi.
 * Přidávej sem dotazy, které lidé opravdu hledají.
 */
const OTAZKY: Array<[string, string]> = [
  ["sms limit", "sms"],
  ["esemeska", "sms"],
  ["textovka zákazníkovi", "sms"],
  ["faktura neplátce", "faktury"],
  ["fakturu", "faktury"],
  ["faktrua", "faktury"],
  ["dobropis", "faktury"],
  ["idoklad", "faktury"],
  ["kauce", "prijem-zakazky"],
  ["hodinová práce", "prijem-zakazky"],
  ["jobidocs netiskne", "tisk-dokumentu"],
  ["tiskárna", "tisk-dokumentu"],
  ["pozvat kolegu", "tym-a-pobocky"],
  ["oprávnění technika", "tym-a-pobocky"],
  ["připraveno k vyzvednutí", "stavy-a-automatizace"],
  ["automatická zpráva", "stavy-a-automatizace"],
  ["storno důvod", "stavy-a-automatizace"],
  ["schválení nabídky", "nabidka-a-portal"],
  ["podpis zákazníka", "nabidka-a-portal"],
  ["tarif", "predplatne"],
  ["zkušební období", "predplatne"],
  ["faktura za jobi", "predplatne"],
  ["registrace", "prvni-kroky"],
  ["ukázková data", "prvni-kroky"],
  ["rezervace na web", "import-a-api"],
  ["import zákazníků csv", "import-a-api"],
  ["webhook", "import-a-api"],
  ["uzávěrka pokladny", "dalsi-moduly"],
  ["zásilka dpd", "dalsi-moduly"],
  ["reklamace", "dalsi-moduly"],
  ["díly minimum", "sklad"],
  ["marže", "sklad"],
];

describe("hledání v nápovědě – testovací otázky", () => {
  it.each(OTAZKY)("„%s“ najde %s", (dotaz, ocekavany) => {
    expect(top(dotaz)).toContain(ocekavany);
  });

  it("průvodci jsou ve výsledcích taky", () => {
    expect(hledej(index, "odpovědět zákazníkovi v sms", 8).some((v) => v.dokument.typ === "pruvodce")).toBe(true);
  });

  it("nesmysl nic nenajde", () => {
    expect(hledej(index, "xyzzyqq")).toEqual([]);
  });

  it("výsledek míří na nejlepší sekci článku", () => {
    const v = hledej(index, "zálohová faktura", 1)[0];
    expect(v.dokument.id).toBe("faktury");
    expect(v.sekce?.id).toBe("zalohova-faktura-a-dobropis");
  });
});
