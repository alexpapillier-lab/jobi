import { describe, expect, it } from "vitest";
import { mailPozvankyDoAdminu, nazvyPravomoci, odkazNaPozvankuDoAdminu } from "../../supabase/functions/_shared/adminMail.ts";

describe("pozvánka do Jobi adminu (e-mail)", () => {
  const kod = "a".repeat(64);
  const mail = mailPozvankyDoAdminu({ kod, pravomoci: ["servisy", "kontakty", "obchod"], platiDo: "2026-12-30T10:00:00Z" });

  it("odkaz vede do adminu a kód je za # (neposílá se serveru)", () => {
    const odkaz = odkazNaPozvankuDoAdminu(kod);
    expect(odkaz).toBe(`https://appjobi.com/servisadmin/#/pozvanka/${kod}`);
    expect(new URL(odkaz).search).toBe("");
    expect(mail.text).toContain(odkaz);
    expect(mail.html).toContain(odkaz);
  });

  it("vyjmenuje pravomoci česky a datum platnosti", () => {
    expect(mail.text).toContain("– Vidět servisy a jejich stav");
    expect(mail.text).toContain("– Vidět kontakty servisů");
    expect(mail.text).not.toContain("Vidět tarify a tržby");
    expect(mail.text).toContain("30. 12. 2026");
    expect(mail.predmet).toBe("Pozvánka do správy jobi");
  });

  it("opakované pozvání má jiný předmět", () => {
    expect(mailPozvankyDoAdminu({ kod, pravomoci: ["servisy"], platiDo: new Date(), znovu: true }).predmet).toBe("Připomínka: pozvánka do správy jobi");
  });

  it("neznámou pravomoc do e-mailu nepustí (ani jako HTML)", () => {
    expect(nazvyPravomoci(["servisy", "<script>", "provoz"])).toEqual(["Vidět servisy a jejich stav"]);
    const m = mailPozvankyDoAdminu({ kod, pravomoci: ["<b>x</b>"], platiDo: new Date() });
    expect(m.html).not.toContain("<b>x</b>");
  });
});
