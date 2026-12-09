import { describe, it, expect } from "vitest";
import { mailPozvanky, mailPrijetiPozvanky, mailObnovyHesla, odkazNaPozvanku, odkazNaRegistraciSPozvankou, LOGO_URL } from "../../supabase/functions/_shared/jobiMail";
import { kodPozvankyZAdresy } from "./registraceZOdkazu";

describe("e-mail s pozvánkou do servisu", () => {
  const KOD = "AbCd-1234_xyzXYZAbCd-1234_xyzXYZ";
  const zaklad = { servis: "Servis Novák", kod: KOD, role: "member", zve: "Petra", platiDo: "2026-12-23T10:00:00Z", uzMaUcet: false };

  it("řekne kdo zve, kam, s jakou rolí a do kdy", () => {
    const m = mailPozvanky(zaklad);
    expect(m.predmet).toBe("Pozvánka do servisu Servis Novák v jobi");
    for (const t of [m.text, m.html]) {
      expect(t).toContain("Petra");
      expect(t).toContain("Servis Novák");
      expect(t).toContain("Člen týmu");
      expect(t).toContain("23. 12. 2026");
    }
  });

  it("novému člověku dá jedno tlačítko na registraci, textový odkaz i kód na opsání", () => {
    const m = mailPozvanky(zaklad);
    const odkaz = `https://appjobi.com/servis/?registrace=1&amp;pozvanka=${KOD}`;
    expect(m.html.match(/display:inline-block;padding:14px/g)).toHaveLength(1);
    expect(m.html).toContain(`href="${odkaz}"`);
    expect(m.html).toContain("Tlačítko nefunguje?");
    expect(m.html).toContain(KOD);
    expect(m.text).toContain(odkazNaRegistraciSPozvankou(KOD));
    expect(m.html).toContain("Přijmout pozvánku a založit účet");
  });

  it("odkaz z e-mailu aplikace přečte zpět na stejný kód", () => {
    for (const reg of [true, false]) {
      const search = new URL(odkazNaPozvanku(KOD, reg)).search;
      expect(kodPozvankyZAdresy(search)).toBe(KOD);
    }
  });

  it("kdo už účet má, dostane odkaz na přihlášení (ne registraci) a kód jako zálohu", () => {
    const m = mailPozvanky({ ...zaklad, uzMaUcet: true });
    expect(m.html).toContain(`href="https://appjobi.com/servis/?pozvanka=${KOD}"`);
    expect(m.html).not.toContain("registrace=1");
    expect(m.text).not.toContain("registrace=1");
    expect(m.html).toContain("Nastavení → Moje aplikace → Můj účet");
    expect(m.html).toContain("Přijmout pozvánku");
  });

  it("„Poslat znovu“ má vlastní předmět, aby nevypadalo jako omyl", () => {
    const m = mailPozvanky({ ...zaklad, znovu: true });
    expect(m.predmet).toBe("Připomínka: pozvánka do servisu Servis Novák v jobi");
    expect(m.text).toContain("Posíláme pozvánku znovu");
  });

  it("pozvánka z podpory (bez zvoucího) a role administrátora", () => {
    const m = mailPozvanky({ ...zaklad, zve: null, role: "admin" });
    expect(m.text).toContain("Jste zváni");
    expect(m.text).toContain("Role: Administrátor");
    expect(m.text).not.toContain("Zve vás");
  });

  it("název servisu i jméno zvoucího se do HTML vkládají bezpečně", () => {
    const m = mailPozvanky({ ...zaklad, servis: '<img src=x onerror="alert(1)">', zve: "<b>x</b>" });
    expect(m.html).not.toContain("<img src=x");
    expect(m.html).not.toContain("<b>x</b>");
    expect(m.html).toContain("&lt;img src=x");
  });

  it("vyká a nepoužívá starý fialový vzhled ani obrázek vložený jako data:", () => {
    for (const m of [mailPozvanky(zaklad), mailPozvanky({ ...zaklad, uzMaUcet: true }), mailPrijetiPozvanky({ servis: "S", kdo: "a@b.cz", role: "member" }), mailObnovyHesla("123456")]) {
      expect(m.html).not.toMatch(/#7c3aed|#c4b5fd|#faf5ff|data:image/i);
      expect(m.html).toContain(`src="${LOGO_URL}"`);
      expect(`${m.text} ${m.html}`).not.toMatch(/\bzadej\b|budeš|přidán\/a|\(a\)/);
    }
  });
});

describe("e-mail zvoucímu o přijetí pozvánky", () => {
  it("řekne kdo, kam a s jakou rolí, a kde se upraví oprávnění", () => {
    const m = mailPrijetiPozvanky({ servis: "Servis Novák", kdo: "jan@firma.cz", role: "admin" });
    expect(m.predmet).toBe("Pozvánka přijata: jan@firma.cz je v týmu servisu Servis Novák");
    expect(m.text).toContain("jako administrátor");
    expect(m.text).toContain("Nastavení → Tým");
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
