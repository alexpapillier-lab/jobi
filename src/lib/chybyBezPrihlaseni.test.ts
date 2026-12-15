import { describe, it, expect } from "vitest";
import { pripravZaznam, vycisti } from "../../supabase/functions/error-log-anon/zaznam";

/**
 * Veřejná funkce error-log-anon zapisuje chyby lidí bez platného přihlášení
 * (přihlašovací obrazovka, prošlé přihlášení, PIN). Je přístupná komukoli,
 * proto nesmí pustit osobní údaje ani se vydávat za serverovou poruchu.
 */
describe("zápis chyby bez přihlášení", () => {
  it("kód dostane předponu anon., takže nevyvolá poplach jako edge./zaloha.", () => {
    expect(pripravZaznam({ code: "edge.sms-send.twilio", message: "x" })?.code).toBe("anon.edge.sms-send.twilio");
    expect(pripravZaznam({ code: "anon.auth.zobrazena_chyba", message: "x" })?.code).toBe("anon.auth.zobrazena_chyba");
    expect(pripravZaznam({ code: "ui.<script>", message: "x" })?.code).toBe("anon.ui.script");
  });

  it("bez uživatele a servisu, i když je volající pošle", () => {
    const z = pripravZaznam({ code: "ui.x", message: "JWT expired", user_id: "a", service_id: "b" });
    expect(z?.user_id).toBeNull();
    expect(z?.service_id).toBeNull();
    expect(z?.context.anonymni).toBe(true);
  });

  it("hláška se čistí od e-mailu, telefonu a IMEI", () => {
    expect(vycisti("jan@firma.cz volal z +420 777 123 456, IMEI 356938035643809", 500)).toBe("[email] volal z [telefon], IMEI [imei]");
  });

  it("kontext jen z bílé listiny", () => {
    const z = pripravZaznam({ code: "ui.x", message: "y", context: { session_id: "abc", misto: "/zakazky", jmeno: "Jan Novák", status: 401 } });
    expect(z?.context).toEqual({ anonymni: true, session_id: "abc", misto: "/zakazky", status: 401 });
  });

  it("prázdné nebo nesmyslné tělo se nezapíše", () => {
    expect(pripravZaznam(null)).toBeNull();
    expect(pripravZaznam({ code: "", message: "x" })).toBeNull();
    expect(pripravZaznam({ code: "ui.x", message: "   " })).toBeNull();
    expect(pripravZaznam({ code: "ui.x", message: "x", platform: "evil" })?.platform).toBeNull();
  });
});
