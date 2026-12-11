/**
 * Doplňky SMS (Nastavení → SMS): podpis servisu a dovětek o odhlášení.
 * Testuje se TÁŽ funkce `rozborSms`, kterou volá server i náhled v aplikaci.
 * Stejné případy běží i v Deno (`supabase/functions/_shared/smsDoplnky_test.ts`).
 */
import { describe, it, expect } from "vitest";
import {
  rozborSms,
  doplnkySmsZConfigu,
  doplnkyPovinne,
  chybaVlastnihoDovetku,
  chybaVlastnihoPodpisu,
  DOVETEK_STOP,
  KLIC_DOPLNKU_SMS,
  VYCHOZI_DOPLNKY_SMS,
  MAX_DELKA_PODPISU,
} from "../../supabase/functions/_shared/sms";

const NAZEV = "Servis Novák";
const TEXT = "Zakázka je hotová.";

describe("doplňky SMS – výchozí stav beze změny", () => {
  it("bez nastavení je výsledek stejný jako dřív", () => {
    expect(rozborSms(TEXT, NAZEV, true).text).toBe(`Zakazka je hotova.\n- Servis Novak\n${DOVETEK_STOP}`);
    expect(rozborSms(TEXT, NAZEV, true, { doplnky: VYCHOZI_DOPLNKY_SMS }).text).toBe(`Zakazka je hotova.\n- Servis Novak\n${DOVETEK_STOP}`);
    expect(rozborSms(TEXT, NAZEV, true, { doplnky: doplnkySmsZConfigu({}) }).text).toBe(`Zakazka je hotova.\n- Servis Novak\n${DOVETEK_STOP}`);
  });
  it("config bez klíče nebo s nesmysly = výchozí", () => {
    expect(doplnkySmsZConfigu(null)).toEqual(VYCHOZI_DOPLNKY_SMS);
    expect(doplnkySmsZConfigu({ [KLIC_DOPLNKU_SMS]: "x" })).toEqual(VYCHOZI_DOPLNKY_SMS);
    expect(doplnkySmsZConfigu({ [KLIC_DOPLNKU_SMS]: { podpis: "ne", stop: 0, podpisText: 5 } })).toEqual(VYCHOZI_DOPLNKY_SMS);
    expect(doplnkySmsZConfigu({ [KLIC_DOPLNKU_SMS]: { podpis: false, stop: false } })).toMatchObject({ podpis: false, stop: false });
  });
});

describe("doplňky SMS – vypnuto", () => {
  it("vypnutý podpis: text bez podpisu, dovětek zůstane", () => {
    const r = rozborSms(TEXT, NAZEV, true, { doplnky: { podpis: false } });
    expect(r.text).toBe(`Zakazka je hotova.\n${DOVETEK_STOP}`);
    expect(r.doplnenaIdentifikace).toBe(false);
    expect(r.podpis).toBeNull();
  });
  it("vypnutý dovětek: první zpráva bez STOP", () => {
    const r = rozborSms(TEXT, NAZEV, true, { doplnky: { stop: false } });
    expect(r.text).toBe("Zakazka je hotova.\n- Servis Novak");
    expect(r.doplnenoOdhlaseni).toBe(false);
    expect(r.dovetek).toBeNull();
  });
  it("obojí vypnuto: jen text, méně segmentů", () => {
    const dlouhy = "a".repeat(150);
    const r = rozborSms(dlouhy, NAZEV, true, { doplnky: { podpis: false, stop: false } });
    expect(r.text).toBe(dlouhy);
    expect(r.segmentu).toBe(1);
    expect(rozborSms(dlouhy, NAZEV, true).segmentu).toBe(2);
  });
  it("marketing a recenze: vypnutí neplatí (§ 7 zák. 480/2004 Sb.)", () => {
    for (const ucel of ["marketing", "recenze"] as const) {
      expect(doplnkyPovinne(ucel)).toBe(true);
      const r = rozborSms(TEXT, NAZEV, true, { doplnky: { podpis: false, stop: false }, ucel });
      expect(r.text).toBe(`Zakazka je hotova.\n- Servis Novak\n${DOVETEK_STOP}`);
    }
    expect(doplnkyPovinne("servisni")).toBe(false);
    expect(doplnkyPovinne(undefined)).toBe(false);
  });
});

