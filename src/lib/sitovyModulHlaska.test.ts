import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import en from "../i18n/en.json";

/** Výpadek síťového modulu se poznává podle českého znění; přeložená chyba by zrušila opakování i „Zkusit znovu“. */
describe("hláška o síťovém modulu", () => {
  const zdroj = readFileSync(new URL("./supabaseClient.ts", import.meta.url), "utf8");
  it("vyhazuje se česky a překlad má až na obrazovce", () => {
    const veta = zdroj.match(/new Error\(trText\("(Nelze načíst síťový modul[^"]*)"\)\)/)?.[1];
    expect(veta).toBeTruthy();
    expect((en as Record<string, string>)[veta!]).toBeTruthy();
  });
});
