import { describe, expect, it } from "vitest";
import { bezDiakritiky, hledac, podminkyHledani, vzorHledani } from "./bezDiakritiky";

const najde = (dotaz: string, hodnota: string) => new RegExp(vzorHledani(dotaz), "iu").test(hodnota);

describe("bezDiakritiky", () => {
  it("odstraní háčky a čárky a převede na malá", () => {
    expect(bezDiakritiky("Příliš ŽLUŤOUČKÝ kůň")).toBe("prilis zlutoucky kun");
    expect(bezDiakritiky("ZK261000")).toBe("zk261000");
    expect(bezDiakritiky("")).toBe("");
  });
});

describe("hledac", () => {
  it("bez háčků, po slovech a v libovolném pořadí přes víc polí", () => {
    expect(hledac("vymena 13")("Výměna displeje", "iPhone 13")).toBe(true);
    expect(hledac("displej iphone")("iPhone 13 displej")).toBe(true);
    expect(hledac("displej 14")("iPhone 13 displej")).toBe(false);
    expect(hledac("ABC-1")("Baterie", null, "abc-12")).toBe(true);
  });
  it("prázdný dotaz odpovídá všemu", () => expect(hledac("  ")("cokoli")).toBe(true));
});

describe("vzorHledani", () => {
  it("najde jméno s diakritikou i bez ní, oběma směry", () => {
    expect(najde("dvorak", "Petr Dvořák")).toBe(true);
    expect(najde("Dvořák", "petr dvorak")).toBe(true);
    expect(najde("kralik ", "Ľubomír KRÁLIK")).toBe(true);
    expect(najde("lubomir", "Ľubomír Králik")).toBe(true);
    expect(najde("muller", "Müller")).toBe(true);
    expect(najde("novak", "Nováček")).toBe(false);
  });
  it("e-mail a telefon najde celé", () => {
    expect(najde("jan.ukazka+x@example.com", "jan.ukazka+x@example.com")).toBe(true);
    expect(najde("+420 777", "+420 777 123 456")).toBe(true);
  });
  it("znaky výrazu or(…) a regexu se do vzoru nedostanou", () => {
    const v = vzorHledani('a),b.eq.1("\\*%[x]{2}^$|?+');
    expect(v).not.toMatch(/[()",\\*%{}^$|?+]/);
    expect(() => new RegExp(v)).not.toThrow();
  });
  it("podmínky jsou v uvozovkách", () => {
    expect(podminkyHledani(["name", "company"], "ab")).toEqual(['name.imatch."[aáäąâà]b"', 'company.imatch."[aáäąâà]b"']);
  });
  it("víc slov nemusí být za sebou, čísla drží pohromadě", () => {
    expect(podminkyHledani(["name"], "x k")).toEqual(['and(name.imatch."x",name.imatch."k")']);
    expect(podminkyHledani(["phone"], "777 12")).toEqual(['phone.imatch."777 12"']);
  });
});
