import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { chybaTerminu, prazskyDenACas } from "../../supabase/functions/_shared/rezervaceTermin";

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
    expect(zdroj).toContain("prazskyTermin(datum.vstup.value, casSel.vstup.value || n.od)");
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
