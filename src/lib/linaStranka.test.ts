import { describe, expect, it, vi } from "vitest";
import { linaStranka, prednactiVKlidu } from "./linaStranka";

const Prazdna = () => null;

describe("linaStranka", () => {
  it("kód stáhne jen jednou, i když se o něj řekne víckrát", async () => {
    const zavadec = vi.fn(async () => Prazdna);
    const S = linaStranka(zavadec);
    await Promise.all([S.prednacti(), S.prednacti()]);
    await S.prednacti();
    expect(zavadec).toHaveBeenCalledTimes(1);
  });

  it("po nepovedeném stažení to zkusí znovu a chybu z přednačtení nevyhodí", async () => {
    let pokus = 0;
    const zavadec = vi.fn(async () => {
      if (++pokus === 1) throw new Error("síť");
      return Prazdna;
    });
    const S = linaStranka(zavadec);
    await expect(S.prednacti()).resolves.toBeUndefined();
    await S.prednacti();
    expect(zavadec).toHaveBeenCalledTimes(2);
  });
});

describe("prednactiVKlidu", () => {
  it("stahuje stránky po jedné a po zrušení přestane", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("window", {});
    const poradi: string[] = [];
    const stranka = (jmeno: string) => ({ prednacti: async () => { poradi.push(jmeno); } });
    const zrus = prednactiVKlidu([stranka("a"), stranka("b"), stranka("c")], 100);
    await vi.advanceTimersByTimeAsync(100 + 200);
    expect(poradi).toEqual(["a"]);
    await vi.advanceTimersByTimeAsync(200);
    expect(poradi).toEqual(["a", "b"]);
    zrus();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(poradi).toEqual(["a", "b"]);
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
});
