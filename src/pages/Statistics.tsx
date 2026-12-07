import { useCallback, useEffect, useMemo, useState } from "react";
import { Button, Card, Input, PageHeader, Pill, Segmented, Selectable, Toolbar, ToolbarSpacer } from "../components/ui";
import { SectionHeading } from "../components/SectionHeading";
import {
  ClockIcon,
  CoinsIcon,
  DeviceIcon,
  DocumentIcon,
  DownloadIcon,
  GiftIcon,
  StatusIcon,
  TrendIcon,
  WrenchIcon,
  XIcon,
} from "../components/icons";
import { supabase } from "../lib/supabaseClient";
import { fetchAllPages } from "../lib/fetchAllPages";
import { loadLastReceivedPrices } from "../lib/purchaseOrders";
import { nactiStatistiky, type StatistikyPrehled, nactiTechnici, type ServerTechnik } from "../lib/statistikyServer";
import { mapSupabaseTicketToTicketEx, type TicketEx } from "./Orders";
import { useStatuses } from "../state/StatusesStore";
import { KpiTile, KpiTileSkeleton } from "./Statistics/KpiTile";
import { MonthlyChart, type MonthStat } from "./Statistics/MonthlyChart";
import { HodinyChart } from "./Statistics/HodinyChart";
import { RankList } from "./Statistics/RankList";
import { StatusBars } from "./Statistics/StatusBars";
import { MarginList } from "./Statistics/MarginList";
import { useBranches, filterByBranch } from "../context/BranchContext";
import { stornoPodleStavu } from "../lib/stornoStav";
import { MAX_OTEVRENY_USEK_HODIN } from "../lib/usekyPrace";
import { marginByBranch, marginByService, type MarginRow } from "./Statistics/margin";
import { useEntitlements } from "../hooks/useEntitlements";
import {
  EMPTY_COST_SOURCES,
  marginByDevice,
  marginByRepair,
  ticketMargin,
  type CostSources,
  type JeStorno,
} from "./Statistics/margin";
import { PRAZDNE_KPI, computeKpisObdobi, datumVydani, rozdelPodleObdobi, spocitejRozpracovano, type JeKoncovy } from "./Statistics/kpi";
import { celeCislo, cislo, dny, formatCurrencyRounded, monthLabelLong, zakazky } from "./Statistics/format";
import { exportDoMarkdownu, nazevSouboruExportu, sestavExportProAi } from "./Statistics/exportProAi";
import { stahnoutSoubor } from "../lib/stahnoutSoubor";
import { showToast } from "../components/Toast";
import {
  COMPARABLE_PERIODS,
  periodRange,
  previousPeriodRange,
  vObdobi,
  type DateRange,
  type PeriodType,
} from "./Statistics/obdobi";

// branch_id, handback_method a warranty_claim jsou tu kvůli exportu pro AI
// (pobočka, způsob předání, záruční oprava); pobočku navíc potřebuje
// filterByBranch, aby tabulka v pobočce ukazovala jen její zakázky.
const TICKETS_SELECT =
  "id,service_id,code,title,status,notes,customer_id,customer_name,customer_phone,customer_email,customer_address_street,customer_address_city,customer_address_zip,customer_company,customer_ico,customer_info,device_serial,device_passcode,device_condition,device_note,external_id,handoff_method,handback_method,warranty_claim,branch_id,estimated_price,performed_repairs,diagnostic_text,diagnostic_photos,diagnostic_photos_before,discount_type,discount_value,created_at,completed_at,updated_at,version";

type ViewMode = "cards" | "table" | "charts";

type DrillDown =
  | null
  | { type: "status"; value: string }
  | { type: "month"; year: number; month: number }
  | { type: "repair"; value: string }
  | { type: "device"; value: string };

type DrillFacet = Exclude<DrillDown, null>["type"];

const PERIOD_OPTIONS: Array<{ value: PeriodType; label: string }> = [
  { value: "today", label: "Dnes" },
  { value: "week", label: "Týden" },
  { value: "month", label: "Měsíc" },
  { value: "quarter", label: "Kvartál" },
  { value: "year", label: "Rok" },
  { value: "all", label: "Vše" },
  { value: "custom", label: "Vlastní" },
];

// ========================
// Výpočty
// ========================

function topCounts(counts: Record<string, number>, limit: number): Array<{ name: string; count: number }> {
  return Object.entries(counts)
    .sort(([, a], [, b]) => b - a)
    .slice(0, limit)
    .map(([name, count]) => ({ name, count }));
}

function formatDuration(days: number): string {
  if (days <= 0) return "—";
  if (days < 1) return `${Math.round(days * 24)} h`;
  return dny(Number(days.toFixed(1)));
}

/**
 * Doplní do měsíční řady prázdné měsíce.
 *
 * Osa jde od začátku období (nebo od první zakázky) po dnešek (nebo konec
 * období) – prázdné měsíce jsou informace sama o sobě a bez nich by graf
 * tvářil, že se pracovalo pořád stejně.
 */
function doplnPrazdneMesice(
  sData: MonthStat[],
  minTime: number,
  maxTime: number,
  range: DateRange | null,
  now: Date
): MonthStat[] {
  if (sData.length === 0 || !Number.isFinite(minTime)) return [];
  const byMonth = new Map(sData.map((m) => [`${m.year}-${m.monthIndex}`, m]));

  const firstData = new Date(minTime);
  const startSource = range && range.start < firstData ? range.start : firstData;
  const endCandidate = range && range.end < now ? range.end : now;
  const lastData = new Date(maxTime);
  const endSource = lastData > endCandidate ? lastData : endCandidate;

  const result: MonthStat[] = [];
  const cursor = new Date(startSource.getFullYear(), startSource.getMonth(), 1);
  const end = new Date(endSource.getFullYear(), endSource.getMonth(), 1);
  while (cursor <= end && result.length < 240) {
    const y = cursor.getFullYear();
    const m = cursor.getMonth();
    result.push(byMonth.get(`${y}-${m}`) ?? { year: y, monthIndex: m, count: 0, revenue: 0, margin: 0 });
    cursor.setMonth(m + 1);
  }
  return result;
}

