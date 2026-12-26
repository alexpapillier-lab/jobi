import { afterEach, describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { zeptejSe } from "./potvrzeni";

afterEach(() => vi.unstubAllGlobals());

describe("potvrzovací otázka", () => {
  it.each([
    ["web: ano", () => true, true],
    ["web: ne", () => false, false],
    ["počítačová aplikace: ano", async () => true, true],
    ["počítačová aplikace: ne", async () => false, false],
  ])("%s", async (_n, confirm, vysledek) => {
    vi.stubGlobal("window", { confirm });
    expect(await zeptejSe("Opravdu?")).toBe(vysledek);
  });

  it("nikdo se neptá přes window.confirm přímo – v aplikaci by se nečekalo na odpověď", () => {
    const koren = join(__dirname, "..");
    const zle = (readdirSync(koren, { recursive: true }) as string[])
      .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) && !f.endsWith(join("lib", "potvrzeni.ts")))
      .filter((f) => /window\.confirm\(/.test(readFileSync(join(koren, f), "utf8")));
    expect(zle).toEqual([]);
  });
});
