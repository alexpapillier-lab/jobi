import { describe, expect, it } from "vitest";
import type { Zasilka } from "./zasilky";
import {
  chybiPriPrevzeti, filtrujZasilky, najdiPodleKodu, odkazSledovani, prubehPrevzeti,
  skupinyZasilek, smerZasilky, trasyZasilek, ukolyZasilek, type InfoZakazky,
  DOPRAVCI,
  nazevDopravce,
} from "./zasilkyPrehled";
import { textPrepravy } from "./prepravaDpd";
import { predaniText } from "../../supabase/functions/_shared/dpd";
import { predaniTextPpl } from "../../supabase/functions/_shared/ppl";
import { nastavSlovnikProTest } from "../i18n/preklad";
import en from "../i18n/en.json";

const A = "pob-a";
const B = "pob-b";
const C = "pob-c";

let n = 0;
function zasilka(p: Partial<Zasilka> & { prevzate?: boolean[] } = {}): Zasilka {
  n += 1;
  const { prevzate = [], ...rest } = p;
  return {
    id: `z${n}`, serviceId: "s", cislo: n, fromBranchId: A, toBranchId: B, status: "draft",
    carrier: "", trackingNumber: "", note: "", createdBy: null, createdAt: "2026-12-01T10:00:00Z",
    sentBy: null, sentAt: null, receivedBy: null, receivedAt: null, cancelledAt: null, cancelledBy: null,
    polozky: prevzate.map((ok, i) => ({
      id: `p${n}-${i}`, shipmentId: `z${n}`, ticketId: `t${n}-${i}`, addedAt: "2026-12-01T10:00:00Z",
      addedBy: null, receivedAt: ok ? "2026-12-02T10:00:00Z" : null, receivedBy: null, note: "",
    })),
    ...rest,
  };
}

const nazev = (id: string) => ({ [A]: "Praha", [B]: "Brno", [C]: "Ostrava" })[id] ?? id;
const zadnaZakazka = () => undefined;

describe("odkazSledovani", () => {
  it("zná běžné dopravce a ignoruje mezery a diakritiku", () => {
    expect(odkazSledovani("PPL", "409 000 001")).toBe("https://www.ppl.cz/vyhledat-zasilku?shipmentId=409000001");
    expect(odkazSledovani("zasilkovna", "Z 123 456")).toBe("https://tracking.packeta.com/cs/?id=123456");
    expect(odkazSledovani("Česká pošta", "RR123CZ")).toContain("postaonline.cz");
    expect(odkazSledovani("DPD", "1234")).toContain("tracking.dpd.de");
    expect(odkazSledovani("GLS", "1234")).toContain("gls-group.com");
  });
  it("bez čísla nebo u neznámého dopravce nic", () => {
    expect(odkazSledovani("PPL", "  ")).toBeNull();
    expect(odkazSledovani("Vlastní svoz", "123")).toBeNull();
  });
});

describe("směr a převzetí", () => {
  it("směr podle vybrané pobočky", () => {
    const z = zasilka();
    expect(smerZasilky(z, null)).toBeNull();
    expect(smerZasilky(z, B)).toBe("k_nam");
    expect(smerZasilky(z, A)).toBe("od_nas");
    expect(smerZasilky(z, C)).toBe("jinde");
  });
  it("chybí jen u odeslané a částečně převzaté", () => {
    const castecne = zasilka({ status: "sent", prevzate: [true, false] });
    expect(prubehPrevzeti(castecne)).toEqual({ prevzato: 1, celkem: 2 });
    expect(chybiPriPrevzeti(castecne)).toBe(true);
    expect(chybiPriPrevzeti(zasilka({ status: "sent", prevzate: [false, false] }))).toBe(false);
    expect(chybiPriPrevzeti(zasilka({ status: "received", prevzate: [true, false] }))).toBe(false);
  });
});

