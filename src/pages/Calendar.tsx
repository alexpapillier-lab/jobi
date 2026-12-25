import { useObnovaPoVypadku } from "../hooks/useObnovaPoVypadku";
import { srozumitelnaChyba } from "../lib/srozumitelnaChyba";
import { nactiServiceConfig } from "../lib/serviceSettingsSync";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePriPrepnutiServisu } from "../hooks/usePriPrepnutiServisu";
import { Button } from "../components/ui";
import { terminZaLhutou } from "../lib/reklamacePrijem";
import { showToast, showPersistentToast, removeToast } from "../components/Toast";
import { SearchIcon, XIcon } from "../components/icons";
import { supabase } from "../lib/supabaseClient";
import { fetchAllPages } from "../lib/fetchAllPages";
import { SLOUPCE_SEZNAMU } from "../lib/sloupceZakazky";
import { tr } from "../i18n/preklad";
import { datumText } from "../i18n/format";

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
import { ulozNaPozdeji, jeTrvalaChyba, primyZapis } from "../lib/frontaZapisu";
import { useStatuses } from "../state/StatusesStore";
import { useIsNarrow } from "../hooks/useIsNarrow";
import { mapSupabaseTicketToTicketEx, type TicketEx } from "./Orders";
import type { WarrantyClaimRow } from "./Orders/hooks/useWarrantyClaims";
import { useBranches, filterByBranch } from "../context/BranchContext";
import { Agenda, type AkceAgendy } from "./Calendar/Agenda";
import { OsaSeznam } from "./Calendar/OsaSeznam";
import { TydenniPas } from "./Calendar/TydenniPas";
import { FiltrPanel, NEPRIDELENE, type FiltrTechnika } from "./Calendar/FiltrPanel";
import { VytizeniTechniku } from "./Calendar/VytizeniTechniku";
import { useClenoveServisu } from "../hooks/useClenoveServisu";
import { useAuth } from "../auth/AuthProvider";
import { jeOtevreno, nastaveniNavrhuZConfigu, type KalendarServisu } from "../lib/navrhTerminu";
import "./Calendar/kalendar.css";
import { Timeline } from "./Calendar/Timeline";
import { OsaPoDnech } from "./Calendar/OsaPoDnech";
import { useNovyVzhled } from "../theme/useNovyVzhled";
import { RezervacePanel, otevritRezervaci, useRezervace } from "./Calendar/Rezervace";
import { casTerminu, kolizeRezervaci, intervalRezervace, jeKdykoliv, type Rezervace } from "../lib/rezervace";
import {
  posunMesic,
  addDays,
  computeTimelineRange,
  formatTimelineRangeLabel,
  isActive,
  isOverdue,
  isoDen,
  odpovidaHledani,
  pluralTerminy,
  terminyPoDnech,
  readStoredMainView,
  startOfDay,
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
  const hasInitializedFilter = useRef(false);
  /** Stavy, které kalendář už zná – nový rozpracovaný stav se do filtru doplní sám. */
  const znameStavyRef = useRef<Set<string>>(new Set());
  const [technik, setTechnik] = useState<FiltrTechnika>(null);
  const [hledat, setHledat] = useState("");
  const [hledatOtevreno, setHledatOtevreno] = useState(false);
  const [rozbalenoBez, setRozbalenoBez] = useState(false);
  const [rezervaceOtevreno, setRezervaceOtevreno] = useState(false);
  const [legenda, setLegenda] = useState(false);
  const novyVzhled = useNovyVzhled();
  /* Nový vzhled: týden jako řádky podle techniků. Volba se pamatuje v prohlížeči. */
  const [seskupit, setSeskupit] = useState(() => { try { return localStorage.getItem("jobsheet_calendar_seskupit") === "1"; } catch { return false; } });
  /* Původní vzhled: dosavadní časová osa zůstává výchozí; osa po dnech
     (přetažení termínu, seskupení podle technika) je volba navíc. */
  const [osaPoDnechVolba, setOsaPoDnechVolba] = useState(() => { try { return localStorage.getItem("jobsheet_calendar_osa") === "dny"; } catch { return false; } });
  const prepniOsu = useCallback(() => setOsaPoDnechVolba((v) => { try { localStorage.setItem("jobsheet_calendar_osa", v ? "puvodni" : "dny"); } catch { /* volba se jen nezapamatuje */ } return !v; }), []);
  const prepniSeskupeni = useCallback(() => setSeskupit((v) => { try { localStorage.setItem("jobsheet_calendar_seskupit", v ? "0" : "1"); } catch { /* volba se jen nezapamatuje */ } return !v; }), []);
  const [zvyraznena, setZvyraznena] = useState<string | null>(null);

  const isNarrow = useIsNarrow();
  /* Pravý sloupec (rezervace, vytížení techniků) až od 1180 px – na menším
     notebooku s postranní lištou by agendě zbylo moc málo místa. */
  const siroky = useMinSirka(1180);

  /* Nastavení servisu: přidělování technika a otevírací dny (z online rezervací). */
  const [pridelovani, setPridelovani] = useState(false);
  const [kalendarServisu, setKalendarServisu] = useState<KalendarServisu>({ dny: null, konecDne: "17:00" });
  useEffect(() => {
    if (!activeServiceId || !supabase) return;
    let zruseno = false;
    void nactiServiceConfig(activeServiceId)
      .then((r) => {
        if (zruseno) return;
        const config = r.stav === "ok" ? r.config : {};
        setPridelovani(config.pridelovani_technika !== false);
        setKalendarServisu(nastaveniNavrhuZConfigu(config).kalendar);
      }, () => {});
    return () => { zruseno = true; };
  }, [activeServiceId]);
  const otevreno = useCallback((d: Date) => jeOtevreno(d, kalendarServisu), [kalendarServisu]);
  const clenove = useClenoveServisu(activeServiceId, pridelovani);
  const { session } = useAuth();
  const mojeId = session?.user?.id ?? null;

  // „Teď“ se obnovuje po minutě, aby „o 5 h“ a červená čára nezamrzly.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (statuses.length === 0) return;
    const znameDriv = znameStavyRef.current;
    znameStavyRef.current = new Set(statuses.map((s) => s.key));
    if (!hasInitializedFilter.current) {
      hasInitializedFilter.current = true;
      const nonFinalKeys = statuses.filter((s) => !s.isFinal).map((s) => s.key);
      if (nonFinalKeys.length > 0) setSelectedStatusKeys(new Set(nonFinalKeys));
      return;
    }
    // Stav přidaný až po otevření kalendáře: bez doplnění by zakázky v něm z kalendáře zmizely.
    const nove = statuses.filter((s) => !s.isFinal && !znameDriv.has(s.key)).map((s) => s.key);
    if (nove.length > 0) setSelectedStatusKeys((prev) => new Set([...prev, ...nove]));
  }, [statuses]);

  // Stavy a technici jsou v každém servisu jiní – starý filtr by zakázky nového skryl.
  usePriPrepnutiServisu(activeServiceId, () => {
    hasInitializedFilter.current = false;
    setSelectedStatusKeys(new Set());
    setTechnik(null);
    setHledat("");
  });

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
        if (!zruseno) setError(srozumitelnaChyba(e?.message || tr("Chyba při načítání")));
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
        setError(srozumitelnaChyba((chyba as { message?: string }).message || tr("Chyba při načítání")));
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
        statusFg: meta?.fg,
        isFinal: st !== null && isFinal(st),
        isClaim: false,
        assignedTo: t.assignedTo ?? null,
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
        statusFg: meta?.fg,
        isFinal: st !== null && isFinal(st),
        isClaim: true,
      });
    }

    /* Otevřené rezervace s termínem – návštěva od termínu po dobu opravy
       (aspoň 30 min), „kdykoliv“ přes celý den. Bez termínu zůstávají jen v seznamu nahoře. */
    const kolize = kolizeRezervaci(rezervace);
    for (const r of rezervace) {
      if (r.status !== "new" && r.status !== "confirmed") continue;
      const celyDen = jeKdykoliv(r);
      const konecDne = celyDen ? casTerminu(r) : null;
      const i: [number, number] | null = konecDne !== null ? [konecDne, konecDne] : intervalRezervace(r);
      if (!i) continue;
      out.push({
        type: "booking",
        id: r.id,
        code: tr("Rezervace"),
        novaRezervace: r.status === "new",
        deviceLabel: r.model_name || r.device_label || "—",
        issue: (r.repair_name || "").slice(0, 80) || "—",
        customerName: r.customer_name || "—",
        createdAt: celyDen ? startOfDay(new Date(i[0])) : new Date(i[0]),
        expectedAt: new Date(i[0]),
        completedAt: null,
        statusKey: null,
        statusLabel: r.status === "new" ? tr("Nová rezervace") : tr("Potvrzená rezervace"),
        statusBg: "var(--info)",
        isFinal: false,
        isClaim: false,
        isBooking: true,
        kolize: kolize.get(r.id)?.length ?? 0,
        konec: new Date(i[1]),
        celyDen,
      });
    }
    return out;
  }, [tickets, claims, rezervace, normalizeStatus, getByKey, isFinal]);

  /* Filtr je na stavy zakázek – rezervace z webu zůstávají vidět vždy (kromě
     filtru technika: rezervace technika nemají). Hledání platí na všechno. */
  const filteredItems = useMemo(() => {
    return allItems.filter((i) => {
      if (!i.isBooking && selectedStatusKeys.size > 0 && !(i.statusKey !== null && selectedStatusKeys.has(i.statusKey))) return false;
      if (technik !== null) {
        if (i.isBooking) return false;
        if (technik === NEPRIDELENE ? !!i.assignedTo : i.assignedTo !== technik) return false;
      }
      return odpovidaHledani(i, hledat);
    });
  }, [allItems, selectedStatusKeys, technik, hledat]);

  /** Počty položek podle stavu (do filtru) – bez ohledu na filtr stavů. */
  const poctyStavu = useMemo(() => {
    const m = new Map<string, number>();
    for (const i of allItems) if (i.statusKey && !i.isBooking) m.set(i.statusKey, (m.get(i.statusKey) ?? 0) + 1);
    return m;
  }, [allItems]);
  const poDnech = useMemo(() => terminyPoDnech(filteredItems), [filteredItems]);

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
    return { text: tr("{terminy} tento týden", { terminy: pluralTerminy(thisWeek) }), overdue };
  }, [filteredItems, now]);

  /* Souhrn pro čipy v hlavičce. */
  const souhrn = useMemo(() => {
    const dnes = isoDen(now);
    const zitra = isoDen(addDays(now, 1));
    let dnesN = 0, zitraN = 0, bez = 0;
    for (const i of filteredItems) {
      if (!isActive(i)) continue;
      if (!i.expectedAt) { bez += 1; continue; }
      if (i.expectedAt.getTime() < now.getTime()) continue;
      const k = isoDen(i.expectedAt);
      if (k === dnes) dnesN += 1;
      else if (k === zitra) zitraN += 1;
    }
    const rez = rezervace.filter((r) => r.status === "new" || r.status === "confirmed").length;
    return { dnes: dnesN, zitra: zitraN, bez, rez };
  }, [filteredItems, now, rezervace]);

  /* ---------- Změna termínu ---------- */

  const rescheduleRef = useRef<(item: CalendarItem, iso: string | null, bezZpet?: boolean) => Promise<void>>(async () => {});
  const rescheduleItem = useCallback(
    async (item: CalendarItem, iso: string | null, bezZpet = false) => {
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
        const zapsano = primyZapis(table, item.id);
        const { data: zmeneno, error: updErr } = await (supabase.from(table) as any)
          .update({ expected_completion_at: iso })
          .eq("id", item.id)
          .eq("service_id", activeServiceId)
          .select("id");
        if (updErr) throw updErr;
        // Bez práva databáze zápis tiše vynechá (žádná chyba, žádný řádek) – nesmí to skončit hláškou „Termín změněn“.
        if (!zmeneno?.length) throw { code: "PGRST116", message: tr("Termín se nezapsal – chybí právo, nebo položka už neexistuje.") };
        zapsano({ expected_completion_at: iso });
        setZvyraznena(item.id);
        window.setTimeout(() => setZvyraznena((z) => (z === item.id ? null : z)), 2500);
        if (!bezZpet && item.type === "claim" && iso && terminZaLhutou(item.createdAt, new Date(iso))) {
          showToast(tr("Reklamace {code}: termín je víc než 30 dní od přijetí. Delší lhůta platí jen po dohodě se zákazníkem.", { code: item.code }), "info");
        }
        if (bezZpet) {
          showToast(tr("Termín vrácen"));
        } else {
          /* „Zpět“ – rychlé volby a +1 den se ukládají jedním klepnutím, tak ať
             jde omyl hned vrátit. Toast zmizí sám po 8 s. */
          const novy: CalendarItem = { ...item, expectedAt: iso ? new Date(iso) : null };
          const id = showPersistentToast(
            iso ? tr("Termín změněn na {kdy}", { kdy: datumText(new Date(iso), { weekday: "short", day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" }) }) : tr("Termín zrušen"),
            "success",
            { actionLabel: tr("Zpět", undefined, "vzít zpět"), onAction: () => { removeToast(id); void rescheduleRef.current(novy, previous, true); }, subtitle: item.code },
          );
          window.setTimeout(() => removeToast(id), 8000);
        }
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
            popis: tr("Termín · {code}", { code: item.code || item.id }),
            serviceId: activeServiceId,
            chyba: e,
          });
          showToast(tr("Spojení vypadlo – termín se uloží sám, jakmile bude připojení. Neztratí se."), "info");
          return;
        }
        revert();
        reportError({
          code: "calendar.reschedule_failed",
          error: e,
          userMessage: tr("Termín se nepodařilo změnit."),
          source: "Calendar.rescheduleItem",
          serviceId: activeServiceId,
          context: { table, itemId: item.id },
        });
      }
    },
    [activeServiceId]
  );
  rescheduleRef.current = rescheduleItem;

  const openItem = useCallback(
    (item: CalendarItem) => {
      if (item.type === "booking") otevritRezervaci(item.id);
      else if (item.type === "claim") onOpenClaim(item.id);
      else onOpenTicket(item.id);
    },
    [onOpenClaim, onOpenTicket]
  );
  const akceRezervace = useCallback(
    (item: CalendarItem, akce: AkceAgendy) => {
      if (akce === "zalozit") {
        const r = rezervace.find((x) => x.id === item.id);
        if (r) onZalozitZakazku?.(r);
      } else otevritRezervaci(item.id, akce);
    },
    [rezervace, onZalozitZakazku],
  );

  /* ---------- Navigace časové osy ---------- */

  const shiftBase = useCallback(
    (dir: -1 | 1) => {
      setBaseDate((d) => {
        if (timelineView !== "day" && timelineView !== "week") return posunMesic(d, dir);
        const next = new Date(d);
        if (timelineView === "day") next.setDate(next.getDate() + dir);
        else next.setDate(next.getDate() + dir * 7);
        return next;
      });
    },
    [timelineView]
  );

  const rangeLabel = useMemo(() => {
    const { rangeStart, rangeEnd } = computeTimelineRange(timelineView, baseDate);
    return formatTimelineRangeLabel(timelineView, rangeStart, rangeEnd);
  }, [timelineView, baseDate]);

  /* ---------- Výchozí filtr a skoky na skupiny ---------- */

  const rozpracovaneKlice = useMemo(() => statuses.filter((s) => !s.isFinal).map((s) => s.key), [statuses]);
  const vychoziStavy = selectedStatusKeys.size === rozpracovaneKlice.length && rozpracovaneKlice.every((k) => selectedStatusKeys.has(k));
  /** Kolik věcí filtr mění oproti výchozímu (rozpracované, všichni technici). */
  const zmenFiltru = (vychoziStavy ? 0 : 1) + (technik !== null ? 1 : 0);
  const zrusitZuzeni = useCallback(() => {
    setSelectedStatusKeys(new Set(rozpracovaneKlice));
    setTechnik(null);
    setHledat("");
  }, [rozpracovaneKlice]);

  const skocNa = useCallback(
    (selektor: string) => {
      if (mainView !== "agenda") setMainView("agenda");
      // Po přepnutí pohledu / rozbalení se skupina vykreslí až v dalším snímku.
      window.setTimeout(() => {
        const el = korenRef.current?.querySelector<HTMLElement>(selektor);
        el?.scrollIntoView({ block: "start", behavior: "smooth" });
      }, 60);
    },
    [mainView, setMainView],
  );

  const technici = useMemo(() => clenove.clenove.map((c) => ({ userId: c.userId, jmeno: c.jmeno })), [clenove.clenove]);
  const ukazatTechniky = pridelovani && technici.length > 0;

  /* ---------- Stavy stránky ---------- */

  useObnovaPoVypadku("kalendar", !!error, () => { setError(null); obnov(); });

  if (!activeServiceId) {
    return <div style={{ padding: 24, color: "var(--muted)", textAlign: "center" }}>{tr("Vyberte službu v postranním panelu.")}</div>;
  }
  if (loading) {
    return <Kostra isNarrow={isNarrow} />;
  }
  if (error) {
    return (
      <div className="kl-prazdne" role="alert">
        <h2>{tr("Kalendář se nenačetl")}</h2>
        <p>{tr("Zkontrolujte připojení a zkuste to znovu. Termíny změněné bez připojení se uloží samy.")}</p>
        <p style={{ fontSize: 12 }}>{error}</p>
        <Button variant="primary" onClick={() => { setError(null); obnov(); }}>{tr("Zkusit znovu")}</Button>
      </div>
    );
  }

  const hasStatusFilter = selectedStatusKeys.size > 0 && !vychoziStavy;
  const agenda = mainView === "agenda";
  const sOstranou = agenda && siroky && !isNarrow;
  const hledani = (
    <label className="kl-hledat" style={isNarrow ? undefined : { width: 240 }}>
      <SearchIcon size={16} />
      <input
        type="search"
        value={hledat}
        onChange={(e) => setHledat(e.target.value)}
        placeholder={tr("Hledat zakázku, zákazníka…")}
        aria-label={tr("Hledat v kalendáři")}
        autoFocus={isNarrow}
        enterKeyHint="search"
      />
      {hledat && (
        <button type="button" aria-label={tr("Smazat hledání")} onClick={() => setHledat("")} style={{ border: "none", background: "none", padding: 4, cursor: "pointer", color: "var(--muted)", display: "grid" }}>
          <XIcon size={14} />
        </button>
      )}
    </label>
  );

  const prepinacPohledu = (
    <div className="kl-seg" role="group" aria-label={tr("Pohled")} data-tour="calendar-pohled">
      <button type="button" aria-pressed={agenda} data-tour="calendar-pohled-agenda" onClick={() => setMainView("agenda")}>{tr("Agenda")}</button>
      <button type="button" aria-pressed={!agenda} data-tour="calendar-pohled-osa" onClick={() => setMainView("timeline")}>{tr("Časová osa")}</button>
    </div>
  );

  const tlacitkoFiltru = (
    <span ref={filterAnchorRef} style={{ display: "inline-flex", position: "relative" }}>
    <Button
      data-tour="calendar-filtr"
      variant={statusFilterOpen ? "primary" : "soft"}
      size={isNarrow ? "md" : "sm"}
      iconOnly={isNarrow}
      className={isNarrow ? "kl-ikona" : undefined}
      aria-label={zmenFiltru > 0 ? tr("Filtr statusů (upraven)") : tr("Filtr statusů")}
      aria-expanded={statusFilterOpen}
      aria-haspopup="dialog"
      icon={<FiltrIkona />}
      onClick={() => setStatusFilterOpen((o) => !o)}
      style={{ position: "relative" }}
    >
      {isNarrow ? undefined : tr("Filtr")}
      {zmenFiltru > 0 && <span className="kl-ikona__tecka" aria-hidden="true">{zmenFiltru}</span>}
    </Button>
    </span>
  );

  const cipy = (
    <div className="kl-cipy" role="group" aria-label={tr("Souhrn")}>
      {subtitle.overdue > 0 ? (
        <button type="button" className="kl-cip kl-cip--danger" onClick={() => skocNa('[data-skupina="overdue"]')}>{tr("Po termínu")} <b>{subtitle.overdue}</b></button>
      ) : (
        <span className="kl-cip kl-cip--ok">{tr("✓ Nic po termínu")}</span>
      )}
      <button type="button" className="kl-cip" onClick={() => skocNa('[data-skupina="today"]')} disabled={souhrn.dnes === 0}>{tr("Dnes")} <b>{souhrn.dnes}</b></button>
      <button type="button" className="kl-cip" onClick={() => skocNa('[data-skupina="tomorrow"]')} disabled={souhrn.zitra === 0}>{tr("Zítra")} <b>{souhrn.zitra}</b></button>
      {souhrn.rez > 0 && (
        <button
          type="button"
          className="kl-cip kl-cip--info"
          onClick={() => {
            setRezervaceOtevreno(true);
            window.setTimeout(() => korenRef.current?.querySelector("[data-rezervace-panel]")?.scrollIntoView({ block: "start", behavior: "smooth" }), 60);
          }}
        >
          {tr("Rezervace", undefined, "počet")} <b>{souhrn.rez}</b>
        </button>
      )}
      {souhrn.bez > 0 && (
        <button type="button" className="kl-cip" onClick={() => { setRozbalenoBez(true); skocNa('[data-skupina="none"]'); }}>{tr("Bez termínu")} <b>{souhrn.bez}</b></button>
      )}
    </div>
  );

  const pas = <TydenniPas now={now} poDnech={poDnech} otevreno={otevreno} kompaktni={!isNarrow} onDen={(den) => skocNa(`[data-den="${den}"]`)} />;

  const navigaceOsy = (
    <div className="kl-navigace">
      <Button size="sm" variant="soft" iconOnly aria-label={tr("Předchozí období")} onClick={() => shiftBase(-1)} icon={<span aria-hidden="true" style={{ fontSize: 18, lineHeight: 1 }}>‹</span>} style={isNarrow ? { width: 40, height: 40 } : undefined} />
      <span className="kl-navigace__rozsah" style={isNarrow ? undefined : { minWidth: 210, textAlign: "center" }}>{rangeLabel}</span>
      <Button size="sm" variant="soft" iconOnly aria-label={tr("Další období")} onClick={() => shiftBase(1)} icon={<span aria-hidden="true" style={{ fontSize: 18, lineHeight: 1 }}>›</span>} style={isNarrow ? { width: 40, height: 40 } : undefined} />
      <Button size="sm" variant="soft" onClick={() => setBaseDate(new Date())} style={isNarrow ? { height: 40 } : undefined}>{tr("Dnes")}</Button>
    </div>
  );
  const meritko = (
    <div className="kl-seg" role="group" aria-label={tr("Měřítko časové osy")} data-tour="calendar-meritko">
      {(["day", "week", "month"] as const).map((v) => (
        <button key={v} type="button" aria-pressed={timelineView === v} onClick={() => setTimelineView(v)}>
          {v === "day" ? tr("Den") : v === "week" ? tr("Týden") : tr("Měsíc")}
        </button>
      ))}
    </div>
  );

  const rezervacePanel = (varianta: "strana" | "pruh") => (
    <RezervacePanel
      activeServiceId={activeServiceId}
      rezervace={rezervace}
      nacti={nactiRezervace}
      onOpenTicket={onOpenTicket}
      onZalozitZakazku={(r) => onZalozitZakazku?.(r)}
      varianta={varianta}
      otevreno={rezervaceOtevreno}
      onOtevreno={setRezervaceOtevreno}
    />
  );

  const agendaEl = (
    <Agenda
      items={filteredItems}
      now={now}
      isNarrow={isNarrow}
      onOpen={openItem}
      onReschedule={(item, iso) => void rescheduleItem(item, iso)}
      onAkceRezervace={akceRezervace}
      jmenoTechnika={pridelovani ? clenove.jmeno : undefined}
      rozbalenoBez={rozbalenoBez}
      onRozbalenoBez={setRozbalenoBez}
      poDnech={poDnech}
      otevreno={otevreno}
      zuzeno={hledat.trim() !== "" || technik !== null || hasStatusFilter}
      onZrusitZuzeni={zrusitZuzeni}
      onNovaZakazka={() => window.dispatchEvent(new CustomEvent("jobsheet:request-new-order"))}
      zvyraznena={zvyraznena}
    />
  );

  const osaPoDnech = (
    <OsaPoDnech
      items={filteredItems}
      view={timelineView}
      baseDate={baseDate}
      now={now}
      uzky={isNarrow}
      seskupit={seskupit && ukazatTechniky}
      technici={ukazatTechniky ? technici : []}
      otevreno={otevreno}
      konecDne={kalendarServisu.konecDne}
      zvyraznena={zvyraznena}
      onOpen={openItem}
      onReschedule={(item, iso) => void rescheduleItem(item, iso)}
      onDen={(den) => { setBaseDate(den); if (!isNarrow) setTimelineView("day"); }}
    />
  );
  /* Osa po dnech: v novém vzhledu vždy, v původním na počítači po zapnutí volby.
     Na telefonu zůstává původní vzhled u svého seznamu. */
  const poDnechOsa = novyVzhled || (osaPoDnechVolba && !isNarrow);
  /* Podnadpis pak mluví o tom, co je na ose vidět, ne vždy o tomto týdnu. */
  const podnadpis = poDnechOsa && !agenda
    ? (() => {
        const { rangeStart, rangeEnd } = computeTimelineRange(isNarrow && timelineView !== "month" ? "day" : timelineView, baseDate);
        const n = filteredItems.filter((i) => isActive(i) && i.expectedAt && i.expectedAt >= rangeStart && i.expectedAt < rangeEnd).length;
        const terminy = pluralTerminy(n);
        return timelineView === "month" ? tr("{terminy} v zobrazeném měsíci", { terminy })
          : isNarrow || timelineView === "day" ? tr("{terminy} v zobrazeném dni", { terminy })
            : tr("{terminy} v zobrazeném týdnu", { terminy });
      })()
    : subtitle.text;

  return (
    <div ref={korenRef} data-testid="kalendar" className={`kl${isNarrow ? " kl--uzky" : ""}`}>
      <header className="kl-hlava">
        <div className="kl-hlava__r1">
          <div className="kl-hlava__nazev">
            <h1>{tr("Kalendář")}</h1>
            <div className="kl-hlava__sub">{podnadpis}{hledat ? tr(" · hledáte „{hledat}“", { hledat }) : ""}</div>
          </div>
          <div className="kl-hlava__akce">
            {isNarrow ? (
              <Button
                variant={hledatOtevreno || hledat ? "primary" : "soft"}
                iconOnly
                className="kl-ikona"
                aria-label={tr("Hledat")}
                aria-expanded={hledatOtevreno}
                icon={<SearchIcon size={18} />}
                onClick={() => { if (hledatOtevreno) setHledat(""); setHledatOtevreno((v) => !v); }}
              />
            ) : (
              hledani
            )}
            {!isNarrow && prepinacPohledu}
            {tlacitkoFiltru}
          </div>
        </div>
        {isNarrow && hledatOtevreno && hledani}
        {isNarrow ? (
          <>
            {cipy}
            {prepinacPohledu}
            {agenda ? pas : (<>{navigaceOsy}{meritko}</>)}
          </>
        ) : agenda ? (
          <div className="kl-hlava__r2">{cipy}{pas}</div>
        ) : (
          <div className="kl-hlava__r2" style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
            {navigaceOsy}
            <span style={{ display: "flex", gap: 8, alignItems: "center" }}>
              {meritko}
              {!novyVzhled && (
                <Button size="sm" variant={osaPoDnechVolba ? "primary" : "soft"} aria-pressed={osaPoDnechVolba} onClick={prepniOsu} data-osa-po-dnech="" title={tr("Dny vedle sebe: termín přetáhnete myší na jiný den a techniky jde dát pod sebe. Vypnutím se vrátí původní časová osa.")}>{tr("Po dnech")}</Button>
              )}
              {poDnechOsa && ukazatTechniky && timelineView === "week" && (
                <Button size="sm" variant={seskupit ? "primary" : "soft"} aria-pressed={seskupit} onClick={prepniSeskupeni} title={tr("Každý technik dostane vlastní řádek")}>{tr("Seskupit podle technika")}</Button>
              )}
              {!poDnechOsa && <Button size="sm" variant={legenda ? "primary" : "soft"} iconOnly aria-label={tr("Legenda časové osy")} aria-pressed={legenda} title={tr("Co znamenají barvy a pruhy")} onClick={() => setLegenda((v) => !v)} icon={<span aria-hidden="true" style={{ fontWeight: 800 }}>?</span>} />}
            </span>
          </div>
        )}
      </header>

      <div className={`kl-telo${sOstranou ? " kl-telo--se-stranou" : ""}`}>
        {agenda ? (
          <>
            {/* Místo pod posledním řádkem: vpravo dole plave „+“ a bublina chatu
                a bez něj se poslední „Změnit termín“ nedá odscrollovat zpod nich. */}
            <div className="kl-hlavni" style={{ paddingBottom: isNarrow ? 140 : 96 }}>
              {!sOstranou && rezervacePanel("pruh")}
              {!sOstranou && <div style={{ height: rezervace.length > 0 ? 12 : 0 }} />}
              {agendaEl}
            </div>
            {sOstranou && (
              <aside className="kl-strana" aria-label={tr("Přehled")}>
                {rezervacePanel("strana")}
                {ukazatTechniky && <VytizeniTechniku items={filteredItems} now={now} technici={technici} technik={technik} onTechnik={setTechnik} />}
              </aside>
            )}
          </>
        ) : isNarrow ? (
          <div style={{ paddingBottom: 140 }}>
            {rezervacePanel("pruh")}
            <div style={{ height: rezervace.length > 0 ? 12 : 0 }} />
            {novyVzhled && timelineView !== "month"
              ? osaPoDnech
              : <OsaSeznam items={filteredItems} view={timelineView} baseDate={baseDate} now={now} onOpen={openItem} />}
          </div>
        ) : (
          <>
            {rezervacePanel("pruh")}
            <div style={{ height: rezervace.length > 0 ? 12 : 0 }} />
            {poDnechOsa ? osaPoDnech : <Timeline
              items={filteredItems}
              view={timelineView}
              baseDate={baseDate}
              now={now}
              isNarrow={isNarrow}
              hasStatusFilter={hasStatusFilter}
              legenda={legenda}
              onOpen={openItem}
            />}
          </>
        )}
      </div>

      {statusFilterOpen && (
        <FiltrPanel
          anchor={filterAnchorRef.current}
          dole={isNarrow}
          statuses={statuses.map((s) => ({ key: s.key, label: s.label, bg: s.bg, fg: s.fg, isFinal: s.isFinal }))}
          vybrane={selectedStatusKeys}
          onVybrane={setSelectedStatusKeys}
          pocty={poctyStavu}
          technici={ukazatTechniky ? technici : []}
          mojeId={mojeId}
          technik={technik}
          onTechnik={setTechnik}
          vysledek={filteredItems.filter((i) => mainView === "timeline" || isActive(i)).length}
          onClose={() => setStatusFilterOpen(false)}
        />
      )}
    </div>
  );
}

