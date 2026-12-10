/**
 * E-mailový report statistik musí ukázat stejná čísla jako stránka
 * Statistiky za stejné období – stejná pravidla DPH, stejné věty „Co se
 * změnilo“, členové v součtu = tržby a zisk. Data jsou smyšlená
 * (statistikyEmail.ukazka.ts).
 */
import { describe, it, expect } from "vitest";
import {
  emailReportu,
  odkazNaStatistiky,
  popisPorovnaniReportu,
  rozpracovaneStavy,
  sestavDataReportu,
  zmena,
} from "../../supabase/functions/_shared/statistikyEmail";
import { ukazkovyVstup } from "./statistikyEmail.ukazka";
import { prepocetDph, upravClena, upravDil, upravKpi, upravRadek } from "../pages/Statistics/dph";
import { sestavPostrehy } from "../pages/Statistics/coSeZmenilo";
import type { Kpis } from "../pages/Statistics/kpi";
import type { ServerClen } from "./statistikyServer";
import { obdobiZOdkazu, precistOdkazStatistik } from "../pages/Statistics/odkaz";

const zaokrouhli = (n: number) => Math.round(n * 100) / 100;

describe("DPH v e-mailovém reportu", () => {
  it("neplátce: částky beze změny, bez štítku", () => {
    const d = sestavDataReportu(ukazkovyVstup({ platce: false }));
    expect(d.kpi.obrat).toBe(121000);
    expect(d.kpi.zisk).toBe(80000);
    expect(d.dph.platce).toBe(false);
    expect(d.dph.stitek).toBeNull();
    const { html } = emailReportu(d, { zkusebni: false });
    expect(html).not.toContain("bez DPH");
  });

  it("plátce s cenami vč. DPH: tržby bez DPH s popiskem a zisk ze základu (ne nadsazený o daň)", () => {
    const d = sestavDataReportu(ukazkovyVstup({ platce: true }));
    expect(zaokrouhli(d.kpi.obrat)).toBe(100000);
    // Dřív: 121 000 − 40 000 − 1 000 = 80 000 (o daň víc). Teď: 100 000 − 40 000.
    expect(zaokrouhli(d.kpi.zisk)).toBe(60000);
    expect(zaokrouhli(d.kpi.marzePct)).toBe(60);
    expect(d.dph.stitek).toBe("bez DPH");
    const { html, text } = emailReportu(d, { zkusebni: false });
    expect(html).toContain("Částky jsou bez DPH.");
    expect(html).toMatch(/Tržby <span[^>]*>· bez DPH<\/span>/);
    expect(text).toContain("Tržby bez DPH: 100");
  });

  it("plátce s cenami bez DPH: tržby beze změny, zisk také", () => {
    const v = ukazkovyVstup({ platce: true });
    v.dph = { platce: true, cenySDph: false, sazba: 21 };
    const d = sestavDataReportu(v);
    expect(d.kpi.obrat).toBe(121000);
    expect(d.kpi.zisk).toBe(81000);
    expect(d.dph.stitek).toBe("bez DPH");
  });
});

describe("stejná čísla jako stránka Statistiky", () => {
  for (const platce of [false, true]) {
    it(`${platce ? "plátce" : "neplátce"}: KPI, žebříčky, díly a členové počítá stejný kód jako stránka`, () => {
      const v = ukazkovyVstup({ platce });
      const d = sestavDataReportu(v);
      const p = prepocetDph(v.dph, "bez");

      const k = upravKpi(v.kpi as Kpis, p);
      expect(d.kpi.obrat).toBe(k.totalRevenue);
      expect(d.kpi.zisk).toBe(k.profit);
      expect(d.kpi.marzePct).toBe(k.marginPct);
      expect(d.kpi.prumernaCena).toBe(k.averageTicketPrice);
      expect(d.kpi.slevy).toBe(k.totalDiscounts);

      const opravy = v.marzeOpravy.map((r) => upravRadek(r, p));
      const nejlepsi = [...opravy].sort((a, b) => b.margin - a.margin)[0];
      expect(d.opravy[0].nazev).toBe(nejlepsi.name);
      expect(d.opravy[0].zisk).toBe(nejlepsi.margin);
      expect(d.opravy[0].obrat).toBe(nejlepsi.revenue);

      const clen = upravClena(v.clenove[0] as unknown as ServerClen, p);
      const vEmailu = d.clenove.find((c) => c.jmeno === "Technik Jedna")!;
      expect(vEmailu.trzba).toBe(clen.trzba);
      expect(vEmailu.zisk).toBe(clen.zisk);

      const dil = upravDil(v.dily[0], p);
      expect(d.dily.top[0].marze).toBe(dil.marze);

      const postrehyStranky = sestavPostrehy({
        porovnani: "oproti říjnu",
        opravy,
        opravyPred: v.marzeOpravyPred.map((r) => upravRadek(r, p)),
        pobocky: [],
        pobockyPred: [],
        kpi: k,
        kpiPred: upravKpi(v.kpiPredchozi as Kpis, p),
      });
      expect(d.postrehy).toEqual(postrehyStranky);
    });

    it(`${platce ? "plátce" : "neplátce"}: součet členů = tržby a zisk v hlavních číslech`, () => {
      const d = sestavDataReportu(ukazkovyVstup({ platce }));
      expect(zaokrouhli(d.clenoveSoucet.trzba)).toBe(zaokrouhli(d.kpi.obrat));
      expect(zaokrouhli(d.clenoveSoucet.zisk)).toBe(zaokrouhli(d.kpi.zisk));
    });
  }
});

