import { describe, expect, it } from "vitest";
import { ulozPolozkyDokladu } from "./ulozPolozkyDokladu";

type R = Record<string, any>;
function databaze(radky: R[], selze = false) {
  const db = { radky: [...radky], volani: [] as string[] };
  const klient = {
    from: () => ({
      select: () => {
        const q: any = { eq: () => q, order: () => q, then: (ok: any) => ok({ data: db.radky.map((r) => ({ id: r.id })), error: null }) };
        return q;
      },
      upsert: async (nove: R[]) => {
        db.volani.push("upsert");
        if (selze) return { error: new Error("výpadek") };
        for (const n of nove) { const i = db.radky.findIndex((r) => r.id === n.id); if (i >= 0) db.radky[i] = n; else db.radky.push(n); }
        return { error: null };
      },
      delete: () => ({ in: async (_: string, ids: string[]) => { db.volani.push("delete"); db.radky = db.radky.filter((r) => !ids.includes(r.id)); return { error: null }; } }),
    }),
  };
  return { db, klient };
}
const pol = (name: string) => ({ invoice_id: "f", name });

describe("uložení položek dokladu", () => {
  it("přepíše stávající, přidá nové", async () => {
    const { db, klient } = databaze([{ id: "1", name: "A" }]);
    await ulozPolozkyDokladu(klient, "f", [pol("A2"), pol("B")]);
    expect(db.radky.map((r) => r.name)).toEqual(["A2", "B"]);
    expect(db.radky[0].id).toBe("1");
    expect(db.radky[1].id).toBeTruthy();
  });
  it("přebytečné smaže až po zápisu", async () => {
    const { db, klient } = databaze([{ id: "1", name: "A" }, { id: "2", name: "B" }]);
    await ulozPolozkyDokladu(klient, "f", [pol("jen jedna")]);
    expect(db.radky).toEqual([{ id: "1", invoice_id: "f", name: "jen jedna" }]);
    expect(db.volani).toEqual(["upsert", "delete"]);
  });
  it("při výpadku zápisu zůstanou původní položky", async () => {
    const { db, klient } = databaze([{ id: "1", name: "A" }, { id: "2", name: "B" }], true);
    await expect(ulozPolozkyDokladu(klient, "f", [pol("X")])).rejects.toThrow("výpadek");
    expect(db.radky.map((r) => r.name)).toEqual(["A", "B"]);
  });
});
