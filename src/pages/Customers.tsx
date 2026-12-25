import { jenPoVypadku, odebirejZmeny } from "../lib/zivyOdber";
import { srozumitelnaChyba } from "../lib/srozumitelnaChyba";
import { useObnovaPoVypadku } from "../hooks/useObnovaPoVypadku";
import { useEffect, useMemo, useState, useCallback, useDeferredValue, useRef } from "react";
import { useStrankaAktivni } from "../lib/strankaAktivni";
import { showToast } from "../components/Toast";
import { reportError } from "../lib/reportError";
import { supabase } from "../lib/supabaseClient";
import { devLog } from "../lib/devLog";
import { typedSupabase } from "../lib/typedSupabase";
import { fetchAllPages } from "../lib/fetchAllPages";
import { CustomerList, type CustomerRecord, type RadekSeznamu } from "./Customers/CustomerList";
import { CustomerDetail, MenuTecky, type TicketLite } from "./Customers/CustomerDetail";
import { ZakaznikFormular, PRAZDNY_FORMULAR, draftFromCustomer } from "./Customers/ZakaznikFormular";
import { useCustomerActions, type EditDraft } from "./Customers/hooks/useCustomerActions";
import { useIsNarrow } from "../hooks/useIsNarrow";
import { Button } from "../components/ui";
import { ImportZakazniku } from "./Customers/ImportZakazniku";
import { normalizePhone } from "../lib/phone";
import { useActiveRole } from "../hooks/useActiveRole";
import { useStatuses } from "../state/StatusesStore";
import { cenaZakazky } from "../lib/pokladna";
import { stahnoutSoubor } from "../lib/stahnoutSoubor";
import { useEntitlements } from "../hooks/useEntitlements";
import { SloucitZakazniky } from "./Customers/SloucitZakazniky";
import {
  exportUplny, jeBarvaStitku, nicKPresunu, popisPresunu, sestavCsv, seraditStitky,
  type BarvaStitku, type PresunSlouceni, type RadekExportu, type Stitek,
} from "./Customers/slouceni";
import {
  FILTRY, indexHledani, najdiDuplicity, odpovidaFiltru, pocetZakazniku, prazdnySouhrn, seradZakazniky, shodaHledani,
  smazanoOpravdu, souhrnyZakazek, type FiltrZakazniku, type RazeniZakazniku, type ZakazkaZakaznika,
} from "./Customers/zakaznici";
import "./Customers/zakaznici.css";
import { useNovyVzhled } from "../theme/useNovyVzhled";
import { PanelZaznamu, RadekSipek } from "../components/PanelZaznamu";
import { tr, trN } from "../i18n/preklad";
import { cisloText } from "../i18n/format";

type CustomersProps = {
  activeServiceId: string | null;
  openCustomerIntent: { customerId: string } | null;
  onOpenCustomerIntentConsumed: () => void;
  onOpenTicket: (ticketId: string, mode?: "panel" | "detail", returnToCustomerId?: string) => void;
  onOpenSmsChat?: (phone: string, displayName: string) => void;
  /** Jen se zapnutým modulem Faktury. */
  onOpenInvoice?: (invoiceId: string) => void;
};

type CustomerHistoryEntry = {
  id: string;
  changed_at: string;
  changed_by: string | null;
  change_type: string;
  diff: Record<string, { old: any; new: any }>;
};

const SLOUPCE_ZAKAZNIKA = "id,service_id,name,phone,email,company,ico,dic,address_street,address_city,address_zip,note,created_at,updated_at,version";
const SLOUPCE_ZAKAZKY_KARTY = "id,code,title,status,notes,device_serial,created_at,performed_repairs,discount_type,discount_value";
const KLIC_RAZENI = "jobi_zakaznici_razeni_v1";
const PRAZDNA_MNOZINA: ReadonlySet<string> = new Set();

function mapSupabaseCustomerToCustomerRecord(r: any): CustomerRecord {
  return {
    id: r.id || "",
    name: r.name || "",
    phone: r.phone || undefined,
    email: r.email || undefined,
    addressStreet: r.address_street || undefined,
    addressCity: r.address_city || undefined,
    addressZip: r.address_zip || undefined,
    company: r.company || undefined,
    ico: r.ico || undefined,
    dic: r.dic || undefined,
    info: r.note || undefined,
    ticketIds: [],
    createdAt: r.created_at || new Date().toISOString(),
    updatedAt: r.updated_at || new Date().toISOString(),
    version: typeof r.version === "number" ? r.version : undefined,
  };
}

function mapTicket(r: any): TicketLite {
  const notes = typeof r.notes === "string" ? r.notes.trim() : "";
  return {
    id: r.id || "",
    code: r.code || "",
    deviceLabel: r.title || "",
    serialOrImei: r.device_serial || undefined,
    issueShort: notes.length > 90 ? `${notes.slice(0, 90)}…` : notes,
    createdAt: r.created_at || "",
    status: r.status || "",
    cena: cenaZakazky({
      performedRepairs: Array.isArray(r.performed_repairs) ? r.performed_repairs : null,
      discountType: r.discount_type === "percentage" || r.discount_type === "amount" ? r.discount_type : null,
      discountValue: r.discount_value == null ? null : Number(r.discount_value),
    }),
  };
}

