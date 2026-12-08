/**
 * Doručenky SMS: podpis Twilia, převod webhooku na stav, pořadí stavů
 * (shodné se SQL) a popisky v chatu. Testují se TYTÉŽ funkce z `_shared`,
 * jaké běží v edge funkcích sms-status / sms-incoming / sms-send.
 */
import { describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  kandidatiUrl,
  parametryFormulare,
  podpisTwilio,
  podpisTwilioPlati,
  stejneRetezce,
} from "../../supabase/functions/_shared/twilioPodpis";
import {
  PORADI_STAVU,
  dorucenkaZParametru,
  popisStavuSms,
  poradiStavu,
  smiPrepsatStav,
  urlDorucenek,
  vysvetleniChyby,
} from "../../supabase/functions/_shared/smsDorucenky";
import { odesliPresTwilio } from "../../supabase/functions/_shared/sms";

const SID = "SM0123456789abcdef0123456789abcdef";
const TOKEN = "testovaci-token";
const URL_STATUS = "https://projekt.supabase.co/functions/v1/sms-status";

/** Nezávislý výpočet podle dokumentace Twilia (Node crypto, ne WebCrypto). */
function podpisNode(token: string, url: string, params: Record<string, string>): string {
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join("");
  return createHmac("sha1", token).update(Buffer.from(data, "utf-8")).digest("base64");
}

describe("podpis Twilia", () => {
  const params = { MessageSid: SID, MessageStatus: "delivered", To: "+420700000000", AccountSid: "AC123" };

  it("počítá podpis stejně jako dokumentace Twilia (URL + seřazené klíč+hodnota, HMAC-SHA1, base64)", async () => {
    expect(await podpisTwilio(TOKEN, URL_STATUS, params)).toBe(podpisNode(TOKEN, URL_STATUS, params));
  });

  it("přijme platný podpis na kterékoli kandidátní URL", async () => {
    const sig = podpisNode(TOKEN, `${URL_STATUS}/`, params);
    expect(await podpisTwilioPlati(TOKEN, sig, ["https://jinde/x", URL_STATUS, `${URL_STATUS}/`], params)).toBe(true);
  });

  it("odmítne podpis jiným tokenem, změněný parametr i prázdný podpis", async () => {
    const sig = podpisNode(TOKEN, URL_STATUS, params);
    expect(await podpisTwilioPlati("jiny-token", sig, [URL_STATUS], params)).toBe(false);
    expect(await podpisTwilioPlati(TOKEN, sig, [URL_STATUS], { ...params, MessageStatus: "failed" })).toBe(false);
    expect(await podpisTwilioPlati(TOKEN, "", [URL_STATUS], params)).toBe(false);
    expect(await podpisTwilioPlati("", sig, [URL_STATUS], params)).toBe(false);
  });

  it("porovnává řetězce celé (i různé délky)", () => {
    expect(stejneRetezce("abc", "abc")).toBe(true);
    expect(stejneRetezce("abc", "abd")).toBe(false);
    expect(stejneRetezce("abc", "abcd")).toBe(false);
  });

  it("kandidáti URL: explicitní secret, SUPABASE_URL a hlavičky proxy, bez localhostu", () => {
    const req = new Request("http://kong:8000/functions/v1/sms-status", {
      method: "POST",
      headers: { "x-forwarded-host": "projekt.supabase.co", "x-forwarded-proto": "https" },
    });
    const urls = kandidatiUrl(req, "sms-status", { zUrl: "https://vlastni.example/sms-status/", supabaseUrl: "https://projekt.supabase.co/" });
    expect(urls).toContain("https://vlastni.example/sms-status");
    expect(urls).toContain(URL_STATUS);
    expect(urls).toContain(`${URL_STATUS}/`);
    expect(new Set(urls).size).toBe(urls.length);
    const lokalni = kandidatiUrl(new Request("http://localhost/functions/v1/sms-status", { headers: { host: "localhost" } }), "sms-status", {});
    expect(lokalni.some((u) => u.includes("localhost/functions"))).toBe(true); // jen z req.url
    expect(lokalni.some((u) => u.startsWith("https://localhost"))).toBe(false);
  });

  it("parametry formuláře včetně + a diakritiky", () => {
    expect(parametryFormulare("A=1&Body=Dobr%C3%BD+den&To=%2B420700000000")).toEqual({ A: "1", Body: "Dobrý den", To: "+420700000000" });
  });
});

