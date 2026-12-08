import { afterEach, describe, expect, it, vi } from "vitest";
import { jeNarust, minutOdHlidace, podnetyBezpecnosti } from "../../supabase/functions/_shared/bezpecnost";
import { rezervujSms, zpravaPojistky } from "../../supabase/functions/_shared/sms";
// @ts-expect-error -- Worker je čistý JS bez typů
import worker from "../../infra/cloudflare/jobi-api-worker.js";

const ted = new Date("2026-12-08T12:00:00Z");
const klid = {
  okno_minut: 60,
  sms: { okno: 1, tyden: 20, prah: 50, vypnuto: false },
  email: { okno: 3, tyden: 300, prah: 80, vypnuto: false },
  zablokovano: [],
  api_tokeny: [],
  role: [],
  sms_bez_stropu: [],
  hlidac: { posledni: "2026-12-08T11:50:00Z", max_minut: 60 },
};

describe("bezpečnostní poplachy (alerts-check)", () => {
  it("běžný provoz = žádný poplach", () => {
    expect(podnetyBezpecnosti(klid, ted)).toEqual([]);
  });

  it("náhlý nárůst: práh, nebo násobek týdenního průměru", () => {
    expect(jeNarust(50, 0, 60, 50)).toBe(true); // nad prahem
    expect(jeNarust(12, 0, 60, null)).toBe(true); // z nuly na 12 za hodinu
    expect(jeNarust(9, 0, 60, null)).toBe(false); // pod absolutním minimem
    expect(jeNarust(12, 168 * 10, 60, null)).toBe(false); // běžně 10/h
    const p = podnetyBezpecnosti({ ...klid, sms: { okno: 40, tyden: 7, prah: 50, vypnuto: false } }, ted);
    expect(p.map((x) => x.druh)).toEqual(["bezpecnost:narust_sms"]);
  });

  it("pojistka nad stropem je poplach, vypínač ne", () => {
    const p = podnetyBezpecnosti({ ...klid, zablokovano: [
      { kanal: "sms", duvod: "vypnuto", pocet: 30, servisu: 3 },
      { kanal: "email", duvod: "strop_den_servis", pocet: 4, servisu: 1 },
    ] }, ted);
    expect(p).toHaveLength(1);
    expect(p[0].druh).toBe("bezpecnost:pojistka");
    expect(p[0].nadpis).toContain("4×");
  });

  it("nový API token, nová role, SMS bez stropu – stálé druhy kvůli tlumení", () => {
    const p = podnetyBezpecnosti({
      ...klid,
      api_tokeny: [{ service_id: "aaaaaaaa-1", nazev: "Web", scopes: ["read"], at: "2026-12-08T11:30:00Z" }],
      role: [{ service_id: "bbbbbbbb-1", user_id: "cccccccc-1", akce: "update", pred: "member", po: "admin", kdo_role: "service_role", at: "2026-12-08T11:40:00Z" }],
      sms_bez_stropu: [{ service_id: "dddddddd-1", kdo_role: "postgres", at: "2026-12-08T11:45:00Z" }],
    }, ted);
    expect(p.map((x) => x.druh)).toEqual(["bezpecnost:api_token", "bezpecnost:role", "bezpecnost:sms_bez_stropu"]);
    expect(p[1].podrobnosti[0]).toContain("member → admin");
    // Žádné celé identifikátory ani tajemství v e-mailu.
    expect(JSON.stringify(p)).not.toMatch(/aaaaaaaa-1|cccccccc-1/);
  });

  it("ztichlý hlídač", () => {
    expect(minutOdHlidace("2026-12-08T10:00:00Z", ted)).toBe(120);
    expect(minutOdHlidace(null, ted)).toBeNull();
    const p = podnetyBezpecnosti({ ...klid, hlidac: { posledni: "2026-12-08T10:00:00Z", max_minut: 60 } }, ted);
    expect(p.map((x) => x.druh)).toEqual(["bezpecnost:hlidac_nebezi"]);
    expect(p[0].nadpis).toContain("120 minut");
    expect(podnetyBezpecnosti({ ...klid, hlidac: { posledni: null, max_minut: 60 } }, ted)[0].nadpis).toContain("nikdy");
    expect(podnetyBezpecnosti({ ...klid, hlidac: { posledni: null, max_minut: null } }, ted)).toEqual([]);
  });
});

