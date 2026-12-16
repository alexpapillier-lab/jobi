import { kameraNaCil, type Format, type Kamera } from "./format";
import { podleRezimu, type Cil, type KlicKamery, type Kotva, type Obdelnik, type Rezim, type Scenar, type Titulek, type ZaznamJson } from "./typy";

/**
 * Z záznamu a scénáře spočítá časovou osu výstupního videa: úseky záznamu
 * s rychlostí, zastavené snímky, klíče kamery, kliknutí kurzoru a titulky.
 * Čistá funkce bez Remotionu – testuje ji video/src/logika/osa.test.ts.
 */

export type Usek = {
  /** Snímek výstupu, kde úsek začíná, a jeho délka ve snímcích. */
  od: number;
  delka: number;
  /** Zdrojový čas (s) začátku a rychlost; zastavený snímek má rychlost 0. */
  zdroj: number;
  rychlost: number;
  sceneId: string;
  prolnuti?: boolean;
};

/** Klíč kamery: do `snimek` má dojet; přejezd nezačne dřív než `nejdriv` (střih scény). */
export type KlicKam = { snimek: number; kamera: Kamera; nejdriv: number; /** Při střihu kamera skočí bez přejezdu. */ skok?: boolean };
export type Klik = { snimek: number; x: number; y: number };
export type TitulekNaOse = { od: number; do: number; titulek: Titulek };

export type Osa = {
  fps: number;
  uvod: number;
  obsah: number;
  zaver: number;
  celkem: number;
  useky: Usek[];
  kamera: KlicKam[];
  kliky: Klik[];
  titulky: TitulekNaOse[];
  uvodText: { nadpis: string; text?: string } | null;
  zaverText: { nadpis?: string } | null;
};

function cas(z: ZaznamJson, k: Kotva): number {
  for (const u of z.udalosti) {
    if (u.typ === "psani" && u.id === k.id) return (k.kraj === "do" ? u.do : u.od) + (k.posun ?? 0);
    if (u.typ !== "psani" && u.id === k.id) return u.t + (k.posun ?? 0);
  }
  throw new Error(`Záznam ${z.nazev} nemá událost „${k.id}“ (scénář se neshoduje se záznamem).`);
}

function obdelnikCile(z: ZaznamJson, cil: Cil): Obdelnik | null {
  if (cil === "cele") return null;
  if (typeof cil !== "string") return cil;
  const u = z.udalosti.find((x) => x.id === cil);
  if (!u) throw new Error(`Záznam ${z.nazev} nemá cíl kamery „${cil}“.`);
  if (!u.cil) throw new Error(`Událost „${cil}“ nemá obdélník pro kameru.`);
  return u.cil;
}

