/**
 * Konzultační formulář na appjobi.com (edge funkce kontakt-web).
 *
 * Edge funkce běží v Denu bez vlastních testů, proto se její logika
 * (supabase/functions/_shared/kontaktWeb.ts) testuje odsud. Resend
 * i počítadlo limitů jsou podvržené – nic se neodesílá.
 */
import { describe, expect, it, vi } from "vitest";
import {
  LIMIT_CELKEM_DEN,
  LIMIT_NA_KLIENTA_HOD,
  MAX_TELO_BAJTU,
  PREDMET_PREFIX,
  overZpravu,
  povolenyPuvod,
  slozEmail,
  zpracujKontakt,
  type Zavislosti,
} from "../../supabase/functions/_shared/kontaktWeb";

const PLATNE = { jmeno: "Jan Novák", kontakt: "jan@servis.cz", servis: "Servis Novák", text: "Potřebuji upravit zakázkový list.", web: "" };

function zadost(telo: unknown, origin: string | null = "https://appjobi.com", extra: Record<string, string> = {}) {
  const headers: Record<string, string> = { "Content-Type": "application/json", "cf-connecting-ip": "203.0.113.7", ...extra };
  if (origin) headers.Origin = origin;
  return new Request("https://x.supabase.co/functions/v1/kontakt-web", {
    method: "POST",
    headers,
    body: typeof telo === "string" ? telo : JSON.stringify(telo),
  });
}

function zavislosti(over: Partial<Zavislosti> = {}) {
  const odesli = vi.fn(async (_init: RequestInit) => new Response(JSON.stringify({ id: "abc" }), { status: 200 }));
  const zapocitej = vi.fn(async (_klic: string, _minut: number) => 1);
  const z: Zavislosti = { odesli, zapocitej, resendKlic: "re_test", from: "Jobi <invite@appjobi.com>", prijemce: "info@appjobi.com", ...over };
  return { z, odesli: z.odesli as typeof odesli, zapocitej: z.zapocitej as typeof zapocitej };
}

