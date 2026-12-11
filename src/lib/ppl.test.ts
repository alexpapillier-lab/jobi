import { describe, expect, it } from "vitest";
import {
  adresaPobockyPpl,
  ascii,
  cestaStitku,
  idDavky,
  PPL_BASE,
  predaniTextPpl,
  referencePpl,
  stavZeSledovani,
  teloDavky,
  textChybyPpl,
  vysledekDavky,
} from "../../supabase/functions/_shared/ppl";
import { jdeZrusitPpl, jeZiva, stavPplText, vychoziDopravce } from "./prepravaPpl";

const praha = { name: "Hlavní pobočka", company_name: null, address_street: "Hlavní 1", address_city: "Praha 1", address_zip: "110 00", phone: "777 000 001", email: "praha@example.test" };
const brno = { name: "Brno", company_name: "Firma Beta s.r.o.", address_street: "Dlouhá 2", address_city: "Brno - Žabovřesky", address_zip: "60200", phone: "+420777000002" };

describe("ASCII pro PPL", () => {
  it("odstraní diakritiku a znaky mimo ASCII", () => {
    expect(ascii("Příliš žluťoučký kůň úpěl ďábelské ódy")).toBe("Prilis zlutoucky kun upel dabelske ody");
    expect(ascii("ŘEDITELSTVÍ – Žluté Pole")).toBe("REDITELSTVI - Zlute Pole");
    expect(ascii("„křehké“ ‚zboží‘")).toBe('"krehke" \'zbozi\'');
    expect(ascii("Łódź, Straße, Ærø")).toBe("Lodz, Strasse, AEro");
    expect(ascii("iPhone 📱 15")).toBe("iPhone 15");
    expect(ascii("  víc  mezer\n")).toBe("vic mezer");
    expect(ascii(null)).toBe("");
    expect(ascii(undefined)).toBe("");
  });

  it("výsledek je vždy tisknutelné ASCII", () => {
    const vstup = "Ąčęėįšųūž ÄÖÜäöüß ÀÉÎÕÛ ñ ç € ½ ™ 中文";
    expect(ascii(vstup)).toMatch(/^[\x20-\x7E]*$/);
  });
});

describe("adresy poboček pro PPL", () => {
  it("name = firma pobočky, name2 = servis, jinak pobočka; vše bez diakritiky", () => {
    expect(adresaPobockyPpl(brno, "Servis Alfa")).toEqual({
      name: "Firma Beta s.r.o.",
      name2: "Servis Alfa",
      street: "Dlouha 2",
      city: "Brno - Zabovresky",
      zipCode: "60200",
      country: "CZ",
      phone: "+420777000002",
    });
    expect(adresaPobockyPpl(praha, "Servis Ěšč")).toEqual({
      name: "Servis Esc",
      name2: "Hlavni pobocka",
      street: "Hlavni 1",
      city: "Praha 1",
      zipCode: "11000",
      country: "CZ",
      phone: "+420777000001",
      email: "praha@example.test",
    });
  });

  it("name2 se vynechá, když je stejné jako název", () => {
    const a = adresaPobockyPpl({ ...brno, company_name: null }, "");
    expect(a?.name).toBe("Brno");
    expect(a).not.toHaveProperty("name2");
  });

  it("chybějící údaje = null (zásilka by u PPL neprošla)", () => {
    expect(adresaPobockyPpl({ ...praha, address_street: "Bez čísla" }, "S")).toBeNull();
    expect(adresaPobockyPpl({ ...praha, address_zip: "1100" }, "S")).toBeNull();
    expect(adresaPobockyPpl({ ...praha, phone: "" }, "S")).toBeNull();
    expect(adresaPobockyPpl({ ...praha, address_city: "" }, "S")).toBeNull();
  });

  it("e-mail s diakritikou se neposílá, dlouhý název se zkrátí", () => {
    expect(adresaPobockyPpl({ ...praha, email: "pražák@example.test" }, "S")).not.toHaveProperty("email");
    expect(adresaPobockyPpl(praha, "X".repeat(80))?.name).toHaveLength(50);
  });
});

