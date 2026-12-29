/**
 * Měření kontrastu textu přímo na vykreslené stránce (WCAG 2: běžný text
 * 4,5 : 1, velký 3 : 1). Podklad se skládá z pozadí všech předků včetně
 * průhlednosti a `opacity`; u přechodu rozhoduje jeho nejhorší barva.
 *
 * Neměří se: neaktivní ovládání (WCAG ho vyjímá), text vyříznutý z přechodu
 * a obsah rámů. Text přes sourozence (absolutně umístěný) se počítá
 * proti předkům, ne proti tomu, co leží pod ním.
 */
import type { Page } from "@playwright/test";

export type MaloCitelny = { text: string; kontrast: number; min: number; pismo: string; podklad: string; prvek: string };

export const zmerKontrast = (page: Page): Promise<MaloCitelny[]> => page.evaluate(() => {
  type Barva = [number, number, number, number];
  /** `rgb(…)`, `rgba(…)` i `color(srgb …)`, na které prohlížeč převádí color-mix. */
  const cti = (s: string): Barva => {
    const c = (s.match(/-?[\d.]+(?:e-?\d+)?%?/g) ?? []).map((x) => (x.endsWith("%") ? parseFloat(x) / 100 : Number(x)));
    if (s.startsWith("color(srgb")) return [c[0] * 255, c[1] * 255, c[2] * 255, c[3] ?? 1];
    return s.startsWith("rgb") ? [c[0], c[1], c[2], c[3] ?? 1] : [0, 0, 0, 0];
  };
  const pres = (h: Barva, d: Barva): Barva => {
    const a = h[3] + d[3] * (1 - h[3]);
    if (!a) return [0, 0, 0, 0];
    return [0, 1, 2].map((i) => (h[i] * h[3] + d[i] * d[3] * (1 - h[3])) / a).concat(a) as Barva;
  };
  const jas = (b: Barva) => {
    const [r, g, m] = b.slice(0, 3).map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r + 0.7152 * g + 0.0722 * m;
  };
  const pomer = (a: Barva, b: Barva) => { const [x, y] = [jas(a), jas(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  /** Vrstvy pozadí prvku odshora; každá je seznam barev, které v ní mohou být. */
  const pamet = new Map<Element, Barva[][]>();
  const vrstvy = (e: Element): Barva[][] => {
    const uz = pamet.get(e);
    if (uz) return uz;
    const s = getComputedStyle(e);
    const out: Barva[][] = [];
    if (s.backgroundImage !== "none" && s.backgroundClip !== "text") {
      let hloubka = 0, od = 0;
      const casti: string[] = [];
      const b = s.backgroundImage;
      for (let i = 0; i <= b.length; i++) {
        if (b[i] === "(") hloubka++;
        else if (b[i] === ")") hloubka--;
        else if (i === b.length || (b[i] === "," && !hloubka)) { casti.push(b.slice(od, i).trim()); od = i + 1; }
      }
      // Radiální záře a opakované vzory jsou ozdoba, ne podklad pod textem.
      for (const c of casti) if (c.startsWith("linear-gradient")) out.push((c.match(/rgba?\([^)]*\)|color\([^)]*\)/g) ?? []).map(cti));
    }
    out.push([cti(s.backgroundColor)]);
    pamet.set(e, out);
    return out;
  };
  const nejhorsi = (el: Element, pismo: Barva, kryti = 1) => {
    let stavy: [Barva, Barva][] = [[[pismo[0], pismo[1], pismo[2], pismo[3] * kryti], [0, 0, 0, 0]]];
    for (let e: Element | null = el; e; e = e.parentElement) {
      for (const v of vrstvy(e)) {
        if (!v.length || v.every((b) => !b[3])) continue;
        stavy = stavy.flatMap(([f, p]) => (p[3] > 0.999 ? [[f, p] as [Barva, Barva]] : v.map((b) => [pres(f, b), pres(p, b)] as [Barva, Barva]))).slice(0, 24);
      }
      const o = Number(getComputedStyle(e).opacity);
      if (o < 1) stavy = stavy.map(([f, p]) => [[f[0], f[1], f[2], f[3] * o], [p[0], p[1], p[2], p[3] * o]]);
    }
    return stavy.map(([f, p]) => { const bila: Barva = [255, 255, 255, 1]; const a = pres(f, bila), b = pres(p, bila); return { k: pomer(a, b), f: a, p: b }; }).sort((a, b) => a.k - b.k)[0];
  };
  const hex = (b: Barva) => "#" + b.slice(0, 3).map((x) => Math.round(x).toString(16).padStart(2, "0")).join("");
  const popis = (e: Element) => {
    const cast: string[] = [];
    for (let x: Element | null = e, i = 0; x && i < 4; x = x.parentElement, i++) {
      const d = x.getAttribute("data-tour") ?? x.getAttribute("data-testid");
      cast.unshift(x.tagName.toLowerCase() + (typeof x.className === "string" && x.className ? "." + x.className.trim().split(/\s+/).join(".") : "") + (d ? `[${d}]` : ""));
    }
    return cast.join(" > ");
  };
  const out = new Map<string, MaloCitelny>();
  const zapis = (el: Element, text: string, pismo: Barva, kryti = 1) => {
    const s = getComputedStyle(el), r = el.getBoundingClientRect();
    if (!/[\p{L}\p{N}]/u.test(text) || r.width < 2 || r.height < 2 || s.visibility === "hidden" || !pismo[3]) return;
    if (el.closest(":disabled,[aria-disabled=true],[aria-hidden=true][inert],option,title,noscript,script,style")) return;
    if (!el.checkVisibility({ opacityProperty: true })) return;
    const n = nejhorsi(el, pismo, kryti);
    const px = parseFloat(s.fontSize);
    const min = px >= 24 || (px >= 18.66 && Number(s.fontWeight) >= 700) ? 3 : 4.5;
    if (n.k >= min - 0.005) return;
    const z = { text: text.trim().slice(0, 60), kontrast: Math.round(n.k * 100) / 100, min, pismo: hex(n.f), podklad: hex(n.p), prvek: popis(el) };
    const klic = `${z.pismo} ${z.podklad} ${z.prvek}`;
    if (!out.has(klic)) out.set(klic, z);
  };
  const chodec = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let t = chodec.nextNode(); t; t = chodec.nextNode()) {
    const el = t.parentElement;
    if (!el || !t.textContent!.trim()) continue;
    // V SVG (grafy) barvu písma nese fill, ne color.
    const s = getComputedStyle(el);
    zapis(el, t.textContent!, cti(el instanceof SVGElement ? s.fill : s.webkitTextFillColor), el instanceof SVGElement ? Number(s.fillOpacity) : 1);
  }
  for (const p of document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input:not([type=checkbox],[type=radio],[type=range],[type=color],[type=hidden],[type=file]),textarea")) {
    if (p.value) zapis(p, p.value, cti(getComputedStyle(p).color));
    else if (p.placeholder) { const s = getComputedStyle(p, "::placeholder"); zapis(p, `(nápověda) ${p.placeholder}`, cti(s.color), Number(s.opacity)); }
  }
  return [...out.values()].sort((a, b) => a.kontrast - b.kontrast);
});
