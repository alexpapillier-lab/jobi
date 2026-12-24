import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MAX_ZAVRENYCH_OBDOBI, chybaTerminu, duvodZavreni, posunDatum, prazskyDenACas, zavreneDny, zavrenoZConfigu } from "../../supabase/functions/_shared/rezervaceTermin";

/**
 * Termín z rezervačního formuláře proti otevírací době (revize rezervací
 * 9. 12. 2026): formulář dřív nabízel i zavřené dny a server je bral.
 */
const PO_PA = { dny: [1, 2, 3, 4, 5], od: "09:00", do: "17:00" };

describe("chybaTerminu", () => {
  it("pracovní den v otevírací době projde (zimní i letní čas)", () => {
    // Po 14. 12. 2026 10:00 SEČ = 09:00 UTC
    expect(chybaTerminu(new Date("2026-12-14T09:00:00Z"), PO_PA)).toBeNull();
    // Po 15. 6. 2026 10:00 SELČ = 08:00 UTC
    expect(chybaTerminu(new Date("2026-06-15T08:00:00Z"), PO_PA)).toBeNull();
    // Hranice: přesně v otevření i v zavření
    expect(chybaTerminu(new Date("2026-12-14T08:00:00Z"), PO_PA)).toBeNull();
    expect(chybaTerminu(new Date("2026-12-14T16:00:00Z"), PO_PA)).toBeNull();
  });

  it("zavřený den odmítne", () => {
    // Ne 13. 12. 2026 10:00 Praha
    expect(chybaTerminu(new Date("2026-12-13T09:00:00Z"), PO_PA)).toMatch(/zavřeno/);
    // Pá 23:30 UTC je v Praze už sobota 0:30
    expect(prazskyDenACas(new Date("2026-12-11T23:30:00Z")).den).toBe(6);
    expect(chybaTerminu(new Date("2026-12-11T23:30:00Z"), PO_PA)).toMatch(/zavřeno/);
  });

  it("čas mimo otevírací dobu odmítne v pražském čase", () => {
    // 8:30 Praha
    expect(chybaTerminu(new Date("2026-12-14T07:30:00Z"), PO_PA)).toMatch(/09:00–17:00/);
    // 17:30 Praha (16:30 UTC) – v UTC by to ještě „sedělo“
    expect(chybaTerminu(new Date("2026-12-14T16:30:00Z"), PO_PA)).toMatch(/otevírací době/);
  });

  it("nesmyslné nastavení zákazníka neblokuje", () => {
    expect(chybaTerminu(new Date("2026-12-13T09:00:00Z"), { dny: [], od: "09:00", do: "17:00" })).toBeNull();
    expect(chybaTerminu(new Date("2026-12-14T21:00:00Z"), { dny: [1], od: "17:00", do: "09:00" })).toBeNull();
  });
});

