import { describe, it, expect, vi } from "vitest";

vi.mock("./supabaseClient", () => ({ supabase: null }));
vi.mock("./serviceSettingsSync", () => ({ loadServiceConfig: vi.fn(), mergeServiceConfig: vi.fn() }));

import { ukazkoveZakazky } from "./demoData";
import { chybyHodnot, slozSablony, type HodnotyPoli } from "../../supabase/functions/_shared/obory";

const stavy = { prijato: "received", rozpracovano: "repair", pripraveno: "ready", vydano: "completed" };

describe("ukázkové zakázky", () => {
  const zakazky = ukazkoveZakazky(stavy, Date.parse("2026-12-07T10:00:00Z"));

  it("jsou označené jako ukázka", () => {
    expect(zakazky.length).toBeGreaterThan(0);
    for (const z of zakazky) expect(z.ukazka).toBe(true);
  });

  it("nemají žádný kontakt, zákazníka ani firmu – nic se nemá kam poslat", () => {
    for (const z of zakazky) {
      for (const k of ["customer_phone", "customer_email", "customer_id", "firma_id", "customer_ico", "external_id"]) {
        expect(z[k], `ukázka nesmí mít ${k}`).toBeUndefined();
      }
    }
  });

  it("v textech není nic, co vypadá jako telefon nebo e-mail", () => {
    const text = JSON.stringify(zakazky);
    expect(text).not.toMatch(/\+?\d{3}[ ]?\d{3}[ ]?\d{3}/);
    expect(text).not.toMatch(/@/);
  });

  it("drží značení, podle kterého migrace poznala starší ukázky", () => {
    for (const z of zakazky) {
      expect(String(z.customer_name)).toMatch(/^Ukázka – /);
      expect(String(z.notes)).toContain("(ukázková zakázka)");
    }
  });
});

describe("ukázka podle oboru", () => {
  const ted = Date.parse("2026-12-07T10:00:00Z");
  const typyKol = slozSablony(["kola"]).typyZarizeni;

  it("servis bez typů dostane telefony bez typu zařízení", () => {
    const z = ukazkoveZakazky(stavy, ted, []);
    expect(String(z[0].title)).toContain("iPhone");
    expect(z[0].device_type).toBeUndefined();
  });

  it("servis kol dostane kola s platnými hodnotami polí", () => {
    const z = ukazkoveZakazky(stavy, ted, typyKol);
    expect(z.map((x) => x.device_type)).toEqual(["kolo", "elektrokolo", "kolo", "kolo"]);
    for (const x of z) {
      const typ = typyKol.find((t) => t.id === x.device_type)!;
      expect(chybyHodnot(typ, x.device_fields as HodnotyPoli)).toEqual({});
    }
    expect((z[1].device_fields as HodnotyPoli).kapacita_baterie).toMatchObject({ v: 625, j: "Wh" });
  });

  it("typ, který servis nemá (nebo archivoval), se nevyplní", () => {
    const bezElektrokola = typyKol.map((t) => (t.id === "elektrokolo" ? { ...t, archivovano: true } : t));
    const z = ukazkoveZakazky(stavy, ted, bezElektrokola);
    expect(z[1].device_type).toBeUndefined();
    expect(z[0].device_type).toBe("kolo");
  });

  it("každý obor drží pravidla ukázky", () => {
    for (const obor of ["elektronika", "spotrebice", "kola", "naradi", "hodinky", "ostatni"] as const) {
      const typy = slozSablony([obor]).typyZarizeni;
      const z = ukazkoveZakazky(stavy, ted, typy);
      expect(z).toHaveLength(4);
      expect(z[0].device_type, obor).toBeDefined();
      const text = JSON.stringify(z);
      expect(text).not.toMatch(/\+?\d{3}[ ]?\d{3}[ ]?\d{3}/);
      expect(text).not.toMatch(/@/);
      for (const x of z) {
        expect(String(x.customer_name)).toMatch(/^Ukázka – /);
        expect(String(x.notes)).toContain("(ukázková zakázka)");
        const typ = typy.find((t) => t.id === x.device_type);
        if (typ) expect(chybyHodnot(typ, x.device_fields as HodnotyPoli)).toEqual({});
      }
    }
  });
});
