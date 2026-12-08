import { describe, expect, it } from "vitest";
import index from "../../web/napoveda/index.json";
import {
  citovaneZdroje,
  DOTAZ_NEUKLADAN,
  MAX_ZDROJU,
  ocistiOsobniUdaje,
  pripravZdroje,
  PRAVIDLA_ZNALOSTI,
  zdrojeText,
} from "../../supabase/functions/_shared/napovedaZnalosti";
import { zdrojeKDotazu } from "./napovedaZdroje";

describe("znalostní báze agenta – osobní údaje", () => {
  it("z dotazu zmizí telefon, e-mail, IMEI, sériové číslo i číslo zakázky", () => {
    const t = ocistiOsobniUdaje(
      "Zákazník +420 777 123 456, jan.novak@example.cz, IMEI 35-123456-789012-3, SN F17XK2ABC9, zakázka SRV000123 a 777123456",
    );
    expect(t).not.toMatch(/777|novak|123456|F17XK2ABC9|SRV000123/);
    expect(t).toContain("[telefon]");
    expect(t).toContain("[e-mail]");
    expect(t).toContain("[číslo zakázky]");
  });

  it("běžný dotaz zůstane beze změny", () => {
    const q = "Jak poslat zákazníkovi SMS, že je iPhone 13 hotový?";
    expect(ocistiOsobniUdaje(q)).toBe(q);
  });

  it("text dotazu se neukládá", () => {
    expect(DOTAZ_NEUKLADAN).toBe("[neukládá se]");
  });
});

describe("znalostní báze agenta – zdroje", () => {
  it("přijme jen veřejné články nápovědy, omezí počet a délku", () => {
    const z = pripravZdroje([
      { nazev: "SMS", url: "/napoveda/sms", kotva: "souhlas", text: "Text ".repeat(1000) },
      { nazev: "Cizí", url: "https://example.com/x", text: "x" },
      { nazev: "Skript", url: "/napoveda/<script>", text: "x" },
      ...Array.from({ length: 10 }, (_, i) => ({ nazev: `A${i}`, url: `/napoveda/a${i}`, text: "t" })),
    ]);
    expect(z).toHaveLength(MAX_ZDROJU);
    expect(z[0].url).toBe("https://appjobi.com/napoveda/sms#souhlas");
    expect(z[0].text.length).toBeLessThanOrEqual(1500);
    expect(z.every((x) => x.url.startsWith("https://appjobi.com/napoveda/"))).toBe(true);
    expect(pripravZdroje("nic")).toEqual([]);
  });

  it("zdroje jsou očíslované a citace se dohledají", () => {
    const z = pripravZdroje([{ nazev: "SMS zákazníkům", url: "/napoveda/sms", text: "SMS jde jen se souhlasem." }, { nazev: "Faktury", url: "/napoveda/faktury", text: "Faktura ze zakázky." }]);
    expect(zdrojeText(z)).toContain("[1] SMS zákazníkům (https://appjobi.com/napoveda/sms)");
    expect(citovaneZdroje("Potřebujete souhlas [1].", z)).toEqual([{ cislo: 1, nazev: "SMS zákazníkům", url: "https://appjobi.com/napoveda/sms" }]);
    expect(zdrojeText([])).toContain("nenašel");
  });

  it("pravidla: jen ze zdrojů, citace, bez osobních údajů, servisy a opravny", () => {
    expect(PRAVIDLA_ZNALOSTI).toContain("JEN z očíslovaných zdrojů");
    expect(PRAVIDLA_ZNALOSTI).toContain("servisy a opravny");
    expect(PRAVIDLA_ZNALOSTI).toMatch(/Nežádej ani neopakuj osobní údaje/);
  });

  it("klient vybere k dotazu úseky skutečných článků", () => {
    const z = zdrojeKDotazu(index as never, "jak poslat sms zákazníkovi");
    expect(z.length).toBeGreaterThan(0);
    expect(z.length).toBeLessThanOrEqual(MAX_ZDROJU);
    expect(z.map((x) => x.url)).toContain("/napoveda/sms");
    expect(pripravZdroje(z).length).toBe(z.length);
  });
});
