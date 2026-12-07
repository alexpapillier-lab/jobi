import { describe, expect, it } from "vitest";
import { dokoncenaVOkne, obdobiVOkne, oknoNacitani, prehrajZmeny, zapracujZmenu } from "./nacitani";

const finalni = new Set(["done", "returned"]);
const okno = { od: new Date("2026-12-01T00:00:00Z"), do: new Date("2026-12-31T00:00:00Z") };
type R = { id: string; status: string; created_at: string; completed_at?: string | null; expected_completion_at?: string | null; deleted_at?: string | null };
const mapuj = (r: R) => ({ id: r.id, status: r.status });
const z = (udalost: "INSERT" | "UPDATE" | "DELETE", novy: R | null, stary: { id?: string } | null = null) => ({ udalost, novy, stary });

describe("okno načítání", () => {
  it("týden: zobrazený týden ±7 dní a sousední týden je uvnitř", () => {
    const zaklad = new Date(2026, 11, 9); // středa 9. 12. 2026
    const o = oknoNacitani("week", zaklad);
    expect(o.od.getTime()).toBe(new Date(2026, 10, 30).getTime());
    expect(o.do.getTime()).toBe(new Date(2026, 11, 21).getTime());
    expect(obdobiVOkne("week", new Date(2026, 11, 16), o)).toBe(true);
    expect(obdobiVOkne("week", new Date(2026, 11, 23), o)).toBe(false);
  });

  it("měsíc: předchozí a následující měsíc", () => {
    const o = oknoNacitani("month", new Date(2026, 0, 15));
    expect(o.od.getTime()).toBe(new Date(2025, 11, 1).getTime());
    expect(o.do.getTime()).toBe(new Date(2026, 2, 1).getTime());
  });

  it("přechod na letní i zimní čas: hranice jsou místní půlnoci, nic se neposune o hodinu", () => {
    // V Praze 29. 3. 2026 a 25. 10. 2026; v jiném pásmu test nic neporuší.
    for (const den of [new Date(2026, 2, 29), new Date(2026, 9, 25)]) {
      const o = oknoNacitani("day", den);
      expect([o.od.getHours(), o.do.getHours()]).toEqual([0, 0]);
      expect(o.od.getDate()).toBe(addDny(den, -1).getDate());
      expect(o.do.getDate()).toBe(addDny(den, 2).getDate());
    }
  });
});

function addDny(d: Date, n: number) {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}

describe("dokončená v okně (stejně jako pruh na časové ose)", () => {
  it("podle dokončení", () => {
    expect(dokoncenaVOkne({ created_at: "2026-11-01T00:00:00Z", completed_at: "2026-12-02T00:00:00Z" }, okno)).toBe(true);
    expect(dokoncenaVOkne({ created_at: "2026-11-01T00:00:00Z", completed_at: "2026-11-30T00:00:00Z" }, okno)).toBe(false);
  });
  it("bez dokončení podle termínu, bez obojího vždy (pruh do zítřka)", () => {
    expect(dokoncenaVOkne({ created_at: "2026-11-01T00:00:00Z", expected_completion_at: "2026-12-05T00:00:00Z" }, okno)).toBe(true);
    expect(dokoncenaVOkne({ created_at: "2026-11-01T00:00:00Z", expected_completion_at: "2026-11-05T00:00:00Z" }, okno)).toBe(false);
    expect(dokoncenaVOkne({ created_at: "2026-11-01T00:00:00Z" }, okno)).toBe(true);
  });
  it("přijatá až po okně tam není", () => {
    expect(dokoncenaVOkne({ created_at: "2027-01-02T00:00:00Z", completed_at: "2027-01-03T00:00:00Z" }, okno)).toBe(false);
  });
});

