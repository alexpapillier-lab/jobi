import { describe, expect, it, vi } from "vitest";
import { jePlatnyKod, urovenZRelace, zrusNedokoncene } from "./mfa";

const b64u = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const token = (aal?: string) => `${b64u({ alg: "HS256" })}.${b64u({ sub: "u", ...(aal ? { aal } : {}) })}.podpis`;
const relace = (aal: string | undefined, faktory: Array<{ status: string }> = []) =>
  ({ access_token: token(aal), user: { factors: faktory } }) as never;

describe("úroveň ověření z relace", () => {
  it("bez faktoru stačí heslo", () => {
    expect(urovenZRelace(relace("aal1"))).toEqual({ chceKod: false, overeno: false });
  });
  it("ověřený faktor a relace aal1 = chce kód", () => {
    expect(urovenZRelace(relace("aal1", [{ status: "verified" }])).chceKod).toBe(true);
  });
  it("po kódu (aal2) už nic nechce", () => {
    expect(urovenZRelace(relace("aal2", [{ status: "verified" }]))).toEqual({ chceKod: false, overeno: true });
  });
  it("nedokončené zapnutí (unverified) kód nechce", () => {
    expect(urovenZRelace(relace("aal1", [{ status: "unverified" }])).chceKod).toBe(false);
  });
  it("token bez aal nebo rozbitý se bere jako aal1", () => {
    expect(urovenZRelace(relace(undefined, [{ status: "verified" }])).chceKod).toBe(true);
    expect(urovenZRelace({ access_token: "nesmysl", user: { factors: [{ status: "verified" }] } } as never).chceKod).toBe(true);
  });
  it("kód má šest číslic", () => {
    expect(jePlatnyKod("123456")).toBe(true);
    expect(jePlatnyKod("12345")).toBe(false);
    expect(jePlatnyKod("12a456")).toBe(false);
  });
});

describe("úklid nedokončeného zapnutí", () => {
  const klient = (status: string | null) => {
    const unenroll = vi.fn(async () => ({ data: null, error: null }));
    const all = status ? [{ id: "f1", status }] : [];
    const k = { auth: { mfa: { listFactors: async () => ({ data: { all }, error: null }), unenroll } } } as never;
    return { k, unenroll };
  };
  it("nedokončenou aplikaci smaže", async () => {
    const { k, unenroll } = klient("unverified");
    await zrusNedokoncene(k, "f1");
    expect(unenroll).toHaveBeenCalledWith({ factorId: "f1" });
  });
  it("zapnutou (ověřenou) aplikaci nikdy", async () => {
    const { k, unenroll } = klient("verified");
    await zrusNedokoncene(k, "f1");
    expect(unenroll).not.toHaveBeenCalled();
  });
  it("neexistující nechá být", async () => {
    const { k, unenroll } = klient(null);
    await zrusNedokoncene(k, "f1");
    expect(unenroll).not.toHaveBeenCalled();
  });
});
