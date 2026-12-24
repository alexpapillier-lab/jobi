import { beforeEach, describe, expect, it, vi } from "vitest";
import { sdilenePriStartu, vycistiSdilene, zapomenSdilene } from "./sdileneCteni";

const ano = () => true;
beforeEach(() => vycistiSdilene());

describe("sdilenePriStartu", () => {
  it("dotazy při startu sdílí jedno čtení, i když první už doběhl", async () => {
    const nacti = vi.fn(async () => "a");
    await Promise.all([sdilenePriStartu("k", nacti, ano), sdilenePriStartu("k", nacti, ano)]);
    await sdilenePriStartu("k", nacti, ano);
    expect(nacti).toHaveBeenCalledTimes(1);
  });
  it("po uplynutí okna čte vždy čerstvě", async () => {
    let cas = 0;
    const nacti = vi.fn(async () => cas);
    await sdilenePriStartu("k", nacti, ano, () => cas);
    cas = 4000;
    expect(await sdilenePriStartu("k", nacti, ano, () => cas)).toBe(4000);
    expect(await sdilenePriStartu("k", nacti, ano, () => cas)).toBe(4000);
    expect(nacti).toHaveBeenCalledTimes(3);
  });
  it("po zápisu se stará hodnota nevrátí, ani když čtení zrovna běží", async () => {
    let hodnota = "stara";
    let pust = () => {};
    const prvni = sdilenePriStartu("s:1", () => new Promise<string>((r) => { const v = hodnota; pust = () => r(v); }), ano);
    zapomenSdilene("s:");
    hodnota = "nova";
    expect(await sdilenePriStartu("s:1", async () => hodnota, ano)).toBe("nova");
    pust();
    await prvni;
    expect(await sdilenePriStartu("s:1", async () => hodnota, ano)).toBe("nova");
  });
  it("neúspěch se nesdílí a různé klíče se nemíchají", async () => {
    expect(await sdilenePriStartu("k", async () => "chyba", (v) => v !== "chyba")).toBe("chyba");
    expect(await sdilenePriStartu("k", async () => "ok", (v) => v !== "chyba")).toBe("ok");
    expect(await sdilenePriStartu("jiny", async () => "x", ano)).toBe("x");
    await expect(sdilenePriStartu("e", async () => { throw new Error("sit"); }, ano)).rejects.toThrow("sit");
    expect(await sdilenePriStartu("e", async () => "ok", ano)).toBe("ok");
  });
  it("prázdno z doby před přihlášením nedostane nikdo další, ani kdo na ně už čekal", async () => {
    const plne = (v: string | null) => v !== null;
    let pust = () => {};
    const predPrihlasenim = sdilenePriStartu<string | null>("p", () => new Promise((r) => { pust = () => r(null); }), plne);
    const cekajici = sdilenePriStartu<string | null>("p", async () => "firma", plne);
    pust();
    expect(await predPrihlasenim).toBeNull();
    expect(await cekajici).toBe("firma");
    expect(await sdilenePriStartu<string | null>("p", async () => "firma", plne)).toBe("firma");
  });
  it("přihlášení začíná nové okno: rozběhnuté čtení se do něj nedostane", async () => {
    let pust = () => {};
    const stare = sdilenePriStartu("q", () => new Promise<string>((r) => { pust = () => r("cizi"); }), ano);
    vycistiSdilene();
    const nacti = vi.fn(async () => "moje");
    expect(await sdilenePriStartu("q", nacti, ano)).toBe("moje");
    pust();
    await stare;
    expect(await sdilenePriStartu("q", nacti, ano)).toBe("moje");
    expect(nacti).toHaveBeenCalledTimes(1);
  });
});
