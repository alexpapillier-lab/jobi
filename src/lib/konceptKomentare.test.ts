import { beforeEach, describe, expect, it, vi } from "vitest";
import { nactiKoncept, ulozKoncept } from "./konceptKomentare";

describe("konceptKomentare", () => {
  let data: Map<string, string>;
  beforeEach(() => {
    data = new Map();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k),
    });
  });

  it("rozepsaný text přežije a je oddělený podle servisu i zakázky", () => {
    ulozKoncept("s1", "t1", "Zavolat zákazníkovi");
    expect(nactiKoncept("s1", "t1")).toBe("Zavolat zákazníkovi");
    expect(nactiKoncept("s1", "t2")).toBe("");
    expect(nactiKoncept("s2", "t1")).toBe("");
  });

  it("prázdný text koncept smaže", () => {
    ulozKoncept("s1", "t1", "něco");
    ulozKoncept("s1", "t1", "   ");
    expect(nactiKoncept("s1", "t1")).toBe("");
    expect(data.size).toBe(0);
  });
});
