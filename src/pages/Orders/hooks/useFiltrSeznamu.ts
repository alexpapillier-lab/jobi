/**
 * Filtr a stránkování seznamu zakázek: záložky (Vše / Aktivní / Moje /
 * Přesuny / Dokončené / Reklamace), filtr podle stavu, hledání, rychlé filtry
 * z předvoleb, míšení reklamací, počty u záložek, stránkování a výběr zakázek
 * pro SMS odznaky.
 *
 * Vyneseno z Orders.tsx beze změny obsahu včetně závislostí. Efekty tu jen
 * nastavují vlastní stav (stav mimo nabídku, stránka po změně filtru), takže
 * jejich dřívější místo v pořadí efektů nic nemění.
 */
import { useCallback, useDeferredValue, useEffect, useMemo, useState } from "react";
import type { StatusMeta } from "../../../state/StatusesStore";
import type { StatusFilterOption } from "../../../components/orders/StatusFilter";
import type { NastaveniZasilek } from "../../../lib/zasilky";
import {
  normalizujHledani,
  odpovidaHledaniReklamace,
  odpovidaHledaniZakazky,
  patriDoSkupiny as patriDoSkupinyPravidlo,
  skrytaMimoPobocku as skrytaMimoPobockuPravidlo,
  spoctiSkupiny,
} from "../pravidlaSeznamu";
import { rozpoznejRoleStavu } from "../../../lib/dnes";
import { hlasiTermin, podleTerminu, stavTerminu, type StavTerminu } from "../../../lib/terminZakazky";
import type { WarrantyClaimRow } from "./useWarrantyClaims";
import type { ClaimsSubGroup, GroupKey, TicketEx, UIConfig } from "../typy";

type Vstup = {
  /** Zakázky aktivní pobočky. */
  tickets: TicketEx[];
  cloudClaims: WarrantyClaimRow[];
  statuses: StatusMeta[];
  isFinal: (key: string) => boolean;
  normalizeStatus: (key: string) => string | null;
  statusKeysSet: Set<string>;
  uiCfg: UIConfig;
  mojeId: string | null;
  activeBranchId: string | null;
  ordersShowClaimsInList: boolean;
  zasilkyZapnuty: boolean;
  hasBranches: boolean;
  nastaveniZasilek: NastaveniZasilek;
  pridelovaniTechnika: boolean;
};

/**
 * Zakázky od nejnovějších (podle `createdAt`, při shodě v původním pořadí).
 *
 * Server je vrací už seřazené a realtime přidává nové nahoru, takže se
 * nejdřív v O(n) ověří, jestli řadit vůbec je potřeba – při 50 000
 * zakázkách to při každé změně seznamu ušetří řazení i 50 000 řetězců
 * navíc. Když pořadí nesedí, seřadí se stabilně jako dřív.
 */
export function serazeneOdNejnovejsich<T extends { createdAt?: string | null }>(zakazky: T[]): T[] {
  const cas = new Float64Array(zakazky.length);
  let serazene = true;
  for (let i = 0; i < zakazky.length; i++) {
    const t = new Date(zakazky[i].createdAt ?? 0).getTime();
    cas[i] = Number.isNaN(t) ? 0 : t;
    if (i > 0 && cas[i] > cas[i - 1]) serazene = false;
  }
  if (serazene) return zakazky;
  const poradi = Array.from(zakazky.keys()).sort((a, b) => cas[b] - cas[a] || a - b);
  return poradi.map((i) => zakazky[i]);
}

