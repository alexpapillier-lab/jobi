import { describe, expect, it } from "vitest";
import { jenStahovaniNaPozadi, stahniNaPozadi, zacniCekatNaKod } from "./zajemOKod";

describe("zajemOKod", () => {
  it("bez stahování se chyba modulu mlčky nepřechází", () => {
    expect(jenStahovaniNaPozadi()).toBe(false);
  });

  it("během stahování dopředu ano – i když skončí chybou; potom už ne", async () => {
    let shod: (e: Error) => void = () => {};
    const slib = stahniNaPozadi(() => new Promise<void>((_, r) => { shod = r; }));
    expect(jenStahovaniNaPozadi()).toBe(true);
    shod(new Error("síť"));
    await expect(slib).rejects.toThrow("síť");
    expect(jenStahovaniNaPozadi()).toBe(false);
  });

  it("když na kód někdo čeká, platí chyba i při souběžném stahování dopředu", async () => {
    let pust: () => void = () => {};
    const slib = stahniNaPozadi(() => new Promise<void>((r) => { pust = r; }));
    const docekano = zacniCekatNaKod();
    expect(jenStahovaniNaPozadi()).toBe(false);
    docekano();
    docekano(); // podruhé nic neodečte
    expect(jenStahovaniNaPozadi()).toBe(true);
    pust();
    await slib;
    expect(jenStahovaniNaPozadi()).toBe(false);
  });

  it("zavaděč, který spadne hned, počítadlo nezasekne", () => {
    expect(() => stahniNaPozadi(() => { throw new Error("hned"); })).toThrow("hned");
    expect(jenStahovaniNaPozadi()).toBe(false);
  });
});
