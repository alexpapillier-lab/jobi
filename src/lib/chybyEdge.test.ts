/**
 * Zápis chyb z edge funkcí (supabase/functions/_shared/chyby.ts): do
 * error_logs nesmí projít text SMS, telefon, e-mail, token ani částka –
 * jen technické údaje z bílé listiny.
 */
import { describe, it, expect } from "vitest";
import { ocistiDetail, zapisChybu } from "../../supabase/functions/_shared/chyby";

describe("ocistiDetail", () => {
  it("propustí jen status, pocet, krok, bezpečný kód a automat", () => {
    expect(ocistiDetail({ status: 502, pocet: 3, kod: "23505", krok: "twilio", automat: true }))
      .toEqual({ status: 502, pocet: 3, kod: "23505", krok: "twilio", automat: true });
  });
  it("zahodí kód nebo krok, který vypadá jako data", () => {
    expect(ocistiDetail({ kod: "Key (phone)=(+420777123456)", krok: "jan@example.com" })).toEqual({});
  });
  it("zahodí cizí pole, i když je typ obejde", () => {
    const d = { status: 500, text: "Dobrý den, vaše zařízení…", telefon: "+420777123456" } as unknown as Parameters<typeof ocistiDetail>[0];
    expect(ocistiDetail(d)).toEqual({ status: 500 });
  });
});

describe("zapisChybu", () => {
  it("zapíše jen kód, obecnou větu a očištěný kontext; servis jen jako UUID", async () => {
    const zapsane: Record<string, unknown>[] = [];
    const admin = { from: () => ({ insert: async (r: Record<string, unknown>) => { zapsane.push(r); return { error: null }; } }) };
    await zapisChybu(admin, "sms-send", "twilio", "Twilio zprávu odmítl.", {
      serviceId: "+420777123456",
      detail: { status: 400, kod: 21610 },
    });
    expect(zapsane).toEqual([{
      code: "edge.sms-send.twilio",
      message: "Twilio zprávu odmítl.",
      source: "edge:sms-send",
      service_id: null,
      user_id: null,
      context: { status: 400, kod: 21610 },
    }]);
  });
  it("nikdy nehází, ani když zápis spadne", async () => {
    const admin = { from: () => ({ insert: async () => { throw new Error("db down"); } }) };
    await expect(zapisChybu(admin, "x", "y", "z")).resolves.toBeUndefined();
  });
});
