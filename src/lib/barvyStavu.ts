/**
 * Čitelné barvy štítku stavu zakázky.
 *
 * Stav má barvu `bg` (a volitelně `fg`), kterou si servis vybere v Nastavení.
 * Štítek dřív bral `bg` jako barvu textu na průhledném podkladu téže barvy –
 * u sytých barev to fungovalo, u pastelových (světle žlutá, světle modrá…)
 * byl text skoro neviditelný. Tady se podle jasu barvy rozhodne:
 *
 * - světlá barva → je podkladem a text je `fg` (když je dost kontrastní),
 *   jinak tatáž barva výrazně ztmavená,
 * - sytá barva → jemný podklad téže barvy a text v ní (u středně světlých,
 *   např. žluté, ztmavený, aby měl kontrast).
 *
 * Barva, kterou nejde přečíst (proměnná motivu), zůstává jako dřív.
 */

/** `color` platí pro světlý motiv, `colorDark` pro tmavý (tam na průhledném podkladu svítí původní barva). */
export type BarvyStitku = { background: string; color: string; colorDark: string; borderColor: string };

type Rgb = [number, number, number];

export function parseBarva(barva: string | null | undefined): Rgb | null {
  if (!barva) return null;
  const s = barva.trim().toLowerCase();
  let m = s.match(/^#([0-9a-f]{3})$/);
  if (m) return [0, 1, 2].map((i) => parseInt(m![1][i] + m![1][i], 16)) as Rgb;
  m = s.match(/^#([0-9a-f]{6})(?:[0-9a-f]{2})?$/);
  if (m) return [0, 2, 4].map((i) => parseInt(m![1].slice(i, i + 2), 16)) as Rgb;
  m = s.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3])].map((x) => Math.min(255, x)) as Rgb;
  return null;
}

/** Relativní jas podle WCAG (0 = černá, 1 = bílá). */
export function jas([r, g, b]: Rgb): number {
  const k = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * k(r) + 0.7152 * k(g) + 0.0722 * k(b);
}

export function kontrast(a: Rgb, b: Rgb): number {
  const [x, y] = [jas(a), jas(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

const ztmav = ([r, g, b]: Rgb, k: number): Rgb => [Math.round(r * k), Math.round(g * k), Math.round(b * k)];
const css = ([r, g, b]: Rgb, a = 1) => (a === 1 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${a})`);

/** Ztmaví barvu, dokud nemá vůči podkladu kontrast aspoň `min`. */
function dostatecneTmava(barva: Rgb, podklad: Rgb, min: number): Rgb {
  let x = barva;
  for (let i = 0; i < 12 && kontrast(x, podklad) < min; i++) x = ztmav(x, 0.82);
  return x;
}

export function barvyStitkuStavu(bg: string, fg?: string | null): BarvyStitku {
  const b = parseBarva(bg);
  if (!b) {
    // Proměnná motivu (var(--…)) – nejde změřit, zůstává dřívější vzhled.
    return { background: `color-mix(in srgb, ${bg} 14%, transparent)`, color: bg, colorDark: bg, borderColor: `color-mix(in srgb, ${bg} 30%, transparent)` };
  }
  const bila: Rgb = [255, 255, 255];
  if (jas(b) > 0.55) {
    const f = parseBarva(fg);
    const text = f && kontrast(f, b) >= 4.5 ? f : dostatecneTmava(b, b, 4.5);
    return { background: css(b), color: css(text), colorDark: css(text), borderColor: css(ztmav(b, 0.9)) };
  }
  // Sytá barva: jemný podklad (≈ 12 % na bílé) a text dost tmavý vůči němu.
  const podklad: Rgb = b.map((c, i) => Math.round(c * 0.12 + bila[i] * 0.88)) as Rgb;
  return { background: css(b, 0.12), color: css(dostatecneTmava(b, podklad, 4.5)), colorDark: css(b), borderColor: css(b, 0.3) };
}

/** Pruh na časové ose: plná barva stavu a čitelný text (u světlých barev tmavý, jinak bílý). */
export function barvyPruhu(bg: string, fg?: string | null): { background: string; color: string } {
  const b = parseBarva(bg);
  if (!b || jas(b) <= 0.55) return { background: bg, color: "#fff" };
  return { background: bg, color: barvyStitkuStavu(bg, fg).color };
}
