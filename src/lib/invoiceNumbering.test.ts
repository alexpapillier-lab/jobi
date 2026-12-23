/**
 * Číslo dokladu a variabilní symbol.
 *
 * Číslo z řady přiděluje databáze až při vystavení (aby čísla šla po sobě
 * a smazaný koncept nenechal díru). Koncept do té doby nese zástupné číslo,
 * které se nesmí splést se skutečným ani dostat do variabilního symbolu.
 *
 * Variabilní symbol je to jediné, podle čeho servis pozná, která platba
 * na účtu patří které faktuře. Když do něj proteče písmeno, banka platbu
 * nespáruje vůbec.
 */
import { describe, it, expect } from "vitest";
import { invoiceNumberToVS, jeCisloKonceptu, konceptCislo, zobrazCislo } from "./invoiceNumbering";

describe("zástupné číslo konceptu", () => {
  it("pozná se a nesplete se se skutečným číslem", () => {
    const c = konceptCislo();
    expect(c).toMatch(/^KONCEPT-[A-Z2-9]{8}$/);
    expect(jeCisloKonceptu(c)).toBe(true);
    expect(jeCisloKonceptu("FV2026-0001")).toBe(false);
    expect(jeCisloKonceptu("")).toBe(false);
    expect(jeCisloKonceptu(null)).toBe(false);
  });

  it("dva koncepty nedostanou stejné – číslo je v servisu jedinečné", () => {
    const cisla = new Set(Array.from({ length: 200 }, () => konceptCislo()));
    expect(cisla.size).toBe(200);
  });

  it("v seznamu se ukáže jako Koncept, skutečné číslo beze změny", () => {
    expect(zobrazCislo(konceptCislo())).toBe("Koncept");
    expect(zobrazCislo("FV2026-0042")).toBe("FV2026-0042");
    expect(zobrazCislo(null)).toBe("");
  });
});

describe("variabilní symbol z čísla dokladu", () => {
  it("obsahuje jen číslice – banka písmena z předpony nespáruje", () => {
    expect(invoiceNumberToVS("FV2026-0042")).toBe("120260042");
    expect(/^\d*$/.test(invoiceNumberToVS("FV/2026/0042"))).toBe(true);
  });

  it("druh dokladu je vpředu, takže se symboly z různých řad nepotkají", () => {
    // Řady běží zvlášť, takže faktura i záloha mají číslo 0001. Bez rozlišení
    // by na výpisu z účtu byly dvě platby k nerozeznání.
    expect(invoiceNumberToVS("FV2026-0001", "invoice")).toBe("120260001");
    expect(invoiceNumberToVS("ZF2026-0001", "proforma")).toBe("220260001");
    expect(invoiceNumberToVS("DB2026-0001", "credit_note")).toBe("320260001");
    const vsechny = new Set([
      invoiceNumberToVS("FV2026-0001", "invoice"),
      invoiceNumberToVS("ZF2026-0001", "proforma"),
      invoiceNumberToVS("DB2026-0001", "credit_note"),
    ]);
    expect(vsechny.size).toBe(3);
  });

  it("nikdy není delší než deset číslic, které banka na VS připouští", () => {
    expect(invoiceNumberToVS("FV2026-000000123456789").length).toBe(10);
    expect(invoiceNumberToVS("FV2026-000000123456789")).toBe("1202600000");
  });

  it("z čísla bez číslic zůstane aspoň druh dokladu, ne písmena", () => {
    expect(invoiceNumberToVS("KONCEPT")).toBe("1");
    expect(invoiceNumberToVS("", "proforma")).toBe("2");
  });
});
