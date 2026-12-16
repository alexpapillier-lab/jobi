import type { Scenar } from "../src/logika/typy";

/**
 * Fotky z telefonu přes QR (záznam „fotky-z-telefonu“ – počítač i telefon se
 * stejnými hodinami). Hlavní výsledek: fotka se hned objeví v zakázce.
 */
export const fotkyZTelefonu: Scenar = {
  id: "fotky-z-telefonu",
  zaznam: "fotky-z-telefonu",
  telefon: true,
  uvod: {
    showcase: { nadpis: "Fotky z telefonu rovnou v zakázce.", delka: 1.6 },
    tutorial: { nadpis: "Fotky z telefonu přes QR kód", text: "Bez kabelů, e-mailů a přeposílání", delka: 2.4 },
  },
  zaver: { showcase: { delka: 3.4 }, tutorial: { delka: 3.4 } },
  sceny: [
    {
      id: "qr",
      od: { id: "start", posun: -0.2 },
      do: { id: "qr", posun: 0.7 },
      rozvrzeni: { showcase: "vlevo" },
      kamera: [{ cil: "fotky-pred", okraj: 60 }, { v: { id: "qr", posun: -0.1 }, cil: "qr-okno", okraj: 30 }],
      titulek: {
        showcase: { nadpis: "Naskenujte QR kód." },
        tutorial: { nadpis: "1. Otevřete QR kód", text: "V detailu zakázky klikněte na Vyfotit z telefonu" },
      },
    },
    {
      id: "foceni",
      od: { id: "telefon-kamera", posun: -0.9 },
      do: { id: "odeslano", posun: 0.3 },
      rozvrzeni: "telefon",
      prechod: "posun",
      kamera: [{ cil: "qr-okno", okraj: 30 }, { v: { id: "qr-zavrit", posun: 0.3 }, cil: "fotky-pred", okraj: 40 }],
      titulek: {
        showcase: { nadpis: "Vyfoťte zařízení mobilem." },
        tutorial: { nadpis: "2. Vyfoťte zařízení", text: "Telefon otevře stránku s fotoaparátem, nic se neinstaluje" },
      },
    },
    {
      id: "vysledek",
      od: { id: "odeslano", posun: 0.3 },
      do: { id: "fotka", posun: 0.3 },
      drzet: { showcase: 1.8, tutorial: 2.2 },
      rozvrzeni: "telefon",
      kamera: [{ cil: "fotky-pred", okraj: 40 }, { v: { id: "fotka" }, cil: "fotka-blok", okraj: 30 }],
      zvyrazneni: [{ v: { id: "fotka", posun: 0.05 }, cil: "fotka", stitek: "Hned v zakázce", okraj: 6 }],
      titulek: {
        showcase: { nadpis: "Fotka je hned v zakázce." },
        tutorial: { nadpis: "3. Fotka je v zakázce", text: "Objeví se sama, bez obnovování stránky" },
      },
    },
    {
      id: "detail",
      od: { id: "fotka-otevrit", posun: -0.2 },
      do: { id: "lightbox", posun: 0.6 },
      drzet: { showcase: 1.4, tutorial: 1.8 },
      rozvrzeni: { showcase: "detail" },
      prechod: "posun",
      kamera: [{ cil: "fotka-blok", okraj: 30 }, { v: { id: "lightbox", posun: -0.2 }, cil: "lightbox", okraj: 16 }],
      titulek: {
        showcase: { nadpis: "S číslem zakázky přímo na fotce." },
        tutorial: { nadpis: "4. Fotka s popiskem", text: "Na fotce je číslo zakázky a název servisu" },
      },
    },
  ],
};