describe("doručenka z webhooku", () => {
  it("vezme SID, stav (malými) a kód chyby", () => {
    expect(dorucenkaZParametru({ MessageSid: SID, MessageStatus: "Undelivered", ErrorCode: "30003" }))
      .toEqual({ sid: SID, status: "undelivered", chybaKod: "30003" });
  });
  it("starší názvy SmsSid / SmsStatus", () => {
    expect(dorucenkaZParametru({ SmsSid: SID, SmsStatus: "sent" })).toEqual({ sid: SID, status: "sent", chybaKod: null });
  });
  it("ErrorCode 0 nebo nesmysl = bez kódu", () => {
    expect(dorucenkaZParametru({ MessageSid: SID, MessageStatus: "delivered", ErrorCode: "0" })?.chybaKod).toBeNull();
    expect(dorucenkaZParametru({ MessageSid: SID, MessageStatus: "failed", ErrorCode: "x'; drop" })?.chybaKod).toBeNull();
  });
  it("bez platného SID nebo se stavem mimo seznam nic", () => {
    expect(dorucenkaZParametru({ MessageStatus: "delivered" })).toBeNull();
    expect(dorucenkaZParametru({ MessageSid: "neco", MessageStatus: "delivered" })).toBeNull();
    expect(dorucenkaZParametru({ MessageSid: SID, MessageStatus: "received" })).toBeNull();
  });
});

describe("pořadí stavů", () => {
  it("jde jen dopředu", () => {
    expect(smiPrepsatStav("queued", "sent")).toBe(true);
    expect(smiPrepsatStav("sent", "delivered")).toBe(true);
    expect(smiPrepsatStav(null, "queued")).toBe(true);
    expect(smiPrepsatStav("delivered", "sent")).toBe(false);
    expect(smiPrepsatStav("delivered", "delivered")).toBe(false);
    expect(smiPrepsatStav("delivered", "undelivered")).toBe(false);
    expect(smiPrepsatStav("failed", "delivered")).toBe(false);
    expect(smiPrepsatStav("queued", "nesmysl")).toBe(false);
  });

  it("shoduje se se SQL funkcí sms_stav_poradi v migraci", () => {
    const dir = join(process.cwd(), "supabase/migrations");
    const soubor = readdirSync(dir).find((f) => f.endsWith("_sms_dorucenky.sql"));
    expect(soubor).toBeTruthy();
    const sql = readFileSync(join(dir, soubor!), "utf-8");
    const zSql: Record<string, number> = {};
    for (const m of sql.matchAll(/when '([a-z]+)'\s+then (\d+)/g)) zSql[m[1]] = Number(m[2]);
    expect(zSql).toEqual(PORADI_STAVU);
    expect(poradiStavu("neznamy")).toBe(0);
  });
});

describe("URL pro StatusCallback", () => {
  it("z SUPABASE_URL, nebo explicitní secret", () => {
    expect(urlDorucenek({ supabaseUrl: "https://projekt.supabase.co/" })).toBe(URL_STATUS);
    expect(urlDorucenek({ zUrl: "https://api.example.cz/sms-status/", supabaseUrl: "https://projekt.supabase.co" })).toBe("https://api.example.cz/sms-status");
  });
  it("lokální vývoj (http, kong, localhost) callback nepředá", () => {
    expect(urlDorucenek({ supabaseUrl: "http://kong:8000" })).toBeNull();
    expect(urlDorucenek({ supabaseUrl: "https://localhost:54321" })).toBeNull();
    expect(urlDorucenek({ supabaseUrl: "http://127.0.0.1:54321" })).toBeNull();
    expect(urlDorucenek({})).toBeNull();
  });
});

describe("odesliPresTwilio předá StatusCallback", () => {
  async function teloPozadavku(statusCallback: string | null): Promise<URLSearchParams> {
    let telo = "";
    const f = (async (_url: string, init: RequestInit) => {
      telo = String(init.body);
      return new Response(JSON.stringify({ sid: SID, status: "queued" }), { status: 201 });
    }) as unknown as typeof fetch;
    const r = await odesliPresTwilio({ accountSid: "AC1", authToken: "t", from: "+420700000001", to: "+420700000002", body: "Ahoj", statusCallback }, f);
    expect(r).toEqual({ vysledek: "odeslano", sid: SID, status: "queued" });
    return new URLSearchParams(telo);
  }
  it("s URL", async () => {
    const p = await teloPozadavku(URL_STATUS);
    expect(p.get("StatusCallback")).toBe(URL_STATUS);
    expect(p.get("Body")).toBe("Ahoj");
  });
  it("bez URL parametr chybí (jako dřív)", async () => {
    expect((await teloPozadavku(null)).has("StatusCallback")).toBe(false);
  });
});

describe("popis stavu v chatu", () => {
  it("odesláno / doručeno / nedoručeno", () => {
    expect(popisStavuSms("queued").druh).toBe("odeslano");
    expect(popisStavuSms(null).text).toBe("Odesláno");
    expect(popisStavuSms("sent").druh).toBe("odeslano");
    expect(popisStavuSms("delivered")).toMatchObject({ druh: "doruceno", text: "Doručeno" });
    expect(popisStavuSms("undelivered", "30003")).toMatchObject({ druh: "nedoruceno", text: "Nedoručeno" });
    expect(popisStavuSms("failed", "30005").vysvetleni).toMatch(/neexistuje/);
    expect(popisStavuSms("canceled").druh).toBe("zruseno");
  });
  it("neznámý kód chyby se ukáže číslem", () => {
    expect(vysvetleniChyby("39999")).toContain("39999");
    expect(vysvetleniChyby(null)).toBe("Operátor zprávu nedoručil.");
  });
});
