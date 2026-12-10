import { describe, expect, it } from "vitest";
import {
  dochazi, dochaziBrzy, kusyVeSkladech, marze, najdiPodleKodu, navrhObjednavky, odpovidaDotazu, proHledani,
  seradDily, skladCsv, stavDilu, textProHledani, vydrziDni, vypadaJakoEan, type DilProVypocet,
} from "./skladDily";

function dil(c: Partial<DilProVypocet> & { name: string }): DilProVypocet {
  return { id: c.name, stock: 0, stockByWarehouse: {}, price: 100, modelIds: [], ...c };
}

describe("stav dílu", () => {
  it("dochází zahrnuje i vyprodané – jedna definice pro přehled i objednávky", () => {
    expect(dochazi({ stock: 0 })).toBe(true);
    expect(dochazi({ stock: 4 })).toBe(true); // výchozí minimum 5
    expect(dochazi({ stock: 5 })).toBe(false);
    expect(dochazi({ stock: 2, minStock: 2 })).toBe(false);
    expect(stavDilu({ stock: 0 })).toBe("vyprodano");
    expect(stavDilu({ stock: 3 })).toBe("dochazi");
    expect(stavDilu({ stock: 9 })).toBe("ok");
  });

  it("marže bez nákupní ceny neexistuje", () => {
    expect(marze({ price: 890, purchasePrice: 427 })).toEqual({ kc: 463, procent: 52 });
    expect(marze({ price: 890, purchasePrice: null })).toBeNull();
    expect(marze({ price: 0, purchasePrice: 10 })).toEqual({ kc: -10, procent: null });
  });

  it("kusy jen ve vybraných skladech", () => {
    const p = { stock: 7, stockByWarehouse: { a: 2, b: 5 } };
    expect(kusyVeSkladech(p, null)).toBe(7);
    expect(kusyVeSkladech(p, ["b"])).toBe(5);
    expect(kusyVeSkladech(p, ["c"])).toBe(0);
  });
});

describe("spotřeba", () => {
  it("vydrží: volné kusy / denní spotřeba, bez spotřeby se neodhaduje", () => {
    expect(vydrziDni(5, 90)).toBe(5);
    expect(vydrziDni(5, 45)).toBe(10);
    expect(vydrziDni(0, 45)).toBe(0);
    expect(vydrziDni(-2, 45)).toBe(0);
    expect(vydrziDni(5, 0)).toBeNull();
  });

  it("dochází brzy = nevydrží dodací lhůtu + týden", () => {
    expect(dochaziBrzy(4, 2)).toBe(true);
    expect(dochaziBrzy(9, 2)).toBe(false);
    expect(dochaziBrzy(6, null)).toBe(true);
    expect(dochaziBrzy(null, 2)).toBe(false);
  });

  it("návrh objednávky: na 30 dní, aspoň do minima, bez kusů na cestě", () => {
    expect(navrhObjednavky({ volne: 2, minimum: 5, naCeste: 0, spotrebaZaObdobi: 90 })).toBe(28);
    expect(navrhObjednavky({ volne: 2, minimum: 5, naCeste: 0, spotrebaZaObdobi: 0 })).toBe(3);
    expect(navrhObjednavky({ volne: 2, minimum: 5, naCeste: 10, spotrebaZaObdobi: 0 })).toBe(0);
  });
});

