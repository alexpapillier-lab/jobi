import { describe, expect, it } from "vitest";
import { klicNahrady, moznostNahrady, odmitnutiNahrady, zadostONahradu } from "../../supabase/functions/_shared/smsNahrada";
import { rozborSms } from "../../supabase/functions/_shared/sms";

const ID = "b1000000-0000-4000-8000-0000000000d1";
const zadost = (z: object = {}) => zadostONahradu({ nahrada: { id: ID, cesta: "iphone", ...z } })!;

describe("co jde se SMS z iPhonu udělat", () => {
  it.each([
    ["failed", "iphone_offline", "jiste"], ["failed", "iphone_odpojen", "jiste"], ["failed", "iphone_odmitnuto", "jiste"],
    ["canceled", "iphone_stazeno", "jiste"], ["failed", "iphone_nejiste", "nejiste"], ["accepted", null, "fronta"],
    ["sent", null, null], ["queued", null, null], ["delivered", null, null], ["failed", "30003", null], ["failed", null, null], [null, null, null],
  ])("%s %s → %s", (status, kod, ceka) => expect(moznostNahrady(status, kod)).toBe(ceka));

  it("nejistá jen s výslovným potvrzením, čekající a odeslaná nikdy", () => {
    expect(odmitnutiNahrady(zadost(), "failed", "iphone_offline")).toBeNull();
    expect(odmitnutiNahrady(zadost(), "failed", "iphone_nejiste")?.code).toBe("nejiste_potvrdit");
    expect(odmitnutiNahrady(zadost({ potvrzeno: "ano" }), "failed", "iphone_nejiste")?.code).toBe("nejiste_potvrdit");
    expect(odmitnutiNahrady(zadost({ potvrzeno: true }), "failed", "iphone_nejiste")).toBeNull();
    expect(odmitnutiNahrady(zadost({ potvrzeno: true }), "accepted", null)?.code).toBe("ceka_ve_fronte");
    expect(odmitnutiNahrady(zadost({ potvrzeno: true }), "sent", null)?.code).toBe("neni_co_nahradit");
  });
});

describe("žádost", () => {
  it("běžná zpráva náhradu nemá a neplatná žádost se neplete s běžnou zprávou", () => {
    expect(zadostONahradu({ to: "x" })).toBeUndefined();
    for (const n of [{}, { id: "x", cesta: "jobi" }, { id: ID }, { id: ID, cesta: "twilio" }, "x"]) expect(zadostONahradu({ nahrada: n })).toBeNull();
  });
  it("obě cesty i velikost písmen v id mají stejný klíč rezervace", () => {
    expect(klicNahrady(zadost({ cesta: "jobi", id: ID.toUpperCase() }).id)).toBe(klicNahrady(zadost().id));
  });
});

it("znovu poslaný text nedostane podruhé podpis ani dovětek STOP", () => {
  for (const doplnky of [undefined, { podpisText: "S pozdravem Servis Novák, tel. 601 000 000" }]) {
    const puvodni = rozborSms("Příliš žluťoučký kůň", "Servis Novák", true, { doplnky, diakritika: true }).text;
    expect(rozborSms(puvodni, "Servis Novák", false, { doplnky, diakritika: true }).text).toBe(puvodni);
    const zJobi = rozborSms(puvodni, "Servis Novák", false, { doplnky });
    expect(zJobi).toMatchObject({ doplnenaIdentifikace: false, doplnenoOdhlaseni: false, gsm7: true });
  }
});
