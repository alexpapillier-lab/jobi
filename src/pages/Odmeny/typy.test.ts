import { describe, expect, it } from "vitest";
import { prevedPrehled } from "./typy";

/** Server posílá `castka` i s tím, co přibylo po výplatě; stránka ukazuje částku z chvíle výplaty. */
describe("odpověď odmeny_prehled u vyplaceného měsíce", () => {
  it("součet měsíce i člověka je bez doplatku, doplatek zůstává zvlášť", () => {
    const p = prevedPrehled({
      lide: [{ userId: "a", jmeno: "A", pocet: 4, castka: 280, pocetRucnich: 2, doplatek: 80, doplatekPocet: 1, doplatekRucnich: 1 }],
      mesice: [{ mesic: "2026-11", userId: "a", jmeno: "A", pocet: 4, castka: 280, doplatek: 80, doplatekPocet: 1 }],
    });
    expect(p.lide[0]).toMatchObject({ castka: 200, pocet: 3, pocetRucnich: 1 });
    expect(p.mesice[0]).toMatchObject({ castka: 200, pocet: 3, doplatek: 80 });
  });

  it("starší databáze bez zámku se čte jako dřív", () => {
    const p = prevedPrehled({ radky: [{ ticketId: "t", castka: 50 }], mesice: [{ mesic: "2026-11", userId: "a", pocet: 2, castka: 130 }], rucni: [{ id: "r", userId: "a" }] });
    expect(p.mesice[0]).toMatchObject({ castka: 130, pocet: 2, doplatek: 0 });
    expect(p.radky[0]).toMatchObject({ uzavreno: false, doplatek: false });
    expect(p.rucni[0].uzavreno).toBeUndefined();
  });

  it("uzavřené řádky se poznají u oprav i ručních odměn", () => {
    const p = prevedPrehled({ radky: [{ ticketId: "t", uzavreno: true }], rucni: [{ id: "r", userId: "a", uzavreno: true }] });
    expect(p.radky[0].uzavreno).toBe(true);
    expect(p.rucni[0].uzavreno).toBe(true);
  });
});