describe("realtime změna od kolegy", () => {
  const a1 = { id: "a1", status: "received" };
  const d1 = { id: "d1", status: "done" };
  const o = { finalni, okno, mapuj };

  it("nová aktivní jde na začátek, nic se nestahuje", () => {
    const v = zapracujZmenu([a1], [], z("INSERT", { id: "n", status: "received", created_at: "2026-12-07T10:00:00Z" }), o);
    expect(v.aktivni.map((x) => x.id)).toEqual(["n", "a1"]);
  });

  it("změna stavu na dokončený přesune položku (v okně) z aktivních do dokončených", () => {
    const v = zapracujZmenu([a1], [d1], z("UPDATE", { id: "a1", status: "done", created_at: "2026-12-01T10:00:00Z", completed_at: "2026-12-07T10:00:00Z" }), o);
    expect(v.aktivni).toEqual([]);
    expect(v.dokoncene.map((x) => x.id)).toEqual(["a1", "d1"]);
  });

  it("dokončená mimo okno nebo bez načtených dokončených zmizí", () => {
    const radek = { id: "a1", status: "done", created_at: "2026-10-01T10:00:00Z", completed_at: "2026-10-07T10:00:00Z" };
    expect(zapracujZmenu([a1], [], z("UPDATE", radek), o)).toEqual({ aktivni: [], dokoncene: [] });
    expect(zapracujZmenu([a1], [], z("UPDATE", { ...radek, completed_at: "2026-12-07T10:00:00Z" }), { ...o, okno: null })).toEqual({ aktivni: [], dokoncene: [] });
  });

  it("přesun termínu nechá položku na místě", () => {
    const v = zapracujZmenu([{ id: "x", status: "received" }, a1], [], z("UPDATE", { id: "a1", status: "in_progress", created_at: "2026-12-01T10:00:00Z", expected_completion_at: "2026-12-20T10:00:00Z" }), o);
    expect(v.aktivni).toEqual([{ id: "x", status: "received" }, { id: "a1", status: "in_progress" }]);
  });

  it("smazání (DELETE i koš přes deleted_at) odstraní z obou", () => {
    expect(zapracujZmenu([a1], [d1], z("DELETE", null, { id: "d1" }), o)).toEqual({ aktivni: [a1], dokoncene: [] });
    expect(zapracujZmenu([a1], [d1], z("UPDATE", { id: "a1", status: "received", created_at: "2026-12-01T10:00:00Z", deleted_at: "2026-12-07T10:00:00Z" }), o).aktivni).toEqual([]);
  });

  it("beze změny vrací stejná pole (žádné zbytečné vykreslení)", () => {
    const a = [a1];
    const d = [d1];
    const v = zapracujZmenu(a, d, z("DELETE", null, { id: "neni" }), o);
    expect(v.aktivni).toBe(a);
    expect(v.dokoncene).toBe(d);
  });
});

describe("souběh realtime a načítání", () => {
  const o = { finalni, okno, mapuj };
  it("změna během načítání přežije starší snímek z databáze", () => {
    // Snímek ještě obsahuje a1 jako aktivní a nemá novou n; mezitím přišlo:
    const zmeny = [
      z("INSERT", { id: "n", status: "received", created_at: "2026-12-07T10:00:00Z" }),
      z("UPDATE", { id: "a1", status: "done", created_at: "2026-12-01T10:00:00Z", completed_at: "2026-12-07T10:00:00Z" }),
      z("DELETE", null, { id: "d1" }),
    ];
    const v = prehrajZmeny({ aktivni: [{ id: "a1", status: "received" }], dokoncene: [{ id: "d1", status: "done" }] }, zmeny, o);
    expect(v.aktivni.map((x) => x.id)).toEqual(["n"]);
    expect(v.dokoncene.map((x) => x.id)).toEqual(["a1"]);
  });
  it("snímek, který změnu už obsahuje, se opakováním nepokazí", () => {
    const radek = { id: "a1", status: "in_progress", created_at: "2026-12-01T10:00:00Z" };
    const v = prehrajZmeny({ aktivni: [{ id: "x", status: "received" }, { id: "a1", status: "in_progress" }], dokoncene: [] }, [z("UPDATE", radek)], o);
    expect(v.aktivni).toEqual([{ id: "x", status: "received" }, { id: "a1", status: "in_progress" }]);
  });
});