describe("filtry, skupiny a dlaždice", () => {
  const koncept = zasilka({ status: "draft", fromBranchId: B, toBranchId: A });
  const kNam = zasilka({ status: "sent", trackingNumber: "40 900", carrier: "PPL", prevzate: [true, false] });
  const odNas = zasilka({ status: "sent", fromBranchId: B, toBranchId: C });
  const jinde = zasilka({ status: "sent", fromBranchId: A, toBranchId: C });
  const prevzata = zasilka({ status: "received" });
  const vse = [koncept, kNam, odNas, jinde, prevzata];
  const f = { stav: "aktivni" as const, smer: "vse" as const, trasa: "", dotaz: "", mojePobocka: B };

  it("aktivní = koncepty a na cestě; směr a trasa zužují", () => {
    expect(filtrujZasilky(vse, f, zadnaZakazka, nazev)).toEqual([koncept, kNam, odNas, jinde]);
    expect(filtrujZasilky(vse, { ...f, smer: "k_nam" }, zadnaZakazka, nazev)).toEqual([kNam]);
    expect(filtrujZasilky(vse, { ...f, trasa: `${A}>${C}` }, zadnaZakazka, nazev)).toEqual([jinde]);
    expect(filtrujZasilky(vse, { ...f, stav: "received" }, zadnaZakazka, nazev)).toEqual([prevzata]);
  });

  it("hledá podle čísla zásilky, sledovacího čísla, pobočky i zakázky", () => {
    const info: Record<string, InfoZakazky> = { [kNam.polozky[0].ticketId]: { code: "J-77", title: "iPhone", customerName: "Testovací Zákazník", serial: "" } };
    const hledej = (dotaz: string) => filtrujZasilky(vse, { ...f, dotaz }, (id) => info[id], nazev);
    expect(hledej(`Z-${String(kNam.cislo).padStart(4, "0")}`)).toEqual([kNam]);
    expect(hledej("40900")).toEqual([kNam]);
    expect(hledej("ostrava")).toEqual([odNas, jinde]);
    expect(hledej("zakaznik")).toEqual([kNam]);
  });

  it("skupiny s vybranou pobočkou začínají tím, co jede k nám", () => {
    expect(skupinyZasilek(vse, B).map((g) => g.klic)).toEqual(["k_nam", "od_nas", "koncepty", "na_ceste_jinde", "prevzate"]);
    expect(skupinyZasilek(vse, null).map((g) => g.klic)).toEqual(["na_ceste", "koncepty", "prevzate"]);
  });

  it("dlaždice počítají jen naši pobočku, bez ní všechno", () => {
    expect(ukolyZasilek(vse, B)).toEqual({ kPrevzeti: 1, koncepty: 1, chybi: 1 });
    expect(ukolyZasilek(vse, null)).toEqual({ kPrevzeti: 3, koncepty: 1, chybi: 1 });
  });

  it("trasy bez duplicit", () => {
    expect(trasyZasilek([kNam, prevzata, jinde])).toEqual([`${A}>${B}`, `${A}>${C}`]);
  });
});

describe("najdiPodleKodu", () => {
  const zakazky = [
    { id: 1, code: "J-0101", serial: "" },
    { id: 2, code: "J-0102", serial: "3567 8901" },
    { id: 3, code: "35678901", serial: "" },
  ];
  it("přesné číslo zakázky bez ohledu na velikost písmen a mezery", () => {
    expect(najdiPodleKodu(" j-0101 ", zakazky)?.id).toBe(1);
  });
  it("číslo zakázky má přednost před sériovým číslem", () => {
    expect(najdiPodleKodu("35678901", zakazky)?.id).toBe(3);
    expect(najdiPodleKodu("35678901", zakazky.slice(0, 2))?.id).toBe(2);
  });
  it("nic nenajde u prázdného a neznámého kódu", () => {
    expect(najdiPodleKodu("", zakazky)).toBeNull();
    expect(najdiPodleKodu("J-01", zakazky)).toBeNull();
  });
});

describe("překlad zásilek", () => {
  it("uložený dopravce zůstává česky, na obrazovce se překládá jen „Vlastní svoz“", () => {
    expect(DOPRAVCI).toContain("Vlastní svoz");
    expect(nazevDopravce("Vlastní svoz")).toBe("Vlastní svoz");
    nastavSlovnikProTest(en);
    try {
      expect(nazevDopravce("vlastní svoz")).toBe("Own collection");
      expect(nazevDopravce("Česká pošta")).toBe("Česká pošta");
      expect(nazevDopravce("Můj kurýr")).toBe("Můj kurýr");
    } finally {
      nastavSlovnikProTest(null);
    }
  });
  it("pokyn k předání z naší funkce se přeloží, událost dopravce zůstane, jak přišla", () => {
    nastavSlovnikProTest(en);
    try {
      const pokyny = [predaniText("standard_shop", "label"), predaniText("standard", "label"), predaniText("standard", "courier"), predaniText("return", "label"), predaniText("collection", "courier"), predaniTextPpl(true), predaniTextPpl(false)];
      for (const p of pokyny) expect(textPrepravy(p)).not.toBe(p);
      expect(textPrepravy("Zásilka je v depu Brno")).toBe("Zásilka je v depu Brno");
    } finally {
      nastavSlovnikProTest(null);
    }
  });
});
