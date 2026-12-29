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
  it.each([
    [200, null, { stav: "ok" }], [410, { reason: "Unregistered" }, { stav: "neplatny_token" }], [400, { reason: "BadDeviceToken" }, { stav: "neplatny_token" }],
    [403, { reason: "InvalidProviderToken" }, { stav: "chyba", http: 403, duvod: "InvalidProviderToken" }],
  ])("odpověď Applu %s", async (status, telo, ceka) => {
    const f = vi.fn(async () => new Response(telo ? JSON.stringify(telo) : null, { status })) as unknown as typeof fetch;
    expect(await posliApns({ token: "ab", vyvoj: true, prukaz: "p", druh: "sms" }, f)).toEqual(ceka);
    expect(vi.mocked(f).mock.calls[0][0]).toBe("https://api.sandbox.push.apple.com/3/device/ab");
  });
});
