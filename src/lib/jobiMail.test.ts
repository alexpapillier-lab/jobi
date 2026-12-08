import { describe, it, expect } from "vitest";
import { mailPozvanky, mailObnovyHesla, odkazNaRegistraciSPozvankou, LOGO_URL } from "../../supabase/functions/_shared/jobiMail";
import { kodPozvankyZAdresy } from "./registraceZOdkazu";

describe("e-mail s pozvánkou do servisu", () => {
  const KOD = "AbCd-1234_xyzXYZAbCd-1234_xyzXYZ";

  it("novému člověku dá tlačítko na registraci s vyplněným kódem i kód na opsání", () => {
    const m = mailPozvanky("Servis Novák", KOD, false);
    expect(m.predmet).toBe("Pozvánka do servisu Servis Novák");
    expect(m.html).toContain(`href="https://appjobi.com/servis/?registrace=1&amp;pozvanka=${KOD}"`);
    expect(m.html).toContain(KOD);
    expect(m.text).toContain(odkazNaRegistraciSPozvankou(KOD));
  });

  it("odkaz z e-mailu aplikace přečte zpět na stejný kód", () => {
    const search = new URL(odkazNaRegistraciSPozvankou(KOD)).search;
    expect(kodPozvankyZAdresy(search)).toBe(KOD);
  });

  it("kdo už účet má, dostane návod do Nastavení a žádné tlačítko na registraci", () => {
    const m = mailPozvanky("Servis Novák", KOD, true);
    expect(m.html).toContain("Nastavení → Moje aplikace → Můj účet");
    expect(m.html).not.toContain("registrace=1");
    expect(m.text).not.toContain("registrace=1");
  });

  it("název servisu se do HTML vkládá bezpečně", () => {
    const m = mailPozvanky('<img src=x onerror="alert(1)">', KOD, false);
    expect(m.html).not.toContain("<img src=x");
    expect(m.html).toContain("&lt;img src=x");
  });

  it("vyká a nepoužívá starý fialový vzhled ani obrázek vložený jako data:", () => {
    for (const m of [mailPozvanky("Servis Novák", KOD, false), mailPozvanky("Servis Novák", KOD, true), mailObnovyHesla("123456")]) {
      expect(m.html).not.toMatch(/#7c3aed|#c4b5fd|#faf5ff|data:image/i);
      expect(m.html).toContain(`src="${LOGO_URL}"`);
      expect(`${m.text} ${m.html}`).not.toMatch(/\bzadej\b|budeš|přidán\/a/);
    }
  });
});

describe("e-mail s kódem pro obnovu hesla", () => {
  it("nese kód, platnost a uklidnění pro toho, kdo o obnovu nežádal", () => {
    const m = mailObnovyHesla("839201");
    expect(m.predmet).toBe("Obnovení hesla – jobi");
    expect(m.html).toContain("839201");
    expect(m.text).toContain("839201");
    expect(m.html).toContain("Kód platí 1 hodinu.");
    expect(m.html).toContain("heslo zůstává stejné");
  });
});