describe("sekce reportu", () => {
  it("rozpracované: počítá i zakázky starší než 7 dní, koncové stavy vynechá, pořadí podle nastavení", () => {
    const v = ukazkovyVstup();
    const r = rozpracovaneStavy(v.otevrene, v.stavy, v.ted);
    expect(r.pocet).toBe(14);
    expect(r.stavy.map((s) => [s.nazev, s.pocet, s.stare])).toEqual([
      ["Přijato", 6, 0],
      ["V opravě", 3, 1],
      ["Čeká na díl", 5, 3],
    ]);
    expect(r.stare).toBe(4);
    expect(r.nejstarsi[0]).toEqual({ kod: "UK26300", stav: "V opravě", dni: 28 });
  });

  it("kde se ztrácí marže: opravy pod 50 % (u plátce ze základu) od nejhorší, bez oprav bez nákladů", () => {
    // Výměna displeje: 60 500 vč. DPH → 50 000 bez DPH, náklad 26 000 → 48 %.
    expect(sestavDataReportu(ukazkovyVstup()).ztraty.nizkaMarze.map((x) => x.nazev)).toEqual(["Čištění po polití"]);
    const d = sestavDataReportu(ukazkovyVstup({ platce: true }));
    expect(d.ztraty.nizkaMarze.map((x) => x.nazev)).toEqual(["Čištění po polití", "Výměna displeje"]);
    expect(d.ztraty.bezNakladu).toBe(2);
  });

  it("medián doby opravy a nejdelší opravy", () => {
    const d = sestavDataReportu(ukazkovyVstup());
    expect(d.doba.median).toBe(2.1);
    expect(d.doba.nejdelsi[0].nazev).toBe("Čištění po polití");
  });

  it("členové: nepřiřazené zakázky na konci jako „Bez přiřazení“", () => {
    const d = sestavDataReportu(ukazkovyVstup());
    expect(d.clenove.map((c) => c.jmeno)).toEqual(["Technik Jedna", "Technik Dvě", "Bez přiřazení"]);
  });

  it("změna proti minulému období: peníze v %, marže v p. b., náklady obráceně", () => {
    expect(zmena(120, 100, "procenta")).toEqual({ text: "▲ 20\u00a0%", dobra: true });
    expect(zmena(120, 100, "procenta", true)?.dobra).toBe(false);
    expect(zmena(60, 61.5, "body")?.text).toBe("▼ 1,5\u00a0p.\u00a0b.");
    expect(zmena(5, 0, "procenta")?.text).toBe("▲ 5\u00a0Kč");
    expect(zmena(0, 0, "procenta")).toBeNull();
  });

  it("popisek porovnání jako na stránce", () => {
    expect(popisPorovnaniReportu("mesicne", new Date("2026-09-30T22:00:00Z"))).toBe("oproti říjnu");
    expect(popisPorovnaniReportu("tydne", new Date())).toBe("oproti předchozímu týdnu");
  });
});