describe("pojistka SMS (sms_rezervuj)", () => {
  it("výsledek pojistka → hláška pro obsluhu, nic o stropech jiných servisů", async () => {
    const svc = {
      from: () => {
        const d: Record<string, unknown> = {};
        for (const m of ["select", "eq", "is", "gte", "order"]) d[m] = () => d;
        d.range = async () => ({ data: [], error: null });
        return d;
      },
      rpc: async () => ({ data: { vysledek: "pojistka", duvod: "strop_minuta_servis", pocet: 20, strop: 20 }, error: null }),
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r = await rezervujSms(svc as any, "s1", 1, "k", "chat");
    expect(r).toEqual({ vysledek: "pojistka", duvod: "strop_minuta_servis", zprava: zpravaPojistky("strop_minuta_servis") });
    expect(zpravaPojistky("vypnuto")).toContain("pozastavené");
  });
});

describe("Worker jobi-api: Cron Trigger spouští hlídače", () => {
  afterEach(() => vi.unstubAllGlobals());
  const ctx = () => { const sliby: Promise<unknown>[] = []; return { sliby, waitUntil: (p: Promise<unknown>) => sliby.push(p) }; };

  it("každých 15 minut hlidac.yml, každých 10 minut uptime.yml přes workflow_dispatch", async () => {
    const f = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", f);
    for (const [cron, soubor] of [["*/15 * * * *", "hlidac.yml"], ["*/10 * * * *", "uptime.yml"]]) {
      const c = ctx();
      await worker.scheduled({ cron }, { GITHUB_DISPATCH_TOKEN: "t" }, c);
      await Promise.all(c.sliby);
      const [url, init] = f.mock.calls.at(-1) as unknown as [string, RequestInit];
      expect(url).toBe(`https://api.github.com/repos/alexpapillier-lab/jobi/actions/workflows/${soubor}/dispatches`);
      expect(JSON.parse(init.body as string)).toEqual({ ref: "main" });
      expect((init.headers as Record<string, string>).Authorization).toBe("Bearer t");
    }
  });

  it("bez tokenu se nic nevolá", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    const chyba = vi.spyOn(console, "error").mockImplementation(() => {});
    const c = ctx();
    await worker.scheduled({ cron: "*/15 * * * *" }, {}, c);
    await Promise.all(c.sliby);
    expect(f).not.toHaveBeenCalled();
    expect(chyba).toHaveBeenCalled();
    chyba.mockRestore();
  });
});

import { zmenyStropu } from "../admin/provoz/pojistkyModel";

describe("Owner → Provoz → Pojistky: formulář stropů", () => {
  const puvodni = { strop_den_platforma: 500, strop_den_servis: 150, strop_minuta_platforma: 60, strop_minuta_servis: 20, poplach_hodina: 50 };
  const formular = { strop_den_platforma: "500", strop_den_servis: "150", strop_minuta_platforma: "60", strop_minuta_servis: "20", poplach_hodina: "50" };
  it("posílá jen změněná pole, prázdné = bez stropu", () => {
    expect(zmenyStropu(puvodni, formular)).toEqual({});
    expect(zmenyStropu(puvodni, { ...formular, strop_den_servis: "300", strop_minuta_platforma: "" })).toEqual({ strop_den_servis: 300, strop_minuta_platforma: null });
  });
  it("neplatné hodnoty odmítne", () => {
    expect(zmenyStropu(puvodni, { ...formular, poplach_hodina: "0" })).toBeNull();
    expect(zmenyStropu(puvodni, { ...formular, strop_den_servis: "1.5" })).toBeNull();
  });
});
