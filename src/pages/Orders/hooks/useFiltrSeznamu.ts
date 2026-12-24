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
import { UDALOST_HLEDANI, vyzvedniHledaniVZakazkach } from "../../../lib/paletaPrikazu";
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import type { StatusMeta } from "../../../state/StatusesStore";
import type { StatusFilterOption } from "../../../components/orders/StatusFilter";
import type { NastaveniZasilek } from "../../../lib/zasilky";
import {
  filtrujReklamace,
  filtrujZakazky,
  normalizujHledani,
  patriDoSkupiny as patriDoSkupinyPravidlo,
  reklamaceProZalozku,
  smichejSReklamacemi,
  type PolozkaSeznamu,
  skrytaMimoPobocku as skrytaMimoPobockuPravidlo,
  spoctiSkupiny,
} from "../pravidlaSeznamu";
import { rozpoznejRoleStavu } from "../../../lib/dnes";
import { STAV_PREVEDENO } from "../../../lib/reklamacePrijem";
import { reportSilent } from "../../../lib/reportError";
import { hraniceTerminu, rozdilStinu, type DotazSeznamu, type RadekStranky, type RezimStrankovani } from "../serverovySeznam";
import { useServerovySeznam } from "./useServerovySeznam";
import { hlasiTermin, stavTerminu, type StavTerminu } from "../../../lib/terminZakazky";
import type { WarrantyClaimRow } from "./useWarrantyClaims";
import type { ClaimsSubGroup, GroupKey, TicketEx, UIConfig } from "../typy";
import {
  UDALOST_FILTRU_DLOUHO,
  dlouhoProServer,
  jeDlouhoVeStavu,
  jeHlidaniZapnute,
  vezmiPozadavekFiltruDlouho,
  type NastaveniDniVeStavu,
} from "../../../lib/dniVeStavu";
import { filtryProServer, jeNejakyFiltr, odpovidaFiltrum, platneVybrane, type KlicFiltru, type KontextFiltru, type VybraneFiltry } from "../dalsiFiltry";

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
  /** Nastavení → Průběh zakázky → Dlouho ve stavu (filtr „Dlouho ve stavu (N)“). */
  nastaveniDniVeStavu?: NastaveniDniVeStavu;
  /**
   * Další filtry (dalsiFiltry.ts): které jsou v přehledu k dispozici
   * (předvolba omezená na to, co servis používá) a id karet B2B zákazníků.
   */
  dalsiFiltry?: {
    dostupne: readonly KlicFiltru[];
    b2bZakaznici: ReadonlySet<string>;
    /** Zakázky s aktivní fakturou (štítek faktury v seznamu). */
    vyfakturovane: ReadonlySet<string>;
    /** Zakázky s objednaným dílem, který ještě nepřišel (jako Dnes). */
    dilNaCeste: ReadonlySet<string>;
  };
  /**
   * Serverové stránkování (serverovySeznam.ts). Bez něj / „vypnuto“ se vše
   * počítá v prohlížeči přesně jako dřív.
   */
  server?: {
    rezim: RezimStrankovani;
    serviceId: string | null;
    /** Zvýší se při změně zakázek (realtime) – stránka se načte znovu. */
    verze: number;
    /** Řádky ze serveru k doplnění do paměti (cloudTickets). */
    onRadky: (polozky: RadekStranky[]) => void;
    /** Celý seznam je v paměti (pro stínové porovnání). */
    seznamKompletni: boolean;
  };
};

