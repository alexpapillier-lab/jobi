import { describe, expect, it } from "vitest";
import { isoDen, odpovidaHledani, rychleVolby, skupinyAgendy, terminyPoDnech, type CalendarItem } from "./model";

const polozka = (id: string, expectedAt: Date | null, extra: Partial<CalendarItem> = {}): CalendarItem => ({
  type: "ticket", id, code: id, deviceLabel: "iPhone 13", issue: "Výměna baterie", customerName: "Zákazník Testový",
  createdAt: new Date(2026, 11, 1), expectedAt, completedAt: null, statusKey: "received", statusLabel: "Přijato",
  isFinal: false, isClaim: false, ...extra,
});

// Čtvrtek 10. 12. 2026 10:00
const ted = new Date(2026, 11, 10, 10, 0);
const h = (d: number, hod: number) => new Date(2026, 11, d, hod, 0);

describe("skupinyAgendy", () => {
  it("rozdělí podle dne a další dny týdne dá každý zvlášť", () => {
    const g = skupinyAgendy([
      polozka("po", h(8, 9)), polozka("dnes", h(10, 15)), polozka("zitra", h(11, 10)),
      polozka("so", h(12, 10)), polozka("ne", h(13, 10)), polozka("pristi", h(15, 10)),
      polozka("pozdeji", h(30, 10)), polozka("bez", null), polozka("hotova", h(11, 9), { isFinal: true }),
    ], ted);
    expect(g.map((x) => x.key)).toEqual(["overdue", "today", "tomorrow", "d-2026-12-12", "d-2026-12-13", "nextweek", "later", "none"]);
    expect(g.find((x) => x.key === "d-2026-12-12")!.title).toMatch(/^Sobota 12\. 12\./);
    expect(g.find((x) => x.key === "none")!.collapsible).toBe(true);
    expect(g.flatMap((x) => x.items).some((i) => i.id === "hotova")).toBe(false);
  });

  it("dnešní termín, který už minul, je po termínu", () => {
    const g = skupinyAgendy([polozka("a", h(10, 9))], ted);
    expect(g[0].key).toBe("overdue");
  });
});

describe("terminyPoDnech", () => {
  it("počítá jen aktivní s termínem", () => {
    const m = terminyPoDnech([polozka("a", h(11, 9)), polozka("b", h(11, 15)), polozka("c", null), polozka("d", h(11, 9), { isFinal: true })]);
    expect(m.get("2026-12-11")).toBe(2);
    expect(m.size).toBe(1);
  });
});

describe("rychleVolby", () => {
  const vsedni = (d: Date) => d.getDay() !== 0 && d.getDay() !== 6;
  it("za 2 h na čtvrthodiny, dnes 17:00, zítra 10:00, další otevřený den a +1 den", () => {
    const v = rychleVolby(new Date(2026, 11, 10, 10, 7), h(8, 9), vsedni);
    expect(v.map((x) => x.klic)).toEqual(["za2h", "dnes", "zitra", "dalsi", "plus1"]);
    expect(new Date(v[0].iso).getHours()).toBe(12);
    expect(new Date(v[0].iso).getMinutes()).toBe(15);
    // Pátek 11. je zítra, sobota a neděle zavřeno → pondělí 14. 12.
    expect(isoDen(new Date(v[3].iso))).toBe("2026-12-14");
    expect(v[3].popisek).toMatch(/^Po 14\. 12\. 10:00$/);
    expect(isoDen(new Date(v[4].iso))).toBe("2026-12-09");
  });

  it("večer nenabízí dnes 17:00 a bez termínu ani +1 den", () => {
    const v = rychleVolby(new Date(2026, 11, 10, 18, 0), null, () => true);
    expect(v.map((x) => x.klic)).toEqual(["za2h", "zitra", "dalsi"]);
  });
});

describe("odpovidaHledani", () => {
  it("hledá bez diakritiky v kódu, zákazníkovi i zařízení", () => {
    const p = polozka("ZK100060", null, { customerName: "Žofie Testová" });
    expect(odpovidaHledani(p, "zofie")).toBe(true);
    expect(odpovidaHledani(p, "zk1000")).toBe(true);
    expect(odpovidaHledani(p, "iphone")).toBe(true);
    expect(odpovidaHledani(p, "samsung")).toBe(false);
  });
});