/**
 * Sedí zakázka na zúžení výběru? Měsíc se posuzuje podle `datum` – u počtů
 * je to přijetí, u peněz vydání (stejně jako na serveru); stav, zařízení a
 * oprava jsou pro obojí stejné.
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

/** Hodnota do CSV – středník jako oddělovač (české Excel), uvozovky podle potřeby. */
function csvCell(value: string): string {
  return /[";\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

// ========================
// Stránka
// ========================

type StatisticsProps = {
  activeServiceId: string | null;
  onOpenTicket?: (ticketId: string) => void;
};

export default function Statistics({ activeServiceId, onOpenTicket }: StatisticsProps) {
  const { getByKey, statuses, isFinal } = useStatuses();
  /**
   * Stav v databázi je anglický klíč ("received", "ready"). Zbytek aplikace
   * ho překládá přes getByKey; tady taky, aby uživatel neviděl "received"
   * tam, kde v seznamu zakázek stojí "Přijato".
   */
  const nazevStavu = useCallback(
    (key: string) => (key === "unknown" ? "Neznámý" : getByKey(key)?.label ?? key),
    [getByKey]
  );

  /**
   * Stornované zakázky se do peněz nepočítají – servis za ně nic nedostal.
   * Stejné pravidlo má i databázová funkce `statistiky_prehled`, jinak by se
   * čísla ze serveru rozešla se záložním výpočtem v prohlížeči.
   */
  const jeStornoStatus = useMemo(() => stornoPodleStavu(statuses), [statuses]);
  const jeStornoZakazky = useCallback<JeStorno>((t: TicketEx) => jeStornoStatus(t.status), [jeStornoStatus]);
  /**
   * Koncový stav = zakázka je vydaná. Peníze se počítají podle data přepnutí
   * do něj, ne podle přijetí – jako v `statistiky_prehled`.
   */
  const jeKoncovyZakazky = useCallback<JeKoncovy>((t: TicketEx) => isFinal(t.status ?? ""), [isFinal]);

  const [allTickets, setAllTickets] = useState<TicketEx[]>([]);
  const [ticketsLoading, setTicketsLoading] = useState(true);
  const [ticketsError, setTicketsError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [periodType, setPeriodType] = useState<PeriodType>("all");
  const [customStartDate, setCustomStartDate] = useState("");
  const [customEndDate, setCustomEndDate] = useState("");
  const [viewMode, setViewMode] = useState<ViewMode>("cards");
  const [drillDown, setDrillDown] = useState<DrillDown>(null);
  const [compareWithPrevious, setCompareWithPrevious] = useState(false);
  /** Ceník a nákupní ceny dílů – záložní zdroj nákladů. Při chybě zůstane prázdný. */
  const [costSources, setCostSources] = useState<CostSources>(EMPTY_COST_SOURCES);
  const [costSourcesError, setCostSourcesError] = useState<string | null>(null);
  /**
   * Konsolidované statistiky (Enterprise): čísla přes všechny servisy, které
   * uživatel spravuje, ne jen přes pobočky jednoho. Servisy si dotáhne sám –
   * stránka dostává jen ten aktivní.
   */
  const { has: maModul } = useEntitlements(activeServiceId);
  const [konsolidovane, setKonsolidovane] = useState(false);
  const [mojeServisy, setMojeServisy] = useState<Array<{ id: string; name: string }>>([]);
  /**
   * Plátce DPH a jestli jsou ceny oprav uvedené s daní. Statistiky sčítají
   * ceny tak, jak jsou u zakázky – u plátce s cenami včetně DPH je tedy
   * „Celkový příjem“ částka s daní, ne základ. Účetní má jiné číslo, tak to
   * musí být pod kartami napsané.
   */
  const [dphServisu, setDphServisu] = useState<{ platce: boolean; cenySDph: boolean } | null>(null);
  /**
   * Hotové agregace ze serveru. Dokud dorazí, stránka nemusí stahovat žádnou
   * zakázku – ty se načítají jen pro tabulku a export, kde jde o jednotlivé
   * řádky, a jako záloha, když RPC selže.
   */
  const [serverStats, setServerStats] = useState<StatistikyPrehled | null>(null);
  const [serverLoading, setServerLoading] = useState(true);
  const [serverNedostupny, setServerNedostupny] = useState(false);
  /** KPI techniků – samostatné RPC, aby hlavní přehled zůstal beze změny. */
  const [technici, setTechnici] = useState<ServerTechnik[]>([]);

  useEffect(() => {
    if (!supabase || !activeServiceId) return;
    let cancelled = false;
    void (async () => {
      const { data: user } = await supabase!.auth.getUser();
      const uid = user?.user?.id;
      if (!uid) return;
      const { data: clenstvi } = await (supabase!.from("service_memberships") as any)
        .select("service_id")
        .eq("user_id", uid)
        // Skrytá členství (majitel aplikace v cizích servisech) se do
        // souhrnných statistik nepočítají – jinak by se čísla zákazníků
        // sečetla dohromady s jeho vlastními.
        .eq("skryty", false);
      const ids = ((clenstvi ?? []) as Array<{ service_id: string }>).map((m) => m.service_id);
      if (ids.length === 0) return;
      const { data: servisy } = await (supabase!.from("services") as any)
        .select("id, name, vat_payer, prices_include_vat")
        .in("id", ids);
      if (cancelled || !Array.isArray(servisy)) return;
      setMojeServisy(servisy.map((x: any) => ({ id: String(x.id), name: String(x.name ?? "Servis") })));
      const aktivni = servisy.find((x: any) => String(x.id) === activeServiceId);
      setDphServisu(aktivni ? { platce: aktivni.vat_payer === true, cenySDph: aktivni.prices_include_vat !== false } : null);
    })();
    return () => { cancelled = true; };
  }, [activeServiceId]);

  const lzeKonsolidovat = maModul("consolidated") && mojeServisy.length > 1;
  useEffect(() => { if (!lzeKonsolidovat) setKonsolidovane(false); }, [lzeKonsolidovat]);

  // Přes text, ne pole: `mojeServisy` se dotahují až po prvním vykreslení a
  // nové pole se stejnými id by jinak znovu spustilo všechna načítání.
  const klicServisu = konsolidovane
    ? [...mojeServisy.map((x) => x.id)].sort().join(",")
    : activeServiceId ?? "";
  const idsServisu = useMemo(() => (klicServisu ? klicServisu.split(",") : []), [klicServisu]);

  /**
   * Export pro AI potřebuje jednotlivé zakázky i v kartách a grafech.
   * `zakazkyProExport` se po prvním kliknutí už nevrací na false – jinak by
   * se po stažení zakázky zahodily a druhé kliknutí by je tahalo znovu.
   * `exportCeka` je formát, na který se čeká, než zakázky a ceník dorazí.
   */
  const [zakazkyProExport, setZakazkyProExport] = useState(false);
  const [exportCeka, setExportCeka] = useState<"md" | "json" | null>(null);
  const [costSourcesHotove, setCostSourcesHotove] = useState(false);

  /**
   * Jednotlivé zakázky jsou potřeba jen pro tabulku a její export – a jako
   * záloha, když serverové agregace selžou. Pro karty a grafy se nestahují,
   * dokud o ně nepožádá export pro AI.
   */
  const zakazkyProZobrazeni = viewMode === "table" || serverNedostupny;
  const potrebujeZakazky = zakazkyProZobrazeni || zakazkyProExport;

  /**
   * Časy zakázek pro graf „Kdy lidé chodí“. Serverové agregace hodiny
   * neznají a tahat kvůli nim celé zakázky (opravy, fotky, poznámky) by
   * bylo zbytečné – stačí pár sloupců. Stahují se v kartách i grafech,
   * v tabulce graf není.
   */
  type CasZakazky = {
    id: string;
    status: string;
    created_at: string;
    completed_at: string | null;
    branch_id: string | null;
    handoff_method: string | null;
    handback_method: string | null;
  };
  const [casyZakazek, setCasyZakazek] = useState<CasZakazky[]>([]);
  const [casyNacitam, setCasyNacitam] = useState(false);
  const [casyChyba, setCasyChyba] = useState<string | null>(null);
  useEffect(() => {
    const client = supabase;
    if (!client || idsServisu.length === 0 || viewMode === "table") return;
    let cancelled = false;
    setCasyNacitam(true);
    setCasyChyba(null);
    (async () => {
      const { data, error } = await fetchAllPages<CasZakazky>((from, to) =>
        client
          .from("tickets")
          .select("id, status, created_at, completed_at, branch_id, handoff_method, handback_method")
          .in("service_id", idsServisu)
          .is("deleted_at", null)
          .eq("ukazka", false) // ukázkové zakázky do statistik nepatří
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .range(from, to)
      );
      if (cancelled) return;
      if (error) setCasyChyba((error as { message?: string }).message ?? String(error));
      else setCasyZakazek(data);
      setCasyNacitam(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [idsServisu, viewMode, reloadToken]);

  useEffect(() => {
    if (!activeServiceId || !supabase) {
      setAllTickets([]);
      setTicketsLoading(false);
      setTicketsError(null);
      return;
    }
    if (!potrebujeZakazky) {
      // Zůstat v „načítá se“: po přepnutí na tabulku se tak rovnou ukáže
      // kostra místo hlášky, že v období nejsou žádné zakázky.
      setAllTickets([]);
      setTicketsLoading(true);
      setTicketsError(null);
      return;
    }
    const client = supabase;
    let cancelled = false;
    setTicketsLoading(true);
    setTicketsError(null);
    (async () => {
      try {
        const { data, error } = await fetchAllPages((from, to) =>
          client
            .from("tickets")
            .select(TICKETS_SELECT)
            .in("service_id", idsServisu)
            .is("deleted_at", null)
            .eq("ukazka", false) // ukázkové zakázky do statistik nepatří
            .order("created_at", { ascending: false })
            .order("id", { ascending: false })
            .range(from, to)
        );
        if (error) throw error;
        if (cancelled) return;
        setAllTickets((data || []).map((row) => mapSupabaseTicketToTicketEx(row)));
      } catch (err) {
        if (cancelled) return;
        setTicketsError(err instanceof Error ? err.message : "Zakázky se nepodařilo načíst.");
        setAllTickets([]);
      } finally {
        if (!cancelled) setTicketsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeServiceId, reloadToken, idsServisu, potrebujeZakazky]);

  // Ceník oprav a nákupní ceny dílů – jednou za servis. Když se nenačtou,
  // marže se počítá jen z `costs` u provedených oprav a poznámka pod KPI to řekne.
  // Potřeba jen pro výpočet v prohlížeči; serverové agregace si ceník načtou samy.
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
          client.from("inventory_products").select("id, purchase_price").eq("service_id", activeServiceId).order("id").range(from, to)
        ),
        fetchAllPages<RepairRow>((from, to) =>
          client.from("repairs").select("id, costs, product_ids").eq("service_id", activeServiceId).order("id").range(from, to)
        ),
        // Poslední přijaté ceny z objednávek u dodavatele mají přednost před
        // ruční cenou na produktu. Server bez objednávek (`nedostupne`) není
        // chyba – prostě se počítá jen z ručních cen.
        loadLastReceivedPrices(activeServiceId),
      ]);
      if (cancelled) return;
      const err = productsRes.error || repairsRes.error || (orderPricesRes.error && !orderPricesRes.nedostupne ? orderPricesRes.error : null);
      if (err) {
        console.warn("[Statistics] Ceník/sklad se nenačetl, marže jen z nákladů oprav:", err);
        setCostSources(EMPTY_COST_SOURCES);
        setCostSourcesError((err as { message?: string })?.message ?? "Ceník a sklad se nepodařilo načíst.");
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
        setCostSourcesError(err instanceof Error ? err.message : "Ceník a sklad se nepodařilo načíst.");
      })
      // I s chybou je „hotovo“: export pak počítá jen z nákladů u oprav a
      // poznámka v souboru to řekne.
      .finally(() => {
        if (!cancelled) setCostSourcesHotove(true);
      });
    return () => {
      cancelled = true;
    };
  }, [activeServiceId, reloadToken, potrebujeZakazky]);

  const compareAvailable = COMPARABLE_PERIODS.includes(periodType);
  const compareActive = compareWithPrevious && compareAvailable;

  // Hranice období počítá stránka – zná časové pásmo i to, co má uživatel
  // vybrané v liště. Server dostane hotové „od–do“.
  const obdobi = useMemo(
    () => periodRange(periodType, customStartDate, customEndDate, new Date()),
    [periodType, customStartDate, customEndDate]
  );
  const predchoziObdobi = useMemo(
    () => (compareActive ? previousPeriodRange(periodType, new Date()) : null),
    [periodType, compareActive]
  );

  // Zakázky ve vybraném období
  // Pobočka z lišty: filtr zakázek; při „Všechny pobočky“ přibude srovnání poboček.
  const { activeBranchId, isMulti: hasBranches, branches } = useBranches();

  // Agregace ze serveru. Když RPC selže (stará databáze, výpadek), stránka to
  // zapíše do konzole a spočítá čísla postaru ze stažených zakázek.
  useEffect(() => {
    if (!supabase || idsServisu.length === 0) {
      setServerStats(null);
      setServerLoading(false);
      return;
    }
    const client = supabase;
    let cancelled = false;
    setServerLoading(true);
    (async () => {
      try {
        const data = await nactiStatistiky(client, {
          serviceIds: idsServisu,
          od: obdobi?.start ?? null,
          do: obdobi?.end ?? null,
          branchId: activeBranchId,
          drill: drillDown,
          prevOd: predchoziObdobi?.start ?? null,
          prevDo: predchoziObdobi?.end ?? null,
        });
        if (cancelled) return;
        setServerStats(data);
        setServerNedostupny(false);
      } catch (err) {
        if (cancelled) return;
        console.error("[Statistics] statistiky_prehled selhalo, počítám v prohlížeči:", err);
        setServerStats(null);
        // Ať mezi selháním RPC a začátkem stahování zakázek neproblikne prázdná stránka.
        setTicketsLoading(true);
        setServerNedostupny(true);
      } finally {
        if (!cancelled) setServerLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [idsServisu, obdobi, predchoziObdobi, activeBranchId, drillDown, reloadToken]);

  useEffect(() => {
    if (!supabase || idsServisu.length === 0) {
      setTechnici([]);
      return;
    }
    const client = supabase;
    let cancelled = false;
    nactiTechnici(client, { serviceIds: idsServisu, od: obdobi?.start ?? null, do: obdobi?.end ?? null, branchId: activeBranchId })
      .then((rows) => { if (!cancelled) setTechnici(rows); })
      .catch((err) => { console.warn("[Statistics] statistiky_technici selhalo", err); if (!cancelled) setTechnici([]); });
    return () => { cancelled = true; };
  }, [idsServisu, obdobi, activeBranchId, reloadToken]);

  const branchTickets = useMemo(() => filterByBranch(allTickets, activeBranchId), [allTickets, activeBranchId]);

  /**
   * Zakázky období ve čtyřech skupinách (záložní výpočet, jen když RPC
   * selže): přijaté = počty, vydané = peníze, uzavřené = doba, rozpracované
   * = otevřené bez ohledu na období. Stejné pravidlo jako na serveru.
   */
  const skupiny = useMemo(
    () => rozdelPodleObdobi(branchTickets, obdobi, jeKoncovyZakazky, jeStornoZakazky),
    [branchTickets, obdobi, jeKoncovyZakazky, jeStornoZakazky]
  );

  // Totéž pravidlo pro lehké řádky grafu hodin: přijaté podle created_at,
  // vydané podle completed_at v koncovém stavu; pobočka z lišty.
  const casyVObdobi = useMemo(() => {
    const prijate: Array<{ createdAt: string; completedAt: string | null; status: string; prevzeti: string | null; predani: string | null }> = [];
    const vydane: typeof prijate = [];
    for (const t of casyZakazek) {
      // Jako filterByBranch: zakázka bez pobočky patří do každé.
      if (activeBranchId && t.branch_id && t.branch_id !== activeBranchId) continue;
      const z = { createdAt: t.created_at, completedAt: t.completed_at, status: t.status, prevzeti: t.handoff_method, predani: t.handback_method };
      if (!obdobi || vObdobi(t.created_at, obdobi)) prijate.push(z);
      if (t.completed_at && isFinal(t.status ?? "") && (!obdobi || vObdobi(t.completed_at, obdobi))) vydane.push(z);
    }
    return { prijate, vydane };
  }, [casyZakazek, activeBranchId, obdobi, isFinal]);
  // Předchozí období (jen pro porovnání)
  const skupinyPredchozi = useMemo(
    () => (predchoziObdobi ? rozdelPodleObdobi(branchTickets, predchoziObdobi, jeKoncovyZakazky, jeStornoZakazky) : null),
    [branchTickets, predchoziObdobi, jeKoncovyZakazky, jeStornoZakazky]
  );

  // Drill-down: kliknutím na stav / měsíc / opravu / zařízení. Měsíc se u
  // přijatých bere podle přijetí, u vydaných podle vydání.
  const filtrPrijetim = useCallback(
    (list: TicketEx[]) => (drillDown ? list.filter((t) => matchesDrill(t, drillDown, t.createdAt)) : list),
    [drillDown]
  );
  const filtrVydanim = useCallback(
    (list: TicketEx[]) => (drillDown ? list.filter((t) => matchesDrill(t, drillDown, datumVydani(t, jeKoncovyZakazky))) : list),
    [drillDown, jeKoncovyZakazky]
  );
  const filteredSkupiny = useMemo(
    () => ({
      prijate: filtrPrijetim(skupiny.prijate),
      vydane: filtrVydanim(skupiny.vydane),
      uzavrene: filtrVydanim(skupiny.uzavrene),
      rozpracovane: filtrPrijetim(skupiny.rozpracovane),
    }),
    [skupiny, filtrPrijetim, filtrVydanim]
  );

  /**
   * Podklad pro jednotlivé „fasety“. Když je aktivní filtr podle stavu,
   * pruhy stavů se počítají ze všech zakázek období – jinak by v grafu zůstal
   * jediný pruh a nebylo by kam klikat dál. Ostatní sekce filtr respektují.
   * Stavy a zařízení jdou z přijatých, opravy a marže z vydaných.
   */
  const facetTickets = useCallback(
    (facet: DrillFacet, skupina: "prijate" | "vydane") =>
      drillDown && drillDown.type === facet ? skupiny[skupina] : filteredSkupiny[skupina],
    [drillDown, skupiny, filteredSkupiny]
  );

  /**
   * Zakázky pro tabulku a export: přijaté nebo vydané v období. Do peněz
   * se počítají jen vydané – tabulka to u každého řádku rozliší.
   */
  const vydaneIds = useMemo(() => new Set(filteredSkupiny.vydane.map((t) => t.id)), [filteredSkupiny]);
  const filteredTickets = useMemo(() => {
    const videno = new Set<string>();
    const out: TicketEx[] = [];
    for (const t of [...filteredSkupiny.prijate, ...filteredSkupiny.vydane]) {
      if (videno.has(t.id)) continue;
      videno.add(t.id);
      out.push(t);
    }
    return out.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [filteredSkupiny]);

  const kpis = useMemo(
    () => serverStats?.kpi ?? computeKpisObdobi(filteredSkupiny, costSources, jeKoncovyZakazky, jeStornoZakazky),
    [serverStats, filteredSkupiny, costSources, jeKoncovyZakazky, jeStornoZakazky]
  );
  const prevKpis = useMemo(
    () => serverStats?.kpiPredchozi ?? (skupinyPredchozi ? computeKpisObdobi(skupinyPredchozi, costSources, jeKoncovyZakazky, jeStornoZakazky) : PRAZDNE_KPI),
    [serverStats, skupinyPredchozi, costSources, jeKoncovyZakazky, jeStornoZakazky]
  );
  const rozpracovano = useMemo(
    () => serverStats?.rozpracovano ?? spocitejRozpracovano(filteredSkupiny.rozpracovane, costSources),
    [serverStats, filteredSkupiny, costSources]
  );

  /**
   * Načítání a chyba se hlásí jen za tu cestu, kterou se čísla opravdu berou.
   * Když serverové agregace dorazí a jsme v kartách, o žádné zakázky se
   * nečeká – a chyba jejich stahování se ani nemůže objevit.
   */
  const nacitani = serverLoading || (zakazkyProZobrazeni && ticketsLoading);
  const chybaNacteni = zakazkyProZobrazeni ? ticketsError : null;

  // Počty zakázek do popisků – ze serveru, jinak z toho, co je v paměti.
  const pocetVObdobi = serverStats ? serverStats.pocetVObdobi : skupiny.prijate.length;
  const pocetVeVyberu = serverStats ? serverStats.pocetVeVyberu : filteredSkupiny.prijate.length;
  const pocetPredchozi = serverStats ? serverStats.pocetPredchozi : skupinyPredchozi?.prijate.length ?? 0;
  const vydanoVObdobi = serverStats ? serverStats.vydanoVObdobi : skupiny.vydane.length;
  const vydanoVeVyberu = serverStats ? serverStats.vydanoVeVyberu : filteredSkupiny.vydane.length;

  const statusItems = useMemo(() => {
    const zdroj =
      serverStats?.stavy ??
      (() => {
        const counts: Record<string, number> = {};
        for (const t of facetTickets("status", "prijate")) {
          const key = t.status || "unknown";
          counts[key] = (counts[key] || 0) + 1;
        }
        return Object.entries(counts)
          .sort(([, a], [, b]) => b - a)
          .map(([key, count]) => ({ key, count }));
      })();
    return zdroj.map(({ key, count }) => ({ key, label: nazevStavu(key), count, color: getByKey(key)?.bg }));
  }, [serverStats, facetTickets, nazevStavu, getByKey]);

  const topRepairs = useMemo(() => {
    if (serverStats) return serverStats.topOpravy;
    const counts: Record<string, number> = {};
    for (const t of facetTickets("repair", "vydane")) {
      for (const r of t.performedRepairs || []) counts[r.name] = (counts[r.name] || 0) + 1;
    }
    return topCounts(counts, 5);
  }, [serverStats, facetTickets]);

  const topDevices = useMemo(() => {
    if (serverStats) return serverStats.topZarizeni;
    const counts: Record<string, number> = {};
    for (const t of facetTickets("device", "prijate")) {
      if (t.deviceLabel) counts[t.deviceLabel] = (counts[t.deviceLabel] || 0) + 1;
    }
    return topCounts(counts, 5);
  }, [serverStats, facetTickets]);

  const marginRepairRows = useMemo<MarginRow[]>(
    () => serverStats?.marzeOpravy.map((r) => ({ ...r, name: r.name ?? "" })) ?? marginByRepair(facetTickets("repair", "vydane"), costSources, jeStornoZakazky),
    [serverStats, facetTickets, costSources, jeStornoZakazky]
  );
  const marginDeviceRows = useMemo<MarginRow[]>(
    () => serverStats?.marzeZarizeni.map((r) => ({ ...r, name: r.name ?? "" })) ?? marginByDevice(facetTickets("device", "vydane"), costSources, jeStornoZakazky),
    [serverStats, facetTickets, costSources, jeStornoZakazky]
  );
  const branchNames = useMemo(() => new Map(branches.map((b) => [b.id, b.name])), [branches]);
  const jmenaServisu = useMemo(() => new Map(mojeServisy.map((x) => [x.id, x.name])), [mojeServisy]);
  const marginServiceRows = useMemo<MarginRow[]>(() => {
    if (!konsolidovane) return [];
    // Server vrací jen id servisu; jméno zná stránka ze seznamu členství.
    if (serverStats) return serverStats.marzeServisy.map((r) => ({ ...r, name: jmenaServisu.get(r.key) ?? "Servis" }));
    return marginByService(filteredSkupiny.vydane, costSources, (id) => jmenaServisu.get(id) ?? "Servis", jeStornoZakazky);
  }, [konsolidovane, serverStats, filteredSkupiny, costSources, jmenaServisu, jeStornoZakazky]);
  const marginBranchRows = useMemo<MarginRow[]>(() => {
    if (!hasBranches || activeBranchId) return [];
    if (serverStats) {
      return serverStats.marzePobocky.map((r) => ({ ...r, name: r.key ? branchNames.get(r.key) ?? "Bez pobočky" : "Bez pobočky" }));
    }
    return marginByBranch(filteredSkupiny.vydane, costSources, (id) => branchNames.get(id) ?? "Bez pobočky", jeStornoZakazky);
  }, [hasBranches, activeBranchId, serverStats, filteredSkupiny, costSources, branchNames, jeStornoZakazky]);

  const monthlyStats = useMemo<MonthStat[]>(() => {
    const now = new Date();
    if (serverStats) {
      // Server posílá jen měsíce s daty; mezery mezi nimi dokreslíme tady.
      if (serverStats.mesice.length === 0 || serverStats.mesicOd === null || serverStats.mesicDo === null) return [];
      return doplnPrazdneMesice(serverStats.mesice, serverStats.mesicOd, serverStats.mesicDo, obdobi, now);
    }

    // Počet podle měsíce přijetí, obrat a marže podle měsíce vydání – jako server.
    const prijate = facetTickets("month", "prijate");
    const vydane = facetTickets("month", "vydane");
    if (prijate.length === 0 && vydane.length === 0) return [];

    let minTime = Infinity;
    let maxTime = -Infinity;
    const byMonth = new Map<string, MonthStat>();
    const zaznam = (datum: string | null) => {
      if (!datum) return null;
      const d = new Date(datum);
      const time = d.getTime();
      if (Number.isNaN(time)) return null;
      minTime = Math.min(minTime, time);
      maxTime = Math.max(maxTime, time);
      const key = `${d.getFullYear()}-${d.getMonth()}`;
      const entry = byMonth.get(key) ?? { year: d.getFullYear(), monthIndex: d.getMonth(), count: 0, revenue: 0, margin: 0 };
      byMonth.set(key, entry);
      return entry;
    };
    for (const t of prijate) {
      const entry = zaznam(t.createdAt);
      if (entry) entry.count += 1;
    }
    for (const t of vydane) {
      const entry = zaznam(datumVydani(t, jeKoncovyZakazky));
      if (!entry) continue;
      const m = ticketMargin(t, costSources, jeStornoZakazky(t));
      entry.revenue += m.revenue;
      entry.margin += m.margin;
    }
    if (byMonth.size === 0) return [];
    return doplnPrazdneMesice([...byMonth.values()], minTime, maxTime, obdobi, now);
  }, [serverStats, facetTickets, obdobi, costSources, jeKoncovyZakazky, jeStornoZakazky]);

  const toggleStatus = useCallback((key: string) => {
    setDrillDown((prev) => (prev?.type === "status" && prev.value === key ? null : { type: "status", value: key }));
  }, []);
  const toggleMonth = useCallback((year: number, month: number) => {
    setDrillDown((prev) =>
      prev?.type === "month" && prev.year === year && prev.month === month ? null : { type: "month", year, month }
    );
  }, []);
  const toggleRepair = useCallback((name: string) => {
    setDrillDown((prev) => (prev?.type === "repair" && prev.value === name ? null : { type: "repair", value: name }));
  }, []);
  const toggleDevice = useCallback((name: string) => {
    setDrillDown((prev) => (prev?.type === "device" && prev.value === name ? null : { type: "device", value: name }));
  }, []);

  const drillLabel = useMemo(() => {
    if (!drillDown) return null;
    switch (drillDown.type) {
      case "status":
        return `Stav: ${nazevStavu(drillDown.value)}`;
      case "month":
        return `Měsíc: ${monthLabelLong(drillDown.year, drillDown.month)}`;
      case "repair":
        return `Oprava: ${drillDown.value}`;
      case "device":
        return `Zařízení: ${drillDown.value}`;
      default:
        return null;
    }
  }, [drillDown, nazevStavu]);

  const exportCsv = useCallback(() => {
    // „V obratu“: jen zakázky vydané v období – součet sloupce Příjem přes
    // řádky s „ano“ sedí s kartou Celkový příjem.
    const header = ["Kód", "Přijato", "Vydáno", "Zákazník", "Zařízení", "Stav", "Příjem (Kč)", "Náklady (Kč)", "Marže (Kč)", "V obratu období"];
    const castka = (n: number) => n.toFixed(2).replace(".", ",");
    const rows = filteredTickets.map((t) => {
      const m = ticketMargin(t, costSources, jeStornoZakazky(t));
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
    // BOM, aby Excel poznal UTF-8 a nerozbil diakritiku.
    const csv = "﻿" + [header, ...rows].map((r) => r.map(csvCell).join(";")).join("\r\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `statistiky-${new Date().toISOString().slice(0, 10)}.csv`;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, [filteredTickets, nazevStavu, costSources, jeStornoZakazky, jeKoncovyZakazky, vydaneIds]);

  /**
   * Poznámka k nákladům pod KPI: co se do nich počítá a kolika opravám
   * náklady chybí. Když se ceník/sklad nenačetl, řekne to rovnou – jinak by
   * vysoká marže vypadala jako dobrá zpráva. Stejná věta jde i do exportu
   * pro AI, proto je nad ním (a jako memo, ať export nezávisí na novém
   * textu při každém vykreslení).
   */
  const costsFootnote = useMemo(() => {
    const parts: string[] = [];
    // Bez téhle věty si majitel porovná obrat s počtem přijatých zakázek a
    // bude hledat chybu. Peníze jdou podle vydání, počty podle přijetí.
    parts.push("Příjem, náklady a zisk jsou ze zakázek vydaných v období (podle data vydání), počet zakázek podle data přijetí; rozpracované zakázky do příjmu nepatří, dokud se nevydají.");
    if (costSourcesError) {
      parts.push("Ceník a sklad se nepodařilo načíst – náklady jsou jen z nákladů uložených u oprav, bez nákupních cen dílů.");
    } else {
      parts.push("Náklady = náklady oprav + nákupní ceny dílů. Nákupní cena dílu je poslední cena z přijaté objednávky u dodavatele (Sklad → Objednávky); díl bez přijaté objednávky má ruční nákupní cenu z produktu.");
    }
    if (kpis.entriesWithoutCost > 0) {
      const n = kpis.entriesWithoutCost;
      parts.push(`U ${celeCislo(n)} ${n === 1 ? "opravy" : "oprav"} chybí náklady.`);
    } else if (topRepairs.length > 0) {
      // Na servisu bez jediné opravy je „všechny opravy mají náklady“ tvrzení
      // o prázdné množině – nový zákazník to čte jako pochvalu za data, která
      // nemá.
      parts.push("Všechny provedené opravy mají náklady.");
    }
    if (kpis.entriesMissingPurchasePrice > 0) {
      const n = kpis.entriesMissingPurchasePrice;
      parts.push(`U ${celeCislo(n)} ${n === 1 ? "opravy" : "oprav"} nemá některý díl nákupní cenu (počítá se jako 0 Kč).`);
    }
    // Peníze jsou z cen na zakázkách, ne z faktur – a stornované zakázky do
    // nich nepatří. Bez téhle věty se čísla nedají porovnat s účetnictvím.
    parts.push("Počítá se z cen na zakázkách (ne z faktur); stornované zakázky se počítají do počtu, ne do peněz.");
    if (dphServisu?.platce) {
      parts.push(dphServisu.cenySDph ? "Servis je plátce DPH a ceny oprav jsou s DPH – částky jsou včetně daně." : "Servis je plátce DPH a ceny oprav jsou bez DPH – částky jsou bez daně.");
    }
    return parts.join(" ");
  }, [costSourcesError, kpis, topRepairs, dphServisu]);

  /**
   * Export pro AI: celý obraz stránky v jednom souboru, anonymně. Kliknutí
   * jen zapne stahování zakázek (v kartách se jinak nestahují) a zapamatuje
   * si formát; soubor se sestaví, až dorazí zakázky i ceník.
   */
  const zadejExportProAi = useCallback((format: "md" | "json") => {
    setZakazkyProExport(true);
    setExportCeka(format);
  }, []);
  useEffect(() => {
    if (!exportCeka || !zakazkyProExport || ticketsLoading || !costSourcesHotove || serverLoading) return;
    const format = exportCeka;
    setExportCeka(null);
    if (ticketsError) {
      showToast(`Export se nepodařil: ${ticketsError}`, "error");
      return;
    }
    const servisAktivni = mojeServisy.find((x) => x.id === activeServiceId)?.name ?? "Servis";
    const e = sestavExportProAi({
      servis: konsolidovane ? mojeServisy.map((x) => x.name).join(", ") : servisAktivni,
      servisy: konsolidovane ? mojeServisy.map((x) => x.name) : undefined,
      obdobi: { typ: periodType, od: obdobi?.start ?? null, do: obdobi?.end ?? null },
      predchoziObdobi: predchoziObdobi ? { od: predchoziObdobi.start, do: predchoziObdobi.end } : null,
      pobocka: activeBranchId ? branchNames.get(activeBranchId) ?? null : null,
      zuzeni: drillLabel,
      kpi: kpis,
      kpiPredchozi: compareActive ? prevKpis : null,
      rozpracovano,
      stavy: statusItems,
      topOpravy: topRepairs,
      topZarizeni: topDevices,
      marzeOpravy: marginRepairRows,
      marzeZarizeni: marginDeviceRows,
      marzePobocky: marginBranchRows,
      marzeServisy: marginServiceRows,
      mesice: monthlyStats,
      technici,
      skupiny: filteredSkupiny,
      costSources,
      jeStorno: jeStornoZakazky,
      jeKoncovy: jeKoncovyZakazky,
      nazevStavu,
      nazevPobocky: (id) => branchNames.get(id) ?? "Bez pobočky",
      poznamkaKNakladum: costsFootnote,
    });
    if (format === "json") {
      stahnoutSoubor(JSON.stringify(e, null, 2), nazevSouboruExportu("json"), "application/json;charset=utf-8");
    } else {
      stahnoutSoubor(exportDoMarkdownu(e), nazevSouboruExportu("md"), "text/markdown;charset=utf-8");
    }
    showToast(`Export pro AI je stažený (${e.zakazky.length} zakázek, anonymně).`, "success");
  }, [
    exportCeka, zakazkyProExport, ticketsLoading, ticketsError, costSourcesHotove, serverLoading,
    mojeServisy, activeServiceId, konsolidovane, periodType, obdobi, predchoziObdobi, activeBranchId, branchNames, drillLabel,
    kpis, prevKpis, compareActive, rozpracovano, statusItems, topRepairs, topDevices, marginRepairRows, marginDeviceRows,
    marginBranchRows, marginServiceRows, monthlyStats, technici, filteredSkupiny, costSources, jeStornoZakazky, jeKoncovyZakazky,
    nazevStavu, costsFootnote,
  ]);

  if (!activeServiceId) {
    return (
      <div data-tour="statistics-main" style={{ padding: "var(--pad-24)", maxWidth: 1400, margin: "0 auto" }}>
        <Card style={{ padding: "var(--space-8)", textAlign: "center", color: "var(--muted)" }}>
          Vyberte servis v postranním panelu pro zobrazení statistik.
        </Card>
      </div>
    );
  }

  const compareTitle = compareAvailable
    ? "Zobrazí u každé hodnoty změnu oproti předchozímu období stejné délky."
    : "Porovnání je dostupné pro Dnes, Týden, Měsíc, Kvartál a Rok.";

  const statusSection = (
    <Card data-tour="statistics-stavy" style={{ padding: "var(--pad-24)" }}>
      <SectionHeading icon={<StatusIcon size={18} />}>Zakázky podle stavu</SectionHeading>
      <StatusBars
        items={statusItems}
        selected={drillDown?.type === "status" ? drillDown.value : null}
        onSelect={toggleStatus}
      />
    </Card>
  );

  const rankSection = (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 300px), 1fr))", gap: "var(--space-4)" }}>
      <Card style={{ padding: "var(--pad-24)" }}>
        <SectionHeading icon={<WrenchIcon size={18} />}>Nejčastější opravy</SectionHeading>
        <RankList
          items={topRepairs}
          selected={drillDown?.type === "repair" ? drillDown.value : null}
          onSelect={toggleRepair}
          emptyText="Ve vybraném období nejsou žádné provedené opravy."
          titlePrefix="Filtrovat opravu"
        />
      </Card>
      <Card style={{ padding: "var(--pad-24)" }}>
        <SectionHeading icon={<DeviceIcon size={18} />}>Nejčastější zařízení</SectionHeading>
        <RankList
          items={topDevices}
          selected={drillDown?.type === "device" ? drillDown.value : null}
          onSelect={toggleDevice}
          emptyText="Ve vybraném období nejsou žádná zařízení."
          titlePrefix="Filtrovat zařízení"
        />
      </Card>
    </div>
  );

  const marginSection = (
    <>
      {konsolidovane && (
        <Card style={{ padding: "var(--pad-24)" }}>
          <SectionHeading icon={<StatusIcon size={18} />}>Servisy vedle sebe</SectionHeading>
          <MarginList
            rows={marginServiceRows}
            limit={20}
            countLabel="Zakázek"
            selected={null}
            onSelect={() => {}}
            emptyText="Ve vybraném období nejsou žádné zakázky."
            titlePrefix="Servis"
          />
        </Card>
      )}
      {!konsolidovane && hasBranches && !activeBranchId && (
        <Card style={{ padding: "var(--pad-24)" }}>
          <SectionHeading icon={<StatusIcon size={18} />}>Pobočky vedle sebe</SectionHeading>
          <MarginList
            rows={marginBranchRows}
            limit={20}
            countLabel="Zakázek"
            selected={null}
            onSelect={() => {}}
            emptyText="Ve vybraném období nejsou žádné zakázky."
            titlePrefix="Pobočka"
          />
        </Card>
      )}
      {technici.length > 0 && (
        <Card style={{ padding: "var(--pad-24)" }}>
          <SectionHeading icon={<StatusIcon size={18} />}>Technici</SectionHeading>
          <div style={{ fontSize: "var(--text-sm)", color: "var(--muted)", marginBottom: 10 }}>
            Kdo zakázky přijímá a dokončuje (z historie, podle data události; storno se nepočítá a dokončení se počítá jednou – tomu, kdo zakázku do koncového stavu přepnul naposled), čas ze stopek podle překryvu s obdobím a hodinová práce (podle vzniku zakázky, jako ostatní čísla; ze stornovaných zakázek ne). Pobočka jako u ostatních čísel.
            {technici.some((t) => t.bezicichUseku > 0) && (
              <> Nezastavené stopky se počítají nejvýš {MAX_OTEVRENY_USEK_HODIN} h za úsek.</>
            )}
          </div>
          <div style={{ overflowX: "auto" }}>
            <table style={{ borderCollapse: "collapse", width: "100%", fontSize: "var(--text-sm)" }}>
              <thead>
                <tr>
                  {["Technik", "Přijal", "Dokončil", "Na opravách", "Hodin práce", "Tržba z práce"].map((h, i) => (
                    <th key={h} style={{ textAlign: i === 0 ? "left" : "right", padding: "6px 8px", borderBottom: "1px solid var(--border)", color: "var(--muted)", fontWeight: 700 }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {technici.map((t) => (
                  <tr key={t.userId ?? t.name}>
                    <td style={{ padding: "6px 8px", borderBottom: "1px solid var(--border)", fontWeight: 700 }}>{t.name}</td>
                    <td style={{ padding: "6px 8px", borderBottom: "1px solid var(--border)", textAlign: "right" }}>{t.prijato}</td>
                    <td style={{ padding: "6px 8px", borderBottom: "1px solid var(--border)", textAlign: "right" }}>{t.dokonceno}</td>
                    <td
                      style={{ padding: "6px 8px", borderBottom: "1px solid var(--border)", textAlign: "right" }}
                      title={
                        t.bezicichUseku > 0
                          ? `Odpracovaný čas ze stopek na zakázkách. ${t.bezicichUseku === 1 ? "Jeden úsek nemá konec a počítá se" : `${t.bezicichUseku} úseky nemají konec a počítají se`} nejvýš ${MAX_OTEVRENY_USEK_HODIN} h.`
                          : "Odpracovaný čas ze stopek na zakázkách"
                      }
                    >
                      {t.odpracovanoHodin > 0 ? `${t.odpracovanoHodin.toLocaleString("cs-CZ")} h` : "—"}
                      {t.bezicichUseku > 0 && <span style={{ color: "var(--muted)" }}> ⏱</span>}
                    </td>
                    <td style={{ padding: "6px 8px", borderBottom: "1px solid var(--border)", textAlign: "right" }}>{t.hodiny > 0 ? t.hodiny.toLocaleString("cs-CZ") : "—"}</td>
                    <td style={{ padding: "6px 8px", borderBottom: "1px solid var(--border)", textAlign: "right" }}>{t.trzbaHodin > 0 ? formatCurrencyRounded(t.trzbaHodin) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      <Card style={{ padding: "var(--pad-24)" }}>
        <SectionHeading icon={<WrenchIcon size={18} />}>Marže podle oprav</SectionHeading>
        <MarginList
          rows={marginRepairRows}
          limit={15}
          countLabel="Provedeno"
          selected={drillDown?.type === "repair" ? drillDown.value : null}
          onSelect={toggleRepair}
          emptyText="Ve vybraném období nejsou žádné provedené opravy."
          titlePrefix="Filtrovat opravu"
        />
      </Card>
      <Card style={{ padding: "var(--pad-24)" }}>
        <SectionHeading icon={<DeviceIcon size={18} />}>Marže podle zařízení</SectionHeading>
        <MarginList
          rows={marginDeviceRows}
          limit={10}
          countLabel="Zakázek"
          selected={drillDown?.type === "device" ? drillDown.value : null}
          onSelect={toggleDevice}
          emptyText="Ve vybraném období nejsou žádná zařízení."
          titlePrefix="Filtrovat zařízení"
        />
      </Card>
    </>
  );

  /* Kdy lidé chodí: přijaté podle založení, vydané podle přepnutí do
     koncového stavu – stejné pravidlo jako u skupin výš, jen nad lehkými
     řádky, které se pro grafy stahují zvlášť. */
  const hodinySection = (
    <Card data-tour="statistics-hodiny" style={{ padding: "var(--pad-24)" }}>
      <SectionHeading icon={<ClockIcon size={18} />}>Kdy lidé chodí</SectionHeading>
      {casyChyba ? (
        <div style={{ color: "var(--danger-text)", fontSize: "var(--text-base)" }}>Rozložení po hodinách se nepodařilo načíst: {casyChyba}</div>
      ) : casyNacitam ? (
        <div style={{ color: "var(--muted)", fontSize: "var(--text-base)" }}>Načítám časy zakázek…</div>
      ) : (
        <HodinyChart prijate={casyVObdobi.prijate} vydane={casyVObdobi.vydane} jeStorno={jeStornoStatus} />
      )}
    </Card>
  );

  const monthlySection = (
    <Card style={{ padding: "var(--pad-24)" }}>
      <SectionHeading icon={<TrendIcon size={18} />}>Měsíční přehled</SectionHeading>
      <MonthlyChart
        months={monthlyStats}
        selected={drillDown?.type === "month" ? { year: drillDown.year, monthIndex: drillDown.month } : null}
        onSelect={toggleMonth}
      />
    </Card>
  );

  return (
    <div
      data-tour="statistics-main"
      style={{
        padding: "var(--pad-24)",
        display: "flex",
        flexDirection: "column",
        gap: "var(--space-5)",
        maxWidth: 1400,
        margin: "0 auto",
      }}
    >
      <PageHeader title="Statistiky" subtitle="Kliknutím na stav, opravu nebo měsíc zúžíte výběr." />

      <Toolbar>
        <Segmented<ViewMode>
          ariaLabel="Režim zobrazení statistik"
          dataTour="statistics-view"
          size="sm"
          value={viewMode}
          onChange={setViewMode}
          options={[
            { value: "cards", label: "Karty", dataTour: "statistics-view-karty" },
            { value: "table", label: "Tabulka", dataTour: "statistics-view-tabulka" },
            { value: "charts", label: "Grafy", dataTour: "statistics-view-charts" },
          ]}
        />

        {/* Konsolidované statistiky: čísla za všechny servisy, které spravuju. */}
        {lzeKonsolidovat && (
          <>
            <Segmented<"servis" | "vse">
              ariaLabel="Rozsah statistik"
              size="sm"
              value={konsolidovane ? "vse" : "servis"}
              onChange={(next) => setKonsolidovane(next === "vse")}
              options={[
                { value: "servis", label: "Tento servis" },
                { value: "vse", label: `Všechny servisy (${mojeServisy.length})` },
              ]}
            />
            <span aria-hidden="true" style={{ width: 1, alignSelf: "stretch", background: "var(--border)", margin: "0 var(--space-1)" }} />
          </>
        )}

        <span aria-hidden="true" style={{ width: 1, alignSelf: "stretch", background: "var(--border)", margin: "0 var(--space-1)" }} />

        <Segmented<PeriodType>
          ariaLabel="Časové období"
          dataTour="statistics-period"
          size="sm"
          value={periodType}
          onChange={(next) => {
            setPeriodType(next);
            if (next !== "custom") {
              setCustomStartDate("");
              setCustomEndDate("");
            }
          }}
          options={PERIOD_OPTIONS}
        />

        {periodType === "custom" && (
          <span style={{ display: "inline-flex", alignItems: "center", gap: "var(--space-1)" }}>
            <Input
              type="date"
              aria-label="Od"
              value={customStartDate}
              max={customEndDate || undefined}
              onChange={(e) => setCustomStartDate(e.target.value)}
              style={{ width: 150, padding: "6px var(--space-2)", fontSize: "var(--text-sm)" }}
            />
            <span style={{ color: "var(--muted)", fontSize: "var(--text-sm)" }}>–</span>
            <Input
              type="date"
              aria-label="Do"
              value={customEndDate}
              min={customStartDate || undefined}
              onChange={(e) => setCustomEndDate(e.target.value)}
              style={{ width: 150, padding: "6px var(--space-2)", fontSize: "var(--text-sm)" }}
            />
          </span>
        )}

        <span data-tour="statistics-porovnat" title={compareTitle} style={{ display: "inline-flex" }}>
          <Selectable
            selected={compareActive}
            disabled={!compareAvailable}
            size="sm"
            layout="row"
            onClick={() => setCompareWithPrevious((v) => !v)}
            style={{ width: "auto", borderRadius: "var(--radius-pill)", padding: "5px var(--space-3)", fontSize: "var(--text-sm)", fontWeight: 600, gap: "var(--space-1)" }}
          >
            <span
              aria-hidden="true"
              style={{
                width: 8,
                height: 8,
                borderRadius: "50%",
                background: compareActive ? "var(--accent)" : "var(--border)",
                flexShrink: 0,
              }}
            />
            Porovnat s předchozím obdobím
          </Selectable>
        </span>

        <ToolbarSpacer />

        {/* Export pro AI: celé statistiky anonymně v jednom souboru. */}
        <span data-tour="statistics-export-ai" style={{ display: "inline-flex", gap: "var(--space-1)", alignItems: "center" }}>
          <Button
            variant="soft"
            size="sm"
            icon={<DownloadIcon size={14} />}
            onClick={() => zadejExportProAi("md")}
            disabled={exportCeka !== null || nacitani}
            title="Stáhne všechny statistiky období jako text (Markdown) k vložení do AI – bez jmen a kontaktů zákazníků"
          >
            {exportCeka === "md" ? "Připravuji…" : "Export pro AI"}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => zadejExportProAi("json")}
            disabled={exportCeka !== null || nacitani}
            title="Totéž jako JSON – pro nástroje, které si data načtou samy"
          >
            {exportCeka === "json" ? "Připravuji…" : "JSON"}
          </Button>
        </span>

        {drillDown && drillLabel && (
          <Pill
            color="var(--accent)"
            style={{ padding: "4px var(--space-1) 4px var(--space-3)", fontSize: "var(--text-sm)", background: "var(--accent-soft)", gap: "var(--space-1)" }}
          >
            <span>{drillLabel}</span>
            <span style={{ color: "var(--muted)", fontWeight: 500 }}>· {zakazky(pocetVeVyberu)}</span>
            <button
              type="button"
              onClick={() => setDrillDown(null)}
              aria-label="Zrušit filtr"
              title="Zrušit filtr"
              style={{
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                width: 20,
                height: 20,
                borderRadius: "50%",
                border: "none",
                background: "transparent",
                color: "inherit",
                cursor: "pointer",
                padding: 0,
                marginLeft: 2,
              }}
            >
              <XIcon size={12} />
            </button>
          </Pill>
        )}
      </Toolbar>

      {nacitani && (
        <>
          <style>{`@keyframes stats-skeleton-pulse{0%,100%{opacity:.55}50%{opacity:1}}.stats-skeleton{animation:stats-skeleton-pulse 1.4s ease-in-out infinite}`}</style>
          <div role="status" aria-live="polite" style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" }}>
            Načítání zakázek…
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 250px), 1fr))", gap: "var(--space-3)" }}>
            {Array.from({ length: 9 }, (_, i) => (
              <KpiTileSkeleton key={i} />
            ))}
          </div>
          <Card aria-hidden="true" style={{ padding: "var(--pad-24)", display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
            <span className="stats-skeleton" style={{ display: "block", width: "30%", height: 16, borderRadius: "var(--radius-xs)", background: "var(--panel-2)", border: "1px solid var(--border)" }} />
            {[70, 45, 30].map((w) => (
              <span key={w} className="stats-skeleton" style={{ display: "block", width: `${w}%`, height: 22, borderRadius: "var(--radius-2xs)", background: "var(--panel-2)", border: "1px solid var(--border)" }} />
            ))}
          </Card>
        </>
      )}

      {!nacitani && chybaNacteni && (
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
            <div style={{ fontWeight: 700, color: "var(--danger-text)", marginBottom: "var(--space-1)" }}>Statistiky se nepodařilo načíst</div>
            <div style={{ fontSize: "var(--text-base)", color: "var(--text)", overflowWrap: "anywhere" }}>{chybaNacteni}</div>
          </div>
          <Button variant="primary" size="sm" onClick={() => setReloadToken((t) => t + 1)}>
            Zkusit znovu
          </Button>
        </Card>
      )}

      {!nacitani && !chybaNacteni && (
        <>
          {/* Klíčová čísla */}
          {viewMode !== "charts" && (
            <div data-tour="statistics-kpi" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 250px), 1fr))", gap: "var(--space-3)" }}>
              <KpiTile
                title="Přijato zakázek"
                value={celeCislo(kpis.totalTickets)}
                subtitle={`vydáno v období ${celeCislo(kpis.issuedTickets)}`}
                icon={<DocumentIcon size={16} />}
                delta={compareActive ? { current: kpis.totalTickets, previous: prevKpis.totalTickets, formatAbsolute: celeCislo } : undefined}
              />
              <KpiTile
                title="Rozpracováno"
                value={celeCislo(rozpracovano.pocet)}
                subtitle={rozpracovano.nacenenych > 0 ? `naceněno ${formatCurrencyRounded(rozpracovano.prijem)} u ${celeCislo(rozpracovano.nacenenych)} z nich` : "zatím bez ceny"}
                icon={<ClockIcon size={16} />}
              />
              <KpiTile
                title="Celkový příjem"
                value={formatCurrencyRounded(kpis.totalRevenue)}
                subtitle={`z ${zakazky(kpis.issuedTickets)} vydaných v období`}
                icon={<CoinsIcon size={16} />}
                delta={compareActive ? { current: kpis.totalRevenue, previous: prevKpis.totalRevenue, formatAbsolute: formatCurrencyRounded } : undefined}
              />
              <KpiTile
                title="Celkové náklady"
                value={formatCurrencyRounded(kpis.totalCosts)}
                icon={<CoinsIcon size={16} />}
                delta={compareActive ? { current: kpis.totalCosts, previous: prevKpis.totalCosts, formatAbsolute: formatCurrencyRounded, invert: true } : undefined}
              />
              <KpiTile
                title="Zisk"
                value={formatCurrencyRounded(kpis.profit)}
                icon={<TrendIcon size={16} />}
                delta={
                  compareActive
                    ? { current: kpis.profit, previous: prevKpis.profit, formatAbsolute: formatCurrencyRounded, absolute: prevKpis.profit <= 0 }
                    : undefined
                }
              />
              <KpiTile
                title="Marže"
                value={`${cislo(kpis.marginPct, Math.abs(kpis.marginPct) < 10 ? 1 : 0)} %`}
                subtitle={`${formatCurrencyRounded(kpis.profit)} z ${formatCurrencyRounded(kpis.totalRevenue)}`}
                icon={<TrendIcon size={16} />}
                delta={
                  compareActive
                    ? {
                        current: kpis.marginPct,
                        previous: prevKpis.marginPct,
                        // Rozdíl v procentních bodech, ne procento z procenta.
                        formatAbsolute: (n) => `${cislo(n, n < 10 ? 1 : 0)} p. b.`,
                        absolute: true,
                      }
                    : undefined
                }
              />
              <KpiTile
                title="Průměrná cena"
                value={formatCurrencyRounded(kpis.averageTicketPrice)}
                icon={<StatusIcon size={16} />}
                delta={compareActive ? { current: kpis.averageTicketPrice, previous: prevKpis.averageTicketPrice, formatAbsolute: formatCurrencyRounded } : undefined}
              />
              <KpiTile
                title="Celkové slevy"
                value={formatCurrencyRounded(kpis.totalDiscounts)}
                icon={<GiftIcon size={16} />}
                delta={compareActive ? { current: kpis.totalDiscounts, previous: prevKpis.totalDiscounts, formatAbsolute: formatCurrencyRounded, invert: true } : undefined}
              />
              <KpiTile
                title="Průměrná doba zakázky"
                value={formatDuration(kpis.averageTicketDurationDays)}
                icon={<ClockIcon size={16} />}
                delta={
                  compareActive && kpis.averageTicketDurationDays > 0 && prevKpis.averageTicketDurationDays > 0
                    ? {
                        current: kpis.averageTicketDurationDays,
                        previous: prevKpis.averageTicketDurationDays,
                        formatAbsolute: (n) => dny(Number(n.toFixed(1))),
                        absolute: true,
                        invert: true,
                      }
                    : undefined
                }
              />
            </div>
          )}

          {/*
            Nový servis vidí na Statistikách zeď nul a pod ní čtyři karty
            „Žádná data“ – vypadá to jako rozbitá obrazovka, ne jako prázdná.
            Jedna věta navíc řekne, že se to naplní samo.
          */}
          {/*
            `pocetVObdobi`, ne `filteredTickets`: v kartách a grafech se
            jednotlivé zakázky vůbec nestahují (čísla chodí hotová ze serveru),
            takže `filteredTickets` je tam vždycky prázdné – a tahle hláška
            visela nad plnými Statistikami i servisu s tisíci zakázkami.
          */}
          {!nacitani && pocetVeVyberu === 0 && (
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
              <div style={{ fontWeight: 800, color: "var(--text)", marginBottom: 4 }}>Za vybrané období tu zatím nic není.</div>
              Čísla se naplní sama, jakmile projdou první zakázky – nic se nemusí nastavovat. Příjem a zisk se počítají
              ze zakázek vydaných v období, počty podle přijetí; zkuste i delší období.
              <div style={{ display: "flex", gap: "var(--space-2)", flexWrap: "wrap", marginTop: "var(--space-3)" }}>
                {/* Nová zakázka je na stránce Zakázky – App na událost přepne stránku a otevře příjem. */}
                <Button variant="primary" size="sm" onClick={() => window.dispatchEvent(new CustomEvent("jobsheet:request-new-order", { detail: {} }))}>
                  Založit zakázku
                </Button>
                <Button variant="ghost" size="sm" onClick={() => window.dispatchEvent(new CustomEvent("jobsheet:pruvodce", { detail: { id: "statistiky" } }))}>
                  Ukázat, jak statistiky fungují
                </Button>
              </div>
            </div>
          )}

          {viewMode !== "charts" && (
            <div style={{ fontSize: "var(--text-sm)", color: "var(--muted)", fontVariantNumeric: "tabular-nums", marginTop: "calc(-1 * var(--space-2))" }}>
              {costsFootnote}
            </div>
          )}

          {viewMode === "cards" && (
            <>
              {statusSection}
              {rankSection}
              {marginSection}
              {monthlySection}
              {hodinySection}
            </>
          )}

          {viewMode === "charts" && (
            <>
              {monthlySection}
              {hodinySection}
              {statusSection}
              {rankSection}
              {marginSection}
            </>
          )}

          {viewMode === "table" && (
            <Card style={{ padding: "var(--pad-24)" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "var(--space-3)", flexWrap: "wrap", marginBottom: "var(--space-3)" }}>
                <div style={{ flex: 1, minWidth: 200 }}>
                  <SectionHeading icon={<DocumentIcon size={18} />}>Zakázky v období</SectionHeading>
                  <div style={{ fontSize: "var(--text-sm)", color: "var(--muted)", marginTop: "calc(-1 * var(--space-2))" }}>
                    {zakazky(filteredTickets.length)} přijatých nebo vydaných v období · do příjmu se počítají jen vydané
                    {filteredTickets.length > 100 && " · v tabulce je prvních 100, export obsahuje všechny"}
                    {onOpenTicket && " · kliknutím na řádek otevřete zakázku"}
                  </div>
                </div>
                <Button
                  data-tour="statistics-export"
                  variant="soft"
                  size="sm"
                  icon={<DownloadIcon size={14} />}
                  onClick={exportCsv}
                  disabled={filteredTickets.length === 0}
                  title="Uloží zobrazené zakázky jako CSV (oddělovač středník)"
                >
                  Export CSV
                </Button>
              </div>

              {filteredTickets.length === 0 ? (
                <div style={{ color: "var(--muted)", fontSize: "var(--text-base)", padding: "var(--space-4) 0" }}>
                  Ve vybraném období nejsou žádné zakázky.
                </div>
              ) : (
                <div style={{ maxHeight: "60vh", overflow: "auto", border: "1px solid var(--border)", borderRadius: "var(--radius-sm)" }}>
                  <table style={{ width: "100%", borderCollapse: "separate", borderSpacing: 0, fontSize: "var(--text-base)" }}>
                    <thead>
                      <tr>
                        {(["Kód", "Přijato", "Vydáno", "Zákazník", "Zařízení", "Stav", "Příjem", "Náklady", "Marže"] as const).map((label, i) => (
                          <th
                            key={label}
                            scope="col"
                            style={{
                              position: "sticky",
                              top: 0,
                              zIndex: 1,
                              background: "var(--panel)",
                              backdropFilter: "var(--blur)",
                              WebkitBackdropFilter: "var(--blur)",
                              borderBottom: "1px solid var(--border)",
                              padding: "var(--space-2) var(--space-3)",
                              textAlign: i >= 6 ? "right" : "left",
                              color: "var(--muted)",
                              fontWeight: 600,
                              fontSize: "var(--text-sm)",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {label}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {filteredTickets.slice(0, 100).map((t) => {
                        // Storno i tady: bez něj tabulka ukazovala u zrušené
                        // zakázky příjem, který karty nahoře ani export do CSV
                        // nezapočítaly, a součet sloupce nesedl s KPI.
                        const m = ticketMargin(t, costSources, jeStornoZakazky(t));
                        const finalPrice = m.revenue;
                        const vydano = datumVydani(t, jeKoncovyZakazky);
                        // Přijatá, ale nevydaná zakázka: peníze jen naceněné, do
                        // karet nahoře nejdou – v tabulce potlačeně, ať to sedí.
                        const vObratu = vydaneIds.has(t.id);
                        const penizeTitle = vObratu ? undefined : "Zakázka není vydaná v období – do příjmu se nepočítá.";
                        const cell = { padding: "var(--space-2) var(--space-3)", borderBottom: "1px solid var(--border)", color: "var(--text)" } as const;
                        const penize = { ...cell, textAlign: "right", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap", opacity: vObratu ? 1 : 0.55 } as const;
                        return (
                          <tr
                            key={t.id}
                            style={{ cursor: onOpenTicket ? "pointer" : undefined }}
                            onClick={() => onOpenTicket?.(t.id)}
                            onMouseEnter={(e) => {
                              if (onOpenTicket) e.currentTarget.style.background = "var(--panel-2)";
                            }}
                            onMouseLeave={(e) => {
                              e.currentTarget.style.background = "";
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                onOpenTicket?.(t.id);
                              }
                            }}
                            role={onOpenTicket ? "button" : undefined}
                            tabIndex={onOpenTicket ? 0 : undefined}
                            title={onOpenTicket ? "Otevřít zakázku" : undefined}
                          >
                            <td style={{ ...cell, fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontVariantNumeric: "tabular-nums" }}>{t.code ?? "—"}</td>
                            <td style={{ ...cell, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                              {t.createdAt ? new Date(t.createdAt).toLocaleDateString("cs-CZ") : "—"}
                            </td>
                            <td style={{ ...cell, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap", color: vydano ? "var(--text)" : "var(--muted)" }}>
                              {vydano ? new Date(vydano).toLocaleDateString("cs-CZ") : "—"}
                            </td>
                            <td style={cell}>{t.customerName || "—"}</td>
                            <td style={cell}>{t.deviceLabel || "—"}</td>
                            <td style={{ ...cell, whiteSpace: "nowrap" }}>
                              {t.status ? (
                                <span style={{ display: "inline-flex", alignItems: "center", gap: "var(--space-2)" }}>
                                  <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: "50%", background: getByKey(t.status)?.bg || "var(--accent)", flexShrink: 0 }} />
                                  {nazevStavu(t.status)}
                                </span>
                              ) : (
                                "—"
                              )}
                            </td>
                            <td style={{ ...penize, fontWeight: 600 }} title={penizeTitle}>
                              {finalPrice > 0 ? formatCurrencyRounded(finalPrice) : "—"}
                            </td>
                            <td style={{ ...penize, color: "var(--muted)" }} title={penizeTitle}>
                              {m.cost > 0 ? formatCurrencyRounded(m.cost) : "—"}
                            </td>
                            <td
                              style={{
                                ...penize,
                                fontWeight: 600,
                                color: m.margin < 0 ? "var(--danger-text)" : "var(--text)",
                              }}
                              title={penizeTitle}
                            >
                              {finalPrice > 0 || m.cost > 0 ? formatCurrencyRounded(m.margin) : "—"}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          )}

          {/* Souhrn pod tabulkou i kartami – kolik zakázek je v aktuálním výběru */}
          {viewMode !== "table" && (
            <div style={{ fontSize: "var(--text-sm)", color: "var(--muted)", fontVariantNumeric: "tabular-nums" }}>
              {drillDown
                ? `Ve výběru je ${zakazky(pocetVeVyberu)} z ${celeCislo(pocetVObdobi)} přijatých v období a ${celeCislo(vydanoVeVyberu)} z ${celeCislo(vydanoVObdobi)} vydaných.`
                : `V období bylo přijato ${zakazky(pocetVObdobi)} a vydáno ${celeCislo(vydanoVObdobi)}.`}
              {compareActive && ` Předchozí období: přijato ${zakazky(pocetPredchozi)}, vydáno ${celeCislo(prevKpis.issuedTickets)}.`}
              {kpis.averageTicketDurationDays > 0 &&
                ` Průměrná doba zakázky vychází ze zakázek uzavřených v období (${cislo(kpis.averageTicketDurationDays)} dne).`}
            </div>
          )}
        </>
      )}
    </div>
  );
}
