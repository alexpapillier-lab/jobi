/**
 * Omezení příjemců (bezpečnostní audit 8. 12. 2026, nálezy V2, S2, S7;
 * migrace 20261229140000). SQL část hlídá supabase/tests/omezeni_prijemcu.sql.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  druhDokladu,
  jinaNezZakaznik,
  odmitnutiFaktury,
  predmetFaktury,
  textFaktury,
} from "../../supabase/functions/_shared/fakturaMail";
import { VYCHOZI_PREDVOLBY, hlaskaPredvolby, povolenaPredvolba, predvolbySms } from "../../supabase/functions/_shared/sms";
import { rozeberPredvolby, zmenyLimitu, type LimityPrijemcu } from "../admin/provoz/pojistkyModel";

const KOREN = join(__dirname, "..", "..");
const zdrojBezKomentaru = (cesta: string) =>
  readFileSync(join(KOREN, cesta), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

describe("V2: faktura e-mailem – text ze serveru", () => {
  it("předmět a text se skládají z dokladu, ne od klienta", () => {
    expect(predmetFaktury("invoice", "2026001", "Servis s.r.o.")).toBe("Faktura 2026001 – Servis s.r.o.");
    expect(predmetFaktury(druhDokladu("proforma"), "Z1", null)).toBe("Zálohová faktura Z1");
    expect(textFaktury("credit_note", "D1", "Servis")).toBe("Dobrý den,\n\nv příloze zasíláme dobropis č. D1.\n\nS pozdravem\nServis");
    expect(druhDokladu("neco")).toBe("invoice");
  });

  it("z názvu dodavatele ani čísla se nedá udělat víceřádková zpráva", () => {
    const p = predmetFaktury("invoice", "1\r\nBcc: x@example.com", "A\nKlikněte na http://zly.example");
    expect(p).not.toMatch(/[\r\n]/);
    expect(textFaktury("invoice", "1", "x".repeat(500)).length).toBeLessThan(200);
  });

  it("odmítnutí z databáze má srozumitelnou hlášku a správný status", () => {
    expect(odmitnutiFaktury({ ok: true })).toBeNull();
    expect(odmitnutiFaktury({ ok: false, duvod: "adresa" })?.status).toBe(400);
    expect(odmitnutiFaktury({ ok: false, duvod: "nenalezeno" })?.status).toBe(404);
    expect(odmitnutiFaktury({ ok: false, duvod: "limit", strop: 20, zkusebni: true })?.error).toContain("zkušebním");
    expect(odmitnutiFaktury({ ok: false, duvod: "limit_jina_adresa", strop: 10 })?.status).toBe(429);
    // Neznámá odpověď (i rozbité RPC) = neodesílat.
    expect(odmitnutiFaktury(null)?.status).toBe(503);
  });

  it("jiná adresa než zákazníkova se musí potvrdit", () => {
    expect(jinaNezZakaznik(" Jan@Example.com ", "jan@example.com")).toBe(false);
    expect(jinaNezZakaznik("ucetni@example.com", "jan@example.com")).toBe(true);
    expect(jinaNezZakaznik("jan@example.com", null)).toBe(true);
  });

  it("invoice-send-email nebere od klienta předmět ani text a kontroluje příjemce v databázi", () => {
    const f = zdrojBezKomentaru("supabase/functions/invoice-send-email/index.ts");
    expect(f).not.toMatch(/body\.subject|body:\s*emailBody|\bsubject\s*\|\|/);
    expect(f).toContain('rpc("faktura_email_povol"');
    expect(f).toContain("email_confirmed_at");
    // Kontrola příjemce je před odesláním.
    expect(f.indexOf('rpc("faktura_email_povol"')).toBeLessThan(f.indexOf("resendFetch("));
  });

  it("aplikace už předmět a text neposílá", () => {
    const f = zdrojBezKomentaru("src/pages/Invoices.tsx");
    const volani = f.slice(f.indexOf('invoke("invoice-send-email"'), f.indexOf('invoke("invoice-send-email"') + 600);
    expect(volani).not.toMatch(/subject:|body: send/);
    expect(volani).toContain("jina_adresa");
  });
});

describe("S2: potvrzení online rezervace", () => {
  it("public-booking hlídá limit potvrzení a denní limit na IP", () => {
    const f = zdrojBezKomentaru("supabase/functions/public-booking/index.ts");
    expect(f).toContain('rpc("rezervace_potvrzeni_povol"');
    expect(f).toContain("LIMIT_NA_KLIENTA_DEN");
    expect(f.indexOf('rpc("rezervace_potvrzeni_povol"')).toBeLessThan(f.indexOf("to: [r.customer_email]"));
  });
});

describe("S7: předvolby SMS", () => {
  it("výchozí jsou jen Česko a Slovensko", () => {
    expect([...VYCHOZI_PREDVOLBY]).toEqual(["+420", "+421"]);
    expect(povolenaPredvolba("+420777123456", VYCHOZI_PREDVOLBY)).toBe(true);
    expect(povolenaPredvolba("+421905123456", VYCHOZI_PREDVOLBY)).toBe(true);
    expect(povolenaPredvolba("+4219", VYCHOZI_PREDVOLBY)).toBe(false);
    expect(povolenaPredvolba("+882123456789", VYCHOZI_PREDVOLBY)).toBe(false);
    expect(povolenaPredvolba("+49151123456", VYCHOZI_PREDVOLBY)).toBe(false);
    expect(povolenaPredvolba("+49151123456", ["+420", "+49"])).toBe(true);
    // Rozbitá předvolba v nastavení nepovolí všechno.
    expect(povolenaPredvolba("+49151123456", ["+", ""])).toBe(false);
    expect(hlaskaPredvolby(VYCHOZI_PREDVOLBY)).toContain("+420, +421");
  });

  it("když se předvolby nedají načíst, platí výchozí – nikdy všechno", async () => {
    const chyba = { rpc: async () => ({ data: null, error: { message: "x" } }) };
    expect(await predvolbySms(chyba, "s")).toEqual(VYCHOZI_PREDVOLBY);
    const vyjimka = { rpc: async () => { throw new Error("síť"); } };
    expect(await predvolbySms(vyjimka, "s")).toEqual(VYCHOZI_PREDVOLBY);
    const ok = { rpc: async () => ({ data: ["+420", "+43"], error: null }) };
    expect(await predvolbySms(ok, "s")).toEqual(["+420", "+43"]);
  });

  it("sms-send i automatizace kontrolují předvolbu před rezervací kvóty", () => {
    for (const cesta of ["supabase/functions/sms-send/index.ts", "supabase/functions/automations-run/index.ts", "supabase/functions/rezervace-pripominka/index.ts"]) {
      const f = zdrojBezKomentaru(cesta);
      expect(f.indexOf("povolenaPredvolba(")).toBeGreaterThan(0);
      expect(f.indexOf("povolenaPredvolba(")).toBeLessThan(f.indexOf("rezervujSms(svc"));
    }
  });
});

describe("Owner: formulář limitů příjemců", () => {
  const puvodni: LimityPrijemcu = {
    faktura_den: 100, faktura_den_zkusebni: 20, faktura_jina_adresa_den: 10,
    rezervace_potvrzeni_den: 100, rezervace_na_adresu_den: 3, sms_predvolby: ["+420", "+421"], zmeneno_at: "",
  };
  const hodnoty = { faktura_den: "100", faktura_den_zkusebni: "20", faktura_jina_adresa_den: "10", rezervace_potvrzeni_den: "100", rezervace_na_adresu_den: "3" };

  it("posílá jen změny", () => {
    expect(zmenyLimitu(puvodni, hodnoty, "+420, +421")).toEqual({});
    expect(zmenyLimitu(puvodni, { ...hodnoty, faktura_den: "50" }, "+420 +421 +49")).toEqual({ faktura_den: 50, sms_predvolby: ["+420", "+421", "+49"] });
  });

  it("neplatný formulář neprojde", () => {
    expect(zmenyLimitu(puvodni, { ...hodnoty, faktura_den: "" }, "+420")).toBeNull();
    expect(zmenyLimitu(puvodni, hodnoty, "420")).toBeNull();
    expect(rozeberPredvolby("+420, +420")).toBeNull();
    expect(rozeberPredvolby("")).toBeNull();
    expect(rozeberPredvolby("+43;+420")).toEqual(["+43", "+420"]);
  });
});
