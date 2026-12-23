import { describe, expect, it } from "vitest";
import { textJineFirmy, zamekFirmy, type VydanyDoklad } from "./vydaneDoklady";

/* Zámek firmy zakázky vydaným dokladem (migrace 20270202100000). */
const doklad = (firmaId: string | null, vydanoAt: string, zpusob: VydanyDoklad["zpusob"] = "tisk"): VydanyDoklad =>
  ({ druh: zpusob === "web" ? "souhlas_web" : "zakazkovy_list", zpusob, firmaId, vydanoAt });

describe("zámek firmy vydaným dokladem", () => {
  it("bez dokladu není zamčeno a nic se nehlásí", () => {
    expect(zamekFirmy([], "f1")).toEqual({ zamceno: false, od: null, posledni: null, jinaFirma: false });
  });

  it("doklad na firmu zakázky: zamčeno od prvního dokladu, bez výstrahy", () => {
    const z = zamekFirmy([doklad("f1", "2027-01-05T10:00:00Z"), doklad("f1", "2027-01-03T09:00:00Z")], "f1");
    expect(z).toMatchObject({ zamceno: true, od: "2027-01-03T09:00:00Z", jinaFirma: false });
  });

  it("hlavní firma: null na dokladu i na zakázce se shoduje", () => {
    expect(zamekFirmy([doklad(null, "2027-01-03T09:00:00Z")], null).jinaFirma).toBe(false);
    expect(zamekFirmy([doklad(null, "2027-01-03T09:00:00Z")], undefined).jinaFirma).toBe(false);
  });

  it("ruční změna firmy po tisku: je potřeba nový list; po novém tisku výstraha zmizí", () => {
    const stare = doklad("f1", "2027-01-03T09:00:00Z");
    expect(zamekFirmy([stare], "f2").jinaFirma).toBe(true);
    expect(zamekFirmy([stare], null).jinaFirma).toBe(true);
    // Rozhoduje poslední doklad bez ohledu na pořadí v poli.
    expect(zamekFirmy([stare, doklad("f2", "2027-01-04T09:00:00Z")], "f2").jinaFirma).toBe(false);
  });

  it("text výstrahy rozlišuje papír a souhlas z webu", () => {
    expect(textJineFirmy(doklad("f1", "2027-01-03T09:00:00Z"), "Opravy B s.r.o.")).toMatch(/^Vydaný doklad je na firmu Opravy B s\.r\.o\..*vytiskněte nový zakázkový list\.$/);
    expect(textJineFirmy(doklad("f1", "2027-01-03T09:00:00Z", "web"), "Opravy B s.r.o.")).toMatch(/na webu odsouhlasil/);
  });
});
