import { describe, expect, it } from "vitest";
import { detailNaroku, narokOdmitnut } from "../../supabase/functions/_shared/adminPravomoci.ts";
import { mailOvereniPozvanky, mailPozvankyDoAdminu, nazvyPravomoci, odkazNaPozvankuDoAdminu } from "../../supabase/functions/_shared/adminMail.ts";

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

  it("pozvánka říká o ověřovacím kódu a dvoufázovém ověření", () => {
    expect(mail.text).toContain("ověřovací kód");
    expect(mail.text).toContain("dvoufázové ověření");
  });

  it("e-mail s ověřovacím kódem: kód, platnost a varování; žádný odkaz", () => {
    const m = mailOvereniPozvanky({ overeni: "012345", platiMinut: 15 });
    expect(m.predmet).toBe("Ověřovací kód pro správu jobi");
    expect(m.text).toContain("\n012345\n");
    expect(m.text).toContain("15 minut");
    expect(m.html).toContain("012345");
    expect(m.text).toContain("nikomu nesdělujte");
    expect(m.text).not.toContain("http");
  });
});

describe("změna nároku pozvaným (entitlements-manage)", () => {
  it("vlastník smí vše", () => {
    expect(narokOdmitnut({ vlastnik: true, modul: "access", clenServisu: true })).toBeNull();
  });
  it("pozvaný nemění přístup do aplikace ani nároky vlastního servisu", () => {
    expect(narokOdmitnut({ vlastnik: false, modul: "access", clenServisu: false })).toContain("jen vlastník");
    expect(narokOdmitnut({ vlastnik: false, modul: "sms", clenServisu: true })).toContain("jste členem");
    expect(narokOdmitnut({ vlastnik: false, modul: "sms", clenServisu: false })).toBeNull();
  });
  it("do záznamu jde platnost a počet, před změnou i po ní", () => {
    expect(detailNaroku("pobocky", { platnost: "2027-03-01", kvota: 5 }, { active: true, valid_until: null, quota: 2 }))
      .toEqual({ modul: "pobocky", platnost: "2027-03-01", kvota: 5, puvodni: { aktivni: true, platnost: null, kvota: 2 } });
    expect(detailNaroku("sms", null, null)).toEqual({ modul: "sms", puvodni: null });
  });
});
