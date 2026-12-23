import { describe, expect, it, vi } from "vitest";
import { linaStranka, prednactiVKlidu, zavadecStranky } from "./linaStranka";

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

describe("zavadecStranky", () => {
  it("kód, který dorazil před přihlášením k odběru, je hned k přečtení", async () => {
    // Okno mezi vykreslením obalu (kód ještě není) a jeho efektem (kód už je):
    // useSyncExternalStore si po přihlášení přečte `hotova()` znovu.
    const stav = zavadecStranky(async () => Prazdna);
    expect(stav.hotova()).toBeNull();
    await stav.nacti();
    const posluchac = vi.fn();
    const odhlas = stav.odebirej(posluchac);
    expect(stav.hotova()).toBe(Prazdna);
    expect(posluchac).not.toHaveBeenCalled();
    odhlas();
  });

  it("přihlášeným dá vědět, až kód dorazí, odhlášeným ne", async () => {
    let pust: (k: typeof Prazdna) => void = () => {};
    const stav = zavadecStranky(() => new Promise<typeof Prazdna>((r) => { pust = r; }));
    const prvni = vi.fn();
    const druhy = vi.fn();
    stav.odebirej(prvni);
    const odhlas = stav.odebirej(druhy);
    const slib = stav.nacti();
    odhlas();
    expect(prvni).not.toHaveBeenCalled();
    pust(Prazdna);
    await slib;
    expect(prvni).toHaveBeenCalledTimes(1);
    expect(druhy).not.toHaveBeenCalled();
    expect(stav.hotova()).toBe(Prazdna);
  });
});
