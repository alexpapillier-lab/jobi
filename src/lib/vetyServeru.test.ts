import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import en from "../i18n/en.json";
import * as jazykModul from "../i18n/jazyk";
import { nastavSlovnikProTest } from "../i18n/preklad";
import { obdobiReportu } from "../../supabase/functions/_shared/statistikyReport";
import { prekazkaAdresyWebu } from "../../supabase/functions/_shared/webServisu/nastaveni";
import { MODULY_API, SABLONY_SERVERU, VETY_SERVERU, obdobiReportuText, vetaServeru } from "./vetyServeru";

const anglicky = () => { nastavSlovnikProTest(en as Record<string, string>); vi.spyOn(jazykModul, "jazyk").mockReturnValue("en"); };
afterEach(() => { nastavSlovnikProTest(null); vi.restoreAllMocks(); });

describe("věty ze serveru", () => {
  it("všechny server opravdu píše", () => {
    const server = [
      ...["api-tokens-manage/index", "api-webhooks/index", "statistics-report-send/index", "_shared/pristup", "_shared/tokeny", "_shared/webServisu/nastaveni", "password-reset-request/index", "password-reset-confirm/index", "invite-info/index", "invite-accept/index", "service-create/index", "ares-firma/index", "jobi-faktury/index", "invoice-export/index"].map((s) => `supabase/functions/${s}.ts`),
      ...readdirSync("supabase/migrations").filter((s) => /api_objednavky|webhooky_jedna_adresa|fakturace_automat|vynucovani_tarifu|platba_servisu_nahlaseni|provize_v_platbe/.test(s)).map((s) => `supabase/migrations/${s}`),
    ].map((s) => readFileSync(s, "utf8")).join("\n").replace(/\$\{typeof r\.expires_at .*?: ""\}/, ""); // datum ve větě být nemusí
    for (const v of [...VETY_SERVERU, ...MODULY_API]) expect(server, v).toContain(v);
    for (const v of SABLONY_SERVERU) expect(server, v).toContain(v.split(/\{\w+\}/).at(-1)!);
  });
  it("česky se nemění, prázdná zůstane prázdná", () => {
    expect(vetaServeru("Webhook je vypnutý")).toBe("Webhook je vypnutý");
    expect(vetaServeru(undefined)).toBeUndefined();
    expect(obdobiReportuText("Listopad 2026")).toBe("Listopad 2026");
  });
  it("anglicky přeloží známé, cizí nechá", () => {
    anglicky();
    expect(vetaServeru("Webhook je vypnutý")).toBe("The webhook is off");
    expect(vetaServeru("Veřejné API – sklad není pro tento servis aktivní.")).toBe("Public API – stock isn’t active for this shop.");
    expect(vetaServeru(prekazkaAdresyWebu("admin"))).toContain("“admin” is reserved");
    expect(vetaServeru("HTTP 503: down")).toBe("HTTP 503: down");
    expect(vetaServeru(null)).toBeNull();
  });
  it("anglicky přeloží pozvánky a založení servisu i s daty a adresami", () => {
    anglicky();
    expect(vetaServeru("Pozvánka vypršela 3. 12. 2026. Požádejte toho, kdo vás zval, ať ji pošle znovu.")).toBe("The invitation expired on 3 Dec 2026. Ask the person who invited you to send it again.");
    expect(vetaServeru("Pozvánka vypršela. Požádejte toho, kdo vás zval, ať ji pošle znovu.")).toBe("The invitation has expired. Ask the person who invited you to send it again.");
    expect(vetaServeru("Pozvánka je pro a@example.test, ale jste přihlášeni jako jiný účet. Odhlaste se a přihlaste se (nebo zaregistrujte) adresou z pozvánky.")).toBe("The invitation is for a@example.test, but you’re signed in as another account. Sign out, then sign in (or sign up) with the invited email address.");
    expect(vetaServeru("Máte už 3 servisy. Další vám na požádání založíme.")).toBe("You already have 3 shops. We can set up another one for you on request.");
  });
  it("anglicky přeloží předplatné a limity tarifu", () => {
    anglicky();
    expect(vetaServeru("Účetní Integrace nelze k tarifu Enterprise dokoupit.")).toBe("Accounting integrations can’t be added to the Enterprise plan.");
    expect(vetaServeru("Tarif umožňuje nejvýš 1 aktivních členů, vybráno je 3.")).toBe("The plan’s active member limit is 1; you’ve selected 3.");
    expect(vetaServeru("Tarif umožňuje nejvýš 2 aktivních poboček, vybráno je 3.")).toBe("The plan’s active branch limit is 2; you’ve selected 3.");
  });
  it("anglicky přeloží ověření propojení s účetnictvím", () => {
    anglicky();
    expect(vetaServeru("Napojení na účetnictví není pro tento servis aktivní.")).toBe("Accounting integration isn’t active for this shop.");
    expect(vetaServeru("iDoklad odmítl přihlášení (400): invalid_client")).toBe("iDoklad rejected the sign-in (400): invalid_client");
    expect(vetaServeru("Fakturoid nezná účet „ukazka“ nebo cestu /subjects.json?page=1 (404). Zkontrolujte název účtu z adresy app.fakturoid.cz/<účet>.")).toBe("Fakturoid doesn’t recognise the account “ukazka” or the path /subjects.json?page=1 (404). Check the account name in the address app.fakturoid.cz/your-account.");
    expect(vetaServeru("iDoklad GET /IssuedInvoices/Default → 500: chyba")).toBe("iDoklad GET /IssuedInvoices/Default → 500: chyba");
  });
  it("přeloží každé období, které server k reportu uloží", () => {
    anglicky();
    const ted = new Date("2026-01-07T09:00:00Z");
    const nazev = (f: "mesicne" | "tydne", k: "predchozi" | "aktualni", t = ted) => obdobiReportuText(obdobiReportu(f, t, k).nazev);
    expect(nazev("mesicne", "predchozi")).toBe("December 2025");
    expect(nazev("mesicne", "aktualni")).toBe("January 2026 (to 7 Jan 2026)");
    expect(nazev("tydne", "predchozi")).toBe("Week 1 (29 Dec 2025 – 4 Jan 2026)");
    expect(nazev("tydne", "aktualni")).toBe("Week 2 (5 Jan 2026 – 7 Jan 2026)");
    expect(nazev("tydne", "predchozi", new Date("2026-12-09T09:00:00Z"))).toBe("Week 49 (30 Nov – 6 Dec 2026)");
    for (let m = 0; m < 12; m++) expect(nazev("mesicne", "predchozi", new Date(Date.UTC(2026, m, 10)))).toMatch(/^[A-Z][a-z]+ \d{4}$/);
  });
});
