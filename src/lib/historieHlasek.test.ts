import { describe, expect, it } from "vitest";
import { NEJVYS_V_HISTORII, predJakDlouho, pridejDoHistorie, type ZaznamHlasky } from "./historieHlasek";

const z = (id: string, zprava = id, druh: ZaznamHlasky["druh"] = "error"): ZaznamHlasky => ({ id, zprava, druh, kdy: 0 });
const prazdny = { polozky: [], neprectene: 0 };

describe("historie hlášek", () => {
  it("nejnovější je nahoře a počítá se jako nepřečtená", () => {
    const s = pridejDoHistorie(pridejDoHistorie(prazdny, z("a")), z("b"));
    expect(s.polozky.map((p) => p.id)).toEqual(["b", "a"]);
    expect(s.neprectene).toBe(2);
  });

  it("stejná zpráva se neopakuje, jen se posune nahoru", () => {
    let s = pridejDoHistorie(prazdny, z("1", "Nepodařilo se uložit"));
    s = pridejDoHistorie(s, z("2", "Jiná chyba"));
    s = pridejDoHistorie(s, z("3", "Nepodařilo se uložit"));
    expect(s.polozky.map((p) => p.id)).toEqual(["3", "2"]);
    expect(s.neprectene).toBe(2);
  });

  it("drží nejvýš padesát záznamů", () => {
    let s = prazdny as ReturnType<typeof pridejDoHistorie>;
    for (let i = 0; i < NEJVYS_V_HISTORII + 20; i++) s = pridejDoHistorie(s, z(String(i)));
    expect(s.polozky.length).toBe(NEJVYS_V_HISTORII);
    expect(s.polozky[0].id).toBe(String(NEJVYS_V_HISTORII + 19));
    expect(s.neprectene).toBe(NEJVYS_V_HISTORII);
  });

  it("čas říká hrubě", () => {
    expect(predJakDlouho(0, 30_000)).toBe("teď");
    expect(predJakDlouho(0, 5 * 60_000)).toBe("před 5 min");
    expect(predJakDlouho(0, 150 * 60_000)).toBe("před 2 h");
  });
});
