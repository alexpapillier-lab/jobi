import { describe, expect, it } from "vitest";
import {
  dniVeStavu,
  jeHlidaniZapnute,
  mesicBezeZmeny,
  normalizujDniVeStavu,
  pocetDni,
  serializujDniVeStavu,
  textDniVeStavu,
  vychoziDniProNovyStav,
  VYCHOZI_DNI_VE_STAVU,
} from "./dniVeStavu";

const ted = new Date("2026-12-08T10:00:00Z");
const nastaveni = { dniPodleStavu: { done: 3 } };

describe("dniVeStavu – nastavení", () => {
  it("výchozí a nesmyslné hodnoty = vypnuto", () => {
    for (const raw of [undefined, null, "x", 5, [], { stavy: "done", dni: "3" }, { stavy: [], dni: 3 }, { dni_podle_stavu: { done: 3 } }]) {
      const n = normalizujDniVeStavu(raw);
      expect(jeHlidaniZapnute(n), JSON.stringify(raw)).toBe(false);
    }
  });

  it("starý tvar (stavy + jedno číslo): každý stav dostane společné číslo", () => {
    expect(normalizujDniVeStavu({ stavy: ["done", "ready"], dni: 5 })).toEqual({ dniPodleStavu: { done: 5, ready: 5 } });
    expect(normalizujDniVeStavu({ stavy: ["done", " done ", "", 7, "ready"], dni: 2.9 })).toEqual({ dniPodleStavu: { done: 2, ready: 2 } });
    expect(normalizujDniVeStavu({ stavy: ["done"], dni: 9999 })).toEqual({ dniPodleStavu: { done: 365 } });
    // 0 nebo nesmysl ve starém tvaru = vypnuto jako dřív
    for (const dni of [0, -4, Number.NaN]) {
      expect(jeHlidaniZapnute(normalizujDniVeStavu({ stavy: ["done"], dni })), String(dni)).toBe(false);
    }
  });

  it("nový tvar: vlastní počet pro každý stav, chybějící nebo neplatný = společné číslo", () => {
    expect(normalizujDniVeStavu({ stavy: ["done", "ready", "wait"], dni: 2, dni_podle_stavu: { done: 2, ready: 7, wait: 0 } }))
      .toEqual({ dniPodleStavu: { done: 2, ready: 7, wait: 2 } });
    expect(normalizujDniVeStavu({ stavy: ["done"], dni: 0, dni_podle_stavu: { done: 4.7 } })).toEqual({ dniPodleStavu: { done: 4 } });
    expect(normalizujDniVeStavu({ stavy: ["done"], dni: 3, dni_podle_stavu: { done: 1000 } })).toEqual({ dniPodleStavu: { done: 365 } });
    // Stav jen v dni_podle_stavu, ne ve stavy (odškrtla ho stará verze aplikace) se nehlídá.
    expect(normalizujDniVeStavu({ stavy: ["done"], dni: 3, dni_podle_stavu: { done: 3, ready: 9 } })).toEqual({ dniPodleStavu: { done: 3 } });
    // Prototyp objektu se za stav nepovažuje.
    expect(normalizujDniVeStavu({ stavy: ["toString"], dni: 0, dni_podle_stavu: {} })).toEqual({ dniPodleStavu: {} });
  });

  it("uložení drží i starý tvar (dni = nejmenší) a načte se zpět stejně", () => {
    const n = { dniPodleStavu: { done: 5, ready: 2 } };
    const ulozene = serializujDniVeStavu(n);
    expect(ulozene).toEqual({ stavy: ["done", "ready"], dni: 2, dni_podle_stavu: { done: 5, ready: 2 } });
    expect(normalizujDniVeStavu(ulozene)).toEqual(n);
    expect(serializujDniVeStavu({ dniPodleStavu: {} })).toEqual({ stavy: [], dni: 0, dni_podle_stavu: {} });
  });

  it("počet pro nově zaškrtnutý stav = dosavadní společné číslo, jinak výchozí", () => {
    expect(vychoziDniProNovyStav(normalizujDniVeStavu({ stavy: ["done"], dni: 6 }))).toBe(6);
    expect(vychoziDniProNovyStav({ dniPodleStavu: { done: 6, ready: 4 } })).toBe(4);
    expect(vychoziDniProNovyStav({ dniPodleStavu: {} })).toBe(VYCHOZI_DNI_VE_STAVU);
  });
});

describe("dniVeStavu – výpočet a podmínka zobrazení", () => {
  it("štítek od nastaveného počtu celých dní (včetně)", () => {
    expect(dniVeStavu({ status: "done", statusChangedAt: "2026-12-05T10:00:00Z" }, nastaveni, ted)).toBe(3);
    expect(dniVeStavu({ status: "done", statusChangedAt: "2026-12-05T10:00:01Z" }, nastaveni, ted)).toBeNull();
    expect(dniVeStavu({ status: "done", statusChangedAt: "2026-11-08T10:00:00Z" }, nastaveni, ted)).toBe(30);
  });

  it("každý stav má vlastní hranici", () => {
    const n = { dniPodleStavu: { done: 2, ready: 7 } };
    const predPetiDny = "2026-12-03T10:00:00Z";
    expect(dniVeStavu({ status: "done", statusChangedAt: predPetiDny }, n, ted)).toBe(5);
    expect(dniVeStavu({ status: "ready", statusChangedAt: predPetiDny }, n, ted)).toBeNull();
    expect(dniVeStavu({ status: "ready", statusChangedAt: "2026-12-01T10:00:00Z" }, n, ted)).toBe(7);
  });

  it("jen ve vybraných stavech", () => {
    expect(dniVeStavu({ status: "ready", statusChangedAt: "2026-11-01T10:00:00Z" }, nastaveni, ted)).toBeNull();
    expect(dniVeStavu({ status: "toString", statusChangedAt: "2026-11-01T10:00:00Z" }, nastaveni, ted)).toBeNull();
  });

  it("vypnuto nebo chybějící údaje = žádný štítek", () => {
    const stara = { status: "done", statusChangedAt: "2026-01-01T00:00:00Z" };
    expect(dniVeStavu(stara, { dniPodleStavu: {} }, ted)).toBeNull();
    expect(dniVeStavu({ status: "done", statusChangedAt: null }, nastaveni, ted)).toBeNull();
    expect(dniVeStavu({ status: "done", statusChangedAt: "nesmysl" }, nastaveni, ted)).toBeNull();
    expect(dniVeStavu({ status: null, statusChangedAt: stara.statusChangedAt }, nastaveni, ted)).toBeNull();
  });

  it("čas změny v budoucnosti (posunuté hodiny) štítek neukáže", () => {
    expect(dniVeStavu({ status: "done", statusChangedAt: "2026-12-20T10:00:00Z" }, { dniPodleStavu: { done: 1 } }, ted)).toBeNull();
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

describe("mesicBezeZmeny – servis bez nastaveného hlídání", () => {
  const z = (id: string, dni: number | null) => ({ id, status: "received", statusChangedAt: dni === null ? null : new Date(ted.getTime() - dni * 86_400_000).toISOString() });
  it("vrátí jen zakázky od 30 dní, nejstarší první", () => {
    expect(mesicBezeZmeny([z("a", 29), z("b", 30), z("c", 90), z("d", null)], { dniPodleStavu: {} }, ted).map((x) => [x.zakazka.id, x.dni])).toEqual([["c", 90], ["b", 30]]);
  });
  it("se zapnutým hlídáním nevrací nic", () => {
    expect(mesicBezeZmeny([z("c", 90)], nastaveni, ted)).toEqual([]);
  });
});
