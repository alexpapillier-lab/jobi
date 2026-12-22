import { describe, expect, it } from "vitest";
import { dniVServisu, isoDen, mrizkaMesice, odpovidaHledani, rozdelOsu, rychleVolby, skupinyAgendy, terminNaDen, terminyPoDnech, type CalendarItem } from "./model";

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

describe("časová osa po dnech", () => {
  it("rozdělí na po termínu, dny a bez termínu", () => {
    const r = rozdelOsu([
      polozka("stara", h(8, 9)), polozka("dnes-rano", h(10, 9)), polozka("dnes", h(10, 15)), polozka("dnes-driv", h(10, 12)),
      polozka("bez", null), polozka("hotova", h(8, 9), { isFinal: true, completedAt: h(9, 14) }),
      polozka("hotova-bez", null, { isFinal: true }),
      polozka("rez", h(10, 8), { type: "booking", isBooking: true }),
    ], ted);
    expect(r.poTerminu.map((i) => i.id)).toEqual(["stara", "dnes-rano"]);
    expect(r.bezTerminu.map((i) => i.id)).toEqual(["bez"]);
    // Rezervace, která už proběhla, zůstává ve svém dni; den je seřazený podle času.
    expect(r.podleDne.get("2026-12-10")!.map((i) => i.id)).toEqual(["rez", "dnes-driv", "dnes"]);
    // Dokončená leží v den dokončení, ne v den původního termínu.
    expect(r.podleDne.get("2026-12-09")!.map((i) => i.id)).toEqual(["hotova"]);
    expect(r.podleDne.has("2026-12-08")).toBe(false);
  });

  it("přetažení na jiný den nechá hodinu termínu", () => {
    const d = new Date(terminNaDen(polozka("a", new Date(2026, 11, 10, 15, 30)), new Date(2026, 11, 14, 3, 0), "17:00"));
    expect([d.getDate(), d.getHours(), d.getMinutes()]).toEqual([14, 15, 30]);
  });

  it("zakázka bez termínu dostane konec pracovního dne", () => {
    const d = new Date(terminNaDen(polozka("a", null), new Date(2026, 11, 14), "16:30"));
    expect([d.getDate(), d.getHours(), d.getMinutes()]).toEqual([14, 16, 30]);
    expect(new Date(terminNaDen(polozka("a", null), new Date(2026, 11, 14), "")).getHours()).toBe(17);
  });

  it("dny v servisu počítá od přijetí, u dokončené do dokončení", () => {
    expect(dniVServisu(polozka("a", null), ted)).toBe(9);
    expect(dniVServisu(polozka("a", null, { isFinal: true, completedAt: h(4, 9) }), ted)).toBe(3);
  });

  it("mřížka měsíce jsou celé týdny od pondělí", () => {
    const m = mrizkaMesice(new Date(2026, 11, 22));
    expect(m.length % 7).toBe(0);
    expect(isoDen(m[0])).toBe("2026-11-30");
    expect(isoDen(m[m.length - 1])).toBe("2027-01-03");
    expect(mrizkaMesice(new Date(2027, 1, 10)).length).toBe(28);
  });
});
