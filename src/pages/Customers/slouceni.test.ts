import { describe, expect, it } from "vitest";
import type { CustomerRecord } from "./CustomerList";
import {
  druhyTelefon, exportUplny, jeBarvaStitku, jePresun, nazevStitku, nicKPresunu, popisPresunu, prohozeneVolby, radkySlouceni, sestavCsv,
  seraditStitky, stitekExistuje, volbyProServer, vyslednaHodnota, type RadekExportu,
} from "./slouceni";
import { bunkaCsv } from "../../lib/csv";

const k = (o: Partial<CustomerRecord>): CustomerRecord => ({
  id: "x", name: "", ticketIds: [], createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z", ...o,
});

const exportRadek = (o: Partial<RadekExportu>): RadekExportu => ({
  id: "a", jmeno: "Testovací Zákazník", telefon: null, email: null, firma: null, ico: null, dic: null, ulice: null,
  mesto: null, psc: null, zeme: null, poznamka: null, informace: null, stitky: null, pocet_zakazek: 0,
  posledni_zakazka: null, zalozeno: "2026-03-04T10:00:00Z", celkem: 1, ...o,
});

describe("štítky", () => {
  it("název: mezery se slijí, max 40 znaků, prázdný = null", () => {
    expect(nazevStitku("  Stálý   zákazník ")).toBe("Stálý zákazník");
    expect(nazevStitku("   ")).toBeNull();
    expect(nazevStitku("x".repeat(60))).toHaveLength(40);
  });
  it("stejný název bez ohledu na velikost písmen = existuje", () => {
    const s = [{ id: "1", name: "VIP", color: "zluta" as const }];
    expect(stitekExistuje(s, " vip")?.id).toBe("1");
    expect(stitekExistuje(s, "Firma")).toBeNull();
  });
  it("barvy jen ze seznamu, řazení česky", () => {
    expect(jeBarvaStitku("modra")).toBe(true);
    expect(jeBarvaStitku("neonova")).toBe(false);
    expect(seraditStitky([{ name: "Čekat" }, { name: "Dluží" }, { name: "Auto" }]).map((s) => s.name)).toEqual(["Auto", "Čekat", "Dluží"]);
  });
});

describe("sloučení – pole", () => {
  const cil = k({ id: "c", name: "Jan Testovací", phone: "+420 700 000 001", info: "VIP" });
  const zdroj = k({ id: "z", name: "J. Testovací", phone: "+420 700 000 002", email: "jan@example.com", addressCity: "Plzeň", info: "Volat odpoledne" });
  const radky = radkySlouceni(cil, zdroj);

  it("prázdná pole vynechá, rozdílná nabídne k volbě, jednostranná převezme", () => {
    expect(radky.map((r) => r.pole)).toEqual(["name", "phone", "email", "adresa", "note"]);
    expect(radky.find((r) => r.pole === "name")).toMatchObject({ volba: true, vychozi: "cil" });
    expect(radky.find((r) => r.pole === "email")).toMatchObject({ volba: false, vychozi: "zdroj", cil: "" });
    expect(radky.find((r) => r.pole === "note")).toMatchObject({ volba: true, vychozi: "oba" });
  });

  it("stejná hodnota (jen jiná velikost písmen) není volba", () => {
    const r = radkySlouceni(k({ email: "A@example.com" }), k({ email: "a@example.com" }));
    expect(r[0]).toMatchObject({ pole: "email", volba: false, vychozi: "cil" });
  });

  it("volby pro server: rozhodnutá pole podle uživatele, ostatní odkud je hodnota", () => {
    expect(volbyProServer(radky, { name: "zdroj" })).toEqual({ name: "zdroj", phone: "cil", email: "zdroj", adresa: "zdroj", note: "oba" });
    expect(volbyProServer(radky, { note: "cil" }).note).toBe("cil");
  });

  it("výsledná hodnota a druhé číslo, které na kartě nezůstane", () => {
    const pozn = radky.find((r) => r.pole === "note")!;
    expect(vyslednaHodnota(pozn, "oba")).toBe("VIP\n\nVolat odpoledne");
    expect(druhyTelefon(radky, {})).toBe("+420 700 000 002");
    expect(druhyTelefon(radky, { phone: "zdroj" })).toBe("+420 700 000 001");
    expect(druhyTelefon(radkySlouceni(cil, k({ name: "X" })), {})).toBeNull();
  });
});

