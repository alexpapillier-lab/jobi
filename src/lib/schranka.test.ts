import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { zkopirovat } from "./schranka";

const SRC = join(__dirname, "..");

function soubory(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return soubory(p);
    return /\.(ts|tsx)$/.test(n) && !/\.test\.tsx?$/.test(n) ? [p] : [];
  });
}

describe("schránka", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("v src/ nikdo nevolá navigator.clipboard.writeText přímo – jen přes zkopirovat()", () => {
    const prime = soubory(SRC)
      .filter((p) => !p.endsWith(join("lib", "schranka.ts")))
      .filter((p) => /clipboard\s*\??\.\s*writeText/.test(readFileSync(p, "utf8")))
      .map((p) => relative(SRC, p));
    expect(prime, "Použijte zkopirovat() ze src/lib/schranka.ts – přímé writeText může skončit neošetřenou výjimkou.").toEqual([]);
  });

  it("odmítnutý zápis neskončí výjimkou, vrátí false", async () => {
    vi.stubGlobal("navigator", { clipboard: { writeText: () => Promise.reject(new DOMException("Write permission denied.")) } });
    vi.stubGlobal("document", undefined);
    await expect(zkopirovat("x")).resolves.toBe(false);
  });

  it("povedený zápis vrátí true", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    await expect(zkopirovat("abc")).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith("abc");
  });

  it("bez API schránky ani dokumentu vrátí false", async () => {
    vi.stubGlobal("navigator", {});
    vi.stubGlobal("document", undefined);
    await expect(zkopirovat("x")).resolves.toBe(false);
  });
});
