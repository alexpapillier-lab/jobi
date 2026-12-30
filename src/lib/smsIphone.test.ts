import { describe, expect, it, vi } from "vitest";
import { HLASKA_IPHONE_NESPAROVANY, cisloProOdeslani, odesliSms, rozborSms, type SmsRpc } from "../../supabase/functions/_shared/sms";
import { druhStavu, duvodTelefonu, naposledySeOzval, odkazParovani, telefonyProPobocku, udajeTelefonu, varovaniTelefonu, type TelefonStav, type ZdraviTelefonu } from "./smsIphone";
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

describe("cisloProOdeslani", () => {
  it("předá zakázku a rozliší odpověď v chatu od automatické zprávy", async () => {
    const svc = db(async () => ({ data: { cislo: "+420601000082", druh: "iphone" }, error: null }));
    expect(await cisloProOdeslani(svc, "s", { telefon: "+420601000001", ticketId: "t" })).toEqual({ cislo: "+420601000082", druh: "iphone" });
    expect(svc.rpc).toHaveBeenCalledWith("sms_cislo_pro_odeslani", { p_service: "s", p_telefon: "+420601000001", p_ticket: "t", p_odpoved: false });
  });
  it("chyba databáze neznamená „servis SMS nemá“", async () => {
    expect(await cisloProOdeslani(db(async () => ({ data: null, error: { message: "x" } })), "s", { telefon: "x" })).toBe("chyba");
    expect(await cisloProOdeslani(db(async () => ({ data: null, error: null })), "s", { telefon: "x" })).toBeNull();
  });
});

describe("diakritika z vlastního čísla", () => {
  const text = "Vaše zakázka je hotová – můžete si ji vyzvednout.";
  it("z iPhonu zůstanou háčky a čárky i v podpisu a dovětku, pomlčka se zjednoduší", () => {
    expect(rozborSms(text, "Servis Žižkov", true, { diakritika: true }).text)
      .toBe("Vaše zakázka je hotová - můžete si ji vyzvednout.\n- Servis Žižkov\nPro odhlášení odpovězte STOP.");
  });
  it("výsledek se podruhé nepodepíše ani neprodlouží o další dovětek", () => {
    const r = rozborSms(text, "Servis Žižkov", true, { diakritika: true }).text;
    expect(rozborSms(r, "Servis Žižkov", true, { diakritika: true }).text).toBe(r);
  });
  it("z čísla Jobi beze změny bez diakritiky", () => {
    expect(rozborSms(text, "Servis Žižkov", false).text).toBe("Vase zakazka je hotova - muzete si ji vyzvednout.\n- Servis Zizkov");
  });
});

describe("ikonka telefonu", () => {
  const t = (branch_id: string | null): TelefonStav => ({ branch_id, pobocka: branch_id, naposledy_at: null, online: true, pripraveno: true, ceka: 0 });
  it("rozliší připojený, spící a nepřipravený telefon", () => {
    expect(druhStavu({ online: true, pripraveno: true })).toBe("pripojeno");
    expect(druhStavu({ online: false, pripraveno: true })).toBe("probudit");
    expect(druhStavu({ online: true, pripraveno: false })).toBe("nemuze");
  });
  it("pobočka hlídá svůj telefon, jinak telefon celého servisu", () => {
    const vse = [t(null), t("praha"), t("brno")];
    expect(telefonyProPobocku(vse, null)).toHaveLength(3);
    expect(telefonyProPobocku(vse, "praha").map((x) => x.branch_id)).toEqual(["praha"]);
    expect(telefonyProPobocku(vse, "plzen").map((x) => x.branch_id)).toEqual([null]);
    expect(telefonyProPobocku([t("brno")], "praha")).toEqual([]);
  });
});

describe("kondice telefonu", () => {
  const z = (x: Partial<ZdraviTelefonu> = {}): ZdraviTelefonu => ({ rezim: "server", baterie: 80, nabijeni: true, usporny: false, oznameni: true, zvuk_chyba: false, duvod: null, verze: "1.0 (4)", ...x });
  it.each<[string, Partial<ZdraviTelefonu>, RegExp | null]>([
    ["v pořádku", {}, null],
    ["slabá baterie bez nabíječky", { baterie: 19, nabijeni: false }, /slabou baterii/],
    ["slabá baterie na nabíječce", { baterie: 5 }, null],
    ["20 % se zvukem ještě stačí", { rezim: "zvuk", baterie: 20, nabijeni: false }, null],
    ["probouzení mimo nabíječku nemusí fungovat ani s plnou baterií", { baterie: 100, nabijeni: false }, /není na nabíječce/],
    ["nízká spotřeba při probouzení", { usporny: true }, /nízké spotřeby/],
    ["nízká spotřeba se zvukem nevadí", { rezim: "zvuk", usporny: true }, null],
    ["vypnutá oznámení při probouzení", { oznameni: false }, /oznámení/],
    ["vypnutá oznámení se zvukem nevadí", { rezim: "zvuk", oznameni: false }, null],
    ["zvuk nejde spustit", { rezim: "zvuk", zvuk_chyba: true }, /Zvuk na pozadí/],
    ["neznámé údaje nejsou varování", { baterie: null, nabijeni: null, usporny: null, oznameni: null, zvuk_chyba: null }, null],
  ])("%s", (_n, x, vzor) => {
    const v = varovaniTelefonu(z(x));
    expect(v).toHaveLength(vzor ? 1 : 0);
    if (vzor) expect(v[0]).toMatch(vzor);
  });
  it("starší aplikace bez kondice nic netvrdí", () => {
    expect(varovaniTelefonu(null)).toEqual([]);
    expect(udajeTelefonu(undefined)).toEqual([]);
    expect(duvodTelefonu(null)).toMatch(/^Zkontrolujte signál/);
  });
  it("ukáže jen to, co telefon nahlásil", () => {
    expect(udajeTelefonu(z({ baterie: null, nabijeni: null, verze: null }))).toEqual(["Režim nízké spotřeby: vypnutý", "Když je telefon zamčený: Probuzení z Jobi", "Oznámení: povolená"]);
    expect(duvodTelefonu(z({ duvod: "sim" }))).toBe("V telefonu není aktivní SIM karta.");
  });
  it("u spícího telefonu přizná, z kdy údaje jsou", () => {
    const ted = Date.parse("2027-03-04T12:00:00Z");
    expect(naposledySeOzval("2027-03-04T11:55:00Z", true, ted)).toBe("");
    expect(naposledySeOzval("2027-03-04T08:00:00Z", true, ted)).toMatch(/^Naposledy se ozval/);
    expect(naposledySeOzval("2027-03-04T11:55:00Z", false, ted)).toMatch(/^Naposledy se ozval/);
  });
});