function nactiRazeni(): RazeniZakazniku {
  try {
    const v = localStorage.getItem(KLIC_RAZENI);
    if (v === "jmeno" || v === "naposledy" || v === "zakazky" || v === "nove") return v;
  } catch { /* soukromé okno */ }
  return "jmeno";
}

export default function Customers({
  activeServiceId,
  openCustomerIntent,
  onOpenCustomerIntentConsumed,
  onOpenTicket,
  onOpenSmsChat,
  onOpenInvoice,
}: CustomersProps) {
  const isNarrow = useIsNarrow();
  const { isFinal } = useStatuses();
  const [query, setQuery] = useState("");
  const dotaz = useDeferredValue(query);
  const [filtr, setFiltr] = useState<FiltrZakazniku>("vse");
  const [razeni, setRazeniState] = useState<RazeniZakazniku>(nactiRazeni);
  const setRazeni = (r: RazeniZakazniku) => {
    setRazeniState(r);
    try { localStorage.setItem(KLIC_RAZENI, r); } catch { /* nevadí */ }
  };
  const [openId, setOpenId] = useState<string | null>(null);

  const [customers, setCustomers] = useState<CustomerRecord[]>([]);
  const [zakazkyServisu, setZakazkyServisu] = useState<ZakazkaZakaznika[]>([]);
  const [customersLoading, setCustomersLoading] = useState(false);
  const [customersError, setCustomersError] = useState<string | null>(null);

  /** Úpravy, mazání, import a nový zákazník jen se správou zákazníků (stejně jako RLS update/delete). */
  const { hasCapability, isAdmin } = useActiveRole(activeServiceId);
  const smiUpravovat = hasCapability("can_manage_customers");
  /** Export CSV jen vlastník a správce – server (zakaznici_export) to hlídá taky. */
  const smiExportovat = isAdmin;
  const { has: maModul } = useEntitlements(activeServiceId);
  const [stitky, setStitky] = useState<Stitek[]>([]);
  /** Přiřazení štítků: zákazník → id štítků. */
  const [vazbyStitku, setVazbyStitku] = useState<ReadonlyMap<string, ReadonlySet<string>>>(new Map());
  const [stitekFiltr, setStitekFiltr] = useState<string | null>(null);
  const [slouceni, setSlouceni] = useState<{ zdroj: CustomerRecord | null } | null>(null);
  const [exportuji, setExportuji] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  /** Dotažení po výpadku (id servisu): už načtený seznam zůstane na obrazovce, i kdyby se nepovedlo. */
  const tiseRef = useRef<string | null>(null);
  const nactenoRef = useRef<string | null>(null);
  const nactenoVRef = useRef(0);
  useObnovaPoVypadku("zakaznici", !!customersError, () => setReloadTick((t) => t + 1));

  // Při přepnutí servisu nesmí zůstat otevřená karta ani filtr z cizího adresáře.
  useEffect(() => {
    setOpenId(null);
    setQuery("");
    setFiltr("vse");
    setStitekFiltr(null);
    setSlouceni(null);
  }, [activeServiceId]);

  // Zákazníci a jejich zakázky (úzké sloupce) – současně a po stránkách, nic se neusekne na 1 000 řádcích.
  useEffect(() => {
    if (!activeServiceId || !supabase) {
      setCustomers([]);
      setZakazkyServisu([]);
      setStitky([]);
      setVazbyStitku(new Map());
      setCustomersLoading(false);
      setCustomersError(null);
      return;
    }
    let zruseno = false;
    const tise = tiseRef.current === activeServiceId && nactenoRef.current === activeServiceId;
    tiseRef.current = null;
    if (!tise) {
      nactenoRef.current = null;
      setCustomersLoading(true);
      setCustomersError(null);
    }
    const sb = supabase;
    (async () => {
      try {
        const [{ data, error }, { data: tdata, error: terror }, stitkyOdpoved, vazbyOdpoved] = await Promise.all([
          fetchAllPages((from, to) =>
            (typedSupabase.from("customers") as any)
              .select(SLOUPCE_ZAKAZNIKA)
              .eq("service_id", activeServiceId)
              .order("created_at", { ascending: false })
              .order("id", { ascending: false })
              .range(from, to)
          ),
          // Dřív se posílal seznam všech ID zákazníků v URL (`in.(…)`): u pár tisíc
          // zákazníků prohlížeč požadavek odmítl. Úzké sloupce celého servisu jsou levnější.
          fetchAllPages<{ id: string; customer_id: string | null; title: string | null; device_serial: string | null; status: string | null; created_at: string | null }>((from, to) =>
            (sb.from("tickets") as any)
              .select("id,customer_id,title,device_serial,status,created_at")
              .eq("service_id", activeServiceId)
              .not("customer_id", "is", null)
              .is("deleted_at", null)
              .order("id", { ascending: true })
              .range(from, to)
          ),
          (sb.from("customer_tags") as any).select("id,name,color").eq("service_id", activeServiceId).limit(1000) as PromiseLike<{ data: unknown[] | null; error: unknown }>,
          fetchAllPages<{ customer_id: string; tag_id: string }>((from, to) =>
            (sb.from("customer_tag_links") as any)
              .select("customer_id,tag_id")
              .eq("service_id", activeServiceId)
              .order("customer_id", { ascending: true })
              .order("tag_id", { ascending: true })
              .range(from, to)
          ),
        ]);
        if (zruseno) return;
        if (error) throw error;
        nactenoRef.current = activeServiceId;
        nactenoVRef.current = Date.now();
        // Štítky jsou doplněk: když se nenačtou, seznam funguje dál bez nich.
        setStitky(
          stitkyOdpoved.error || !stitkyOdpoved.data
            ? []
            : (stitkyOdpoved.data as { id: string; name: string; color: string }[]).map((t) => ({ id: t.id, name: t.name, color: jeBarvaStitku(t.color) ? t.color : "seda" })),
        );
        const vazby = new Map<string, Set<string>>();
        if (!vazbyOdpoved.error) {
          for (const v of vazbyOdpoved.data) {
            const m = vazby.get(v.customer_id);
            if (m) m.add(v.tag_id);
            else vazby.set(v.customer_id, new Set([v.tag_id]));
          }
        }
        setVazbyStitku(vazby);
        setCustomers(((data as any[]) ?? []).map(mapSupabaseCustomerToCustomerRecord));
        if (terror || !tdata) {
          // Bez hlášky by to vypadalo, že nikdo žádnou zakázku nemá.
          setZakazkyServisu([]);
          reportError({
            code: "customers.tickets_failed",
            error: terror,
            userMessage: tr("Zakázky zákazníků se nepodařilo načíst, v seznamu proto chybí. Zkuste stránku obnovit."),
            source: "Customers",
          });
        } else {
          setZakazkyServisu(
            tdata
              .filter((t) => !!t.customer_id)
              .map((t) => ({ id: t.id, customerId: t.customer_id as string, title: t.title, serial: t.device_serial, status: t.status, createdAt: t.created_at })),
          );
        }
      } catch (err) {
        if (zruseno) return;
        console.error("[Customers] Error loading customers:", err);
        if (tise) return;
        setCustomersError(err instanceof Error ? srozumitelnaChyba(err.message) : tr("Neznámá chyba při načítání zákazníků"));
        setCustomers([]);
      } finally {
        if (!zruseno) setCustomersLoading(false);
      }
    })();
    return () => { zruseno = true; };
  }, [activeServiceId, reloadTick]);

  // Realtime: karta se jen přepíše. Dřív se ke každé změně tahaly zakázky zákazníka
  // samostatným dotazem – import 1 000 zákazníků = 1 000 dotazů u každého, kdo měl stránku otevřenou.
  useEffect(() => {
    if (!activeServiceId || !supabase) return;
    const topic = `customers:${activeServiceId}`;
    devLog("[RT] subscribe", topic, new Date().toISOString());
    const odhlasit = odebirejZmeny(topic, (kanal) => kanal
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "customers", filter: `service_id=eq.${activeServiceId}` },
        (payload) => {
          if (payload.eventType === "INSERT" || payload.eventType === "UPDATE") {
            const novy = mapSupabaseCustomerToCustomerRecord(payload.new);
            setCustomers((prev) => (prev.some((c) => c.id === novy.id) ? prev.map((c) => (c.id === novy.id ? novy : c)) : [novy, ...prev]));
          } else if (payload.eventType === "DELETE") {
            setCustomers((prev) => prev.filter((c) => c.id !== (payload.old as { id?: string }).id));
          }
        }
      ), jenPoVypadku(() => { tiseRef.current = activeServiceId; setReloadTick((n) => n + 1); }));
    return () => {
      devLog("[RT] unsubscribe", topic, new Date().toISOString());
      odhlasit();
    };
  }, [activeServiceId]);

  // ── Odvozené údaje ───────────────────────────────────────────────────
  const souhrny = useMemo(() => souhrnyZakazek(zakazkyServisu, isFinal), [zakazkyServisu, isFinal]);
  const souhrn = useCallback((id: string) => souhrny.get(id) ?? prazdnySouhrn(), [souhrny]);
  const indexy = useMemo(() => new Map(customers.map((c) => [c.id, indexHledani(c, souhrn(c.id))])), [customers, souhrn]);
  const duplicity = useMemo(() => najdiDuplicity(customers), [customers]);

  /** Výsledek hledání (bez filtru) – z něj se počítají čísla na čipech. */
  const nalezeni = useMemo(() => {
    const vysledek: RadekSeznamu[] = [];
    for (const c of customers) {
      if (stitekFiltr && !vazbyStitku.get(c.id)?.has(stitekFiltr)) continue;
      const idx = indexy.get(c.id);
      if (!idx) continue;
      const shoda = shodaHledani(c, idx, souhrn(c.id), dotaz);
      if (shoda) vysledek.push({ zakaznik: c, duvod: shoda.duvod });
    }
    return vysledek;
  }, [customers, indexy, souhrn, dotaz, stitekFiltr, vazbyStitku]);

  const poctyFiltru = useMemo(() => {
    const p = Object.fromEntries(FILTRY.map((f) => [f.id, 0])) as Record<FiltrZakazniku, number>;
    for (const r of nalezeni) for (const f of FILTRY) if (odpovidaFiltru(r.zakaznik, f.id, souhrn(r.zakaznik.id), duplicity)) p[f.id] += 1;
    return p;
  }, [nalezeni, souhrn, duplicity]);

  const radky = useMemo(() => {
    const vybrani = nalezeni.filter((r) => odpovidaFiltru(r.zakaznik, filtr, souhrn(r.zakaznik.id), duplicity));
    const duvody = new Map(vybrani.map((r) => [r.zakaznik.id, r.duvod]));
    return seradZakazniky(vybrani.map((r) => r.zakaznik), razeni, souhrn).map((c) => ({ zakaznik: c, duvod: duvody.get(c.id) ?? null }));
  }, [nalezeni, filtr, razeni, souhrn, duplicity]);

  const selectedCustomer = useMemo(() => customers.find((c) => c.id === openId) ?? null, [customers, openId]);
  const duplicityVybraneho = useMemo(
    () => (openId ? (duplicity.get(openId) ?? []).map((id) => customers.find((c) => c.id === id)).filter((c): c is CustomerRecord => !!c) : []),
    [openId, duplicity, customers],
  );
  const otevreneCelkem = useMemo(() => customers.filter((c) => souhrn(c.id).otevrene > 0).length, [customers, souhrn]);

  // ── Karta: zakázky (s cenou) a historie ────────────────────────────
  const [customerTickets, setCustomerTickets] = useState<TicketLite[]>([]);
  const [customerTicketsLoading, setCustomerTicketsLoading] = useState(false);
  const [customerTicketsChyba, setCustomerTicketsChyba] = useState(false);
  const [customerHistory, setCustomerHistory] = useState<CustomerHistoryEntry[]>([]);
  const [customerHistoryLoading, setCustomerHistoryLoading] = useState(false);
  const [ticketsTick, setTicketsTick] = useState(0);
  /** Čí zakázky jsou na kartě – opakované načtení téhož zákazníka neproblikne. */
  const zakazkyKohoRef = useRef<string | null>(null);

  /* Stránka zůstává na pozadí a zakázky realtime nemá: po dokončení zakázky
     otevřené z karty by karta po návratu dál ukazovala starý stav. */
  const strankaAktivni = useStrankaAktivni();
  const bylaAktivni = useRef(strankaAktivni);
  useEffect(() => {
    const navrat = strankaAktivni && !bylaAktivni.current;
    bylaAktivni.current = strankaAktivni;
    if (!navrat) return;
    setTicketsTick((t) => t + 1);
    // Celý adresář je větší dotaz – potichu a nejvýš jednou za minutu.
    if (activeServiceId && nactenoRef.current === activeServiceId && Date.now() - nactenoVRef.current > 60_000) {
      tiseRef.current = activeServiceId;
      setReloadTick((t) => t + 1);
    }
  }, [strankaAktivni, activeServiceId]);

  useEffect(() => {
    if (!openId || !activeServiceId || !supabase) {
      zakazkyKohoRef.current = null;
      setCustomerTickets([]);
      setCustomerTicketsLoading(false);
      return;
    }
    let zruseno = false;
    setCustomerTicketsLoading(zakazkyKohoRef.current !== openId);
    void (supabase.from("tickets") as any)
      .select(SLOUPCE_ZAKAZKY_KARTY)
      .eq("service_id", activeServiceId)
      .eq("customer_id", openId)
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .then(({ data, error }: { data: any[] | null; error: unknown }) => {
        if (zruseno) return;
        if (error) console.error("[Customers] Error loading customer tickets:", error);
        const nactene = error || !data ? [] : data.map(mapTicket);
        zakazkyKohoRef.current = error ? null : openId;
        setCustomerTickets(nactene);
        // Počty v seznamu (otevřené, poslední) ať sedí s kartou.
        if (!error) {
          setZakazkyServisu((prev) => [
            ...prev.filter((z) => z.customerId !== openId),
            ...nactene.map((t) => ({ id: t.id, customerId: openId, title: t.deviceLabel, serial: t.serialOrImei ?? null, status: t.status, createdAt: t.createdAt })),
          ]);
        }
        setCustomerTicketsChyba(!!error);
        setCustomerTicketsLoading(false);
      });
    return () => { zruseno = true; };
  }, [openId, activeServiceId, ticketsTick]);

  const nactiHistorii = useCallback(async (id: string) => {
    if (!activeServiceId || !supabase) return [];
    const { data, error } = await (supabase.from("customer_history") as any)
      .select("id,changed_at,changed_by,change_type,diff")
      .eq("customer_id", id)
      .eq("service_id", activeServiceId)
      .order("changed_at", { ascending: false });
    if (error) {
      console.error("[Customers] Error loading customer history:", error);
      return [];
    }
    return (data ?? []) as CustomerHistoryEntry[];
  }, [activeServiceId]);

  useEffect(() => {
    if (!openId) {
      setCustomerHistory([]);
      return;
    }
    let zruseno = false;
    setCustomerHistoryLoading(true);
    void nactiHistorii(openId).then((h) => {
      if (zruseno) return;
      setCustomerHistory(h);
      setCustomerHistoryLoading(false);
    });
    return () => { zruseno = true; };
  }, [openId, nactiHistorii]);

  // Zakázka změnila zákazníka (detail zakázky) → obnovit kartu i souhrny seznamu.
  useEffect(() => {
    const onRefresh = (e: Event) => {
      const { customerId, oldCustomerId } = (e as CustomEvent).detail || {};
      if (openId && (openId === customerId || openId === oldCustomerId)) setTicketsTick((t) => t + 1);
      setReloadTick((t) => t + 1);
    };
    window.addEventListener("jobsheet:customer-tickets-refresh", onRefresh);
    return () => window.removeEventListener("jobsheet:customer-tickets-refresh", onRefresh);
  }, [openId]);

  const otevrit = useCallback((id: string | null) => {
    setOpenId(id);
    // Na telefonu je karta samostatná obrazovka – začíná nahoře, ne tam, kde byl seznam posunutý.
    if (id && isNarrow) {
      requestAnimationFrame(() => document.querySelector('[data-tour="page-customers"]')?.scrollIntoView({ block: "start" }));
    }
  }, [isNarrow]);

  // Odkaz „otevřít zákazníka“ odjinud (zakázka, SMS).
  useEffect(() => {
    if (!openCustomerIntent?.customerId) return;
    if (customers.some((c) => c.id === openCustomerIntent.customerId)) {
      otevrit(openCustomerIntent.customerId);
      onOpenCustomerIntentConsumed();
    }
  }, [openCustomerIntent, customers, onOpenCustomerIntentConsumed, otevrit]);

  // ── Ukládání, zakládání, mazání ──────────────────────────────────────
  const handleSaveCustomer = useCallback((updated: CustomerRecord, finalId: string) => {
    setCustomers((prev) => (prev.some((c) => c.id === updated.id) ? prev.map((c) => (c.id === updated.id ? updated : c)) : [updated, ...prev]));
    if (finalId !== updated.id) setOpenId(finalId);
  }, []);

  const [formular, setFormular] = useState<null | "upravit" | "novy">(null);
  const [kolize, setKolize] = useState<{ id: string; name: string } | null>(null);
  const { saveEdit, createCustomer, isSaving } = useCustomerActions({ activeServiceId, onSave: handleSaveCustomer, onKolize: setKolize });
  const vychoziFormulare = useMemo<EditDraft>(
    () => (formular === "upravit" && selectedCustomer ? draftFromCustomer(selectedCustomer) : PRAZDNY_FORMULAR),
    // Jen při otevření okna – změna karty přes realtime nesmí podstrčit jiná výchozí data.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [formular],
  );

  /** Stav karty, na jehož souběžnou změnu už jsme upozornili – druhé uložení projde. */
  const upozornenoNaKolizi = useRef<string | null>(null);
  const upravovanyIdRef = useRef<string | null>(null);
  const ulozFormular = async (d: EditDraft): Promise<boolean> => {
    setKolize(null);
    if (formular === "novy") {
      const id = await createCustomer(d);
      if (!id) return false;
      setFormular(null);
      otevrit(id);
      return true;
    }
    /* Formulář patří zákazníkovi, u kterého se otevřel. Přes ⌘K nebo chat jde
       pod otevřeným oknem přejít na jiného a úprava se pak zapsala k němu. */
    const upravovany = customers.find((c) => c.id === upravovanyIdRef.current);
    if (!upravovany) {
      showToast(tr("Zákazník nenalezen"), "error");
      return false;
    }
    /* Karta na obrazovce se mění živě, formulář drží stav z otevření. Když kolega
       mezitím přepsal totéž pole, verze už by sedla a jeho text by zmizel. */
    const ted = draftFromCustomer(upravovany);
    const otisk = JSON.stringify(ted);
    const kolize = (Object.keys(d) as (keyof EditDraft)[]).some((k) => d[k] !== vychoziFormulare[k] && ted[k] !== vychoziFormulare[k] && ted[k] !== d[k]);
    if (kolize && upozornenoNaKolizi.current !== otisk) {
      upozornenoNaKolizi.current = otisk;
      showToast(tr("Zákazníka mezitím upravil někdo jiný. Vaše rozepsané údaje jsem nechal v okně – zkontrolujte je a uložte znovu."), "error");
      return false;
    }
    const ok = await saveEdit(upravovany, d, vychoziFormulare);
    if (!ok) return false;
    setFormular(null);
    // Historie patří ke kartě na obrazovce; když je tam mezitím jiný zákazník, svou si načetl sám.
    if (openId === upravovany.id) setCustomerHistory(await nactiHistorii(upravovany.id));
    return true;
  };

  const handleDeleteCustomer = useCallback(async (customerId: string) => {
    if (!activeServiceId || !supabase) return;
    try {
      // .select("id"): bez práva RLS mazání tiše odmítne (200 a prázdné pole). Bez
      // kontroly to aplikace hlásila jako „Zákazník smazán“ a kartu schovala.
      const { data, error } = await (supabase.from("customers") as any)
        .delete()
        .eq("id", customerId)
        .eq("service_id", activeServiceId)
        .select("id");
      if (error) throw error;
      if (!smazanoOpravdu(data)) {
        showToast(tr("Zákazník se nesmazal – nemáte oprávnění „Správa zákazníků“, nebo už neexistuje."), "error");
        throw new Error("customer_not_deleted");
      }
      showToast(tr("Zákazník smazán"), "success");
      setCustomers((prev) => prev.filter((c) => c.id !== customerId));
      setZakazkyServisu((prev) => prev.filter((z) => z.customerId !== customerId));
      if (openId === customerId) setOpenId(null);
    } catch (err) {
      if (err instanceof Error && err.message === "customer_not_deleted") throw err;
      const zprava = err instanceof Error ? err.message : tr("Neznámá chyba");
      reportError({
        code: "customers.error_message_failed",
        error: err,
        userMessage: tr("Chyba při mazání zákazníka: {chyba}", { chyba: zprava }),
        source: "Customers.errorMessage",
      });
      throw err;
    }
  }, [activeServiceId, openId]);

  // ── Štítky ───────────────────────────────────────────────────────────
  useEffect(() => {
    if (stitekFiltr && !stitky.some((s) => s.id === stitekFiltr)) setStitekFiltr(null);
  }, [stitky, stitekFiltr]);
  const stitkyPodleId = useMemo(() => new Map(stitky.map((s) => [s.id, s])), [stitky]);
  const stitkyZakaznika = useCallback(
    (id: string): Stitek[] => seraditStitky([...(vazbyStitku.get(id) ?? [])].map((t) => stitkyPodleId.get(t)).filter((s): s is Stitek => !!s)),
    [vazbyStitku, stitkyPodleId],
  );

  const prepnoutStitek = useCallback(async (customerId: string, tagId: string, prirazeno: boolean) => {
    if (!activeServiceId || !supabase) return;
    const { data, error } = prirazeno
      ? await (supabase.from("customer_tag_links") as any)
          .upsert({ customer_id: customerId, tag_id: tagId, service_id: activeServiceId }, { onConflict: "customer_id,tag_id", ignoreDuplicates: true })
          .select("tag_id")
      : await (supabase.from("customer_tag_links") as any)
          .delete()
          .eq("customer_id", customerId)
          .eq("tag_id", tagId)
          .eq("service_id", activeServiceId)
          .select("tag_id");
    // Bez práva RLS zápis tiše odmítne (prázdné pole) – nehlásit úspěch.
    if (error || (!prirazeno && !smazanoOpravdu(data))) {
      showToast(prirazeno ? tr("Štítek se nepodařilo přiřadit.") : tr("Štítek se nepodařilo odebrat."), "error");
      return;
    }
    setVazbyStitku((prev) => {
      const nove = new Map(prev);
      const m = new Set(nove.get(customerId) ?? []);
      if (prirazeno) m.add(tagId);
      else m.delete(tagId);
      nove.set(customerId, m);
      return nove;
    });
  }, [activeServiceId]);

  const zalozitStitek = useCallback(async (nazev: string, barva: BarvaStitku): Promise<Stitek | null> => {
    if (!activeServiceId || !supabase) return null;
    const { data, error } = await (supabase.from("customer_tags") as any)
      .insert({ service_id: activeServiceId, name: nazev, color: barva })
      .select("id,name,color")
      .single();
    if (error || !data) {
      showToast(
        (error as { code?: string } | null)?.code === "23505" ? tr("Štítek „{nazev}“ už existuje.", { nazev }) : tr("Štítek se nepodařilo založit."),
        "error",
      );
      return null;
    }
    const s: Stitek = { id: data.id, name: data.name, color: jeBarvaStitku(data.color) ? data.color : "seda" };
    setStitky((prev) => [...prev, s]);
    return s;
  }, [activeServiceId]);

  // ── Sloučení ─────────────────────────────────────────────────────────
  const poSlouceni = useCallback(async (cilId: string, presun: PresunSlouceni | null) => {
    setSlouceni(null);
    showToast(
      presun && !nicKPresunu(presun, maModul("invoices")) ? tr("Sloučeno. Přešlo: {co}.", { co: popisPresunu(presun, maModul("invoices")) }) : tr("Zákazníci sloučeni."),
      "success",
    );
    setReloadTick((t) => t + 1);
    setTicketsTick((t) => t + 1);
    setOpenId(cilId);
    setCustomerHistory(await nactiHistorii(cilId));
  }, [maModul, nactiHistorii]);

  // ── Export CSV ───────────────────────────────────────────────────────
  const exportovat = useCallback(async () => {
    if (!activeServiceId || !supabase || exportuji) return;
    setExportuji(true);
    try {
      const sb = supabase;
      const { data, error } = await fetchAllPages<RadekExportu>((from, to) =>
        (sb.rpc as any)("zakaznici_export", { p_service: activeServiceId }).range(from, to)
      );
      if (error) {
        const zprava = (error as { message?: string }).message ?? "";
        const chybiPravo = zprava.includes("vlastník nebo správce"); // bez-prekladu: hláška z databáze

        showToast(chybiPravo ? tr("Export smí jen vlastník nebo správce servisu.") : tr("Export se nepodařil. Zkuste to znovu."), "error");
        return;
      }
      // Méně řádků, než server napočítal = něco se cestou ztratilo. Neúplný soubor nestahovat.
      if (!exportUplny(data)) {
        showToast(tr("Export se nenačetl celý. Zkuste to znovu."), "error");
        return;
      }
      stahnoutSoubor(sestavCsv(data), `zakaznici-${new Date().toISOString().slice(0, 10)}.csv`, "text/csv;charset=utf-8");
      showToast(tr("Exportováno: {pocet}", { pocet: pocetZakazniku(data.length) }), "success");
    } finally {
      setExportuji(false);
    }
  }, [activeServiceId, exportuji]);

  const novaZakazka = () => window.dispatchEvent(new CustomEvent("jobsheet:request-new-order", { detail: {} }));
  const doTelefonu = () =>
    window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "settings", subsection: "communication_kontakty" } }));

  const naKarte = isNarrow && !!selectedCustomer;

  /*
   * Nový vzhled na počítači: karta zákazníka vyjede v panelu zprava, seznam má
   * plnou šířku a dá se v něm dál klikat (klik na jiný řádek panel přepne).
   * Starý vzhled a telefon zůstávají, jak byly.
   */
  const novyVzhled = useNovyVzhled();
  const vPanelu = novyVzhled && !isNarrow;
  const poradi = useMemo(() => radky.map((r) => r.zakaznik.id), [radky]);
  const dialogOtevreny = formular !== null || slouceni !== null || importOpen;

  return (
    <div className="zk-stranka">
      {!naKarte && (
        <div className="zk-hlavicka">
          <div style={{ marginRight: "auto", minWidth: 0 }}>
            <h1 className="zk-nadpis">{tr("Zákazníci")}</h1>
            {customers.length > 0 && (
              <div className="zk-podnadpis">
                {pocetZakazniku(customers.length)}
                {otevreneCelkem > 0 && tr(" · {pocet} s otevřenou zakázkou", { pocet: cisloText(otevreneCelkem) })}
              </div>
            )}
          </div>
          <div className="zk-akce">
            {!isNarrow && (
              <Button variant="ghost" size="sm" title={tr("Zákazníci v Kontaktech telefonu – aktualizují se sami")} onClick={doTelefonu}>
                {tr("Do telefonu")}
              </Button>
            )}
            {!isNarrow && smiExportovat && customers.length > 0 && (
              <Button size="sm" variant="ghost" data-export-zakazniku disabled={exportuji} onClick={() => void exportovat()} title={tr("Všichni zákazníci do souboru CSV (Excel)")}>
                {exportuji ? tr("Exportuji…") : tr("Export CSV")}
              </Button>
            )}
            {!isNarrow && smiUpravovat && (
              <Button data-tour="customers-import" size="sm" onClick={() => setImportOpen(true)} title={tr("Nahrát zákazníky z Excelu nebo CSV (třeba export z jiného programu)")}>
                {tr("Import ze souboru")}
              </Button>
            )}
            {smiUpravovat && (
              <Button variant="primary" size="sm" data-novy-zakaznik onClick={() => { setKolize(null); setFormular("novy"); }}>
                {tr("+ Zákazník")}
              </Button>
            )}
            {isNarrow && (
              <MenuTecky popis={tr("Další akce se zákazníky")}>
                {(zavrit) => (
                  <>
                    {smiUpravovat && (
                      <button type="button" data-tour="customers-import" className="zk-menu__polozka" role="menuitem" onClick={() => { zavrit(); setImportOpen(true); }}>
                        {tr("Import ze souboru")}
                      </button>
                    )}
                    {smiExportovat && customers.length > 0 && (
                      <button type="button" data-export-zakazniku className="zk-menu__polozka" role="menuitem" disabled={exportuji} onClick={() => { zavrit(); void exportovat(); }}>
                        {tr("Export CSV")}
                      </button>
                    )}
                    <button type="button" className="zk-menu__polozka" role="menuitem" onClick={() => { zavrit(); doTelefonu(); }}>
                      {tr("Zákazníci do telefonu")}
                    </button>
                  </>
                )}
              </MenuTecky>
            )}
          </div>
        </div>
      )}

      <ImportZakazniku
        open={importOpen}
        onClose={() => setImportOpen(false)}
        activeServiceId={activeServiceId}
        existujiciTelefony={new Set(customers.map((c) => normalizePhone(c.phone)).filter((p): p is string => !!p))}
        onHotovo={(v) => {
          setReloadTick((t) => t + 1);
          showToast(v.novych > 0 ? trN(v.novych, "Založen {n} zákazník", "Založeni {n} zákazníci", "Založeno {n} zákazníků") : tr("Žádný nový zákazník"), v.chyb > 0 ? "error" : "success");
        }}
      />

      {/*
        Na telefonu se dva sloupce nevejdou: buď seznam, nebo karta přes celou
        obrazovku (s „‹ Zákazníci“ a lepivým pruhem akcí).
      */}
      <div data-tour="customers-content" className={`zk-rozlozeni${vPanelu ? " zk-rozlozeni--panel" : ""}`}>
        {!naKarte && (
          <CustomerList
            radky={radky}
            selectedCustomerId={openId}
            onSelect={(id) => otevrit(id)}
            loading={customersLoading}
            error={customersError}
            onRetry={() => setReloadTick((t) => t + 1)}
            celkem={customers.length}
            dotaz={query}
            onDotaz={setQuery}
            filtr={filtr}
            onFiltr={setFiltr}
            poctyFiltru={poctyFiltru}
            razeni={razeni}
            onRazeni={setRazeni}
            souhrn={souhrn}
            duplicity={duplicity}
            stitky={stitky}
            stitkyZakaznika={stitkyZakaznika}
            stitekFiltr={stitekFiltr}
            onStitekFiltr={setStitekFiltr}
            onNovaZakazka={novaZakazka}
            onImport={smiUpravovat ? () => setImportOpen(true) : undefined}
          />
        )}

        {(() => {
          const karta = (
            <CustomerDetail
              customer={selectedCustomer}
              souhrn={openId ? souhrn(openId) : prazdnySouhrn()}
              duplicity={duplicityVybraneho}
              prazdnyAdresar={customers.length === 0 && !customersLoading && !customersError}
              tickets={customerTickets}
              ticketsLoading={customerTicketsLoading}
              ticketsChyba={customerTicketsChyba}
              onZakazkyZnovu={() => setTicketsTick((t) => t + 1)}
              customerHistory={customerHistory}
              customerHistoryLoading={customerHistoryLoading}
              activeServiceId={activeServiceId}
              smiUpravovat={smiUpravovat}
              isNarrow={isNarrow}
              onZpet={() => setOpenId(null)}
              onUpravit={() => { upravovanyIdRef.current = openId; setKolize(null); setFormular("upravit"); }}
              onOtevritZakaznika={otevrit}
              onOpenTicket={onOpenTicket}
              onOpenSmsChat={onOpenSmsChat}
              onOpenInvoice={onOpenInvoice}
              onSave={handleSaveCustomer}
              onDelete={handleDeleteCustomer}
              stitky={stitky}
              prirazeneStitky={openId ? vazbyStitku.get(openId) ?? PRAZDNA_MNOZINA : PRAZDNA_MNOZINA}
              onPrepnoutStitek={(tagId, prirazeno) => (openId ? prepnoutStitek(openId, tagId, prirazeno) : Promise.resolve())}
              onZalozitStitek={zalozitStitek}
              onSloucit={smiUpravovat ? (zdroj) => setSlouceni({ zdroj }) : undefined}
            />
          );
          if (vPanelu) {
            return selectedCustomer && openId ? (
              <PanelZaznamu nazev={tr("Karta zákazníka")} ceho={tr("zákazník")} poradi={poradi} otevreny={openId} onOtevrit={otevrit} onZavrit={() => setOpenId(null)} blokovano={dialogOtevreny}>
                {karta}
              </PanelZaznamu>
            ) : null;
          }
          /* Původní vzhled: karta zůstává ve sloupci vedle seznamu, šipky jsou nad ní. */
          return !isNarrow || selectedCustomer ? (
            <div style={{ minWidth: 0 }}>
              {!isNarrow && selectedCustomer && openId && <RadekSipek ceho={tr("zákazník")} poradi={poradi} otevreny={openId} onOtevrit={otevrit} />}
              {karta}
            </div>
          ) : null;
        })()}
      </div>

      <SloucitZakazniky
        open={slouceni !== null && !!selectedCustomer}
        activeServiceId={activeServiceId}
        cil={selectedCustomer}
        zdroj={slouceni?.zdroj ?? null}
        kandidati={customers}
        navrhy={duplicityVybraneho}
        sFakturami={maModul("invoices")}
        onZavrit={() => setSlouceni(null)}
        onHotovo={(cilId, presun) => void poSlouceni(cilId, presun)}
      />

      <ZakaznikFormular
        open={formular !== null}
        rezim={formular ?? "upravit"}
        vychozi={vychoziFormulare}
        ukladam={isSaving}
        onUlozit={ulozFormular}
        onZavrit={() => { setFormular(null); setKolize(null); }}
        kolize={kolize}
        onOtevritKolizi={(id) => { setFormular(null); setKolize(null); otevrit(id); }}
      />
    </div>
  );
}
