import { describe, expect, it } from "vitest";
import { detailNaroku, kvotaOdmitnuta, narokOdmitnut } from "../../supabase/functions/_shared/adminPravomoci.ts";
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

describe("pozvaný nesnižuje počty (členové, pobočky, SMS)", () => {
  const ted = new Date("2026-12-23T10:00:00Z");
  const z = { vlastnik: false, kvotovy: true, akce: "grant" as const, nova: null as number | null, novaPlatnost: null as string | null, puvodni: null as Parameters<typeof kvotaOdmitnuta>[0]["puvodni"], vyuziti: null as number | null, ted };
  it("vlastník a moduly bez počtu: bez omezení", () => {
    expect(kvotaOdmitnuta({ ...z, vlastnik: true, akce: "revoke" })).toBeNull();
    expect(kvotaOdmitnuta({ ...z, kvotovy: false, akce: "revoke" })).toBeNull();
  });
  it("zamknutí servisu snížením počtu členů neprojde", () => {
    // Servis má 5 členů a limit 5 → pozvaný pošle quota 1.
    expect(kvotaOdmitnuta({ ...z, nova: 1, puvodni: { active: true, quota: 5 }, vyuziti: 5 })).toContain("jen vlastník");
    // Z „bez omezení“ na číslo je taky snížení.
    expect(kvotaOdmitnuta({ ...z, nova: 50, puvodni: { active: true, quota: null }, vyuziti: 5 })).toContain("jen vlastník");
    // Bez dosavadního nároku: pod současné využití ne.
    expect(kvotaOdmitnuta({ ...z, nova: 3, puvodni: null, vyuziti: 5 })).toContain("využívá 5");
    expect(kvotaOdmitnuta({ ...z, nova: 3, puvodni: { active: false, quota: 9 }, vyuziti: 5 })).toContain("využívá 5");
  });
  it("zrušení a zkrácení platnosti taky ne", () => {
    expect(kvotaOdmitnuta({ ...z, akce: "revoke" })).toContain("jen vlastník");
    expect(kvotaOdmitnuta({ ...z, nova: 5, novaPlatnost: "2027-01-01", puvodni: { active: true, quota: 5, valid_until: null }, vyuziti: 2 })).toContain("jen vlastník");
    expect(kvotaOdmitnuta({ ...z, nova: 5, novaPlatnost: "2027-01-01", puvodni: { active: true, quota: 5, valid_until: "2027-06-01" }, vyuziti: 2 })).toContain("jen vlastník");
    expect(kvotaOdmitnuta({ ...z, nova: 5, novaPlatnost: "nesmysl", puvodni: { active: true, quota: 5, valid_until: "2027-06-01" }, vyuziti: 2 })).toContain("jen vlastník");
  });
  it("zvýšení, prodloužení a stejná hodnota projdou", () => {
    expect(kvotaOdmitnuta({ ...z, nova: 8, puvodni: { active: true, quota: 5 }, vyuziti: 5 })).toBeNull();
    expect(kvotaOdmitnuta({ ...z, nova: 5, puvodni: { active: true, quota: 5 }, vyuziti: 5 })).toBeNull();
    expect(kvotaOdmitnuta({ ...z, nova: null, puvodni: { active: true, quota: 5 }, vyuziti: 5 })).toBeNull();
    expect(kvotaOdmitnuta({ ...z, nova: 5, novaPlatnost: "2027-09-01", puvodni: { active: true, quota: 5, valid_until: "2027-06-01" }, vyuziti: 2 })).toBeNull();
    expect(kvotaOdmitnuta({ ...z, nova: 5, novaPlatnost: null, puvodni: { active: true, quota: 5, valid_until: "2027-06-01" }, vyuziti: 2 })).toBeNull();
    // Vypršelý nárok se nepočítá jako platný – rozhoduje jen využití.
    expect(kvotaOdmitnuta({ ...z, nova: 6, puvodni: { active: true, quota: 9, valid_until: "2026-01-01" }, vyuziti: 5 })).toBeNull();
  });
});