describe("dávka zásilek", () => {
  const odesilatel = adresaPobockyPpl(praha, "Servis")!;
  const prijemce = adresaPobockyPpl(brno, "Servis")!;

  it("tělo: produkt, štítek A4 jako celek, poznámka bez diakritiky", () => {
    const t = teloDavky({ reference: "JOBI-Z0007-X", produkt: "PRIV", baliku: 1, poznamka: "Křehké – 2 krabice", odesilatel, prijemce });
    expect(t.labelSettings).toEqual({ format: "Pdf", completeLabelSettings: { isCompleteLabelRequested: true, pageSize: "A4", position: 1 } });
    expect(t.shipments).toHaveLength(1);
    expect(t.shipments[0]).toMatchObject({ referenceId: "JOBI-Z0007-X", productType: "PRIV", note: "Krehke - 2 krabice", sender: odesilatel, recipient: prijemce });
    expect(t.shipments[0]).not.toHaveProperty("shipmentSet");
    expect(JSON.stringify(t)).toMatch(/^[\x20-\x7E]*$/);
  });

  it("víc balíků = shipmentSet, počet omezený 1–20, prázdná poznámka se vynechá", () => {
    expect(teloDavky({ reference: "R", produkt: "BUSS", baliku: 3, odesilatel, prijemce }).shipments[0]).toMatchObject({ shipmentSet: { numberOfShipments: 3 } });
    expect(teloDavky({ reference: "R", produkt: "PRIV", baliku: 99, odesilatel, prijemce }).shipments[0]).toMatchObject({ shipmentSet: { numberOfShipments: 20 } });
    const jeden = teloDavky({ reference: "R", produkt: "PRIV", baliku: 0, poznamka: "  ", odesilatel, prijemce }).shipments[0];
    expect(jeden).not.toHaveProperty("shipmentSet");
    expect(jeden).not.toHaveProperty("note");
  });

  it("reference je ASCII a obsahuje číslo zásilky", () => {
    const r = referencePpl(7, new Date("2026-12-10T10:00:00Z"));
    expect(r).toMatch(/^JOBI-Z0007-[0-9A-Z]+$/);
    expect(referencePpl(7, new Date("2026-12-10T10:00:01Z"))).not.toBe(r);
  });

  it("id dávky z hlavičky Location", () => {
    expect(idDavky("https://api.dhl.com/ecs/ppl/myapi2/shipment/batch/3fa85f64-5717-4562-b3fc-2c963f66afa6")).toBe("3fa85f64-5717-4562-b3fc-2c963f66afa6");
    expect(idDavky("/shipment/batch/abc123?x=1")).toBe("abc123");
    expect(idDavky(null)).toBeNull();
    expect(idDavky("")).toBeNull();
    expect(idDavky("/shipment/batch/../../x y")).toBeNull();
  });
});

