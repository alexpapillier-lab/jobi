import { describe, it, expect } from "vitest";
import { parseCsv } from "./csv";
import { parsujCastku, parsujDatum, pripravZakazky } from "./importZakazek";
import { dekodujText, nactiTabulku, spojJmenoAPrijmeni } from "./tabulkaZeSouboru";
import { vytvorXlsx } from "./xlsx";

/** „Jméno;Telefon / Dvořák;777“ tak, jak to uloží český Excel (Windows-1250). */
const CP1250 = new Uint8Array([0x4a, 0x6d, 0xe9, 0x6e, 0x6f, 0x3b, 0x54, 0x65, 0x6c, 0x0d, 0x0a, 0x44, 0x76, 0x6f, 0xf8, 0xe1, 0x6b, 0x3b, 0x37, 0x37, 0x37]);

describe("soubor z importu", () => {
  it("CSV z českého Excelu (Windows-1250) si nechá háčky", async () => {
    const t = await nactiTabulku(new Blob([CP1250]));
    expect(t.hlavicka).toEqual(["Jméno", "Tel"]);
    expect(t.radky).toEqual([["Dvořák", "777"]]);
  });

  it("UTF-8 s BOM i bez a UTF-16 z „Text v Unicode“", () => {
    expect(dekodujText(new TextEncoder().encode("Žluťoučký"))).toBe("Žluťoučký");
    const u16 = new Uint8Array([0xff, 0xfe, ...[..."Říp"].flatMap((z) => [z.charCodeAt(0) & 255, z.charCodeAt(0) >> 8])]);
    expect(dekodujText(u16).replace("\uFEFF", "")).toBe("Říp");
  });

  it("sešit .xlsx se přečte rovnou", async () => {
    const x = vytvorXlsx({ nazev: "List", hlavicka: ["Jméno", "Cena"], radky: [["Dvořák", 1250.5], ["", ""]] });
    const t = await nactiTabulku(new Blob([x as BlobPart]));
    expect(t.hlavicka).toEqual(["Jméno", "Cena"]);
    expect(t.radky).toEqual([["Dvořák", "1250.5"]]);
  });

  it("starý .xls a poškozený sešit řeknou, co s tím", async () => {
    await expect(nactiTabulku(new Blob([new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0])]))).rejects.toThrow(/\.xls/);
    await expect(nactiTabulku(new Blob([new Uint8Array([0x50, 0x4b, 3, 4, 0])]))).rejects.toThrow(/znovu/);
  });

  it("jméno a příjmení ze dvou sloupců se spojí v pořadí jméno příjmení", () => {
    const t = spojJmenoAPrijmeni(parseCsv("Příjmení;Telefon;Jméno\nNovák;777;Jan\nDvořák;778\n"));
    expect(t.hlavicka).toEqual(["Jméno a příjmení", "Telefon"]);
    expect(t.radky).toEqual([["Jan Novák", "777"], ["Dvořák", "778"]]);
    const jedno = parseCsv("Jméno a příjmení;Telefon\nJan Novák;777\n");
    expect(spojJmenoAPrijmeni(jedno)).toBe(jedno);
  });

  it("řádek sep=; není hlavička", () => {
    expect(parseCsv("sep=,\r\nA,B;C\r\n1,2\r\n")).toEqual({ hlavicka: ["A", "B;C"], radky: [["1", "2"]], oddelovac: "," });
  });

  it("částky, jak je lidé píšou", () => {
    expect(["1.250 Kč", "12.500", "1.250.000", "1250,-", "1 250,--", "1,250.50", "0.500", "12.5", "-1.200"].map(parsujCastku))
      .toEqual([1250, 12500, 1250000, 1250, 1250, 1250.5, 0.5, 12.5, -1200]);
  });

  it("datum jako číslo ze sešitu", () => {
    const d = new Date(parsujDatum("44903.4104166667")!);
    expect([d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes()]).toEqual([2022, 12, 8, 9, 51]);
  });

  it("čísla zkrácená Excelem se do zakázky neuloží a zkrácené číslo zakázky je chyba", () => {
    const t = parseCsv("Číslo zakázky;Telefon;IMEI;Sériové číslo\nA1;4,20601E+11;3,56789E+14;5E10\n1,2E+10;;;\n");
    const p = pripravZakazky(t, ["code", "customer_phone", "device_imei", "device_serial"], { stavy: [{ key: "received", label: "Přijato", isFinal: false }], fallbackKey: "received", existujiciKody: new Set() });
    const [prvni, druhy] = p.zaznamy;
    expect(prvni.stav === "novy" && [prvni.data.customer_phone, prvni.data.device_imei, prvni.data.device_serial]).toEqual([null, null, "5E10"]);
    expect(druhy.stav).toBe("chyba");
  });
});
