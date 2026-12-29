import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** Kontrast podle WCAG 2 z barev #rrggbb. */
const jas = (h: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const kontrast = (a: string, b: string) => {
  const [x, y] = [jas(a), jas(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

describe("motivy původního vzhledu", () => {
  const css = readFileSync(new URL("./theme.css", import.meta.url), "utf8");
  const motivy = [...css.matchAll(/(?::root|\[data-theme="[\w-]+"\])\s*\{([^{}]*)\}/g)]
    .map((m) => ({ nazev: m[0].split("{")[0].trim(), accent: m[1].match(/--accent:\s*(#[0-9a-f]{6})/i)?.[1], text: m[1].match(/--accent-fg:\s*(#[0-9a-f]{6})/i)?.[1] }))
    .filter((m) => m.accent);

  it("každý motiv má text na zvýrazněné ploše a jde přečíst", () => {
    expect(motivy.length).toBeGreaterThan(10);
    for (const m of motivy) {
      expect(m.text, `${m.nazev}: chybí --accent-fg`).toBeTruthy();
      expect(kontrast(m.accent!, m.text!), m.nazev).toBeGreaterThanOrEqual(4.5);
    }
  });
});
