import type { FormatId, Obdelnik, Rozvrzeni } from "./typy";

/**
 * Kompozice pro jednotlivé poměry stran. Každá scéna si vybere rozvržení
 * (titulek nahoře, velký text vlevo, detail prvku, počítač s telefonem) a
 * okno aplikace mezi scénami plynule přejede do nového tvaru. Kamera do okna
 * vybírá výřez aplikace tak, aby text zůstal čitelný – nejde o ořez videa.
 */
export type Usporadani = {
  /** Okno aplikace v px výstupu. */
  okno: Obdelnik;
  /** Oblast titulku v px výstupu. */
  titulky: Obdelnik;
  zarovnani: "stred" | "vlevo";
  /** Velikost nadpisu v px. */
  nadpis: number;
  /** Telefon (jen rozvržení „telefon“). */
  telefon?: Obdelnik;
  /** Nejmenší výřez pro toto rozvržení (detail přibližuje víc). */
  minVyrez?: number;
};

export type Format = {
  id: FormatId;
  sirka: number;
  vyska: number;
  /** Nejmenší šířka výřezu aplikace v CSS px (= největší přiblížení). */
  minVyrez: number;
  rozvrzeni: Record<Rozvrzeni, Usporadani>;
  pismo: { text: number };
};

export const FORMATY: Record<FormatId, Format> = {
  "16x9": {
    id: "16x9",
    sirka: 1920,
    vyska: 1080,
    minVyrez: 560,
    pismo: { text: 30 },
    rozvrzeni: {
      nahore: { okno: { x: 272, y: 216, w: 1376, h: 820 }, titulky: { x: 120, y: 40, w: 1680, h: 150 }, zarovnani: "stred", nadpis: 72 },
      vlevo: { okno: { x: 760, y: 110, w: 1080, h: 860 }, titulky: { x: 110, y: 110, w: 590, h: 860 }, zarovnani: "vlevo", nadpis: 88 },
      detail: { okno: { x: 200, y: 230, w: 1520, h: 760 }, titulky: { x: 120, y: 44, w: 1680, h: 150 }, zarovnani: "stred", nadpis: 72, minVyrez: 380 },
      telefon: {
        okno: { x: 100, y: 230, w: 1180, h: 760 }, titulky: { x: 100, y: 50, w: 1180, h: 150 }, zarovnani: "vlevo", nadpis: 70,
        telefon: { x: 1370, y: 80, w: 440, h: 952 },
      },
    },
  },
  "4x5": {
    id: "4x5",
    sirka: 1080,
    vyska: 1350,
    minVyrez: 420,
    pismo: { text: 34 },
    rozvrzeni: {
      nahore: { okno: { x: 48, y: 330, w: 984, h: 972 }, titulky: { x: 64, y: 56, w: 952, h: 250 }, zarovnani: "stred", nadpis: 78 },
      // Na výšku se text vlevo nevejde – velký text nahoře zarovnaný vlevo.
      vlevo: { okno: { x: 48, y: 400, w: 984, h: 902 }, titulky: { x: 72, y: 60, w: 936, h: 320 }, zarovnani: "vlevo", nadpis: 92 },
      detail: { okno: { x: 48, y: 400, w: 984, h: 820 }, titulky: { x: 64, y: 70, w: 952, h: 290 }, zarovnani: "stred", nadpis: 82, minVyrez: 300 },
      telefon: {
        okno: { x: 40, y: 330, w: 700, h: 560 }, titulky: { x: 64, y: 56, w: 952, h: 250 }, zarovnani: "stred", nadpis: 76,
        telefon: { x: 620, y: 450, w: 400, h: 866 },
      },
    },
  },
  "9x16": {
    id: "9x16",
    sirka: 1080,
    vyska: 1920,
    minVyrez: 380,
    pismo: { text: 38 },
    rozvrzeni: {
      nahore: { okno: { x: 48, y: 540, w: 984, h: 1280 }, titulky: { x: 64, y: 150, w: 952, h: 350 }, zarovnani: "stred", nadpis: 92 },
      vlevo: { okno: { x: 48, y: 640, w: 984, h: 1180 }, titulky: { x: 76, y: 160, w: 928, h: 440 }, zarovnani: "vlevo", nadpis: 108 },
      detail: { okno: { x: 48, y: 620, w: 984, h: 1000 }, titulky: { x: 64, y: 180, w: 952, h: 400 }, zarovnani: "stred", nadpis: 96, minVyrez: 280 },
      telefon: {
        okno: { x: 48, y: 470, w: 984, h: 620 }, titulky: { x: 64, y: 120, w: 952, h: 320 }, zarovnani: "stred", nadpis: 88,
        telefon: { x: 300, y: 840, w: 480, h: 1038 },
      },
    },
  },
};

