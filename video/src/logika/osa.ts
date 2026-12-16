import { kameraNaCil, mezi, type Format, type Kamera } from "./format";
import {
  podleRezimu, type Cil, type KlicKamery, type Kotva, type Obdelnik, type Rezim, type Rozvrzeni, type Scenar, type Titulek, type Udalost, type ZaznamJson,
} from "./typy";

/**
 * Z záznamu a scénáře spočítá časovou osu výstupního videa: úseky záznamu
 * s rychlostí, zastavené snímky, rozvržení scén, klíče kamery, kliknutí,
 * zvýraznění a titulky. Čistá funkce bez Remotionu – testy v osa.test.ts.
 */

export type Usek = {
  /** Snímek výstupu, kde úsek začíná, a jeho délka ve snímcích. */
  od: number;
  delka: number;
  /** Zdrojový čas (s) začátku a rychlost; zastavený snímek má rychlost 0. */
  zdroj: number;
  rychlost: number;
  sceneId: string;
  prechod?: "prolnuti" | "posun";
};

/** Klíč kamery: do `snimek` má dojet; přejezd nezačne dřív než `nejdriv` (střih scény). */
export type KlicKam = { snimek: number; kamera: Kamera; nejdriv: number; /** Při střihu kamera skočí bez přejezdu. */ skok?: boolean };
export type Klik = { snimek: number; x: number; y: number; telefon?: boolean };
export type TitulekNaOse = { od: number; do: number; titulek: Titulek; rozvrzeni: Rozvrzeni };
export type ScenaNaOse = { id: string; od: number; do: number; rozvrzeni: Rozvrzeni; prechod: "strih" | "prolnuti" | "posun" };
export type ZvyrazneniNaOse = { od: number; do: number; cil: Obdelnik; stitek?: string; okraj: number };

export type Osa = {
  fps: number;
  uvod: number;
  obsah: number;
  zaver: number;
  celkem: number;
  sceny: ScenaNaOse[];
  useky: Usek[];
  kamera: KlicKam[];
  kliky: Klik[];
  zvyrazneni: ZvyrazneniNaOse[];
  titulky: TitulekNaOse[];
  uvodText: { nadpis: string; text?: string } | null;
  zaverText: { nadpis?: string } | null;
};

function udalosti(z: ZaznamJson): Udalost[] {
  return [...z.udalosti, ...(z.telefon?.udalosti ?? [])];
}

function cas(z: ZaznamJson, k: Kotva): number {
  for (const u of udalosti(z)) {
    if (u.typ === "psani" && u.id === k.id) return (k.kraj === "do" ? u.do : u.od) + (k.posun ?? 0);
    if (u.typ !== "psani" && u.id === k.id) return u.t + (k.posun ?? 0);
  }
  throw new Error(`Záznam ${z.nazev} nemá událost „${k.id}“ (scénář se neshoduje se záznamem).`);
}

function obdelnikCile(z: ZaznamJson, cil: Cil): Obdelnik | null {
  if (cil === "cele") return null;
  if (typeof cil !== "string") return cil;
  const u = z.udalosti.find((x) => x.id === cil);
  if (!u) throw new Error(`Záznam ${z.nazev} nemá cíl „${cil}“.`);
  if (!u.cil) throw new Error(`Událost „${cil}“ nemá obdélník.`);
  return u.cil;
}