describe("hledání", () => {
  const modely: Record<string, string> = { m13: "Apple iPhone 13", ms23: "Samsung Galaxy S23" };
  const baterie = dil({ name: "Baterie", sku: "DIL-00213", barcode: "8590000012134", supplierSku: "SUP-213", modelIds: ["m13"] });
  const text = textProHledani(baterie, (id) => modely[id]);

  it("najde podle modelu, kódu, EAN i kódu dodavatele, bez ohledu na pořadí slov a diakritiku", () => {
    expect(odpovidaDotazu(text, "iphone 13 bat")).toBe(true);
    expect(odpovidaDotazu(text, "BATERIE")).toBe(true);
    expect(odpovidaDotazu(text, "báterie")).toBe(true);
    expect(odpovidaDotazu(text, "dil-00213")).toBe(true);
    expect(odpovidaDotazu(text, "8590000012134")).toBe(true);
    expect(odpovidaDotazu(text, "sup-213")).toBe(true);
    expect(odpovidaDotazu(text, "galaxy")).toBe(false);
    expect(odpovidaDotazu(text, "   ")).toBe(true);
  });

  it("proHledani odstraní diakritiku a sjednotí mezery", () => {
    expect(proHledani("  Ochranné   SKLO ")).toBe("ochranne sklo");
  });

  it("čtečka: přednost má EAN, pak kód, pak kód dodavatele; mezery a pomlčky nevadí", () => {
    const a = dil({ name: "A", sku: "123", barcode: null });
    const b = dil({ name: "B", sku: "X", barcode: "123" });
    const c = dil({ name: "C", supplierSku: "SUP 9" });
    expect(najdiPodleKodu("123", [a, b, c])?.name).toBe("B");
    expect(najdiPodleKodu("sup-9", [a, b, c])?.name).toBe("C");
    expect(najdiPodleKodu("x", [a, b, c])?.name).toBe("B");
    expect(najdiPodleKodu("nic", [a, b, c])).toBeNull();
    expect(najdiPodleKodu("  ", [a, b, c])).toBeNull();
  });

  it("vypadá jako EAN", () => {
    expect(vypadaJakoEan("8590000012134")).toBe(true);
    expect(vypadaJakoEan("12345678")).toBe(true);
    expect(vypadaJakoEan("DIL-1")).toBe(false);
    expect(vypadaJakoEan("123")).toBe(false);
  });
});

describe("řazení", () => {
  const dily = [
    dil({ name: "Displej 10", stock: 20, price: 2000 }),
    dil({ name: "displej 9", stock: 0, price: 500 }),
    dil({ name: "Baterie", stock: 3, price: 900, purchasePrice: 400 }),
  ];
  it("název přirozeně (9 před 10), stav od vyprodaných, kusy od nejvíc", () => {
    expect(seradDily(dily, "nazev").map((d) => d.name)).toEqual(["Baterie", "displej 9", "Displej 10"]);
    expect(seradDily(dily, "stav").map((d) => d.name)).toEqual(["displej 9", "Baterie", "Displej 10"]);
    expect(seradDily(dily, "skladem").map((d) => d.name)).toEqual(["Displej 10", "Baterie", "displej 9"]);
    expect(seradDily(dily, "hodnota")[0].name).toBe("Displej 10");
  });
  it("nemění vstupní pole", () => {
    const kopie = [...dily];
    seradDily(dily, "skladem");
    expect(dily).toEqual(kopie);
  });
});

describe("export CSV", () => {
  it("středník, BOM, desetinná čárka, sloupec za každý sklad, uvozovky kolem středníku", () => {
    const csv = skladCsv(
      [dil({ name: 'Díl; "A"', sku: "K1", stock: 3, stockByWarehouse: { w1: 1, w2: 2 }, price: 99.5, purchasePrice: 50 })],
      [{ id: "w1", name: "Hlavní" }, { id: "w2", name: "Brno" }],
      { kategorie: () => "Baterie", modely: () => "iPhone 13", dodavatel: () => "Fiktiv", rezervovano: () => 1 },
    );
    expect(csv.startsWith("﻿")).toBe(true);
    const [hlavicka, radek] = csv.slice(1).trim().split("\r\n");
    expect(hlavicka).toContain("Sklad: Hlavní;Sklad: Brno");
    expect(radek).toBe('"Díl; ""A""";K1;;Baterie;iPhone 13;3;1;2;1;5;50;99,5;50;Fiktiv;');
  });
});
