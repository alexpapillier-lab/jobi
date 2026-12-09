import { describe, expect, it } from "vitest";
import { volneMisto } from "./vyskaNavigace";

/** Rozměry z měření v prohlížeči (okno 1440×900, lišta aplikace 41 px, rezerva 96 px). */
const zaklad = { oblastTop: 65, oblastBottom: 900, stickyTop: 12, rezervaPod: 96 };

describe("výška přilepeného menu Nastavení", () => {
  it("před přilepením se počítá od aktuální horní hrany", () => {
    expect(volneMisto({ ...zaklad, navTop: 104 })).toBe(900 - 96 - 104);
  });

  it("vytlačený sloupec (záporná horní hrana) se nezvětšuje – jinak se menu posouvá s obsahem", () => {
    const prilepeny = volneMisto({ ...zaklad, navTop: 77 });
    expect(volneMisto({ ...zaklad, navTop: -105 })).toBe(prilepeny);
    expect(volneMisto({ ...zaklad, navTop: -500 })).toBe(prilepeny);
  });

  it("spodní hrana sloupce nikdy nepřesáhne konec mřížky na konci posunu", () => {
    for (const navTop of [200, 104, 77, 0, -300]) {
      const horni = Math.max(navTop, zaklad.oblastTop + zaklad.stickyTop);
      expect(horni + volneMisto({ ...zaklad, navTop })).toBeLessThanOrEqual(zaklad.oblastBottom - zaklad.rezervaPod);
    }
  });

  it("záporná rezerva se ignoruje", () => {
    expect(volneMisto({ ...zaklad, navTop: 104, rezervaPod: -40 })).toBe(900 - 104);
  });
});