export function spocitejOsu(scenar: Scenar, z: ZaznamJson, rezim: Rezim, format: Format, fps = 30): Osa {
  const uvodDef = podleRezimu(scenar.uvod, rezim) ?? null;
  const zaverDef = podleRezimu(scenar.zaver, rezim) ?? null;
  const uvod = uvodDef ? Math.round((uvodDef.delka ?? 1.6) * fps) : 0;
  const zaver = zaverDef ? Math.round((zaverDef.delka ?? 3) * fps) : 0;

  const sceny: ScenaNaOse[] = [];
  const useky: Usek[] = [];
  const kamera: KlicKam[] = [];
  const kliky: Klik[] = [];
  const zvyrazneni: ZvyrazneniNaOse[] = [];
  const titulky: TitulekNaOse[] = [];
  let snimek = uvod;

  for (const s of scenar.sceny) {
    if (s.rezimy && !s.rezimy.includes(rezim)) continue;
    const od = cas(z, s.od), doo = cas(z, s.do);
    if (doo <= od) throw new Error(`Scéna ${s.id}: konec není po začátku.`);
    const rychlost = podleRezimu(s.rychlost, rezim) ?? 1;
    const drzet = podleRezimu(s.drzet, rezim) ?? 0;
    const rozvrzeni = podleRezimu(s.rozvrzeni, rezim) ?? "nahore";
    const { okno, minVyrez } = format.rozvrzeni[rozvrzeni];
    const zacatekSceny = snimek;

    // Psaní uvnitř scény se zrychlí zvlášť.
    const rychlostPsani = podleRezimu(s.rychlostPsani, rezim) ?? 1;
    const psani = rychlostPsani !== 1
      ? z.udalosti.flatMap((u) => (u.typ === "psani" && u.do > od && u.od < doo ? [[Math.max(u.od, od), Math.min(u.do, doo)] as const] : []))
      : [];
    const hranice: { od: number; do: number; r: number }[] = [];
    let t = od;
    for (const [po, pd] of psani.sort((a, b) => a[0] - b[0])) {
      if (po > t) hranice.push({ od: t, do: po, r: rychlost });
      hranice.push({ od: Math.max(po, t), do: pd, r: rychlost * rychlostPsani });
      t = pd;
    }
    if (t < doo) hranice.push({ od: t, do: doo, r: rychlost });

    /** Zdrojový čas → snímek výstupu (v rámci této scény). */
    const naSnimek = (tz: number): number | null => {
      let f = zacatekSceny;
      for (const h of hranice) {
        if (tz >= h.od && tz <= h.do) return f + ((tz - h.od) / h.r) * fps;
        f += ((h.do - h.od) / h.r) * fps;
      }
      return null;
    };

    let prvni = true;
    const prechod = s.prechod ?? "strih";
    for (const h of hranice) {
      const delka = Math.max(1, Math.round(((h.do - h.od) / h.r) * fps));
      useky.push({ od: snimek, delka, zdroj: h.od, rychlost: h.r, sceneId: s.id, prechod: prvni && prechod !== "strih" ? prechod : undefined });
      prvni = false;
      snimek += delka;
    }
    if (drzet > 0) {
      const delka = Math.round(drzet * fps);
      useky.push({ od: snimek, delka, zdroj: doo, rychlost: 0, sceneId: s.id });
      snimek += delka;
    }
    sceny.push({ id: s.id, od: zacatekSceny, do: snimek, rozvrzeni, prechod });

    for (const [seznam, telefon] of [[z.udalosti, false], [z.telefon?.udalosti ?? [], true]] as const) {
      for (const u of seznam) {
        if (u.typ === "klik" && u.t >= od && u.t <= doo) {
          const f = naSnimek(u.t);
          if (f !== null) kliky.push({ snimek: Math.round(f), x: u.x, y: u.y, telefon });
        }
      }
    }

    const klice: KlicKamery[] = s.kamera ? (Array.isArray(s.kamera) ? s.kamera : [s.kamera]) : [{ cil: "cele" }];
    for (const k of klice) {
      const vlastni = { ...k, ...(k.podleFormatu?.[format.id] ?? {}) };
      const f = k.v ? naSnimek(cas(z, k.v)) ?? zacatekSceny : zacatekSceny;
      kamera.push({
        snimek: Math.round(f),
        nejdriv: zacatekSceny,
        skok: !k.v && zacatekSceny > uvod && prechod === "strih",
        kamera: kameraNaCil(obdelnikCile(z, vlastni.cil), z.viewport, format, okno, { okraj: vlastni.okraj, zoom: vlastni.zoom, minVyrez }),
      });
    }

    for (const zv of s.zvyrazneni ?? []) {
      const zOd = zv.v ? naSnimek(cas(z, zv.v)) ?? zacatekSceny : zacatekSceny;
      const zDo = zv.do ? naSnimek(cas(z, zv.do)) ?? snimek : snimek;
      const cil = obdelnikCile(z, zv.cil);
      if (cil) zvyrazneni.push({ od: Math.round(zOd), do: Math.round(zDo), cil, stitek: zv.stitek, okraj: zv.okraj ?? 8 });
    }

    const tit = podleRezimu(s.titulek, rezim);
    if (tit) {
      const posledni = titulky[titulky.length - 1];
      if (posledni && posledni.do === zacatekSceny && posledni.titulek.nadpis === tit.nadpis && posledni.rozvrzeni === rozvrzeni) posledni.do = snimek;
      else titulky.push({ od: zacatekSceny, do: snimek, titulek: tit, rozvrzeni });
    }
  }

  if (kamera.length === 0 || kamera[0].snimek > uvod) {
    const okno = format.rozvrzeni[sceny[0]?.rozvrzeni ?? "nahore"].okno;
    kamera.unshift({ snimek: uvod, nejdriv: uvod, kamera: kamera[0]?.kamera ?? kameraNaCil(null, z.viewport, format, okno) });
  }
  kamera.sort((a, b) => a.snimek - b.snimek);

  const obsah = snimek - uvod;
  return {
    fps, uvod, obsah, zaver, celkem: uvod + obsah + zaver,
    sceny, useky, kamera, kliky, zvyrazneni, titulky,
    uvodText: uvodDef ? { nadpis: uvodDef.nadpis, text: uvodDef.text } : null,
    zaverText: zaverDef ? { nadpis: zaverDef.nadpis } : null,
  };
}

