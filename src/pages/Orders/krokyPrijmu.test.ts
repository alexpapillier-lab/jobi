import { describe, it, expect } from "vitest";
import { krokyPrijmu } from "./krokyPrijmu";

const stavy = (k: ReturnType<typeof krokyPrijmu>) => k.map((x) => x.stav).join(",");

describe("kroky příjmu zakázky", () => {
  it("prázdný formulář: zákazník i zařízení chybí, další údaje jsou nepovinné", () => {
    const k = krokyPrijmu({ customerName: "", customerPhone: "", devices: [{ deviceLabel: "" }] }, { customerPhone: "Vyplňte telefon", deviceLabel_0: "Vyplňte zařízení" });
    expect(stavy(k)).toBe("chybi,chybi,nepovinne");
    expect(k.map((x) => x.shrnuti)).toEqual([null, null, null]);
  });

  it("vyplněný zákazník bez chyb je hotový a ukáže jméno", () => {
    const k = krokyPrijmu({ customerName: " Jana Nová ", customerPhone: "+420", devices: [{ deviceLabel: "" }] }, { deviceLabel_0: "Vyplňte zařízení" });
    expect(k[0]).toMatchObject({ stav: "hotovo", shrnuti: "Jana Nová" });
    expect(k[1].stav).toBe("chybi");
  });

  it("chyba v údajích zákazníka (e-mail, IČO, PSČ) drží krok jako nedokončený", () => {
    const k = krokyPrijmu({ customerName: "Jana", devices: [{ deviceLabel: "iPhone 13" }] }, { customerEmail: "Neplatný e-mail" });
    expect(stavy(k)).toBe("chybi,hotovo,nepovinne");
  });

  it("víc zařízení: hotovo až když mají název všechna", () => {
    const dve = [{ deviceLabel: "iPhone 13" }, { deviceLabel: "" }];
    expect(krokyPrijmu({ customerPhone: "777", devices: dve }, { deviceLabel_1: "Vyplňte zařízení" })[1]).toMatchObject({ stav: "chybi", shrnuti: "iPhone 13" });
    const k = krokyPrijmu({ customerPhone: "777", devices: [{ deviceLabel: "iPhone 13" }, { deviceLabel: "iPad 9" }] }, {});
    expect(k[1]).toMatchObject({ stav: "hotovo", shrnuti: "2 zařízení" });
  });

  it("fotky se propíšou do shrnutí dalších údajů", () => {
    expect(krokyPrijmu({ diagnosticPhotosBefore: ["a", "b"] }, {})[2].shrnuti).toBe("fotky: 2");
  });

  it("každý krok ví, kam ve formuláři sjet", () => {
    expect(krokyPrijmu({}, {}).map((x) => x.cil)).toEqual(["nova-zakaznik", "nova-zarizeni", "nova-dalsi-udaje"]);
  });
});