/** Šedá kostra místo „Načítání…“ – stránka pak při načtení neposkočí. */
function Kostra({ isNarrow }: { isNarrow: boolean }) {
  return (
    <div className={`kl${isNarrow ? " kl--uzky" : ""}`} aria-busy="true">
      <span style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" }}>{tr("Načítání kalendáře…")}</span>
      <div className="kl-hlava">
        <div className="kl-kostra__blok" style={{ width: 140, height: 26 }} />
        <div className="kl-kostra__blok" style={{ width: 200, height: 14 }} />
        <div style={{ display: "flex", gap: 8 }}>
          {[90, 70, 70, 110].map((w, i) => <div key={i} className="kl-kostra__blok" style={{ width: w, height: 30, borderRadius: 999 }} />)}
        </div>
      </div>
      <div className="kl-kostra">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="kl-kostra__radek">
            <div className="kl-kostra__blok" style={{ height: 36 }} />
            <div style={{ display: "grid", gap: 6 }}>
              <div className="kl-kostra__blok" style={{ height: 12, width: "40%" }} />
              <div className="kl-kostra__blok" style={{ height: 12, width: "75%" }} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function FiltrIkona() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ color: "inherit" }}>
      <path d="M3 5h18M6 12h12M10 19h4" />
    </svg>
  );
}

/** True, když je okno aspoň `px` široké. */
function useMinSirka(px: number): boolean {
  const q = `(min-width: ${px}px)`;
  const [ok, setOk] = useState(() => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(q).matches);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(q);
    const on = (e: MediaQueryListEvent) => setOk(e.matches);
    mq.addEventListener("change", on);
    setOk(mq.matches);
    return () => mq.removeEventListener("change", on);
  }, [q]);
  return ok;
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