describe("sloučení – popis přesunu", () => {
  const nic = { zakazky: 0, faktury: 0, reklamace: 0, zadosti_o_recenzi: 0, historie: 0, stitky: 0 };
  it("skloňuje a spojí jen nenulové položky", () => {
    expect(popisPresunu({ ...nic, zakazky: 3, faktury: 1, historie: 5 })).toBe("3 zakázky, 1 faktura a 5 záznamů historie");
    expect(popisPresunu({ ...nic, zakazky: 1 })).toBe("1 zakázka");
    expect(popisPresunu(nic)).toMatch(/žádné zakázky/);
  });
  it("bez modulu Faktury se faktury nepíšou", () => {
    expect(popisPresunu({ ...nic, zakazky: 2, faktury: 4 }, false)).toBe("2 zakázky");
  });
  it("nic k přesunu (faktury se bez modulu nepočítají)", () => {
    expect(nicKPresunu(nic)).toBe(true);
    expect(nicKPresunu({ ...nic, historie: 1 })).toBe(false);
    expect(nicKPresunu({ ...nic, faktury: 2 }, false)).toBe(true);
  });
  it("odpověď serveru se ověří", () => {
    expect(jePresun({ ...nic })).toBe(true);
    expect(jePresun({ zakazky: 1 })).toBe(false);
    expect(jePresun(null)).toBe(false);
  });
});

describe("export CSV", () => {
  it("buňky: středník a uvozovky, vzorec se zneškodní, telefon ne", () => {
    expect(bunkaCsv("a;b")).toBe('"a;b"');
    expect(bunkaCsv('řekl "ano"')).toBe('"řekl ""ano"""');
    expect(bunkaCsv("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(bunkaCsv("-1+2")).toBe("'-1+2");
    expect(bunkaCsv("+cmd")).toBe("'+cmd");
    expect(bunkaCsv("+420 700 000 001")).toBe("+420 700 000 001");
    expect(bunkaCsv("@SUM")).toBe("'@SUM");
  });

  it("soubor s BOM, hlavičkou a datem bez času", () => {
    const csv = sestavCsv([exportRadek({ telefon: "+420 700 000 001", stitky: "VIP, Firma", pocet_zakazek: 3, posledni_zakazka: "2026-11-30T08:00:00Z" })]);
    expect(csv.startsWith("﻿Jméno;Telefon;E-mail")).toBe(true);
    const [, radek] = csv.slice(1).split("\r\n");
    expect(radek).toBe("Testovací Zákazník;+420 700 000 001;;;;;;;;;;VIP, Firma;3;2026-11-30;2026-03-04");
  });

  it("neúplný export se pozná (méně řádků než celkem, zdvojené id)", () => {
    expect(exportUplny([])).toBe(true);
    expect(exportUplny([exportRadek({ celkem: 1 })])).toBe(true);
    expect(exportUplny([exportRadek({ celkem: 2500 })])).toBe(false);
    expect(exportUplny([exportRadek({ id: "a", celkem: 2 }), exportRadek({ id: "a", celkem: 2 })])).toBe(false);
    expect(exportUplny([exportRadek({ celkem: "1" })])).toBe(true);
  });
});

describe("prohození karet", () => {
  it("vybraná hodnota zůstane, spojená poznámka taky", () => {
    expect(prohozeneVolby({ name: "zdroj", email: "cil", note: "oba" })).toEqual({ name: "cil", email: "zdroj", note: "oba" });
  });
});
