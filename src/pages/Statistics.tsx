import { useObnovaPoVypadku } from "../hooks/useObnovaPoVypadku";
import { srozumitelnaChyba } from "../lib/srozumitelnaChyba";
import { bunkaCsv } from "../lib/csv";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavratNaStranku } from "../hooks/useNavratNaStranku";
import { Button, Card, Input, Segmented } from "../components/ui";
import { XIcon } from "../components/icons";
import { supabase } from "../lib/supabaseClient";
import { prihlasenyUzivatel } from "../lib/prihlasenyUzivatel";
import { fetchAllPages } from "../lib/fetchAllPages";
import { loadLastReceivedPrices } from "../lib/purchaseOrders";
import {
  nactiCleny,
  nactiPodrobnosti,
  nactiStatistiky,
  nactiTechnici,
  type ServerClen,
  type ServerTechnik,
  type StatistikyPodrobnosti,
  type StatistikyPrehled,
} from "../lib/statistikyServer";
import { mapSupabaseTicketToTicketEx, type TicketEx } from "./Orders";
import { useStatuses } from "../state/StatusesStore";
import { useBranches, filterByBranch } from "../context/BranchContext";
import { stornoPodleStavu } from "../lib/stornoStav";
import { useEntitlements } from "../hooks/useEntitlements";
import { useIsNarrow } from "../hooks/useIsNarrow";
import { stahnoutSoubor } from "../lib/stahnoutSoubor";
import { showToast } from "../components/Toast";
import { HodinyChart } from "./Statistics/HodinyChart";
import type { MonthStat } from "./Statistics/typy";
import {
  BEZ_POBOCKY,
  EMPTY_COST_SOURCES,
  marginByBranch,
  marginByDevice,
  marginByRepair,
  marginByService,
  nazevRadku,
  ticketMargin,
  type CostSources,
  type JeStorno,
  type MarginRow,
} from "./Statistics/margin";
import {
  PRAZDNE_KPI,
  computeKpisObdobi,
  datumVydani,
  rozdelPodleObdobi,
  spocitejRozpracovano,
  type JeKoncovy,
  type Kpis,
  type ZakazkyObdobi,
} from "./Statistics/kpi";
import { celeCislo, dny, formatCurrencyRounded, formatDoba, monthLabelLong, procenta as procentaText, procentniBody, zakazky } from "./Statistics/format";
import { exportDoMarkdownu, nazevSouboruExportu, sestavExportProAi } from "./Statistics/exportProAi";
import {
  POSUNUTELNA,
  popisObdobi,
  popisPorovnani,
  rozsahObdobi,
  rozsahPorovnani,
  type DateRange,
  type PeriodType,
  type RezimPorovnani,
} from "./Statistics/obdobi";
import {
  nactiRezimDph,
  prepocetDph,
  ulozRezimDph,
  upravKpi,
  upravMesic,
  upravRadek,
  upravRozpracovano,
  upravClena,
  upravTechnika,
  upravZakazku,
  stitekDph,
  vetaODphText,
  type DphServisu,
  type RezimDph,
} from "./Statistics/dph";
import { sestavPostrehy } from "./Statistics/coSeZmenilo";
import type { ObdobiZOdkazu } from "./Statistics/odkaz";
import { HlavniDlazdice, KostraDlazdice, MalaDlazdice, type Zmena } from "./Statistics/Dlazdice";
import { TrendGraf } from "./Statistics/TrendGraf";
import { Zebricek, type DruhZebricku } from "./Statistics/Zebricek";
import {
  CoSeZmenilo,
  ExportMenu,
  KdeSeZtraciMarze,
  Pobocky,
  Rozpracovane,
  STARE_DNY,
  type DruhExportu,
  type RozpracovanyStav,
} from "./Statistics/Karty";
import { TabulkaZakazek } from "./Statistics/TabulkaZakazek";
import { DilyKarta, DobaKarta } from "./Statistics/Podrobnosti";
import { Clenove } from "./Statistics/Clenove";
import "./Statistics/statistiky.css";
import { cesky, tr, trD, trN, trText } from "../i18n/preklad";

/*
 * Jednotlivé zakázky jsou potřeba jen pro záložku „Zakázky v období“,
 * exporty a jako záloha, když serverové agregace selžou. Bez fotek,
 * poznámek a hesla zařízení – tabulka ani export je nepotřebují a u
 * servisu s tisíci zakázek jde o megabajty.
 */
const TICKETS_SELECT =
  "id,service_id,code,title,status,customer_id,customer_name,customer_phone,customer_email,customer_company,customer_ico,device_serial,external_id,handoff_method,handback_method,warranty_claim,branch_id,estimated_price,performed_repairs,discount_type,discount_value,created_at,completed_at,updated_at,version";

type DrillDown =
  | null
  | { type: "status"; value: string }
  | { type: "month"; year: number; month: number }
  | { type: "repair"; value: string }
  | { type: "device"; value: string };

type Zalozka = "prehled" | "clenove" | "zakazky";

const PERIOD_OPTIONS: Array<{ value: PeriodType; label: string }> = [
  { value: "today", label: trText("Dnes") },
  { value: "week", label: trText("Týden") },
  { value: "month", label: trText("Měsíc") },
  { value: "quarter", label: trText("Kvartál") },
  { value: "year", label: trText("Rok") },
  { value: "all", label: trText("Vše") },
  { value: "custom", label: trText("Vlastní") },
];

/** Kolik měsíců se stahuje pro graf a křivky v dlaždicích (12 + loňských 12). */
const MESICU_RADY = 24;

function procenta(n: number): string {
  return procentaText(n, Math.abs(n) < 10 ? 1 : 0);
}

/**
 * Doplní do měsíční řady prázdné měsíce – prázdný měsíc je informace sama
 * o sobě a bez něj by graf tvrdil, že se pracovalo pořád stejně.
 */
function doplnPrazdneMesice(data: MonthStat[], od: Date, doDne: Date): MonthStat[] {
  const byMonth = new Map(data.map((m) => [`${m.year}-${m.monthIndex}`, m]));
  const result: MonthStat[] = [];
  const cursor = new Date(od.getFullYear(), od.getMonth(), 1);
  const end = new Date(doDne.getFullYear(), doDne.getMonth(), 1);
  while (cursor <= end && result.length < 240) {
    const y = cursor.getFullYear();
    const m = cursor.getMonth();
    result.push(byMonth.get(`${y}-${m}`) ?? { year: y, monthIndex: m, count: 0, revenue: 0, margin: 0 });
    cursor.setMonth(m + 1);
  }
  return result;
}

/** Měsíční řada ze stažených zakázek (záloha, když server neodpoví) – počty podle přijetí, peníze podle vydání. */
function mesiceZeZakazek(
  sk: ZakazkyObdobi,
  costSources: CostSources,
  jeKoncovy: JeKoncovy,
  jeStorno: JeStorno,
): MonthStat[] {
  const byMonth = new Map<string, MonthStat>();
  const zaznam = (datum: string | null) => {
    if (!datum) return null;
    const d = new Date(datum);
    if (Number.isNaN(d.getTime())) return null;
    const key = `${d.getFullYear()}-${d.getMonth()}`;
    const entry = byMonth.get(key) ?? { year: d.getFullYear(), monthIndex: d.getMonth(), count: 0, revenue: 0, margin: 0 };
    byMonth.set(key, entry);
    return entry;
  };
  for (const t of sk.prijate) {
    const e = zaznam(t.createdAt);
    if (e) e.count += 1;
  }
  for (const t of sk.vydane) {
    const e = zaznam(datumVydani(t, jeKoncovy));
    if (!e) continue;
    const m = ticketMargin(t, costSources, jeStorno(t));
    e.revenue += m.revenue;
    e.margin += m.margin;
  }
  return [...byMonth.values()];
}

/**
 * Sedí zakázka na zúžení výběru? Měsíc se posuzuje podle `datum` – u počtů
 * je to přijetí, u peněz vydání (stejně jako na serveru).
 */
function matchesDrill(t: TicketEx, d: Exclude<DrillDown, null>, datum: string | null): boolean {
  switch (d.type) {
    case "status":
      return (t.status || "unknown") === d.value;
    case "month": {
      if (!datum) return false;
      const date = new Date(datum);
      return date.getFullYear() === d.year && date.getMonth() === d.month;
    }
    case "repair":
      return (t.performedRepairs || []).some((r) => r.name === d.value);
    case "device":
      return t.deviceLabel === d.value;
    default:
      return true;
  }
}

function navigovat(page: "devices" | "inventory" | "orders", openTicketId?: string) {
  window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page, ...(openTicketId ? { openTicketId } : {}) } }));
}

type OtevrenaZakazka = {
  id: string;
  code: string | null;
  title: string | null;
  status: string | null;
  created_at: string;
  status_changed_at: string | null;
  branch_id: string | null;
};

type StatisticsProps = {
  activeServiceId: string | null;
  onOpenTicket?: (ticketId: string) => void;
  /** Období z odkazu „Otevřít Statistiky“ v e-mailovém reportu (nový objekt = nové nastavení). */
  obdobiZOdkazu?: ObdobiZOdkazu | null;
  /** Stránka je právě vidět (navštívené zůstávají na pozadí). */
  aktivni?: boolean;
};

