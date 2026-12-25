import { describe, expect, it } from "vitest";
import { doPoleSePsalo, jeRozepsanePole, PLATNOST_PSANI_MS, poleZiskaloFokus } from "./rozdelano";

const pole = (tagName = "INPUT", type = "text", value = "") => ({ tagName, type, value, isConnected: true });
const napis = (p: ReturnType<typeof pole>, text: string, ted = 1000) => { poleZiskaloFokus(p); p.value = text; doPoleSePsalo(p, ted); };

describe("rozepsané pole brání tichému obnovení záložky", () => {
  it("rozepsaný text drží, po odeslání nebo zavření formuláře už ne", () => {
    const zprava = pole("TEXTAREA", "textarea");
    napis(zprava, "Dobrý den");
    expect(jeRozepsanePole(1000)).toBe(true);
    zprava.value = "";
    expect(jeRozepsanePole(1000)).toBe(false);
    napis(zprava, "Znovu");
    zprava.isConnected = false;
    expect(jeRozepsanePole(1000)).toBe(false);
  });

  it("text vrácený na původní hodnotu není rozepsaný", () => {
    const cena = pole("INPUT", "text", "1500");
    napis(cena, "1600");
    expect(jeRozepsanePole(1000)).toBe(true);
    napis(cena, "1500");
    expect(jeRozepsanePole(1000)).toBe(false);
  });

  it("hledání a přepínače se nepočítají", () => {
    napis(pole("INPUT", "search"), "displej");
    napis(pole("INPUT", "checkbox", "on"), "off");
    expect(jeRozepsanePole(1000)).toBe(false);
  });

  it("samoukládací pole nezdrží novou verzi napořád", () => {
    napis(pole(), "uložené nastavení", 1000);
    expect(jeRozepsanePole(1000 + PLATNOST_PSANI_MS)).toBe(true);
    expect(jeRozepsanePole(1001 + PLATNOST_PSANI_MS)).toBe(false);
  });
});
