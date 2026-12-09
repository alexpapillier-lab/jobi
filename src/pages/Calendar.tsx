import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button, PageHeader, Segmented } from "../components/ui";
import { showToast } from "../components/Toast";
import { supabase } from "../lib/supabaseClient";
import { fetchAllPages } from "../lib/fetchAllPages";
import { SLOUPCE_SEZNAMU } from "../lib/sloupceZakazky";

/*
 * Kalendář jen zobrazuje a mění termín (update jediného sloupce), takže
 * nepotřebuje celé řádky. Dřív `select *` u všech zakázek a reklamací:
 * u 50 000 zakázek ~77 MB při každém otevření a po každé realtime změně.
 * Zakázky: sada seznamu (pobočkový filtr, termín, text karty) + completed_at.
 */
const SLOUPCE_KALENDARE_ZAKAZKY = `${SLOUPCE_SEZNAMU},completed_at`;
const SLOUPCE_KALENDARE_REKLAMACE =
  "id,code,status,device_label,notes,customer_name,created_at,expected_completion_at,completed_at,converted_ticket_id,branch_id";
import { maSeObnovit, POJISTKA_OMEZENY_MS } from "../lib/obnovaKalendare";
import { reportError } from "../lib/reportError";
import { ulozNaPozdeji, jeTrvalaChyba } from "../lib/frontaZapisu";
import { useStatuses } from "../state/StatusesStore";
import { useIsNarrow } from "../hooks/useIsNarrow";
import { mapSupabaseTicketToTicketEx, type TicketEx } from "./Orders";
import type { WarrantyClaimRow } from "./Orders/hooks/useWarrantyClaims";
import { useBranches, filterByBranch } from "../context/BranchContext";
import { Agenda } from "./Calendar/Agenda";
import { Timeline } from "./Calendar/Timeline";
import { RezervacePanel, otevritRezervaci, useRezervace, type AkceRezervace } from "./Calendar/Rezervace";
import { kolizeRezervaci, intervalRezervace, type Rezervace } from "../lib/rezervace";
import {
  addDays,
  computeTimelineRange,
  formatTimelineRangeLabel,
  isActive,
  isOverdue,
  pluralTerminy,
  readStoredMainView,
  startOfWeek,
  storeMainView,
  type CalendarItem,
  type MainView,
  type TimelineView,
} from "./Calendar/model";
import { STAV_PREVEDENO } from "../lib/reklamacePrijem";
import { obdobiVOkne, oknoNacitani, zapracujZmenu, type Okno, prehrajZmeny, type Zmena } from "./Calendar/nacitani";

/**
 * Kalendář – kontejner.
 *
 * Načte zakázky a reklamace služby, převede je na společné položky
 * (`CalendarItem`) a podle zvoleného pohledu je předá agendě nebo časové
 * ose. Sám drží jen to, co potřebují obě části: filtr statusů, „teď“
 * a zápis změněného termínu.
 */

type CalendarProps = {
  activeServiceId: string | null;
  onOpenTicket: (ticketId: string) => void;
  onOpenClaim: (claimId: string) => void;
  /** Rezervace z webu → nová zakázka s předvyplněnými údaji. */
  onZalozitZakazku?: (rezervace: Rezervace) => void;
};

