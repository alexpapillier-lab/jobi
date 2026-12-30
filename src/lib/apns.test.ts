import { describe, expect, it, vi } from "vitest";
import { posliApns, prukazApns, zpravaApns } from "../../supabase/functions/_shared/apns";

describe("budík iPhonu (APNs)", () => {
  it("průkaz je platně podepsaný ES256", async () => {
    const par = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]) as CryptoKeyPair;
    const der = Buffer.from(await crypto.subtle.exportKey("pkcs8", par.privateKey)).toString("base64").replace(/(.{64})/g, "$1\n");
    const t = await prukazApns({ klicId: "K1", tymId: "T1", p8: `-----BEGIN PRIVATE KEY-----\n${der}\n-----END PRIVATE KEY-----\n` }, 1_800_000_000_000);
    const [h, p, s] = t.split(".");
    expect(JSON.parse(Buffer.from(h, "base64url").toString())).toEqual({ alg: "ES256", kid: "K1" });
    expect(JSON.parse(Buffer.from(p, "base64url").toString())).toEqual({ iss: "T1", iat: 1_800_000_000 });
    expect(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, par.publicKey, Buffer.from(s, "base64url"), Buffer.from(`${h}.${p}`))).toBe(true);
  });
  it("nová SMS budí bez zvuku, upomínka zazvoní, kontrola není vidět", () => {
    expect(zpravaApns("sms").telo.aps).toMatchObject({ "content-available": 1, "interruption-level": "passive" });
    expect(zpravaApns("sms").telo.aps).not.toHaveProperty("sound");
    expect(zpravaApns("upominka").telo.aps).toMatchObject({ sound: "default", "content-available": 1 });
    expect(zpravaApns("kontrola")).toMatchObject({ hlavicky: { "apns-push-type": "background", "apns-priority": "5" }, telo: { aps: { "content-available": 1 } } });
    expect(zpravaApns("kontrola").telo.aps).not.toHaveProperty("alert");
  });
  it("nese id měření; bez něj zůstane tělo jako dřív", () => {
    for (const druh of ["sms", "upominka", "kontrola"] as const) {
      const bez = zpravaApns(druh);
      const s = zpravaApns(druh, "11111111-2222-3333-4444-555555555555");
      expect(bez.telo).not.toHaveProperty("budik");
      expect(s.telo).toEqual({ ...bez.telo, budik: "11111111-2222-3333-4444-555555555555" });
      expect(s.hlavicky["apns-priority"]).toBe(druh === "kontrola" ? "5" : "10");
    }
  });
  it.each([
    [200, null, { stav: "ok" }], [410, { reason: "Unregistered" }, { stav: "neplatny_token", duvod: "Unregistered" }], [400, { reason: "BadDeviceToken" }, { stav: "neplatny_token", duvod: "BadDeviceToken" }],
    [403, { reason: "InvalidProviderToken" }, { stav: "chyba", duvod: "InvalidProviderToken" }],
  ])("odpověď Applu %s", async (status, telo, ceka) => {
    const f = vi.fn(async () => new Response(telo ? JSON.stringify(telo) : null, { status, headers: { "apns-id": "A-1" } })) as unknown as typeof fetch;
    expect(await posliApns({ token: "ab", vyvoj: true, prukaz: "p", druh: "sms", budik: "b-1" }, f)).toEqual({ ...ceka, http: status, apnsId: "A-1" });
    expect(vi.mocked(f).mock.calls[0][0]).toBe("https://api.sandbox.push.apple.com/3/device/ab");
    expect(JSON.parse(String(vi.mocked(f).mock.calls[0][1]?.body))).toMatchObject({ druh: "sms", budik: "b-1" });
  });
});
