import { describe, expect, it } from "vitest";
import { dniVeStavu, jeHlidaniZapnute, normalizujDniVeStavu, pocetDni, textDniVeStavu } from "./dniVeStavu";

const ted = new Date("2026-12-08T10:00:00Z");
const nastaveni = { stavy: ["done"], dni: 3 };

describe("dniVeStavu – nastavení", () => {
  it("výchozí a nesmyslné hodnoty = vypnuto", () => {
    for (const raw of [undefined, null, "x", 5, [], { stavy: "done", dni: "3" }]) {
      const n = normalizujDniVeStavu(raw);
      expect(jeHlidaniZapnute(n), JSON.stringify(raw)).toBe(false);
    }
  });

  it("stavy bez duplicit a prázdných, dny celé v rozsahu 0–365", () => {
    expect(normalizujDniVeStavu({ stavy: ["done", " done ", "", 7, "ready"], dni: 2.9 })).toEqual({ stavy: ["done", "ready"], dni: 2 });
    expect(normalizujDniVeStavu({ stavy: ["done"], dni: -4 }).dni).toBe(0);
    expect(normalizujDniVeStavu({ stavy: ["done"], dni: 9999 }).dni).toBe(365);
    expect(normalizujDniVeStavu({ stavy: ["done"], dni: Number.NaN }).dni).toBe(0);
  });

  it("zapnuto jen se stavem i počtem dní", () => {
    expect(jeHlidaniZapnute({ stavy: ["done"], dni: 0 })).toBe(false);
    expect(jeHlidaniZapnute({ stavy: [], dni: 3 })).toBe(false);
    expect(jeHlidaniZapnute({ stavy: ["done"], dni: 1 })).toBe(true);
  });
});

describe("dniVeStavu – výpočet a podmínka zobrazení", () => {
  it("štítek od nastaveného počtu celých dní (včetně)", () => {
    expect(dniVeStavu({ status: "done", statusChangedAt: "2026-12-05T10:00:00Z" }, nastaveni, ted)).toBe(3);
    expect(dniVeStavu({ status: "done", statusChangedAt: "2026-12-05T10:00:01Z" }, nastaveni, ted)).toBeNull();
    expect(dniVeStavu({ status: "done", statusChangedAt: "2026-11-08T10:00:00Z" }, nastaveni, ted)).toBe(30);
  });

  it("jen ve vybraných stavech", () => {
    expect(dniVeStavu({ status: "ready", statusChangedAt: "2026-11-01T10:00:00Z" }, nastaveni, ted)).toBeNull();
    expect(dniVeStavu({ status: "ready", statusChangedAt: "2026-11-01T10:00:00Z" }, { stavy: ["done", "ready"], dni: 3 }, ted)).toBe(37);
  });

  it("vypnuto nebo chybějící údaje = žádný štítek", () => {
    const stara = { status: "done", statusChangedAt: "2026-01-01T00:00:00Z" };
    expect(dniVeStavu(stara, { stavy: ["done"], dni: 0 }, ted)).toBeNull();
    expect(dniVeStavu(stara, { stavy: [], dni: 3 }, ted)).toBeNull();
    expect(dniVeStavu({ status: "done", statusChangedAt: null }, nastaveni, ted)).toBeNull();
    expect(dniVeStavu({ status: "done", statusChangedAt: "nesmysl" }, nastaveni, ted)).toBeNull();
    expect(dniVeStavu({ status: null, statusChangedAt: stara.statusChangedAt }, nastaveni, ted)).toBeNull();
  });

  it("čas změny v budoucnosti (posunuté hodiny) štítek neukáže", () => {
    expect(dniVeStavu({ status: "done", statusChangedAt: "2026-12-20T10:00:00Z" }, { stavy: ["done"], dni: 1 }, ted)).toBeNull();
  });
});

describe("dniVeStavu – text", () => {
  it("skloňování", () => {
    expect(pocetDni(1)).toBe("1 den");
    expect(pocetDni(2)).toBe("2 dny");
    expect(pocetDni(4)).toBe("4 dny");
    expect(pocetDni(5)).toBe("5 dní");
    expect(pocetDni(22)).toBe("22 dní");
    expect(textDniVeStavu(3)).toBe("V tomto stavu 3 dny");
  });
});
