import type { Scenar } from "../src/logika/typy";

/**
 * Pilot: zakázka od příjmu po vydání (záznam „prvni-zakazka“ z e2e/videa/zaznamy.spec.ts).
 * Showcase do 30 s, tutorial podrobněji. Titulky říkají, co to servisu přinese.
 */
export const prvniZakazka: Scenar = {
  id: "prvni-zakazka",
  zaznam: "prvni-zakazka",
  uvod: {
    showcase: { nadpis: "Od příjmu po vydání. Bez papírů.", delka: 1.6 },
    tutorial: { nadpis: "Jak projde zakázka servisem", text: "Příjem, oprava, vydání – krok za krokem", delka: 2.4 },
  },
  zaver: {
    showcase: { nadpis: "Zakázky, ceník a záruky na jednom místě.", delka: 3 },
    tutorial: { nadpis: "Vyzkoušejte to na vlastních zakázkách.", delka: 3.2 },
  },
  sceny: [
    {
      id: "prijem",
      od: { id: "nova", posun: -0.5 },
      do: { id: "vytvorit", posun: 0.15 },
      rychlost: { showcase: 1.5, tutorial: 1 },
      rychlostPsani: 3,
      kamera: [
        { cil: "seznam", podleFormatu: { "4x5": { cil: "nova" }, "9x16": { cil: "nova" } } },
        { v: { id: "formular" }, cil: "formular" },
        { v: { id: "zarizeni" }, cil: "zarizeni", okraj: 140 },
        { v: { id: "cenik", posun: -0.4 }, cil: "cenik-pred", okraj: 60 },
        { v: { id: "vytvorit", posun: -0.2 }, cil: "vytvorit", okraj: 160 },
      ],
      titulek: {
        showcase: { nadpis: "Příjem zakázky za pár vteřin", text: "Zákazník, zařízení a oprava z ceníku na jedné obrazovce" },
        tutorial: { nadpis: "1. Přijměte zakázku", text: "Vyplňte zákazníka a zařízení, opravu vyberte z ceníku" },
      },
    },
    {
      id: "cena",
      od: { id: "vytvorit", posun: 0.15 },
      do: { id: "predpokladana-cena", posun: 0.1 },
      rychlost: 1.4,
      drzet: { showcase: 1.6, tutorial: 2.2 },
      kamera: { v: { id: "predpokladana-cena" }, cil: "predpokladana-cena", okraj: 40 },
      titulek: {
        showcase: { nadpis: "Cena se doplní z ceníku", text: "Žádné přepisování, žádné chyby v účtování" },
        tutorial: { nadpis: "2. Zakázka má číslo i cenu", text: "Předpokládaná cena se vzala z vašeho ceníku" },
      },
    },
    {
      id: "oprava",
      od: { id: "oprava-otevrit", posun: -0.5 },
      do: { id: "oprava-hotovo", posun: 0.1 },
      rychlost: { showcase: 1.3, tutorial: 1 },
      drzet: { tutorial: 0.8 },
      kamera: { cil: "detail", okraj: 24, podleFormatu: { "4x5": { cil: "oprava-otevrit", okraj: 120 }, "9x16": { cil: "oprava-otevrit", okraj: 90 } } },
      titulek: {
        showcase: { nadpis: "Stav změníte jedním klikem", text: "Celý tým hned ví, v jaké fázi zakázka je" },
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
      od: { id: "pripraveno-otevrit", posun: -0.4 },
      do: { id: "dokonceno-hotovo", posun: 0.1 },
      rychlost: { showcase: 1.6, tutorial: 1 },
      prechod: "prolnuti",
      kamera: { cil: "detail", okraj: 24, podleFormatu: { "4x5": { cil: "pripraveno-otevrit", okraj: 120 }, "9x16": { cil: "pripraveno-otevrit", okraj: 90 } } },
      titulek: {
        showcase: { nadpis: "Připraveno, vydáno, hotovo", text: "Přehled o každé zakázce bez sešitu a lepíků" },
        tutorial: { nadpis: "5. Připraveno a vydáno", text: "Po opravě Připraveno, při vydání zákazníkovi Dokončeno" },
      },
    },
    {
      id: "zaruka",
      od: { id: "zaruka", posun: -0.1 },
      do: { id: "zaruka", posun: 0.5 },
      drzet: { showcase: 1.8, tutorial: 2.4 },
      prechod: "prolnuti",
      kamera: { cil: "zaruka", okraj: 36 },
      titulek: {
        showcase: { nadpis: "Záruka se hlídá sama", text: "Datum konce záruky vidíte u každé zakázky" },
        tutorial: { nadpis: "6. Záruka běží", text: "Po vydání jobi samo spočítá, do kdy na opravu platí záruka" },
      },
    },
  ],
};
