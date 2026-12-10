/**
 * Smyšlená data pro test a náhled e-mailového reportu statistik.
 * Žádná skutečná data – jména, kódy a částky jsou vymyšlené.
 * Čísla drží pohromadě: součet členů = tržby a zisk v KPI.
 */
import type { VstupReportu, KpiSurove } from "../../supabase/functions/_shared/statistikyEmail.ts";

const kpi = (o: Partial<KpiSurove>): KpiSurove => ({
  totalTickets: 0, issuedTickets: 0, totalRevenue: 0, totalCosts: 0, totalDiscounts: 0, profit: 0, marginPct: 0,
  entriesWithoutCost: 0, entriesMissingPurchasePrice: 0, averageTicketPrice: 0, averageTicketDurationDays: 0, ...o,
});

const radek = (key: string, name: string, count: number, revenue: number, cost: number, noCostData = false) => ({
  key, name, count, revenue, cost, margin: revenue - cost, marginPct: revenue > 0 ? ((revenue - cost) / revenue) * 100 : 0, noCostData,
});

/** Tržby ze zakázek (s DPH u plátce s cenami vč. DPH): 121 000, náklady 40 000, slevy 1 000. */
export function ukazkovyVstup(o: { platce?: boolean } = {}): VstupReportu {
  const ted = new Date("2026-12-01T06:00:00Z");
  return {
    obdobi: {
      frekvence: "mesicne",
      nazev: "Listopad 2026",
      predchoziNazev: "Říjen 2026",
      klic: "2026-11",
      od: new Date("2026-10-31T23:00:00Z"),
      do: new Date("2026-11-30T23:00:00Z"),
      predchoziOd: new Date("2026-09-30T22:00:00Z"),
    },
    rozsah: "1. 11. – 30. 11. 2026",
    serviceId: "00000000-0000-4000-8000-000000000001",
    servis: { nazev: "Ukázkový servis", ico: "12345678", email: "servis@example.com", telefon: "+420 600 000 000" },
    vygenerovano: "1. 12. 2026 07:00",
    dph: o.platce ? { platce: true, cenySDph: true, sazba: 21 } : { platce: false, cenySDph: true, sazba: 21 },
    kpi: kpi({ totalTickets: 64, issuedTickets: 58, totalRevenue: 121000, totalCosts: 40000, totalDiscounts: 1000, profit: 80000, marginPct: (80000 / 121000) * 100, entriesWithoutCost: 2, entriesMissingPurchasePrice: 1, averageTicketPrice: 121000 / 58, averageTicketDurationDays: 3.4 }),
    kpiPredchozi: kpi({ totalTickets: 55, issuedTickets: 51, totalRevenue: 102000, totalCosts: 33000, totalDiscounts: 1500, profit: 67500, marginPct: (67500 / 102000) * 100, averageTicketPrice: 2000, averageTicketDurationDays: 4.1 }),
    reklamace: { ted: 2, pred: 3 },
    rozpracovano: { pocet: 14, nacenenych: 9, prijem: 24200 },
    otevrene: [
      ...Array.from({ length: 6 }, (_, i) => ({ code: `UK26${String(100 + i)}`, status: "received", created_at: "2026-11-28T10:00:00Z", status_changed_at: null })),
      ...Array.from({ length: 5 }, (_, i) => ({ code: `UK26${String(200 + i)}`, status: "waiting_parts", created_at: "2026-11-10T10:00:00Z", status_changed_at: i < 3 ? "2026-11-12T10:00:00Z" : "2026-11-29T10:00:00Z" })),
      ...Array.from({ length: 3 }, (_, i) => ({ code: `UK26${String(300 + i)}`, status: "in_progress", created_at: "2026-11-27T10:00:00Z", status_changed_at: i === 0 ? "2026-11-02T10:00:00Z" : "2026-11-30T10:00:00Z" })),
      { code: "UK26999", status: "done", created_at: "2026-11-01T10:00:00Z", status_changed_at: null },
    ],
    stavy: [
      { key: "received", label: "Přijato", bg: "#60A5FA", is_final: false },
      { key: "in_progress", label: "V opravě", bg: "#F59E0B", is_final: false },
      { key: "waiting_parts", label: "Čeká na díl", bg: "#A78BFA", is_final: false },
      { key: "done", label: "Vydáno", bg: "#22C55E", is_final: true },
    ],
    marzeOpravy: [
      radek("id:1", "Výměna displeje", 22, 60500, 26000),
      radek("id:2", "Výměna baterie", 18, 27000, 7000),
      radek("id:3", "Čištění po polití", 9, 13500, 7000),
      radek("id:4", "Výměna konektoru", 6, 12100, 0, true),
      radek("id:5", "Diagnostika", 8, 9000, 0),
    ],
    marzeOpravyPred: [
      radek("id:1", "Výměna displeje", 20, 54000, 22000),
      radek("id:2", "Výměna baterie", 12, 18000, 5000),
      radek("id:3", "Čištění po polití", 9, 13000, 4000),
      radek("id:5", "Diagnostika", 8, 9000, 0),
    ],
    marzeZarizeni: [
      radek("Telefon A", "Telefon A", 25, 55000, 18000),
      radek("Telefon B", "Telefon B", 15, 30000, 11000),
      radek("Tablet C", "Tablet C", 8, 21000, 8000),
      radek("Notebook D", "Notebook D", 4, 15000, 3000),
    ],
    marzeZarizeniPred: [radek("Telefon A", "Telefon A", 22, 50000, 17000), radek("Telefon B", "Telefon B", 15, 29000, 10000)],
    marzePobocky: [],
    marzePobockyPred: [],
    mesice: [
      { rok: 2026, mesic: 5, revenue: 88000, margin: 55000, count: 47 },
      { rok: 2026, mesic: 6, revenue: 95000, margin: 61000, count: 50 },
      { rok: 2026, mesic: 7, revenue: 79000, margin: 49000, count: 44 },
      { rok: 2026, mesic: 8, revenue: 99000, margin: 64000, count: 52 },
      { rok: 2026, mesic: 9, revenue: 102000, margin: 67500, count: 55 },
      { rok: 2026, mesic: 10, revenue: 121000, margin: 80000, count: 64 },
    ],
    dily: [
      { productId: "p1", name: "Displej typ A", kusu: 14, zakazek: 14, naklad: 16800, bezCeny: 0, prodej: 36300, nakladProMarzi: 16800 },
      { productId: "p2", name: "Baterie typ B", kusu: 18, zakazek: 18, naklad: 5400, bezCeny: 0, prodej: 14520, nakladProMarzi: 5400 },
      { productId: "p3", name: "Konektor C", kusu: 6, zakazek: 6, naklad: 0, bezCeny: 6, prodej: 0, nakladProMarzi: 0 },
    ],
    dilySouhrn: { kusu: 38, druhu: 3, naklad: 22200, bezCeny: 6, prodej: 50820, nakladProMarzi: 22200 },
    doba: { pocet: 58, prumer: 3.4, median: 2.1 },
    dobaOpravy: [
      { name: "Čištění po polití", pocet: 9, prumer: 6.2, median: 5.5 },
      { name: "Výměna displeje", pocet: 22, prumer: 2.8, median: 1.9 },
      { name: "Výměna baterie", pocet: 18, prumer: 0.6, median: 0.3 },
    ],
    clenove: [
      { klic: "u1", name: "Technik Jedna", prijato: 30, dokonceno: 28, trzba: 72600, naklad: 24000, zisk: 48100, trzbaHodin: 0, dobaMedian: 1.8, reklamace: 1, predchozi: { prijato: 25, dokonceno: 24, trzba: 60000, naklad: 20000, zisk: 39500, dobaMedian: 2.2, reklamace: 2 } },
      { klic: "u2", name: "Technik Dvě", prijato: 26, dokonceno: 24, trzba: 42350, naklad: 14000, zisk: 27850, trzbaHodin: 0, dobaMedian: 2.6, reklamace: 1, predchozi: null },
      { klic: "bez", name: "", prijato: 8, dokonceno: 6, trzba: 6050, naklad: 2000, zisk: 4050, trzbaHodin: 0, dobaMedian: null, reklamace: 0, predchozi: null },
    ],
    hodnotni: [{ jmeno: "Firma Ukázka s.r.o.", pocet: 6, obrat: 18000, podil: 14.9 }],
    pravidelni: [{ jmeno: "Firma Ukázka s.r.o.", pocetVObdobi: 6, pocet12m: 21, obrat: 18000 }],
    ted,
  };
}