/** Easing pro kameru a kurzor: ease-in-out cubic. */
export const hladce = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/** Délka přejezdu podle toho, jak daleko a jak moc kamera mění přiblížení. */
function delkaPrejezdu(a: Kamera, b: Kamera): number {
  const posun = Math.hypot(b.cx - a.cx, b.cy - a.cy) / Math.max(a.w, b.w);
  const zoom = Math.abs(Math.log(b.w / a.w));
  return Math.round(Math.min(34, Math.max(16, 16 + 14 * posun + 12 * zoom)));
}

/** Kamera ve snímku: k dalšímu klíči dojede (dorazí v čase klíče). */
export function kameraVeSnimku(osa: Osa, f: number): Kamera {
  const k = osa.kamera;
  // Přejezd končí v čase klíče, ale nezačne před střihem své scény
  // (jinak by kamera mířila na místo, které ve starém záběru ještě není).
  const start = (i: number) => {
    const x = k[i];
    if (x.skok || i === 0) return x.snimek;
    return Math.max(x.snimek - delkaPrejezdu(k[i - 1].kamera, x.kamera), x.nejdriv);
  };
  let i = 0;
  while (i + 1 < k.length && start(i + 1) <= f) i++;
  const b = k[i];
  if (i === 0 || b.skok) return b.kamera;
  const a = k[i - 1];
  const s0 = start(i);
  const konec = Math.max(b.snimek, s0 + 12);
  return mezi(a.kamera, b.kamera, hladce((f - s0) / Math.max(1, konec - s0)));
}

/** Rozvržení ve snímku: mezi scénami s jiným rozvržením se okno přelije za 22 snímků. */
export function scenaVeSnimku(osa: Osa, f: number): { a: ScenaNaOse; b: ScenaNaOse; t: number } {
  const s = osa.sceny;
  let i = s.findIndex((x) => f < x.do);
  if (i < 0) i = s.length - 1;
  const b = s[i];
  const a = i > 0 ? s[i - 1] : b;
  const t = a === b || a.rozvrzeni === b.rozvrzeni ? 1 : Math.min(1, Math.max(0, (f - b.od) / 22));
  return { a, b, t };
}

/** Pozice kurzoru (CSS px aplikace): k dalšímu kliknutí dojede za `pohyb` snímků. */
export function kurzorVeSnimku(osa: Osa, f: number, start: { x: number; y: number }, pohyb = 14): { x: number; y: number } {
  const k = osa.kliky.filter((c) => !c.telefon);
  let pred = start;
  for (const c of k) {
    if (f >= c.snimek) { pred = c; continue; }
    const t = hladce((f - (c.snimek - pohyb)) / pohyb);
    return { x: pred.x + (c.x - pred.x) * t, y: pred.y + (c.y - pred.y) * t };
  }
  return { x: pred.x, y: pred.y };
}
