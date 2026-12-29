/**
 * Automatické zprávy: neodejdou dvakrát, v noci, ani se neztratí.
 * Kód edge funkce čte Deno, proto se logika ověřuje ve sdíleném modulu
 * a její zapojení ve zdrojáku.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { jeMinutovyStrop, klicOdeslani, udalostiKeZpracovani, vecerniKlid } from "../../supabase/functions/_shared/automatizaceOdeslani";
import { jeCasPripominky } from "../../supabase/functions/_shared/rezervaceServis";
import { normalizeE164, normalizeE164Prichozi } from "../../supabase/functions/_shared/sms";

const zdroj = (p: string) => readFileSync(join(__dirname, "..", "..", p), "utf8");
const A = "aaaaaaaa-0000-4000-8000-000000000001";
const B = "aaaaaaaa-0000-4000-8000-000000000002";

describe("česká čísla na šestku", () => {
  it("dostanou předvolbu stejně jako sedmičky", () => {
    for (const v of ["603123456", "603 123 456", "0603123456", "+420 603 123 456", "00420603123456"]) {
      expect(normalizeE164(v), v).toBe("+420603123456");
      if (!v.startsWith("00")) expect(normalizeE164Prichozi(v), v).toBe("+420603123456");
    }
  });
  it("chat používá společný převod, ne vlastní kopii", () => {
    expect(zdroj("src/components/SmsChat.tsx")).not.toMatch(/function normalizeE164/);
  });
});

describe("klíč proti dvojímu odeslání", () => {
  it("stejný výskyt = stejný klíč, jiný výskyt jiný", () => {
    expect(klicOdeslani("p", "z", "stav-1")).toBe(klicOdeslani("p", "z", "stav-1"));
    expect(klicOdeslani("p", "z", "stav-1")).not.toBe(klicOdeslani("p", "z", "stav-2"));
  });
  it("SMS i e-mail ho opravdu dostanou", () => {
    const f = zdroj("supabase/functions/automations-run/index.ts");
    expect(f).toMatch(/rezervujSms\([^;]*potreba, klic, "automatizace", undefined, iphone\)/);
    expect(f.match(/idempotencyKey: klic/g)?.length).toBe(2);
  });
  it("požadavek pro stav, který už neplatí, pravidla nespustí", () => {
    const f = zdroj("supabase/functions/automations-run/index.ts");
    expect(f.indexOf("ohlasenyStav !== ticket.status")).toBeGreaterThan(-1);
    expect(f.indexOf("ohlasenyStav !== ticket.status")).toBeLessThan(f.indexOf("await runStatusChange(svc, ctx, ticket, ticket.status, 0"));
  });
});

describe("denní doba", () => {
  it("automatika mlčí mezi 19. a 9. hodinou pražského času", () => {
    expect(vecerniKlid(new Date("2026-12-24T07:59:00Z"))).toBe(true); // 8:59
    expect(vecerniKlid(new Date("2026-12-24T08:00:00Z"))).toBe(false); // 9:00
    expect(vecerniKlid(new Date("2026-12-24T17:59:00Z"))).toBe(false); // 18:59
    expect(vecerniKlid(new Date("2026-12-24T18:00:00Z"))).toBe(true); // 19:00
    expect(vecerniKlid(new Date("2026-07-01T07:00:00Z"))).toBe(false); // letní čas 9:00
  });
  it("připomínka rezervace neodejde pozdě večer", () => {
    const termin = "2026-12-29T09:00:00Z";
    expect(jeCasPripominky(termin, new Date("2026-12-28T10:00:00Z"))).toBe(true);
    expect(jeCasPripominky(termin, new Date("2026-12-28T18:59:00Z"))).toBe(true); // 19:59
    expect(jeCasPripominky(termin, new Date("2026-12-28T22:15:00Z"))).toBe(false); // 23:15
  });
});

describe("minutový strop a události", () => {
  it("odloží se jen minutový strop, denní ne", () => {
    expect(jeMinutovyStrop("strop_minuta_servis")).toBe(true);
    expect(jeMinutovyStrop("strop_den_servis")).toBe(false);
    expect(jeMinutovyStrop(null)).toBe(false);
  });
  it("chyba se zkusí znovu, úspěch a přeskočení ne, starší než pravidlo taky ne", () => {
    const u = (id: string, created_at = "2026-12-24T10:00:00Z") => ({ id, created_at });
    const beh = (id: string, result: string) => ({ detail: `event:${id} text`, result });
    expect(udalostiKeZpracovani([u(A), u(B)], [beh(A, "ok")], null).map((x) => x.id)).toEqual([B]);
    expect(udalostiKeZpracovani([u(A)], [beh(A, "error"), beh(A, "error")], null)).toHaveLength(1);
    expect(udalostiKeZpracovani([u(A)], [beh(A, "error"), beh(A, "error"), beh(A, "error")], null)).toHaveLength(0);
    expect(udalostiKeZpracovani([u(A)], [beh(A, "error"), beh(A, "skipped")], null)).toHaveLength(0);
    expect(udalostiKeZpracovani([u(A)], [], "2026-12-24T11:00:00Z")).toHaveLength(0);
  });
});

it("přesunutá rezervace má pro připomínku nový klíč", () => {
  expect(zdroj("supabase/functions/rezervace-pripominka/index.ts")).toMatch(/rez-pripominka-\$\{[^}]+\}-\$\{new Date\(r\.preferred_at\)\.getTime\(\)\}/);
});

it("vypršelý odkaz do portálu se do zprávy nedá, vymění se za nový se stejnou platností jako v databázi", () => {
  const f = zdroj("supabase/functions/automations-run/index.ts");
  expect(f).toMatch(/TICKET_COLUMNS =[^;]*portal_token_expires_at/);
  expect(f).toMatch(/if \(stary && !odkazVyprsel\([^\n]*\)\) return stary;/);
  const dni = Number(/PLATNOST_ODKAZU_PO_UZAVRENI_MS = (\d+) \*/.exec(f)?.[1]);
  const sql = zdroj("supabase/migrations/20270106090000_portal_platnost_a_rozhodnuti.sql");
  expect(sql).toContain(`interval '${dni} days'`);
});
