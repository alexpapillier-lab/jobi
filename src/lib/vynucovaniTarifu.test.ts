import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { statusZamceni, zamceniServisu } from "../../supabase/functions/_shared/pristup";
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
    "public-catalog", "public-inventory", "statistics-report-send", "zasilka-dpd",
    "public-booking", "capture-upload",
  ];
  for (const f of placene) {
    it(f, () => {
      const kod = cti(`supabase/functions/${f}/index.ts`);
      expect(kod).toContain('from "../_shared/pristup.ts"');
      expect(kod).toMatch(/zamceniServisu\(/);
    });
  }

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
    const ts = JSON.parse((kod.match(/const TRIAL_MODULES = (\[[^\]]*\])/)?.[1] ?? "[]"));
    const sql = cti("supabase/migrations/20261208100000_vynucovani_tarifu.sql");
    const pole = sql.match(/jobi_zkusebni_moduly\(\)[\s\S]*?select array\[([^\]]*)\]/)?.[1] ?? "";
    expect(pole.split(",").map((x) => x.trim().replace(/'/g, ""))).toEqual(ts);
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
