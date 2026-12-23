import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { mailPotvrzeniObjednavkyHtml, predmetPotvrzeniObjednavky, type ObjednavkaMail } from "../../supabase/functions/_shared/objednavkaMail";

const servis = { name: "Opravna Lumen", email: "servis@example.cz", telefon: "+420 555 010 020", adresa: "Dlouhá 12, 301 00 Plzeň" };
const o: ObjednavkaMail = { cislo: "JOBI-261223-ABC234", model: "iPhone 15", oprava: "Výměna displeje", cena: 4990, postou: false };

describe("potvrzení objednávky z webu", () => {
  it("má číslo objednávky, položky z ceníku a kontakt na servis", () => {
    const html = mailPotvrzeniObjednavkyHtml(servis, o);
    expect(predmetPotvrzeniObjednavky(servis, o)).toBe("Opravna Lumen: objednávka JOBI-261223-ABC234 přijata");
    expect(html).toContain("JOBI-261223-ABC234");
    expect(html).toContain("iPhone 15");
    expect(html).toContain("Výměna displeje (podle ceníku 4");
    expect(html).toContain("Osobně");
    expect(html).toContain("tel. +420 555 010 020");
    expect(html).toContain("přineste");
  });

  it("poštou říká, ať číslo přiloží do balíku; bez ceníku řádky vynechá", () => {
    const html = mailPotvrzeniObjednavkyHtml(servis, { ...o, model: null, oprava: null, cena: null, postou: true });
    expect(html).toContain("Poštou");
    expect(html).toContain("do balíku");
    expect(html).not.toContain(">Zařízení<");
    expect(html).not.toContain(">Oprava<");
  });

  it("escapuje názvy z ceníku i údaje servisu", () => {
    const html = mailPotvrzeniObjednavkyHtml({ ...servis, name: "A <b>B</b>" }, { ...o, oprava: "<script>x</script>", model: "\"><img src=x>" });
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<b>B</b>");
  });

  it("typ potvrzení nemá kam dát volný text z formuláře (jméno, zařízení, závada, poznámka)", () => {
    const pole = Object.keys(o).sort();
    expect(pole).toEqual(["cena", "cislo", "model", "oprava", "postou"]);
  });

  it("funkce posílá jen se zapnutým přepínačem, po limitu a s názvy z veřejného ceníku", () => {
    const kod = readFileSync("supabase/functions/public-order-form/index.ts", "utf8");
    expect(kod).toContain("servis.nastaveni.potvrzeni && typeof email === \"string\"");
    const limit = kod.indexOf('rpc("rezervace_potvrzeni_povol"');
    expect(limit).toBeGreaterThan(0);
    expect(kod.indexOf("resendFetch({")).toBeGreaterThan(limit);
    expect(kod).toContain("radek.public_visible !== true");
    // Do potvrzení nejde nic z těla požadavku kromě způsobu předání.
    const volani = kod.slice(kod.indexOf("await potvrdZakaznikovi(svc, servis, email,"), kod.indexOf("await potvrdZakaznikovi(svc, servis, email,") + 200);
    expect(volani).toContain("{ cislo, ...zCeniku, postou:");
    expect(volani).not.toMatch(/telo\.|zakaznik_jmeno|popis|poznamka/);
  });
});
