import { describe, expect, it } from "vitest";
import { moznostOdeslani, textZbyva, upozorneniSouhlasu } from "./smsPredOdeslanim";

const ted = new Date("2026-12-10T12:00:00Z");
const hodinPred = (h: number) => new Date(ted.getTime() - h * 3_600_000).toISOString();
const souhlas = (udelen: boolean, zpusob = "karta_zakaznika", h = 48) => ({ aktualni: { servisni: { udelen, zpusob, at: hodinPred(h) } } });

describe("moznostOdeslani (jako sms_smi_poslat pro ruční odpověď)", () => {
  it("neznámý stav = nic nehlásit", () => {
    expect(moznostOdeslani(null, [], ted)).toBeNull();
  });
  it("udělený souhlas smí vždy", () => {
    expect(moznostOdeslani(souhlas(true), [], ted)).toEqual({ smi: true });
  });
  it("bez souhlasu: jen do 24 h od zprávy zákazníka", () => {
    expect(moznostOdeslani({ aktualni: {} }, [{ direction: "inbound", sent_at: hodinPred(30) }], ted)).toEqual({ smi: false, duvod: "bez_souhlasu" });
    const m = moznostOdeslani({ aktualni: {} }, [{ direction: "inbound", sent_at: hodinPred(2) }, { direction: "outbound", sent_at: hodinPred(1) }], ted);
    expect(m).toEqual({ smi: true, odpovedDo: new Date(ted.getTime() + 22 * 3_600_000) });
  });
  it("zmeškaný hovor není zpráva zákazníka", () => {
    expect(moznostOdeslani({ aktualni: {} }, [{ direction: "inbound", druh: "hovor", sent_at: hodinPred(1) }], ted)).toEqual({ smi: false, duvod: "bez_souhlasu" });
  });
  it("odvolaný: zpráva zákazníka musí být až po odvolání", () => {
    expect(moznostOdeslani(souhlas(false, "karta_zakaznika", 1), [{ direction: "inbound", sent_at: hodinPred(2) }], ted)).toEqual({ smi: false, duvod: "odvolano" });
    expect(moznostOdeslani(souhlas(false, "karta_zakaznika", 5), [{ direction: "inbound", sent_at: hodinPred(2) }], ted)?.smi).toBe(true);
  });
  it("po STOP nic, ani odpověď", () => {
    expect(moznostOdeslani(souhlas(false, "sms_stop", 5), [{ direction: "inbound", sent_at: hodinPred(1) }], ted)).toEqual({ smi: false, duvod: "stop" });
  });
});

describe("upozorneniSouhlasu", () => {
  it("se souhlasem nic, bez něj závazné upozornění, výjimka nezávazná", () => {
    expect(upozorneniSouhlasu({ smi: true }, ted)).toBeNull();
    expect(upozorneniSouhlasu({ smi: false, duvod: "bez_souhlasu" }, ted)?.zavazne).toBe(true);
    expect(upozorneniSouhlasu({ smi: false, duvod: "stop" }, ted)?.text).toMatch(/STOP/);
    expect(upozorneniSouhlasu({ smi: true, odpovedDo: new Date(ted.getTime() + 3_600_000) }, ted)?.zavazne).toBe(false);
  });
});

describe("textZbyva", () => {
  it("bez modulu nebo bez limitu nic", () => {
    expect(textZbyva(null, 1)).toBeNull();
    expect(textZbyva({ aktivni: false }, 1)).toBeNull();
    expect(textZbyva({ aktivni: true, limit: null, zbyva: null }, 1)).toBeNull();
  });
  it("zbývá, málo a nestačí", () => {
    expect(textZbyva({ aktivni: true, limit: 300, zbyva: 212 }, 1)).toEqual({ text: "zbývá 212 z 300 SMS tento měsíc", malo: false });
    expect(textZbyva({ aktivni: true, limit: 300, zbyva: 12 }, 3)?.malo).toBe(true);
    expect(textZbyva({ aktivni: true, limit: 300, zbyva: 1 }, 2)).toEqual({ text: "v balíčku zbývá jen 1 SMS – zpráva se neodešle", malo: true });
  });
});
