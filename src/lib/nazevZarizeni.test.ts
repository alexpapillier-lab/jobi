import { describe, expect, it } from "vitest";
import { modelyProZarizeni, nazevSeZnackou, opravyProZarizeni } from "./nazevZarizeni";

describe("nazevSeZnackou", () => {
  it("přidá značku, když ji model neobsahuje", () => {
    expect(nazevSeZnackou("Apple", "iPhone 16")).toBe("Apple iPhone 16");
  });
  it("nezdvojí značku, kterou model už má (Dyson Dyson V15)", () => {
    expect(nazevSeZnackou("Dyson", "Dyson V15")).toBe("Dyson V15");
    expect(nazevSeZnackou("Dyson", "dyson V15 Detect")).toBe("dyson V15 Detect");
  });
  it("nespletí značku s jiným slovem na začátku modelu", () => {
    expect(nazevSeZnackou("Mi", "Mix 4")).toBe("Mi Mix 4");
  });
  it("zvládne prázdné hodnoty", () => {
    expect(nazevSeZnackou("", "V15")).toBe("V15");
    expect(nazevSeZnackou(null, " V15 ")).toBe("V15");
    expect(nazevSeZnackou("Dyson", "")).toBe("Dyson");
  });
});

const m = (id: string, name: string, znacka = "Apple") => ({ id, name, fullName: nazevSeZnackou(znacka, name) });
const MODELY = [m("13", "iPhone 13"), m("13p", "iPhone 13 Pro"), m("13pm", "iPhone 13 Pro Max"), m("1", "iPhone 1"), m("s", "Galaxy S21", "Samsung"), m("mb", "MacBook"), m("mba", "MacBook Air")];
const ids = (nazev: string, modely = MODELY) => modelyProZarizeni(nazev, modely).map((g) => g.map((x) => x.id));

describe("modelyProZarizeni", () => {
  it("přesná shoda nenabídne delší jména; kratší jsou až za ní", () => {
    expect(ids("iPhone 13")).toEqual([["13"]]);
    expect(ids("Apple iPhone 13 Pro")).toEqual([["13p"], ["13"]]);
    expect(ids("apple  IPHONE 13 pro max")).toEqual([["13pm"], ["13p"], ["13"]]);
  });
  it("text navíc: nejdelší model obsažený v názvu je první", () => {
    expect(ids("iPhone 13 Pro 128 GB modrý")).toEqual([["13p"], ["13"]]);
  });
  it("číslo modelu se nehledá uvnitř jiného čísla", () => {
    expect(ids("iPhone 13", [m("1", "iPhone 1"), m("13", "iPhone 13")])).toEqual([["13"]]);
  });
  it("rozepsaný název nabídne všechny odpovídající, nic jiného neubere", () => {
    expect(ids("iPhone 13 P")).toEqual([["13"]]);
    expect(ids("Galaxy")).toEqual([["s"]]);
    expect(ids("Samsung Galaxy S21+")).toEqual([["s"]]);
    expect(ids("Dyson V15")).toEqual([]);
    expect(ids("")).toEqual([]);
  });
});

describe("opravyProZarizeni", () => {
  const o = (id: string, name: string, ...modelIds: string[]) => ({ id, name, modelIds });
  const opravy = [o("d13", "Výměna displeje", "13"), o("d13p", "Výměna displeje", "13p"), o("cisteni", "Čištění", "13", "mb"), o("dmba", "Výměna displeje", "mba")];
  const pro = (n: string) => opravyProZarizeni(n, MODELY, opravy).map((r) => r.id);
  it("táž oprava jen jednou, s cenou nejpřesnějšího modelu; obecná zůstane", () => {
    expect(pro("iPhone 13 Pro")).toEqual(["d13p", "cisteni"]);
    expect(pro("iPhone 13")).toEqual(["d13", "cisteni"]);
    expect(pro("MacBook Air 2020")).toEqual(["dmba", "cisteni"]);
  });
});
