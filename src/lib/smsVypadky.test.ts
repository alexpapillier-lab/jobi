import { describe, expect, it } from "vitest";
import { nahradTrvale, type ZaznamHlasky } from "./historieHlasek";
import { PREDPONA_VYPADKU, zaznamyVypadku, type VypadekIphonu } from "./smsVypadky";
import { delkaVypadku, mailVypadku, type VypadekDoMailu } from "../../supabase/functions/_shared/smsVypadekMail";

const v = (z: Partial<VypadekIphonu> = {}): VypadekIphonu => ({ id: "1", pobocka: "Praha", druh: "neozyva", ohlaseno_at: "2027-03-05T08:00:00Z", konec_at: null, ceka: 2, propadlo: 0, ...z });

describe("výpadek iPhonu ve zvonku", () => {
  it("řekne, která pobočka, co udělat a kolik SMS čeká", () => {
    const [z, ...dalsi] = zaznamyVypadku(v());
    expect(dalsi).toEqual([]);
    expect(z).toMatchObject({ druh: "error", zprava: "iPhone pobočky Praha neposílá SMS" });
    expect(z.pod).toContain("Otevřete v něm aplikaci Jobi SMS");
    expect(z.pod).toContain("Čeká na odeslání: 2");
    expect(zaznamyVypadku(v({ druh: "nemuze", pobocka: null, ceka: 0 }))[0]).toMatchObject({ zprava: "iPhone neposílá SMS", pod: expect.stringMatching(/^Zkontrolujte signál[^:]*$/) });
  });
  it("po konci přibude zpráva, že už funguje, a výzva zmizí", () => {
    const [z, k] = zaznamyVypadku(v({ konec_at: "2027-03-05T09:00:00Z", propadlo: 1 }));
    expect(z.pod).toBeUndefined();
    expect(k).toMatchObject({ druh: "success", zprava: "iPhone pobočky Praha zase posílá SMS", pod: expect.stringContaining("Neodeslané SMS: 1") });
  });
  it("opakované načtení nepřidává nepřečtené a zavolání bez záznamů je odebere", () => {
    const jina: ZaznamHlasky = { id: "toast", zprava: "Chyba", druh: "error", kdy: 0 };
    let s = nahradTrvale({ polozky: [jina], neprectene: 0 }, PREDPONA_VYPADKU, zaznamyVypadku(v()), new Set());
    expect(s.neprectene).toBe(1);
    s = nahradTrvale({ ...s, neprectene: 0 }, PREDPONA_VYPADKU, zaznamyVypadku(v({ ceka: 5 })), new Set());
    expect(s.neprectene).toBe(0);
    expect(s.polozky[0].pod).toContain("Čeká na odeslání: 5");
    expect(nahradTrvale(s, PREDPONA_VYPADKU, [], new Set()).polozky).toEqual([jina]);
    // Po obnovení stránky: přečtený záznam je zpátky, ale není nový.
    expect(nahradTrvale({ polozky: [], neprectene: 0 }, PREDPONA_VYPADKU, zaznamyVypadku(v()), new Set([`${PREDPONA_VYPADKU}1:zacatek`])).neprectene).toBe(0);
  });
});

describe("e-mail o výpadku iPhonu", () => {
  const m = (z: Partial<VypadekDoMailu> = {}): VypadekDoMailu => ({ id: "1", service_id: "s", mail: "vypadek", pokus: 1, servis: "Servis <Test>", pobocka: "Praha", druh: "neozyva", naposledy_at: "2027-03-05T07:30:00Z", ceka: 3, propadlo: 0, zacatek: "2027-03-05T07:33:00Z", dobre_od: null, prijemci: [], ...z });
  it("pobočka, počet čekajících, návod a pražský čas", () => {
    const { predmet, text, html } = mailVypadku(m());
    expect(predmet).toBe("iPhone neposílá SMS – Servis <Test>, pobočka Praha");
    expect(text).toContain("SMS čekající na odeslání: 3");
    expect(text).toMatch(/Naposledy se ozval: 5\. 3\..* 0?8:30/);
    expect(text).toContain("otevřete aplikaci Jobi SMS");
    expect(html).toContain("Servis &lt;Test&gt;");
    expect(html).not.toContain("<Test>");
    expect(mailVypadku(m({ druh: "nemuze" })).text).toContain("SIM kartu");
  });
  it("konec: jak dlouho trval a kolik SMS neodešlo", () => {
    const konec = m({ mail: "konec", dobre_od: "2027-03-05T09:38:00Z" });
    expect(mailVypadku(konec).text).toContain("Výpadek trval: 2 h 5 min");
    expect(mailVypadku(konec).text).not.toContain("Neodeslané");
    expect(mailVypadku({ ...konec, propadlo: 2 }).text).toContain("Neodeslané SMS: 2");
  });
  it("opakovaný pokus má stejný obsah (Idempotency-Key)", () => {
    expect(mailVypadku(m({ pokus: 2 }))).toEqual(mailVypadku(m()));
  });
  it("délka výpadku", () => {
    expect(["2027-01-01T00:45:00Z", "2027-01-01T03:00:00Z", "2027-01-02T03:10:00Z"].map((d) => delkaVypadku("2027-01-01T00:00:00Z", d))).toEqual(["45 min", "3 h", "1 d 3 h"]);
  });
});
