import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { coZkontrolovat, dalsiDotazMs, fazeZkousky, nactiKrok, platnyKod, posliZkousku, ulozKod, ulozKrok, type Zkouska } from "./smsIphoneZkouska";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("./supabaseClient", () => ({ supabase: { rpc } }));

const z = (p: Partial<Zkouska> = {}): Zkouska => ({ telefon: "+420601000611", status: "accepted", chyba_kod: null, kdy: "2027-03-04T10:00:00Z", stari_s: 5, vyzvednuto: false, odpoved: false, ...p });
const ok = { online: true, pripraveno: true };

describe("průběh zkušební SMS", () => {
  it("čeká → odesílá → odesláno → odpověď", () => {
    expect(fazeZkousky(z())).toBe("ceka");
    expect(fazeZkousky(z({ vyzvednuto: true }))).toBe("posila");
    expect(fazeZkousky(z({ vyzvednuto: true, status: "sent" }))).toBe("odeslano");
    expect(fazeZkousky(z({ status: "sent", odpoved: true }))).toBe("odpoved");
    expect(fazeZkousky(z({ status: "failed", chyba_kod: "iphone_odmitnuto" }))).toBe("chyba");
  });
  it("odpověď platí, i když telefon odeslání nestihl potvrdit", () => {
    expect(fazeZkousky(z({ status: "failed", chyba_kod: "iphone_nejiste", odpoved: true }))).toBe("odpoved");
  });
  it("ptá se jen dokud je na co čekat", () => {
    expect(dalsiDotazMs(null)).toBeNull();
    expect(dalsiDotazMs(z())).toBe(3000);
    expect(dalsiDotazMs(z({ status: "sent", stari_s: 3600 }))).toBe(20_000);
    expect(dalsiDotazMs(z({ status: "sent", stari_s: 90_000 }))).toBeNull();
    expect(dalsiDotazMs(z({ odpoved: true }))).toBeNull();
    expect(dalsiDotazMs(z({ status: "failed" }))).toBeNull();
  });
  it("radí podle toho, co telefonu chybí", () => {
    expect(coZkontrolovat(z(), ok)).toEqual([]);
    expect(coZkontrolovat(z(), { online: false, pripraveno: true }).join()).toContain("Otevřete v iPhonu");
    expect(coZkontrolovat(z(), { online: true, pripraveno: false }).join()).toContain("výchozí aplikace");
    expect(coZkontrolovat(z({ stari_s: 90 }), ok).join()).toContain("Připraveno");
    expect(coZkontrolovat(z({ status: "sent", stari_s: 30 }), ok)).toEqual([]);
    expect(coZkontrolovat(z({ status: "sent", stari_s: 300 }), ok).join()).toContain("iMessage");
    expect(coZkontrolovat(z({ status: "sent", odpoved: true, stari_s: 300 }), ok)).toEqual([]);
    for (const kod of ["iphone_offline", "iphone_odmitnuto", "iphone_nejiste", "iphone_odpojen", null]) {
      expect(coZkontrolovat(z({ status: "failed", chyba_kod: kod }), ok).length).toBeGreaterThan(0);
    }
  });
});

describe("odeslání", () => {
  beforeEach(() => rpc.mockReset());
  const klic = (i: number) => (rpc.mock.calls[i][1] as { p_klic: string }).p_klic;
  it("opakování po výpadku nese stejný klíč, nová zkouška po úspěchu jiný", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: "síť" } });
    await expect(posliZkousku("s", null, "601 000 611", true)).rejects.toThrow("síť");
    rpc.mockResolvedValue({ data: { vysledek: "ok" }, error: null });
    await posliZkousku("s", null, "601000611", true);
    await posliZkousku("s", null, "601000611", true);
    expect(klic(1)).toBe(klic(0));
    expect(klic(2)).not.toBe(klic(0));
  });
  it("pojistka platformy řekne proč", async () => {
    rpc.mockResolvedValue({ data: { vysledek: "pojistka", duvod: "strop_minuta_servis" }, error: null });
    await expect(posliZkousku("s", null, "601000612", true)).rejects.toThrow("příliš mnoho SMS");
  });
});

describe("pokračování po přerušení", () => {
  const ulozeno = new Map<string, string>();
  beforeEach(() => {
    ulozeno.clear();
    vi.stubGlobal("window", { localStorage: { getItem: (k: string) => ulozeno.get(k) ?? null, setItem: (k: string, v: string) => ulozeno.set(k, v), removeItem: (k: string) => ulozeno.delete(k) } });
  });
  it("pamatuje si krok zvlášť pro každou pobočku", () => {
    expect(nactiKrok("s", null, false)).toBeNull();
    ulozKrok("s", "praha", 2);
    expect(nactiKrok("s", "praha", false)).toBe(2);
    expect(nactiKrok("s", null, false)).toBeNull();
  });
  it("rozpracované párování pokračuje i z jiného počítače; bez čísla se vrátí k číslu", () => {
    expect(nactiKrok("s", null, true)).toBe(4);
    ulozKrok("s", null, 4);
    expect(nactiKrok("s", null, false)).toBe(3);
  });
  it("kód přežije zavření Nastavení, po vypršení už se neukáže a na disk se nikdy nezapíše", () => {
    ulozKod("s", null, "ABCDE-FGH23", 0);
    expect(platnyKod("s", null, 14 * 60_000)?.kod).toBe("ABCDE-FGH23");
    expect(platnyKod("s", null, 15 * 60_000)).toBeNull();
    expect([...ulozeno.values()].join()).not.toContain("ABCDE");
  });
});

it("hlášky databáze mají anglický překlad", () => {
  const sql = readFileSync("supabase/migrations/20270304150000_sms_iphone_zkouska.sql", "utf8");
  const en = JSON.parse(readFileSync("src/i18n/en.json", "utf8")) as Record<string, string>;
  const chybi = [...sql.matchAll(/raise exception '([^']+)'/g)].map((m) => m[1]).filter((t) => !en[t]);
  expect(chybi).toEqual([]);
});
