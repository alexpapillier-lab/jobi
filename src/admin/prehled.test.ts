import { describe, expect, it } from "vitest";
import type { PlatbaServisu } from "../lib/platbyServisu";
import { cisla, odpovidaFiltru, odpovidaHledani, sestavUkoly, souhrnServisu, type Narok, type Servis } from "./prehled";

const TED = new Date(2026, 11, 20, 12, 0);
const A = "aaaaaaaa-0000-4000-8000-000000000001";
const B = "bbbbbbbb-0000-4000-8000-000000000002";

const servis = (id: string, nazev: string, dalsi: Partial<Servis> = {}): Servis => ({ service_id: id, service_name: nazev, active: true, member_count: 3, ...dalsi });
const pristup = (id: string, valid_until: string | null = null): Narok => ({ service_id: id, module: "access", active: true, valid_until });
const platba = (id: string, dalsi: Partial<PlatbaServisu> = {}): PlatbaServisu => ({
  serviceId: id, nazev: "Servis", aktivniServis: true, cenaMesicne: 990, denPlatby: 10, aktivni: true, poznamka: null,
  maNastaveni: true, obdobi: "2026-12", zaplacenoAt: null, zaplacenoCastka: null, posledniObdobi: null, vs: null, nahlasenoAt: null, ...dalsi,
});

describe("souhrn servisu", () => {
  it("zaplacený servis je v pořádku a popis říká cenu, moduly a členy", () => {
    const s = souhrnServisu(servis(A, "Alfa"), [pristup(A), { service_id: A, module: "sms", active: true, valid_until: null }], platba(A, { zaplacenoAt: "2026-12-09" }), TED);
    expect(s.stav).toBe("v_poradku");
    expect(s.popis).toBe("990 Kč měsíčně · 1 modul · 3 členové");
  });

  it("nezaplacená platba víc než 3 dny po dni platby je po splatnosti", () => {
    expect(souhrnServisu(servis(A, "Alfa"), [pristup(A)], platba(A), TED).stav).toBe("po_splatnosti");
    expect(souhrnServisu(servis(A, "Alfa"), [pristup(A)], platba(A, { denPlatby: 19 }), TED).stav).toBe("k_zaplaceni");
  });

  it("vypnutý servis má přednost před dluhem; bez přístupu a zkušební se poznají", () => {
    expect(souhrnServisu(servis(A, "Alfa", { active: false }), [pristup(A)], platba(A), TED).stav).toBe("vypnuty");
    expect(souhrnServisu(servis(A, "Alfa"), [], undefined, TED).stav).toBe("bez_pristupu");
    expect(souhrnServisu(servis(A, "Alfa"), [pristup(A, "2026-12-01T00:00:00Z")], undefined, TED).stav).toBe("bez_pristupu");
    const z = souhrnServisu(servis(A, "Alfa"), [pristup(A, "2026-12-24T00:00:00Z")], undefined, TED);
    expect(z.stav).toBe("zkusebni");
    expect(z.stitek).toBe("Zkušební do 24. 12.");
  });

  it("filtry a hledání", () => {
    const dluh = souhrnServisu(servis(A, "Žlutý kůň"), [pristup(A)], platba(A), TED);
    expect(odpovidaFiltru(dluh, "k_reseni")).toBe(true);
    expect(odpovidaFiltru(dluh, "aktivni")).toBe(true);
    expect(odpovidaFiltru(dluh, "vypnute")).toBe(false);
    expect(odpovidaHledani(dluh, "zluty kun")).toBe(true);
    expect(odpovidaHledani(dluh, "AAAAAAAA")).toBe(true);
    expect(odpovidaHledani(dluh, "modry")).toBe(false);
  });
});

describe("k vyřízení", () => {
  const servisy = [servis(A, "Alfa"), servis(B, "Beta")];

  it("řadí problémy před upozornění a míří na správnou obrazovku", () => {
    const ukoly = sestavUkoly({
      servisy,
      naroky: [pristup(A), pristup(B, "2026-12-22T12:00:00Z")],
      platby: [platba(A, { nazev: "Alfa" })],
      chyby: [
        { service_id: A, service_name: "Alfa", code: "ui.neco", created_at: "2026-12-20T08:00:00" },
        { service_id: A, service_name: "Alfa", code: "ui.neco", created_at: "2026-12-20T09:00:00" },
        { service_id: null, service_name: null, code: "stare", created_at: "2026-12-01T09:00:00" },
      ],
      sms: { kolize: [], neprirazene: [{}, {}] },
    }, TED);
    expect(ukoly.map((u) => u.klic)).toEqual([`platba:${A}`, `zkusebni:${B}`, "sms:zadrzene", "chyba:ui.neco"]);
    expect(ukoly[0].text).toBe("Alfa je 10 dní po splatnosti");
    expect(ukoly[1].cil).toEqual({ sekce: "servisy", servis: B, zalozka: "moduly" });
    expect(ukoly[2].text).toBe("2 zadržené zprávy čekají na rozhodnutí");
    expect(ukoly[3].text).toBe("ui.neco · 2× za 24 h");
  });

  it("nic nehlásí u vypnutého servisu ani u zaplacené platby", () => {
    expect(sestavUkoly({ servisy: [servis(A, "Alfa", { active: false })], naroky: [pristup(A, "2026-12-22T12:00:00Z")], platby: [platba(A)], chyby: [], sms: null }, TED)).toEqual([]);
    expect(sestavUkoly({ servisy, naroky: [pristup(A)], platby: [platba(A, { zaplacenoAt: "2026-12-10" })], chyby: [], sms: null }, TED)).toEqual([]);
  });

  it("čísla nahoře", () => {
    const platby = [platba(A, { zaplacenoAt: "2026-12-10" }), platba(B, { cenaMesicne: 500 })];
    const souhrny = servisy.map((s, i) => souhrnServisu(s, [pristup(s.service_id)], platby[i], TED));
    expect(cisla({ souhrny, platby, chyby: [] }, TED)).toEqual({ prijem: 1490, platicich: 2, zkusebnich: 0, poSplatnosti: 1, chyb24h: 0 });
  });
});
