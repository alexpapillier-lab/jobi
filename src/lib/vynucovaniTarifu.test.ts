import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { statusZamceni, zamceniServisu, clenJePozastaveny } from "../../supabase/functions/_shared/pristup";
import { odesliPresTwilio, rezervujSms } from "../../supabase/functions/_shared/sms";
import { chybaVyberu, stavLimitu, vychoziVyber, type LimityServisu } from "./limityServisu";

const koren = path.resolve(__dirname, "../..");
const cti = (p: string) => fs.readFileSync(path.join(koren, p), "utf-8");

/** Falešný klient: odpovědi RPC podle názvu funkce. */
function klient(odpovedi: Record<string, { data?: unknown; error?: { message: string } | null }>) {
  const volani: Array<{ fn: string; args: Record<string, unknown> }> = [];
  return {
    volani,
    rpc: async (fn: string, args: Record<string, unknown>) => {
      volani.push({ fn, args });
      const o = odpovedi[fn] ?? {};
      return { data: o.data ?? null, error: o.error ?? null };
    },
  };
}

describe("edge funkce: platné předplatné (_shared/pristup.ts)", () => {
  it("servis v pořádku → smí", async () => {
    const svc = klient({ servis_zamceni_duvod: { data: null }, clen_je_pozastaveny: { data: false } });
    expect(await zamceniServisu(svc, "s1", "u1")).toEqual({ zamceno: false });
    expect(svc.volani.map((v) => v.fn)).toEqual(["servis_zamceni_duvod", "clen_je_pozastaveny"]);
  });

  it("konec předplatného → zamčeno s důvodem a 403", async () => {
    const z = await zamceniServisu(klient({ servis_zamceni_duvod: { data: "Servis nemá platné předplatné." } }), "s1");
    expect(z).toEqual({ zamceno: true, duvod: "Servis nemá platné předplatné." });
    expect(statusZamceni(z)).toBe(403);
  });

  it("chyba dotazu → zamčeno (fail closed) a 503", async () => {
    const z = await zamceniServisu(klient({ servis_zamceni_duvod: { error: { message: "timeout" } } }), "s1");
    expect(z.zamceno).toBe(true);
    expect(statusZamceni(z)).toBe(503);
  });

  it("pozastavený člen → zamčeno, i když servis platí", async () => {
    const z = await zamceniServisu(klient({ servis_zamceni_duvod: { data: null }, clen_je_pozastaveny: { data: true } }), "s1", "u1");
    expect(z.zamceno).toBe(true);
  });

  it("veřejný ceník a sklad: limit členů/poboček se nekontroluje", async () => {
    const svc = klient({ servis_zamceni_duvod: { data: null } });
    await zamceniServisu(svc, "s1", undefined, { bezLimitu: true });
    expect(svc.volani[0]).toEqual({ fn: "servis_zamceni_duvod", args: { p_service_id: "s1", p_bez_limitu: true } });
  });

  it("pozastavený člen: chyba dotazu = pozastavený (fail closed)", async () => {
    expect(await clenJePozastaveny(klient({ clen_je_pozastaveny: { error: { message: "x" } } }), "s1", "u1")).toBe(true);
    expect(await clenJePozastaveny(klient({ clen_je_pozastaveny: { data: false } }), "s1", "u1")).toBe(false);
  });

  it("bez uživatele (API token, plánovač) se členství neověřuje", async () => {
    const svc = klient({ servis_zamceni_duvod: { data: null } });
    await zamceniServisu(svc, "s1");
    expect(svc.volani.map((v) => v.fn)).toEqual(["servis_zamceni_duvod"]);
  });
});

