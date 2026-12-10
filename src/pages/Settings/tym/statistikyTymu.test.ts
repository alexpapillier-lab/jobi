import { describe, expect, it, vi } from "vitest";
import {
  formatHodiny,
  formatNaposledy,
  nactiStatistikyTymu,
  smiVidetStatistikyTymu,
  zacatekObdobi,
} from "./statistikyTymu";

const TED = new Date(2026, 11, 10, 14, 30); // 10. 12. 2026 14:30 místního času

describe("zacatekObdobi", () => {
  it("7 a 30 dní zpět od teď, tento měsíc od prvního", () => {
    expect(zacatekObdobi("7d", TED).getTime()).toBe(TED.getTime() - 7 * 86_400_000);
    expect(zacatekObdobi("30d", TED).getTime()).toBe(TED.getTime() - 30 * 86_400_000);
    expect(zacatekObdobi("mesic", TED)).toEqual(new Date(2026, 11, 1));
  });
});

describe("smiVidetStatistikyTymu", () => {
  it("jen majitel, správce a majitel aplikace", () => {
    expect(smiVidetStatistikyTymu("owner", false)).toBe(true);
    expect(smiVidetStatistikyTymu("admin", false)).toBe(true);
    expect(smiVidetStatistikyTymu("member", false)).toBe(false);
    expect(smiVidetStatistikyTymu(null, false)).toBe(false);
    expect(smiVidetStatistikyTymu(null, true)).toBe(true);
  });
});

describe("formatNaposledy", () => {
  it("dnes s časem, včera, před n dny, starší datum", () => {
    expect(formatNaposledy(new Date(2026, 11, 10, 9, 5).toISOString(), TED)).toBe("dnes 9:05");
    expect(formatNaposledy(new Date(2026, 11, 9, 23, 0).toISOString(), TED)).toBe("včera");
    expect(formatNaposledy(new Date(2026, 11, 2).toISOString(), TED)).toBe("před 8 dny");
    expect(formatNaposledy(new Date(2026, 9, 3).toISOString(), TED)).toBe("3. 10. 2026");
  });
  it("bez údaje nebo s rozbitým časem pomlčka", () => {
    expect(formatNaposledy(null, TED)).toBe("—");
    expect(formatNaposledy("nesmysl", TED)).toBe("—");
  });
});

describe("formatHodiny", () => {
  it("nula je pomlčka, malé hodnoty na desetiny, velké celé", () => {
    expect(formatHodiny(0)).toBe("—");
    expect(formatHodiny(0.5)).toBe("0,5 h");
    expect(formatHodiny(41.4)).toBe("41 h");
  });
});

describe("nactiStatistikyTymu", () => {
  it("sečte řádky podle člena; řádek bez člena jde jen do celku", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: [
        { userId: "a", name: "A", prijato: 3, dokonceno: 2, odpracovanoHodin: 4 },
        { userId: null, name: "Bez technika", prijato: 1, dokonceno: 0, odpracovanoHodin: 0 },
      ],
      error: null,
    });
    const s = await nactiStatistikyTymu({ rpc } as never, "srv", "30d", TED);
    expect(rpc).toHaveBeenCalledWith("statistiky_technici", expect.objectContaining({ p_service_ids: ["srv"], p_branch_id: null }));
    expect(s.podleClena).toEqual({ a: { prijato: 3, dokonceno: 2, odpracovanoHodin: 4 } });
    expect(s.celkem).toEqual({ prijato: 4, dokonceno: 2, odpracovanoHodin: 4 });
  });
});
