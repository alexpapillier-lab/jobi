import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_SOUBEZNYCH_DOTAZENI, PRODLEVA_NAJETI_MS, vytvorPrednacitani, zakazkaPodKurzorem } from "./usePrednacteniDetailu";

/** Miniaturní strom prvků – jen to, co funkce používá. */
type Uzel = { id?: string; deti: Uzel[]; parentElement: Uzel | null; querySelectorAll: (s: string) => Uzel[]; getAttribute: (a: string) => string | null };
function uzel(deti: Uzel[] = [], id?: string): Uzel {
  const u: Uzel = {
    id, deti, parentElement: null,
    querySelectorAll: () => {
      const vse: Uzel[] = [];
      const projdi = (x: Uzel) => { for (const d of x.deti) { if (d.id) vse.push(d); projdi(d); } };
      projdi(u);
      return vse;
    },
    getAttribute: () => id ?? null,
  };
  for (const d of deti) d.parentElement = u;
  return u;
}

describe("zakazkaPodKurzorem", () => {
  const text1 = uzel();
  const radek1 = uzel([text1, uzel([uzel([], "z1")])]);
  const text2 = uzel();
  const radek2 = uzel([text2, uzel([], "z2")]);
  const mezera = uzel();
  const seznam = uzel([radek1, radek2, mezera]);
  const najdi = (u: Uzel) => zakazkaPodKurzorem(u as unknown as Element, seznam as unknown as Element);

  it("pozná zakázku z libovolného prvku uvnitř řádku", () => {
    expect(najdi(text1)).toBe("z1");
    expect(najdi(text2)).toBe("z2");
    expect(najdi(radek2)).toBe("z2");
  });

  it("mimo řádek (mezera mezi kartami, sám seznam) nevrátí nic", () => {
    expect(najdi(mezera)).toBeNull();
    expect(najdi(seznam)).toBeNull();
  });
});

describe("vytvorPrednacitani", () => {
  afterEach(() => vi.useRealTimers());

  it("přejezd přes řádky nic nepošle, setrvání ano – a jen jednou", async () => {
    vi.useFakeTimers();
    const dotahni = vi.fn(async () => null);
    const p = vytvorPrednacitani(dotahni);
    p.najeti("a");
    await vi.advanceTimersByTimeAsync(PRODLEVA_NAJETI_MS - 10);
    p.najeti("b");
    await vi.advanceTimersByTimeAsync(PRODLEVA_NAJETI_MS - 10);
    p.najeti(null);
    await vi.advanceTimersByTimeAsync(PRODLEVA_NAJETI_MS * 2);
    expect(dotahni).not.toHaveBeenCalled();
    p.najeti("c");
    p.najeti("c");
    await vi.advanceTimersByTimeAsync(PRODLEVA_NAJETI_MS);
    expect(dotahni.mock.calls).toEqual([["c"]]);
  });

  it("nad stropem souběžných dotazů se najetí přeskočí, stisk se dotáhne vždy", async () => {
    vi.useFakeTimers();
    const pust: Array<() => void> = [];
    const dotahni = vi.fn((_id: string) => new Promise<void>((r) => { pust.push(r); }));
    const p = vytvorPrednacitani(dotahni);
    for (let i = 0; i < MAX_SOUBEZNYCH_DOTAZENI + 2; i++) {
      p.najeti(`z${i}`);
      await vi.advanceTimersByTimeAsync(PRODLEVA_NAJETI_MS);
    }
    expect(dotahni).toHaveBeenCalledTimes(MAX_SOUBEZNYCH_DOTAZENI);
    p.stisk("stisk");
    await vi.advanceTimersByTimeAsync(0);
    expect(dotahni).toHaveBeenLastCalledWith("stisk");
    // Po doběhnutí se místo uvolní.
    pust.forEach((f) => f());
    await vi.advanceTimersByTimeAsync(0);
    p.najeti("dalsi");
    await vi.advanceTimersByTimeAsync(PRODLEVA_NAJETI_MS);
    expect(dotahni).toHaveBeenLastCalledWith("dalsi");
  });

  it("chyba dotažení místo nezablokuje", async () => {
    vi.useFakeTimers();
    const dotahni = vi.fn(async (id: string) => { if (id !== "ok") throw new Error("síť"); });
    const p = vytvorPrednacitani(dotahni);
    for (let i = 0; i < MAX_SOUBEZNYCH_DOTAZENI + 1; i++) {
      p.stisk(`x${i}`);
      await vi.advanceTimersByTimeAsync(0);
    }
    p.najeti("ok");
    await vi.advanceTimersByTimeAsync(PRODLEVA_NAJETI_MS);
    expect(dotahni).toHaveBeenLastCalledWith("ok");
  });
});