describe("placené edge funkce ověřují předplatné", () => {
  const placene = [
    "sms-send", "sms-provision", "automations-run", "invoice-send-email", "invoice-export",
    "api-write", "api-orders", "api-tokens-manage", "api-webhooks", "public-order-form",
    "public-catalog", "public-inventory", "statistics-report-send", "zasilka-dpd", "zasilka-ppl",
    "public-booking", "capture-upload",
  ];
  for (const f of placene) {
    it(f, () => {
      const kod = cti(`supabase/functions/${f}/index.ts`);
      expect(kod).toContain('from "../_shared/pristup.ts"');
      expect(kod).toMatch(/zamceniServisu\(/);
    });
  }

  // Funkce, které by jinak obešly konec předplatného nebo pozastavení člena.
  const dalsi: Array<[string, RegExp]> = [
    ["portal-ticket", /zamceniServisu\([^)]*bezLimitu: true/],
    ["capture-create-token", /zamceniServisu\(svc, serviceId, userId\)/],
    ["capture-claim-draft", /zamceniServisu\(svc, tokenRow\.service_id, userId\)/],
    ["public-webhook-ping", /zamceniServisu\(svc, serviceId, kdo\.user\.id\)/],
    ["team-set-capabilities", /zamceniServisu\(/],
    ["team-update-role", /zamceniServisu\(/],
    ["invite_create", /zamceniServisu\(/],
    ["invite-delete", /clenJePozastaveny\(/],
    ["team-remove-member", /clenJePozastaveny\(/],
    ["public-catalog", /bezLimitu: true/],
    ["public-inventory", /bezLimitu: true/],
  ];
  for (const [f, vzor] of dalsi) {
    it(`${f} kontroluje přístup na serveru`, () => {
      expect(cti(`supabase/functions/${f}/index.ts`)).toMatch(vzor);
    });
  }

  it("portál: čtení zakázky bez kontroly předplatného, zápisy s kontrolou", () => {
    const kod = cti("supabase/functions/portal-ticket/index.ts");
    const get = kod.indexOf('req.method === "GET"');
    const zamek = kod.indexOf("zamceniServisu(");
    expect(get).toBeGreaterThan(-1);
    expect(zamek).toBeGreaterThan(get);
  });

  it("automatizace se při zamčení pozastaví, pravidla zůstávají", () => {
    const kod = cti("supabase/functions/automations-run/index.ts");
    expect(kod).toContain("if (ctx.pozastaveno) continue;");
    expect(kod).toContain("Automatizace pozastavené");
    // Pravidla se nikde nevypínají ani nemažou.
    expect(kod).not.toMatch(/from\("automation_rules"\)\s*\.(update|delete)/);
  });
});

describe("nároky: zdroje a ruční výjimky", () => {
  it("entitlements-manage zná limit členů a píše zdroj rucne", () => {
    const kod = cti("supabase/functions/entitlements-manage/index.ts");
    expect(kod).toMatch(/KNOWN_MODULES = \[[^\]]*"members"/);
    expect(kod).toMatch(/QUOTA_MODULES = \[[^\]]*"members"/);
    expect(kod).toContain('zdroj: "rucne"');
  });

  it("nový servis má zkušební nároky se zdrojem zkusebni a zkusebni_do", () => {
    const kod = cti("supabase/functions/service-create/index.ts");
    expect(kod).toContain('zdroj: "zkusebni"');
    expect(kod).toContain("zkusebni_do: konecZkusebni");
  });

  it("zkušební moduly v SQL odpovídají service-create", () => {
    const kod = cti("supabase/functions/service-create/index.ts");
    const ts = [...(kod.match(/const TRIAL_MODULES = \[([^\]]*)\]/)?.[1] ?? "").matchAll(/"([a-z_]+)"/g)].map((m) => m[1]);
    // Platí poslední definice (tarify a doplňky 12/2026).
    const sql = cti("supabase/migrations/20261210100000_tarify_doplnky.sql");
    const pole = sql.match(/jobi_zkusebni_moduly\(\)[\s\S]*?select array\[([^\]]*)\]/)?.[1] ?? "";
    expect(pole.split(",").map((x) => x.trim().replace(/'/g, ""))).toEqual(ts);
    expect(ts.length).toBeGreaterThan(6);
  });

  it("Stripe webhook nepřepisuje ruční výjimky a uklízí jen své nároky", () => {
    const kod = cti("supabase/functions/billing-webhook/index.ts");
    expect(kod).toContain("if (rucnePlati.has(modul)) continue;");
    expect(kod).toContain('zdroj: "stripe"');
    expect(kod).not.toContain('.not("valid_until", "is", null)');
    expect(kod.match(/\.eq\("zdroj", "stripe"\)/g)?.length).toBe(2);
  });
});

const zaklad: LimityServisu = {
  limitClenu: 1,
  limitPobocek: 1,
  aktivnichClenu: 3,
  aktivnichPobocek: 2,
  vLimitu: false,
  jsemPozastaveny: false,
  smimVybirat: true,
  clenove: [
    { userId: "tech", role: "member", pozastaveno: false, jmeno: "Technik", email: null },
    { userId: "ja", role: "owner", pozastaveno: false, jmeno: "Vlastník", email: null },
    { userId: "prijem", role: "member", pozastaveno: false, jmeno: null, email: "p@x.cz" },
  ],
  pobocky: [
    { id: "b2", nazev: "Druhá", vychozi: false, pozastavena: false },
    { id: "b1", nazev: "Hlavní", vychozi: true, pozastavena: false },
  ],
};

describe("výběr aktivních členů a poboček", () => {
  it("stav obrazovky", () => {
    expect(stavLimitu(null)).toBe("ok");
    expect(stavLimitu({ ...zaklad, vLimitu: true })).toBe("ok");
    expect(stavLimitu(zaklad)).toBe("vybrat");
    expect(stavLimitu({ ...zaklad, smimVybirat: false })).toBe("cekat-na-vlastnika");
    expect(stavLimitu({ ...zaklad, vLimitu: true, jsemPozastaveny: true })).toBe("pozastaveny");
  });

  it("výchozí výběr: já a výchozí pobočka, oříznuto na limit", () => {
    expect(vychoziVyber(zaklad, "ja")).toEqual({ clenove: ["ja"], pobocky: ["b1"] });
  });

  it("bez omezení se nic neořezává", () => {
    expect(vychoziVyber({ ...zaklad, limitClenu: null, limitPobocek: null }, "ja").clenove).toHaveLength(3);
  });

  it("pravidla výběru jako na serveru", () => {
    expect(chybaVyberu(zaklad, ["ja"], ["b1"], "ja")).toBeNull();
    expect(chybaVyberu(zaklad, ["ja", "tech"], ["b1"], "ja")).toMatch(/jednoho aktivního člena/);
    expect(chybaVyberu(zaklad, ["ja"], ["b1", "b2"], "ja")).toMatch(/jednu pobočku/);
    expect(chybaVyberu(zaklad, ["tech"], ["b1"], "ja")).toMatch(/vlastník/);
    expect(chybaVyberu(zaklad, ["ja"], ["b2"], "ja")).toMatch(/Výchozí pobočka/);
    expect(chybaVyberu({ ...zaklad, limitClenu: 2, clenove: [...zaklad.clenove!, { userId: "ja2", role: "owner", pozastaveno: false, jmeno: null, email: null }] }, ["ja2", "tech"], ["b1"], "ja")).toMatch(/Sebe/);
    expect(chybaVyberu({ ...zaklad, limitClenu: 2 }, ["ja", "tech"], ["b1"], "root", true)).toBeNull();
  });
});

describe("SMS: rezervace kvóty a Twilio", () => {
  function sms(odpoved: { data?: unknown; error?: { message: string } | null }, zprav: Array<{ body: string }> = []) {
    const volani: Array<{ fn: string; args: Record<string, unknown> }> = [];
    const dotaz: Record<string, unknown> = {};
    for (const m of ["select", "eq", "is", "gte", "order"]) dotaz[m] = () => dotaz;
    dotaz.range = async () => ({ data: zprav, error: null });
    return {
      volani,
      from: () => dotaz,
      rpc: async (fn: string, args: Record<string, unknown>) => { volani.push({ fn, args }); return { data: odpoved.data ?? null, error: odpoved.error ?? null }; },
    };
  }

  it("rezervace posílá i starší zprávy bez rezervace (základ) a klíč", async () => {
    const svc = sms({ data: { vysledek: "rezervovano", id: "r1" } }, [{ body: "ahoj" }, { body: "x".repeat(170) }]);
    // deno-lint-ignore no-explicit-any
    const r = await rezervujSms(svc as any, "s1", 1, "chat:abc", "chat");
    expect(r).toEqual({ vysledek: "rezervovano", id: "r1" });
    expect(svc.volani[0].args).toMatchObject({ p_service_id: "s1", p_segmenty: 1, p_klic: "chat:abc", p_zaklad: 3, p_zdroj: "chat" });
  });

  it("vyčerpáno → srozumitelná zpráva", async () => {
    // deno-lint-ignore no-explicit-any
    const r = await rezervujSms(sms({ data: { vysledek: "vycerpano", spotrebovano: 100, limit: 100 } }) as any, "s1", 1, "k", "chat");
    expect(r.vysledek).toBe("vycerpano");
  });

  it("chyba DB → chyba (nic se neodešle)", async () => {
    // deno-lint-ignore no-explicit-any
    const r = await rezervujSms(sms({ error: { message: "timeout" } }) as any, "s1", 1, "k", "chat");
    expect(r.vysledek).toBe("chyba");
  });

  const p = { accountSid: "AC1", authToken: "t", from: "+420", to: "+420777", body: "x" };
  const odpoved = (status: number, telo: unknown) => (async () => new Response(JSON.stringify(telo), { status })) as unknown as typeof fetch;

  it("Twilio přijal → odeslano", async () => {
    expect(await odesliPresTwilio(p, odpoved(201, { sid: "SM1", status: "queued" }))).toEqual({ vysledek: "odeslano", sid: "SM1", status: "queued" });
  });
  it("4xx → odmítnuto (kvóta se uvolní)", async () => {
    const r = await odesliPresTwilio(p, odpoved(400, { code: 21211, message: "invalid" }));
    expect(r.vysledek).toBe("odmitnuto");
  });
  it("5xx a 408 → nejisté (neopakovat)", async () => {
    expect((await odesliPresTwilio(p, odpoved(503, {}))).vysledek).toBe("nejiste");
    expect((await odesliPresTwilio(p, odpoved(408, {}))).vysledek).toBe("nejiste");
  });
  it("timeout / výpadek sítě → nejisté", async () => {
    const pad = (async () => { throw new DOMException("timeout", "TimeoutError"); }) as unknown as typeof fetch;
    expect((await odesliPresTwilio(p, pad)).vysledek).toBe("nejiste");
  });
});
