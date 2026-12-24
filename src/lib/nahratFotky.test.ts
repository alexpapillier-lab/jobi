import { describe, expect, it } from "vitest";
import { nahratFotky } from "./nahratFotky";

describe("nahrání více fotek", () => {
  it("jedna neúspěšná fotka nezahodí ostatní a pořadí zůstane", async () => {
    const r = await nahratFotky(["a", "b", "c"], async (f) => { if (f === "b") throw new Error("výpadek"); return `url-${f}`; }, 0);
    expect(r.urls).toEqual(["url-a", "url-c"]);
    expect(r.chyb).toBe(1);
    expect((r.chyba as Error).message).toBe("výpadek");
  });
  it("krátký výpadek spraví druhý pokus", async () => {
    let pokus = 0;
    const r = await nahratFotky(["a"], async () => { if (++pokus === 1) throw new Error("x"); return "url"; }, 0);
    expect(r).toEqual({ urls: ["url"], chyb: 0, chyba: null });
    expect(pokus).toBe(2);
  });
});