describe("kontakt-web: původ a CORS", () => {
  it("pouští jen appjobi.com a localhost", () => {
    expect(povolenyPuvod("https://appjobi.com")).toBe(true);
    expect(povolenyPuvod("http://localhost:8788")).toBe(true);
    expect(povolenyPuvod("http://127.0.0.1:5173")).toBe(true);
    for (const o of ["http://appjobi.com", "https://appjobi.com.evil.cz", "https://evil.cz", "https://www.appjobi.com", "http://localhost.evil.cz", null, ""]) {
      expect(povolenyPuvod(o), String(o)).toBe(false);
    }
  });

  it("preflight z appjobi.com projde s Allow-Origin, z cizího webu ne", async () => {
    const { z } = zavislosti();
    const ok = await zpracujKontakt(new Request("https://x/f", { method: "OPTIONS", headers: { Origin: "https://appjobi.com" } }), z);
    expect(ok.status).toBe(204);
    expect(ok.headers.get("Access-Control-Allow-Origin")).toBe("https://appjobi.com");
    const cizi = await zpracujKontakt(new Request("https://x/f", { method: "OPTIONS", headers: { Origin: "https://evil.cz" } }), z);
    expect(cizi.status).toBe(403);
    expect(cizi.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });

  it("POST bez Origin nebo z cizího webu nic neodešle", async () => {
    for (const o of [null, "https://evil.cz"]) {
      const { z, odesli } = zavislosti();
      const r = await zpracujKontakt(zadost(PLATNE, o), z);
      expect(r.status).toBe(403);
      expect(odesli).not.toHaveBeenCalled();
    }
  });
});

describe("kontakt-web: kontrola polí", () => {
  it("platná zpráva s e-mailem", () => {
    const v = overZpravu(PLATNE);
    expect(v).toEqual({ jmeno: "Jan Novák", kontakt: "jan@servis.cz", servis: "Servis Novák", text: "Potřebuji upravit zakázkový list.", email: "jan@servis.cz" });
  });

  it("telefon místo e-mailu → bez Reply-To", () => {
    const v = overZpravu({ ...PLATNE, kontakt: "+420 777 123 456" });
    expect(typeof v).toBe("object");
    expect((v as { email: string | null }).email).toBeNull();
  });

  it("chybějící pole vrací srozumitelnou chybu", () => {
    expect(overZpravu({ ...PLATNE, jmeno: " " })).toBe("Vyplňte prosím jméno.");
    expect(overZpravu({ ...PLATNE, kontakt: "abc" })).toMatch(/e-mail nebo telefon/);
    expect(overZpravu({ ...PLATNE, text: "krátké" })).toMatch(/aspoň jednou větou/);
    expect(overZpravu(null)).toBe("Neplatný požadavek.");
    expect(overZpravu([1])).toBe("Neplatný požadavek.");
  });

  it("vyplněná past → robot", () => {
    expect(overZpravu({ ...PLATNE, web: "http://spam" })).toBe("robot");
  });

  it("pole se zkrátí a řídicí znaky zmizí (žádné vkládání hlaviček)", () => {
    const v = overZpravu({ ...PLATNE, jmeno: "Jan\r\nBcc: x@y.cz" + "a".repeat(300), text: "Řádek 1\r\nŘádek 2\u0007" }) as { jmeno: string; text: string };
    expect(v.jmeno).not.toMatch(/[\r\n]/);
    expect(v.jmeno.length).toBeLessThanOrEqual(120);
    expect(v.text).toBe("Řádek 1\nŘádek 2");
  });
});

describe("kontakt-web: e-mail", () => {
  it("předmět s prefixem, Reply-To na odesílatele, HTML escapované", () => {
    const v = overZpravu({ ...PLATNE, text: "<script>alert(1)</script> a dál" });
    const e = slozEmail(v as never, "Jobi <invite@appjobi.com>", "info@appjobi.com");
    expect(e.to).toEqual(["info@appjobi.com"]);
    expect(e.reply_to).toEqual(["jan@servis.cz"]);
    expect(String(e.subject).startsWith(PREDMET_PREFIX)).toBe(true);
    expect(String(e.subject)).toContain("Jan Novák, Servis Novák");
    expect(String(e.html)).not.toContain("<script>");
    expect(String(e.html)).toContain("&lt;script&gt;");
    expect(String(e.text)).toContain("Kontakt: jan@servis.cz");
  });

  it("bez e-mailu není reply_to", () => {
    const v = overZpravu({ ...PLATNE, kontakt: "777123456" });
    const e = slozEmail(v as never, "Jobi <invite@appjobi.com>", "info@appjobi.com");
    expect(e).not.toHaveProperty("reply_to");
  });
});

describe("kontakt-web: celý požadavek", () => {
  it("platná zpráva odejde přes Resend jednou a vrátí ok", async () => {
    const { z, odesli, zapocitej } = zavislosti();
    const r = await zpracujKontakt(zadost(PLATNE), z);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true });
    expect(r.headers.get("Access-Control-Allow-Origin")).toBe("https://appjobi.com");
    expect(odesli).toHaveBeenCalledTimes(1);
    const init = odesli.mock.calls[0][0];
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer re_test");
    const telo = JSON.parse(init.body as string);
    expect(telo.from).toBe("Jobi <invite@appjobi.com>");
    expect(telo.to).toEqual(["info@appjobi.com"]);
    // Klíč limitu je otisk, ne IP.
    const klice = zapocitej.mock.calls.map((c) => c[0]);
    expect(klice).toContain("vse");
    expect(klice.join(" ")).not.toContain("203.0.113.7");
  });

  it("past na roboty: 200, ale nic neodejde", async () => {
    const { z, odesli } = zavislosti();
    const r = await zpracujKontakt(zadost({ ...PLATNE, web: "x" }), z);
    expect(r.status).toBe(200);
    expect(odesli).not.toHaveBeenCalled();
  });

  it("neplatná pole → 400 a nic neodejde", async () => {
    const { z, odesli } = zavislosti();
    const r = await zpracujKontakt(zadost({ ...PLATNE, text: "" }), z);
    expect(r.status).toBe(400);
    expect(odesli).not.toHaveBeenCalled();
  });

  it("limit na adresu i celkový", async () => {
    for (const [klient, vse] of [[LIMIT_NA_KLIENTA_HOD + 1, 1], [1, LIMIT_CELKEM_DEN + 1]]) {
      const { z, odesli } = zavislosti({ zapocitej: vi.fn(async (k: string) => (k === "vse" ? vse : klient)) });
      const r = await zpracujKontakt(zadost(PLATNE), z);
      expect(r.status).toBe(429);
      expect(odesli).not.toHaveBeenCalled();
    }
  });

  it("příliš velké tělo, špatný typ a nevalidní JSON", async () => {
    const { z, odesli } = zavislosti();
    expect((await zpracujKontakt(zadost({ ...PLATNE, text: "x".repeat(MAX_TELO_BAJTU + 10) }), z)).status).toBe(413);
    expect((await zpracujKontakt(zadost(PLATNE, "https://appjobi.com", { "Content-Type": "text/plain" }), z)).status).toBe(415);
    expect((await zpracujKontakt(zadost("{nejson"), z)).status).toBe(400);
    expect((await zpracujKontakt(new Request("https://x/f", { method: "GET", headers: { Origin: "https://appjobi.com" } }), z)).status).toBe(405);
    expect(odesli).not.toHaveBeenCalled();
  });

  it("chybějící klíč Resendu → 503, chyba Resendu → 502", async () => {
    const bez = zavislosti({ resendKlic: undefined });
    expect((await zpracujKontakt(zadost(PLATNE), bez.z)).status).toBe(503);
    expect(bez.odesli).not.toHaveBeenCalled();

    vi.spyOn(console, "error").mockImplementation(() => {});
    const spatne = zavislosti({ odesli: vi.fn(async () => new Response("domain not verified", { status: 403 })) });
    const r = await zpracujKontakt(zadost(PLATNE), spatne.z);
    expect(r.status).toBe(502);
    expect(JSON.stringify(await r.json())).not.toContain("domain");

    const vypadek = zavislosti({ odesli: vi.fn(async () => { throw new Error("síť"); }) });
    expect((await zpracujKontakt(zadost(PLATNE), vypadek.z)).status).toBe(502);
  });
});