export default function Statistics({ activeServiceId, onOpenTicket, obdobiZOdkazu, aktivni = true }: StatisticsProps) {
  const uzky = useIsNarrow();
  const { getByKey, statuses, isFinal } = useStatuses();
  /** Stav v databázi je anglický klíč – uživatel má vidět stejný název jako v Zakázkách. */
  const nazevStavu = useCallback((key: string) => (key === "unknown" ? tr("Neznámý") : getByKey(key)?.label ?? key), [getByKey]);
  const barvaStavu = useCallback((key: string) => getByKey(key)?.bg, [getByKey]);

  /** Stornované zakázky se do peněz nepočítají – stejně jako v `statistiky_prehled`. */
  const jeStornoStatus = useMemo(() => stornoPodleStavu(statuses), [statuses]);
  const jeStornoZakazky = useCallback<JeStorno>((t: TicketEx) => jeStornoStatus(t.status), [jeStornoStatus]);
  /** Koncový stav = vydaná zakázka; peníze podle data přepnutí do něj. */
  const jeKoncovyZakazky = useCallback<JeKoncovy>((t: TicketEx) => isFinal(t.status ?? ""), [isFinal]);
  const koncoveStavy = useMemo(() => statuses.filter((s) => s.isFinal).map((s) => s.key).sort().join(","), [statuses]);

  // ---------- Volby na stránce ----------
  const [zalozka, setZalozka] = useState<Zalozka>("prehled");
  const [periodType, setPeriodType] = useState<PeriodType>(() => obdobiZOdkazu?.periodType ?? "month");
  const [posun, setPosun] = useState(() => obdobiZOdkazu?.posun ?? 0);
  const [customStartDate, setCustomStartDate] = useState("");
  const [customEndDate, setCustomEndDate] = useState("");
  const [rezimPorovnani, setRezimPorovnani] = useState<RezimPorovnani>("predchozi");
  const [drillDown, setDrillDown] = useState<DrillDown>(null);
  /** Měsíc vybraný v grafu a období, ke kterému se druhým klikem vrátit. */
  const [mesicZGrafu, setMesicZGrafu] = useState<{ year: number; month: number; pred: { periodType: PeriodType; posun: number } } | null>(null);
  const [rezimDph, setRezimDph] = useState<RezimDph>(() => nactiRezimDph());
  const [reloadToken, setReloadToken] = useState(0);
  /** Den, ke kterému se počítá „tento měsíc“ – aplikace bývá otevřená i přes přelom měsíce. */
  const [den, setDen] = useState(() => new Date().toDateString());
  /** Obnovení po návratu: čísla se vymění bez kostry, ať zůstane posunutí stránky. */
  const tiseRef = useRef(false);
  useNavratNaStranku(aktivni, () => {
    tiseRef.current = true;
    setDen(new Date().toDateString());
    setReloadToken((t) => t + 1);
  }, 60_000);

  const zmenRezimDph = useCallback((r: RezimDph) => {
    setRezimDph(r);
    ulozRezimDph(r);
  }, []);

  // ---------- Servisy, konsolidace a DPH ----------
  const { has: maModul } = useEntitlements(activeServiceId);
  const [konsolidovane, setKonsolidovane] = useState(false);
  const [mojeServisy, setMojeServisy] = useState<Array<{ id: string; name: string }>>([]);
  const [dphServisu, setDphServisu] = useState<DphServisu | null>(null);
  /** Servis, jehož DPH je načtené. Bez něj by se ukázaly nepřepočtené částky (nebo s DPH předchozího servisu). */
  const [dphPro, setDphPro] = useState<string | null>(null);
  const [dphChyba, setDphChyba] = useState<string | null>(null);

  useEffect(() => {
    if (!supabase || !activeServiceId) return;
    let cancelled = false;
    void (async () => {
      const uid = (await prihlasenyUzivatel())?.id;
      const selhalo = (e: { message?: string }) => { if (!cancelled) setDphChyba(srozumitelnaChyba(e.message ?? "") || tr("Neznámá chyba")); };
      if (!uid) return selhalo({});
      const { data: clenstvi, error: chybaClenstvi } = await (supabase!.from("service_memberships") as any)
        .select("service_id")
        .eq("user_id", uid)
        // Skrytá členství (majitel aplikace v cizích servisech) do souhrnů nepatří.
        .eq("skryty", false);
      const ids = ((clenstvi ?? []) as Array<{ service_id: string }>).map((m) => m.service_id);
      if (chybaClenstvi) return selhalo(chybaClenstvi);
      const { data: servisy, error: chybaServisu } = await (supabase!.from("services") as any)
        .select("id, name, vat_payer, prices_include_vat, default_vat_rate")
        .in("id", [...new Set([...ids, activeServiceId])]);
      if (chybaServisu) return selhalo(chybaServisu);
      if (cancelled || !Array.isArray(servisy)) return;
      setDphChyba(null);
      setDphPro(activeServiceId);
      setMojeServisy(servisy.filter((x: any) => ids.includes(String(x.id))).map((x: any) => ({ id: String(x.id), name: String(x.name ?? "Servis") })));
      const aktivni = servisy.find((x: any) => String(x.id) === activeServiceId);
      const sazba = Number(aktivni?.default_vat_rate);
      setDphServisu(
        aktivni
          ? {
              platce: aktivni.vat_payer === true,
              cenySDph: aktivni.prices_include_vat !== false,
              sazba: Number.isFinite(sazba) && sazba >= 0 ? sazba : 21,
            }
          : null,
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [activeServiceId, reloadToken]);

  /*
   * Plátce DPH: částky bez daně (výchozí), přepínač na „s DPH“. Neplátce:
   * žádný přepínač, částky jak jsou. Zisk a marže jsou u plátce vždy ze
   * základu – DPH není peníz servisu.
   */
  const prepocet = useMemo(() => prepocetDph(dphServisu, rezimDph), [dphServisu, rezimDph]);

  const lzeKonsolidovat = maModul("consolidated") && mojeServisy.length > 1;
  useEffect(() => {
    if (!lzeKonsolidovat) setKonsolidovane(false);
  }, [lzeKonsolidovat]);

  // Přes text, ne pole: nové pole se stejnými id by znovu spustilo načítání.
  const klicServisu = konsolidovane ? [...mojeServisy.map((x) => x.id)].sort().join(",") : activeServiceId ?? "";
  const idsServisu = useMemo(() => (klicServisu ? klicServisu.split(",") : []), [klicServisu]);

  const { activeBranchId, isMulti: hasBranches, branches } = useBranches();

  // ---------- Období ----------
  const lzePosouvat = POSUNUTELNA.includes(periodType);
  const obdobi = useMemo(
    () => {
      void den;
      return rozsahObdobi(periodType, posun, customStartDate, customEndDate, new Date());
    },
    [periodType, posun, customStartDate, customEndDate, den],
  );
  const srovnani = useMemo(() => {
    void den;
    return rozsahPorovnani(periodType, posun, rezimPorovnani, new Date());
  }, [periodType, posun, rezimPorovnani, den]);
  const porovnaniPopis = popisPorovnani(periodType, srovnani, rezimPorovnani);
  const porovnaniAktivni = srovnani !== null;
  /** Řada pro graf a křivky: 24 měsíců končících měsícem konce období. */
  const rada = useMemo<DateRange>(() => {
    const now = new Date();
    // Měsíc vybraný v grafu grafem nehýbe: řada zůstává podle období před klikem.
    const o = mesicZGrafu ? rozsahObdobi(mesicZGrafu.pred.periodType, mesicZGrafu.pred.posun, customStartDate, customEndDate, now) : obdobi;
    const konec = o && o.end < now ? o.end : now;
    return { start: new Date(konec.getFullYear(), konec.getMonth() - (MESICU_RADY - 1), 1), end: konec };
  }, [obdobi, mesicZGrafu, customStartDate, customEndDate]);

  // ---------- Agregace ze serveru ----------
  const [serverStats, setServerStats] = useState<StatistikyPrehled | null>(null);
  const [serverPred, setServerPred] = useState<StatistikyPrehled | null>(null);
  const [serverRada, setServerRada] = useState<StatistikyPrehled | null>(null);
  const [serverLoading, setServerLoading] = useState(true);
  const [serverNedostupny, setServerNedostupny] = useState(false);
  const [technici, setTechnici] = useState<ServerTechnik[]>([]);

  useEffect(() => {
    if (!supabase || idsServisu.length === 0) {
      setServerStats(null);
      setServerLoading(false);
      return;
    }
    const client = supabase;
    let cancelled = false;
    if (!tiseRef.current) setServerLoading(true);
    (async () => {
      try {
        // Měsíc v grafu se nezužuje sám sebou – jinak by po kliknutí zůstal jediný sloupec.
        const drillRady = drillDown?.type === "month" ? null : drillDown;
        const [hlavni, pred, radaData] = await Promise.all([
          nactiStatistiky(client, {
            serviceIds: idsServisu,
            od: obdobi?.start ?? null,
            do: obdobi?.end ?? null,
            branchId: activeBranchId,
            drill: drillDown,
            prevOd: srovnani?.start ?? null,
            prevDo: srovnani?.end ?? null,
          }),
          // Srovnávací období celé (žebříčky, pobočky, „Co se změnilo“).
          srovnani
            ? nactiStatistiky(client, {
                serviceIds: idsServisu,
                od: srovnani.start,
                do: srovnani.end,
                branchId: activeBranchId,
                drill: drillDown,
                prevOd: null,
                prevDo: null,
              })
            : Promise.resolve(null),
          nactiStatistiky(client, {
            serviceIds: idsServisu,
            od: rada.start,
            do: rada.end,
            branchId: activeBranchId,
            drill: drillRady,
            prevOd: null,
            prevDo: null,
          }),
        ]);
        if (cancelled) return;
        setServerStats(hlavni);
        setServerPred(pred);
        setServerRada(radaData);
        setServerNedostupny(false);
      } catch (err) {
        if (cancelled) return;
        console.error("[Statistics] statistiky_prehled selhalo, počítám v prohlížeči:", err);
        setServerStats(null);
        setServerPred(null);
        setServerRada(null);
        // Zakázky si načte efekt níž; ticketsLoading patří jen jemu. Když už načtené jsou,
        // znovu by se nespustil a načítání by nikdy neskončilo.
        setServerNedostupny(true);
      } finally {
        if (!cancelled) setServerLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [idsServisu, obdobi, srovnani, rada, activeBranchId, drillDown, reloadToken]);

  useEffect(() => {
    if (!supabase || idsServisu.length === 0) {
      setTechnici([]);
      return;
    }
    const client = supabase;
    let cancelled = false;
    nactiTechnici(client, { serviceIds: idsServisu, od: obdobi?.start ?? null, do: obdobi?.end ?? null, branchId: activeBranchId })
      .then((rows) => {
        if (!cancelled) setTechnici(rows);
      })
      .catch((err) => {
        console.warn("[Statistics] statistiky_technici selhalo", err);
        if (!cancelled) setTechnici([]);
      });
    return () => {
      cancelled = true;
    };
  }, [idsServisu, obdobi, activeBranchId, reloadToken]);

  // ---------- Reklamace v období ----------
  const [reklamace, setReklamace] = useState<{ ted: number; pred: number | null } | null>(null);
  useEffect(() => {
    const client = supabase;
    if (!client || idsServisu.length === 0) return;
    let cancelled = false;
    const pocet = async (r: DateRange | null) => {
      let q = (client.from("warranty_claims") as any).select("id", { count: "exact", head: true }).in("service_id", idsServisu);
      if (r) q = q.gte("created_at", r.start.toISOString()).lte("created_at", r.end.toISOString());
      if (activeBranchId) q = q.or(`branch_id.is.null,branch_id.eq.${activeBranchId}`);
      const { count, error } = await q;
      if (error) throw error;
      return count ?? 0;
    };
    Promise.all([pocet(obdobi), srovnani ? pocet(srovnani) : Promise.resolve(null)])
      .then(([ted, pred]) => {
        if (!cancelled) setReklamace({ ted, pred });
      })
      .catch((err) => {
        console.warn("[Statistics] Počet reklamací se nenačetl", err);
        if (!cancelled) setReklamace(null);
      });
    return () => {
      cancelled = true;
    };
  }, [idsServisu, obdobi, srovnani, activeBranchId, reloadToken]);

  // ---------- Rozpracované zakázky podle stavu ----------
  const [otevrene, setOtevrene] = useState<OtevrenaZakazka[]>([]);
  const [otevreneNacitam, setOtevreneNacitam] = useState(false);
  const [otevreneChyba, setOtevreneChyba] = useState<string | null>(null);
  useEffect(() => {
    const client = supabase;
    if (!client || idsServisu.length === 0) return;
    let cancelled = false;
    setOtevreneNacitam(true);
    setOtevreneChyba(null);
    (async () => {
      const { data, error } = await fetchAllPages<OtevrenaZakazka>((from, to) => {
        let q = client
          .from("tickets")
          .select("id, code, title, status, created_at, status_changed_at, branch_id")
          .in("service_id", idsServisu)
          .is("deleted_at", null)
          .eq("ukazka", false);
        if (koncoveStavy) q = q.not("status", "in", `(${koncoveStavy})`);
        return q.order("created_at", { ascending: true }).order("id", { ascending: true }).range(from, to);
      });
      if (cancelled) return;
      if (error) setOtevreneChyba(srozumitelnaChyba((error as { message?: string }).message ?? String(error)));
      else setOtevrene(data);
      setOtevreneNacitam(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [idsServisu, koncoveStavy, reloadToken]);

  const rozpracovaneStavy = useMemo<RozpracovanyStav[]>(() => {
    const ted = Date.now();
    const mapa = new Map<string, RozpracovanyStav>();
    for (const z of otevrene) {
      if (activeBranchId && z.branch_id && z.branch_id !== activeBranchId) continue;
      const key = z.status || "unknown";
      if (isFinal(key)) continue;
      const s = mapa.get(key) ?? { key, label: nazevStavu(key), color: getByKey(key)?.bg, count: 0, stare: 0, zakazky: [] };
      const od = new Date(z.status_changed_at ?? z.created_at).getTime();
      const dni = Number.isFinite(od) ? Math.max(0, (ted - od) / 86_400_000) : 0;
      s.count += 1;
      if (dni > STARE_DNY) s.stare += 1;
      s.zakazky.push({ id: z.id, code: z.code, title: z.title || tr("Zakázka"), dni });
      mapa.set(key, s);
    }
    // Pořadí stavů jako v nastavení (cesta zakázky servisem); v každém nejstarší nahoře.
    const poradi = new Map(statuses.map((s, i) => [s.key, i]));
    return [...mapa.values()]
      .sort((a, b) => (poradi.get(a.key) ?? 999) - (poradi.get(b.key) ?? 999))
      .map((s) => ({ ...s, zakazky: [...s.zakazky].sort((a, b) => b.dni - a.dni).slice(0, 5) }));
  }, [otevrene, activeBranchId, isFinal, nazevStavu, getByKey, statuses]);

  // ---------- Díly, doba opravy, „Kdy lidé chodí“ (agregace na serveru) ----------
  const [podrobnosti, setPodrobnosti] = useState<StatistikyPodrobnosti | null>(null);
  const [podrobnostiNacitam, setPodrobnostiNacitam] = useState(false);
  const [podrobnostiChyba, setPodrobnostiChyba] = useState<string | null>(null);
  useEffect(() => {
    const client = supabase;
    if (!client || idsServisu.length === 0 || zalozka !== "prehled") return;
    let cancelled = false;
    setPodrobnostiNacitam(true);
    setPodrobnostiChyba(null);
    nactiPodrobnosti(client, {
      serviceIds: idsServisu,
      od: obdobi?.start ?? null,
      do: obdobi?.end ?? null,
      branchId: activeBranchId,
      drill: drillDown,
      prevOd: null,
      prevDo: null,
    })
      .then((d) => {
        if (!cancelled) setPodrobnosti(d);
      })
      .catch((err) => {
        console.warn("[Statistics] statistiky_podrobnosti selhalo", err);
        if (!cancelled) {
          setPodrobnosti(null);
          setPodrobnostiChyba(srozumitelnaChyba((err as { message?: string }).message ?? String(err)));
        }
      })
      .finally(() => {
        if (!cancelled) setPodrobnostiNacitam(false);
      });
    return () => {
      cancelled = true;
    };
  }, [idsServisu, obdobi, activeBranchId, drillDown, zalozka, reloadToken]);

  // ---------- Členové (Přijal/Dokončil/Na opravách = Tým) ----------
  /** null = ještě nenačteno (jinak by na okamžik svítila prázdná tabulka). */
  const [clenove, setClenove] = useState<ServerClen[] | null>(null);
  const [clenoveNacitam, setClenoveNacitam] = useState(false);
  const [clenoveChyba, setClenoveChyba] = useState<string | null>(null);
  useEffect(() => {
    const client = supabase;
    if (!client || idsServisu.length === 0 || zalozka !== "clenove") return;
    let cancelled = false;
    setClenoveNacitam(true);
    setClenoveChyba(null);
    nactiCleny(client, {
      serviceIds: idsServisu,
      od: obdobi?.start ?? null,
      do: obdobi?.end ?? null,
      branchId: activeBranchId,
      prevOd: srovnani?.start ?? null,
      prevDo: srovnani?.end ?? null,
    })
      .then((rows) => {
        if (!cancelled) setClenove(rows);
      })
      .catch((err) => {
        console.warn("[Statistics] statistiky_clenove selhalo", err);
        if (!cancelled) {
          setClenove(null);
          setClenoveChyba(srozumitelnaChyba((err as { message?: string }).message ?? String(err)));
        }
      })
      .finally(() => {
        if (!cancelled) setClenoveNacitam(false);
      });
    return () => {
      cancelled = true;
    };
  }, [idsServisu, obdobi, srovnani, activeBranchId, zalozka, reloadToken]);

  // ---------- Jednotlivé zakázky (tabulka, exporty, záloha) ----------
  const [allTickets, setAllTickets] = useState<TicketEx[]>([]);
  const [ticketsLoading, setTicketsLoading] = useState(true);
  const [ticketsError, setTicketsError] = useState<string | null>(null);
  const [zakazkyProExport, setZakazkyProExport] = useState(false);
  const [exportCeka, setExportCeka] = useState<DruhExportu | null>(null);
  const [costSources, setCostSources] = useState<CostSources>(EMPTY_COST_SOURCES);
  const [costSourcesError, setCostSourcesError] = useState<string | null>(null);
  const [costSourcesHotove, setCostSourcesHotove] = useState(false);

  const zakazkyProZobrazeni = zalozka === "zakazky" || serverNedostupny;
  const potrebujeZakazky = zakazkyProZobrazeni || zakazkyProExport;

  useEffect(() => {
    if (!activeServiceId || !supabase) {
      setAllTickets([]);
      setTicketsLoading(false);
      setTicketsError(null);
      return;
    }
    if (!potrebujeZakazky) {
      setAllTickets([]);
      setTicketsLoading(true);
      setTicketsError(null);
      return;
    }
    const client = supabase;
    let cancelled = false;
    if (!tiseRef.current) setTicketsLoading(true);
    setTicketsError(null);
    (async () => {
      try {
        const { data, error } = await fetchAllPages((from, to) =>
          client
            .from("tickets")
            .select(TICKETS_SELECT)
            .in("service_id", idsServisu)
            .is("deleted_at", null)
            .eq("ukazka", false)
            .order("created_at", { ascending: false })
            .order("id", { ascending: false })
            .range(from, to),
        );
        if (error) throw error;
        if (cancelled) return;
        setAllTickets((data || []).map((row) => mapSupabaseTicketToTicketEx(row)));
      } catch (err) {
        if (cancelled) return;
        setTicketsError(err instanceof Error ? srozumitelnaChyba(err.message) : tr("Zakázky se nepodařilo načíst."));
        setAllTickets([]);
      } finally {
        if (!cancelled) setTicketsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeServiceId, reloadToken, idsServisu, potrebujeZakazky]);

  // Musí být až za načítacími efekty: tiché je jen to načtení, které spustil návrat.
  useEffect(() => { tiseRef.current = false; }, [reloadToken]);

  // Ceník oprav a nákupní ceny dílů – jen pro výpočet v prohlížeči (server si je načte sám).
  useEffect(() => {
    if (!activeServiceId || !supabase || !potrebujeZakazky) {
      setCostSources(EMPTY_COST_SOURCES);
      setCostSourcesError(null);
      setCostSourcesHotove(false);
      return;
    }
    const client = supabase;
    let cancelled = false;
    setCostSourcesHotove(false);
    (async () => {
      type ProductRow = { id: string; purchase_price: number | string | null };
      type RepairRow = { id: string; costs: number | string | null; product_ids: string[] | null };
      const [productsRes, repairsRes, orderPricesRes] = await Promise.all([
        fetchAllPages<ProductRow>((from, to) =>
          client.from("inventory_products").select("id, purchase_price").eq("service_id", activeServiceId).order("id").range(from, to),
        ),
        fetchAllPages<RepairRow>((from, to) =>
          client.from("repairs").select("id, costs, product_ids").eq("service_id", activeServiceId).order("id").range(from, to),
        ),
        // Poslední přijatá cena z objednávky má přednost před ruční cenou produktu.
        loadLastReceivedPrices(activeServiceId),
      ]);
      if (cancelled) return;
      const err = productsRes.error || repairsRes.error || (orderPricesRes.error && !orderPricesRes.nedostupne ? orderPricesRes.error : null);
      if (err) {
        console.warn("[Statistics] Ceník/sklad se nenačetl, marže jen z nákladů oprav:", err);
        setCostSources(EMPTY_COST_SOURCES);
        setCostSourcesError(srozumitelnaChyba((err as { message?: string })?.message ?? tr("Ceník a sklad se nepodařilo načíst.")));
        return;
      }
      const purchasePrices = new Map<string, number | null>();
      for (const p of productsRes.data) {
        const n = p.purchase_price === null || p.purchase_price === undefined ? null : Number(p.purchase_price);
        purchasePrices.set(p.id, n !== null && Number.isFinite(n) ? n : null);
      }
      const repairs = new Map<string, { costs?: number; productIds?: string[] }>();
      for (const r of repairsRes.data) {
        const c = r.costs === null || r.costs === undefined ? undefined : Number(r.costs);
        repairs.set(r.id, {
          costs: c !== undefined && Number.isFinite(c) ? c : undefined,
          productIds: Array.isArray(r.product_ids) && r.product_ids.length > 0 ? r.product_ids : undefined,
        });
      }
      setCostSources({ repairs, purchasePrices, orderPrices: orderPricesRes.data });
      setCostSourcesError(null);
    })()
      .catch((err: unknown) => {
        if (cancelled) return;
        console.warn("[Statistics] Ceník/sklad se nenačetl:", err);
        setCostSources(EMPTY_COST_SOURCES);
        setCostSourcesError(err instanceof Error ? srozumitelnaChyba(err.message) : tr("Ceník a sklad se nepodařilo načíst."));
      })
      .finally(() => {
        if (!cancelled) setCostSourcesHotove(true);
      });
    return () => {
      cancelled = true;
    };
  }, [activeServiceId, reloadToken, potrebujeZakazky]);

  // ---------- Výpočty v prohlížeči (tabulka, export, záloha) ----------
  const branchTickets = useMemo(() => filterByBranch(allTickets, activeBranchId), [allTickets, activeBranchId]);
  const skupiny = useMemo(
    () => rozdelPodleObdobi(branchTickets, obdobi, jeKoncovyZakazky, jeStornoZakazky),
    [branchTickets, obdobi, jeKoncovyZakazky, jeStornoZakazky],
  );
  const filtrPrijetim = useCallback(
    (list: TicketEx[]) => (drillDown ? list.filter((t) => matchesDrill(t, drillDown, t.createdAt)) : list),
    [drillDown],
  );
  const filtrVydanim = useCallback(
    (list: TicketEx[]) => (drillDown ? list.filter((t) => matchesDrill(t, drillDown, datumVydani(t, jeKoncovyZakazky))) : list),
    [drillDown, jeKoncovyZakazky],
  );
  const zuz = useCallback(
    (sk: ZakazkyObdobi): ZakazkyObdobi => ({
      prijate: filtrPrijetim(sk.prijate),
      vydane: filtrVydanim(sk.vydane),
      uzavrene: filtrVydanim(sk.uzavrene),
      rozpracovane: filtrPrijetim(sk.rozpracovane),
    }),
    [filtrPrijetim, filtrVydanim],
  );
  const filteredSkupiny = useMemo(() => zuz(skupiny), [zuz, skupiny]);
  const skupinyPredchozi = useMemo(
    () => (srovnani && serverNedostupny ? zuz(rozdelPodleObdobi(branchTickets, srovnani, jeKoncovyZakazky, jeStornoZakazky)) : null),
    [srovnani, serverNedostupny, zuz, branchTickets, jeKoncovyZakazky, jeStornoZakazky],
  );

  const vydaneIds = useMemo(() => new Set(filteredSkupiny.vydane.map((t) => t.id)), [filteredSkupiny]);
  const zakazkyObdobi = useMemo(() => {
    const videno = new Set<string>();
    const out: TicketEx[] = [];
    for (const t of [...filteredSkupiny.prijate, ...filteredSkupiny.vydane]) {
      if (videno.has(t.id)) continue;
      videno.add(t.id);
      out.push(t);
    }
    return out.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [filteredSkupiny]);

  // ---------- Čísla (surová = jak jsou na zakázkách) ----------
  const kpisSurove = useMemo<Kpis>(
    () => serverStats?.kpi ?? computeKpisObdobi(filteredSkupiny, costSources, jeKoncovyZakazky, jeStornoZakazky),
    [serverStats, filteredSkupiny, costSources, jeKoncovyZakazky, jeStornoZakazky],
  );
  const prevKpisSurove = useMemo<Kpis | null>(() => {
    if (!porovnaniAktivni) return null;
    // Srovnávací období se stejným zúžením (stav, oprava, zařízení). `kpiPredchozi`
    // zúžení nezná a jedna oprava se srovnávala s celým předchozím obdobím.
    if (serverStats) return serverPred?.kpi ?? serverStats.kpiPredchozi;
    return skupinyPredchozi ? computeKpisObdobi(skupinyPredchozi, costSources, jeKoncovyZakazky, jeStornoZakazky) : PRAZDNE_KPI;
  }, [porovnaniAktivni, serverStats, serverPred, skupinyPredchozi, costSources, jeKoncovyZakazky, jeStornoZakazky]);
  const rozpracovanoSurove = useMemo(
    () => serverStats?.rozpracovano ?? spocitejRozpracovano(filteredSkupiny.rozpracovane, costSources),
    [serverStats, filteredSkupiny, costSources],
  );

  const branchNames = useMemo(() => new Map(branches.map((b) => [b.id, b.name])), [branches]);
  const jmenaServisu = useMemo(() => new Map(mojeServisy.map((x) => [x.id, x.name])), [mojeServisy]);
  const nazevPobocky = useCallback((id: string) => branchNames.get(id) ?? BEZ_POBOCKY, [branchNames]);
  const nazevServisu = useCallback((id: string) => jmenaServisu.get(id) ?? "Servis", [jmenaServisu]);

  const radkyOprav = useCallback(
    (s: StatistikyPrehled | null, sk: ZakazkyObdobi | null): MarginRow[] | null =>
      s ? s.marzeOpravy.map((r) => ({ ...r, name: r.name ?? "" })) : sk ? marginByRepair(sk.vydane, costSources, jeStornoZakazky) : null,
    [costSources, jeStornoZakazky],
  );
  const radkyZarizeni = useCallback(
    (s: StatistikyPrehled | null, sk: ZakazkyObdobi | null): MarginRow[] | null =>
      s ? s.marzeZarizeni.map((r) => ({ ...r, name: r.name ?? "" })) : sk ? marginByDevice(sk.vydane, costSources, jeStornoZakazky) : null,
    [costSources, jeStornoZakazky],
  );
  const radkyPobocek = useCallback(
    (s: StatistikyPrehled | null, sk: ZakazkyObdobi | null): MarginRow[] | null => {
      if (konsolidovane) {
        if (s) return s.marzeServisy.map((r) => ({ ...r, name: nazevServisu(r.key) }));
        return sk ? marginByService(sk.vydane, costSources, nazevServisu, jeStornoZakazky) : null;
      }
      if (!hasBranches || activeBranchId) return [];
      if (s) return s.marzePobocky.map((r) => ({ ...r, name: r.key ? nazevPobocky(r.key) : BEZ_POBOCKY }));
      return sk ? marginByBranch(sk.vydane, costSources, nazevPobocky, jeStornoZakazky) : null;
    },
    [konsolidovane, hasBranches, activeBranchId, costSources, nazevServisu, nazevPobocky, jeStornoZakazky],
  );

  const opravySurove = useMemo(() => radkyOprav(serverStats, filteredSkupiny) ?? [], [radkyOprav, serverStats, filteredSkupiny]);
  const zarizeniSurove = useMemo(() => radkyZarizeni(serverStats, filteredSkupiny) ?? [], [radkyZarizeni, serverStats, filteredSkupiny]);
  const pobockySurove = useMemo(() => radkyPobocek(serverStats, filteredSkupiny) ?? [], [radkyPobocek, serverStats, filteredSkupiny]);
  const opravyPredSurove = useMemo(
    () => (porovnaniAktivni ? (serverStats ? radkyOprav(serverPred, null) : radkyOprav(null, skupinyPredchozi)) : null),
    [porovnaniAktivni, serverStats, serverPred, skupinyPredchozi, radkyOprav],
  );
  const zarizeniPredSurove = useMemo(
    () => (porovnaniAktivni ? (serverStats ? radkyZarizeni(serverPred, null) : radkyZarizeni(null, skupinyPredchozi)) : null),
    [porovnaniAktivni, serverStats, serverPred, skupinyPredchozi, radkyZarizeni],
  );
  const pobockyPredSurove = useMemo(
    () => (porovnaniAktivni ? (serverStats ? radkyPobocek(serverPred, null) : radkyPobocek(null, skupinyPredchozi)) : null),
    [porovnaniAktivni, serverStats, serverPred, skupinyPredchozi, radkyPobocek],
  );

  /** Měsíční řada pro graf a křivky (24 měsíců). */
  const radaFallback = useMemo(
    () =>
      serverNedostupny
        ? (() => {
            const sk = rozdelPodleObdobi(branchTickets, rada, jeKoncovyZakazky, jeStornoZakazky);
            const zuzene = drillDown?.type === "month" ? sk : zuz(sk);
            return mesiceZeZakazek(zuzene, costSources, jeKoncovyZakazky, jeStornoZakazky);
          })()
        : null,
    [serverNedostupny, branchTickets, rada, jeKoncovyZakazky, jeStornoZakazky, drillDown, zuz, costSources],
  );
  const mesiceSurove = useMemo<MonthStat[]>(() => {
    const data = serverRada?.mesice ?? radaFallback ?? [];
    return doplnPrazdneMesice(data, rada.start, rada.end);
  }, [serverRada, radaFallback, rada]);

  // ---------- Čísla po přepočtu DPH ----------
  const kpis = useMemo(() => upravKpi(kpisSurove, prepocet), [kpisSurove, prepocet]);
  const prevKpis = useMemo(() => (prevKpisSurove ? upravKpi(prevKpisSurove, prepocet) : null), [prevKpisSurove, prepocet]);
  const rozpracovano = useMemo(() => upravRozpracovano(rozpracovanoSurove, prepocet), [rozpracovanoSurove, prepocet]);
  const uprav = useCallback((rows: MarginRow[] | null) => (rows ? rows.map((r) => upravRadek(r, prepocet)) : null), [prepocet]);
  const opravy = useMemo(() => uprav(opravySurove) ?? [], [uprav, opravySurove]);
  const zarizeni = useMemo(() => uprav(zarizeniSurove) ?? [], [uprav, zarizeniSurove]);
  const pobocky = useMemo(() => uprav(pobockySurove) ?? [], [uprav, pobockySurove]);
  const opravyPred = useMemo(() => uprav(opravyPredSurove), [uprav, opravyPredSurove]);
  const zarizeniPred = useMemo(() => uprav(zarizeniPredSurove), [uprav, zarizeniPredSurove]);
  const pobockyPred = useMemo(() => uprav(pobockyPredSurove), [uprav, pobockyPredSurove]);
  const mesice = useMemo(() => mesiceSurove.map((m) => upravMesic(m, prepocet)), [mesiceSurove, prepocet]);
  const techniciUpr = useMemo(() => technici.map((t) => upravTechnika(t, prepocet)), [technici, prepocet]);
  const clenoveUpr = useMemo(() => (clenove ? clenove.map((c) => upravClena(c, prepocet)) : null), [clenove, prepocet]);

  const postrehy = useMemo(
    () =>
      sestavPostrehy({
        porovnani: porovnaniPopis,
        opravy,
        opravyPred: opravyPred ?? [],
        pobocky: pobocky.map((r) => ({ ...r, name: nazevRadku(r.name) })),
        pobockyPred: pobockyPred ?? [],
        kpi: kpis,
        kpiPred: prevKpis,
      }),
    [porovnaniPopis, opravy, opravyPred, pobocky, pobockyPred, kpis, prevKpis],
  );

  // ---------- Stav načítání ----------
  const dphChybi = dphPro !== activeServiceId;
  const chybaNacteni = (zakazkyProZobrazeni ? ticketsError : null) ?? (dphChybi ? dphChyba : null);
  const nacitani = serverLoading || (zakazkyProZobrazeni && ticketsLoading) || (dphChybi && !dphChyba);
  useObnovaPoVypadku("statistiky", !!chybaNacteni, () => setReloadToken((t) => t + 1));
  const pocetVObdobi = serverStats ? serverStats.pocetVObdobi : skupiny.prijate.length;
  const pocetVeVyberu = serverStats ? serverStats.pocetVeVyberu : filteredSkupiny.prijate.length;
  const vydanoVObdobi = serverStats ? serverStats.vydanoVObdobi : skupiny.vydane.length;
  const vydanoVeVyberu = serverStats ? serverStats.vydanoVeVyberu : filteredSkupiny.vydane.length;

  // ---------- Zúžení výběru ----------
  const vybratMesic = useCallback((year: number, month: number) => {
    // Klik do grafu přepne období na ten měsíc. Dřív jen zúžil zvolené období,
    // takže měsíc mimo něj ukázal samé nuly. Druhý klik vrátí, co bylo předtím.
    const dnes = new Date();
    const stejny = mesicZGrafu?.year === year && mesicZGrafu.month === month;
    const pred = mesicZGrafu?.pred ?? { periodType, posun };
    setPeriodType(stejny ? pred.periodType : "month");
    setPosun(stejny ? pred.posun : Math.min(0, (year - dnes.getFullYear()) * 12 + month - dnes.getMonth()));
    setMesicZGrafu(stejny ? null : { year, month, pred });
  }, [mesicZGrafu, periodType, posun]);
  const vybratZebricek = useCallback((druh: DruhZebricku, nazev: string) => {
    setDrillDown((prev) => (prev?.type === druh && prev.value === nazev ? null : { type: druh, value: nazev }));
  }, []);
  const vybratOpravu = useCallback((nazev: string) => vybratZebricek("repair", nazev), [vybratZebricek]);

  const popisZuzeni = useCallback(() => {
    if (!drillDown) return null;
    switch (drillDown.type) {
      case "status":
        return tr("Stav: {stav}", { stav: nazevStavu(drillDown.value) });
      case "month":
        return tr("Měsíc: {mesic}", { mesic: monthLabelLong(drillDown.year, drillDown.month) });
      case "repair":
        return tr("Oprava: {nazev}", { nazev: drillDown.value });
      case "device":
        return tr("Zařízení: {nazev}", { nazev: drillDown.value });
      default:
        return null;
    }
  }, [drillDown, nazevStavu]);
  const drillLabel = popisZuzeni();

  const zmenObdobi = useCallback((next: PeriodType) => {
    setPeriodType(next);
    setPosun(0);
    setMesicZGrafu(null);
    // Měsíc ze zúžení by v jiném období nedával smysl.
    setDrillDown((d) => (d?.type === "month" ? null : d));
    if (next !== "custom") {
      setCustomStartDate("");
      setCustomEndDate("");
    }
  }, []);
  // Odkaz z e-mailového reportu: stejné období, jaké bylo v e-mailu.
  useEffect(() => {
    if (!obdobiZOdkazu) return;
    setZalozka("prehled");
    setPeriodType(obdobiZOdkazu.periodType);
    setPosun(obdobiZOdkazu.posun);
    setMesicZGrafu(null);
    setDrillDown(null);
    setCustomStartDate("");
    setCustomEndDate("");
  }, [obdobiZOdkazu]);
  const posunout = useCallback((o: number) => {
    setPosun((p) => Math.min(0, p + o));
    setMesicZGrafu(null);
    setDrillDown((d) => (d?.type === "month" ? null : d));
  }, []);

  // ---------- Poznámky ----------
  const poznamkaKNakladum = useCallback(() => {
    const parts: string[] = [];
    parts.push(
      tr("Tržby, náklady a zisk jsou ze zakázek vydaných v období (podle data vydání), počet zakázek podle data přijetí; rozpracované zakázky do tržeb nepatří, dokud se nevydají."),
    );
    if (costSourcesError) {
      parts.push(tr("Ceník a sklad se nepodařilo načíst – náklady jsou jen z nákladů uložených u oprav, bez nákupních cen dílů."));
    } else {
      parts.push(
        tr("Náklady = náklady oprav + nákupní ceny dílů. Nákupní cena dílu je poslední cena z přijaté objednávky u dodavatele (Sklad → Objednávky); díl bez přijaté objednávky má ruční nákupní cenu z produktu."),
      );
    }
    if (kpisSurove.entriesWithoutCost > 0) {
      const n = kpisSurove.entriesWithoutCost;
      parts.push(trN(n, "U {n} opravy chybí náklady.", "U {n} oprav chybí náklady.", "U {n} oprav chybí náklady.", { n: celeCislo(n) }));
    } else if (opravySurove.length > 0) {
      parts.push(tr("Všechny provedené opravy mají náklady."));
    }
    if (kpisSurove.entriesMissingPurchasePrice > 0) {
      const n = kpisSurove.entriesMissingPurchasePrice;
      parts.push(trN(n, "U {n} opravy nemá některý díl nákupní cenu (počítá se jako 0 Kč).", "U {n} oprav nemá některý díl nákupní cenu (počítá se jako 0 Kč).", "U {n} oprav nemá některý díl nákupní cenu (počítá se jako 0 Kč).", { n: celeCislo(n) }));
    }
    parts.push(tr("Počítá se z cen na zakázkách (ne z faktur); stornované zakázky se počítají do počtu, ne do peněz."));
    const veta = vetaODphText(dphServisu, rezimDph);
    if (veta) parts.push(veta);
    return parts.join(" ");
  }, [costSourcesError, kpisSurove, opravySurove, dphServisu, rezimDph]);
  const costsFootnote = useMemo(() => poznamkaKNakladum(), [poznamkaKNakladum]);

  // ---------- Exporty ----------
  const exportCsv = useCallback(() => {
    const s = prepocet.stitek ? ` ${prepocet.stitek}` : "";
    // bez-prekladu-od: soubor pro účetní, v každém jazyce rozhraní stejný
    const header = ["Kód", "Přijato", "Vydáno", "Zákazník", "Zařízení", "Stav", `Tržba (Kč${s})`, "Náklady (Kč)", `Zisk (Kč${dphServisu?.platce ? " bez DPH" : ""})`, "V tržbách období"];
    const castka = (n: number) => n.toFixed(2).replace(".", ",");
    const rows = zakazkyObdobi.map((t) => {
      const m = upravZakazku(ticketMargin(t, costSources, jeStornoZakazky(t)), prepocet);
      const vydano = datumVydani(t, jeKoncovyZakazky);
      return [
        t.code ?? "",
        t.createdAt ? new Date(t.createdAt).toLocaleDateString("cs-CZ") : "",
        vydano ? new Date(vydano).toLocaleDateString("cs-CZ") : "",
        t.customerName || "",
        t.deviceLabel || "",
        t.status ? nazevStavu(t.status) : "",
        castka(m.revenue),
        castka(m.cost),
        castka(m.margin),
        vydaneIds.has(t.id) ? "ano" : "ne",
      ];
    });
    // bez-prekladu-do
    // BOM, aby Excel poznal UTF-8.
    const csv = "﻿" + [header, ...rows].map((r) => r.map(bunkaCsv).join(";")).join("\r\n");
    stahnoutSoubor(csv, `statistiky-${new Date().toISOString().slice(0, 10)}.csv`, "text/csv;charset=utf-8");
  }, [zakazkyObdobi, nazevStavu, costSources, jeStornoZakazky, jeKoncovyZakazky, vydaneIds, prepocet, dphServisu]);

  /** Kliknutí jen zapne stahování zakázek; soubor se sestaví, až dorazí zakázky i ceník. */
  const zadejExport = useCallback((druh: DruhExportu) => {
    setZakazkyProExport(true);
    setExportCeka(druh);
  }, []);

  useEffect(() => {
    if (!exportCeka || !zakazkyProExport || ticketsLoading || !costSourcesHotove || serverLoading) return;
    const druh = exportCeka;
    setExportCeka(null);
    if (ticketsError) {
      showToast(tr("Export se nepodařil: {chyba}", { chyba: ticketsError }), "error");
      return;
    }
    if (druh === "csv") {
      if (zakazkyObdobi.length === 0) {
        showToast(tr("V období nejsou žádné zakázky k exportu."), "info");
        return;
      }
      exportCsv();
      return;
    }
    const servisAktivni = mojeServisy.find((x) => x.id === activeServiceId)?.name ?? "Servis";
    // bez-prekladu-od: text do souboru
    const naklady = cesky(poznamkaKNakladum);
    const poznamka = prepocet.stitek
      ? `${naklady} Souhrnná čísla jsou ${prepocet.stitek} (zisk bez DPH); částky u jednotlivých zakázek jsou tak, jak jsou na zakázkách.`
      : naklady;
    // bez-prekladu-do
    // Soubor pro AI je v každém jazyce rozhraní stejný, česky.
    const e = cesky(() => sestavExportProAi({
      servis: konsolidovane ? mojeServisy.map((x) => x.name).join(", ") : servisAktivni,
      servisy: konsolidovane ? mojeServisy.map((x) => x.name) : undefined,
      obdobi: { typ: periodType, od: obdobi?.start ?? null, do: obdobi?.end ?? null },
      predchoziObdobi: srovnani ? { od: srovnani.start, do: srovnani.end } : null,
      pobocka: activeBranchId ? branchNames.get(activeBranchId) ?? null : null,
      zuzeni: popisZuzeni(),
      kpi: kpis,
      kpiPredchozi: prevKpis,
      rozpracovano,
      stavy: rozpracovaneStavy.map((s) => ({ key: s.key, label: nazevStavu(s.key), count: s.count })),
      topOpravy: serverStats?.topOpravy ?? [...opravy].sort((a, b) => b.count - a.count).slice(0, 5).map((r) => ({ name: r.name, count: r.count })),
      topZarizeni: serverStats?.topZarizeni ?? [...zarizeni].sort((a, b) => b.count - a.count).slice(0, 5).map((r) => ({ name: r.name, count: r.count })),
      marzeOpravy: opravy,
      marzeZarizeni: zarizeni,
      marzePobocky: konsolidovane ? [] : pobocky,
      marzeServisy: konsolidovane ? pobocky : [],
      mesice,
      technici: techniciUpr,
      skupiny: filteredSkupiny,
      costSources,
      jeStorno: jeStornoZakazky,
      jeKoncovy: jeKoncovyZakazky,
      nazevStavu,
      nazevPobocky,
      poznamkaKNakladum: poznamka,
    }));
    if (druh === "json") {
      stahnoutSoubor(JSON.stringify(e, null, 2), nazevSouboruExportu("json"), "application/json;charset=utf-8");
    } else {
      stahnoutSoubor(cesky(() => exportDoMarkdownu(e)), nazevSouboruExportu("md"), "text/markdown;charset=utf-8");
    }
    showToast(trN(e.zakazky.length, "Export pro AI je stažený ({n} zakázek, anonymně).", "Export pro AI je stažený ({n} zakázek, anonymně).", "Export pro AI je stažený ({n} zakázek, anonymně)."), "success");
  }, [
    exportCeka, zakazkyProExport, ticketsLoading, ticketsError, costSourcesHotove, serverLoading, zakazkyObdobi, exportCsv,
    mojeServisy, activeServiceId, konsolidovane, periodType, obdobi, srovnani, activeBranchId, branchNames, popisZuzeni,
    kpis, prevKpis, rozpracovano, rozpracovaneStavy, serverStats, opravy, zarizeni, pobocky, mesice, techniciUpr,
    filteredSkupiny, costSources, jeStornoZakazky, jeKoncovyZakazky, nazevStavu, nazevPobocky, poznamkaKNakladum, prepocet,
  ]);

  if (!activeServiceId) {
    return (
      <div data-tour="statistics-main" className="st-stranka">
        <Card style={{ padding: "var(--space-8)", textAlign: "center", color: "var(--muted)" }}>
          {tr("Vyberte servis v postranním panelu pro zobrazení statistik.")}
        </Card>
      </div>
    );
  }

  // ---------- Dlaždice ----------
  const zmena = (vyber: (k: Kpis) => number, format: (n: number) => string, extra: Partial<Zmena> = {}): Zmena | undefined =>
    prevKpis ? { current: vyber(kpis), previous: vyber(prevKpis), formatAbsolute: format, ...extra } : undefined;
  const posledni12 = mesice.slice(-12);
  const stitekZisku = dphServisu?.platce ? tr("bez DPH") : null;
  const stitekTrzeb = stitekDph(prepocet);
  const popisObd = popisObdobi(periodType, obdobi, posun);

  const lista = (
    <div className="st-lista">
      <div className="st-druhy">
        <Segmented<PeriodType>
          ariaLabel={tr("Časové období")}
          dataTour="statistics-period"
          size="sm"
          value={periodType}
          onChange={zmenObdobi}
          options={PERIOD_OPTIONS.map((o) => ({ ...o, label: trD(o.label) }))}
        />
      </div>

      {lzePosouvat && (
        <div className="st-sipky" data-tour="statistics-sipky">
          <button type="button" className="st-sipka" aria-label={tr("Předchozí období")} title={tr("Předchozí období")} onClick={() => posunout(-1)}>
            ‹
          </button>
          <div className="st-sipky__popis" aria-live="polite">
            <b>{popisObd}</b>
            {porovnaniPopis && <small>{porovnaniPopis}</small>}
          </div>
          <button
            type="button"
            className="st-sipka"
            aria-label={tr("Další období")}
            title={tr("Další období")}
            onClick={() => posunout(1)}
            disabled={posun >= 0}
          >
            ›
          </button>
        </div>
      )}

      {periodType === "custom" && (
        <span className="st-vlastni">
          <Input
            type="date"
            aria-label={tr("Od")}
            value={customStartDate}
            max={customEndDate || undefined}
            onChange={(e) => setCustomStartDate(e.target.value)}
            style={{ width: 150, padding: "6px var(--space-2)", fontSize: "var(--text-sm)" }}
          />
          <span style={{ color: "var(--muted)", fontSize: "var(--text-sm)" }}>–</span>
          <Input
            type="date"
            aria-label={tr("Do")}
            value={customEndDate}
            min={customStartDate || undefined}
            onChange={(e) => setCustomEndDate(e.target.value)}
            style={{ width: 150, padding: "6px var(--space-2)", fontSize: "var(--text-sm)" }}
          />
        </span>
      )}

      {lzePosouvat && (
        <select
          className="st-vyber"
          aria-label={tr("Porovnat s")}
          data-tour="statistics-porovnat"
          value={rezimPorovnani}
          onChange={(e) => setRezimPorovnani(e.target.value as RezimPorovnani)}
        >
          <option value="predchozi">{tr("Porovnat s předchozím")}</option>
          <option value="loni">{tr("Porovnat se stejným obdobím loni")}</option>
          <option value="vypnuto">{tr("Bez porovnání")}</option>
        </select>
      )}

      {prepocet.prepinac && (
        <select
          className="st-vyber"
          aria-label={tr("Částky")}
          data-tour="statistics-dph"
          value={rezimDph}
          onChange={(e) => zmenRezimDph(e.target.value as RezimDph)}
          title={tr("Zisk a marže jsou vždy bez DPH – daň není peníz servisu.")}
        >
          <option value="bez">{tr("Částky bez DPH")}</option>
          <option value="s">{tr("Tržby s DPH")}</option>
        </select>
      )}

      {lzeKonsolidovat && (
        <Segmented<"servis" | "vse">
          ariaLabel={tr("Rozsah statistik")}
          size="sm"
          value={konsolidovane ? "vse" : "servis"}
          onChange={(next) => setKonsolidovane(next === "vse")}
          options={[
            { value: "servis", label: tr("Tento servis") },
            { value: "vse", label: tr("Všechny servisy ({pocet})", { pocet: mojeServisy.length }) },
          ]}
        />
      )}

      <span className="st-lista__mezera" />
      <ExportMenu onExport={zadejExport} bezi={exportCeka} zakazano={nacitani || dphChybi} />

      {drillDown && drillLabel && (
        <span className="st-filtr">
          <span>
            {drillLabel} · {zakazky(pocetVeVyberu)}
          </span>
          <button type="button" onClick={() => setDrillDown(null)} aria-label={tr("Zrušit filtr")} title={tr("Zrušit filtr")}>
            <XIcon size={12} />
          </button>
        </span>
      )}
    </div>
  );

  const kostra = (
    <>
      <div role="status" aria-live="polite" style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" }}>
        {tr("Načítání statistik…")}
      </div>
      <div className="st-hero">
        {[0, 1, 2, 3].map((i) => (
          <KostraDlazdice key={i} />
        ))}
      </div>
      <div className="st-mini">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <KostraDlazdice key={i} mala />
        ))}
      </div>
    </>
  );

  const chybaKarta = chybaNacteni && (
    <Card
      role="alert"
      style={{
        padding: "var(--pad-24)",
        display: "flex",
        alignItems: "center",
        gap: "var(--space-4)",
        flexWrap: "wrap",
        borderColor: "var(--danger)",
        background: "var(--danger-soft)",
      }}
    >
      <div style={{ flex: 1, minWidth: 200 }}>
        <div style={{ fontWeight: 700, color: "var(--danger-text)", marginBottom: "var(--space-1)" }}>{tr("Statistiky se nepodařilo načíst")}</div>
        <div style={{ fontSize: "var(--text-base)", color: "var(--text)", overflowWrap: "anywhere" }}>{chybaNacteni}</div>
      </div>
      <Button variant="primary" size="sm" onClick={() => setReloadToken((t) => t + 1)}>
        {tr("Zkusit znovu")}
      </Button>
    </Card>
  );

  const prazdno = pocetVeVyberu === 0 && vydanoVeVyberu === 0 && (
    <div
      role="status"
      style={{
        fontSize: "var(--text-sm)",
        color: "var(--muted)",
        border: "1px solid var(--border)",
        borderRadius: "var(--radius-lg)",
        background: "var(--panel)",
        padding: "var(--space-4)",
        lineHeight: 1.6,
      }}
    >
      <div style={{ fontWeight: 800, color: "var(--text)", marginBottom: 4 }}>{tr("Za vybrané období tu zatím nic není.")}</div>
      {tr("Čísla se naplní sama, jakmile projdou první zakázky – nic se nemusí nastavovat. Tržby a zisk se počítají ze zakázek vydaných v období, počty podle přijetí; zkuste šipkou předchozí období nebo „Vše“.")}
      <div style={{ display: "flex", gap: "var(--space-2)", flexWrap: "wrap", marginTop: "var(--space-3)" }}>
        <Button variant="primary" size="sm" onClick={() => window.dispatchEvent(new CustomEvent("jobsheet:request-new-order", { detail: {} }))}>
          {tr("Založit zakázku")}
        </Button>
        <Button variant="ghost" size="sm" onClick={() => window.dispatchEvent(new CustomEvent("jobsheet:pruvodce", { detail: { id: "statistiky" } }))}>
          {tr("Ukázat, jak statistiky fungují")}
        </Button>
      </div>
    </div>
  );

  const ukazatPobocky = konsolidovane || (hasBranches && !activeBranchId);

  const prehled = (
    <>
      <div className="st-hero" data-tour="statistics-kpi">
        <HlavniDlazdice
          nazev={tr("Tržby")}
          stitek={stitekTrzeb}
          hodnota={formatCurrencyRounded(kpis.totalRevenue)}
          zmena={zmena((k) => k.totalRevenue, formatCurrencyRounded)}
          popisZmeny={porovnaniPopis}
          podtext={tr("z {zakazky} vydaných", { zakazky: zakazky(kpis.issuedTickets) })}
          krivka={posledni12.map((m) => m.revenue)}
          popisKrivky={tr("Tržby – posledních 12 měsíců")}
        />
        <HlavniDlazdice
          nazev={tr("Zisk")}
          stitek={stitekZisku}
          hodnota={formatCurrencyRounded(kpis.profit)}
          zmena={zmena((k) => k.profit, formatCurrencyRounded, { absolute: (prevKpis?.profit ?? 0) <= 0 })}
          popisZmeny={porovnaniPopis}
          podtext={tr("tržby − náklady − slevy")}
          krivka={posledni12.map((m) => m.margin)}
          popisKrivky={tr("Zisk – posledních 12 měsíců")}
        />
        <HlavniDlazdice
          nazev={tr("Marže")}
          hodnota={procenta(kpis.marginPct)}
          zmena={zmena((k) => k.marginPct, (n) => procentniBody(n, Math.abs(n) < 10 ? 1 : 0), { absolute: true })}
          popisZmeny={porovnaniPopis}
          podtext={stitekZisku ? tr("zisk z tržeb bez DPH") : tr("zisk z tržeb")}
          krivka={posledni12.map((m) => (m.revenue > 0 ? (m.margin / m.revenue) * 100 : 0))}
          popisKrivky={tr("Marže – posledních 12 měsíců")}
        />
        <HlavniDlazdice
          nazev={tr("Přijato zakázek")}
          hodnota={celeCislo(kpis.totalTickets)}
          zmena={zmena((k) => k.totalTickets, celeCislo)}
          popisZmeny={porovnaniPopis}
          podtext={tr("vydáno {pocet}", { pocet: celeCislo(kpis.issuedTickets) })}
          krivka={posledni12.map((m) => m.count)}
          popisKrivky={tr("Přijaté zakázky – posledních 12 měsíců")}
        />
      </div>

      <div className="st-mini">
        <MalaDlazdice
          nazev={tr("Průměrná zakázka")}
          hodnota={formatCurrencyRounded(kpis.averageTicketPrice)}
          zmena={zmena((k) => k.averageTicketPrice, formatCurrencyRounded)}
          popisZmeny={porovnaniPopis}
        />
        <MalaDlazdice
          nazev={tr("Průměrná doba")}
          hodnota={formatDoba(kpis.averageTicketDurationDays)}
          zmena={
            prevKpis && kpis.averageTicketDurationDays > 0 && prevKpis.averageTicketDurationDays > 0
              ? zmena((k) => k.averageTicketDurationDays, (n) => dny(Number(n.toFixed(1))), { absolute: true, invert: true })
              : undefined
          }
          popisZmeny={porovnaniPopis}
          podtext={tr("od přijetí po vydání")}
        />
        <MalaDlazdice
          nazev={tr("Rozpracováno")}
          hodnota={celeCislo(rozpracovano.pocet)}
          podtext={rozpracovano.nacenenych > 0 ? tr("naceněno {castka}", { castka: formatCurrencyRounded(rozpracovano.prijem) }) : tr("zatím bez ceny")}
        />
        <MalaDlazdice
          nazev={tr("Reklamace", undefined, "počet")}
          hodnota={reklamace ? celeCislo(reklamace.ted) : "—"}
          zmena={
            reklamace && reklamace.pred !== null
              ? { current: reklamace.ted, previous: reklamace.pred, formatAbsolute: celeCislo, absolute: true, invert: true }
              : undefined
          }
          popisZmeny={porovnaniPopis}
          podtext={tr("přijaté v období")}
        />
        <MalaDlazdice
          nazev={tr("Náklady")}
          hodnota={formatCurrencyRounded(kpis.totalCosts)}
          zmena={zmena((k) => k.totalCosts, formatCurrencyRounded, { invert: true })}
          popisZmeny={porovnaniPopis}
          podtext={tr("opravy a díly")}
        />
        <MalaDlazdice
          nazev={tr("Slevy")}
          hodnota={formatCurrencyRounded(kpis.totalDiscounts)}
          zmena={zmena((k) => k.totalDiscounts, formatCurrencyRounded, { invert: true })}
          popisZmeny={porovnaniPopis}
        />
      </div>

      <details className="st-poznamka">
        <summary>{tr("Jak se počítá ▾")}</summary> {costsFootnote}
      </details>
      <div className="st-poznamka" style={{ marginTop: "calc(-1 * var(--space-3))" }}>
        {!stitekTrzeb
          ? tr("Peníze podle data vydání, počty podle přijetí.")
          : rezimDph === "s"
            ? tr("Peníze podle data vydání, počty podle přijetí · tržby s DPH, zisk a marže bez DPH.")
            : tr("Peníze podle data vydání, počty podle přijetí · částky bez DPH.")}
        {drillDown
          ? ` ${tr("Ve výběru {zakazky} z {prijatych} přijatých a {vydano} z {vydanych} vydaných.", { zakazky: zakazky(pocetVeVyberu), prijatych: celeCislo(pocetVObdobi), vydano: celeCislo(vydanoVeVyberu), vydanych: celeCislo(vydanoVObdobi) })}`
          : ""}
      </div>

      {prazdno}

      <div className="st-mrizka2">
        <CoSeZmenilo postrehy={postrehy} porovnani={porovnaniPopis} onOprava={vybratOpravu} onPrejdi={navigovat} />
        <Rozpracovane
          pocet={rozpracovaneStavy.reduce((a, s) => a + s.count, 0) || rozpracovano.pocet}
          naceneno={rozpracovano.prijem}
          nacenenych={rozpracovano.nacenenych}
          stavy={rozpracovaneStavy}
          nacitam={otevreneNacitam}
          chyba={otevreneChyba}
          onOtevrit={onOpenTicket}
        />
      </div>

      <Card className="st-karta" data-tour="statistics-trend">
        <div className="st-karta__hlava">
          <h2>{tr("Tržby a zisk po měsících")}</h2>
          <span className="st-tlumene">
            {stitekTrzeb ? tr("tržby {stitek} · posledních 12 měsíců", { stitek: stitekTrzeb }) : tr("posledních 12 měsíců")}
          </span>
        </div>
        <TrendGraf
          mesice={mesice}
          vybrany={mesicZGrafu ? { year: mesicZGrafu.year, monthIndex: mesicZGrafu.month } : null}
          onVyber={vybratMesic}
          uzky={uzky}
        />
      </Card>

      {ukazatPobocky ? (
        <div className="st-mrizka2 st-mrizka2--pul">
          <Pobocky nadpis={konsolidovane ? tr("Servisy vedle sebe") : tr("Pobočky vedle sebe")} radky={pobocky} pred={pobockyPred} porovnani={porovnaniPopis} />
          <KdeSeZtraciMarze opravy={opravy} kpi={kpis} onPrejdi={navigovat} onOprava={vybratOpravu} />
        </div>
      ) : (
        <KdeSeZtraciMarze opravy={opravy} kpi={kpis} onPrejdi={navigovat} onOprava={vybratOpravu} />
      )}

      <Zebricek
        opravy={opravy}
        zarizeni={zarizeni}
        opravyPred={opravyPred}
        zarizeniPred={zarizeniPred}
        porovnani={porovnaniPopis}
        vybrano={drillDown && (drillDown.type === "repair" || drillDown.type === "device") ? { type: drillDown.type, value: drillDown.value } : null}
        onVyber={vybratZebricek}
        uzky={uzky}
      />

      {podrobnosti ? (
        <div className="st-mrizka2 st-mrizka2--pul">
          <DilyKarta data={podrobnosti} prepocet={prepocet} uzky={uzky} onPrejdi={(p) => navigovat(p as "inventory")} />
          <DobaKarta data={podrobnosti} uzky={uzky} />
        </div>
      ) : podrobnostiChyba ? (
        <Card className="st-karta">
          <div className="st-tlumene">{tr("Díly a dobu opravy se nepodařilo načíst: {chyba}", { chyba: podrobnostiChyba })}</div>
        </Card>
      ) : null}

      {/* Celá šířka: 24 hodin vedle sebe se do půlky nevejde. */}
      <Card className="st-karta" data-tour="statistics-hodiny">
        <div className="st-karta__hlava">
          <h2>{tr("Kdy lidé chodí")}</h2>
        </div>
        {podrobnostiChyba ? (
          <div className="st-tlumene">{tr("Rozložení po hodinách se nepodařilo načíst: {chyba}", { chyba: podrobnostiChyba })}</div>
        ) : podrobnostiNacitam && !podrobnosti ? (
          <div className="st-tlumene">{tr("Načítám časy zakázek…")}</div>
        ) : (
          <HodinyChart bunky={podrobnosti?.hodiny ?? []} uzky={uzky} />
        )}
      </Card>
    </>
  );

  return (
    <div data-tour="statistics-main" className="st-stranka">
      <div className="st-hlavicka">
        <div>
          <h1 className="ui-page-header__title">{tr("Statistiky")}</h1>
          <div className="st-podnadpis">{tr("Klepnutím na měsíc, opravu nebo zařízení zúžíte výběr.")}</div>
        </div>
        <div className="st-zalozky" role="tablist" aria-label={tr("Pohled")}>
          <button type="button" role="tab" className="st-zalozka" data-tour="statistics-view-prehled" aria-selected={zalozka === "prehled"} onClick={() => setZalozka("prehled")}>
            {tr("Přehled")}
          </button>
          <button
            type="button"
            role="tab"
            className="st-zalozka"
            data-tour="statistics-view-clenove"
            aria-selected={zalozka === "clenove"}
            onClick={() => setZalozka("clenove")}
          >
            {tr("Členové")}
          </button>
          <button
            type="button"
            role="tab"
            className="st-zalozka"
            data-tour="statistics-view-tabulka"
            aria-selected={zalozka === "zakazky"}
            aria-label={tr("Zakázky v období")}
            onClick={() => setZalozka("zakazky")}
          >
            <span className="st-jen-pc">{tr("Zakázky v období")}</span>
            <span className="st-jen-mobil">{tr("Zakázky")}</span>
          </button>
        </div>
      </div>

      {lista}

      {nacitani && kostra}
      {!nacitani && chybaKarta}
      {!nacitani && !chybaNacteni && zalozka === "prehled" && prehled}
      {!nacitani && !chybaNacteni && zalozka === "clenove" && (
        <Clenove
          radky={clenoveUpr}
          nacitam={clenoveNacitam}
          chyba={clenoveChyba}
          uzky={uzky}
          stitek={stitekTrzeb}
          ziskStitek={stitekZisku}
          porovnani={porovnaniPopis}
          zakladKZobrazeni={prepocet.trzby > 0 ? prepocet.zaklad / prepocet.trzby : 1}
        />
      )}
      {!nacitani && !chybaNacteni && zalozka === "zakazky" && (
        <TabulkaZakazek
          zakazkyObdobi={zakazkyObdobi}
          vydaneIds={vydaneIds}
          costSources={costSources}
          jeStorno={jeStornoZakazky}
          jeKoncovy={jeKoncovyZakazky}
          nazevStavu={nazevStavu}
          barvaStavu={barvaStavu}
          prepocet={prepocet}
          onOpenTicket={onOpenTicket}
          onCsv={exportCsv}
          uzky={uzky}
        />
      )}
    </div>
  );
}