export function useFiltrSeznamu({
  tickets,
  cloudClaims,
  statuses,
  isFinal,
  normalizeStatus,
  statusKeysSet,
  uiCfg,
  mojeId,
  activeBranchId,
  ordersShowClaimsInList,
  zasilkyZapnuty,
  hasBranches,
  nastaveniZasilek,
  pridelovaniTechnika,
}: Vstup) {
  const [activeGroup, setActiveGroup] = useState<GroupKey>("active");
  const [activeStatusKey, setActiveStatusKey] = useState<string | null>(null);
  const [claimsSubGroup, setClaimsSubGroup] = useState<ClaimsSubGroup>("all");

  const [query, setQuery] = useState("");
  // Filtr běží nad celým seznamem (u velkého servisu 10 000+ zakázek) –
  // s odloženou hodnotou React nejdřív vykreslí písmeno v poli a seznam
  // přepočítá až potom, takže psaní nečeká na filtr (docs/ZATEZ.md, oddíl 7).
  const hledanyText = useDeferredValue(query);
  const [statusById, setStatusById] = useState<Record<string, string>>({});
  const [ordersPage, setOrdersPage] = useState(0);
  useEffect(() => {
    const next: Record<string, string> = {};
    for (const t of tickets) next[t.id] = t.status as any;
    setStatusById(next);
  }, [tickets]);
  const selectedQuickKeys = uiCfg.home.orderFilters.selectedQuickStatusFilters;

  const quickStatuses = useMemo(() => {
    const set = new Set(statuses.map((s) => s.key));
    const keys = selectedQuickKeys.filter((k) => set.has(k));
    return statuses.filter((s) => keys.includes(s.key));
  }, [selectedQuickKeys, statuses]);

  const showSecondaryFiltersRow = quickStatuses.length > 0;

  useEffect(() => {
    if (!activeStatusKey) return;
    if (statusKeysSet.has(activeStatusKey)) return;
    setActiveStatusKey(null);
  }, [activeStatusKey, statusKeysSet]);

  /**
   * Termíny dokončení: štítek na kartě a záložka Termíny. „Teď“ se obnovuje
   * po minutě, ať se zakázka s termínem v 16:00 o půl páté sama přebarví
   * na „po termínu“ bez obnovení stránky. Připravené k převzetí se nehlásí
   * – stejné pravidlo jako na Dnes.
   */
  const [ted, setTed] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setTed(new Date()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  const kPrevzeti = useMemo(
    () => rozpoznejRoleStavu(statuses.map((s) => ({ key: s.key, label: s.label, isFinal: s.isFinal }))).kPrevzeti,
    [statuses],
  );
  const terminById = useMemo(() => {
    const out = new Map<string, StavTerminu | null>();
    for (const t of tickets) {
      const st = normalizeStatus((t.status as any) ?? statusById[t.id]);
      out.set(t.id, stavTerminu(t.expectedDoneAt, { ted, koncovy: st !== null && isFinal(st), pripraveno: st !== null && kPrevzeti.has(st) }));
    }
    return out;
  }, [tickets, statusById, normalizeStatus, isFinal, kPrevzeti, ted]);


  /**
   * Zakázky v zásilce nebo fyzicky na jiné pobočce se v záložkách Aktivní,
   * Moje a Termíny neukazují (jen v Přesunech, ve Vše a při hledání). „Vše“
   * má ukázat opravdu všechno z pobočky, i zakázky, které jsou zrovna na
   * cestě nebo na druhé pobočce – u řádku je štítek, kde jsou. Bez záložky
   * Přesuny by byly nedostupné, proto se skrývá jen když záložka existuje.
   */
  const filtrPresunu = zasilkyZapnuty && hasBranches && nastaveniZasilek.filtr;
  const hledam = hledanyText.trim() !== "";
  const skrytaMimoPobocku = useCallback(
    (t: TicketEx): boolean => skrytaMimoPobockuPravidlo(t, filtrPresunu, activeBranchId),
    [filtrPresunu, activeBranchId],
  );

  /** Patří zakázka do zvolené záložky (Vše / Aktivní / Moje / Přesuny / Dokončené)? */
  const patriDoSkupiny = useCallback(
    (t: TicketEx, st: string | null): boolean =>
      patriDoSkupinyPravidlo(t, st, {
        skupina: activeGroup,
        isFinal,
        mojeId,
        hlasiTermin: (x) => hlasiTermin(terminById.get(x.id) ?? null),
        hledam,
        skrytaMimoPobocku,
      }),
    [activeGroup, mojeId, isFinal, terminById, hledam, skrytaMimoPobocku],
  );

  /** Nabídka filtru podle stavu: jen stavy, které ve zvolené záložce opravdu jsou, s počtem. */
  const statusFilterOptions = useMemo((): { options: StatusFilterOption[]; total: number } => {
    const pocty = new Map<string, number>();
    let total = 0;
    for (const t of tickets) {
      const st = normalizeStatus((t.status as any) ?? statusById[t.id]);
      if (!patriDoSkupiny(t, st)) continue;
      total += 1;
      if (st !== null) pocty.set(st, (pocty.get(st) ?? 0) + 1);
    }
    const options = statuses
      .filter((s) => (pocty.get(s.key) ?? 0) > 0 || s.key === activeStatusKey)
      .map((s) => ({ key: s.key, label: s.label, bg: s.bg, count: pocty.get(s.key) ?? 0 }));
    return { options, total };
  }, [tickets, statusById, normalizeStatus, patriDoSkupiny, statuses, activeStatusKey]);

  // Po přepnutí záložky stav, který v ní není (např. „Vydáno“ v Aktivních), nedává smysl držet.
  useEffect(() => {
    if (!activeStatusKey) return;
    const o = statusFilterOptions.options.find((x) => x.key === activeStatusKey);
    if (!o || o.count === 0) setActiveStatusKey(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- jen při změně záložky, ne při každém přepočtu nabídky
  }, [activeGroup]);

  // Od nejnovějších – seřadit jednou při změně dat, ne při každém úhozu.
  // Filtr pořadí zachová, takže výsledek je stejný jako řazení až po filtru.
  const ticketsOdNejnovejsich = useMemo(() => serazeneOdNejnovejsich(tickets), [tickets]);

  const filtered = useMemo(() => {
    const q = normalizujHledani(hledanyText);

    const base = ticketsOdNejnovejsich
      .filter((t) => patriDoSkupiny(t, normalizeStatus((t.status as any) ?? statusById[t.id])))
      .filter((t) => {
        if (!activeStatusKey) return true;
        const raw = (t.status as any) ?? statusById[t.id];
        const st = normalizeStatus(raw);
        // If statuses are not ready, don't filter by status
        if (st === null) return true;
        return st === activeStatusKey;
      })
      .filter((t) => odpovidaHledaniZakazky(t, q));
    // V Termínech nejdřívější termín nahoře – to, co hoří nejvíc, je první.
    if (activeGroup === "termin") {
      return base
        .map((t) => ({ t, termin: terminById.get(t.id) ?? null, createdAt: t.createdAt }))
        .sort(podleTerminu)
        .map((x) => x.t);
    }
    // Od nejnovějších (ticketsOdNejnovejsich), aby stránkování bylo konzistentní.
    return base;
  }, [ticketsOdNejnovejsich, patriDoSkupiny, hledanyText, statusById, activeStatusKey, normalizeStatus, activeGroup, terminById]);

  /** Reklamace podle aktivní pobočky – stejné pravidlo jako u zakázek (bez pobočky = vidět všude). */
  const claimsInBranch = useMemo(
    () => (activeBranchId ? cloudClaims.filter((c) => !(c as any).branch_id || (c as any).branch_id === activeBranchId) : cloudClaims),
    [cloudClaims, activeBranchId],
  );
  const filteredClaims = useMemo(() => {
    const q = normalizujHledani(hledanyText);
    const base = !q ? claimsInBranch : claimsInBranch.filter((c) => odpovidaHledaniReklamace(c, q));
    // Explicitně řadit od nejnovějších kvůli konzistentnímu stránkování
    return [...base].sort(
      (a, b) => new Date(b.created_at ?? 0).getTime() - new Date(a.created_at ?? 0).getTime()
    );
  }, [claimsInBranch, hledanyText]);

  const filteredClaimsForTab = useMemo(() => {
    if (activeGroup !== "reklamace") return filteredClaims;
    if (claimsSubGroup === "all") return filteredClaims;
    return filteredClaims.filter((c) => {
      const st = normalizeStatus((c.status as string) ?? "");
      if (st === null) return claimsSubGroup === "active";
      if (claimsSubGroup === "final") return isFinal(st);
      return !isFinal(st);
    });
  }, [activeGroup, claimsSubGroup, filteredClaims, normalizeStatus, isFinal]);

  /* Aktivní: reklamace se do stránkovaného seznamu nemíchají – jsou vždy
     všechny pod zakázkami v bloku „Aktivní reklamace“ (viz aktivniReklamace).
     Míchání podle data zůstává jen ve Vše a Dokončené, a jen když je zapnuté. */
  const showClaimsInOrdersList = (activeGroup === "all" || activeGroup === "final") && ordersShowClaimsInList;
  const aktivniReklamace = useMemo(
    () => activeGroup !== "active" ? [] : filteredClaims.filter((c) => {
      const st = normalizeStatus((c.status as string) ?? "");
      if (activeStatusKey && st !== activeStatusKey) return false;
      return st === null || !isFinal(st);
    }),
    [activeGroup, activeStatusKey, filteredClaims, normalizeStatus, isFinal],
  );
  const combinedList = useMemo(() => {
    if (!showClaimsInOrdersList) return [];
    const ticketItems = filtered.map((t) => ({ type: "ticket" as const, data: t, created_at: t.createdAt ?? "" }));
    const claimsForGroup = filteredClaims.filter((c) => {
      const st = normalizeStatus((c.status as string) ?? "");
      // Filtr podle stavu platí i pro reklamace – dřív se do vyfiltrovaného
      // seznamu pletly reklamace, které ten stav vůbec neměly.
      if (activeStatusKey && st !== activeStatusKey) return false;
      if (st === null) return activeGroup !== "final";
      if (activeGroup === "all") return true;
      if (activeGroup === "final") return isFinal(st);
      return !isFinal(st);
    });
    const claimItems = claimsForGroup.map((c) => ({ type: "claim" as const, data: c, created_at: c.created_at ?? "" }));
    return [...ticketItems, ...claimItems].sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );
  }, [showClaimsInOrdersList, filtered, filteredClaims, activeGroup, activeStatusKey, normalizeStatus, isFinal]);

  /** Počty do přepínače skupin – stejná pravidla jako seznam, jen bez textového hledání. */
  const groupCounts = useMemo(
    () =>
      spoctiSkupiny({
        tickets,
        stavZakazky: (t) => normalizeStatus((t.status as any) ?? statusById[t.id]),
        claimsInBranch,
        stavReklamace: (c) => normalizeStatus((c.status as string) ?? ""),
        activeStatusKey,
        isFinal,
        mojeId,
        hlasiTermin: (t) => hlasiTermin(terminById.get(t.id) ?? null),
        skrytaMimoPobocku,
        ordersShowClaimsInList,
      }),
    [tickets, statusById, normalizeStatus, isFinal, activeStatusKey, ordersShowClaimsInList, claimsInBranch, mojeId, terminById, skrytaMimoPobocku],
  );

  // Vypnuté přidělování nesmí nechat seznam na skupině, která už neexistuje.
  useEffect(() => {
    if (!pridelovaniTechnika && activeGroup === "moje") setActiveGroup("active");
    if (!filtrPresunu && activeGroup === "presun") setActiveGroup("active");
  }, [pridelovaniTechnika, filtrPresunu, activeGroup]);

  const pageSize = uiCfg.orders.pageSize ?? 50;
  const listLength = activeGroup === "reklamace"
    ? filteredClaimsForTab.length
    : showClaimsInOrdersList
      ? combinedList.length
      : filtered.length;
  const effectivePageSize = pageSize <= 0 ? listLength || 1 : pageSize;
  const totalOrdersPages = Math.max(1, Math.ceil(listLength / effectivePageSize));
  const paginatedTickets = useMemo(
    () => (pageSize <= 0 ? filtered : filtered.slice(ordersPage * effectivePageSize, (ordersPage + 1) * effectivePageSize)),
    [filtered, ordersPage, pageSize, effectivePageSize]
  );
  const paginatedClaims = useMemo(
    () => (pageSize <= 0 ? filteredClaimsForTab : filteredClaimsForTab.slice(ordersPage * effectivePageSize, (ordersPage + 1) * effectivePageSize)),
    [filteredClaimsForTab, ordersPage, pageSize, effectivePageSize]
  );
  const paginatedCombined = useMemo(
    () => (pageSize <= 0 ? combinedList : combinedList.slice(ordersPage * effectivePageSize, (ordersPage + 1) * effectivePageSize)),
    [combinedList, ordersPage, pageSize, effectivePageSize]
  );

  /** Zakázky, u kterých má smysl načíst SMS badge (shodné s tím, co je ve výpisu) */
  const ticketsForSmsUnread = useMemo(() => {
    if (activeGroup === "reklamace") return [];
    const mode = uiCfg.orders.displayMode;
    if (mode === "status-grouped") {
      if (showClaimsInOrdersList) {
        return paginatedCombined.filter((r) => r.type === "ticket").map((r) => r.data);
      }
      return filtered;
    }
    return paginatedTickets;
  }, [
    activeGroup,
    uiCfg.orders.displayMode,
    showClaimsInOrdersList,
    paginatedCombined,
    filtered,
    paginatedTickets,
  ]);
  useEffect(() => {
    setOrdersPage(0);
  }, [query, activeStatusKey, activeGroup, claimsSubGroup]);

  useEffect(() => {
    setOrdersPage(0);
  }, [pageSize]);

  useEffect(() => {
    if (ordersPage >= totalOrdersPages && totalOrdersPages > 0) setOrdersPage(totalOrdersPages - 1);
  }, [ordersPage, totalOrdersPages]);

  return {
    activeGroup,
    setActiveGroup,
    activeStatusKey,
    setActiveStatusKey,
    claimsSubGroup,
    setClaimsSubGroup,
    query,
    setQuery,
    statusById,
    setStatusById,
    ordersPage,
    setOrdersPage,
    quickStatuses,
    showSecondaryFiltersRow,
    statusFilterOptions,
    filtered,
    showClaimsInOrdersList,
    aktivniReklamace,
    combinedList,
    groupCounts,
    filtrPresunu,
    terminById,
    pageSize,
    listLength,
    effectivePageSize,
    totalOrdersPages,
    paginatedTickets,
    paginatedClaims,
    paginatedCombined,
    ticketsForSmsUnread,
  };
}
