import type { Scenar } from "../src/logika/typy";

/**
 * Pilot: zakázka od příjmu po vydání (záznam „prvni-zakazka“ z e2e/videa/zaznamy.spec.ts).
 * Showcase ~20 s: střídá rozvržení (text vlevo, detail prvku, titulek nahoře),
 * rutinní vyplňování vynechá a ukazuje hlavně výsledek akcí.
 * Tutorial projde všechny kroky s popisem.
 */
export const prvniZakazka: Scenar = {
  id: "prvni-zakazka",
  zaznam: "prvni-zakazka",
  uvod: {
    showcase: { nadpis: "Od příjmu po vydání. Bez papírů.", delka: 1.5 },
    tutorial: { nadpis: "Jak projde zakázka servisem", text: "Příjem, oprava, vydání – krok za krokem", delka: 2.4 },
  },
  zaver: { showcase: { delka: 3.4 }, tutorial: { delka: 3.4 } },
  sceny: [
    // Showcase: jen otevření formuláře, vyplňování zákazníka přeskočí.
    {
      id: "prijem-start",
      rezimy: ["showcase"],
      od: { id: "nova", posun: -0.4 },
      // Jméno a telefon se píšou zrychleně, ale bez skoku – formulář se vyplňuje před očima.
      do: { id: "zarizeni", posun: -0.35 },
      rozvrzeni: "vlevo",
      rychlost: 1.3,
      rychlostPsani: 1.8,
      kamera: [
        { cil: "seznam" },
        { v: { id: "formular" }, cil: "formular" },
        // Obě pole naráz (jméno + telefon, CSS px ze záznamu), ať telefon na výšku neuteče z výřezu.
        { v: { id: "jmeno", posun: -0.3 }, cil: { x: 212, y: 140, w: 856, h: 70 }, okraj: 40 },
      ],
      titulek: { nadpis: "Nová zakázka za pár vteřin." },
    },
    {
      id: "prijem-cenik",
      rezimy: ["showcase"],
      od: { id: "zarizeni", posun: -0.35 },
      do: { id: "vytvorit", posun: 0.15 },
      rozvrzeni: "vlevo",
      // Navazuje plynule na předchozí scénu (stejný okamžik záznamu).
      prechod: "strih",
      rychlost: 1.15,
      rychlostPsani: 1.4,
      kamera: [
        { cil: "zarizeni", okraj: 150 },
        { v: { id: "cenik", posun: -0.4 }, cil: "cenik-pred", okraj: 70 },
        { v: { id: "vytvorit", posun: -0.1 }, cil: "vytvorit", okraj: 200 },
      ],
      zvyrazneni: [{ v: { id: "cenik", posun: 0.05 }, do: { id: "vytvorit", posun: -0.25 }, cil: "cenik", stitek: "Z ceníku", okraj: 6 }],
      titulek: { nadpis: "Nová zakázka za pár vteřin." },
    },
    // Tutorial: celý příjem.
    {
      id: "prijem",
      rezimy: ["tutorial"],
      od: { id: "nova", posun: -0.5 },
      do: { id: "vytvorit", posun: 0.15 },
      rychlostPsani: 1.3,
      kamera: [
        { cil: "seznam", podleFormatu: { "4x5": { cil: "nova" }, "9x16": { cil: "nova" } } },
        { v: { id: "formular" }, cil: "formular" },
        {
          v: { id: "jmeno", posun: -0.2 }, cil: { x: 200, y: 110, w: 880, h: 110 }, okraj: 30,
          podleFormatu: { "4x5": { cil: "jmeno", okraj: 30 }, "9x16": { cil: "jmeno", okraj: 30 } },
        },
        {
          v: { id: "telefon", posun: -0.3 }, cil: { x: 200, y: 110, w: 880, h: 110 }, okraj: 30,
          podleFormatu: { "4x5": { cil: "telefon", okraj: 30 }, "9x16": { cil: "telefon", okraj: 30 } },
        },
        { v: { id: "telefon", kraj: "do", posun: 0.2 }, cil: "formular" },
        { v: { id: "zarizeni", posun: -0.4 }, cil: "zarizeni", okraj: 140 },
        { v: { id: "cenik", posun: -0.4 }, cil: "cenik-pred", okraj: 60 },
        { v: { id: "vytvorit", posun: -0.2 }, cil: "vytvorit", okraj: 160 },
      ],
      zvyrazneni: [{ v: { id: "cenik", posun: 0.05 }, do: { id: "vytvorit", posun: -0.25 }, cil: "cenik", stitek: "Z ceníku", okraj: 6 }],
      titulek: { tutorial: { nadpis: "1. Přijměte zakázku", text: "Vyplňte zákazníka a zařízení, opravu vyberte z ceníku" } },
    },
    {
      id: "cena",
      od: { id: "detail", posun: -0.3 },
      do: { id: "predpokladana-cena", posun: 0.1 },
      rychlost: 1.4,
      drzet: { showcase: 1.9, tutorial: 2.2 },
      rozvrzeni: { showcase: "detail" },
      prechod: "posun",
      // Karta Zařízení a řádek s cenou (obdélníky ze záznamu v CSS px – značka
      // „predpokladana-cena-text“ chytá skrytý řádek v seznamu za detailem).
      kamera: {
        cil: { x: 650, y: 280, w: 510, h: 162 }, okraj: 24,
        // Na výšku jen řádky opravy a ceny, ať jsou čitelné na telefonu.
        podleFormatu: { "4x5": { cil: { x: 664, y: 378, w: 262, h: 48 }, okraj: 18 }, "9x16": { cil: { x: 664, y: 378, w: 262, h: 48 }, okraj: 18 } },
      },
      zvyrazneni: [{ v: { id: "predpokladana-cena", posun: 0.05 }, cil: { x: 670, y: 400, w: 254, h: 22 }, stitek: "Doplněno z ceníku", okraj: 8 }],
      titulek: {
        showcase: { nadpis: "Cena se doplní sama." },
        tutorial: { nadpis: "2. Zakázka má číslo i cenu", text: "Předpokládaná cena se vzala z vašeho ceníku" },
      },
    },
    {
      id: "oprava",
      od: { id: "oprava-otevrit", posun: -0.4 },
      do: { id: "oprava-hotovo", posun: 0.1 },
      rychlost: { showcase: 1.15, tutorial: 1 },
      drzet: { showcase: 0.7, tutorial: 0.8 },
      rozvrzeni: { showcase: "vlevo" },
      prechod: "posun",
      kamera: { cil: "detail", okraj: 24 },
      zvyrazneni: [{ v: { id: "oprava-hotovo", posun: -0.3 }, cil: "oprava-stav", stitek: "Celý tým to vidí", okraj: 6 }],
      titulek: {
        showcase: { nadpis: "Stav změníte jedním klikem." },
        tutorial: { nadpis: "3. Pusťte se do opravy", text: "Stav přepnete v hlavičce zakázky" },
      },
    },
    {
      id: "celkem",
      rezimy: ["tutorial"],
      od: { id: "oprava-hotovo", posun: 0.1 },
      do: { id: "cena", posun: 0.2 },
      drzet: 2,
      prechod: "prolnuti",
      kamera: { v: { id: "cena" }, cil: "cena", okraj: 40 },
      titulek: { tutorial: { nadpis: "4. Provedené opravy a cena", text: "Oprava z ceníku je v zakázce i s cenou a náklady" } },
    },
    {
      id: "vydani",
      od: { id: "pripraveno-otevrit", posun: -0.3 },
      do: { id: "dokonceno-hotovo", posun: 0.1 },
      rychlost: { showcase: 1.5, tutorial: 1 },
      drzet: { showcase: 0.9, tutorial: 0.6 },
      prechod: "prolnuti",
      kamera: { cil: "detail", okraj: 24 },
      zvyrazneni: [{ v: { id: "dokonceno-hotovo", posun: -0.3 }, cil: "dokonceno-stav", stitek: "Vydáno", okraj: 6 }],
      titulek: {
        showcase: { nadpis: "Připraveno, vydáno, hotovo." },
        tutorial: { nadpis: "5. Připraveno a vydáno", text: "Po opravě Připraveno, při vydání zákazníkovi Dokončeno" },
      },
    },
    {
      id: "zaruka",
      od: { id: "zaruka", posun: -0.1 },
      do: { id: "zaruka", posun: 0.4 },
      drzet: { showcase: 2.1, tutorial: 2.4 },
      rozvrzeni: { showcase: "detail" },
      prechod: "posun",
      kamera: { cil: "zaruka-text", okraj: 60 },
      zvyrazneni: [{ v: { id: "zaruka", posun: 0.1 }, cil: "zaruka-text", stitek: "Hlídá se samo", okraj: 8 }],
      titulek: {
        showcase: { nadpis: "Záruka se spočítá sama." },
        tutorial: { nadpis: "6. Záruka běží", text: "Po vydání jobi samo spočítá, do kdy na opravu platí záruka" },
      },
    },
  ],
};
