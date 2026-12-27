import { describe, expect, it, vi } from "vitest";
import { HLASKA_IPHONE_NESPAROVANY, odesliSms, type SmsRpc } from "../../supabase/functions/_shared/sms";
import { odkazParovani } from "./smsIphone";
import { popisStavuSms } from "../../supabase/functions/_shared/smsDorucenky";

const zprava = { serviceId: "s", rezervaceId: "r", accountSid: "AC", authToken: "t", from: "+420601000091", to: "+420601000001", body: "Hotovo" };
const db = (odpoved: () => Promise<unknown>) => ({ rpc: vi.fn(odpoved) }) as unknown as SmsRpc & { rpc: ReturnType<typeof vi.fn> };
const twilio = () => vi.fn(async () => new Response(JSON.stringify({ sid: "SM1", status: "queued" }), { status: 201 })) as unknown as typeof fetch;

describe("odesliSms: číslo Jobi × vlastní iPhone", () => {
  it.each(["twilio", undefined, null])("číslo Jobi (%s) jde beze změny přes Twilio", async (druh) => {
    const svc = db(async () => ({ data: null, error: null }));
    const f = twilio();
    expect(await odesliSms(svc, druh, zprava, f)).toEqual({ vysledek: "odeslano", sid: "SM1", status: "queued" });
    expect(f).toHaveBeenCalledTimes(1);
    expect(svc.rpc).not.toHaveBeenCalled();
  });
  it("iPhone zprávu jen zařadí a Twilio nevolá", async () => {
    const svc = db(async () => ({ data: { stav: "ok", sid: "iph_1" }, error: null }));
    const f = twilio();
    expect(await odesliSms(svc, "iphone", { ...zprava, accountSid: undefined, authToken: undefined }, f)).toEqual({ vysledek: "odeslano", sid: "iph_1", status: "accepted" });
    expect(svc.rpc).toHaveBeenCalledWith("sms_brana_zarad", { p_service_id: "s", p_cislo: zprava.from, p_telefon: zprava.to, p_text: "Hotovo", p_rezervace: "r" });
    expect(f).not.toHaveBeenCalled();
  });
  it("nespárovaný telefon = jistě neodesláno, kvóta se vrátí", async () => {
    const r = await odesliSms(db(async () => ({ data: { stav: "nesparovano" }, error: null })), "iphone", zprava, twilio());
    expect(r).toMatchObject({ vysledek: "odmitnuto", code: "iphone_nesparovany", zprava: HLASKA_IPHONE_NESPAROVANY });
  });
  it.each([
    ["chyba databáze", async () => ({ data: null, error: { message: "x" } })],
    ["výpadek", async () => { throw new Error("síť"); }],
  ])("%s je nejistá a nikdy nepřepne na Twilio", async (_n, odpoved) => {
    const f = twilio();
    expect((await odesliSms(db(odpoved), "iphone", zprava, f)).vysledek).toBe("nejiste");
    expect(f).not.toHaveBeenCalled();
  });
});

it("zpráva ve frontě se netváří jako odeslaná a chyby telefonu mají vysvětlení", () => {
  expect(popisStavuSms("accepted")).toMatchObject({ druh: "ceka", text: "Čeká na telefon" });
  for (const kod of ["iphone_offline", "iphone_odpojen", "iphone_odmitnuto", "iphone_nejiste"]) {
    expect(popisStavuSms("failed", kod).vysvetleni).toMatch(/^Telefon v servisu/);
  }
});

it("QR nese kód ve tvaru, který čte aplikace Jobi SMS", () => {
  expect(odkazParovani("ABCDE-FGH23")).toBe("jobisms://parovani?kod=ABCDE-FGH23");
});
