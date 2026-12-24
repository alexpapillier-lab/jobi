import { describe, expect, it } from "vitest";
import { hustotaListy, hustotaNovehoVzhledu, vyskaListy, VOLNA } from "./hustotaListy";

describe("hustotaListy", () => {
  it("když se položky vejdou, rozměry se nemění", () => {
    expect(hustotaListy(vyskaListy(VOLNA, 8, 2), 8, 2)).toBe(VOLNA);
    expect(hustotaListy(0, 8, 2)).toBe(VOLNA);
  });
  it("na nižší obrazovce se vejdou všechny", () => {
    for (const [misto, n, s] of [[450, 8, 2], [470, 12, 2], [560, 12, 3], [700, 12, 3]] as const) {
      const h = hustotaListy(misto, n, s);
      expect(vyskaListy(h, n, s)).toBeLessThanOrEqual(misto);
      expect(h.ikona).toBeLessThan(h.radek);
    }
  });
  it("řádek nikdy neklesne pod velikost, na kterou se dá kliknout", () => {
    expect(hustotaListy(120, 12, 3).radek).toBe(34);
  });
  it("nový vzhled stahuje nejdřív mezery, pak řádky", () => {
    expect(hustotaNovehoVzhledu(900, 10, 2)).toMatchObject({ radek: 36, mezera: 6 });
    expect(hustotaNovehoVzhledu(418, 10, 2)).toMatchObject({ radek: 36, mezera: 1 });
    const h = hustotaNovehoVzhledu(380, 10, 2);
    expect(h.radek).toBeLessThan(36);
    expect(vyskaListy(h, 10, 2)).toBeLessThanOrEqual(380);
    expect(hustotaNovehoVzhledu(200, 10, 2).radek).toBe(30);
  });
});
