import { beforeEach, describe, expect, it } from "vitest";
import { klicKonceptuChatu, konceptChatu, zahodKonceptyChatu, zmenKonceptChatu } from "./konceptChatu";

const SOUKROMA = klicKonceptuChatu("s1", "dm:kolega");
const VSEM = klicKonceptuChatu("s1", "servis");
const priloha = { path: "a", name: "a.png", type: "image/png", size: 1 } as never;

describe("koncept týmového chatu", () => {
  beforeEach(() => zahodKonceptyChatu());

  it("text ani příloha se nedostanou do jiné konverzace ani servisu", () => {
    zmenKonceptChatu(SOUKROMA, () => ({ text: "jen pro tebe", prilohy: [priloha] }));
    expect(konceptChatu(VSEM)).toMatchObject({ text: "", prilohy: [] });
    expect(konceptChatu(klicKonceptuChatu("s2", "dm:kolega")).text).toBe("");
    expect(konceptChatu(SOUKROMA).text).toBe("jen pro tebe");
  });
  it("příloha nahraná až po přepnutí patří konverzaci, kde se začala nahrávat", () => {
    zmenKonceptChatu(SOUKROMA, (k) => ({ nahravam: k.nahravam + 1 }));
    zmenKonceptChatu(VSEM, () => ({ text: "ahoj všem" }));
    zmenKonceptChatu(SOUKROMA, (k) => ({ prilohy: [...k.prilohy, priloha], nahravam: k.nahravam - 1 }));
    expect(konceptChatu(VSEM).prilohy).toEqual([]);
    expect(konceptChatu(SOUKROMA)).toMatchObject({ prilohy: [priloha], nahravam: 0 });
  });
  it("odhlášení zahodí všechno", () => {
    zmenKonceptChatu(SOUKROMA, () => ({ text: "x" }));
    zahodKonceptyChatu();
    expect(konceptChatu(SOUKROMA).text).toBe("");
  });
});