describe("e-mail", () => {
  const d = sestavDataReportu(ukazkovyVstup({ platce: true }));
  const { html, text, predmet } = emailReportu(d, { zkusebni: true });

  it("bez JS, rozložení tabulkami, tmavý režim a šířka pro telefon", () => {
    expect(html).not.toMatch(/<script|onclick=|onload=|javascript:/i);
    expect(html).toContain('role="presentation"');
    expect(html).toContain("max-width:600px");
    expect(html).toContain('name="color-scheme" content="light dark"');
    expect(html).toContain("prefers-color-scheme: dark");
  });

  it("má všechny sekce stránky", () => {
    for (const nadpis of ["Co se změnilo oproti říjnu", "Rozpracované zakázky", "Tržby a zisk po měsících", "Kde se ztrácí marže", "Nejvýdělečnější opravy", "Nejvýdělečnější zařízení", "Díly", "Doba opravy", "Členové týmu"]) {
      expect(html).toContain(nadpis);
    }
    expect(html).toContain("déle než 7 dní");
  });

  it("odkaz Otevřít Statistiky vede na stejné období a servis", () => {
    const url = odkazNaStatistiky("00000000-0000-4000-8000-000000000001", "2026-11");
    expect(url).toBe("https://appjobi.com/servis/?statistiky=2026-11&servis=00000000-0000-4000-8000-000000000001");
    expect(html).toContain(url.replace(/&/g, "&amp;"));
    expect(text).toContain(url);
    expect(odkazNaStatistiky("x", "2026-12-rozpracovano")).toContain("statistiky=2026-12&");
  });

  it("zkušební odeslání je v předmětu a e-mailu označené", () => {
    expect(predmet).toBe("[Zkušební] Měsíční report Listopad 2026 – Ukázkový servis");
    expect(html).toContain("Zkušební odeslání");
  });

  it("jména a texty se escapují", () => {
    const v = ukazkovyVstup();
    v.servis.nazev = "<b>Servis</b>";
    v.marzeOpravy[0].name = "<img src=x>";
    const h = emailReportu(sestavDataReportu(v), { zkusebni: false }).html;
    expect(h).not.toContain("<img src=x>");
    expect(h).toContain("&lt;b&gt;Servis&lt;/b&gt;");
  });
});

describe("odkaz v aplikaci", () => {
  const now = new Date(2026, 11, 10, 12);

  it("měsíc z odkazu → posun od aktuálního měsíce", () => {
    expect(obdobiZOdkazu("2026-11", now)).toEqual({ periodType: "month", posun: -1 });
    expect(obdobiZOdkazu("2025-12", now)).toEqual({ periodType: "month", posun: -12 });
    expect(obdobiZOdkazu("2026-12", now)).toEqual({ periodType: "month", posun: 0 });
    expect(obdobiZOdkazu("2027-01", now)).toBeNull();
    expect(obdobiZOdkazu("2026-13", now)).toBeNull();
  });

  it("ISO týden z odkazu → posun od aktuálního týdne", () => {
    // 10. 12. 2026 je ve 50. týdnu; 49. týden = 30. 11. – 6. 12.
    expect(obdobiZOdkazu("2026-W49", now)).toEqual({ periodType: "week", posun: -1 });
    expect(obdobiZOdkazu("2026-W50", now)).toEqual({ periodType: "week", posun: 0 });
    // Přes přelom roku: 53. týden 2026 = 28. 12. 2026 – 3. 1. 2027.
    expect(obdobiZOdkazu("2026-W53", new Date(2027, 0, 6))).toEqual({ periodType: "week", posun: -1 });
  });

  it("čte jen platné parametry", () => {
    expect(precistOdkazStatistik("?statistiky=2026-11&servis=00000000-0000-4000-8000-000000000001")).toEqual({ klic: "2026-11", servis: "00000000-0000-4000-8000-000000000001" });
    expect(precistOdkazStatistik("?statistiky=2026-11&servis=cokoli")).toEqual({ klic: "2026-11", servis: null });
    expect(precistOdkazStatistik("?statistiky=<x>")).toBeNull();
    expect(precistOdkazStatistik("")).toBeNull();
  });
});

describe("formát změn jako na dlaždicích stránky", () => {
  it("přijaté zakázky v %, průměrná doba ve dnech, reklamace v kusech", () => {
    expect(zmena(76, 54, "procenta")?.text).toBe("▲ 41\u00a0%");
    expect(zmena(4.9, 5.3, "dny", true)).toEqual({ text: "▼ 0,4\u00a0dne", dobra: true });
    expect(zmena(3, 4, "kusy", true)).toEqual({ text: "▼ 1", dobra: true });
  });
});