/** Výřez aplikace: střed a šířka v CSS px; výška plyne z tvaru okna. */
export type Kamera = { cx: number; cy: number; w: number };

/**
 * Výřez aplikace kolem cíle pro okno daného poměru stran. Výřez je aspoň
 * `minVyrez` široký (víc se nepřibližuje), nejvýš celá aplikace a nevyjede z ní.
 */
export function kameraNaCil(
  cil: Obdelnik | null,
  aplikace: { width: number; height: number },
  format: Format,
  okno: Obdelnik,
  moznosti: { okraj?: number; zoom?: number; minVyrez?: number } = {},
): Kamera {
  const pomer = okno.w / okno.h;
  // Celá aplikace: na šířku vejde celá, na výšku co nejvíc z levé/střední části.
  const maxW = Math.min(aplikace.width, aplikace.height * pomer);
  const okraj = moznosti.okraj ?? 28;
  const minW = Math.min(maxW, Math.max(moznosti.minVyrez ?? format.minVyrez, moznosti.zoom ? maxW / moznosti.zoom : 0));
  const r: Obdelnik = cil
    ? { x: cil.x - okraj, y: cil.y - okraj, w: cil.w + 2 * okraj, h: cil.h + 2 * okraj }
    : { x: 0, y: 0, w: maxW, h: maxW / pomer };
  const w = Math.min(Math.max(r.w, r.h * pomer, minW), maxW);
  const h = w / pomer;
  // Cíl širší než výřez (na výšku běžné): zarovnat k jeho levému okraji –
  // rozhraní se čte zleva a useknutý začátek textu vypadá jako chyba.
  const x = r.w > w ? r.x : r.x + r.w / 2 - w / 2;
  const y = r.h > h ? r.y : r.y + r.h / 2 - h / 2;
  return { cx: x + w / 2, cy: y + h / 2, w };
}

/** Kamera do okna: posun a měřítko transformace, výřez nevyjede z aplikace. */
export function transformace(k: Kamera, okno: { w: number; h: number }, aplikace: { width: number; height: number }) {
  const w = Math.min(k.w, aplikace.width, aplikace.height * (okno.w / okno.h));
  const meritko = okno.w / w;
  const h = okno.h / meritko;
  const x = Math.max(0, Math.min(k.cx - w / 2, aplikace.width - w));
  const y = Math.max(0, Math.min(k.cy - h / 2, aplikace.height - h));
  return { x, y, meritko };
}

/** Plynulý přechod mezi dvěma kamerami (t 0–1, už vyhlazené). */
export function mezi(a: Kamera, b: Kamera, t: number): Kamera {
  // Šířka se interpoluje logaritmicky – přiblížení pak působí rovnoměrně.
  const w = Math.exp(Math.log(a.w) + (Math.log(b.w) - Math.log(a.w)) * t);
  return { cx: a.cx + (b.cx - a.cx) * t, cy: a.cy + (b.cy - a.cy) * t, w };
}

export function meziObdelniky(a: Obdelnik, b: Obdelnik, t: number): Obdelnik {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, w: a.w + (b.w - a.w) * t, h: a.h + (b.h - a.h) * t };
}

/** Přirozený easing (ease-in-out quint, bez zákmitu). */
export const plynule = (t: number) =>
  t <= 0 ? 0 : t >= 1 ? 1 : t < 0.5 ? 16 * t ** 5 : 1 - Math.pow(-2 * t + 2, 5) / 2;
