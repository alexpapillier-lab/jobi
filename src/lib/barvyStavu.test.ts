import { describe, expect, it } from "vitest";
import { barvyStitkuStavu, kontrast, parseBarva } from "./barvyStavu";

const rgb = (s: string) => parseBarva(s)!;

describe("barvyStitkuStavu", () => {
  it("pastelový stav: barva je podklad, text čitelný", () => {
    const b = barvyStitkuStavu("#fef9c3", "#854d0e");
    expect(b.background).toBe("rgb(254, 249, 195)");
    expect(b.color).toBe("rgb(133, 77, 14)");
    expect(kontrast(rgb(b.color), rgb(b.background))).toBeGreaterThanOrEqual(4.5);
  });

  it("pastel bez fg (nebo se slabým fg) dostane ztmavený text", () => {
    for (const fg of [undefined, "#fff8d0"]) {
      const b = barvyStitkuStavu("#e0f2fe", fg);
      expect(kontrast(rgb(b.color), rgb("#e0f2fe"))).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("sytá barva: jemný podklad, text ve stejném odstínu s kontrastem", () => {
    for (const bg of ["#2563eb", "#eab308", "#16a34a", "#64748b", "#ef4444"]) {
      const b = barvyStitkuStavu(bg);
      expect(b.background).toMatch(/^rgba\(/);
      const p = rgb(bg).map((c) => Math.round(c * 0.12 + 255 * 0.88)) as [number, number, number];
      expect(kontrast(rgb(b.color), p)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("proměnná motivu zůstává jako dřív", () => {
    expect(barvyStitkuStavu("var(--muted)").color).toBe("var(--muted)");
  });

  it("parsuje #rgb, #rrggbb i rgb()", () => {
    expect(parseBarva("#fff")).toEqual([255, 255, 255]);
    expect(parseBarva("#0A0B0C")).toEqual([10, 11, 12]);
    expect(parseBarva("rgb(1, 2, 3)")).toEqual([1, 2, 3]);
    expect(parseBarva("var(--x)")).toBeNull();
  });
});
