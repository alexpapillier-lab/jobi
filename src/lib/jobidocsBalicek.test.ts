/**
 * Renderer dokladů pro edge funkce je sbalený do
 * supabase/functions/_shared/generovane/jobidocs.js. Když se změní
 * jobidocs/core a balíček se nepřegeneruje, PDF z API na faktury by
 * vypadalo jinak než tisk z aplikace. Oprava: node scripts/sbal-jobidocs.mjs
 */
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
// @ts-expect-error – .mjs skript bez typů
import { sbal, CIL } from "../../scripts/sbal-jobidocs.mjs";

describe("balíček jobidocs pro edge funkce", () => {
  it("odpovídá jobidocs/core (jinak spusťte node scripts/sbal-jobidocs.mjs)", async () => {
    const ulozeny = await readFile(CIL, "utf8");
    const cerstvy: string = await sbal();
    expect(ulozeny === cerstvy).toBe(true);
  }, 30_000);

  it("nevkládá do sebe nic z aplikace (klient Supabase, React)", async () => {
    const ulozeny = await readFile(CIL, "utf8");
    expect(ulozeny).not.toMatch(/@supabase|react-dom|\/Users\//);
  });
});
