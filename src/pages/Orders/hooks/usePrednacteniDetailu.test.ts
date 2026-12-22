import { describe, expect, it } from "vitest";
import { zakazkaPodKurzorem } from "./usePrednacteniDetailu";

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