describe("doplňky SMS – vlastní text", () => {
  it("vlastní podpis jde na vlastní řádek bez pomlčky, bez diakritiky", () => {
    const r = rozborSms(TEXT, NAZEV, false, { doplnky: { podpisText: "S pozdravem Opravna Pod Mostem, tel. 123 456 789" } });
    expect(r.text).toBe("Zakazka je hotova.\nS pozdravem Opravna Pod Mostem, tel. 123 456 789");
    expect(r.radekPodpisu).toBe("S pozdravem Opravna Pod Mostem, tel. 123 456 789");
    expect(r.gsm7).toBe(true);
  });
  it("vlastní dovětek s STOP se použije", () => {
    const r = rozborSms(TEXT, NAZEV, true, { doplnky: { stopText: "Nechcete další SMS? Odpovězte STOP." } });
    expect(r.text).toBe("Zakazka je hotova.\n- Servis Novak\nNechcete dalsi SMS? Odpovezte STOP.");
    expect(r.dovetek).toBe("Nechcete dalsi SMS? Odpovezte STOP.");
  });
  it("neplatný vlastní dovětek (bez STOP) server nahradí výchozím", () => {
    expect(chybaVlastnihoDovetku("Odhlásit se můžete u nás.")).not.toBeNull();
    const r = rozborSms(TEXT, NAZEV, true, { doplnky: { stopText: "Odhlásit se můžete u nás." } });
    expect(r.dovetek).toBe(DOVETEK_STOP);
  });
  it("vlastní texty se nepřidají dvakrát (stabilní výsledek)", () => {
    const doplnky = { podpisText: "Opravna Pod Mostem", stopText: "Nechcete SMS? Pošlete STOP." };
    const jednou = rozborSms(TEXT, NAZEV, true, { doplnky }).text;
    const dvakrat = rozborSms(jednou, NAZEV, true, { doplnky });
    expect(dvakrat.text).toBe(jednou);
    expect(dvakrat.doplnenaIdentifikace).toBe(false);
    expect(dvakrat.doplnenoOdhlaseni).toBe(false);
  });
  it("text podepsaný názvem servisu vlastní podpis nedostane", () => {
    const r = rozborSms("Servis Novák: zakázka je hotová.", NAZEV, false, { doplnky: { podpisText: "Opravna Pod Mostem" } });
    expect(r.text).toBe("Servis Novak: zakazka je hotova.");
  });
  it("vlastní podpis funguje i bez názvu servisu", () => {
    expect(rozborSms(TEXT, "", false, { doplnky: { podpisText: "Opravna" } }).text).toBe("Zakazka je hotova.\nOpravna");
  });
});

describe("doplňky SMS – prázdný text", () => {
  it("prázdný vlastní podpis/dovětek = výchozí", () => {
    const r = rozborSms(TEXT, NAZEV, true, { doplnky: { podpisText: "   ", stopText: "" } });
    expect(r.text).toBe(`Zakazka je hotova.\n- Servis Novak\n${DOVETEK_STOP}`);
    expect(chybaVlastnihoDovetku("")).toBeNull();
    expect(chybaVlastnihoPodpisu("")).toBeNull();
  });
  it("prázdná zpráva s vypnutými doplňky zůstane prázdná", () => {
    expect(rozborSms("", NAZEV, true, { doplnky: { podpis: false, stop: false } }).text).toBe("");
  });
  it("prázdná zpráva s vlastním podpisem = jen podpis", () => {
    expect(rozborSms("  ", NAZEV, false, { doplnky: { podpisText: "Opravna" } }).text).toBe("Opravna");
  });
  it("příliš dlouhý podpis neprojde kontrolou", () => {
    expect(chybaVlastnihoPodpisu("x".repeat(MAX_DELKA_PODPISU + 1))).not.toBeNull();
  });
});