/** Stínové porovnání: nejvýš tolik záznamů do logu za běh aplikace. */
const MAX_ZAZNAMU_STINU = 20;
let zaznamuStinu = 0;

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
  nastaveniDniVeStavu,
  dalsiFiltry,
  server,
}: Vstup) {
  const [activeGroup, setActiveGroup] = useState<GroupKey>("active");
  const [activeStatusKey, setActiveStatusKey] = useState<string | null>(null);
  const [claimsSubGroup, setClaimsSubGroup] = useState<ClaimsSubGroup>("all");
  /**
   * Rychlý filtr „Dlouho ve stavu (N)“: jen zakázky, které překročily limit
   * svého stavu (Nastavení → Průběh zakázky → Dlouho ve stavu). Platí uvnitř
   * zvolené záložky a stavu; reklamace s ním nejsou (nemají čas změny stavu).
   * S vypnutým hlídáním se nepoužije.
   */
  const [jenDlouhoVolba, setJenDlouho] = useState(false);
  const hlidaniDlouho = useMemo(
    () => (nastaveniDniVeStavu ? dlouhoProServer(nastaveniDniVeStavu) : null),
    [nastaveniDniVeStavu],
  );
  const hlidaniZapnute = !!nastaveniDniVeStavu && jeHlidaniZapnute(nastaveniDniVeStavu);
  const jenDlouho = jenDlouhoVolba && hlidaniZapnute && activeGroup !== "reklamace";

  /**
   * Další filtry nad seznamem (převzetí, odevzdání, technik…). Platí uvnitř
   * zvolené záložky a stavu jako „Dlouho ve stavu“; počty v záložkách
   * nemění a reklamace s nimi nejsou (filtry se týkají polí zakázky).
   * Vypnutý filtr (Nastavení) se přestane uplatňovat hned.
   */
  const [vybraneFiltryVolba, setVybraneFiltry] = useState<VybraneFiltry>({});
  const dostupneFiltry = dalsiFiltry?.dostupne;
  const vybraneFiltry = useMemo(
    () => (activeGroup === "reklamace" || !dostupneFiltry ? {} : platneVybrane(vybraneFiltryVolba, dostupneFiltry)),
    [activeGroup, dostupneFiltry, vybraneFiltryVolba],
  );
  const filtrujeSe = jeNejakyFiltr(vybraneFiltry);
  /** Klíč výběru pro závislosti efektů (objekt se mění při každém přepočtu). */
  const klicFiltru = JSON.stringify(vybraneFiltry);

  const [query, setQuery] = useState(() => vyzvedniHledaniVZakazkach() ?? "");
  /* Hledání z palety (⌘K v novém vzhledu): text dorazí i na už otevřený seznam. */
  useEffect(() => {
    const prevezmi = () => { const t = vyzvedniHledaniVZakazkach(); if (t !== null) setQuery(t); };
    window.addEventListener(UDALOST_HLEDANI, prevezmi);
    return () => window.removeEventListener(UDALOST_HLEDANI, prevezmi);
  }, []);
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
  const jeDlouho = useCallback(
    (t: TicketEx): boolean => !!nastaveniDniVeStavu && jeDlouhoVeStavu({ status: t.status as string | null, statusChangedAt: t.statusChangedAt }, nastaveniDniVeStavu, ted),
    [nastaveniDniVeStavu, ted],
  );
  const roleStavu = useMemo(
    () => rozpoznejRoleStavu(statuses.map((s) => ({ key: s.key, label: s.label, isFinal: s.isFinal }))),
    [statuses],
  );
  const kPrevzeti = roleStavu.kPrevzeti;
  /** Data pro další filtry; „teď“ jen po dnech (stáří se počítá kalendářně). */
  const tedDen = ted.toDateString();
  const kontextFiltru = useMemo(
    (): KontextFiltru => ({
      b2bZakaznici: dalsiFiltry?.b2bZakaznici ?? new Set(),
      vyfakturovane: dalsiFiltry?.vyfakturovane ?? new Set(),
      dilNaCeste: dalsiFiltry?.dilNaCeste ?? new Set(),
      stavyCekaNaDil: roleStavu.cekaNaDil,
      ted: new Date(ted.getFullYear(), ted.getMonth(), ted.getDate()),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- ted jen po dnech (tedDen)
    [dalsiFiltry?.b2bZakaznici, dalsiFiltry?.vyfakturovane, dalsiFiltry?.dilNaCeste, roleStavu.cekaNaDil, tedDen],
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
  const statusFilterOptions = useMemo((): { options: StatusFilterOption[]; total: number; dlouho: number } => {
    const pocty = new Map<string, number>();
    let total = 0;
    let dlouho = 0;
    for (const t of tickets) {
      const st = normalizeStatus((t.status as any) ?? statusById[t.id]);
      if (!patriDoSkupiny(t, st)) continue;
      total += 1;
      if (st !== null) pocty.set(st, (pocty.get(st) ?? 0) + 1);
      // Počet u filtru Dlouho ve stavu: zvolená záložka a stav, bez hledání (jako počty stavů).
      if (hlidaniZapnute && (!activeStatusKey || st === activeStatusKey) && jeDlouho(t)) dlouho += 1;
    }
    const options = statuses
      .filter((s) => (pocty.get(s.key) ?? 0) > 0 || s.key === activeStatusKey)
      .map((s) => ({ key: s.key, label: s.label, bg: s.bg, count: pocty.get(s.key) ?? 0 }));
    return { options, total, dlouho };
  }, [tickets, statusById, normalizeStatus, patriDoSkupiny, statuses, activeStatusKey, hlidaniZapnute, jeDlouho]);

  // Po přepnutí záložky stav, který v ní není (např. „Vydáno“ v Aktivních), nedává smysl držet.
  // V serverovém režimu se rozhodne až podle počtů ze serveru (níže).
  const zmenaSkupinyRef = useRef(false);
  useEffect(() => {
    if (!activeStatusKey) return;
    if (server?.rezim === "zapnuto") {
      zmenaSkupinyRef.current = true;
      return;
    }
    const o = statusFilterOptions.options.find((x) => x.key === activeStatusKey);
    if (!o || o.count === 0) setActiveStatusKey(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- jen při změně záložky, ne při každém přepočtu nabídky
  }, [activeGroup]);

  // Od nejnovějších – seřadit jednou při změně dat, ne při každém úhozu.
  // Filtr pořadí zachová, takže výsledek je stejný jako řazení až po filtru.
  const ticketsOdNejnovejsich = useMemo(() => serazeneOdNejnovejsich(tickets), [tickets]);

  const filtered = useMemo(() => {
    const vysledek = filtrujZakazky({
        ticketsOdNejnovejsich,
        stavZakazky: (t) => normalizeStatus((t.status as any) ?? statusById[t.id]),
        kontext: {
          skupina: activeGroup,
          isFinal,
          mojeId,
          hlasiTermin: (x) => hlasiTermin(terminById.get(x.id) ?? null),
          hledam,
          skrytaMimoPobocku,
        },
        activeStatusKey,
        q: normalizujHledani(hledanyText),
        terminZakazky: (t) => terminById.get(t.id) ?? null,
      });
    const poDlouho = jenDlouho ? vysledek.filter(jeDlouho) : vysledek;
    return filtrujeSe ? poDlouho.filter((t) => odpovidaFiltrum(t, vybraneFiltry, kontextFiltru)) : poDlouho;
  }, [ticketsOdNejnovejsich, hledanyText, statusById, activeStatusKey, normalizeStatus, activeGroup, terminById, isFinal, mojeId, hledam, skrytaMimoPobocku, jenDlouho, jeDlouho, filtrujeSe, vybraneFiltry, kontextFiltru]);

  /** Reklamace podle aktivní pobočky – stejné pravidlo jako u zakázek (bez pobočky = vidět všude). */
  const claimsInBranch = useMemo(
    () => (activeBranchId ? cloudClaims.filter((c) => !(c as any).branch_id || (c as any).branch_id === activeBranchId) : cloudClaims),
    [cloudClaims, activeBranchId],
  );
  const filteredClaims = useMemo(() => filtrujReklamace(claimsInBranch, normalizujHledani(hledanyText)), [claimsInBranch, hledanyText]);

  const filteredClaimsForTab = useMemo(() => {
    if (activeGroup !== "reklamace") return filteredClaims;
    return reklamaceProZalozku(filteredClaims, claimsSubGroup, (c) => normalizeStatus((c.status as string) ?? ""), isFinal);
  }, [activeGroup, claimsSubGroup, filteredClaims, normalizeStatus, isFinal]);

  /* Aktivní: reklamace se do stránkovaného seznamu nemíchají – jsou vždy
     všechny pod zakázkami v bloku „Aktivní reklamace“ (viz aktivniReklamace).
     Míchání podle data zůstává jen ve Vše a Dokončené, a jen když je zapnuté. */
  const showClaimsInOrdersList = (activeGroup === "all" || activeGroup === "final") && ordersShowClaimsInList;
  const aktivniReklamace = useMemo(
    () => activeGroup !== "active" || jenDlouho || filtrujeSe ? [] : filteredClaims.filter((c) => {
      const st = normalizeStatus((c.status as string) ?? "");
      if (activeStatusKey && st !== activeStatusKey) return false;
      return st === null || !isFinal(st);
    }),
    [activeGroup, activeStatusKey, filteredClaims, normalizeStatus, isFinal, jenDlouho, filtrujeSe],
  );
  const combinedList = useMemo(() => {
    if (!showClaimsInOrdersList) return [];
    return smichejSReklamacemi({
      filtered,
      filteredClaims: jenDlouho || filtrujeSe ? [] : filteredClaims,
      skupina: activeGroup,
      activeStatusKey,
      stavReklamace: (c) => normalizeStatus((c.status as string) ?? ""),
      isFinal,
    });
  }, [showClaimsInOrdersList, filtered, filteredClaims, activeGroup, activeStatusKey, normalizeStatus, isFinal, jenDlouho, filtrujeSe]);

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

  // ── Serverové stránkování ────────────────────────────────────────────
  const rezim = server?.rezim ?? "vypnuto";
  const nahradniStav = normalizeStatus("\u0000neznamy-stav");
  const dotazServeru = useMemo((): DotazSeznamu | null => {
    if (rezim === "vypnuto" || !server?.serviceId || nahradniStav === null) return null;
    const znameStavy = [...statusKeysSet, STAV_PREVEDENO];
    return {
      serviceId: server.serviceId,
      pobockaId: activeBranchId,
      skupina: activeGroup,
      // V záložce Reklamace se podle stavu zakázek nefiltruje (jako v prohlížeči).
      stav: activeGroup === "reklamace" ? null : activeStatusKey,
      hledani: hledanyText,
      znameStavy,
      nahradniStav,
      finalniStavy: znameStavy.filter((k) => isFinal(k)),
      stavyKPrevzeti: [...kPrevzeti],
      mojeId,
      filtrPresunu,
      // Hranice se mění jen o půlnoci, ne s každou minutou `ted`.
      hraniceTerminu: hraniceTerminu(ted),
      sReklamacemi: ordersShowClaimsInList,
      podskupinaReklamaci: claimsSubGroup,
      // Jen když je hlídání zapnuté – jinak dotaz beze změny (i proti databázi bez p_dlouho).
      ...(hlidaniDlouho ? { hlidaniDlouho, jenDlouho } : {}),
      // Jen s vybraným filtrem – jinak dotaz beze změny (i proti databázi bez p_filtry).
      ...(filtrujeSe ? { filtry: filtryProServer(vybraneFiltry, kontextFiltru) } : {}),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- ted jen přes datum (hranice)
  }, [rezim, server?.serviceId, nahradniStav, statusKeysSet, activeBranchId, activeGroup, activeStatusKey, hledanyText, isFinal, kPrevzeti, mojeId, filtrPresunu, ted.toDateString(), ordersShowClaimsInList, claimsSubGroup, hlidaniDlouho, jenDlouho, klicFiltru, kontextFiltru]);
  /* Režimy bez stránkování (vše na jedné stránce, seskupení podle stavů)
     potřebují celý odpovídající seznam – ten se načte po dávkách. */
  const serverVse = pageSize <= 0 || (uiCfg.orders.displayMode === "status-grouped" && activeGroup !== "reklamace");
  const serverovy = useServerovySeznam({
    aktivni: dotazServeru !== null,
    dotaz: dotazServeru,
    offset: serverVse ? 0 : ordersPage * pageSize,
    limit: serverVse ? 0 : pageSize,
    vse: serverVse,
    verze: server?.verze ?? 0,
    onRadky: server?.onRadky ?? (() => {}),
  });
  const zeServeru = rezim === "zapnuto" && serverovy.stranka !== null;
  useEffect(() => {
    if (!zmenaSkupinyRef.current || rezim !== "zapnuto" || serverovy.nacita || !serverovy.pocty) return;
    zmenaSkupinyRef.current = false;
    if (activeStatusKey && (serverovy.pocty.stavy[activeStatusKey] ?? 0) === 0) setActiveStatusKey(null);
  }, [rezim, serverovy.nacita, serverovy.pocty, activeStatusKey]);

  /** Řádky stránky v aktuální podobě z paměti (realtime, vlastní úpravy); co v paměti není, ze stránky zmizelo. */
  const serverovePolozky = useMemo(() => {
    if (!zeServeru || !serverovy.stranka) return null;
    const zakazky = new Map(tickets.map((t) => [t.id, t] as const));
    const reklamace = new Map(claimsInBranch.map((c) => [c.id, c] as const));
    const vse: PolozkaSeznamu[] = [];
    for (const p of serverovy.stranka.polozky) {
      if (p.typ === "ticket") {
        const t = zakazky.get(p.id);
        if (t) vse.push({ type: "ticket", data: t, created_at: t.createdAt ?? "" });
      } else {
        const c = reklamace.get(p.id);
        if (c) vse.push({ type: "claim", data: c, created_at: c.created_at ?? "" });
      }
    }
    return vse;
  }, [zeServeru, serverovy.stranka, tickets, claimsInBranch]);
  const serverZakazky = useMemo(
    () => serverovePolozky?.flatMap((p) => (p.type === "ticket" ? [p.data] : [])) ?? null,
    [serverovePolozky],
  );
  const serverReklamace = useMemo(
    () => serverovePolozky?.flatMap((p) => (p.type === "claim" ? [p.data] : [])) ?? null,
    [serverovePolozky],
  );
  const serverStrankuje = zeServeru && !serverVse;

  /* Výsledné seznamy: ze serveru (zapnuto), jinak z prohlížeče jako dřív.
     Když server stránkuje, jsou to rovnou řádky aktuální stránky. */
  const filteredV = zeServeru && serverZakazky ? serverZakazky : filtered;
  const filteredClaimsForTabV = zeServeru && serverReklamace ? serverReklamace : filteredClaimsForTab;
  const combinedListV = zeServeru && serverovePolozky ? (showClaimsInOrdersList ? serverovePolozky : []) : combinedList;
  const groupCountsV = useMemo(() => {
    if (rezim !== "zapnuto" || !serverovy.pocty) return groupCounts;
    const { stavy: _stavy, dlouho: _dlouho, ...pocty } = serverovy.pocty;
    return pocty;
  }, [rezim, serverovy.pocty, groupCounts]);
  const statusFilterOptionsV = useMemo(() => {
    if (rezim !== "zapnuto" || !serverovy.pocty) return statusFilterOptions;
    const pocty = serverovy.pocty.stavy;
    const options = statuses
      .filter((s) => (pocty[s.key] ?? 0) > 0 || s.key === activeStatusKey)
      .map((s) => ({ key: s.key, label: s.label, bg: s.bg, count: pocty[s.key] ?? 0 }));
    return { options, total: Object.values(pocty).reduce((a, b) => a + b, 0), dlouho: serverovy.pocty.dlouho ?? 0 };
  }, [rezim, serverovy.pocty, statusFilterOptions, statuses, activeStatusKey]);

  const listLength = serverStrankuje && serverovy.stranka
    ? serverovy.stranka.celkem
    : activeGroup === "reklamace"
      ? filteredClaimsForTabV.length
      : showClaimsInOrdersList
        ? combinedListV.length
        : filteredV.length;
  const effectivePageSize = pageSize <= 0 ? listLength || 1 : pageSize;
  const totalOrdersPages = Math.max(1, Math.ceil(listLength / effectivePageSize));
  const vyrez = useCallback(
    <T,>(a: T[]): T[] => (pageSize <= 0 || serverStrankuje ? a : a.slice(ordersPage * effectivePageSize, (ordersPage + 1) * effectivePageSize)),
    [pageSize, serverStrankuje, ordersPage, effectivePageSize],
  );
  const paginatedTickets = useMemo(() => vyrez(filteredV), [vyrez, filteredV]);
  const paginatedClaims = useMemo(() => vyrez(filteredClaimsForTabV), [vyrez, filteredClaimsForTabV]);
  const paginatedCombined = useMemo(() => vyrez(combinedListV), [vyrez, combinedListV]);

  /* Stínový režim: zobrazuje se seznam z prohlížeče, server se ptá stejně
     a rozdíl se zaloguje – jen počty a pozice, žádné údaje ze zakázek. */
  const klientStranka = activeGroup === "reklamace" ? paginatedClaims : showClaimsInOrdersList ? paginatedCombined.map((x) => x.data) : paginatedTickets;
  useEffect(() => {
    if (rezim !== "stin" || !server?.seznamKompletni || serverovy.nacita || !serverovy.stranka || !serverovy.pocty) return;
    if (zaznamuStinu >= MAX_ZAZNAMU_STINU) return;
    const serverIds = serverovy.stranka.polozky.map((p) => p.id);
    const klientIds = (serverVse ? (activeGroup === "reklamace" ? filteredClaimsForTab : showClaimsInOrdersList ? combinedList.map((x) => x.data) : filtered) : klientStranka).map((x) => x.id);
    const { stavy, dlouho: _dlouho, ...poctyServeru } = serverovy.pocty;
    const klientStavy = Object.fromEntries(statusFilterOptions.options.map((o) => [`stav_${o.key}`, o.count]));
    const rozdil = rozdilStinu({
      klientIds,
      serverIds,
      klientCelkem: listLength,
      serverCelkem: serverovy.stranka.celkem,
      klientPocty: { ...groupCounts, ...klientStavy },
      serverPocty: { ...poctyServeru, ...Object.fromEntries(Object.entries(stavy).map(([k, v]) => [`stav_${k}`, v])) },
    });
    if (!rozdil) return;
    zaznamuStinu += 1;
    reportSilent({
      code: "orders.strankovani_rozdil",
      // bez-prekladu: záznam chyby pro nás
      error: new Error("Serverový seznam zakázek se liší od prohlížeče"),
      source: "useFiltrSeznamu.stin",
      serviceId: server.serviceId,
      context: {
        ...rozdil,
        skupina: activeGroup,
        stav: activeStatusKey,
        delka_hledani: hledanyText.trim().length,
        pobocka: activeBranchId !== null,
        stranka: ordersPage,
        na_stranku: pageSize,
        reklamace_v_seznamu: showClaimsInOrdersList,
      },
    });
    // Porovnává se, až když server odpoví na aktuální dotaz.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverovy.klic, serverovy.nacita, server?.seznamKompletni]);

  /** Zakázky, u kterých má smysl načíst SMS badge (shodné s tím, co je ve výpisu) */
  const ticketsForSmsUnread = useMemo(() => {
    if (activeGroup === "reklamace") return [];
    const mode = uiCfg.orders.displayMode;
    if (mode === "status-grouped") {
      if (showClaimsInOrdersList) {
        return paginatedCombined.filter((r) => r.type === "ticket").map((r) => r.data);
      }
      return filteredV;
    }
    return paginatedTickets;
  }, [
    activeGroup,
    uiCfg.orders.displayMode,
    showClaimsInOrdersList,
    paginatedCombined,
    filteredV,
    paginatedTickets,
  ]);
  useEffect(() => {
    setOrdersPage(0);
  }, [query, activeStatusKey, activeGroup, claimsSubGroup, jenDlouho, klicFiltru]);

  /* Proklik z karty Zapomenuté zakázky na Dnes: Aktivní, daný stav (nebo
     všechny), bez hledání, filtr Dlouho ve stavu zapnutý. Požadavek může
     čekat z doby, kdy Zakázky ještě nebyly připojené. */
  useEffect(() => {
    const prevezmi = () => {
      const p = vezmiPozadavekFiltruDlouho();
      if (!p) return;
      setActiveGroup("active");
      setActiveStatusKey(p.stav);
      setQuery("");
      setJenDlouho(true);
    };
    prevezmi();
    window.addEventListener(UDALOST_FILTRU_DLOUHO, prevezmi);
    return () => window.removeEventListener(UDALOST_FILTRU_DLOUHO, prevezmi);
  }, []);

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
    /** Filtr „Dlouho ve stavu (N)“ – null = hlídání vypnuté, filtr se neukazuje. */
    filtrDlouho: hlidaniZapnute
      ? { zapnuto: jenDlouho, pocet: statusFilterOptionsV.dlouho, prepni: (v: boolean) => setJenDlouho(v) }
      : null,
    /** Další filtry: vybrané hodnoty (jen zapnuté a platné) a změna jedné z nich ("" = zrušit). */
    dalsiFiltry: {
      vybrane: vybraneFiltry,
      nastav: (klic: KlicFiltru, hodnota: string) =>
        setVybraneFiltry((p) => {
          const dalsi = { ...p };
          if (hodnota) dalsi[klic] = hodnota;
          else delete dalsi[klic];
          return dalsi;
        }),
      zrusVse: () => setVybraneFiltry({}),
    },
    query,
    setQuery,
    statusById,
    setStatusById,
    ordersPage,
    setOrdersPage,
    quickStatuses,
    showSecondaryFiltersRow,
    statusFilterOptions: statusFilterOptionsV,
    filtered: filteredV,
    showClaimsInOrdersList,
    aktivniReklamace,
    combinedList: combinedListV,
    groupCounts: groupCountsV,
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
    /** Stav serverového seznamu (jen v režimu „zapnuto“). */
    serverNacita: rezim === "zapnuto" && (serverovy.stranka === null || serverovy.nacita),
    serverPrvniNacteni: rezim === "zapnuto" && serverovy.stranka === null && serverovy.chyba === null,
    serverChyba: rezim === "zapnuto" ? serverovy.chyba : null,
  };
}
