import type { FormatId, Obdelnik } from "./typy";

/**
 * Kompozice pro jednotlivé poměry stran. Okno aplikace má v každém formátu
 * jiný tvar (na výšku je užší a vyšší), kamera do něj vybírá výřez aplikace
 * tak, aby text zůstal čitelný – nejde o ořez hotového videa.
 */
export type Format = {
  id: FormatId;
  sirka: number;
  vyska: number;
  /** Okno aplikace v px výstupu. */
  okno: Obdelnik;
  /** Oblast titulků v px výstupu. */
  titulky: Obdelnik;
  /** Nejmenší šířka výřezu aplikace v CSS px (= největší přiblížení). */
  minVyrez: number;
  pismo: { nadpis: number; text: number };
};

export const FORMATY: Record<FormatId, Format> = {
  "16x9": {
    id: "16x9",
    sirka: 1920,
    vyska: 1080,
    okno: { x: 272, y: 196, w: 1376, h: 840 },
    titulky: { x: 120, y: 44, w: 1680, h: 136 },
    minVyrez: 620,
    pismo: { nadpis: 54, text: 28 },
  },
  "4x5": {
    id: "4x5",
    sirka: 1080,
    vyska: 1350,
    okno: { x: 48, y: 330, w: 984, h: 972 },
    titulky: { x: 64, y: 64, w: 952, h: 240 },
    minVyrez: 440,
    pismo: { nadpis: 60, text: 32 },
  },
  "9x16": {
    id: "9x16",
    sirka: 1080,
    vyska: 1920,
    okno: { x: 48, y: 520, w: 984, h: 1300 },
    titulky: { x: 64, y: 150, w: 952, h: 330 },
    minVyrez: 400,
    pismo: { nadpis: 68, text: 36 },
  },
};

export type Kamera = { x: number; y: number; meritko: number };

/**
 * Výřez aplikace kolem cíle v poměru stran okna. Výřez je aspoň `minVyrez`
 * široký (víc se nepřibližuje), nejvýš celá aplikace a nevyjede z ní.
 */
export function kameraNaCil(
  cil: Obdelnik | null,
  aplikace: { width: number; height: number },
  format: Format,
  moznosti: { okraj?: number; zoom?: number } = {},
): Kamera {
  const pomer = format.okno.w / format.okno.h;
  // Celá aplikace: na šířku vejde celá, na výšku co nejvíc z levé/střední části.
  const maxW = Math.min(aplikace.width, aplikace.height * pomer);
  const okraj = moznosti.okraj ?? 28;
  const minW = Math.max(format.minVyrez, moznosti.zoom ? maxW / moznosti.zoom : 0);
  let r: Obdelnik = cil
    ? { x: cil.x - okraj, y: cil.y - okraj, w: cil.w + 2 * okraj, h: cil.h + 2 * okraj }
    : { x: 0, y: 0, w: maxW, h: maxW / pomer };
  let w = Math.max(r.w, r.h * pomer, Math.min(minW, maxW));
  w = Math.min(w, maxW);
  const h = w / pomer;
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
  // Cíl širší než výřez (na výšku běžné): zarovnat k jeho levému okraji –
  // rozhraní se čte zleva a useknutý začátek textu vypadá jako chyba.
  let x = r.w > w ? r.x : cx - w / 2;
  let y = r.h > h ? r.y : cy - h / 2;
  x = Math.max(0, Math.min(x, aplikace.width - w));
  y = Math.max(0, Math.min(y, aplikace.height - h));
  r = { x, y, w, h };
  return { x: r.x, y: r.y, meritko: format.okno.w / r.w };
}

/** Plynulý přechod mezi dvěma kamerami (t 0–1, už vyhlazené). */
export function mezi(a: Kamera, b: Kamera, t: number): Kamera {
  // Měřítko se interpoluje logaritmicky – přiblížení pak působí rovnoměrně.
  const m = Math.exp(Math.log(a.meritko) + (Math.log(b.meritko) - Math.log(a.meritko)) * t);
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, meritko: m };
}