describe("public-booking: termín, zařízení a formulář", () => {
  const zdroj = readFileSync("supabase/functions/public-booking/index.ts", "utf8");

  it("server kontroluje otevírací dobu před uložením rezervace", () => {
    const kontrola = zdroj.indexOf("chybaTerminu(d, servis.nastaveni)");
    expect(kontrola).toBeGreaterThan(0);
    expect(kontrola).toBeLessThan(zdroj.indexOf('.from("bookings").insert('));
  });

  it("oprava i model z rezervace musí být ve veřejném ceníku", () => {
    expect(zdroj).toMatch(/from\("repairs"\)[^;]*\.eq\("public_visible", true\)/);
    expect(zdroj).toMatch(/from\("device_models"\)[^;]*\.eq\("public_visible", true\)/);
  });

  it("rezervace bez zařízení s neplatným modelem neprojde", () => {
    expect(zdroj).toContain('const zarizeni = device.length >= 2 ? device : (modelName ?? "")');
    expect(zdroj).toContain("device_label: zarizeni");
  });

  it("barvy formuláře se řídí barvou textu webu, ne tmavým režimem systému", () => {
    // Světlý web + tmavý režim v systému návštěvníka = bílé rámečky na bílé.
    expect(zdroj).not.toContain("prefers-color-scheme:dark");
    expect(zdroj).toContain("color-mix(in srgb,currentColor 20%,transparent)");
  });

  it("skryté prvky jsou opravdu skryté (souhrn ceny bez vybrané opravy)", () => {
    expect(zdroj).toContain(".jobi-rez [hidden]{display:none!important}");
  });

  it("kalendář nenabízí minulost a termín se posílá v pražském čase", () => {
    expect(zdroj).toContain("datum.vstup.min = dnes.datum");
    expect(zdroj).toContain("prazskyTermin(datum.vstup.value, casSel.vstup.value || prvniCas)");
    expect(zdroj).not.toMatch(/new Date\(datum\.vstup\.value \+ "T" \+ \(casSel/);
  });

  it("chyba bez JSON těla nedá zákazníkovi technickou hlášku", () => {
    expect(zdroj).toContain("r.json().catch(function () { return null; })");
    expect(zdroj).toContain('class: "jobi-rez__chyba", role: "alert"');
  });

  it("skryté pole proti robotům čtečka obrazovky nepřečte", () => {
    expect(zdroj).toContain('el("div", { class: "jobi-rez__past", "aria-hidden": "true" }, [past])');
  });
});

describe("svátky a vlastní zavřené dny (B4)", () => {
  it("státní svátek je zavřený, dokud ho servis nevypne", () => {
    // Čt 24. 12. 2026 10:00 Praha
    const stedryDen = new Date("2026-12-24T09:00:00Z");
    expect(chybaTerminu(stedryDen, PO_PA)).toMatch(/státní svátek/);
    expect(chybaTerminu(stedryDen, { ...PO_PA, svatky: false })).toBeNull();
    // Velikonoční pondělí 2027 = 29. 3. 2027
    expect(chybaTerminu(new Date("2027-03-29T08:00:00Z"), PO_PA)).toMatch(/státní svátek/);
  });

  it("vlastní zavřené období včetně krajních dnů", () => {
    const n = { ...PO_PA, zavreno: [{ od: "2027-01-04", do: "2027-01-08" }] };
    expect(chybaTerminu(new Date("2027-01-04T09:00:00Z"), n)).toMatch(/výjimečně zavřeno/);
    expect(chybaTerminu(new Date("2027-01-08T09:00:00Z"), n)).toMatch(/výjimečně zavřeno/);
    expect(chybaTerminu(new Date("2027-01-11T09:00:00Z"), n)).toBeNull();
  });

  it("zavrenoZConfigu očistí nesmysly a seřadí", () => {
    expect(zavrenoZConfigu([
      { od: "2027-02-10", do: "2027-02-12" },
      { od: "2027-01-05" },
      { od: "2027-02-30", do: "2027-03-01" },
      { od: "2027-03-10", do: "2027-03-01" },
      { od: "2027-01-01", do: "2028-06-01" },
      "nesmysl",
    ])).toEqual([{ od: "2027-01-05", do: "2027-01-05" }, { od: "2027-02-10", do: "2027-02-12" }]);
    expect(zavrenoZConfigu(undefined)).toEqual([]);
    expect(zavrenoZConfigu(Array.from({ length: 50 }, () => ({ od: "2027-01-05" })))).toHaveLength(MAX_ZAVRENYCH_OBDOBI);
  });

  it("zavreneDny vrací jen jinak otevřené dny (víkend ne)", () => {
    const dny = zavreneDny({ ...PO_PA, zavreno: [{ od: "2027-01-08", do: "2027-01-11" }] }, "2026-12-20", 30);
    expect(dny).toEqual(["2026-12-24", "2026-12-25", "2027-01-01", "2027-01-08", "2027-01-11"]);
    expect(posunDatum("2026-12-31", 1)).toBe("2027-01-01");
    expect(duvodZavreni("2026-12-26", { svatky: true })).toBe("svatek");
  });
});
