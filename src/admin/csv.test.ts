import { describe, expect, it } from "vitest";
import { csvBunka } from "./csv";
import { csvSkupin } from "./provoz/model";
import type { SkupinaChyb } from "./provoz/model";

describe("csvBunka – ochrana proti vzorcům v exportech", () => {
  it("text začínající =, +, -, @, tabulátorem nebo CR dostane apostrof", () => {
    expect(csvBunka('=HYPERLINK("https://zle.example";"klik")')).toBe(`"'=HYPERLINK(""https://zle.example"";""klik"")"`);
    expect(csvBunka("+420 cmd")).toBe("'+420 cmd");
    expect(csvBunka("-1+1")).toBe("'-1+1");
    expect(csvBunka("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(csvBunka("\t=1")).toBe("'\t=1");
  });
  it("čísla (i záporná) a běžný text zůstávají", () => {
    expect(csvBunka("-150,5")).toBe("-150,5");
    expect(csvBunka(-3)).toBe("-3");
    expect(csvBunka("Servis Novák")).toBe("Servis Novák");
    expect(csvBunka(null)).toBe("");
  });
  it("oddělovač a uvozovky escapuje, volitelně vždy v uvozovkách", () => {
    expect(csvBunka('a;b"c')).toBe('"a;b""c"');
    expect(csvBunka("x", true)).toBe('"x"');
  });
  it("export chyb neprovede vzorec z hlášky klienta", () => {
    const s = { otisk: "0123456789abcdef", kod: "=cmd|' /C calc'!A0", zavaznost: "nizka", stav: "novy", pocet: 1, servisu: 1, prvni: "", posledni: "", platformy: [], verze: [], ukazka: "@x" } as unknown as SkupinaChyb;
    const radek = csvSkupin([s], (t) => t).split("\n")[1];
    expect(radek).toContain(`"'=cmd|' /C calc'!A0"`);
    expect(radek).toContain(`"'@x"`);
  });
});
