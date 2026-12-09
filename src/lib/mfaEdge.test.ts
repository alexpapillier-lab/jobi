/**
 * Dvoufázové ověření v edge funkcích (supabase/functions/_shared/pristup.ts).
 * Testuje se odsud, protože edge funkce běží v Denu a vlastní testy nemá.
 * Databázovou stranu ověřuje supabase/tests/mfa_na_serveru.sql.
 */
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { aalZTokenu, mfaChybi, mfaChybiPodleId, odpovedMfa } from "../../supabase/functions/_shared/pristup";

/** Nepodepsaný JWT jen s payloadem – podpis ověřuje getUser(), tady se jen čte. */
function token(payload: Record<string, unknown>): string {
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${b64({ alg: "ES256" })}.${b64(payload)}.podpis`;
}
const pozadavek = (aal?: string) =>
  new Request("https://x/functions/v1/f", { headers: { Authorization: `Bearer ${token(aal ? { sub: "u", aal } : { sub: "u" })}` } });

const sFaktorem = { factors: [{ status: "verified" }] };
const sRozpracovanym = { factors: [{ status: "unverified" }] };
const bezFaktoru = { factors: [] };

describe("aalZTokenu", () => {
  it("přečte aal z hlavičky i z holého tokenu", () => {
    expect(aalZTokenu(`Bearer ${token({ aal: "aal2" })}`)).toBe("aal2");
    expect(aalZTokenu(token({ aal: "aal1" }))).toBe("aal1");
  });
  it("nesmysl nebo chybějící aal = null", () => {
    expect(aalZTokenu(null)).toBeNull();
    expect(aalZTokenu("Bearer abc")).toBeNull();
    expect(aalZTokenu(token({ sub: "u" }))).toBeNull();
  });
});

describe("mfaChybi", () => {
  it("ověřený faktor + aal1 → odmítnout", () => {
    expect(mfaChybi(pozadavek("aal1"), sFaktorem)).toBe(true);
  });
  it("ověřený faktor + token bez aal → odmítnout", () => {
    expect(mfaChybi(pozadavek(), sFaktorem)).toBe(true);
  });
  it("ověřený faktor + aal2 → pustit", () => {
    expect(mfaChybi(pozadavek("aal2"), sFaktorem)).toBe(false);
  });
  it("bez faktoru nebo s neověřeným faktorem → beze změny", () => {
    expect(mfaChybi(pozadavek("aal1"), bezFaktoru)).toBe(false);
    expect(mfaChybi(pozadavek("aal1"), sRozpracovanym)).toBe(false);
    expect(mfaChybi(pozadavek("aal1"), {})).toBe(false);
  });
});

describe("mfaChybiPodleId (funkce s getClaims)", () => {
  const svc = (factors: unknown[], error: unknown = null) => ({
    auth: { admin: { mfa: { listFactors: async () => ({ data: { factors }, error }) } } },
  });
  it("aal2 se na faktory vůbec neptá", async () => {
    const nikdy = { auth: { admin: { mfa: { listFactors: async () => { throw new Error("nemělo se volat"); } } } } };
    expect(await mfaChybiPodleId(nikdy, "u", "aal2")).toBe(false);
  });
  it("aal1 s ověřeným faktorem → odmítnout, bez faktoru → pustit", async () => {
    expect(await mfaChybiPodleId(svc([{ status: "verified" }]), "u", "aal1")).toBe(true);
    expect(await mfaChybiPodleId(svc([{ status: "unverified" }]), "u", "aal1")).toBe(false);
  });
  it("chyba admin API → odmítnout (fail closed)", async () => {
    expect(await mfaChybiPodleId(svc([], { message: "x" }), "u", "aal1")).toBe(true);
  });
});

it("odpověď je 403 s kódem mfa_required a českou hláškou", async () => {
  const r = odpovedMfa({ "Access-Control-Allow-Origin": "*" });
  expect(r.status).toBe(403);
  const telo = await r.json();
  expect(telo.code).toBe("mfa_required");
  expect(telo.error).toContain("dvoufázové ověření");
});

/**
 * Hlídač: každá edge funkce, která ověřuje uživatele (getUser / getClaims),
 * musí kontrolovat i aal. Nová funkce bez kontroly by byla zadní vrátka.
 */
it("každá edge funkce s ověřením uživatele kontroluje dvoufázové ověření", () => {
  const koren = join(__dirname, "../../supabase/functions");
  const bezKontroly = readdirSync(koren)
    .filter((d) => !d.startsWith("_") && existsSync(join(koren, d, "index.ts")))
    .filter((d) => {
      const kod = readFileSync(join(koren, d, "index.ts"), "utf8");
      const overujeUzivatele = /auth\.getUser\(|auth\.getClaims\(/.test(kod);
      return overujeUzivatele && !/mfaChybi(PodleId)?\(/.test(kod);
    });
  expect(bezKontroly, "Doplňte `if (mfaChybi(req, user)) return odpovedMfa(cors)` z _shared/pristup.ts").toEqual([]);
});
