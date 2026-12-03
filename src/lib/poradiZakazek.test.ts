import { describe, expect, it } from "vitest";
import { MAX_NA_STAV, presunout, seradit, vycistit } from "./poradiZakazek";

const p = (id: string, createdMs: number) => ({ id, createdMs });

describe("ruční pořadí zakázek", () => {
  it("bez uloženého pořadí zůstává výchozí", () => {
    const polozky = [p("c", 3), p("b", 2), p("a", 1)];
    expect(seradit(polozky, undefined).map((x) => x.id)).toEqual(["c", "b", "a"]);
  });

  it("neseřazené jdou na konec, od nejstarší", () => {
    const polozky = [p("nova2", 9), p("b", 2), p("nova1", 8), p("a", 1)];
    expect(seradit(polozky, ["a", "b"]).map((x) => x.id)).toEqual(["a", "b", "nova1", "nova2"]);
  });

  it("první přesun uloží celé viděné pořadí", () => {
    expect(presunout(undefined, ["c", "b", "a"], "a", "c", false)).toEqual(["a", "c", "b"]);
  });

  it("přesun za cíl a dolů", () => {
    expect(presunout(["a", "b", "c"], ["a", "b", "c"], "a", "b", true)).toEqual(["b", "a", "c"]);
  });

  it("zakázky skryté filtrem si místo podrží", () => {
    // „x“ je jen ve filtrovaném pohledu schovaná
    expect(presunout(["a", "x", "b", "c"], ["a", "b", "c"], "c", "a", false)).toEqual(["c", "a", "x", "b"]);
  });

  it("nově viděné se dopíšou na konec v zobrazeném pořadí", () => {
    expect(presunout(["a"], ["a", "n1", "n2"], "n2", "a", false)).toEqual(["n2", "a", "n1"]);
  });

  it("drží nejvýš limit položek", () => {
    const ids = Array.from({ length: MAX_NA_STAV + 20 }, (_, i) => `z${i}`);
    expect(presunout(undefined, ids, "z1", "z0", false)).toHaveLength(MAX_NA_STAV);
  });

  it("zakázka viděná v jiném stavu se ze seznamu vyhodí, neviděná zůstane", () => {
    const vysledek = vycistit({ prijato: ["a", "b", "c"] }, [{ id: "a", stav: "oprava" }, { id: "b", stav: "prijato" }]);
    expect(vysledek).toEqual({ prijato: ["b", "c"] });
    expect(vycistit({ prijato: ["b"] }, [{ id: "b", stav: "prijato" }])).toBeNull();
  });
});
