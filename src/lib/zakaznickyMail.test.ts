import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { zakaznickyMailHtml } from "../../supabase/functions/_shared/zakaznickyMail";
import { mailZakaznikoviHtml } from "../../supabase/functions/_shared/bookingMail";
import { htmlOznameni } from "../../supabase/functions/_shared/rezervaceOznameni";
import { htmlPripominky } from "../../supabase/functions/_shared/rezervaceServis";
import { mailPotvrzeniObjednavkyHtml } from "../../supabase/functions/_shared/objednavkaMail";

const servis = { name: "Servis Na Rohu", email: "servis@example.cz", telefon: "+420 600 000 000", adresa: "Ukázková 12, Plzeň" };
const UTOK = `"><img src=x onerror=alert(1)><script>x</script>`;

describe("společná šablona e-mailu zákazníkovi", () => {
  it("má hlavičku se jménem servisu, nadpis, přehled, tlačítko a kontakt", () => {
    const html = zakaznickyMailHtml({
      servis,
      nadpis: "Rezervaci máme",
      odstavce: ["Dobrý den,"],
      radky: [["Termín", "úterý v 10:00"], ["Oprava", ""]],
      tlacitko: { text: "Změnit", odkaz: "https://appjobi.com/rezervace/?t=abc" },
      poznamka: "Proč to přišlo.",
    });
    expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(html.match(/Servis Na Rohu/g)?.length).toBe(2);
    expect(html).toContain("<h1");
    expect(html).toContain(">Termín<");
    expect(html).not.toContain(">Oprava<");
    expect(html).toContain('href="https://appjobi.com/rezervace/?t=abc"');
    expect(html).toContain("tel. +420 600 000 000 · Ukázková 12, Plzeň · servis@example.cz");
    expect(html).toContain("Proč to přišlo.");
  });

  it("escapuje každé pole, které dostane", () => {
    const html = zakaznickyMailHtml({
      servis: { name: UTOK, telefon: UTOK, adresa: UTOK, email: UTOK },
      nadpis: UTOK,
      odstavce: [UTOK],
      radky: [[UTOK, UTOK]],
      castka: { popisek: UTOK, hodnota: UTOK, pod: UTOK },
      tlacitko: { text: UTOK, odkaz: UTOK },
      zaver: [UTOK],
      poznamka: UTOK,
    });
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<script");
    expect(html).not.toContain('href=""');
  });

  it("drží se toho, co poštovní klienti snesou: žádný <style>, skript ani obrázek", () => {
    const html = zakaznickyMailHtml({ servis, nadpis: "x", radky: [["a", "b"]], tlacitko: { text: "t", odkaz: "https://appjobi.com/" } });
    expect(html).not.toMatch(/<style|<script|<img|<link|url\(/i);
    expect(html).toContain('bgcolor="#14171f"');
  });

  it("bez jména servisu nezůstane hlavička prázdná", () => {
    expect(zakaznickyMailHtml({ servis: { name: null }, nadpis: "x" })).toContain(">servis<");
  });

  it("všechny e-maily zákazníkovi kolem rezervace a objednávky jdou přes ni", () => {
    const r = { customer_name: "x", customer_phone: "1", customer_email: null, device_label: "d", repair_name: null, model_name: "iPhone 13", oprava_z_ceniku: false, price_estimate: null, preferred_at: "2026-12-29T10:00:00Z", note: null, odkaz_zmeny: "https://appjobi.com/rezervace/?t=abc" };
    const maily = [
      mailZakaznikoviHtml(servis, r),
      htmlOznameni("potvrzeno", servis, r, r.odkaz_zmeny),
      htmlOznameni("presunuto", servis, r, r.odkaz_zmeny),
      htmlOznameni("zruseno", servis, r, r.odkaz_zmeny),
      htmlPripominky(servis, { ...r, oprava_z_ceniku: false }, r.odkaz_zmeny),
      mailPotvrzeniObjednavkyHtml(servis, { cislo: "JOBI-1", model: null, oprava: null, cena: null, postou: false }),
    ];
    for (const html of maily) {
      expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
      expect(html).toContain("<h1");
      expect(html).toContain("Servis Na Rohu");
    }
    // Tlačítko jen tam, kde má zákazník co změnit: zrušená rezervace a objednávka ho nemají.
    expect(maily.map((h) => h.includes("Změnit nebo zrušit rezervaci"))).toEqual([true, true, true, false, true, false]);
  });

  it("šablony zákazníkovi si HTML neskládají samy", () => {
    for (const soubor of ["objednavkaMail.ts", "rezervaceOznameni.ts"]) {
      const zdroj = readFileSync(new URL(`../../supabase/functions/_shared/${soubor}`, import.meta.url), "utf-8");
      expect(zdroj, soubor).not.toMatch(/<table|<div|<p[ >]/);
    }
  });
});
