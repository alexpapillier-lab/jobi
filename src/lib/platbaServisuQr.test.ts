import { describe, expect, it } from "vitest";
import jsQR from "jsqr";
import { qrMatrix } from "../../jobidocs/src/qr";
import { ibanZCislaUctu } from "./banka";
import { nazevObdobi, prevedPlatbuMehoServisu, spaydPlatbyServisu } from "./platbyServisu";

/** Matice QR → RGBA obrázek pro jsQR (4 px na modul, okraj 4 moduly). */
function dekoduj(text: string): string | null {
  const qr = qrMatrix(text, "M");
  const n = qr.getModuleCount();
  const px = 4, okraj = 4, velikost = (n + okraj * 2) * px;
  const data = new Uint8ClampedArray(velikost * velikost * 4).fill(255);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    if (!qr.isDark(y, x)) continue;
    for (let dy = 0; dy < px; dy++) for (let dx = 0; dx < px; dx++) {
      const i = (((y + okraj) * px + dy) * velikost + (x + okraj) * px + dx) * 4;
      data[i] = data[i + 1] = data[i + 2] = 0;
    }
  }
  return jsQR(data, velikost, velikost)?.data ?? null;
}

describe("QR platba za Jobi", () => {
  it("číslo účtu → IBAN", () => {
    expect(ibanZCislaUctu("1000000005/5500")).toBe("CZ4255000000001000000005");
  });

  it("SPAYD s částkou, VS a zprávou bez diakritiky – a QR se dá přečíst", () => {
    const p = prevedPlatbuMehoServisu({ nazev: "Servis Žluťoučký", castka: "400", obdobi: "2026-10", splatnost: "2026-10-26", dniPoSplatnosti: 0, ucet: "1000000005/5500", vs: "20261001" })!;
    const spayd = spaydPlatbyServisu(p, ibanZCislaUctu(p.ucet)!);
    expect(spayd).toBe("SPD*1.0*ACC:CZ4255000000001000000005*AM:400.00*CC:CZK*X-VS:20261001*MSG:Jobi 2026-10 Servis Zlutoucky");
    expect(dekoduj(spayd)).toBe(spayd);
  });

  it("provize v platbě: QR má celou částku, rozpis zvlášť; bez provizí nula", () => {
    const zaklad = { nazev: "Servis", obdobi: "2026-12", splatnost: "2026-12-26", dniPoSplatnosti: 2, ucet: "1000000005/5500", vs: "20261201" };
    const p = prevedPlatbuMehoServisu({ ...zaklad, castka: 1312.5, provize: 912.5, provizeZakazek: 5 })!;
    expect([p.castka, p.provize, p.provizeZakazek]).toEqual([1312.5, 912.5, 5]);
    expect(spaydPlatbyServisu(p, ibanZCislaUctu(p.ucet)!)).toContain("*AM:1312.50*");
    expect(prevedPlatbuMehoServisu({ ...zaklad, castka: 400 })).toMatchObject({ castka: 400, provize: 0, provizeZakazek: 0 });
  });

  it("bez platby nic; název měsíce česky", () => {
    expect(prevedPlatbuMehoServisu(null)).toBeNull();
    expect(prevedPlatbuMehoServisu({ castka: 0 })).toBeNull();
    expect(nazevObdobi("2026-10")).toBe("říjen 2026");
  });
});