describe("výsledek dávky → čísla a štítek", () => {
  it("zpracovává se: pending bez štítku", () => {
    expect(vysledekDavky({ items: [{ referenceId: "R", importState: "InProcess" }] })).toEqual({ stav: "pending", cisla: [], labelUrl: null, chyba: null });
    expect(vysledekDavky({ items: [{ importState: "Accepted" }] }).stav).toBe("pending");
    expect(vysledekDavky({}).stav).toBe("pending");
    expect(vysledekDavky(null).stav).toBe("pending");
  });

  it("hotovo: čísla zásilek a celý štítek má přednost před štítkem položky", () => {
    const v = vysledekDavky({
      items: [
        { shipmentNumber: "40990000001", importState: "Complete", labelUrl: `${PPL_BASE}/data/label-1` },
        { shipmentNumber: "40990000002", importState: "Complete", labelUrl: `${PPL_BASE}/data/label-2` },
      ],
      completeLabel: { labelUrls: [`${PPL_BASE}/data/complete`] },
    });
    expect(v).toEqual({ stav: "complete", cisla: ["40990000001", "40990000002"], labelUrl: `${PPL_BASE}/data/complete`, chyba: null });
  });

  it("bez celého štítku vezme štítek položky", () => {
    expect(vysledekDavky({ items: [{ shipmentNumber: "1", importState: "Complete", labelUrl: `${PPL_BASE}/l/1` }] }).labelUrl).toBe(`${PPL_BASE}/l/1`);
  });

  it("hotovo bez čísla zásilky je pořád pending", () => {
    expect(vysledekDavky({ items: [{ importState: "Complete" }] }).stav).toBe("pending");
  });

  it("chyba importu: stav error s kódem a textem", () => {
    const v = vysledekDavky({ items: [{ importState: "Error", errorCode: "Recipient.ZipCode", errorMessage: "Invalid zip code" }] });
    expect(v.stav).toBe("error");
    expect(v.chyba).toBe("Recipient.ZipCode: Invalid zip code");
    expect(vysledekDavky({ items: [{ importState: "Error" }] }).chyba).toBe("chyba bez popisu");
  });

  it("štítek se stahuje jen z API PPL (token nesmí jinam)", () => {
    expect(cestaStitku(`${PPL_BASE}/shipment/batch/abc/label?pageSize=A4`)).toBe("/shipment/batch/abc/label?pageSize=A4");
    expect(cestaStitku("/shipment/batch/abc/label")).toBe("/shipment/batch/abc/label");
    expect(cestaStitku("https://evil.example/ecs/ppl/myapi2/x")).toBeNull();
    expect(cestaStitku("http://api.dhl.com/ecs/ppl/myapi2/x")).toBeNull();
    expect(cestaStitku("https://api.dhl.com/jine-api/x")).toBeNull();
    expect(cestaStitku("https://api.dhl.com.evil.example/ecs/ppl/myapi2/x")).toBeNull();
    expect(cestaStitku(null)).toBeNull();
  });
});

describe("sledování", () => {
  it("bez pohybu zůstává created", () => {
    expect(stavZeSledovani([{ shipmentNumber: "1", shipmentState: "Active" }]).status).toBe("created");
    expect(stavZeSledovani([{ shipmentNumber: "1", shipmentState: "None" }]).status).toBe("created");
  });

  it("na cestě, doručeno, nedoručeno, storno", () => {
    expect(stavZeSledovani([{ shipmentState: "PickedUpFromSender" }]).status).toBe("in_transit");
    expect(stavZeSledovani([{ shipmentState: "Delivered" }]).status).toBe("delivered");
    expect(stavZeSledovani([{ shipmentState: "DeliveredToPickupPoint" }]).status).toBe("delivered");
    expect(stavZeSledovani([{ shipmentState: "NotDelivered" }]).status).toBe("in_transit");
    expect(stavZeSledovani([{ shipmentState: "BackToSender" }]).status).toBe("in_transit");
    expect(stavZeSledovani([{ shipmentState: "Canceled" }]).status).toBe("cancelled");
    expect(stavZeSledovani([{ shipmentState: "Canceled", trackAndTrace: { events: [{ eventDate: "2026-12-10T10:00:00", name: "Deleted.Cancelled" }] } }]))
      .toMatchObject({ status: "cancelled", text: "Canceled · Deleted.Cancelled" });
  });

  it("„deliver“ uvnitř jiného stavu není doručení", () => {
    expect(stavZeSledovani([{ shipmentState: "Undelivered, DataShipment, Active" }]).status).toBe("created");
    expect(stavZeSledovani([{ shipmentState: "Undelivered" }]).status).toBe("in_transit");
    expect(stavZeSledovani([{ shipmentState: "PickedUpFromSender, Undelivered" }]).status).toBe("in_transit");
    expect(stavZeSledovani([{ shipmentState: "Delivered, Active" }]).status).toBe("delivered");
  });

  it("text a čas z poslední události", () => {
    const s = stavZeSledovani([{
      shipmentState: "Delivered",
      trackAndTrace: { events: [
        { eventDate: "2026-12-11T15:00:00", name: "Doruceno" },
        { eventDate: "2026-12-11T08:00:00", name: "Na ceste" },
      ] },
    }]);
    expect(s).toEqual({ status: "delivered", text: "Delivered · Doruceno", at: "2026-12-11T15:00:00" });
  });

  it("prázdná odpověď = nic nevíme", () => {
    expect(stavZeSledovani([])).toEqual({ status: null, text: null, at: null });
    expect(stavZeSledovani(null)).toEqual({ status: null, text: null, at: null });
  });
});