function toDate(v: unknown): Date | null {
  if (typeof v !== "string" || !v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}


type Udalost = { tabulka: "tickets" | "warranty_claims"; z: Zmena<never> };
const mapujZakazku = (r: never) => mapSupabaseTicketToTicketEx(r);
const mapujReklamaci = (r: never) => r as WarrantyClaimRow;
const zmenyTabulky = (u: readonly Udalost[], tabulka: Udalost["tabulka"]) => u.filter((x) => x.tabulka === tabulka).map((x) => x.z);

export default function Calendar({ activeServiceId, onOpenTicket, onOpenClaim, onZalozitZakazku }: CalendarProps) {
  const { statuses, loading: statusesLoading, getByKey, isFinal, fallbackKey } = useStatuses();
  const statusKeysSet = useMemo(() => new Set(statuses.map((s) => s.key)), [statuses]);
  const normalizeStatus = useCallback(
    (key: string): string | null => {
      if (statusesLoading || statuses.length === 0) return null;
      return statusKeysSet.has(key) ? key : fallbackKey;
    },
    [statusKeysSet, fallbackKey, statusesLoading, statuses.length]
  );

  /* Aktivní (nefinální) položky vždy všechny, dokončené jen pro okno časové
     osy – viz Calendar/nacitani.ts. Obě sady se mění i po jednom řádku z realtime. */
  // Rezervace z webu: seznam nahoře i položky v agendě a na časové ose.
  const { rezervace, nacti: nactiRezervace } = useRezervace(activeServiceId);
  const [zakazky, setZakazky] = useState<Sady<TicketEx>>(PRAZDNE);
  const [reklamace, setReklamace] = useState<Sady<WarrantyClaimRow>>(PRAZDNE);
  const allTickets = useMemo(() => spoj(zakazky.aktivni, zakazky.dokoncene), [zakazky]);
  const allClaims = useMemo(() => spoj(reklamace.aktivni, reklamace.dokoncene), [reklamace]);
  const { activeBranchId, omezenyNaPobocky } = useBranches();
  const omezenyRef = useRef(omezenyNaPobocky);
  omezenyRef.current = omezenyNaPobocky;
  const tickets = useMemo(() => filterByBranch(allTickets, activeBranchId), [allTickets, activeBranchId]);
  const claims = useMemo(
    () => (activeBranchId ? allClaims.filter((c) => !(c as any).branch_id || (c as any).branch_id === activeBranchId) : allClaims),
    [allClaims, activeBranchId],
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [mainView, setMainViewState] = useState<MainView>(readStoredMainView);
  const setMainView = useCallback((v: MainView) => {
    setMainViewState(v);
    storeMainView(v);
  }, []);
  const [timelineView, setTimelineView] = useState<TimelineView>("week");
  const [baseDate, setBaseDate] = useState(() => new Date());

  /** Prázdná množina = zobrazit vše; neprázdná = filtr na vybrané statusy */
  const [selectedStatusKeys, setSelectedStatusKeys] = useState<Set<string>>(new Set());
  const [statusFilterOpen, setStatusFilterOpen] = useState(false);
  const filterAnchorRef = useRef<HTMLSpanElement>(null);
  const [filterDropdownRect, setFilterDropdownRect] = useState<{ top: number; left: number } | null>(null);
  const hasInitializedFilter = useRef(false);

  const isNarrow = useIsNarrow();

  // „Teď“ se obnovuje po minutě, aby „o 5 h“ a červená čára nezamrzly.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (statuses.length > 0 && !hasInitializedFilter.current) {
      hasInitializedFilter.current = true;
      const nonFinalKeys = statuses.filter((s) => !s.isFinal).map((s) => s.key);
      if (nonFinalKeys.length > 0) setSelectedStatusKeys(new Set(nonFinalKeys));
    }
  }, [statuses]);

  /**
   * Kalendář zůstává po první návštěvě připojený (App ho jen schová), takže
   * bez tohohle ukazoval stav z okamžiku, kdy se poprvé otevřel: zakázka
   * založená v Zakázkách se v něm objevila až po přepnutí servisu nebo
   * restartu. Data se proto načtou znovu, když se kalendář zobrazí a mezitím
   * se něco změnilo (realtime na zakázkách a reklamacích servisu).
   */
  const korenRef = useRef<HTMLDivElement | null>(null);
  const zastaraleRef = useRef(false);
  const posledniNacteniRef = useRef(0);
  /** Kalendář je zrovna vidět – z minulé kontroly, kvůli poznání návratu. */
  const byloVidetRef = useRef(false);
  /** Načítání běží; druhé se do něj nepouští. */
  const nacitaRef = useRef(false);
  /** Servis, pro který už data jednou dorazila – po přepnutí se čeká znovu. */
  const nactenoProRef = useRef<string | null>(null);
  const [obnovaToken, setObnovaToken] = useState(0);
  const obnov = useCallback(() => {
    zastaraleRef.current = false;
    setObnovaToken((t) => t + 1);
  }, []);

  /* Finální stavy servisu – podle nich se dělí aktivní a dokončené. Dokud se
     stavy nenačtou, nenačítá se nic (jinak by se stáhlo všechno). */
  const finalniKlic = useMemo(
    () => (statusesLoading || statuses.length === 0 ? null : statuses.filter((s) => s.isFinal).map((s) => s.key).sort().join(",")),
    [statuses, statusesLoading],
  );
  const finalni = useMemo(() => new Set(finalniKlic ? finalniKlic.split(",").filter(Boolean) : []), [finalniKlic]);

  /* Dokončené jsou potřeba jen na časové ose a jen když je filtr stavů pouští
     (výchozí filtr = jen aktivní stavy). */
  const potrebaDokoncenych =
    mainView === "timeline" && (selectedStatusKeys.size === 0 || [...selectedStatusKeys].some((k) => finalni.has(k)));
  const [okno, setOkno] = useState<Okno | null>(null);
  useEffect(() => {
    if (!potrebaDokoncenych) return;
    if (!obdobiVOkne(timelineView, baseDate, okno)) setOkno(oknoNacitani(timelineView, baseDate));
  }, [potrebaDokoncenych, timelineView, baseDate, okno]);
  const oknoDokoncenych = potrebaDokoncenych ? okno : null;

  /* Realtime: změna od kolegy se zapracuje po jednom řádku (payload nese
     celý řádek) – dřív každá změna stáhla celý kalendář znovu. Po obnovení
     spojení (výpadek) se načte znovu, protože změny z výpadku nepřijdou. */
  const zmenaRef = useRef({ finalni, okno: oknoDokoncenych });
  zmenaRef.current = { finalni, okno: oknoDokoncenych };
  /* Změny, které dorazí během načítání, se po odpovědi zapracují znovu
     (prehrajZmeny) – jinak by je starší snímek z databáze přepsal. */
  const behemRef = useRef<{ aktivni: Udalost[] | null; dokoncene: Udalost[] | null }>({ aktivni: null, dokoncene: null });
  useEffect(() => {
    if (!activeServiceId || !supabase) return;
    const client = supabase;
    let pripojeno = false;
    const zmena = (tabulka: "tickets" | "warranty_claims") => (p: { eventType: string; new: Record<string, unknown>; old: Record<string, unknown> }) => {
      const novy = p.new && Object.keys(p.new).length > 0 ? (p.new as never) : null;
      const z = { udalost: p.eventType as "INSERT" | "UPDATE" | "DELETE", novy, stary: (p.old ?? null) as { id?: string } | null };
      const { finalni: f, okno: o } = zmenaRef.current;
      behemRef.current.aktivni?.push({ tabulka, z });
      behemRef.current.dokoncene?.push({ tabulka, z });
      if (tabulka === "tickets") {
        setZakazky((p0) => pokudZmena(p0, zapracujZmenu(p0.aktivni, p0.dokoncene, z, { finalni: f, okno: o, mapuj: mapujZakazku })));
      } else {
        setReklamace((p0) => pokudZmena(p0, zapracujZmenu(p0.aktivni, p0.dokoncene, z, { finalni: f, okno: o, mapuj: mapujReklamaci })));
      }
    };
    const kanal = client
      .channel(`calendar:${activeServiceId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "tickets", filter: `service_id=eq.${activeServiceId}` }, zmena("tickets") as never)
      .on("postgres_changes", { event: "*", schema: "public", table: "warranty_claims", filter: `service_id=eq.${activeServiceId}` }, zmena("warranty_claims") as never)
      .subscribe((stav) => {
        if (stav !== "SUBSCRIBED") return;
        // Znovu přihlášený odběr = bylo přerušené spojení → dočíst, co uteklo.
        if (pripojeno) obnov();
        pripojeno = true;
      });
    return () => {
      void client.removeChannel(kanal);
    };
  }, [activeServiceId, obnov]);

  useEffect(() => {
    // Kontrola místo IntersectionObserver: ten se při prvním vykreslení neuchytil,
    // protože kořen kalendáře ještě nebyl v DOM (stránka byla ve stavu „načítám“).
    // Čtení offsetParent je levné a stav se ověří i po ztrátě realtime zprávy.
    const zkus = () => {
      const videt = document.visibilityState === "visible" && korenRef.current?.offsetParent != null;
      const bylVidet = byloVidetRef.current;
      byloVidetRef.current = videt;
      // Rozhodování je v obnovaKalendare.ts, ať se dá otestovat bez prohlížeče.
      if (
        maSeObnovit({
          videt,
          bylVidet,
          zastarale: zastaraleRef.current,
          stari: Date.now() - posledniNacteniRef.current,
          nacita: nacitaRef.current,
          pojistka: omezenyRef.current ? POJISTKA_OMEZENY_MS : undefined,
        })
      ) {
        obnov();
      }
    };
    const id = window.setInterval(zkus, 2000);
    document.addEventListener("visibilitychange", zkus);
    window.addEventListener("focus", zkus);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", zkus);
      window.removeEventListener("focus", zkus);
    };
  }, [obnov]);

  // Aktivní položky: při otevření, přepnutí servisu a po výpadku / návratu.
  useEffect(() => {
    if (!activeServiceId || !supabase) {
      setZakazky(PRAZDNE);
      setReklamace(PRAZDNE);
      setLoading(false);
      return;
    }
    if (finalniKlic === null) return;
    /* „Načítání kalendáře…“ nahrazuje celý obsah, takže patří jen k prvnímu
       načtení servisu. Obnova na pozadí ho nechá stát a jen vymění data –
       jinak kalendář při každém návratu na vteřinu zmizí i s odscrollováním. */
    const prvni = nactenoProRef.current !== activeServiceId;
    if (prvni) setLoading(true);
    setError(null);
    let zruseno = false;
    const finalniSeznam = finalniKlic ? `(${finalniKlic})` : null;
    const load = async () => {
      if (!supabase) return;
      nacitaRef.current = true;
      const behem: Udalost[] = [];
      behemRef.current.aktivni = behem;
      try {
        const [t, c] = await Promise.all([
          fetchAllPages((from, to) => {
            let q = (supabase!.from("tickets") as any)
              .select(SLOUPCE_KALENDARE_ZAKAZKY)
              .eq("service_id", activeServiceId)
              .is("deleted_at", null);
            if (finalniSeznam) q = q.not("status", "in", finalniSeznam);
            return q.order("created_at", { ascending: false }).order("id", { ascending: false }).range(from, to);
          }),
          fetchAllPages((from, to) => {
            let q = (supabase!.from("warranty_claims") as any).select(SLOUPCE_KALENDARE_REKLAMACE).eq("service_id", activeServiceId);
            if (finalniSeznam) q = q.not("status", "in", finalniSeznam);
            return q.order("created_at", { ascending: false }).order("id", { ascending: false }).range(from, to);
          }),
        ]);
        if (t.error) throw t.error;
        if (c.error) throw c.error;
        if (zruseno) return;
        const aT = (t.data || []).map((r: any) => mapSupabaseTicketToTicketEx(r));
        const aC = (c.data || []) as WarrantyClaimRow[];
        const { finalni: f, okno: o } = zmenaRef.current;
        setZakazky((p0) => prehrajZmeny({ ...p0, aktivni: aT }, zmenyTabulky(behem, "tickets"), { finalni: f, okno: o, mapuj: mapujZakazku }));
        setReklamace((p0) => prehrajZmeny({ ...p0, aktivni: aC }, zmenyTabulky(behem, "warranty_claims"), { finalni: f, okno: o, mapuj: mapujReklamaci }));
        posledniNacteniRef.current = Date.now();
        nactenoProRef.current = activeServiceId;
        zastaraleRef.current = false;
      } catch (e: any) {
        if (!zruseno) setError(e?.message || "Chyba při načítání");
      } finally {
        if (behemRef.current.aktivni === behem) behemRef.current.aktivni = null;
        nacitaRef.current = false;
        if (!zruseno) setLoading(false);
      }
    };
    load();
    return () => {
      zruseno = true;
    };
  }, [activeServiceId, obnovaToken, finalniKlic]);

  // Dokončené položky: jen okno časové osy (zobrazené období ±1).
  const oknoOd = oknoDokoncenych?.od.toISOString() ?? null;
  const oknoDo = oknoDokoncenych?.do.toISOString() ?? null;
  useEffect(() => {
    if (!activeServiceId || !supabase || !finalniKlic || !oknoOd || !oknoDo) {
      setZakazky((p0) => (p0.dokoncene.length ? { ...p0, dokoncene: [] } : p0));
      setReklamace((p0) => (p0.dokoncene.length ? { ...p0, dokoncene: [] } : p0));
      return;
    }
    let zruseno = false;
    const finalniSeznam = `(${finalniKlic})`;
    /* Stejná podmínka jako dokoncenaVOkne(): přijatá před koncem okna a
       (dokončená v okně, nebo bez dokončení s termínem v okně či bez termínu). */
    const dotaz = (tabulka: "tickets" | "warranty_claims", sloupce: string, sDokoncenim: boolean) =>
      fetchAllPages((from, to) => {
        let q = (supabase!.from(tabulka) as any).select(sloupce).eq("service_id", activeServiceId).in("status", finalniSeznam.slice(1, -1).split(",")).lt("created_at", oknoDo);
        if (tabulka === "tickets") q = q.is("deleted_at", null);
        q = sDokoncenim ? q.gte("completed_at", oknoOd) : q.is("completed_at", null).or(`expected_completion_at.gte.${oknoOd},expected_completion_at.is.null`);
        return q.order("created_at", { ascending: false }).order("id", { ascending: false }).range(from, to);
      });
    const behem: Udalost[] = [];
    behemRef.current.dokoncene = behem;
    const uvolni = () => {
      if (behemRef.current.dokoncene === behem) behemRef.current.dokoncene = null;
    };
    void (async () => {
      const [t1, t2, c1, c2] = await Promise.all([
        dotaz("tickets", SLOUPCE_KALENDARE_ZAKAZKY, true),
        dotaz("tickets", SLOUPCE_KALENDARE_ZAKAZKY, false),
        dotaz("warranty_claims", SLOUPCE_KALENDARE_REKLAMACE, true),
        dotaz("warranty_claims", SLOUPCE_KALENDARE_REKLAMACE, false),
      ]);
      uvolni();
      if (zruseno) return;
      const chyba = t1.error || t2.error || c1.error || c2.error;
      if (chyba) {
        setError((chyba as { message?: string }).message || "Chyba při načítání");
        return;
      }
      const dT = [...(t1.data || []), ...(t2.data || [])].map((r: any) => mapSupabaseTicketToTicketEx(r));
      const dC = [...(c1.data || []), ...(c2.data || [])] as WarrantyClaimRow[];
      const { finalni: f, okno: o } = zmenaRef.current;
      setZakazky((p0) => prehrajZmeny({ ...p0, dokoncene: dT }, zmenyTabulky(behem, "tickets"), { finalni: f, okno: o, mapuj: mapujZakazku }));
      setReklamace((p0) => prehrajZmeny({ ...p0, dokoncene: dC }, zmenyTabulky(behem, "warranty_claims"), { finalni: f, okno: o, mapuj: mapujReklamaci }));
    })();
    return () => {
      zruseno = true;
      uvolni();
    };
  }, [activeServiceId, obnovaToken, finalniKlic, oknoOd, oknoDo]);

  /* ---------- Položky ---------- */

  const allItems = useMemo((): CalendarItem[] => {
    const out: CalendarItem[] = [];
    const fallbackNow = new Date();

    for (const t of tickets) {
      const st = normalizeStatus((t.status as string) ?? "");
      const meta = st !== null ? getByKey(st) : undefined;
      out.push({
        type: "ticket",
        id: t.id,
        code: t.code || "—",
        deviceLabel: t.deviceLabel || "—",
        issue: (t.requestedRepair || t.issueShort || "").toString().slice(0, 80) || "—",
        customerName: t.customerName || "—",
        createdAt: toDate(t.createdAt) ?? fallbackNow,
        expectedAt: toDate((t as any).expected_completion_at),
        completedAt: toDate((t as any).completed_at),
        statusKey: st,
        statusLabel: meta?.label ?? String(t.status ?? "—"),
        statusBg: meta?.bg,
        isFinal: st !== null && isFinal(st),
        isClaim: false,
      });
    }

    for (const c of claims) {
      // Reklamace převedená na zakázku (lib/reklamacePrijem) je v kalendáři jako ta zakázka.
      if (c.converted_ticket_id || c.status === STAV_PREVEDENO) continue;
      const st = normalizeStatus((c.status as string) ?? "");
      const meta = st !== null ? getByKey(st) : undefined;
      out.push({
        type: "claim",
        id: c.id,
        code: c.code || "—",
        deviceLabel: c.device_label || "—",
        issue: (c.notes || "").toString().slice(0, 80) || "—",
        customerName: c.customer_name || "—",
        createdAt: toDate(c.created_at) ?? fallbackNow,
        expectedAt: toDate(c.expected_completion_at),
        completedAt: toDate(c.completed_at),
        statusKey: st,
        statusLabel: meta?.label ?? String(c.status ?? "—"),
        statusBg: meta?.bg,
        isFinal: st !== null && isFinal(st),
        isClaim: true,
      });
    }

    /* Otevřené rezervace s termínem – návštěva od termínu po dobu opravy
       (aspoň 30 min). Bez termínu zůstávají jen v seznamu nahoře. */
    const kolize = kolizeRezervaci(rezervace);
    for (const r of rezervace) {
      if (r.status !== "new" && r.status !== "confirmed") continue;
      const i = intervalRezervace(r);
      if (!i) continue;
      out.push({
        type: "booking",
        id: r.id,
        code: "Rezervace",
        deviceLabel: r.model_name || r.device_label || "—",
        issue: (r.repair_name || "").slice(0, 80) || "—",
        customerName: r.customer_name || "—",
        createdAt: new Date(i[0]),
        expectedAt: new Date(i[0]),
        completedAt: null,
        statusKey: null,
        statusLabel: r.status === "new" ? "Nová rezervace" : "Potvrzená rezervace",
        statusBg: "var(--info)",
        isFinal: false,
        isClaim: false,
        isBooking: true,
        kolize: kolize.get(r.id)?.length ?? 0,
        konec: new Date(i[1]),
      });
    }
    return out;
  }, [tickets, claims, rezervace, normalizeStatus, getByKey, isFinal]);

  const filteredItems = useMemo(() => {
    if (selectedStatusKeys.size === 0) return allItems;
    // Filtr je na stavy zakázek – rezervace z webu zůstávají vidět vždy.
    return allItems.filter((i) => i.isBooking || (i.statusKey !== null && selectedStatusKeys.has(i.statusKey)));
  }, [allItems, selectedStatusKeys]);

  const subtitle = useMemo(() => {
    const weekStart = startOfWeek(now);
    const weekEnd = addDays(weekStart, 7);
    let thisWeek = 0;
    let overdue = 0;
    for (const item of filteredItems) {
      if (!isActive(item)) continue;
      if (isOverdue(item, now)) overdue += 1;
      const at = item.expectedAt;
      if (at && at >= weekStart && at < weekEnd) thisWeek += 1;
    }
    const parts = [`${pluralTerminy(thisWeek)} tento týden`];
    if (overdue > 0) parts.push(`${overdue} po termínu`);
    return parts.join(" · ");
  }, [filteredItems, now]);

  /* ---------- Změna termínu ---------- */

  const rescheduleItem = useCallback(
    async (item: CalendarItem, iso: string | null) => {
      if (!supabase || !activeServiceId) return;
      const table = item.type === "claim" ? "warranty_claims" : "tickets";

      // Optimisticky – řádek v agendě přeskočí do správné skupiny hned.
      // Původní hodnota se bere z položky, ne z updateru setState – ten
      // React spouští až při vykreslení, takže by tu ještě nebyla.
      const previous: string | null = item.expectedAt ? item.expectedAt.toISOString() : null;
      const apply = (v: string | null) => {
        if (item.type === "ticket") {
          const uprav = (prev: TicketEx[]) =>
            prev.map((t) => {
              if (t.id !== item.id) return t;
              const next = { ...t } as TicketEx;
              (next as any).expected_completion_at = v;
              return next;
            });
          setZakazky((p0) => ({ aktivni: uprav(p0.aktivni), dokoncene: uprav(p0.dokoncene) }));
        } else {
          const uprav = (prev: WarrantyClaimRow[]) => prev.map((c) => (c.id === item.id ? { ...c, expected_completion_at: v } : c));
          setReklamace((p0) => ({ aktivni: uprav(p0.aktivni), dokoncene: uprav(p0.dokoncene) }));
        }
      };
      apply(iso);

      const revert = () => apply(previous);

      try {
        const { error: updErr } = await (supabase.from(table) as any)
          .update({ expected_completion_at: iso })
          .eq("id", item.id)
          .eq("service_id", activeServiceId);
        if (updErr) throw updErr;
        showToast("Termín změněn");
      } catch (e) {
        /*
         * Výpadek spojení: termín se do teď vrátil na původní hodnotu
         * a zůstala jen hláška. Slíbený termín přitom technik zákazníkovi
         * řekl do telefonu – a v aplikaci po něm nebyla ani stopa. Nový
         * termín tedy zůstává na obrazovce a fronta ho dopíše sama.
         */
        if (!jeTrvalaChyba(e)) {
          ulozNaPozdeji({
            klic: `${table}:${item.id}:termin`,
            tabulka: table,
            id: item.id,
            data: { expected_completion_at: iso },
            popis: `Termín · ${item.code || item.id}`,
            serviceId: activeServiceId,
            chyba: e,
          });
          showToast("Spojení vypadlo – termín se uloží sám, jakmile bude připojení. Neztratí se.", "info");
          return;
        }
        revert();
        reportError({
          code: "calendar.reschedule_failed",
          error: e,
          userMessage: "Termín se nepodařilo změnit.",
          source: "Calendar.rescheduleItem",
          serviceId: activeServiceId,
          context: { table, itemId: item.id },
        });
      }
    },
    [activeServiceId]
  );

  const openItem = useCallback(
    (item: CalendarItem) => {
      if (item.type === "booking") otevritRezervaci(item.id);
      else if (item.type === "claim") onOpenClaim(item.id);
      else onOpenTicket(item.id);
    },
    [onOpenClaim, onOpenTicket]
  );
  const akceRezervace = useCallback((item: CalendarItem, akce: AkceRezervace) => otevritRezervaci(item.id, akce), []);

  /* ---------- Navigace časové osy ---------- */

  const shiftBase = useCallback(
    (dir: -1 | 1) => {
      setBaseDate((d) => {
        const next = new Date(d);
        if (timelineView === "day") next.setDate(next.getDate() + dir);
        else if (timelineView === "week") next.setDate(next.getDate() + dir * 7);
        else next.setMonth(next.getMonth() + dir);
        return next;
      });
    },
    [timelineView]
  );

  const rangeLabel = useMemo(() => {
    const { rangeStart, rangeEnd } = computeTimelineRange(timelineView, baseDate);
    return formatTimelineRangeLabel(timelineView, rangeStart, rangeEnd);
  }, [timelineView, baseDate]);

  useLayoutEffect(() => {
    if (!statusFilterOpen || !filterAnchorRef.current) {
      setFilterDropdownRect(null);
      return;
    }
    const rect = filterAnchorRef.current.getBoundingClientRect();
    const dropdownWidth = 240;
    let left = rect.right - dropdownWidth;
    if (left + dropdownWidth > window.innerWidth - 12) left = window.innerWidth - dropdownWidth - 12;
    if (left < 12) left = 12;
    setFilterDropdownRect({ top: rect.bottom + 6, left });
  }, [statusFilterOpen]);

  /* ---------- Stavy stránky ---------- */

  if (!activeServiceId) {
    return <div style={{ padding: 24, color: "var(--muted)", textAlign: "center" }}>Vyberte službu v postranním panelu.</div>;
  }
  if (loading) {
    return <div style={{ padding: 24, color: "var(--muted)", textAlign: "center" }}>Načítání kalendáře…</div>;
  }
  if (error) {
    return <div style={{ padding: 24, color: "var(--danger)", textAlign: "center" }}>{error}</div>;
  }

  const hasStatusFilter = selectedStatusKeys.size > 0;

  return (
    <div
      ref={korenRef}
      data-testid="kalendar"
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100%",
        minHeight: 0,
        background: "var(--bg)",
        borderRadius: "var(--radius-lg)",
        overflow: "hidden",
        boxShadow: "0 4px 24px rgba(0,0,0,0.06)",
      }}
    >
      {/* Hlavička + ovládání v jedné řadě */}
      <div
        style={{
          padding: isNarrow ? "12px" : "14px 20px",
          borderBottom: "1px solid var(--border)",
          background: "var(--panel)",
        }}
      >
        <PageHeader
          title="Kalendář"
          subtitle={subtitle}
          actions={
            <>
              <Segmented
                ariaLabel="Pohled"
                size="sm"
                dataTour="calendar-pohled"
                value={mainView}
                onChange={setMainView}
                options={[
                  { value: "agenda", label: "Agenda", dataTour: "calendar-pohled-agenda" },
                  { value: "timeline", label: "Časová osa", dataTour: "calendar-pohled-osa" },
                ]}
              />

              {mainView === "timeline" && (
                <>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: "var(--space-1)" }}>
                    <Button size="sm" variant="soft" iconOnly aria-label="Předchozí období" onClick={() => shiftBase(-1)} icon={<span aria-hidden="true" style={{ fontSize: "var(--text-lg)", lineHeight: 1 }}>‹</span>} />
                    <Button size="sm" variant="soft" onClick={() => setBaseDate(new Date())}>Dnes</Button>
                    <Button size="sm" variant="soft" iconOnly aria-label="Další období" onClick={() => shiftBase(1)} icon={<span aria-hidden="true" style={{ fontSize: "var(--text-lg)", lineHeight: 1 }}>›</span>} />
                  </span>
                  <span
                    style={{
                      fontWeight: 700,
                      fontSize: "var(--text-base)",
                      color: "var(--text)",
                      // Pevná šířka na širokém displeji, aby při listování týdny neposkakovala tlačítka vedle.
                      minWidth: isNarrow ? 0 : 200,
                      whiteSpace: "nowrap",
                    }}
                  >
                    {rangeLabel}
                  </span>
                  <Segmented
                    ariaLabel="Měřítko časové osy"
                    dataTour="calendar-meritko"
                    size="sm"
                    value={timelineView}
                    onChange={setTimelineView}
                    options={[
                      { value: "day", label: "Den" },
                      { value: "week", label: "Týden" },
                      { value: "month", label: "Měsíc" },
                    ]}
                  />
                </>
              )}

              <span ref={filterAnchorRef} style={{ display: "inline-flex" }}>
              <Button
                data-tour="calendar-filtr"
                size="sm"
                variant={statusFilterOpen ? "primary" : "soft"}
                aria-expanded={statusFilterOpen}
                aria-haspopup="dialog"
                onClick={() => setStatusFilterOpen((o) => !o)}
              >
                Filtr statusů
                {hasStatusFilter && (
                  <span
                    style={{
                      background: statusFilterOpen ? "rgba(255,255,255,0.25)" : "var(--accent)",
                      color: "white",
                      padding: "0 6px",
                      borderRadius: "var(--radius-2xs)",
                      fontSize: "var(--text-xs)",
                      lineHeight: "16px",
                    }}
                  >
                    {selectedStatusKeys.size}
                  </span>
                )}
              </Button>
              </span>
            </>
          }
        />
      </div>

      {/* Obsah */}
      <RezervacePanel
        activeServiceId={activeServiceId}
        rezervace={rezervace}
        nacti={nactiRezervace}
        onOpenTicket={onOpenTicket}
        onZalozitZakazku={(r) => onZalozitZakazku?.(r)}
      />

      {mainView === "agenda" ? (
        // Místo pod posledním řádkem: vpravo dole plave „+“ a bublina chatu
        // a bez něj se poslední „Změnit termín“ nedá odscrollovat zpod nich –
        // tlačítko je vidět, ale klik spolkne kolečko. Na telefonu jsou obě
        // kolečka nad spodní navigací, tedy výš.
        <div style={{ flex: 1, overflow: "auto", minHeight: 0, paddingBottom: isNarrow ? 140 : 96 }}>
          <Agenda items={filteredItems} now={now} isNarrow={isNarrow} onOpen={openItem} onReschedule={rescheduleItem} onAkceRezervace={akceRezervace} />
        </div>
      ) : (
        <Timeline
          items={filteredItems}
          view={timelineView}
          baseDate={baseDate}
          now={now}
          isNarrow={isNarrow}
          hasStatusFilter={hasStatusFilter}
          onOpen={openItem}
        />
      )}

      {/* Filtr statusů */}
      {statusFilterOpen &&
        createPortal(
          <>
            <div role="presentation" style={{ position: "fixed", inset: 0, zIndex: 9998 }} onClick={() => setStatusFilterOpen(false)} />
            <div
              role="dialog"
              aria-label="Filtr statusů"
              data-tour="calendar-filtr-okno"
              style={{
                position: "fixed",
                top: filterDropdownRect?.top ?? 0,
                left: filterDropdownRect?.left ?? 0,
                zIndex: 9999,
                width: 240,
                padding: "var(--space-3)",
                background: "var(--panel)",
                border: "1px solid var(--border)",
                borderRadius: "var(--radius-sm)",
                boxShadow: "0 8px 24px rgba(0,0,0,0.12)",
                visibility: filterDropdownRect ? "visible" : "hidden",
              }}
            >
              <div style={{ fontSize: "var(--text-xs)", fontWeight: 700, color: "var(--muted)", marginBottom: "var(--space-2)", textTransform: "uppercase", letterSpacing: "0.04em" }}>
                Zobrazit statusy
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 2, maxHeight: 260, overflowY: "auto" }}>
                {statuses.map((s) => {
                  const checked = selectedStatusKeys.size === 0 || selectedStatusKeys.has(s.key);
                  return (
                    <label
                      key={s.key}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "var(--space-2)",
                        fontSize: "var(--text-base)",
                        color: "var(--text)",
                        cursor: "pointer",
                        padding: "4px 6px",
                        borderRadius: "var(--radius-2xs)",
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => {
                          if (selectedStatusKeys.size === 0) {
                            setSelectedStatusKeys(new Set(statuses.filter((x) => x.key !== s.key).map((x) => x.key)));
                          } else if (selectedStatusKeys.has(s.key)) {
                            const next = new Set(selectedStatusKeys);
                            next.delete(s.key);
                            setSelectedStatusKeys(next.size > 0 ? next : new Set());
                          } else {
                            const next = new Set(selectedStatusKeys);
                            next.add(s.key);
                            setSelectedStatusKeys(next);
                          }
                        }}
                        style={{ width: 16, height: 16 }}
                      />
                      <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        {s.bg && <span style={{ width: 8, height: 8, borderRadius: 4, background: s.bg }} />}
                        {s.label}
                      </span>
                    </label>
                  );
                })}
              </div>
              <div style={{ display: "flex", gap: "var(--space-2)", marginTop: "var(--space-2)", paddingTop: "var(--space-2)", borderTop: "1px solid var(--border)" }}>
                <Button size="sm" variant="soft" style={{ flex: 1 }} onClick={() => setSelectedStatusKeys(new Set())}>
                  Všechny
                </Button>
                <Button size="sm" variant="soft" style={{ flex: 1 }} onClick={() => setSelectedStatusKeys(new Set(statuses.map((s) => s.key)))}>
                  Vybrat vše
                </Button>
              </div>
            </div>
          </>,
          document.body
        )}
    </div>
  );
}

/** Aktivní + dokončené bez duplicit (položka může být chvíli v obou). */
function spoj<T extends { id: string }>(a: T[], b: T[]): T[] {
  if (b.length === 0) return a;
  if (a.length === 0) return b;
  const ids = new Set(a.map((x) => x.id));
  return [...a, ...b.filter((x) => !ids.has(x.id))];
}

type Sady<T> = { aktivni: T[]; dokoncene: T[] };
const PRAZDNE: Sady<never> = { aktivni: [], dokoncene: [] };

/** Nový stav jen když se některá sada opravdu změnila. */
function pokudZmena<T>(p: Sady<T>, n: Sady<T>): Sady<T> {
  return n.aktivni === p.aktivni && n.dokoncene === p.dokoncene ? p : n;
}