export function spocitejOsu(scenar: Scenar, z: ZaznamJson, rezim: Rezim, format: Format, fps = 30): Osa {
  const uvodDef = podleRezimu(scenar.uvod, rezim) ?? null;
  const zaverDef = podleRezimu(scenar.zaver, rezim) ?? null;
  const uvod = uvodDef ? Math.round((uvodDef.delka ?? 1.6) * fps) : 0;
  const zaver = zaverDef ? Math.round((zaverDef.delka ?? 3) * fps) : 0;

  const useky: Usek[] = [];
  const kamera: KlicKam[] = [];
  const kliky: Klik[] = [];
  const titulky: TitulekNaOse[] = [];
  let snimek = uvod;

  for (const s of scenar.sceny) {
    if (s.rezimy && !s.rezimy.includes(rezim)) continue;
    const od = cas(z, s.od), doo = cas(z, s.do);
    if (doo <= od) throw new Error(`Scéna ${s.id}: konec není po začátku.`);
    const rychlost = podleRezimu(s.rychlost, rezim) ?? 1;
    const drzet = podleRezimu(s.drzet, rezim) ?? 0;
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
    for (const h of hranice) {
      const delka = Math.max(1, Math.round(((h.do - h.od) / h.r) * fps));
      useky.push({ od: snimek, delka, zdroj: h.od, rychlost: h.r, sceneId: s.id, prolnuti: prvni && s.prechod === "prolnuti" });
      prvni = false;
      snimek += delka;
    }
    if (drzet > 0) {
      const delka = Math.round(drzet * fps);
      useky.push({ od: snimek, delka, zdroj: doo, rychlost: 0, sceneId: s.id });
      snimek += delka;
    }

    for (const u of z.udalosti) {
      if (u.typ === "klik" && u.t >= od && u.t <= doo) {
        const f = naSnimek(u.t);
        if (f !== null) kliky.push({ snimek: Math.round(f), x: u.x, y: u.y });
      }
    }

    const klice: KlicKamery[] = s.kamera ? (Array.isArray(s.kamera) ? s.kamera : [s.kamera]) : [];
    for (const k of klice) {
      const vlastni = { ...k, ...(k.podleFormatu?.[format.id] ?? {}) };
      const f = k.v ? naSnimek(cas(z, k.v)) ?? zacatekSceny : zacatekSceny;
      kamera.push({
        snimek: Math.round(f),
        nejdriv: zacatekSceny,
        skok: !k.v && zacatekSceny > uvod,
        kamera: kameraNaCil(obdelnikCile(z, vlastni.cil), z.viewport, format, { okraj: vlastni.okraj, zoom: vlastni.zoom }),
      });
    }

    const tit = podleRezimu(s.titulek, rezim);
    if (tit) {
      const posledni = titulky[titulky.length - 1];
      if (posledni && posledni.do === zacatekSceny && posledni.titulek.nadpis === tit.nadpis) posledni.do = snimek;
      else titulky.push({ od: zacatekSceny, do: snimek, titulek: tit });
    }
  }

  if (kamera.length === 0 || kamera[0].snimek > uvod) {
    kamera.unshift({ snimek: uvod, nejdriv: uvod, kamera: kamera[0]?.kamera ?? kameraNaCil(null, z.viewport, format) });
  }
  kamera.sort((a, b) => a.snimek - b.snimek);

  const obsah = snimek - uvod;
  return {
    fps, uvod, obsah, zaver, celkem: uvod + obsah + zaver,
    useky, kamera, kliky, titulky,
    uvodText: uvodDef ? { nadpis: uvodDef.nadpis, text: uvodDef.text } : null,
    zaverText: zaverDef ? { nadpis: zaverDef.nadpis } : null,
  };
}

const plynule = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/** Kamera ve snímku: k dalšímu klíči dojede za `prejezd` snímků (dorazí v čase klíče). */
export function kameraVeSnimku(osa: Osa, f: number, prejezd = 18): Kamera {
  const k = osa.kamera;
  // Přejezd končí v čase klíče, ale nezačne před střihem své scény
  // (jinak by kamera mířila na místo, které ve starém záběru ještě není).
  const start = (x: KlicKam) => (x.skok ? x.snimek : Math.max(x.snimek - prejezd, x.nejdriv));
  let i = 0;
  while (i + 1 < k.length && start(k[i + 1]) <= f) i++;
  const a = k[Math.max(0, i - 1)], b = k[i];
  if (i === 0) return b.kamera;
  if (b.skok) return b.kamera;
  const s0 = start(b);
  const t = plynule((f - s0) / Math.max(1, Math.max(b.snimek, s0 + prejezd) - s0));
  const m = Math.exp(Math.log(a.kamera.meritko) + (Math.log(b.kamera.meritko) - Math.log(a.kamera.meritko)) * t);
  return { x: a.kamera.x + (b.kamera.x - a.kamera.x) * t, y: a.kamera.y + (b.kamera.y - a.kamera.y) * t, meritko: m };
}

/** Pozice kurzoru (CSS px aplikace): k dalšímu kliknutí dojede za `pohyb` snímků. */
export function kurzorVeSnimku(osa: Osa, f: number, start: { x: number; y: number }, pohyb = 14): { x: number; y: number; stisk: number } {
  const k = osa.kliky;
  let pred = start;
  for (const c of k) {
    if (f >= c.snimek) { pred = c; continue; }
    const t = plynule((f - (c.snimek - pohyb)) / pohyb);
    return { x: pred.x + (c.x - pred.x) * t, y: pred.y + (c.y - pred.y) * t, stisk: 0 };
  }
  return { x: pred.x, y: pred.y, stisk: 0 };
}