describe("chyby PPL lidsky", () => {
  it("problem details s errors", () => {
    expect(textChybyPpl(400, { title: "One or more validation errors occurred.", errors: { "Shipments[0].Recipient.Phone": ["Invalid phone"] } }))
      .toBe("One or more validation errors occurred. – Shipments[0].Recipient.Phone: Invalid phone");
  });
  it("OAuth chyba, text, prázdno", () => {
    expect(textChybyPpl(401, { error: "invalid_client" })).toBe("invalid_client");
    expect(textChybyPpl(502, "Bad gateway")).toBe("Bad gateway");
    expect(textChybyPpl(500, null)).toBe("HTTP 500");
    expect(textChybyPpl(500, "")).toBe("HTTP 500");
    expect(textChybyPpl(400, "x".repeat(1000))).toHaveLength(400);
  });
});

describe("dopravce a stavy v aplikaci", () => {
  it("výchozí dopravce podle zapnutí a svozu pobočky", () => {
    expect(vychoziDopravce({ dpd: true, ppl: true, pobockaMaSvozPpl: true })).toBe("ppl");
    expect(vychoziDopravce({ dpd: true, ppl: true, pobockaMaSvozPpl: false })).toBe("dpd");
    expect(vychoziDopravce({ dpd: false, ppl: true, pobockaMaSvozPpl: false })).toBe("ppl");
    expect(vychoziDopravce({ dpd: true, ppl: false, pobockaMaSvozPpl: true })).toBe("dpd");
    expect(vychoziDopravce({ dpd: false, ppl: false, pobockaMaSvozPpl: true })).toBeNull();
  });

  it("výchozí dopravce nastavený pro trasu má přednost před svozem", () => {
    // Trasa bez svozu PPL, nastaveno PPL → PPL (DPD zůstává v přepínači).
    expect(vychoziDopravce({ dpd: true, ppl: true, pobockaMaSvozPpl: false, dopravceTrasy: "ppl" })).toBe("ppl");
    expect(vychoziDopravce({ dpd: true, ppl: true, pobockaMaSvozPpl: true, dopravceTrasy: "dpd" })).toBe("dpd");
    // Automaticky (null) = dnešní pravidlo.
    expect(vychoziDopravce({ dpd: true, ppl: true, pobockaMaSvozPpl: false, dopravceTrasy: null })).toBe("dpd");
    // Nastavený dopravce, který servis nemá zapnutý, se nepoužije.
    expect(vychoziDopravce({ dpd: true, ppl: false, pobockaMaSvozPpl: false, dopravceTrasy: "ppl" })).toBe("dpd");
    expect(vychoziDopravce({ dpd: false, ppl: true, pobockaMaSvozPpl: false, dopravceTrasy: "dpd" })).toBe("ppl");
  });

  it("živá zásilka a zrušení", () => {
    expect(jeZiva({ status: "pending" })).toBe(true);
    expect(jeZiva({ status: "delivered" })).toBe(true);
    expect(jeZiva({ status: "error" })).toBe(false);
    expect(jeZiva({ status: "cancelled" })).toBe(false);
    expect(jdeZrusitPpl({ status: "created" })).toBe(true);
    expect(jdeZrusitPpl({ status: "in_transit" })).toBe(false);
    expect(stavPplText({ status: "pending" })).toBe("PPL zásilku zpracovává");
  });

  it("pokyn k předání podle svozu", () => {
    expect(predaniTextPpl(true)).toMatch(/pravidelný svoz/);
    expect(predaniTextPpl(false)).toMatch(/výdejním místě/);
  });
});
