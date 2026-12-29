import { zeptejSe } from "../lib/potvrzeni";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useIsNarrow } from "../hooks/useIsNarrow";
import { useStatuses } from "../state/StatusesStore";
import { useServiceVat } from "../hooks/useServiceVat";
import { TicketComments, type TicketCardData } from "../components/tickets";
import { showToast, skryjHlasku } from "../components/Toast";
import { reportError } from "../lib/reportError";
import { claimDocumentData } from "../lib/documentData";
import type { NavKey } from "../layout/Sidebar";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { formularZmenen } from "../lib/formularZmeny";
import { StornoDialog } from "../components/orders/StornoDialog";
import { shrnutiKontroly } from "../lib/kontrolniSeznamy";
import { dnesDatum, doplnKdo, nevracenaZapujcka, type ZapujckaData } from "../lib/zapujcka";
import { rozpoznejRoleStavu } from "../lib/dnes";
import { supabase } from "../lib/supabaseClient";
import { devLog } from "../lib/devLog";
import { ulozNaPozdeji, jeTrvalaChyba, primyZapis } from "../lib/frontaZapisu";
import { usePodepsaneFotky } from "../hooks/usePodepsaneFotky";
import { normalizePhone } from "../lib/phone";
import { STORAGE_KEYS } from "../constants/storageKeys";
import { zmenyReklamace } from "./Orders/zmenyReklamace";
import { procNejdeOtevrit } from "./Orders/neotevrenaZakazka";
import { ensureCustomerIdForTicketSnapshot, useOrderActions } from "./Orders/hooks/useOrderActions";
import { moznaJinyZakaznik, SLOUPCE_KARTY, telefonProKartu, upravyProJinehoZakaznika, type KartaZakaznika } from "../lib/jinyZakaznik";
import { useStatusActionsMap, runStatusChangeAutomations, runTicketCreatedAutomations } from "./Orders/hooks/useAutomations";
import { type WarrantyClaimRow, useWarrantyClaims } from "./Orders/hooks/useWarrantyClaims";
import { NovaReklamacePanel } from "./Orders/NovaReklamacePanel";
import { useNovaReklamaceKoncept } from "./Orders/hooks/useNovaReklamaceKoncept";
import { META_PREVEDENO, STAV_PREVEDENO, jePrijataZakazka, lzePrevestNaZakazku, reklamaceNaZakazku } from "../lib/reklamacePrijem";
import { getHandoffOptions } from "../lib/handoffOptions";
import { useAuth } from "../auth/AuthProvider";
import { useUserProfile } from "../hooks/useUserProfile";
import { isWeb } from "../lib/platform";
import { useFoceniNaTelefonu } from "../hooks/useFoceniNaTelefonu";
import { useClenoveServisu } from "../hooks/useClenoveServisu";
import { useB2bZakaznici } from "./Orders/hooks/useB2bZakaznici";
import { MOZNOSTI_PEVNE, NIC, normalizujDostupneFiltry } from "./Orders/dalsiFiltry";
import { useDilNaCeste } from "./Orders/hooks/useDilNaCeste";
import { SLOUPCE_DETAILU } from "../lib/sloupceZakazky";
import { nastavStavRezervace } from "../lib/rezervace";
import { navrhPuvodniZakazky, odesliWebhookyHned, prevedObjednavku, type WebObjednavka } from "../lib/objednavky";
import { podrzZmenyBehemDotazu, sloucZakazkuZDb, zapisZakazkyBezi } from "../lib/slouceniZakazky";
import { drzeneKlice, poleZFormulare, sloucSRozepsanym, type PoleZakazky } from "../lib/editaceZamek";
import { sjetNaKartu } from "../components/orders/PostupZakazky";
import { useSbaleno } from "../components/orders/SbalitelnaSekce";
import { dniBezZmenyJinde, stitekUmisteni, umisteniZakazky, type Zasilka } from "../lib/zasilky";
import { dniVeStavu } from "../lib/dniVeStavu";
import { useBranches, filterByBranch } from "../context/BranchContext";
import { companyDataForBranch, getCachedBranch, setTicketBranch, type Branch } from "../lib/branches";
import { companyDataForFirma, nastavFirmuZakazky, useFirmy, zajistiFirmuDokladu } from "../lib/firmy";
import { nactiVydaneDoklady, textJineFirmy, zamekFirmy } from "../lib/vydaneDoklady";
import { firmaZakazkyPodlePravidel, nahledFirmy, usePravidlaFirem } from "../lib/firmyPravidla";
import { BranchPickerDialog } from "../components/orders/BranchPickerDialog";
import {
  reserveForRepair,
  releaseReservations,
  consumeTicketReservations,
  loadTicketReservations,
  jenUuid,
  type TicketReservation,
  type ReserveShortage,
} from "../lib/purchaseOrders";
import { useActiveRole } from "../hooks/useActiveRole";
import { registerShortcut } from "../lib/keyboardShortcuts";
import { safeLoadCompanyData } from "../lib/companyData";
import { zarukaZNastaveniProTisk } from "../lib/zarukaProTisk";
import { useTicketViewers, useTicketViewersMap, setPresenceTicket } from "../lib/presence";
import {
  nactiKonfiguraciProTisk,
  dokladyReklamaceProStav,
} from "../lib/documentHelpers";

import {
  type UIConfig,
  type OrdersProps,
  type TicketEx,
} from "./Orders/typy";
import { safeLoadUIConfig } from "./Orders/uiConfig";
import {
  safeSaveDraft,
  defaultDraft,
  defaultDeviceRow,
  isDraftDirty,
} from "./Orders/koncept";
import { mapSupabaseTicketToTicketEx } from "./Orders/mapovani";
import { parseClaimResolutionItems } from "./Orders/reklamaceZakroky";
import { nactiZakrokyReklamace, useZakrokyReklamace, zakrokyDoSloupce } from "./Orders/hooks/useZakrokyReklamace";
import {
  type DocMode,
  runWebDocument,
  runDesktopDocument,
  printTicket,
  printZapujcku,
  printWarranty,
  printDiagnosticProtocol,
  exportDiagnosticProtocolToPDF,
} from "./Orders/tiskZakazky";
import { baseFieldTextArea, card } from "./Orders/styly";
import { SmsPanel } from "./Orders/SmsPanel";
import { HistorieZakazkyModal } from "./Orders/HistorieZakazkyModal";
import { HistorieReklamaceModal } from "./Orders/HistorieReklamaceModal";
import { CaptureQrModal } from "./Orders/CaptureQrModal";
import { FotoLightbox } from "./Orders/FotoLightbox";
import { RychlyTiskNabidka } from "./Orders/RychlyTiskNabidka";
import { useHistorieZakazky } from "./Orders/hooks/useHistorieZakazky";
import { useHistorieReklamace } from "./Orders/hooks/useHistorieReklamace";
import { useKonfiguraceDokumentu } from "./Orders/hooks/useKonfiguraceDokumentu";
import { useNastaveniServisu } from "./Orders/hooks/useNastaveniServisu";
import { useNacitaniZakazek } from "./Orders/hooks/useNacitaniZakazek";
import { useRealtimeZakazek } from "./Orders/hooks/useRealtimeZakazek";
import { useSmsDostupnost } from "./Orders/hooks/useSmsDostupnost";
import { useSmsNeprecteneDetailu } from "./Orders/hooks/useSmsNeprecteneDetailu";
import { useSmsNeprecteneSeznamu } from "./Orders/hooks/useSmsNeprecteneSeznamu";
import { useFotkyZakazky } from "./Orders/hooks/useFotkyZakazky";
import { useRozdelano, useRozdelanyFormular } from "../lib/rozdelano";
import { useEvidenceZapisu } from "./Orders/hooks/useEvidenceZapisu";
import { useKomentare } from "./Orders/hooks/useKomentare";
import { useZapisyZakazky } from "./Orders/hooks/useZapisyZakazky";
import { useEditaceZakazky, nactiAutoraZmen, type AutorKonfliktu } from "./Orders/hooks/useEditaceZakazky";
import { KonfliktUpravyDialog, KolegaUpravujeDialog } from "./Orders/KonfliktUpravyDialog";
import { useNovaZakazkaKoncept } from "./Orders/hooks/useNovaZakazkaKoncept";
import { useKatalogASklad } from "./Orders/hooks/useKatalogASklad";
import { useFiltrSeznamu } from "./Orders/hooks/useFiltrSeznamu";
import { useFakturyZakazek } from "./Orders/hooks/useFakturyZakazek";
import { useAutomatickaFaktura } from "./Orders/hooks/useAutomatickaFaktura";
import { useOdkudCestuji } from "./Orders/hooks/useOdkudCestuji";
import { usePrednacteniDetailu } from "./Orders/hooks/usePrednacteniDetailu";
import { stitekFaktury } from "../lib/fakturyZakazek";
import { SeznamZakazek } from "./Orders/SeznamZakazek";
import { NovaZakazkaPanel } from "./Orders/NovaZakazkaPanel";
import { DetailZakazky } from "./Orders/DetailZakazky";
import { sousedniZaznam } from "../lib/sousedniZaznam";
import { DetailHlavicka } from "./Orders/DetailHlavicka";
import { DetailReklamace } from "./Orders/DetailReklamace";
import { DetailPrehled } from "./Orders/DetailPrehled";
import { VCastiDetailu } from "./Orders/castDetailu";
import { UpravaZakazky } from "./Orders/UpravaZakazky";
import { DetailDalsiKarty } from "./Orders/DetailDalsiKarty";
import { DetailOpravy } from "./Orders/DetailOpravy";
import { DetailDiagnostika } from "./Orders/DetailDiagnostika";
import { PrichoziObjednavky } from "./Orders/PrichoziObjednavky";
import { kdyOdmenyProText } from "../lib/odmeny";
import { useRezimStrankovani } from "../hooks/useRezimStrankovani";
import { nactiStranku, hraniceTerminu, type RadekStranky } from "./Orders/serverovySeznam";
import { tr, trD } from "../i18n/preklad";
import { kcText } from "../i18n/format";
import { Tr } from "../i18n/Tr";

export { safeLoadCompanyData } from "../lib/companyData";
export { safeLoadDocumentsConfig } from "../lib/documentHelpers";
// Veřejné exporty, které používá App.tsx, Calendar, Statistics, lib/documentData a testy – zůstávají tady.
export type { TicketEx } from "./Orders/typy";
export { mapSupabaseTicketToTicketEx } from "./Orders/mapovani";

/** Stálá prázdná reference (useOrderActions má seznam v závislostech). */
const PRAZDNE_ZAKAZKY: TicketEx[] = [];


/** Sbalené sekce v detailu zakázky – stav se pamatuje na zařízení. */
const DETAIL_PORTAL_OPEN_KEY = "jobsheet_detail_portal_open_v1";
const DETAIL_DIAGNOSTIKA_OPEN_KEY = "jobsheet_detail_diagnostika_open_v1";
/** Nastavení automatického tisku; když se nenačte, obsluha se dozví, že má doklad zkontrolovat. */
async function konfiguraceTisku(serviceId: string | null) {
  const { config, chyba } = await nactiKonfiguraciProTisk(serviceId);
  if (chyba) showToast(tr("Nepodařilo se zjistit, jestli se má doklad vytisknout sám. Zkontrolujte tiskárnu a případně ho vytiskněte ručně."), "error");
  return config;
}

export default function Orders({
  activeServiceId,
  serviceName = null,
  newOrderPrefill,
  onNewOrderPrefillConsumed,
  openTicketIntent,
  onOpenTicketIntentConsumed,
  smsPanelTicketIdRef,
  openClaimIntent,
  onOpenClaimIntentConsumed,
  onOpenCustomer,
  pokladna = null,
  onReturnToPage,
  onCreateInvoice,
  onOpenInvoice,
  closeDetailWhen,
  smsEnabled = false,
}: OrdersProps) {
  const isNarrow = useIsNarrow();
  const naTelefonu = useFoceniNaTelefonu();
  const { statuses, loading: statusesLoading, error: statusesError, getByKey: getByKeyServisu, isFinal: isFinalServisu, fallbackKey } = useStatuses();
  /* Reklamace převedená na zakázku má systémový koncový stav, který mezi
     stavy servisu není (ty jsou sdílené se zakázkami) – viz lib/reklamacePrijem. */
  const getByKey = useCallback((key: string) => (key === STAV_PREVEDENO ? META_PREVEDENO : getByKeyServisu(key)), [getByKeyServisu]);
  const isFinal = useCallback((key: string) => key === STAV_PREVEDENO || isFinalServisu(key), [isFinalServisu]);
  /** Stavy „připraveno k převzetí“ – u nich se hlásí nevrácené náhradní zařízení. */
  const stavyKPrevzeti = useMemo(
    () => rozpoznejRoleStavu(statuses.map((s) => ({ key: s.key, label: s.label, isFinal: s.isFinal }))).kPrevzeti,
    [statuses],
  );
  /* Zápůjčky zakázek připravených k převzetí. Seznam sloupec loaner nečte
     (sada sloupců je svázaná se serverovým seznamem), proto jeden malý dotaz
     navíc – jen na zakázky v těchto stavech, které zápůjčku mají. */
  const [zapujckyPripravenych, setZapujckyPripravenych] = useState<Record<string, ZapujckaData>>({});
  /** Náhradní zařízení, které má zákazník vrátit – jen u zakázky připravené k převzetí. */
  const zapujckaKVraceni = useCallback(
    (ticketId: string, status: string | null | undefined, loaner: unknown) =>
      status && stavyKPrevzeti.has(status) ? nevracenaZapujcka(loaner !== undefined ? loaner : zapujckyPripravenych[ticketId]) : null,
    [stavyKPrevzeti, zapujckyPripravenych],
  );
  const dph = useServiceVat(activeServiceId);
  const { session } = useAuth();
  const mojeId = session?.user?.id ?? null;
  const { profile: userProfile } = useUserProfile();
  const { hasCapability, isAdmin } = useActiveRole(activeServiceId);
  const canPrintExport = hasCapability("can_print_export");

  const [uiCfg, setUiCfg] = useState<UIConfig>(() => safeLoadUIConfig());
  const { rozpracovaneZapisyOpravRef, odlozeneZapisyOpravRef, neulozeneOpravyRef, evidenceZapisu, odlozenaKontrolaRef, odlozenaDiagnostikaRef, odlozenaSlevaRef } = useEvidenceZapisu();

  // Refs for race condition protection
  const activeServiceIdRef = useRef<string | null>(activeServiceId);
  
  // Keep activeServiceIdRef in sync
  useEffect(() => {
    activeServiceIdRef.current = activeServiceId;
  }, [activeServiceId]);
  
  useKonfiguraceDokumentu(activeServiceId, activeServiceIdRef);

  const {
    ordersShowClaimsInList,
    hodinovaSazba,
    zaokrouhleniPrace,
    kontrolniSeznamy,
    nahradniZarizeni,
    casNaOpraveZapnuto,
    pridelovaniTechnika,
    prednastaveneSlevy,
    pravidlaOdmen,
    kdyOdmen,
    skryteSekce,
    zasilkyZapnuty,
    nastaveniZasilek,
    nastaveniDniVeStavu,
    chatZapnuty,
    typyZarizeni,
    moznostiZarizeni,
  } = useNastaveniServisu(activeServiceId);
  /** Kdy se odměna připíše – věta u „Nabídnuto navíc“ v příjmu (neplatný stav = po vydání, jako server). */
  const kdyOdmenText = useMemo(() => kdyOdmenyProText(kdyOdmen, getByKeyServisu), [kdyOdmen, getByKeyServisu]);

  /* Serverové stránkování (Orders/serverovySeznam.ts): „vypnuto“ = seznam
     jako dřív, „stin“ = jako dřív + porovnání se serverem, „zapnuto“ =
     stránka a počty ze serveru, celý seznam se nestahuje. */
  const rezimStrankovaniZnamy = useRezimStrankovani(activeServiceId);
  /** Dokud není režim známý, chová se seznam jako dřív (jen zbytek seznamu počká). */
  const rezimStrankovani = rezimStrankovaniZnamy ?? "vypnuto";
  const serverSeznamRef = useRef(false);
  serverSeznamRef.current = rezimStrankovani === "zapnuto";

  const {
    cloudTickets,
    setCloudTickets,
    cloudTicketsRef,
    ticketIds,
    ticketsLoading,
    ticketsPartial,
    ticketsError,
    cloudClaims,
    setCloudClaims,
    claimsLoading,
    claimsError,
    refetchClaims,
  } = useNacitaniZakazek(activeServiceId, rezimStrankovaniZnamy === null ? null : rezimStrankovaniZnamy !== "zapnuto");

  const {
    commentAuthorProfiles,
    nactiKomentare,
    otevreneKomentareRef,
    commentDraftByTicket,
    commentsFor,
    addComment,
    zahoditKoncept,
    editComment,
    togglePin,
    handleCommentDraftChange,
  } = useKomentare({ activeServiceId, session, userProfile });
  /** Zakázka, jejíž detail se zavírá s neodeslaným komentářem (dialog Odeslat / Zahodit). */
  const [neodeslanyKomentar, setNeodeslanyKomentar] = useState<string | null>(null);
  /** Rozhodnuto v dialogu – další zavření už se na komentář neptá. */
  const zavritBezKomentareRef = useRef(false);
  /* Šipky další/předchozí v okně zakázky (nový vzhled): zavření projde všemi
     pojistkami handleCloseDetail a na konci místo zavření otevře tuhle zakázku. */
  const prejitNaRef = useRef<string | null>(null);
  const handleCloseDetailRef = useRef<() => Promise<void>>(async () => {});
  const [poradiVSeznamu, setPoradiVSeznamu] = useState<string[]>([]);
  const { updateClaimStatus, updateClaim, deleteClaim, oznacPrevedeni, prekopirujKomentare } = useWarrantyClaims(activeServiceId);

  // State declarations (moved up to fix dependency order)
  const [detailId, setDetailId] = useState<string | null>(null);
  const [detailClaimId, setDetailClaimId] = useState<string | null>(null);
  /** Provedené zákroky v detailu reklamace – ukládají se samy (useZakrokyReklamace). */
  const {
    koncept: claimResolutionDraft,
    zmenZakroky,
    ulozHned: ulozZakrokyHned,
    neulozeno: zakrokyNeulozene,
  } = useZakrokyReklamace({ detailClaimId, cloudClaims, setCloudClaims, updateClaim, nactiZakroky: nactiZakrokyReklamace });
  const ticketViewers = useTicketViewers(activeServiceId, detailId, session?.user?.id ?? null);
  const viewersByTicket = useTicketViewersMap(activeServiceId, session?.user?.id ?? null);
  // Kolegům se ukáže, že tuhle zakázku máme otevřenou.
  useEffect(() => {
    setPresenceTicket(detailId);
    return () => setPresenceTicket(null);
  }, [detailId]);

  // Rezervace dílů otevřené zakázky (řádek „Díly: …“ pod provedenými opravami).
  // Klíčované id zakázky, aby pozdní odpověď nepřepsala data jiné zakázky.
  const [ticketReservations, setTicketReservations] = useState<{ ticketId: string | null; rows: TicketReservation[] }>({ ticketId: null, rows: [] });
  const refreshTicketReservations = useCallback(async (ticketId: string) => {
    const rows = await loadTicketReservations(ticketId);
    if (!rows) return;
    // Volá se po vlastní akci na otevřené zakázce; render si stejně hlídá shodu ticketId.
    setTicketReservations({ ticketId, rows });
  }, []);
  useEffect(() => {
    if (!detailId) return;
    let cancelled = false;
    void loadTicketReservations(detailId).then((rows) => {
      if (cancelled || !rows) return;
      setTicketReservations({ ticketId: detailId, rows });
    });
    return () => {
      cancelled = true;
    };
  }, [detailId]);

  /** Jedno upozornění na díly, které po rezervaci nejsou skladem. Není to chyba – zakázka jde dál. */
  const toastReserveShortages = useCallback((shortages: ReserveShortage[]) => {
    if (shortages.length === 0) return;
    const text = shortages
      .map((s) => tr("Díl „{name}“ není skladem (rezervováno {reservedTotal}, skladem {stock})", { name: s.name, reservedTotal: s.reservedTotal, stock: s.stock }))
      .join("; ");
    showToast(text, "info");
  }, []);

  /** Zarezervuje díly jedné opravy na zakázce; tiché, když RPC na serveru není. */
  const reserveEntryProducts = useCallback(
    async (ticketId: string, entryId: string, productIds: string[] | undefined) => {
      const ids = jenUuid(productIds);
      if (ids.length === 0) return null;
      const res = await reserveForRepair(ticketId, entryId, ids);
      if (res && res.reserved > 0) void refreshTicketReservations(ticketId);
      return res;
    },
    [refreshTicketReservations]
  );
  const [isEditing, setIsEditing] = useState(false);
  /* „Upravuje kolega“: kdo má tenhle detail otevřený a kdo ho upravuje
     (vlastní presence kanál na zakázku, viz useEditaceZakazky). */
  const { ostatni: kolegoveVDetailu } = useEditaceZakazky({
    ticketId: detailId,
    userId: mojeId,
    jmeno: userProfile?.nickname?.trim() || session?.user?.email?.split("@")[0] || "Kolega",
    upravuje: isEditing,
  });
  const [diagnosticPhotosUploading, setDiagnosticPhotosUploading] = useState(false);
  const [captureQRItems, setCaptureQRItems] = useState<Array<{ deviceLabel: string; url: string }> | null>(null);
  const [captureQRLoading, setCaptureQRLoading] = useState(false);
  const newOrderPhotosBeforeInputRef = useRef<HTMLInputElement>(null);
  const draftCaptureTokenRef = useRef<string | null>(null);
  const [draftCapturePreviewUrls, setDraftCapturePreviewUrls] = useState<string[]>([]);
  const [draftCaptureLiveCount, setDraftCaptureLiveCount] = useState(0);
  const [photoLightbox, setPhotoLightbox] = useState<{ urls: string[]; index: number; ticketCode?: string } | null>(null);
  /* Zvětšenou fotku podepisujeme zvlášť: lightbox drží pole URL zkopírované
     v okamžiku kliknutí, takže by se v něm jinak podpis nikdy neobnovil. */
  const fotkyLightboxu = usePodepsaneFotky(supabase, photoLightbox?.urls ?? null);

  /* Escape nad zvětšenou fotkou zavírá jen ji – obstarává to hlavní
     Escape handler níž (capture), který ji má jako první v pořadí. */

  /**
   * Při odchodu na jinou stránku zavřít všechno, co Orders vykresluje portálem.
   *
   * App drží Orders namountované a jen skryté (App.tsx: display: none podle
   * activePage). Potomci uvnitř se skryjí s ním, ale co jde přes createPortal
   * do document.body, tomu skrytí unikne a zůstane viset nad další stránkou.
   * Ověřeno: detail → Historie → Sklad, i tisková nabídka na řádku seznamu.
   *
   * Modaly vykreslené vevnitř se schovají samy a rozepsaná data v nich
   * zůstanou – ty tu proto schválně nejsou. Okno Nová reklamace zavírá
   * vlastní efekt u useNovaReklamaceKoncept (koncept zůstává v localStorage).
   */
  useEffect(() => {
    if (closeDetailWhen) {
      setDetailId(null);
      setDetailClaimId(null);
      setTicketHistoryModalOpen(false);
      setClaimHistoryModalOpen(false);
      setOpenQuickPrintTicket(null);
      setQuickPrintDropdownRect(null);
      setCaptureQRItems(null);
      setPhotoLightbox(null);
      setKonfliktUpravy(null);
      setDotazKolegaUpravuje(null);
    }
  }, [closeDetailWhen]);

  // Cloud mode only: show only cloud tickets
  const { activeBranchId, isMulti: hasBranches, branches, branchById, branchForNew } = useBranches();
  /* Další firmy (IČO) servisu – výběr u zakázky a doklady na firmu zakázky. */
  const { firmy } = useFirmy(activeServiceId);
  const nazevHlavniFirmy = safeLoadCompanyData().name;
  /* Pravidla přiřazení firmy (Nastavení → Firmy). Rozhoduje server; tady jen náhled při příjmu. */
  const pravidlaFirem = usePravidlaFirem(firmy.length > 0 ? activeServiceId : null);
  const pravidlaFiremZapnuta = pravidlaFirem.nastaveni?.zapnuto === true;
  const [moveBranchOpen, setMoveBranchOpen] = useState(false);
  const tickets = useMemo(() => filterByBranch(cloudTickets, activeBranchId), [cloudTickets, activeBranchId]);
  /** Které zakázky jsou teď připravené k převzetí – při změně se zápůjčky načtou znovu. */
  const pripraveneKlic = useMemo(
    () => cloudTickets.filter((t) => stavyKPrevzeti.has(String((t.status as any) ?? ""))).map((t) => t.id).sort().join(","),
    [cloudTickets, stavyKPrevzeti],
  );
  useEffect(() => {
    if (!supabase || !activeServiceId || stavyKPrevzeti.size === 0) {
      setZapujckyPripravenych({});
      return;
    }
    let zruseno = false;
    (supabase.from("tickets") as any)
      .select("id,loaner")
      .eq("service_id", activeServiceId)
      .in("status", [...stavyKPrevzeti])
      .not("loaner", "is", null)
      .is("deleted_at", null)
      .then(({ data, error }: { data: { id: string; loaner: ZapujckaData }[] | null; error: unknown }) => {
        if (zruseno || error || !data) return;
        setZapujckyPripravenych(Object.fromEntries(data.map((r) => [r.id, r.loaner])));
      });
    return () => { zruseno = true; };
  }, [activeServiceId, pripraveneKlic, stavyKPrevzeti]);

  /* Zákaznický portál a Diagnostika v detailu jsou výchozím stavem sbalené –
     při běžné práci se nečtou a odsouvaly opravy a stav o obrazovku níž. */
  const [detailPortalOpen, prepnoutDetailPortal, setDetailPortalOpen] = useSbaleno(DETAIL_PORTAL_OPEN_KEY, false);
  const [detailDiagnostikaOpen, prepnoutDetailDiagnostiku, setDetailDiagnostikaOpen] = useSbaleno(DETAIL_DIAGNOSTIKA_OPEN_KEY, false);
  /** Skok z „Postupu zakázky“ na sbalenou sekci ji nejdřív rozbalí, jinak by se sjelo na prázdnou hlavičku. */
  const sjetNaSbalenouKartu = (id: "detail-portal" | "detail-diagnostika") => {
    if (id === "detail-portal") setDetailPortalOpen(true);
    else setDetailDiagnostikaOpen(true);
    window.setTimeout(() => sjetNaKartu(id), 0);
  };
  /**
   * Co se při přepnutí stavu stane automaticky (tisk podle nastavení
   * dokumentů, pravidla automatizací) – ukazuje se v nabídce stavů.
   * Obnovuje se při otevření detailu a každých 5 minut.
   */
  const statusLabelForHint = useCallback((key: string) => getByKey(key)?.label ?? key, [getByKey]);
  const { statusActionsMap, hasRulesFor: hasAutomationRulesFor } = useStatusActionsMap(activeServiceId, detailId, statusLabelForHint);

  const [editedTicket, setEditedTicket] = useState<Partial<TicketEx>>({});
  const [returnToPage, setReturnToPage] = useState<NavKey | null>(null);
  const [matchedCustomerEdit, setMatchedCustomerEdit] = useState<{
    id: string;
    name: string;
    phone?: string;
    email?: string;
    company?: string;
  } | null>(null);
  const returnToCustomerIdRef = useRef<string | undefined>(undefined);
  const originalTicketRef = useRef<TicketEx | null>(null);
  const lastDetailIdRef = useRef<string | null>(null);
  const ticketsLoadHasRunRef = useRef(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const openNewOrderRef = useRef<() => void>(() => {});
  /** Aktuální stav detailu pro `enabled` u zkratek (čte se při stisku, ne při registraci). */
  const detailIdRef = useRef<string | null>(null);
  const isEditingRef = useRef(false);
  const startEditingRef = useRef<() => void>(() => {});
  const saveTicketChangesRef = useRef<() => Promise<boolean>>(async () => false);

  // Dirty tracking for diagnostic text, photos, and performed repairs
  const [dirtyFlags, setDirtyFlags] = useState({
    diagnosticText: false,
    diagnosticPhotos: false,
    performedRepairs: false,
  });
  /** Pro sloučení zakázky načtené po konfliktu (čte se mimo render). */
  const dirtyFlagsRef = useRef(dirtyFlags);
  dirtyFlagsRef.current = dirtyFlags;

  /* Serverový seznam se po změně zakázek (realtime, dotažení po výpadku,
     změna reklamací) načte znovu – změny se slijí do jednoho dotazu. */
  const [verzeSeznamu, setVerzeSeznamu] = useState(0);
  const casovacVerzeRef = useRef<number | null>(null);
  const zmenaSeznamu = useCallback(() => {
    if (!serverSeznamRef.current) return;
    if (casovacVerzeRef.current !== null) window.clearTimeout(casovacVerzeRef.current);
    casovacVerzeRef.current = window.setTimeout(() => {
      casovacVerzeRef.current = null;
      setVerzeSeznamu((v) => v + 1);
    }, 300);
  }, []);
  useEffect(() => () => {
    if (casovacVerzeRef.current !== null) window.clearTimeout(casovacVerzeRef.current);
  }, []);
  useEffect(() => {
    zmenaSeznamu();
  }, [cloudClaims, zmenaSeznamu]);

  /** Řádky ze serveru do paměti: jen ty, které tam ještě nejsou (známé drží realtime a detail). */
  const doplnZakazky = useCallback(
    (polozky: RadekStranky[]) => {
      if (!serverSeznamRef.current || !activeServiceId) return;
      const nove = polozky.filter((p) => p.typ === "ticket");
      if (nove.length === 0) return;
      setCloudTickets((prev) => {
        const zname = new Set(prev.map((t) => t.id));
        const pridat = nove.filter((p) => !zname.has(p.id)).map((p) => mapSupabaseTicketToTicketEx({ ...p.radek, service_id: activeServiceId }));
        return pridat.length === 0 ? prev : [...prev, ...pridat];
      });
    },
    [activeServiceId, setCloudTickets],
  );

  /**
   * Hledání mimo načtenou stránku (stejné zařízení, původní zakázka
   * reklamace, návrh z objednávky): při serverovém stránkování se odpovídající
   * zakázky dotáhnou do paměti, odkud je čtou dosavadní funkce. Jinak nic.
   */
  const dotahniZakazky = useCallback(
    async (hledani: string): Promise<void> => {
      const q = hledani.trim();
      if (!serverSeznamRef.current || !activeServiceId || !supabase || q.length < 3) return;
      try {
        const s = await nactiStranku(supabase, {
          serviceId: activeServiceId,
          pobockaId: null,
          skupina: "all",
          stav: null,
          hledani: q,
          znameStavy: [...statuses.map((x) => x.key), STAV_PREVEDENO],
          nahradniStav: fallbackKey ?? "received",
          finalniStavy: [],
          stavyKPrevzeti: [],
          mojeId: null,
          filtrPresunu: false,
          hraniceTerminu: hraniceTerminu(new Date()),
          sReklamacemi: false,
          podskupinaReklamaci: "all",
        }, 0, 100);
        doplnZakazky(s.polozky);
      } catch (e) {
        console.warn("[Orders] dotažení zakázek pro hledání selhalo", e);
      }
    },
    [activeServiceId, statuses, fallbackKey, doplnZakazky],
  );

  useRealtimeZakazek({
    poZmene: zmenaSeznamu,
    activeServiceId,
    isEditing,
    detailId,
    setCloudTickets,
    evidenceZapisu,
    cloudTicketsRef,
    ticketsLoading,
    rozepsaneVDetailu: () => dirtyFlagsRef.current,
  });

  /**
   * Souběžná úprava (src/lib/editaceZamek.ts): zakázka, jak byla při
   * kliknutí na Upravit – s ní se před uložením porovná řádek z databáze.
   */
  const zakladUpravyRef = useRef<TicketEx | null>(null);
  /** Čím se formulář Upravit naplnil – proti tomu se pozná, jestli v něm něco je změněné. */
  const formularZakazkyRef = useRef<Record<string, unknown> | null>(null);
  const formularReklamaceRef = useRef<Record<string, unknown> | null>(null);
  /** updated_at z odpovědí na naše uložení – takový řádek není cizí změna. */
  const naseZapisyRef = useRef<Set<string>>(new Set());
  /** Uložení narazilo na změnu od kolegy – čeká na volbu v dialogu. */
  const [konfliktUpravy, setKonfliktUpravy] = useState<{
    zDb: TicketEx;
    zmeny: PoleZakazky[];
    prepise: PoleZakazky[];
    autor: AutorKonfliktu | null;
  } | null>(null);
  /** Kliknutí na Upravit, když už upravuje kolega – čeká na potvrzení (id zakázky). */
  const [dotazKolegaUpravuje, setDotazKolegaUpravuje] = useState<{ ticketId: string; jmeno: string; od: string } | null>(null);

  /** Otázky při stornu: na kterou zakázku a do jakého stavu se čeká na odpověď. */
  const [stornoDotaz, setStornoDotaz] = useState<{ ticketId: string; next: string } | null>(null);
  const [openQuickPrintTicket, setOpenQuickPrintTicket] = useState<TicketEx | null>(null);
  /** Jen pro přepínání tlačítka na kartě – ať se kvůli němu nepřekresluje celý seznam. */
  const openQuickPrintTicketRef = useRef<TicketEx | null>(null);
  openQuickPrintTicketRef.current = openQuickPrintTicket;
  const [quickPrintDropdownRect, setQuickPrintDropdownRect] = useState<{ top: number; left: number; right: number; height: number } | null>(null);

  // Delete ticket dialog states
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleteTicketId, setDeleteTicketId] = useState<string | null>(null);
  const [ticketHistoryModalOpen, setTicketHistoryModalOpen] = useState(false);
  /** Reklamace čekající na potvrzení převodu na zakázku („Není to reklamace“). */
  const [prevodReklamace, setPrevodReklamace] = useState<WarrantyClaimRow | null>(null);
  /** Zásilky otevřené zakázky (dodá karta Kde je zakázka) – pro kroky v Postupu zakázky. */
  const [historieZasilek, setHistorieZasilek] = useState<{ ticketId: string; zasilky: Zasilka[] } | null>(null);
  const clenove = useClenoveServisu(activeServiceId, pridelovaniTechnika);
  const [isEditingClaim, setIsEditingClaim] = useState(false);
  const [editedClaim, setEditedClaim] = useState<Partial<WarrantyClaimRow>>({});
  const [claimHistoryModalOpen, setClaimHistoryModalOpen] = useState(false);
  const [deleteClaimDialogOpen, setDeleteClaimDialogOpen] = useState(false);
  const [deleteClaimId, setDeleteClaimId] = useState<string | null>(null);
  const [smsPanelOpen, setSmsPanelOpen] = useState(false);

  const smsActivatedForService = useSmsDostupnost(activeServiceId);
  /** Číslo i modul zároveň – jen tak se SMS smí kdekoli objevit. */
  const smsAvailable = smsActivatedForService && smsEnabled;

  // Sync ref for SMS notifications: when SMS panel is open for a ticket, don't show OS notification for that ticket
  useEffect(() => {
    if (smsPanelTicketIdRef) {
      smsPanelTicketIdRef.current = smsPanelOpen && detailId ? detailId : null;
    }
    return () => {
      if (smsPanelTicketIdRef) smsPanelTicketIdRef.current = null;
    };
  }, [smsPanelOpen, detailId, smsPanelTicketIdRef]);

  const [smsUnreadCount, setSmsUnreadCount] = useSmsNeprecteneDetailu(detailId, activeServiceId);

  const { ticketHistoryEntries, ticketHistoryLoading, ticketHistoryError, ticketHistoryExpandedId, setTicketHistoryExpandedId } = useHistorieZakazky(ticketHistoryModalOpen, detailId, activeServiceId);
  const { claimHistoryEntries, claimHistoryLoading, claimHistoryError } = useHistorieReklamace(claimHistoryModalOpen, detailClaimId, activeServiceId);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEYS.UI_SETTINGS) setUiCfg(safeLoadUIConfig());
    };
    window.addEventListener("storage", onStorage);

    const onUiUpdated = () => setUiCfg(safeLoadUIConfig());
    window.addEventListener("jobsheet:ui-updated" as any, onUiUpdated);

    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("jobsheet:ui-updated" as any, onUiUpdated);
    };
  }, []);

  useLayoutEffect(() => {
    if (!openQuickPrintTicket) {
      setQuickPrintDropdownRect(null);
      return;
    }
    const el = document.querySelector(`[data-quick-print-trigger-id="${openQuickPrintTicket.id}"]`);
    if (el) {
      const rect = el.getBoundingClientRect();
      setQuickPrintDropdownRect({ top: rect.bottom, left: rect.left, right: rect.right, height: rect.height });
    } else {
      setQuickPrintDropdownRect(null);
    }
  }, [openQuickPrintTicket]);

  useEffect(() => {
    if (!openQuickPrintTicket) return;
    const handleClick = (e: MouseEvent) => {
      const el = e.target as Element;
      if (el?.closest?.("[data-quick-print-menu]") || el?.closest?.("[data-quick-print-trigger]")) return;
      setOpenQuickPrintTicket(null);
    };
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [openQuickPrintTicket]);

  // When navigating from Customers (click on ticket): open that ticket's detail once tickets are loaded.
  // Don't consume intent until we've opened the detail or confirmed the ticket isn't in the list (after load).
  // On first mount tickets is [] and ticketsLoading is false (initial state), so we must not consume until
  // we have either found the ticket or load has completed (ticketsLoadHasRunRef set when ticketsLoading was true).
  useEffect(() => {
    if (ticketsLoading) ticketsLoadHasRunRef.current = true;
  }, [ticketsLoading]);

  /** Intent, pro který se právě dotahuje zakázka mimo stránku (serverové stránkování). */
  /** Zakázky, jejichž poslední dotažení skončilo výpadkem (ne tím, že neexistují). */
  const vypadekDotazeniRef = useRef<Set<string>>(new Set());
  const ohlasNeotevrenou = (id: string, nalezena: TicketEx | null) => {
    const pobocka = nalezena?.branchId ? branchById(nalezena.branchId)?.name ?? null : null;
    const h = procNejdeOtevrit({ vypadek: vypadekDotazeniRef.current.has(id), nalezena: !!nalezena, pobocka });
    showToast(h.text, h.druh);
  };
  const intentDotahujeRef = useRef<typeof openTicketIntent>(null);
  /** Má otevřený detail neuložené úpravy a odkaz vede jinam? Plní se níž u úprav. */
  const neulozeneUpravyBraniRef = useRef<(cil: { ticketId?: string; claimId?: string }) => boolean>(() => false);
  /** zajistiPlnouZakazku je definovaná níž (potřebuje evidenci zápisů). */
  const zajistiPlnouZakazkuRef = useRef<((id: string) => Promise<TicketEx | null>) | null>(null);

  useEffect(() => {
    /* Bez intentu se rozdělané dotažení NEruší: Zákazníci (skrytá, ale
       připojená stránka) spotřebují každý intent hned v témže vykreslení
       (Customers.tsx), takže by se zakázka mimo stránku nikdy neotevřela.
       Ruší ho jen nový odkaz (níž) nebo změna servisu. */
    if (!openTicketIntent) return;

    const { ticketId, mode, returnToPage: returnPage, returnToCustomerId, openSmsPanel } = openTicketIntent;
    if (neulozeneUpravyBraniRef.current({ ticketId })) {
      showToast(tr("Máte neuložené změny. Uložte nebo zrušte úpravy."), "error");
      onOpenTicketIntentConsumed();
      return;
    }
    const exists = tickets.some((t) => t.id === ticketId);

    if (exists) {
      intentDotahujeRef.current = null;
      if ((mode ?? "detail") === "detail") {
        setDetailId(ticketId);
        setReturnToPage(returnPage || null);
        returnToCustomerIdRef.current = returnToCustomerId;
        if (openSmsPanel) setSmsPanelOpen(true);
      } else {
        setDetailId(null);
        setReturnToPage(null);
        returnToCustomerIdRef.current = undefined;
      }
      onOpenTicketIntentConsumed();
    } else {
      if (intentDotahujeRef.current === openTicketIntent) return;
      setDetailId(null);
      setReturnToPage(null);
      returnToCustomerIdRef.current = undefined;
      // Consume when load has finished: either we have data, or we've seen loading complete (ref set when ticketsLoading was true).
      // `ticketsPartial` je tu podstatné: seznam se od 6. 9. 2026 vykresluje už
      // po první stovce zakázek, takže bez téhle podmínky by odkaz na starší
      // zakázku hlásil „nebyla nalezena“, přestože se zrovna dotahuje.
      if (!ticketsLoading && !ticketsPartial && (tickets.length > 0 || ticketsLoadHasRunRef.current)) {
        /* Serverové stránkování: v paměti je jen stránka (+ dotažené), takže
           zakázka ze Zákazníků, Faktur, Kalendáře… tu být nemusí. Dotáhne se
           (zajistiPlnouZakazku ji přidá do paměti) a pak se otevře. Intent se
           do té doby nespotřebuje; nový odkaz nebo jiný servis dotažení zahodí. */
        const dotahni = zajistiPlnouZakazkuRef.current;
        if (serverSeznamRef.current && (mode ?? "detail") === "detail" && dotahni) {
          const intent = openTicketIntent;
          intentDotahujeRef.current = intent;
          void dotahni(ticketId)
            .catch(() => null)
            .then((plna) => {
              // Nahrazeno jiným odkazem nebo změněn servis.
              if (intentDotahujeRef.current !== intent) return;
              intentDotahujeRef.current = null;
              // Stejné pravidlo jako seznam (`tickets`): zakázka jiné pobočky se neotevře.
              if (plna && filterByBranch([plna], activeBranchId).length > 0) {
                setDetailId(ticketId);
                setReturnToPage(returnPage || null);
                returnToCustomerIdRef.current = returnToCustomerId;
                if (openSmsPanel) setSmsPanelOpen(true);
              } else {
                // Server nic nevrátil (smazaná, cizí servis, RLS), spojení vypadlo, nebo je z jiné pobočky.
                ohlasNeotevrenou(ticketId, plna);
              }
              onOpenTicketIntentConsumed();
            });
          return;
        }
        // Odkaz z faktury nebo zákazníka na zakázku, která už není (smazaná,
        // jiná pobočka) – bez hlášky by kliknutí vypadalo, že nic neudělalo.
        if ((mode ?? "detail") === "detail") ohlasNeotevrenou(ticketId, cloudTicketsRef.current.find((t) => t.id === ticketId) ?? null);
        onOpenTicketIntentConsumed();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openTicketIntent, tickets, ticketsLoading, ticketsPartial]);

  // Změna servisu: rozdělané dotažení pro odkaz už neplatí. Jen při skutečné
  // změně – při připojení stránky by to zahodilo dotažení, které efekt výš
  // právě spustil.
  const servisIntentuRef = useRef(activeServiceId);
  useEffect(() => {
    if (servisIntentuRef.current === activeServiceId) return;
    servisIntentuRef.current = activeServiceId;
    intentDotahujeRef.current = null;
  }, [activeServiceId]);

  useEffect(() => {
    if (!openClaimIntent || !onOpenClaimIntentConsumed) return;
    const { claimId, returnToPage: returnPage } = openClaimIntent;
    if (neulozeneUpravyBraniRef.current({ claimId })) {
      showToast(tr("Máte neuložené změny. Uložte nebo zrušte úpravy."), "error");
      onOpenClaimIntentConsumed();
      return;
    }
    const exists = cloudClaims.some((c) => c.id === claimId);
    // Zakázky otevřené poprvé reklamace teprve načítají – bez čekání se odkaz potichu ztratil.
    if (!exists && claimsLoading) return;
    if (exists) {
      setDetailClaimId(claimId);
      setDetailId(null);
      setReturnToPage(returnPage ?? null);
    } else {
      showToast(tr("Reklamaci se nepodařilo otevřít. Obnovte stránku a zkuste to znovu."), "error");
    }
    onOpenClaimIntentConsumed();
  }, [openClaimIntent, cloudClaims, claimsLoading, onOpenClaimIntentConsumed]);

  /* Zakázka → faktura pro „Přejít na fakturu“ a štítek v seznamu. Čte se
     z invoice_tickets, takže platí i pro souhrnnou fakturu za víc zakázek;
     záloha dál přes invoices.ticket_id (viz lib/fakturyZakazek). */
  const fakturyZapnute = !!(onCreateInvoice || onOpenInvoice);
  // Automatická faktura při změně stavu (server); tady jen šťouchnutí a výsledek.
  const autoFaktura = useAutomatickaFaktura(activeServiceId, fakturyZapnute, detailId);
  const fakturaByTicketId = useFakturyZakazek(activeServiceId, fakturyZapnute, !closeDetailWhen, autoFaktura.obnova);
  const odkudCestuji = useOdkudCestuji(activeServiceId, zasilkyZapnuty && hasBranches);
  const invoiceIdByTicketId = useMemo(() => {
    const m: Record<string, string> = {};
    for (const [ticketId, f] of Object.entries(fakturaByTicketId)) m[ticketId] = f.id;
    return m;
  }, [fakturaByTicketId]);

  const {
    devicesData,
    inventoryData,
    skladProdukty,
    rezervovanoCelkem,
    objednanoProZakazku,
    refreshObjednanoProZakazku,
    modelsWithHierarchy,
    repairsForDeviceLabel,
  } = useKatalogASklad(activeServiceId, detailId);
  const {
    isNewOpen,
    setIsNewOpen,
    newDraft,
    setNewDraft,
    submitAttempted,
    setSubmitAttempted,
    matchedCustomer,
    setMatchedCustomer,
    customerMatchDecision,
    setCustomerMatchDecision,
    lastLookupPhoneNormRef,
    phoneLookupDebounceTimerRef,
    newOrderMoreOpen,
    setNewOrderMoreOpen,
    newOrderDeviceMoreOpen,
    setNewOrderDeviceMoreOpen,
    newOrderCustomerMoreOpen,
    setNewOrderCustomerMoreOpen,
    expandedDeviceIdx,
    setExpandedDeviceIdx,
    catalogShowAll,
    setCatalogShowAll,
    createTicketRef,
    newOrderBodyRef,
    searchCustomers,
    applyCustomerMatch,
    lookupCustomer,
    togglePlannedRepair,
    dalsiOprava,
    setDalsiOprava,
    addManualPlannedRepair,
    nastavPlannedNabidnuto,
    removePlannedRepair,
    openNewOrder,
    errors,
    canCreate,
    showError,
    showDeviceError,
    createBlockedReason,
    focusFirstInvalidField,
    closeNewOrder,
    discardNewOrder,
    closeCaptureQrModal,
  } = useNovaZakazkaKoncept({
    activeServiceId,
    newOrderPrefill,
    onNewOrderPrefillConsumed,
    devicesData,
    session,
    mojeId,
    customerPhoneRequired: uiCfg.orders.customerPhoneRequired,
    draftCaptureTokenRef,
    setDraftCapturePreviewUrls,
    setDraftCaptureLiveCount,
    captureQRItems,
    setCaptureQRItems,
    typyZarizeni,
  });
  /**
   * Reklamace po záruce → placená oprava: příjem předvyplněný zákazníkem
   * a zařízením původní zakázky (z okna Vytvořit reklamaci).
   */
  const zalozitPlacenouOpravu = async (t: TicketEx): Promise<boolean> => {
    if (isDraftDirty(newDraft) && !await zeptejSe(tr("Máte rozepsanou novou zakázku. Nahradit ji údaji ze zakázky {code}?", { code: t.code ?? "" }))) return false;
    setNewDraft((prev) => ({
      ...defaultDraft(),
      branchId: prev.branchId,
      customerId: t.customerId,
      customerName: t.customerName ?? "",
      customerPhone: t.customerPhone ?? "",
      customerEmail: t.customerEmail ?? "",
      addressStreet: t.customerAddressStreet ?? "",
      addressCity: t.customerAddressCity ?? "",
      addressZip: t.customerAddressZip ?? "",
      company: t.customerCompany ?? "",
      ico: t.customerIco ?? "",
      customerInfo: t.customerInfo ?? "",
      devices: [{
        ...defaultDeviceRow(),
        deviceLabel: t.deviceLabel ?? "",
        serialOrImei: t.serialOrImei ?? "",
        devicePasscode: t.devicePasscode ?? "",
        // bez-prekladu: poznámka se ukládá k zakázce
        deviceNote: t.code ? `Placená oprava po záruce – navazuje na zakázku ${t.code}` : "Placená oprava po záruce",
      }],
    }));
    openNewOrder();
    return true;
  };

  // Lookup customer by phone or name (for Edit mode)
  const lookupCustomerEdit = async (phone?: string, name?: string) => {
    if (!supabase || !activeServiceId) return;

    // Try phone lookup first (primary identifier)
    if (phone) {
      const phoneNorm = normalizePhone(phone);
      if (phoneNorm) {
        const { data, error } = await (supabase
          .from("customers") as any)
          .select("id,name,phone,email,company")
          .eq("service_id", activeServiceId)
          .eq("phone_norm", phoneNorm)
          .maybeSingle();

        if (!error && data) {
          // If name is also provided, check if it matches (case-insensitive)
          if (name && name.trim()) {
            const nameMatch = data.name?.trim().toLowerCase() === name.trim().toLowerCase();
            if (nameMatch) {
              // Phone + name match - high confidence
              setMatchedCustomerEdit({
                id: data.id,
                name: data.name || "",
                phone: data.phone || undefined,
                email: data.email || undefined,
                company: data.company || undefined,
              });
              return;
            }
          }
          // Phone match (name may or may not match)
          setMatchedCustomerEdit({
            id: data.id,
            name: data.name || "",
            phone: data.phone || undefined,
            email: data.email || undefined,
            company: data.company || undefined,
          });
          return;
        }
      }
    }

    // Vyhledání podle jména (když není telefon nebo telefon nenašel)
    if (name && name.trim().length >= 2) {
      const nameTrim = name.trim();
      const { data: nameData, error: nameError } = await (supabase
        .from("customers") as any)
        .select("id,name,phone,email,company")
        .eq("service_id", activeServiceId)
        .ilike("name", `%${nameTrim.replace(/%/g, "\\%")}%`)
        .limit(1)
        .maybeSingle();

      if (!nameError && nameData) {
        setMatchedCustomerEdit({
          id: nameData.id,
          name: nameData.name || "",
          phone: nameData.phone || undefined,
          email: nameData.email || undefined,
          company: nameData.company || undefined,
        });
        return;
      }
    }

    // No match found
    setMatchedCustomerEdit(null);
  };

  /* Další filtry nad seznamem (Nastavení → Filtry a stránkování). Filtr,
     který v servisu nemá co nabídnout (technik bez přidělování, firma bez
     dalších firem, typ bez typů zařízení), se neukazuje. */
  const typyZarizeniAktivni = useMemo(() => typyZarizeni.filter((t) => !t.archivovano), [typyZarizeni]);
  const dostupneDalsiFiltry = useMemo(
    () => normalizujDostupneFiltry(uiCfg.orders.dalsiFiltry).filter((k) =>
      k === "technik" ? pridelovaniTechnika
      : k === "firma" ? firmy.length > 0
      : k === "typZarizeni" ? typyZarizeniAktivni.length > 0
      // Faktury se čtou jen s modulem Faktury (useFakturyZakazek).
      : k === "faktura" ? fakturyZapnute
      : true),
    [uiCfg.orders.dalsiFiltry, pridelovaniTechnika, firmy.length, typyZarizeniAktivni.length, fakturyZapnute],
  );
  const b2bZakaznici = useB2bZakaznici(activeServiceId, dostupneDalsiFiltry.includes("b2b"));
  const dilNaCeste = useDilNaCeste(activeServiceId, dostupneDalsiFiltry.includes("cekaNaDil"));
  /** Vyfakturované zakázky (štítek faktury v seznamu; záloha se nepočítá). */
  const vyfakturovane = useMemo(
    () => new Set(Object.entries(fakturaByTicketId).filter(([, f]) => f.druh === "faktura").map(([id]) => id)),
    [fakturaByTicketId],
  );
  const moznostiDalsichFiltru = useMemo(
    () => dostupneDalsiFiltry.map((klic) => ({
      klic,
      moznosti:
        MOZNOSTI_PEVNE[klic] ? MOZNOSTI_PEVNE[klic]!.map((m) => ({ value: m.value, label: trD(m.label) }))
        : klic === "technik" ? [...clenove.clenove.map((c) => ({ value: c.userId, label: c.jmeno })), { value: NIC, label: tr("Nepřiděleno") }]
        : klic === "typZarizeni" ? [...typyZarizeniAktivni.map((t) => ({ value: t.id, label: t.nazev })), { value: NIC, label: tr("Bez typu") }]
        : [{ value: NIC, label: nazevHlavniFirmy || tr("Hlavní firma") }, ...firmy.map((f) => ({ value: f.id, label: f.nazev }))],
    })),
    [dostupneDalsiFiltry, clenove.clenove, typyZarizeniAktivni, firmy, nazevHlavniFirmy],
  );

  const statusKeysSet = useMemo(() => new Set(statuses.map((s) => s.key)), [statuses]);
  const statusesReady = !statusesLoading && statuses.length > 0;

  const normalizeStatus = useCallback(
    (key: string): string | null => {
      // If statuses are not loaded yet, return null to indicate placeholder
      if (statusesLoading || statuses.length === 0) {
        return null;
      }
      if (key === STAV_PREVEDENO) return key;
      return statusKeysSet.has(key) ? key : fallbackKey;
    },
    [statusKeysSet, fallbackKey, statusesLoading, statuses.length]
  );

  const {
    activeGroup,
    setActiveGroup,
    activeStatusKey,
    setActiveStatusKey,
    claimsSubGroup,
    setClaimsSubGroup,
    filtrDlouho,
    dalsiFiltry,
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
    serverPrvniNacteni,
    serverChyba,
  } = useFiltrSeznamu({
    dalsiFiltry: { dostupne: dostupneDalsiFiltry, b2bZakaznici, vyfakturovane, dilNaCeste },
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
    server: {
      rezim: rezimStrankovani,
      serviceId: activeServiceId,
      verze: verzeSeznamu,
      onRadky: doplnZakazky,
      seznamKompletni: !ticketsLoading && !ticketsPartial,
    },
  });

  // Order actions hook
  // Re-fetch single ticket by ID (for conflict resolution)
  const refetchTicketById = useCallback(async (ticketId: string): Promise<TicketEx | null> => {
    if (!activeServiceId || !supabase) return null;
    
    vypadekDotazeniRef.current.delete(ticketId);
    try {
      const { data, error } = await (supabase
        .from("tickets") as any)
        .select(SLOUPCE_DETAILU)
        .eq("id", ticketId)
        .eq("service_id", activeServiceId)
        .single();
      
      if (error) {
        console.error("[Orders] Error re-fetching ticket:", error);
        // PGRST116 = řádek neexistuje; cokoli jiného je výpadek, ne smazaná zakázka.
        if (error.code !== "PGRST116") vypadekDotazeniRef.current.add(ticketId);
        return null;
      }
      
      if (data) {
        return mapSupabaseTicketToTicketEx(data);
      }
      
      return null;
    } catch (err) {
      console.error("[Orders] Exception re-fetching ticket:", err);
      vypadekDotazeniRef.current.add(ticketId);
      return null;
    }
  }, [activeServiceId, supabase]);

  /**
   * Dotáhne zakázce zbytek sloupců, které seznam nečte.
   *
   * Volá se všude, kde se ze zakázky stane víc než řádek v seznamu: otevření
   * detailu, tisk z karty, automatický tisk při změně stavu, založení
   * reklamace. Vrací plnou zakázku; když se dotažení nepovede (offline),
   * vrací to, co je v paměti – ale bez příznaku `uplna`, takže se z ní pořád
   * nesmí ukládat.
   *
   * Souběžná volání pro stejnou zakázku sdílí jeden dotaz: detail se otevírá
   * a zároveň se překresluje hlavička, to by jinak byly dva stejné dotazy.
   */
  const dotahovaneZakazkyRef = useRef<Map<string, { beh: Promise<TicketEx | null>; predDotazem: TicketEx | undefined }>>(new Map());
  /** Zakázka, které se nepovedlo dotáhnout zbytek sloupců (typicky výpadek sítě). */
  const [nedotazenaZakazka, setNedotazenaZakazka] = useState<string | null>(null);
  const zajistiPlnouZakazku = useCallback(async (ticketId: string, volby?: { tise?: boolean }): Promise<TicketEx | null> => {
    const servis = activeServiceIdRef.current;
    const znama = cloudTicketsRef.current.find((t) => t.id === ticketId);
    if (znama?.uplna) return znama;

    const rozdelane = dotahovaneZakazkyRef.current;
    let dotaz = rozdelane.get(ticketId);
    if (!dotaz) {
      // `predDotazem`: podle něj se pozná, co se v paměti změnilo, než dorazila odpověď.
      dotaz = { beh: refetchTicketById(ticketId).finally(() => rozdelane.delete(ticketId)), predDotazem: znama };
      rozdelane.set(ticketId, dotaz);
    }
    const { predDotazem } = dotaz;
    const plna = await dotaz.beh;
    // Mezitím přepnutý servis: zakázka starého servisu do paměti nového nepatří.
    if (activeServiceIdRef.current !== servis) return null;
    if (!plna) {
      // Ať se to dá poznat na obrazovce; „načítám…“ do nekonečna nikomu nic neřekne.
      // Dotažení dopředu (najetí na řádek) chybu nehlásí – detail nikdo neotevřel.
      if (!volby?.tise) setNedotazenaZakazka(ticketId);
      return cloudTicketsRef.current.find((t) => t.id === ticketId) ?? null;
    }
    setNedotazenaZakazka((p) => (p === ticketId ? null : p));

    /* Provedené opravy se ukládají okamžitě; když zrovna běží (nebo čeká)
       zápis, je verze v paměti novější než ta z databáze. Ostatní sloupce
       detailu se z neúplného řádku měnit nedají, tak se přepsat můžou. */
    const evidence = evidenceZapisu();
    setCloudTickets((prev) => {
      /* Při serverovém stránkování nemusí být zakázka v paměti (původní
         zakázka reklamace, zakázka z jiné stránky) – přidá se. Seznam
         ukazuje jen řádky stránky ze serveru, takže se v něm navíc neobjeví. */
      if (serverSeznamRef.current && !prev.some((t) => t.id === ticketId)) return [...prev, plna];
      return prev.map((t) => (t.id === ticketId ? podrzZmenyBehemDotazu(predDotazem, t, sloucZakazkuZDb(t, plna, evidence, ticketId, ["performedRepairs", "discountType", "discountValue"])) : t));
    });
    return plna;
  }, [refetchTicketById, evidenceZapisu]);
  zajistiPlnouZakazkuRef.current = zajistiPlnouZakazku;
  // Najetí myší nebo stisk na řádku seznamu: zakázka se dotáhne dřív, než se detail otevře.
  const dotahniDopredu = useCallback((id: string) => zajistiPlnouZakazku(id, { tise: true }), [zajistiPlnouZakazku]);
  usePrednacteniDetailu(dotahniDopredu, !closeDetailWhen);

  /** Zakázka znovu načtená po konfliktu verzí nesmí shodit neuložené opravy ani rozepsanou diagnostiku. */
  const sloucitZDb = useCallback(
    (mistni: TicketEx, zDb: TicketEx) => sloucSRozepsanym(mistni, zDb, evidenceZapisu(), zDb.id, dirtyFlagsRef.current),
    [evidenceZapisu]
  );

  /** Okno Nová reklamace (koncept v localStorage, jako příjem zakázky). */
  const novaReklamace = useNovaReklamaceKoncept({
    activeServiceId,
    serviceName: serviceName ?? null,
    customerPhoneRequired: uiCfg.orders.customerPhoneRequired,
    statusKey: statusKeysSet.has("received") ? "received" : statuses[0]?.key ?? "received",
    existingClaimCodes: cloudClaims,
    nactiPlnouZakazku: zajistiPlnouZakazku,
    onPrijataSmazana: (ticketId) => {
      setCloudTickets((prev) => prev.filter((t) => t.id !== ticketId));
      void releaseReservations(ticketId);
    },
    onCreated: async (claim) => {
      // Po založení rovnou detail reklamace – jako detail zakázky po příjmu.
      setCloudClaims((p) => [claim, ...p.filter((c) => c.id !== claim.id)]);
      void refetchClaims();
      setActiveGroup("reklamace");
      setDetailId(null);
      setDetailClaimId(claim.id);
      // Protokol o přijetí reklamace podle Nastavení → Dokumenty → Automatický
      // tisk (stejně jako zakázkový list po založení zakázky).
      const config = await konfiguraceTisku(activeServiceId);
      if (config?.autoPrint?.prijetiReklamaceOnCreate && activeServiceId) {
        const zdrojKod = claim.source_ticket_id ? (cloudTicketsRef.current.find((t) => t.id === claim.source_ticket_id)?.code ?? "") : "";
        // Nenačtená firma reklamace nesmí potichu skončit jako hlavní firma.
        let firmaReklamace;
        try {
          firmaReklamace = await zajistiFirmuDokladu(activeServiceId, claim.firma_id);
        } catch (e) {
          showToast(e instanceof Error ? e.message : String(e), "error");
          return;
        }
        const data = claimDocumentData(claim, companyDataForFirma(companyDataForBranch(safeLoadCompanyData(), getCachedBranch(activeServiceId, claim.branch_id)), firmaReklamace), zdrojKod);
        if (isWeb()) await runWebDocument("print", "prijemka_reklamace", activeServiceId, data);
        else await runDesktopDocument("print", "prijemka_reklamace", activeServiceId, data, `prijemka-reklamace-${claim.code}.pdf`);
      }
    },
  });

  const { otevreno: novaReklamaceOtevrena, zavri: zavriNovouReklamaci } = novaReklamace;

  // Příchozí objednávky → Reklamace: okno s údaji z objednávky a navrženou
  // původní zakázkou (shoda SN / telefonu). Na Zakázky přepne App.
  const otevriReklamaciZObjednavkyRef = useRef(novaReklamace.otevriZObjednavky);
  otevriReklamaciZObjednavkyRef.current = novaReklamace.otevriZObjednavky;
  useEffect(() => {
    const onReklamace = (e: Event) => {
      const o = (e as CustomEvent<{ objednavka?: WebObjednavka }>).detail?.objednavka;
      if (!o || o.service_id !== activeServiceId) return;
      setDetailId(null);
      setDetailClaimId(null);
      void (async () => {
        // Serverové stránkování: kandidáti podle SN a telefonu se nejdřív dotáhnou.
        if (serverSeznamRef.current) await Promise.all([dotahniZakazky(o.sn_imei ?? ""), dotahniZakazky(o.zakaznik_telefon ?? "")]);
        otevriReklamaciZObjednavkyRef.current(o, navrhPuvodniZakazky(o, cloudTicketsRef.current), branchForNew?.id ?? null);
      })();
    };
    window.addEventListener("jobsheet:reklamace-z-objednavky", onReklamace);
    return () => window.removeEventListener("jobsheet:reklamace-z-objednavky", onReklamace);
  }, [activeServiceId, branchForNew, cloudTicketsRef, dotahniZakazky]);
  // Okno je portál do body – při odchodu na jinou stránku se musí zavřít samo
  // (viz efekt s closeDetailWhen výš). Koncept zůstává uložený.
  useEffect(() => {
    if (closeDetailWhen) zavriNovouReklamaci();
  }, [closeDetailWhen, zavriNovouReklamaci]);

  const { createTicket: createTicketAction, saveTicketChanges: saveTicketChangesAction, zakladaSe } = useOrderActions({
    activeServiceId,
    serviceName,
    userId: session?.user?.id ?? null,
    // Serverové stránkování: v paměti není celý seznam – záložní číslování se zeptá databáze.
    cloudTickets: rezimStrankovani === "zapnuto" ? PRAZDNE_ZAKAZKY : cloudTickets,
    setCloudTickets,
    setStatusById,
    statusesReady,
    statuses,
    statusKeysSet,
    normalizeStatus,
    refetchTicketById,
    sloucitZDb,
  });

  const { smsUnreadByTicketId, setSmsUnreadListBump } = useSmsNeprecteneSeznamu({ smsAvailable, activeServiceId, ticketsForSmsUnread });

  /**
   * Otevřený detail se hledá v NEfiltrovaném seznamu.
   *
   * Kdyby se hledal v `tickets` (filtrované podle pobočky), zmizela by
   * zakázka ze seznamu ve chvíli, kdy ji přesunu na jinou pobočku – a
   * z detailu by zbylo prázdné okno s pomlčkami a tlačítkem Upravit.
   */
  /** Otevřená zakázka tak, jak ji zná seznam – může jí chybět většina sloupců. */
  const otevrenaZeSeznamu: TicketEx | undefined = useMemo(
    () => (detailId ? cloudTickets.find((t) => t.id === detailId) : undefined),
    [detailId, cloudTickets]
  );

  /**
   * Detail se vykreslí až nad zakázkou se všemi sloupci.
   *
   * Seznam čte jen svoji úzkou sadu (SLOUPCE_SEZNAMU), takže v jeho řádku
   * není diagnostika, kontrola po opravě ani zápůjčka. Kdyby se z takového
   * řádku vykreslil detail, ukazoval by prázdno – a uložení, které posílá
   * celý řádek, by ho prázdnem přepsalo i v databázi. Dotažení je jeden
   * dotaz podle `id` a trvá desítky milisekund; po tu dobu je v okně
   * „Načítám zakázku…“.
   */
  const detailedTicket: TicketEx | undefined = otevrenaZeSeznamu?.uplna ? otevrenaZeSeznamu : undefined;
  /* Jen když zakázku ze seznamu známe a chybí jí sloupce detailu. Odkaz na
     zakázku, která v seznamu není (smazaná, cizí servis), skončí jako dřív –
     prázdným oknem, ne věčným „načítám“. */
  const detailSeNacita = !!otevrenaZeSeznamu && !detailedTicket;

  /* Pořadí řádků, jak je seznam právě ukazuje (každý režim zobrazení řadí jinak,
     proto se čte z obrazovky podle data-zakazka-id). Pro šipky předchozí / další
     v okně zakázky – v obou vzhledech. */
  useEffect(() => {
    if (!detailId) return;
    const ids = [...new Set([...document.querySelectorAll<HTMLElement>("[data-zakazka-id]")].map((el) => el.dataset.zakazkaId ?? "").filter(Boolean))];
    setPoradiVSeznamu((p) => (p.length === ids.length && p.every((x, i) => x === ids[i]) ? p : ids));
  }, [detailId]);
  const sousedeZakazky = useMemo(() => sousedniZaznam(poradiVSeznamu, detailId), [poradiVSeznamu, detailId]);
  const prejdiNaZakazku = useCallback((id: string | null) => {
    if (!id) return;
    prejitNaRef.current = id;
    void handleCloseDetailRef.current();
  }, []);

  /* Dotažení zbylých sloupců otevřené zakázky.
     Podmínka je „nemáme plnou zakázku“, ne jen „otevřel se detail“: kdyby
     řádek někdy spadl zpátky na sloupce seznamu (druhé kolo načítání,
     ozvěna z realtime), detail by jinak zůstal viset na „Načítám zakázku…“.
     Když dotažení selže, stav se nemění a znovu se nespustí – žádná smyčka. */
  useEffect(() => {
    if (detailId && !detailedTicket) void zajistiPlnouZakazku(detailId);
  }, [detailId, detailedTicket, zajistiPlnouZakazku]);

  /**
   * Náhradní zařízení, která jsou zrovna u zákazníků.
   *
   * Karta zápůjčky tím říká „tenhle kus je půjčený na zakázce E2E26000123“.
   * Dřív se to počítalo průchodem přes všechny zakázky v paměti; seznam ale
   * zápůjčky nečte, tak se na ně ptáme rovnou databáze – s filtrem na
   * serveru jsou to jednotky řádků místo tisíců.
   */
  const [pujceneKusy, setPujceneKusy] = useState<{ id: string; code: string | null; katalogId: string }[]>([]);
  useEffect(() => {
    // Servis bez seznamu náhradních zařízení nemá co půjčovat – ani se neptáme.
    if ((!detailId && !isNewOpen) || !activeServiceId || !supabase || nahradniZarizeni.length === 0) return;
    let zruseno = false;
    void (supabase.from("tickets") as any)
      .select("id,code,loaner")
      .eq("service_id", activeServiceId)
      .is("deleted_at", null)
      .not("loaner->>katalogId", "is", null)
      // Vrácené vynechá už server: jinak by po 500 zápůjčkách nevrácené zařízení ze seznamu vypadlo.
      .is("loaner->>vraceno", null)
      .limit(500)
      .then(({ data }: { data: any[] | null }) => {
        if (zruseno || !Array.isArray(data)) return;
        setPujceneKusy(
          data
            .filter((r) => r?.loaner?.katalogId && !r.loaner.vraceno)
            .map((r) => ({ id: r.id as string, code: (r.code ?? null) as string | null, katalogId: r.loaner.katalogId as string }))
        );
      });
    return () => {
      zruseno = true;
    };
  }, [detailId, isNewOpen, activeServiceId, nahradniZarizeni.length]);

  const detailedClaim: WarrantyClaimRow | undefined = useMemo(
    () => (detailClaimId ? cloudClaims.find((c) => c.id === detailClaimId) : undefined),
    [detailClaimId, cloudClaims]
  );
  /** Opravy z ceníku k zařízení reklamace – do zákroků se přidávají za 0 Kč. */
  const opravyReklamace = useMemo(
    () =>
      repairsForDeviceLabel(
        detailedClaim?.device_label || [detailedClaim?.device_brand, detailedClaim?.device_model].filter(Boolean).join(" ")
      ),
    [detailedClaim?.device_label, detailedClaim?.device_brand, detailedClaim?.device_model, repairsForDeviceLabel]
  );

  /**
   * Komentáře se dotahují k tomu, co je zrovna otevřené: k detailu zakázky
   * a u reklamace i k zakázce, ze které vznikla (její diagnostika i komentáře
   * se v reklamaci zobrazují).
   */
  const komentareProZakazky = useMemo(() => {
    const ids: string[] = [];
    if (detailId) ids.push(detailId);
    const zdroj = detailedClaim?.source_ticket_id;
    if (zdroj && !ids.includes(zdroj)) ids.push(zdroj);
    return ids;
  }, [detailId, detailedClaim?.source_ticket_id]);

  useEffect(() => {
    otevreneKomentareRef.current = komentareProZakazky;
    if (komentareProZakazky.length > 0) void nactiKomentare(komentareProZakazky);
  }, [komentareProZakazky, nactiKomentare]);

  /* Reklamace ukazuje diagnostiku napojené zakázky a zapisuje ji rovnou do
     ní. Musí být proto dotažená celá – jinak by textové pole ukázalo prázdno
     a první úhoz by původní diagnostiku přepsal. */
  useEffect(() => {
    const zdroj = detailedClaim?.source_ticket_id;
    if (zdroj) void zajistiPlnouZakazku(zdroj);
  }, [detailedClaim?.source_ticket_id, zajistiPlnouZakazku]);
  // Serverové stránkování: číslo zakázky, na kterou se reklamace převedla, nemusí být v paměti.
  useEffect(() => {
    const prevedena = detailedClaim?.converted_ticket_id;
    if (prevedena && serverSeznamRef.current && !cloudTicketsRef.current.some((t) => t.id === prevedena)) void zajistiPlnouZakazku(prevedena);
  }, [detailedClaim?.converted_ticket_id, zajistiPlnouZakazku, cloudTicketsRef]);

  // Save originalTicketRef when detailId changes and reset dirty flags
  useEffect(() => {
    /* Zakázka se dotahuje až po otevření detailu, takže při přepnutí ještě
       nemusí být v paměti celá. Základ pro porovnání změn se pak vezme, jakmile
       dorazí – bez toho by zůstal prázdný a rozepsané změny by se neměly s čím
       porovnat. */
    if (detailId === lastDetailIdRef.current) {
      if (detailedTicket && !originalTicketRef.current) {
        originalTicketRef.current = JSON.parse(JSON.stringify(detailedTicket));
      }
      return;
    }

    lastDetailIdRef.current = detailId;
    originalTicketRef.current = detailedTicket ? JSON.parse(JSON.stringify(detailedTicket)) : null;
    // Reset dirty flags when opening new ticket
    setDirtyFlags({
      diagnosticText: false,
      diagnosticPhotos: false,
      performedRepairs: false,
    });
  }, [detailId, detailedTicket]);

  const availableRepairs = useMemo(
    () => repairsForDeviceLabel(detailedTicket?.deviceLabel),
    [detailedTicket?.deviceLabel, repairsForDeviceLabel]
  );

  const {
    applyQuoteRepairs,
    popisZakazky,
    dokoncitOdlozeneZapisyOprav,
    addPerformedRepair,
    updatePerformedRepairPrice,
    updatePerformedRepairCosts,
    updatePerformedRepairTime,
    updatePerformedRepairProducts,
    updatePerformedRepairFields,
    removePerformedRepair,
    ulozZapujcku,
    ulozTechnika,
    ulozKontrolu,
    ulozDiagnostikuZakazky,
    ulozSlevu,
    dopisCenu,
  } = useZapisyZakazky({
    activeServiceId,
    activeServiceIdRef,
    cloudTicketsRef,
    setCloudTickets,
    setDirtyFlags,
    devicesData,
    reserveEntryProducts,
    toastReserveShortages,
    refreshTicketReservations,
    mojeId,
    pravidlaOdmen,
    rozpracovaneZapisyOpravRef,
    odlozeneZapisyOpravRef,
    neulozeneOpravyRef,
    odlozenaKontrolaRef,
    odlozenaDiagnostikaRef,
    odlozenaSlevaRef,
  });
  /*
   * Text diagnostiky se ukládá až při zavření detailu. Přechod rovnou na jinou
   * zakázku (⌘K, číslo v chatu, odkaz) detail nezavírá – příznak se jen
   * vynuloval a text zůstal v paměti, do databáze nikdy nedošel.
   */
  const diagnostikaZakazkyRef = useRef<string | null>(null);
  useEffect(() => {
    const opoustena = diagnostikaZakazkyRef.current;
    diagnostikaZakazkyRef.current = detailId;
    if (!opoustena || opoustena === detailId || !dirtyFlags.diagnosticText) return;
    const text = cloudTicketsRef.current.find((t) => t.id === opoustena)?.diagnosticText;
    if (text !== undefined) void ulozDiagnostikuZakazky(opoustena, { diagnostic_text: text }, true);
    // Jen při přepnutí detailu; příznak je z téhož vykreslení, ještě před vynulováním výš.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detailId]);
  const { nahrajFotky, keSmazani: fotkaKeSmazani, setKeSmazani: setFotkaKeSmazani, smazFotku } = useFotkyZakazky({ activeServiceId, serviceName: serviceName ?? null, cloudTicketsRef, setCloudTickets, setNahravam: setDiagnosticPhotosUploading, ulozDiagnostikuZakazky });

  /* Změna firmy (IČO) u zakázky nebo reklamace. Už vytištěné doklady a
     vystavená faktura zůstávají na původní firmu – proto potvrzení. */
  const zmenFirmu = useCallback(async (druh: "zakazka" | "reklamace", id: string, firmaId: string | null) => {
    const nazev = firmaId ? (firmy.find((f) => f.id === firmaId)?.nazev ?? tr("vybraná firma")) : (nazevHlavniFirmy || tr("hlavní firma"));
    const maFakturu = druh === "zakazka" && !!invoiceIdByTicketId[id];
    if (!await zeptejSe(druh !== "zakazka"
      ? tr("Převést reklamaci na firmu „{nazev}“?\n\nNové doklady vyjdou na tuto firmu. Co už je vytištěné, zůstává na původní firmu.", { nazev })
      : maFakturu
        ? tr("Převést zakázku na firmu „{nazev}“?\n\nNové doklady vyjdou na tuto firmu. Co už je vytištěné a vystavená faktura, zůstává na původní firmu.", { nazev })
        : tr("Převést zakázku na firmu „{nazev}“?\n\nNové doklady vyjdou na tuto firmu. Co už je vytištěné, zůstává na původní firmu.", { nazev }))) return;
    if (druh === "zakazka") {
      const prev = cloudTicketsRef.current.find((t) => t.id === id)?.firmaId ?? null;
      setCloudTickets((list) => list.map((x) => (x.id === id ? { ...x, firmaId, firmaRucne: true, firmaPravidloId: null } : x)));
      void nastavFirmuZakazky("tickets", id, firmaId, pravidlaFiremZapnuta).then((res) => {
        if (!res.error) {
          showToast(tr("Zakázka převedena na firmu {nazev}.", { nazev }), "success");
          // Zákazník už má doklad na původní firmu → výzva k novému tisku (štítek v detailu zůstává).
          void nactiVydaneDoklady(id).then((doklady) => {
            const zamek = zamekFirmy(doklady, firmaId);
            if (zamek.jinaFirma && zamek.posledni) {
              const puvodni = zamek.posledni.firmaId ? (firmy.find((f) => f.id === zamek.posledni?.firmaId)?.nazev ?? tr("jiná firma")) : (nazevHlavniFirmy || tr("hlavní firma"));
              showToast(textJineFirmy(zamek.posledni, puvodni), "info");
            }
          });
          return;
        }
        setCloudTickets((list) => list.map((x) => (x.id === id ? { ...x, firmaId: prev } : x)));
        showToast(tr("Změna firmy se nepodařila: {error}", { error: res.error }), "error");
      });
    } else {
      const prev = cloudClaims.find((c) => c.id === id)?.firma_id ?? null;
      setCloudClaims((list) => list.map((c) => (c.id === id ? { ...c, firma_id: firmaId } : c)));
      void nastavFirmuZakazky("warranty_claims", id, firmaId).then((res) => {
        if (!res.error) { showToast(tr("Reklamace převedena na firmu {nazev}.", { nazev }), "success"); return; }
        setCloudClaims((list) => list.map((c) => (c.id === id ? { ...c, firma_id: prev } : c)));
        showToast(tr("Změna firmy se nepodařila: {error}", { error: res.error }), "error");
      });
    }
  }, [firmy, nazevHlavniFirmy, invoiceIdByTicketId, cloudClaims, setCloudClaims, pravidlaFiremZapnuta]);

  /** Zpět na pravidla: server firmu přepočítá (i u zakázky s dokladem – je to výslovná volba). */
  const firmaPodlePravidel = useCallback(async (id: string) => {
    const maFakturu = !!invoiceIdByTicketId[id];
    if (!await zeptejSe(maFakturu
      ? tr("Nechat firmu zakázky určit pravidla?\n\nPravidla firmu přepočítají a zakázka už nebude mít ručně vybranou firmu. Vystavená faktura zůstává na původní firmu.")
      : tr("Nechat firmu zakázky určit pravidla?\n\nPravidla firmu přepočítají a zakázka už nebude mít ručně vybranou firmu."))) return;
    void firmaZakazkyPodlePravidel(id).then((res) => {
      if (res.error) { showToast(tr("Změna firmy se nepodařila: {error}", { error: res.error }), "error"); return; }
      setCloudTickets((list) => list.map((x) => (x.id === id ? { ...x, firmaId: res.firmaId ?? null, firmaRucne: false, firmaPravidloId: res.pravidloId ?? null } : x)));
      const nazev = res.firmaId ? (firmy.find((f) => f.id === res.firmaId)?.nazev ?? tr("vybraná firma")) : (nazevHlavniFirmy || tr("hlavní firma"));
      showToast(tr("Firma podle pravidel: {nazev}.", { nazev }), "success");
    });
  }, [firmy, nazevHlavniFirmy, invoiceIdByTicketId]);

  const setClaimStatus = async (claimId: string, next: string) => {
    const prev = cloudClaims.find((c) => c.id === claimId);
    if (prev && (prev.converted_ticket_id || prev.status === STAV_PREVEDENO)) {
      showToast(tr("Reklamace je převedená na zakázku – stav už nejde měnit."), "info");
      return;
    }
    if (!statusKeysSet.has(next)) {
      showToast(tr("Neplatný status pro tento servis (obnovte statusy)."), "error");
      return;
    }
    const completedAt = isFinal(next) ? new Date().toISOString() : null;
    setCloudClaims((p) =>
      p.map((c) =>
        c.id === claimId ? { ...c, status: next, completed_at: completedAt } : c
      )
    );
    const ok = await updateClaimStatus(claimId, next, completedAt, prev?.code ?? undefined);
    if (!ok && prev) {
      setCloudClaims((p) => p.map((c) => (c.id === claimId ? { ...c, status: prev.status, completed_at: prev.completed_at } : c)));
    }
    // Automatický tisk podle Nastavení → JobiDocs a automatický tisk: přijetí
    // a vydání reklamace při přepnutí do zvoleného stavu. Jen po úspěšné změně
    // a jen když se stav opravdu změnil.
    if (ok && activeServiceId && prev && prev.status !== next) {
      const config = await konfiguraceTisku(activeServiceId);
      for (const doklad of dokladyReklamaceProStav(config?.autoPrint, next)) {
        await runClaimDocument("print", doklad, claimId);
      }
    }
  };

  // Zavření nebo obnovení karty by rozepsané úpravy bez varování zahodilo.
  useRozdelanyFormular(isEditing, editedTicket);
  useRozdelanyFormular(isEditingClaim, editedClaim);
  useRozdelano(() => dirtyFlags.diagnosticText);

  const setClaimStatusRef = useRef(setClaimStatus);
  setClaimStatusRef.current = setClaimStatus;

  /** Reklamace, ke které patří rozdělaný formulář úprav (u zakázky zakladUpravyRef). */
  const upravaReklamaceIdRef = useRef<string | null>(null);
  const startEditingClaim = useCallback(() => {
    if (!detailedClaim) return;
    const formular = {
      customer_name: detailedClaim.customer_name ?? "",
      customer_phone: detailedClaim.customer_phone ?? "",
      customer_email: detailedClaim.customer_email ?? "",
      customer_address_street: detailedClaim.customer_address_street ?? "",
      customer_address_city: detailedClaim.customer_address_city ?? "",
      customer_address_zip: detailedClaim.customer_address_zip ?? "",
      customer_company: detailedClaim.customer_company ?? "",
      customer_ico: detailedClaim.customer_ico ?? "",
      customer_info: detailedClaim.customer_info ?? "",
      device_label: detailedClaim.device_label ?? "",
      device_serial: detailedClaim.device_serial ?? "",
      device_brand: detailedClaim.device_brand ?? "",
      device_model: detailedClaim.device_model ?? "",
      device_condition: detailedClaim.device_condition ?? "",
      device_accessories: detailedClaim.device_accessories ?? "",
      device_note: detailedClaim.device_note ?? "",
      device_passcode: detailedClaim.device_passcode ?? "",
      notes: detailedClaim.notes ?? "",
      status: detailedClaim.status,
      expected_completion_at: detailedClaim.expected_completion_at ?? null,
    };
    formularReklamaceRef.current = formular;
    upravaReklamaceIdRef.current = detailedClaim.id;
    setEditedClaim(formular);
    setIsEditingClaim(true);
  }, [detailedClaim]);

  const saveClaimChanges = useCallback(async (): Promise<boolean> => {
    if (!detailedClaim) return false;
    /*
     * Zákroky se ukládají samy a zvlášť (useZakrokyReklamace). Tady se jen
     * dopíšou rozepsané – resolution_summary do payloadu nepatří: snímek
     * z chvíle, kdy se úpravy otevřely, by zákrok přidaný mezitím přepsal.
     */
    if (!(await ulozZakrokyHned())) return false;
    /*
     * Jen pole, která se ve formuláři opravdu změnila. Celý formulář by přepsal
     * i to, co mezitím udělal kolega: vrátil by starý stav u reklamace, kterou
     * právě dokončil nebo převedl na zakázku.
     */
    const { status, ...payload } = zmenyReklamace(formularReklamaceRef.current as Record<string, unknown> | null, editedClaim as Record<string, unknown>);
    if (Object.keys(payload).length > 0) {
      // Úspěch hlásí volající („Změny uloženy“), druhá hláška by byla navíc.
      const updated = await updateClaim(detailedClaim.id, payload as any, detailedClaim.code ?? undefined, { tiche: true });
      if (!updated) return false;
      setCloudClaims((prev) => prev.map((cl) => (cl.id === detailedClaim.id ? { ...cl, ...updated } : cl)));
    }
    /* Stav jde stejnou cestou jako přepínač v hlavičce: datum dokončení,
       automatický tisk a zámek reklamace převedené na zakázku. */
    if (typeof status === "string") await setClaimStatusRef.current(detailedClaim.id, status);
    setIsEditingClaim(false);
    setEditedClaim({});
    return true;
  }, [detailedClaim, editedClaim, updateClaim, ulozZakrokyHned]);

  /**
   * Stav, který vypadá jako storno – servisy si stavy pojmenovávají sami,
   * takže se poznává podle názvu. Při přechodu do něj se servis zeptá proč
   * (StornoDialog) a odpověď uloží do historie; stav se změní až po potvrzení.
   */
  // bez-prekladu: stavy si servis pojmenovává sám, poznávají se podle českého slova
  const jeStornoStav = (key: string) => /cancel|storno/i.test(key) || /storn|zruš|nerealiz|neopraven|odmítn/i.test(getByKey(key)?.label ?? "");

  const setTicketStatus = async (ticketId: string, next: string) => {
    const soucasny = statusById[ticketId] ?? tickets.find((t) => t.id === ticketId)?.status;
    if (jeStornoStav(next) && !jeStornoStav(String(soucasny ?? ""))) {
      setStornoDotaz({ ticketId, next });
      return;
    }
    await provedZmenuStavu(ticketId, next);
  };

  const potvrdStorno = async (odpoved: { duvod: string; poznamka: string }) => {
    if (!stornoDotaz) return;
    const { ticketId, next } = stornoDotaz;
    // Nejdřív změna stavu; když neprojde (oprávnění, neplatný stav), důvod se
    // nezapíše a dialog zůstane otevřený – hlášku o chybě ukáže změna stavu.
    const zmeneno = await provedZmenuStavu(ticketId, next);
    if (!zmeneno) return;
    if (!supabase || !activeServiceId) {
      setStornoDotaz(null);
      return;
    }
    /* Dotaz na uživatele je taky síťové volání. Když spadne (offline,
       vypršelý token), nesmí to shodit celý potvrzovací krok – stav zakázky
       už je změněný a dialog by zůstal viset nad stornovanou zakázkou.
       Důvod storna je cennější než jméno toho, kdo ho zapsal. */
    let uid: string | null = null;
    try {
      uid = (await supabase.auth.getUser()).data.user?.id ?? null;
    } catch {
      uid = null;
    }
    const radek = {
      ticket_id: ticketId,
      service_id: activeServiceId,
      action: "cancel_reason",
      changed_by: uid,
      details: { duvod: odpoved.duvod, poznamka: odpoved.poznamka, status: next },
    };
    /* Zápis se opakuje. `insert` chybu nevyhazuje, jen ji vrátí – dřív se
       nekontrolovala vůbec, takže se důvod storna občas do historie nezapsal
       a nikdo se to nedozvěděl. Historie zakázky je přitom to jediné, kde
       důvod zůstane. */
    let posledniChyba: unknown = null;
    for (let pokus = 0; pokus < 3; pokus++) {
      try {
        const { error } = await (supabase.from("ticket_history") as any).insert(radek);
        if (!error) {
          // Dialog se zavírá až po zápisu: kdo hned otevře historii, vidí důvod.
          setStornoDotaz(null);
          return;
        }
        posledniChyba = error;
      } catch (err) {
        posledniChyba = err;
      }
      await new Promise((r) => setTimeout(r, 400 * (pokus + 1)));
    }
    setStornoDotaz(null);
    reportError({
      code: "orders.cancel_reason_failed",
      error: posledniChyba,
      userMessage: tr("Zakázka je zrušená, ale důvod se nepodařilo zapsat do historie."),
      source: "Orders.potvrdStorno",
      serviceId: activeServiceId,
    });
  };

  const provedZmenuStavu = async (ticketId: string, next: string, poPlatbe = false): Promise<boolean> => {
    // Guard: check if selectedStatusKey is valid (exists in statuses array)
    if (!statusKeysSet.has(next)) {
      showToast(tr("Neplatný status pro tento servis (obnovte statusy)."), "error");
      return false;
    }

    const ticket = tickets.find((t) => t.id === ticketId);

    // Optimistic update
    const prevStatus = statusById[ticketId] ?? (ticket?.status as any);
    setStatusById((prev) => ({ ...prev, [ticketId]: next }));
    // Čas změny stavu plní databáze; do odpovědi se štítek „V tomto stavu N dní“ schová hned.
    const prevStatusChangedAt = ticket?.statusChangedAt ?? null;
      setCloudTickets((prev) => prev.map((t) => (t.id === ticketId ? ({ ...t, status: next as any, statusChangedAt: t.status === next ? t.statusChangedAt : new Date().toISOString() } as TicketEx) : t)));

    // Call RPC if supabase is available
    if (supabase) {
      try {
        const zapsano = primyZapis("tickets", ticketId);
        const { error } = await (supabase as any).rpc("change_ticket_status", {
          p_ticket_id: ticketId,
          p_next: next,
        });

        if (error) {
          console.error("[change_ticket_status] rpc error", error);
          throw error;
        }
        zapsano({ status: next });

        // Koncový stav: rezervované díly se odečtou ze skladu. Zpět z koncového
        // stavu se nic nevrací – odečtené zůstává odečtené.
        if (isFinal(next)) {
          void consumeTicketReservations(ticketId).then((res) => {
            if (!res) {
              showToast(tr("Díly ze zakázky se nepodařilo odečíst ze skladu. Zkontrolujte zásobu ručně."), "error");
              return;
            }
            if (res.shortages.length > 0) {
              const chybelo = res.shortages.map((s) => `${s.name} ×${s.missing}`).join(", ");
              showToast(tr("Odečteno ze skladu, chybělo: {chybelo}", { chybelo }), "info");
            }
            if (res.consumed > 0) void refreshTicketReservations(ticketId);
          });
        }
        // Zpět z koncového stavu: odečtené díly zůstávají odečtené. Ať to
        // člověk ví hned, ne až při inventuře.
        if (
          prevStatus && isFinal(String(prevStatus)) && !isFinal(next) &&
          ticketReservations.ticketId === ticketId && ticketReservations.rows.some((r) => r.status === "consumed")
        ) {
          showToast(tr("Díly odečtené ze skladu se vrácením stavu nevracejí – případně je naskladněte ručně."), "info");
        }

        const config = await konfiguraceTisku(activeServiceId);
        /* Automatický tisk i automatizace pracují s celou zakázkou – adresa,
           stav zařízení, kontrola po opravě, cena. Ze seznamu se stav mění
           u řádku, který má jen sloupce seznamu, takže se zbytek dotáhne.
           Jen když je pro tenhle stav opravdu co spustit: jinak by každé
           přepnutí stavu platilo dotazem navíc. */
        const potrebaCelaZakazka =
          config?.autoPrint?.ticketListOnStatusKey === next ||
          config?.autoPrint?.warrantyOnStatusKey === next ||
          hasAutomationRulesFor(next);
        const zaklad = potrebaCelaZakazka ? ((await zajistiPlnouZakazku(ticketId)) ?? ticket) : ticket;
        /* Záruku na opravu zapsala databáze právě teď (trigger při vydání).
           Záruční list tištěný hned po přepnutí ji musí mít a detail ji má
           ukázat bez čekání na realtime. Chyba (server bez migrace) nevadí.
           Stejně tak datum vrácení náhradního zařízení (trigger
           trg_tickets_zapujcka_vraceni, když ho má servis zapnuté): karta
           zápůjčky ho má ukázat hned a pozdější ruční uložení zápůjčky
           nesmí vycházet ze staré hodnoty v paměti. */
        let zarukaDo: string | null | undefined;
        if (isFinal(next)) {
          const { data: zaruka, error: zarukaErr } = await (supabase.from("tickets") as any)
            .select("warranty_until,loaner,test_checklist")
            .eq("id", ticketId)
            .maybeSingle();
          if (!zarukaErr && zaruka) {
            zarukaDo = typeof zaruka.warranty_until === "string" ? zaruka.warranty_until : null;
            const loaner = zaruka.loaner && typeof zaruka.loaner === "object" ? zaruka.loaner : undefined;
            setCloudTickets((prev) => prev.map((t) => (t.id === ticketId ? ({ ...t, warrantyUntil: zarukaDo, loaner } as TicketEx) : t)));
            // Štítek „vrátit“ svítí jen u připravených zakázek – po dokončení by na půjčené zařízení nikdo neupozornil.
            const chyb = shrnutiKontroly(zaruka.test_checklist).chyb;
            if (chyb > 0 && !(prevStatus && isFinal(String(prevStatus)))) {
              showToast(tr("Zakázka je dokončená, ale kontrola po opravě má položky s chybou: {pocet}.", { pocet: chyb }), "info");
            }
            const nevraceno = !(prevStatus && isFinal(String(prevStatus))) ? nevracenaZapujcka(loaner) : null;
            if (nevraceno) showToast(tr("Zákazník ještě nevrátil náhradní zařízení: {nazev}. Vrácení zapíšete v detailu zakázky.", { nazev: nevraceno.nazev }), "info");
          }
        }
        const ticketUpdated = zaklad
          ? { ...zaklad, status: next as any, ...(zarukaDo !== undefined ? { warrantyUntil: zarukaDo } : {}) }
          : tickets.find((t) => t.id === ticketId);
        if (config?.autoPrint && ticketUpdated) {
          if (config.autoPrint.ticketListOnStatusKey === next) {
            printTicket(ticketUpdated as TicketEx, activeServiceId).then(() => {});
          }
          if (config.autoPrint.warrantyOnStatusKey === next) {
            printWarranty(ticketUpdated as TicketEx, activeServiceId).then(() => {});
          }
        }
        // Automatizace (stavebnice pravidel) – na pozadí, po úspěšné změně stavu.
        if (ticketUpdated && activeServiceId) {
          const sid = activeServiceId;
          void runStatusChangeAutomations({
            serviceId: sid,
            ticketId,
            statusKey: next,
            hasRules: hasAutomationRulesFor(next),
          });
          autoFaktura.poZmeneStavu(ticketId, next, poPlatbe);
        }
      return true;
      } catch (err: any) {
        // Rollback optimistic update
        setStatusById((prev) => {
          const next = { ...prev };
          if (prevStatus) {
            next[ticketId] = prevStatus;
          } else {
            delete next[ticketId];
          }
          return next;
        });
        setCloudTickets((prev) => prev.map((t) => (t.id === ticketId ? ({ ...t, status: prevStatus as any, statusChangedAt: prevStatusChangedAt } as TicketEx) : t)));

        console.error("[change_ticket_status] error", err);
        const errorMessage = err?.message || tr("Neznámá chyba");
        if (errorMessage.includes("Not authorized") || errorMessage.includes("permission")) {
          showToast(tr("Nemáte oprávnění měnit status zakázky"), "error");
        } else {
        showToast(tr("Chyba při změně statusu: {errorMessage}", { errorMessage }), "error");
        }
        return false;
      }
    }
    // Bez připojení zůstala jen optimistická změna – pro volajícího je hotová.
    return true;
  };

  /* Pokladna po zaplacení vydává zakázku tudy, ať proběhne všechno, co
     k vydání patří (sklad, automatický tisk, automatizace). Stránka Zakázky
     je připojená vždycky (App ji má mezi navštívenými od startu). */
  const provedZmenuStavuRef = useRef(provedZmenuStavu);
  provedZmenuStavuRef.current = provedZmenuStavu;
  const poPlatbeRef = useRef(autoFaktura.poPlatbe);
  poPlatbeRef.current = autoFaktura.poPlatbe;
  useEffect(() => {
    const onZmena = (e: Event) => {
      const d = (e as CustomEvent<{ ticketId?: string; statusKey?: string; hotovo?: (ok: boolean) => void }>).detail;
      if (!d?.ticketId || !d.statusKey) return;
      void provedZmenuStavuRef.current(d.ticketId, d.statusKey, true).then((ok) => d.hotovo?.(ok), () => d.hotovo?.(false));
    };
    // Zaplaceno beze změny stavu: faktura vydané zakázky se jen vytiskne.
    const onPlatba = (e: Event) => {
      const id = (e as CustomEvent<{ ticketId?: string }>).detail?.ticketId;
      if (id) poPlatbeRef.current(id);
    };
    window.addEventListener("jobsheet:zmen-stav-zakazky", onZmena);
    window.addEventListener("jobsheet:zakazka-zaplacena", onPlatba);
    return () => {
      window.removeEventListener("jobsheet:zmen-stav-zakazky", onZmena);
      window.removeEventListener("jobsheet:zakazka-zaplacena", onPlatba);
    };
  }, []);


  /** Skončil poslední zápis ve frontě? Pak se nesmí hlásit „Změny uloženy“. */
  const zapisSkoncilVeFronteRef = useRef(false);

  /** Čerstvá zakázka z databáze sloučená s tím, co v detailu ještě není uložené. */
  const cerstvaSRozepsanym = useCallback((zDb: TicketEx): TicketEx => {
    const mistni = cloudTicketsRef.current.find((t) => t.id === zDb.id);
    const sloucena = sloucSRozepsanym(mistni, zDb, evidenceZapisu(), zDb.id, dirtyFlagsRef.current);
    setCloudTickets((prev) => prev.map((t) => (t.id === zDb.id ? sloucena : t)));
    return sloucena;
  }, [evidenceZapisu, cloudTicketsRef, setCloudTickets]);

  /**
   * Uložení zakázky. `zaklad` = zakázka při kliknutí na Upravit: s ní se
   * porovná řádek v databázi, a když by uložení přepsalo změnu kolegy,
   * ukáže se dialog místo tichého přepsání (src/lib/editaceZamek.ts).
   * Bez základu (zavření detailu s rozepsanou diagnostikou) se ukládá jako dřív.
   *
   * Kolegova změna jen mimo formulář (stav, opravy) se nepřepisuje – do
   * paměti ji nedonesl realtime, formulář se jí netýká. Pak se uloží znovu
   * nad čerstvou verzí, bez ptaní (nejvýš dvakrát, pak už dialog).
   */
  const ulozZakazku = useCallback(async (zakazka: TicketEx | undefined, zakladVstup: TicketEx | null, upravene: Partial<TicketEx> = editedTicket): Promise<boolean> => {
    let detailedTicket = zakazka;
    let zaklad = zakladVstup;
    for (let pokus = 0; ; pokus++) {
      zapisSkoncilVeFronteRef.current = false;
      if (!detailedTicket) {
        return false;
      }
      if (uiCfg.orders.customerPhoneRequired && !(upravene.customerPhone ?? detailedTicket.customerPhone ?? "").trim()) {
        showToast(tr("Telefon zákazníka je povinný. Vyplňte ho před uložením."), "error");
        return false;
      }

      const zakladPokusu = zaklad;
      const znovu: { zDb: TicketEx | null } = { zDb: null };
      const ok = await saveTicketChangesAction({
        detailedTicket,
        editedTicket: upravene,
        soubeh: zakladPokusu && zakladPokusu.id === detailedTicket.id
          ? {
              zaklad: zakladPokusu,
              vynechat: drzeneKlice(dirtyFlagsRef.current, zapisZakazkyBezi(detailedTicket.id, evidenceZapisu())),
              naseZapisy: naseZapisyRef.current,
              onKonflikt: ({ zDb, zmeny, konflikty }) => {
                const prepise = poleZFormulare(konflikty, upravene);
                if (prepise.length === 0 && pokus < 2) {
                  znovu.zDb = zDb;
                  return;
                }
                // Detail ukáže, jak zakázka teď vypadá (stav, opravy od kolegy); formulář zůstává.
                cerstvaSRozepsanym(zDb);
                setKonfliktUpravy({ zDb, zmeny: zmeny.length > 0 ? zmeny : konflikty, prepise, autor: null });
                if (!activeServiceId) return;
                void nactiAutoraZmen({
                  serviceId: activeServiceId,
                  ticketId: zDb.id,
                  mojeId,
                  od: zakladPokusu.updatedAt ?? null,
                  sloupce: (zmeny.length > 0 ? zmeny : konflikty).flatMap((p) => p.sloupce),
                  znamaJmena: new Map(kolegoveVDetailu.map((k) => [k.userId, k.jmeno])),
                }).then((autor) => {
                  setKonfliktUpravy((k) => (k && k.zDb === zDb ? { ...k, autor } : k));
                });
              },
            }
          : undefined,
        onSuccess: (updatedTicket) => {
          setIsEditing(false);
          setEditedTicket({});
          zakladUpravyRef.current = null;
          if (updatedTicket.updatedAt) naseZapisyRef.current.add(updatedTicket.updatedAt);
          // Aktualizovat původní hodnotu po úspěšném uložení
          originalTicketRef.current = JSON.parse(JSON.stringify(updatedTicket));
          // Reset dirty flags after successful save
          setDirtyFlags({
            diagnosticText: false,
            diagnosticPhotos: false,
            performedRepairs: false,
          });
          // Opravy po neúspěšném okamžitém zápisu jsou teď v databázi.
          neulozeneOpravyRef.current.delete(updatedTicket.id);
        },
        /* Souběžná úprava: zakázka se načte znovu (kvůli `version`, jinak by
           každé další uložení narazilo na stejný konflikt), ale režim úprav
           zůstává a rozepsané změny s ním. Dřív se tu volal `onSuccess`, který
           je zahodil – uživatel dostal hlášku „zkontrolujte a uložte znovu“
           nad formulářem, kde už jeho práce nebyla. */
        onConflict: (refreshedTicket) => {
          originalTicketRef.current = JSON.parse(JSON.stringify(refreshedTicket));
        },
        onQueued: () => {
          zapisSkoncilVeFronteRef.current = true;
        },
      });
      if (!znovu.zDb) return ok;
      detailedTicket = cerstvaSRozepsanym(znovu.zDb);
      zaklad = znovu.zDb;
    }
  }, [editedTicket, saveTicketChangesAction, activeServiceId, uiCfg.orders.customerPhoneRequired, evidenceZapisu, kolegoveVDetailu, mojeId, cerstvaSRozepsanym, neulozeneOpravyRef]);

  /** Úprava přepsala jméno i telefon – čeká se, jestli jde o jiného člověka (src/lib/jinyZakaznik.ts). */
  const [dotazJinyZakaznik, setDotazJinyZakaznik] = useState<{ ticketId: string; pred: string; po: string } | null>(null);

  const saveTicketChanges = useCallback(async (): Promise<boolean> => {
    const zaklad = isEditing ? zakladUpravyRef.current : null;
    if (detailedTicket && zaklad?.id === detailedTicket.id && moznaJinyZakaznik(zaklad, editedTicket)) {
      setDotazJinyZakaznik({ ticketId: detailedTicket.id, pred: zaklad.customerName, po: (editedTicket.customerName ?? "").trim() });
      return false;
    }
    return ulozZakazku(detailedTicket, zaklad);
  }, [ulozZakazku, detailedTicket, isEditing, editedTicket]);

  const ulozStejnehoZakaznika = useCallback(async () => {
    setDotazJinyZakaznik(null);
    await ulozZakazku(detailedTicket, zakladUpravyRef.current);
  }, [ulozZakazku, detailedTicket]);

  /** Jiný člověk: najít jeho kartu podle telefonu, nebo ji založit, a uložit zakázku k ní. */
  const ulozJinehoZakaznika = useCallback(async () => {
    const zaklad = zakladUpravyRef.current;
    if (!detailedTicket || !zaklad || !supabase || !activeServiceId) return;
    const vlastni = upravyProJinehoZakaznika(zaklad, editedTicket, null);
    const id = await ensureCustomerIdForTicketSnapshot({
      customer_name: vlastni.customerName?.trim() || null,
      customer_phone: telefonProKartu(vlastni.customerPhone ?? ""),
      customer_email: vlastni.customerEmail || null,
      customer_company: vlastni.customerCompany || null,
      customer_ico: vlastni.customerIco || null,
      customer_address_street: vlastni.customerAddressStreet || null,
      customer_address_city: vlastni.customerAddressCity || null,
      customer_address_zip: vlastni.customerAddressZip || null,
    }, activeServiceId);
    const { data: karta } = id
      ? await (supabase.from("customers") as any).select(SLOUPCE_KARTY).eq("id", id).eq("service_id", activeServiceId).maybeSingle()
      : { data: null };
    if (!karta) throw new Error(tr("Kartu nového zákazníka se nepodařilo najít ani založit. Zakázka se neuložila, zkuste to znovu."));
    const upravene = upravyProJinehoZakaznika(zaklad, editedTicket, karta as KartaZakaznika);
    // Do formuláře taky: po neúspěšném uložení se už neptat a nic neztratit.
    setEditedTicket(upravene);
    setDotazJinyZakaznik(null);
    const ok = await ulozZakazku(detailedTicket, zaklad, upravene);
    if (ok && !zapisSkoncilVeFronteRef.current) showToast(tr("Zakázka je teď u zákazníka {customerName}.", { customerName: upravene.customerName ?? "" }), "success");
  }, [detailedTicket, editedTicket, activeServiceId, ulozZakazku]);

  /* Upozornění platí jen během úprav; po uložení nebo zrušení by dál mátlo. */
  useEffect(() => {
    if (!isEditing && !isEditingClaim) skryjHlasku(tr("Máte neuložené změny. Uložte nebo zrušte úpravy."));
  }, [isEditing, isEditingClaim]);

  /*
   * Rozdělaná úprava patří jedné zakázce (reklamaci). Detail jde přepnout
   * i bez zavření – ⌘K, číslo v chatu, odkaz na reklamaci – a formulář pak
   * zůstal otevřený nad jinou zakázkou: Uložit do ní zapsalo cizího zákazníka
   * i zařízení. Přepsaný formulář proto přepnutí zastaví, nepřepsaný se zavře.
   */
  const upravaZmenena = isEditing && formularZmenen(formularZakazkyRef.current, editedTicket as Record<string, unknown>);
  const upravaReklamaceZmenena = isEditingClaim && formularZmenen(formularReklamaceRef.current, editedClaim as Record<string, unknown>);
  useLayoutEffect(() => {
    neulozeneUpravyBraniRef.current = ({ ticketId, claimId }) =>
      (upravaZmenena && !!detailId && ticketId !== detailId) || (upravaReklamaceZmenena && !!detailClaimId && claimId !== detailClaimId);
  });
  useLayoutEffect(() => {
    const zakazka = isEditing ? zakladUpravyRef.current?.id ?? null : null;
    const reklamace = isEditingClaim ? upravaReklamaceIdRef.current : null;
    const jinam = !!detailId || !!detailClaimId;
    if (zakazka && detailId !== zakazka) {
      if (upravaZmenena && jinam && cloudTicketsRef.current.some((t) => t.id === zakazka)) {
        setDetailClaimId(null);
        setDetailId(zakazka);
        showToast(tr("Máte neuložené změny. Uložte nebo zrušte úpravy."), "error");
      } else {
        setIsEditing(false);
        setEditedTicket({});
      }
    } else if (reklamace && detailClaimId !== reklamace) {
      if (upravaReklamaceZmenena && jinam && cloudClaims.some((c) => c.id === reklamace)) {
        setDetailId(null);
        setDetailClaimId(reklamace);
        showToast(tr("Máte neuložené změny. Uložte nebo zrušte úpravy."), "error");
      } else {
        setIsEditingClaim(false);
        setEditedClaim({});
      }
    }
    // Rozhoduje se jen při přepnutí detailu, ne při každém písmenu.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detailId, detailClaimId]);

  const handleCloseDetail = useCallback(async () => {
    devLog("[Close] clicked - about to save?");

    /* Neodeslaný interní komentář: dřív zavření detailu text tiše zahodilo
       a obsluha si myslela, že komentář napsala (8. 12. 2026). Zeptat se. */
    const komentarZakazky = detailId ?? null;
    if (!zavritBezKomentareRef.current && komentarZakazky && (commentDraftByTicket[komentarZakazky] ?? "").trim()) {
      setNeodeslanyKomentar(komentarZakazky);
      return;
    }
    zavritBezKomentareRef.current = false;
    
    // Předvyplněný formulář Upravit bez přepsaného pole není neuložená změna.
    if (upravaZmenena || upravaReklamaceZmenena) {
      showToast(tr("Máte neuložené změny. Uložte nebo zrušte úpravy."), "error");
      prejitNaRef.current = null;
      return;
    }
    if (isEditing) {
      setIsEditing(false);
      setEditedTicket({});
      zakladUpravyRef.current = null;
    }

    // Odložený zápis oprav (cena, náklady) nesmí čekat, až se detail zavře.
    dokoncitOdlozeneZapisyOprav();
    // Totéž u zákroků reklamace. Když zápis trvale selže (hlášku ukázal
    // updateClaim), detail zůstane otevřený i se zákroky na obrazovce.
    if (detailClaimId && !(await ulozZakrokyHned())) { prejitNaRef.current = null; return; }

    const hasDirtyAutoSave = dirtyFlags.diagnosticText || dirtyFlags.diagnosticPhotos || dirtyFlags.performedRepairs;
    if (hasDirtyAutoSave) {
      try {
        const saved = await saveTicketChanges();
        if (!saved) {
          prejitNaRef.current = null;
          return;
        }
        // Nad změnou, která teprve čeká ve frontě, by „uloženo“ byla lež.
        if (!zapisSkoncilVeFronteRef.current) showToast(tr("Změny uloženy"), "success");
      } catch (err) {
        showToast(tr("Chyba při ukládání změn: {chyba}", { chyba: err instanceof Error ? err.message : tr("Neznámá chyba") }), "error");
        prejitNaRef.current = null;
        return;
      }
    }

    // Šipka další/předchozí: všechno je uložené, místo zavření otevřít sousední zakázku.
    const dalsiZakazka = prejitNaRef.current;
    prejitNaRef.current = null;
    if (dalsiZakazka) {
      setDetailClaimId(null);
      setIsEditingClaim(false);
      setEditedClaim({});
      setDetailId(dalsiZakazka);
      return;
    }

    const page = returnToPage;
    const customerId = returnToCustomerIdRef.current;
    setDetailId(null);
    setDetailClaimId(null);
    setIsEditingClaim(false);
    setEditedClaim({});
    setReturnToPage(null);
    returnToCustomerIdRef.current = undefined;
    if (page && onReturnToPage) {
      onReturnToPage(page, customerId);
    }
  }, [saveTicketChanges, returnToPage, onReturnToPage, dirtyFlags, isEditing, upravaZmenena, upravaReklamaceZmenena, dokoncitOdlozeneZapisyOprav, detailClaimId, ulozZakrokyHned, detailId, commentDraftByTicket]);
  useEffect(() => { handleCloseDetailRef.current = handleCloseDetail; }, [handleCloseDetail]);

  // Escape: zavřít detail/modal; v capture phase + preventDefault, aby v fullscreen neukončil fullscreen
  useEffect(() => {
    const onKey = async (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const hasSomethingToClose = !!photoLightbox || smsPanelOpen || ticketHistoryModalOpen || claimHistoryModalOpen || novaReklamaceOtevrena || !!detailId || !!detailClaimId || isNewOpen;
      if (!hasSomethingToClose) return;
      /* Zvětšená fotka leží nade vším (portál, z-index 10002). Dřív ji tenhle
         handler neznal: v capture fázi zastavil událost dřív, než k ní došla,
         a místo fotky zavřel celý detail. */
      if (photoLightbox) {
        e.preventDefault();
        e.stopPropagation();
        setPhotoLightbox(null);
        return;
      }
      // Otevřená nabídka (našeptávač, stavy, Tisk, ⋯) si Escape zpracuje sama – nezavírat kvůli ní celé okno.
      if (document.querySelector('[role="listbox"], [role="menu"], [data-escape-vlastni]')) return;
      e.preventDefault();
      e.stopPropagation();
      if (smsPanelOpen) {
        setSmsPanelOpen(false);
        return;
      }
      if (ticketHistoryModalOpen) {
        setTicketHistoryModalOpen(false);
        return;
      }
      if (claimHistoryModalOpen) {
        setClaimHistoryModalOpen(false);
        return;
      }
      // Nová reklamace leží i nad detailem (zakládá se z jeho nabídky „…“).
      if (novaReklamaceOtevrena) {
        zavriNovouReklamaci();
        return;
      }
      if (detailId || detailClaimId) {
        await handleCloseDetail();
      } else if (isNewOpen) {
        setIsNewOpen(false);
        setCustomerMatchDecision("undecided");
        setMatchedCustomer(null);
        lastLookupPhoneNormRef.current = null;
        if (phoneLookupDebounceTimerRef.current) {
          clearTimeout(phoneLookupDebounceTimerRef.current);
          phoneLookupDebounceTimerRef.current = null;
        }
      }
    };
    window.addEventListener("keydown", onKey, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [photoLightbox, smsPanelOpen, detailId, detailClaimId, isNewOpen, ticketHistoryModalOpen, claimHistoryModalOpen, handleCloseDetail, novaReklamaceOtevrena, zavriNovouReklamaci]);

  // Zamykání scrollu za modalem – body i hlavní oblast (main) scrollují, obě musí být zamčené
  useEffect(() => {
    if (!detailId && !detailClaimId) return;
    const prevBody = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const main = document.querySelector("main");
    if (main instanceof HTMLElement) {
      main.style.overflow = "hidden";
    }
    return () => {
      document.body.style.overflow = prevBody;
      if (main instanceof HTMLElement) {
        main.style.overflow = "auto";
      }
    };
  }, [detailId, detailClaimId]);

  useEffect(() => {
    if (!detailedTicket) return;
    return registerShortcut("order_print", () => printTicket(detailedTicket, activeServiceId), { priority: 20 });
  }, [detailedTicket, activeServiceId, session?.user?.id]);

  // Enter v náhledu zakázky při úpravách = Uložit a zavřít (kromě textarea, kde Enter = nový řádek)
  useEffect(() => {
    /* Otevřený příjem leží nad detailem a Enter (i ⌘/Ctrl+Enter = Vytvořit
       zakázku) patří jemu. Dřív se spustilo obojí: vznikla zakázka a zároveň
       se uložil a zavřel detail pod ní. */
    if (!detailId || !isEditing || isNewOpen || dotazJinyZakaznik) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Enter") return;
      const target = e.target as Node | null;
      if (target && typeof (target as HTMLElement).tagName === "string" && (target as HTMLElement).tagName === "TEXTAREA") return;
      e.preventDefault();
      saveTicketChanges().then((ok) => {
        if (!ok) return;
        if (!zapisSkoncilVeFronteRef.current) showToast(tr("Změny uloženy"), "success");
        const page = returnToPage;
        const customerId = returnToCustomerIdRef.current;
        setDetailId(null);
        setReturnToPage(null);
        returnToCustomerIdRef.current = undefined;
        if (page && onReturnToPage) onReturnToPage(page, customerId);
      });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [detailId, isEditing, isNewOpen, dotazJinyZakaznik, saveTicketChanges, returnToPage, onReturnToPage]);

  /** Vyplní formulář Upravit ze zakázky a zapamatuje si ji jako základ pro kontrolu souběhu. */
  const naplnFormular = useCallback((detailedTicket: TicketEx) => {
    zakladUpravyRef.current = detailedTicket;
    setKonfliktUpravy(null);
    const formular = {
      customerName: detailedTicket.customerName,
      customerPhone: detailedTicket.customerPhone || "",
      customerEmail: detailedTicket.customerEmail || "",
      customerAddressStreet: detailedTicket.customerAddressStreet || "",
      customerAddressCity: detailedTicket.customerAddressCity || "",
      customerAddressZip: detailedTicket.customerAddressZip || "",
      customerCompany: detailedTicket.customerCompany || "",
      customerIco: detailedTicket.customerIco || "",
      customerInfo: detailedTicket.customerInfo || "",
      deviceLabel: detailedTicket.deviceLabel,
      serialOrImei: detailedTicket.serialOrImei || "",
      devicePasscode: detailedTicket.devicePasscode || "",
      deviceCondition: detailedTicket.deviceCondition || "",
      deviceAccessories: detailedTicket.deviceAccessories || "",
      warrantyClaim: detailedTicket.warrantyClaim ?? null,
      purchaseDate: detailedTicket.purchaseDate || "",
      purchaseProof: detailedTicket.purchaseProof || "",
      requestedRepair: detailedTicket.requestedRepair || detailedTicket.issueShort || "",
      handoffMethod: detailedTicket.handoffMethod || "",
      handbackMethod: detailedTicket.handbackMethod || "",
      deviceNote: detailedTicket.deviceNote || "",
      externalId: detailedTicket.externalId || "",
      estimatedPrice: detailedTicket.estimatedPrice,
      expectedCompletionAt: (detailedTicket as any).expected_completion_at ?? null,
    };
    formularZakazkyRef.current = formular;
    setEditedTicket(formular as any);
    setIsEditing(true);
  }, []);

  /** Upravit: když už upravuje kolega, nejdřív se zeptat (nezakazovat – presence může lhát). */
  const startEditing = useCallback(() => {
    if (!detailedTicket) return;
    const upravujici = kolegoveVDetailu.find((k) => k.upravuje);
    if (upravujici) {
      setDotazKolegaUpravuje({ ticketId: detailedTicket.id, jmeno: upravujici.jmeno, od: upravujici.od });
      return;
    }
    naplnFormular(detailedTicket);
  }, [detailedTicket, kolegoveVDetailu, naplnFormular]);

  /**
   * Konflikt → Přepsat: uloží formulář nad čerstvou verzí. Pole mimo
   * formulář (stav, opravy) se vezmou z databáze, takže se přepíše jen to,
   * co dialog vyjmenoval. Základem je řádek, který dialog ukázal – kdyby
   * mezitím přišla další změna, dialog se ukáže znovu.
   */
  const prepsatKonflikt = useCallback(async () => {
    const k = konfliktUpravy;
    if (!k) return;
    /* V paměti je řádek z dialogu sloučený s rozdělaným (viz onKonflikt),
       případně novější z realtime – o ten se uložení opře. */
    const vPameti = cloudTicketsRef.current.find((t) => t.id === k.zDb.id);
    const cerstva = vPameti?.uplna && (vPameti.version ?? 0) >= (k.zDb.version ?? 0) ? vPameti : cerstvaSRozepsanym(k.zDb);
    setKonfliktUpravy(null);
    const ok = await ulozZakazku(cerstva, k.zDb);
    if (ok && !zapisSkoncilVeFronteRef.current) showToast(tr("Změny uloženy"), "success");
  }, [konfliktUpravy, cerstvaSRozepsanym, ulozZakazku, cloudTicketsRef]);

  /** Konflikt → Načíst jeho verzi: zahodit rozepsaný formulář a vyplnit ho znovu z databáze. */
  const nacistKonflikt = useCallback(async () => {
    const k = konfliktUpravy;
    if (!k) return;
    const zDb = (await refetchTicketById(k.zDb.id)) ?? k.zDb;
    const cerstva = cerstvaSRozepsanym(zDb);
    originalTicketRef.current = JSON.parse(JSON.stringify(cerstva));
    naplnFormular(cerstva);
    setKonfliktUpravy(null);
    showToast(tr("Načtena aktuální verze zakázky, rozepsané úpravy formuláře jsou zahozené."), "info");
  }, [konfliktUpravy, refetchTicketById, cerstvaSRozepsanym, naplnFormular]);

  // Konec úprav (Uložit, Zrušit) – základ patří jen k probíhajícím úpravám.
  useEffect(() => {
    if (!isEditing) zakladUpravyRef.current = null;
  }, [isEditing]);

  useEffect(() => {
    openNewOrderRef.current = openNewOrder;
    startEditingRef.current = startEditing;
    saveTicketChangesRef.current = saveTicketChanges;
    detailIdRef.current = detailId;
    isEditingRef.current = isEditing;
  });

  /**
   * Zkratky stránky Zakázky. Priorita 10 – přebijí globální navigaci, ale jen
   * dokud je stránka vidět (App drží Orders namountované i skryté).
   */
  useEffect(() => {
    const naStrance = () => !closeDetailWhen;
    const offs = [
      registerShortcut("orders_search", () => searchInputRef.current?.focus(), {
        priority: 10,
        allowInInput: true,
        enabled: naStrance,
      }),
      registerShortcut("orders_new", () => openNewOrderRef.current(), { priority: 10, enabled: naStrance }),
      registerShortcut("order_detail_edit", () => startEditingRef.current(), {
        priority: 10,
        enabled: () => naStrance() && !!detailIdRef.current && !isEditingRef.current,
      }),
      registerShortcut("order_detail_save", () => saveTicketChangesRef.current(), {
        priority: 10,
        allowInInput: true,
        enabled: () => naStrance() && !!detailIdRef.current && isEditingRef.current,
      }),
    ];
    return () => { for (const off of offs) off(); };
  }, [closeDetailWhen]);

  const createTicket = () => {
    setSubmitAttempted(true);
    if (!canCreate) {
      focusFirstInvalidField();
      return;
    }

    const chosenBranch = branchById(newDraft.branchId) ?? branchForNew;
    const rezervaceId = newDraft.rezervaceId;
    const objednavkaId = newDraft.objednavkaId;
    createTicketAction({
      newDraft,
      branch: chosenBranch ? { id: chosenBranch.id, code: chosenBranch.code } : null,
      customerMatchDecision,
      draftCaptureToken: draftCaptureTokenRef.current ?? undefined,
      pravidlaFiremZapnuta,
      onSuccess: async (tickets) => {
        draftCaptureTokenRef.current = null;
        setDraftCapturePreviewUrls([]);
        setDraftCaptureLiveCount(0);
        setNewDraft(defaultDraft());
        setIsNewOpen(false);
        setSubmitAttempted(false);
        setCustomerMatchDecision("undecided");
        setMatchedCustomer(null);
        lastLookupPhoneNormRef.current = null;
        if (phoneLookupDebounceTimerRef.current) {
          clearTimeout(phoneLookupDebounceTimerRef.current);
          phoneLookupDebounceTimerRef.current = null;
        }
        safeSaveDraft(null);
        window.dispatchEvent(new CustomEvent("jobsheet:draft-count", { detail: { count: 0 } }));
        const first = tickets[0];
        if (first) setDetailId(first.id);
        if (first && rezervaceId) {
          nastavStavRezervace(rezervaceId, "converted", first.id)
            .then((zmeneno) => {
              if (!zmeneno) showToast(tr("Rezervaci mezitím někdo vyřídil; zakázka je založená."), "info");
              window.dispatchEvent(new CustomEvent("jobsheet:rezervace-zmena"));
            })
            .catch((e) => {
              devLog("[rezervace] označení převedené selhalo", e);
              showToast(tr("Zakázka je založená, ale rezervaci se nepodařilo označit jako vyřízenou. Vyřiďte ji prosím v kalendáři."), "error");
            });
        }
        // Objednávka z webu → převedená; web dostane webhook order.converted
        // (posílá se hned, jinak do minuty cronem).
        if (first && objednavkaId) {
          const sid = activeServiceId;
          prevedObjednavku(objednavkaId, first.id)
            .then(async (zmeneno) => {
              if (!zmeneno) showToast(tr("Objednávku mezitím někdo vyřídil; zakázka je založená."), "info");
              window.dispatchEvent(new CustomEvent("jobsheet:objednavky-zmena"));
              if (zmeneno && sid) void odesliWebhookyHned(sid);
              // Převod mohl na zakázku zapsat elektronický souhlas (a zvednout
              // verzi) – bez znovunačtení by první uložení detailu hlásilo konflikt.
              if (zmeneno) {
                const plna = await refetchTicketById(first.id);
                if (plna) setCloudTickets((prev) => prev.map((t) => (t.id === plna.id ? sloucZakazkuZDb(t, plna, evidenceZapisu(), plna.id, ["performedRepairs"]) : t)));
              }
            })
            .catch((e) => {
              devLog("[objednavky] převod selhal", e);
              showToast(tr("Zakázka je založená, ale objednávku se nepodařilo označit jako převedenou."), "error");
            });
        }
        const config = await konfiguraceTisku(activeServiceId);
        // Víc zařízení najednou = víc zakázek a každá potřebuje svůj list. Tiskne se
        // postupně, ať vyjedou ve stejném pořadí, v jakém se zadaly.
        void (async () => {
          for (const t of tickets) {
            if (config?.autoPrint?.ticketListOnCreate) {
              await printTicket(t, activeServiceId);
              // Zápůjčka zadaná při příjmu: smlouva se tiskne hned za zakázkovým listem.
              if (t.loaner) await printZapujcku(t, activeServiceId);
            }
            if (config?.autoPrint?.warrantyOnCreate) await printWarranty(t, activeServiceId);
          }
        })();
        if (activeServiceId) {
          for (const t of tickets) void runTicketCreatedAutomations(activeServiceId, t.id);
        }
        // Opravy vybrané už při příjmu: díly se rezervují po vzniku zakázky.
        void (async () => {
          const shortages = new Map<string, ReserveShortage>();
          for (const t of tickets) {
            for (const r of t.performedRepairs ?? []) {
              if (!r.productIds || r.productIds.length === 0) continue;
              const res = await reserveEntryProducts(t.id, r.id, r.productIds);
              for (const s of res?.shortages ?? []) shortages.set(s.productId, s);
            }
          }
          toastReserveShortages(Array.from(shortages.values()));
        })();
      },
    });
  };

  createTicketRef.current = createTicket;

  /**
   * „Není to reklamace → založit zakázku“: nová zakázka (Přijato) stejnou
   * cestou jako příjem (useOrderActions.createTicket – číslo z
   * dalsi_cislo_zakazky, zákazník, přijímací fotky), reklamace se uzavře
   * systémovým stavem Převedeno na zakázku s odkazem na zakázku.
   */
  const prevadimReklamaciRef = useRef(false);
  const prevedReklamaciNaZakazku = async (claim: WarrantyClaimRow) => {
    const lze = lzePrevestNaZakazku(claim, isFinal);
    if (!lze.ok) {
      showToast(lze.duvod, "error");
      return;
    }
    // Dvojklik / druhé potvrzení během zakládání by udělalo dvě zakázky.
    if (prevadimReklamaciRef.current) return;
    prevadimReklamaciRef.current = true;
    // Rozepsané zákroky jdou do nové zakázky – musí být v reklamaci dřív.
    if (claim.id === detailClaimId && claimResolutionDraft !== null) {
      await ulozZakrokyHned();
      claim = { ...claim, resolution_summary: zakrokyDoSloupce(claimResolutionDraft) };
    }
    // Pojistka se uvolní až po uzavření reklamace (onSuccess běží po návratu createTicket).
    let zalozeno = false;
    try {
      const zdroj = claim.source_ticket_id ? await zajistiPlnouZakazku(claim.source_ticket_id) : null;
      const handoff = getHandoffOptions();
      const draft = reklamaceNaZakazku(claim, {
        handoffDefault: handoff.receiveMethods.includes("Osobně") ? "Osobně" : "", // bez-prekladu: uložená hodnota
        handbackDefault: handoff.returnMethods.includes("Osobně") ? "Osobně" : "", // bez-prekladu: uložená hodnota
        zdrojKod: zdroj?.code ?? null,
        // Diagnostika reklamace se píše do zdrojové zakázky (DetailReklamace).
        zdrojDiagnostika: zdroj?.uplna ? (zdroj.diagnosticText ?? null) : null,
        zakroky: parseClaimResolutionItems(claim.resolution_summary ?? null),
      });
      const pobocka = branchById(claim.branch_id) ?? branchForNew;
      zalozeno = await createTicketAction({
        // Placená oprava z reklamace patří stejné firmě jako reklamace.
        newDraft: { ...draft, firmaId: claim.firma_id ?? null },
        branch: pobocka ? { id: pobocka.id, code: pobocka.code } : null,
        customerMatchDecision: claim.customer_id ? "accepted" : "undecided",
        onSuccess: async (tickets) => {
          const t = tickets[0];
          if (!t) {
            prevadimReklamaciRef.current = false;
            return;
          }
          const uzavrena = await oznacPrevedeni(claim, t);
          // Komentáře jen při prvním (úspěšném) převodu – druhý člověk v souběhu by je zdvojil.
          if (uzavrena) await prekopirujKomentare(claim, t.id);
          prevadimReklamaciRef.current = false;
          if (uzavrena) setCloudClaims((p) => p.map((c) => (c.id === claim.id ? uzavrena : c)));
          void refetchClaims();
          setIsEditingClaim(false);
          setEditedClaim({});
          setDetailClaimId(null);
          setDetailId(t.id);
          if (uzavrena) showToast(tr("Reklamace {code} je převedená na zakázku {code2}", { code: claim.code, code2: t.code ?? "" }), "success");
          const config = await konfiguraceTisku(activeServiceId);
          if (config?.autoPrint?.ticketListOnCreate) printTicket(t, activeServiceId).then(() => {});
          if (activeServiceId) void runTicketCreatedAutomations(activeServiceId, t.id);
        },
      });
    } finally {
      if (!zalozeno) prevadimReklamaciRef.current = false;
    }
  };
  const muzePrevestReklamaci =
    !!detailedClaim && hasCapability("can_manage_tickets_basic") && lzePrevestNaZakazku(detailedClaim, isFinal).ok;

  /**
   * Diagnostický protokol z detailu reklamace. Diagnostika reklamace se
   * zapisuje do napojené (původní) zakázky, takže se tiskne její protokol
   * s tím, co je právě na obrazovce – s číslem reklamace v hlavičce a číslem
   * zakázky jako „Původní zakázka“.
   */
  const tiskDiagnostikyReklamace = async (action: DocMode) => {
    const id = detailedClaim?.source_ticket_id;
    if (!id) return;
    // Rozepsaný text se dopíše do databáze; tiskne se verze z obrazovky.
    dokoncitOdlozeneZapisyOprav();
    const zakazka = await zajistiPlnouZakazku(id);
    if (!zakazka) {
      showToast(tr("Napojenou zakázku se nepodařilo načíst."), "error");
      return;
    }
    if (!zakazka.diagnosticText?.trim() && !(zakazka.diagnosticPhotos?.length) && !(zakazka.diagnosticPhotosBefore?.length)) {
      showToast(tr("Reklamace zatím nemá diagnostiku."), "info");
      return;
    }
    // Číslo reklamace v hlavičce, původní zakázka pod ním (řádek „Původní zakázka“).
    const cisla = detailedClaim?.code
      ? { number: detailedClaim.code, relatedNumber: zakazka.code ?? undefined, prijato: detailedClaim.received_at ?? detailedClaim.created_at }
      : undefined;
    if (action === "print") await printDiagnosticProtocol(zakazka, activeServiceId, cisla);
    else await exportDiagnosticProtocolToPDF(zakazka, activeServiceId, cisla);
  };

  /**
   * Tisk / export z hlavičky detailu reklamace: „Přijetí reklamace“ při
   * příjmu, „Výdejka reklamace“ s provedenými zákroky při vrácení zařízení.
   */
  const runClaimDocument = async (action: DocMode, docType: "prijemka_reklamace" | "vydejka_reklamace" = "prijemka_reklamace", claimId?: string) => {
    // Z karty v seznamu přijde id reklamace; otevřený detail nemusí být ta samá.
    const zDetailu = !claimId || claimId === detailedClaim?.id;
    const zaklad = zDetailu ? detailedClaim : cloudClaims.find((c) => c.id === claimId);
    if (!zaklad) return;
    const sid = activeServiceId ?? undefined;
    if (!sid) {
      showToast(tr("Vyberte servis pro tisk."), "error");
      return;
    }
    // Rozepsané zákroky se před tiskem dopíšou; tiskne se to, co je na
    // obrazovce, i kdyby zápis čekal ve frontě na spojení.
    if (zDetailu) await ulozZakrokyHned();
    const claim: WarrantyClaimRow =
      zDetailu && claimResolutionDraft !== null ? { ...zaklad, resolution_summary: zakrokyDoSloupce(claimResolutionDraft) } : zaklad;
    const original = (cloudTickets.find((t) => t.id === claim.source_ticket_id) ??
      (serverSeznamRef.current && claim.source_ticket_id ? (await zajistiPlnouZakazku(claim.source_ticket_id)) ?? undefined : undefined)) as TicketEx | undefined;
    // Údaje pobočky reklamace mají přednost (stejně jako u zakázkových dokladů).
    // Datum výdejky je den vyřízení reklamace (i při pozdějším dotisku); bez něj je to
    // dnešek. Záruka na provedené úkony má délku z Nastavení.
    const zarukaMesicu = docType === "vydejka_reklamace" ? await zarukaZNastaveniProTisk(sid, [], claim.customer_ico) : undefined;
    // Nenačtená firma reklamace nesmí potichu skončit jako hlavní firma.
    let firmaReklamace;
    try {
      firmaReklamace = await zajistiFirmuDokladu(sid, claim.firma_id);
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e), "error");
      return;
    }
    const data = claimDocumentData(
      claim,
      companyDataForFirma(companyDataForBranch(safeLoadCompanyData(), getCachedBranch(sid, claim.branch_id)), firmaReklamace),
      original?.code ?? "",
      docType === "vydejka_reklamace" ? { warrantyMonths: zarukaMesicu, releasedAt: claim.completed_at ?? new Date().toISOString() } : undefined
    );
    const soubor = docType === "vydejka_reklamace" ? `vydejka-reklamace-${claim.code}.pdf` : `prijemka-reklamace-${claim.code}.pdf`;
    if (isWeb()) {
      await runWebDocument(action, docType, sid, data);
      return;
    }
    await runDesktopDocument(action, docType, sid, data, soubor);
  };

  // ⌘/Ctrl+Enter v okně Nová zakázka = Vytvořit zakázku
  useEffect(() => {
    if (!isNewOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey)) return;
      e.preventDefault();
      createTicketRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isNewOpen]);

  const toCardData = useCallback((t: (typeof filtered)[number]): TicketCardData => ({
    id: t.id,
    code: t.code,
    customerName: t.customerName,
    customerPhone: t.customerPhone,
    deviceLabel: t.deviceLabel,
    serialOrImei: t.serialOrImei,
    issueShort: t.issueShort,
    technik: pridelovaniTechnika ? clenove.jmeno(t.assignedTo) : null,
    // Šedý štítek: odkud zakázka je, když to není vybraná pobočka (v pohledu
    // „Všechny pobočky“ vždy). Oranžový: kde fyzicky je, když ne doma.
    pobocka: hasBranches && t.branchId && t.branchId !== activeBranchId ? (branchById(t.branchId)?.name ?? null) : null,
    umisteni: zasilkyZapnuty && hasBranches ? stitekUmisteni(umisteniZakazky(t), (id) => branchById(id)?.name ?? tr("jiná pobočka"), (z) => odkudCestuji.get(z)) : null,
    umisteniVaruje: zasilkyZapnuty && hasBranches ? dniBezZmenyJinde(t, nastaveniZasilek.upozorneniDni) : null,
    requestedRepair: t.requestedRepair,
    createdAt: t.createdAt,
    status: (t.status as any) ?? statusById[t.id] ?? null,
    veStavuDni: dniVeStavu({ status: (t.status as any) ?? statusById[t.id] ?? null, statusChangedAt: t.statusChangedAt }, nastaveniDniVeStavu),
    discountType: t.discountType,
    discountValue: t.discountValue,
    performedRepairs: t.performedRepairs,
    expectedDoneAt: t.expectedDoneAt,
    termin: terminById.get(t.id) ?? null,
    // Číslo faktury, která zakázku kryje (i souhrnná); záloha štítek nemá.
    faktura: stitekFaktury(fakturaByTicketId[t.id]),
    vratitZapujcku: zapujckaKVraceni(t.id, (t.status as any) ?? statusById[t.id] ?? null, t.loaner)?.nazev ?? null,
  }), [zapujckaKVraceni, statusById, pridelovaniTechnika, clenove, zasilkyZapnuty, hasBranches, branchById, activeBranchId, nastaveniZasilek.upozorneniDni, fakturaByTicketId, odkudCestuji, terminById, nastaveniDniVeStavu]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {/* Objednávky z webu (API, formulář) – bez objednávek se neukazuje. */}
      <PrichoziObjednavky
        activeServiceId={activeServiceId}
        onOpenTicket={(id) => setDetailId(id)}
        onOpenClaim={(id) => { setDetailId(null); setDetailClaimId(id); }}
      />
      <SeznamZakazek
        activeServiceId={activeServiceId}
        isAdmin={isAdmin}
        ticketIds={ticketIds}
        searchInputRef={searchInputRef}
        query={query}
        setQuery={setQuery}
        openNewOrder={openNewOrder}
        onNovaReklamace={() => novaReklamace.otevri(null)}
        activeGroup={activeGroup}
        setActiveGroup={setActiveGroup}
        groupCounts={groupCounts}
        pridelovaniTechnika={pridelovaniTechnika}
        filtrPresunu={filtrPresunu}
        activeStatusKey={activeStatusKey}
        setActiveStatusKey={setActiveStatusKey}
        statusFilterOptions={statusFilterOptions}
        filtrDlouho={filtrDlouho}
        dalsiFiltry={{ filtry: moznostiDalsichFiltru, vybrane: dalsiFiltry.vybrane, nastav: dalsiFiltry.nastav, zrusVse: dalsiFiltry.zrusVse }}
        claimsSubGroup={claimsSubGroup}
        setClaimsSubGroup={setClaimsSubGroup}
        showSecondaryFiltersRow={showSecondaryFiltersRow}
        quickStatuses={quickStatuses}
        statusesLoading={statusesLoading}
        statusesError={statusesError}
        statusesReady={statusesReady}
        ticketsLoading={ticketsLoading || serverPrvniNacteni}
        ticketsPartial={ticketsPartial}
        ticketsError={ticketsError ?? serverChyba}
        claimsLoading={claimsLoading}
        claimsError={claimsError}
        ordersCfg={uiCfg.orders}
        statuses={statuses}
        getByKey={getByKey}
        normalizeStatus={normalizeStatus}
        statusById={statusById}
        toCardData={toCardData}
        filtered={filtered}
        combinedList={combinedList}
        showClaimsInOrdersList={showClaimsInOrdersList}
        paginatedTickets={paginatedTickets}
        paginatedClaims={paginatedClaims}
        paginatedCombined={paginatedCombined}
        aktivniReklamace={aktivniReklamace}
        pageSize={pageSize}
        listLength={listLength}
        effectivePageSize={effectivePageSize}
        totalOrdersPages={totalOrdersPages}
        ordersPage={ordersPage}
        setOrdersPage={setOrdersPage}
        zadneZakazky={
          rezimStrankovani === "zapnuto"
            ? groupCounts.all === 0 && groupCounts.presun === 0 && !activeStatusKey && !query.trim()
            : cloudTickets.length === 0
        }
        zadneReklamace={cloudClaims.length === 0}
        setDetailId={setDetailId}
        setDetailClaimId={setDetailClaimId}
        setTicketStatus={setTicketStatus}
        setClaimStatus={setClaimStatus}
        statusActionsMap={statusActionsMap}
        canPrintExport={canPrintExport}
        zajistiPlnouZakazku={zajistiPlnouZakazku}
        openQuickPrintTicketRef={openQuickPrintTicketRef}
        setOpenQuickPrintTicket={setOpenQuickPrintTicket}
        tiskReklamace={(claimId, action, docType) => void runClaimDocument(action, docType, claimId)}
        viewersByTicket={viewersByTicket}
        smsPanelOpen={smsPanelOpen}
        detailId={detailId}
        smsUnreadByTicketId={smsUnreadByTicketId}
      />

      {/* ===== Nová zakázka (portál do body, aby fixed byl vůči viewportu,
             ne vůči <main> s transformem – jinak si okno nechá přes sebe
             ležet spodní navigaci a plovoucí "+") ===== */}
      <NovaZakazkaPanel
        typyZarizeni={typyZarizeni}
        moznostiZarizeni={moznostiZarizeni}
        isNewOpen={isNewOpen}
        setIsNewOpen={setIsNewOpen}
        newDraft={newDraft}
        setNewDraft={setNewDraft}
        isNarrow={isNarrow}
        naTelefonu={naTelefonu}
        activeServiceId={activeServiceId}
        serviceName={serviceName}
        hasBranches={hasBranches}
        branches={branches}
        branchForNew={branchForNew}
        firmy={firmy}
        nazevHlavniFirmy={nazevHlavniFirmy}
        firmaPodlePravidel={pravidlaFiremZapnuta ? (dev) => nahledFirmy(pravidlaFirem, firmy, {
          pobockaId: (branchById(newDraft.branchId) ?? branchForNew)?.id ?? null,
          zakaznikId: newDraft.customerId ?? null,
          zakaznikJmeno: newDraft.customerName,
          zakaznikFirma: newDraft.company,
          zarizeni: dev.label,
          predani: dev.predani,
        }) : undefined}
        closeNewOrder={closeNewOrder}
        discardNewOrder={discardNewOrder}
        createTicket={createTicket}
        zakladaSe={zakladaSe}
        canCreate={canCreate}
        submitAttempted={submitAttempted}
        createBlockedReason={createBlockedReason}
        errors={errors}
        showError={showError}
        showDeviceError={showDeviceError}
        newOrderBodyRef={newOrderBodyRef}
        newOrderPhotosBeforeInputRef={newOrderPhotosBeforeInputRef}
        customerPhoneRequired={uiCfg.orders.customerPhoneRequired}
        searchCustomers={searchCustomers}
        applyCustomerMatch={applyCustomerMatch}
        lookupCustomer={lookupCustomer}
        matchedCustomer={matchedCustomer}
        setMatchedCustomer={setMatchedCustomer}
        customerMatchDecision={customerMatchDecision}
        setCustomerMatchDecision={setCustomerMatchDecision}
        lastLookupPhoneNormRef={lastLookupPhoneNormRef}
        phoneLookupDebounceTimerRef={phoneLookupDebounceTimerRef}
        newOrderMoreOpen={newOrderMoreOpen}
        setNewOrderMoreOpen={setNewOrderMoreOpen}
        newOrderCustomerMoreOpen={newOrderCustomerMoreOpen}
        setNewOrderCustomerMoreOpen={setNewOrderCustomerMoreOpen}
        newOrderDeviceMoreOpen={newOrderDeviceMoreOpen}
        setNewOrderDeviceMoreOpen={setNewOrderDeviceMoreOpen}
        expandedDeviceIdx={expandedDeviceIdx}
        setExpandedDeviceIdx={setExpandedDeviceIdx}
        modelsWithHierarchy={modelsWithHierarchy}
        repairsForDeviceLabel={repairsForDeviceLabel}
        dalsiOprava={dalsiOprava}
        setDalsiOprava={setDalsiOprava}
        addManualPlannedRepair={addManualPlannedRepair}
        catalogShowAll={catalogShowAll}
        setCatalogShowAll={setCatalogShowAll}
        togglePlannedRepair={togglePlannedRepair}
        removePlannedRepair={removePlannedRepair}
        nastavPlannedNabidnuto={nastavPlannedNabidnuto}
        pravidlaOdmen={pravidlaOdmen}
        kdyOdmen={kdyOdmenText}
        prednastaveneSlevy={prednastaveneSlevy}
        cloudTickets={cloudTickets}
        dotahniZakazky={dotahniZakazky}
        draftCapturePreviewUrls={draftCapturePreviewUrls}
        setDraftCapturePreviewUrls={setDraftCapturePreviewUrls}
        setDraftCaptureLiveCount={setDraftCaptureLiveCount}
        draftCaptureTokenRef={draftCaptureTokenRef}
        setCaptureQRItems={setCaptureQRItems}
        captureQRLoading={captureQRLoading}
        setCaptureQRLoading={setCaptureQRLoading}
        nahradniZarizeni={nahradniZarizeni}
        pujceneKusy={pujceneKusy}
        aktor={{ id: session?.user?.id ?? null, jmeno: userProfile?.nickname ?? null }}
        skryteSekce={skryteSekce}
      />

      {/* ===== Full detail modal (portal do body, aby fixed byl vůči viewportu, ne main s transform) ===== */}
      <DetailZakazky
        detailId={detailId}
        detailClaimId={detailClaimId}
        detailedTicket={detailedTicket}
        detailedClaim={detailedClaim}
        detailSeNacita={detailSeNacita}
        nedotazenaZakazka={nedotazenaZakazka}
        setNedotazenaZakazka={setNedotazenaZakazka}
        zajistiPlnouZakazku={zajistiPlnouZakazku}
        isEditing={isEditing}
        handleCloseDetail={handleCloseDetail}
        hlavicka={
          <DetailHlavicka
            isNarrow={isNarrow}
            activeServiceId={activeServiceId}
            pokladna={pokladna}
            dopisCenu={dopisCenu}
            detailedClaim={detailedClaim}
            otevrenaZeSeznamu={otevrenaZeSeznamu}
            navigace={detailId && !detailClaimId && sousedeZakazky.pozice > 0 ? { pozice: sousedeZakazky.pozice, celkem: poradiVSeznamu.length, onPredchozi: sousedeZakazky.predchozi ? () => prejdiNaZakazku(sousedeZakazky.predchozi) : undefined, onDalsi: sousedeZakazky.dalsi ? () => prejdiNaZakazku(sousedeZakazky.dalsi) : undefined } : undefined}
            detailedTicket={detailedTicket}
            isEditing={isEditing}
            isEditingClaim={isEditingClaim}
            statuses={statuses}
            getByKey={getByKey}
            isFinal={isFinal}
            normalizeStatus={normalizeStatus}
            statusById={statusById}
            statusActionsMap={statusActionsMap}
            setTicketStatus={setTicketStatus}
            setClaimStatus={setClaimStatus}
            nastaveniDniVeStavu={nastaveniDniVeStavu}
            ticketViewers={ticketViewers}
            kolegoveVDetailu={kolegoveVDetailu}
            hasBranches={hasBranches}
            branchById={branchById}
            setMoveBranchOpen={setMoveBranchOpen}
            firmy={firmy}
            nazevHlavniFirmy={nazevHlavniFirmy}
            onZmenaFirmy={zmenFirmu}
            pravidlaFiremZapnuta={pravidlaFiremZapnuta}
            onFirmaPodlePravidel={firmaPodlePravidel}
            onOpenCustomer={onOpenCustomer}
            saveClaimChanges={saveClaimChanges}
            setIsEditingClaim={setIsEditingClaim}
            setEditedClaim={setEditedClaim}
            startEditingClaim={startEditingClaim}
            canPrintExport={canPrintExport}
            runClaimDocument={runClaimDocument}
            tiskDiagnostikyReklamace={tiskDiagnostikyReklamace}
            setDetailId={setDetailId}
            setDetailClaimId={setDetailClaimId}
            setClaimHistoryModalOpen={setClaimHistoryModalOpen}
            setDeleteClaimId={setDeleteClaimId}
            setDeleteClaimDialogOpen={setDeleteClaimDialogOpen}
            saveTicketChanges={saveTicketChanges}
            setIsEditing={setIsEditing}
            setEditedTicket={setEditedTicket}
            startEditing={startEditing}
            smsAvailable={smsAvailable}
            smsPanelOpen={smsPanelOpen}
            setSmsPanelOpen={setSmsPanelOpen}
            smsUnreadCount={smsUnreadCount}
            onCreateInvoice={onCreateInvoice}
            onOpenInvoice={onOpenInvoice}
            invoiceIdByTicketId={invoiceIdByTicketId}
            autoFaktura={autoFaktura.vysledekDetailu}
            onAutoFakturuZnovu={autoFaktura.zkusitZnovu}
            dph={dph}
            setTicketHistoryModalOpen={setTicketHistoryModalOpen}
            onNovaReklamaceZeZakazky={(t) => {
              // Čerstvě přijatá zakázka (bez oprav, neuzavřená) = zařízení přijelo
              // jako zakázka, ale reklamuje se dřívější oprava → hledá se původní.
              if (!jePrijataZakazka(t, (key) => !!getByKey(key)?.isFinal)) {
                novaReklamace.otevri(t);
                return;
              }
              void (async () => {
                const sn = (t.serialOrImei ?? "").trim();
                if (serverSeznamRef.current) await Promise.all([dotahniZakazky(sn), dotahniZakazky(t.customerPhone ?? "")]);
                const ostatni = cloudTicketsRef.current.filter((x) => x.id !== t.id);
                await novaReklamace.otevriZPrijate(t, navrhPuvodniZakazky({ sn_imei: sn, zakaznik_telefon: t.customerPhone ?? null }, ostatni));
              })();
            }}
            onPrevestNaZakazku={detailedClaim && muzePrevestReklamaci ? () => setPrevodReklamace(detailedClaim) : undefined}
            chatZapnuty={chatZapnuty}
            setDeleteTicketId={setDeleteTicketId}
            setDeleteDialogOpen={setDeleteDialogOpen}
            handleCloseDetail={handleCloseDetail}
          />
        }
        reklamace={detailedClaim && (
          <DetailReklamace
            dotahniZakazky={dotahniZakazky}
            detailedClaim={detailedClaim}
            editedClaim={editedClaim}
            setEditedClaim={setEditedClaim}
            isEditingClaim={isEditingClaim}
            cloudTickets={cloudTickets}
            setCloudTickets={setCloudTickets}
            claimResolutionDraft={claimResolutionDraft}
            zmenZakroky={zmenZakroky}
            ulozZakrokyHned={ulozZakrokyHned}
            zakrokyNeulozene={zakrokyNeulozene}
            opravyZCeniku={opravyReklamace}
            statuses={statuses}
            getByKey={getByKey}
            statusActionsMap={statusActionsMap}
            ulozDiagnostikuZakazky={ulozDiagnostikuZakazky}
            setPhotoLightbox={setPhotoLightbox}
            naTelefonu={naTelefonu}
            activeServiceId={activeServiceId}
            serviceName={serviceName}
            captureQRLoading={captureQRLoading}
            setCaptureQRLoading={setCaptureQRLoading}
            diagnosticPhotosUploading={diagnosticPhotosUploading}
            nahrajFotky={nahrajFotky} smazatFotku={setFotkaKeSmazani}
            setCaptureQRItems={setCaptureQRItems}
            commentsFor={commentsFor}
            commentDraftByTicket={commentDraftByTicket}
            handleCommentDraftChange={handleCommentDraftChange}
            addComment={addComment}
            togglePin={togglePin}
            editComment={editComment}
            currentUserId={session?.user?.id ?? null}
            commentAuthorProfiles={commentAuthorProfiles}
            otevritZakazku={(id) => { setDetailClaimId(null); setDetailId(id); }}
          />
        )}
        prehled={detailedTicket && (
          <>
          <VCastiDetailu cast="postup">
          {(() => {
            const z = zapujckaKVraceni(detailedTicket.id, statusById[detailedTicket.id] ?? (detailedTicket.status as string | null), detailedTicket.loaner);
            if (!z) return null;
            const kauce = typeof z.kauce === "number" && z.kauce > 0 ? z.kauce : 0;
            return (
              <div role="status" style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 12, padding: "10px 14px", borderRadius: 12, border: "1px solid color-mix(in srgb, var(--warning) 45%, transparent)", background: "var(--warning-soft)", color: "var(--text)", fontSize: 14 }}>
                <div style={{ flex: "1 1 260px" }}>
                  {kauce
                    ? <Tr t="<strong>Zákazník má půjčené náhradní zařízení:</strong> {nazev}. Při vydání si ho převezměte zpět a vraťte kauci {kauce}." strong={(o) => <strong>{o}</strong>} nazev={z.nazev + (z.seriove ? ` (SN ${z.seriove})` : "")} kauce={kcText(kauce)} />
                    : <Tr t="<strong>Zákazník má půjčené náhradní zařízení:</strong> {nazev}. Při vydání si ho převezměte zpět." strong={(o) => <strong>{o}</strong>} nazev={z.nazev + (z.seriove ? ` (SN ${z.seriove})` : "")} />}
                </div>
                <button
                  type="button"
                  onClick={() => void ulozZapujcku(detailedTicket.id, doplnKdo(z, { ...z, vraceno: dnesDatum() }, { id: session?.user?.id, jmeno: userProfile?.nickname }))}
                  style={{ border: "1px solid var(--border)", background: "var(--panel)", color: "var(--text)", borderRadius: 10, padding: "6px 12px", fontWeight: 700, fontSize: 13, cursor: "pointer", fontFamily: "inherit" }}
                >
                  {tr("Převzato zpět")}
                </button>
              </div>
            );
          })()}
          </VCastiDetailu>
          <DetailPrehled
            typyZarizeni={typyZarizeni}
            detailedTicket={detailedTicket}
            postupZakazky={uiCfg.app.postupZakazky}
            invoiceIdByTicketId={invoiceIdByTicketId}
            isFinal={isFinal}
            getByKey={getByKey}
            zasilkyZapnuty={zasilkyZapnuty}
            hasBranches={hasBranches}
            nastaveniZasilek={nastaveniZasilek}
            historieZasilek={historieZasilek}
            branchById={branchById}
            skryteSekce={skryteSekce}
            sjetNaSbalenouKartu={sjetNaSbalenouKartu}
            onOpenCustomer={onOpenCustomer}
            cloudClaims={cloudClaims}
            cloudTickets={cloudTickets}
        dotahniZakazky={dotahniZakazky}
            setDetailId={setDetailId}
            setDetailClaimId={setDetailClaimId}
          />
          </>
        )}
        uprava={detailedTicket && (
          <UpravaZakazky
            typyZarizeni={typyZarizeni}
            moznostiZarizeni={moznostiZarizeni}
            detailedTicket={detailedTicket}
            editedTicket={editedTicket}
            setEditedTicket={setEditedTicket}
            activeServiceId={activeServiceId}
            customerPhoneRequired={uiCfg.orders.customerPhoneRequired}
            lookupCustomerEdit={lookupCustomerEdit}
            matchedCustomerEdit={matchedCustomerEdit}
            setMatchedCustomerEdit={setMatchedCustomerEdit}
            modelsWithHierarchy={modelsWithHierarchy}
          />
        )}
        dalsiKarty={detailedTicket && (
          <DetailDalsiKarty
            detailedTicket={detailedTicket}
            activeServiceId={activeServiceId}
            skryteSekce={skryteSekce}
            opravy={
              <DetailOpravy
                detailedTicket={detailedTicket}
                ticketReservations={ticketReservations}
                removePerformedRepair={removePerformedRepair}
                updatePerformedRepairPrice={updatePerformedRepairPrice}
                updatePerformedRepairCosts={updatePerformedRepairCosts}
                updatePerformedRepairTime={updatePerformedRepairTime}
                updatePerformedRepairProducts={updatePerformedRepairProducts}
                updatePerformedRepairFields={updatePerformedRepairFields}
                devicesData={devicesData}
                inventoryData={inventoryData}
                pravidlaOdmen={pravidlaOdmen}
                activeServiceId={activeServiceId}
                skladProdukty={skladProdukty}
                rezervovanoCelkem={rezervovanoCelkem}
                objednanoProZakazku={objednanoProZakazku}
                muzeObjednatDily={hasCapability("can_edit_inventory")}
                refreshObjednanoProZakazku={refreshObjednanoProZakazku}
                ulozSlevu={ulozSlevu}
                prednastaveneSlevy={prednastaveneSlevy}
                availableRepairs={availableRepairs}
                addPerformedRepair={addPerformedRepair}
                hodinovaSazba={hodinovaSazba}
                currentUserNickname={userProfile?.nickname}
                currentUserId={session?.user?.id}
              />
            }
            diagnostika={
              <DetailDiagnostika
                detailedTicket={detailedTicket}
                detailDiagnostikaOpen={detailDiagnostikaOpen}
                prepnoutDetailDiagnostiku={prepnoutDetailDiagnostiku}
                setDirtyFlags={setDirtyFlags}
                setCloudTickets={setCloudTickets}
                setPhotoLightbox={setPhotoLightbox}
                naTelefonu={naTelefonu}
                activeServiceId={activeServiceId}
                serviceName={serviceName}
                captureQRLoading={captureQRLoading}
                setCaptureQRLoading={setCaptureQRLoading}
                diagnosticPhotosUploading={diagnosticPhotosUploading}
                nahrajFotky={nahrajFotky} smazatFotku={setFotkaKeSmazani}
                setCaptureQRItems={setCaptureQRItems}
              />
            }
            smsAvailable={smsAvailable}
            availableRepairs={availableRepairs}
            applyQuoteRepairs={applyQuoteRepairs}
            setCloudTickets={setCloudTickets}
            detailPortalOpen={detailPortalOpen}
            prepnoutDetailPortal={prepnoutDetailPortal}
            zasilkyZapnuty={zasilkyZapnuty}
            hasBranches={hasBranches}
            branches={branches}
            branchById={branchById}
            setHistorieZasilek={setHistorieZasilek}
            nastaveniZasilek={nastaveniZasilek}
            ulozZapujcku={ulozZapujcku}
            nahradniZarizeni={nahradniZarizeni}
            pujceneKusy={pujceneKusy}
            pridelovaniTechnika={pridelovaniTechnika}
            clenoveServisu={clenove.clenove}
            ulozTechnika={ulozTechnika}
            casNaOpraveZapnuto={casNaOpraveZapnuto}
            currentUserId={session?.user?.id}
            currentUserNickname={userProfile?.nickname}
            hodinovaSazba={hodinovaSazba}
            zaokrouhleniPrace={zaokrouhleniPrace}
            addPerformedRepair={addPerformedRepair}
            kontrolniSeznamy={kontrolniSeznamy}
            typyZarizeni={typyZarizeni}
            ulozKontrolu={ulozKontrolu}
          />
        )}
        komentare={detailedTicket && (
          <TicketComments
            ticketId={detailedTicket.id}
            comments={commentsFor(detailedTicket.id)}
            draft={commentDraftByTicket[detailedTicket.id] ?? ""}
            onDraftChange={handleCommentDraftChange}
            onAdd={addComment}
            onTogglePin={togglePin}
            onEdit={editComment}
            currentUserId={session?.user?.id ?? null}
            authorProfiles={commentAuthorProfiles}
            card={card}
            baseFieldTextArea={baseFieldTextArea}
          />
        )}
        smsPanel={smsPanelOpen && detailedTicket && activeServiceId && (
          <SmsPanel
            detailedTicket={detailedTicket}
            activeServiceId={activeServiceId}
            sidebarPosition={uiCfg.sidebar?.position}
            onClose={() => setSmsPanelOpen(false)}
            onInboundMarkedRead={() => {
              setSmsUnreadCount(0);
              setSmsUnreadListBump((n) => n + 1);
            }}
          />
        )}
      />

      {/* ConfirmDialog for soft delete */}
      <StornoDialog
        open={!!stornoDotaz}
        nazevStavu={stornoDotaz ? getByKey(stornoDotaz.next)?.label ?? stornoDotaz.next : ""}
        onPotvrdit={potvrdStorno}
        onZrusit={() => setStornoDotaz(null)}
      />
      <ConfirmDialog
        open={fotkaKeSmazani !== null}
        title={tr("Smazat fotku?")}
        message={tr("Fotka se smaže natrvalo a nepůjde obnovit.")}
        confirmLabel={tr("Smazat fotku")}
        variant="danger"
        onConfirm={smazFotku}
        onCancel={() => setFotkaKeSmazani(null)}
      />

      <ConfirmDialog
        open={deleteDialogOpen}
        title={tr("Smazat zakázku")}
        message={tr("Opravdu chcete tuto zakázku přesunout do smazaných?")}
        confirmLabel={tr("Smazat")}
        cancelLabel={tr("Zrušit")}
        variant="danger"
        onConfirm={async () => {
          if (!deleteTicketId || !supabase || !activeServiceId) {
            throw new Error(tr("Chyba: není připojení k databázi"));
          }
          
          const { error } = await (supabase as any).rpc("soft_delete_ticket", {
            p_ticket_id: deleteTicketId,
          });
          
          if (error) {
            console.error("[DeleteTicket] Error soft deleting ticket:", error);
            throw error;
          }
          
          showToast(tr("Zakázka smazána"), "success");
          /* Ze seznamu hned, ne až po přenačtení. Měkké smazání je z pohledu
             databáze obyčejná úprava řádku, takže živá aktualizace ho jako
             zmizení nepozná – zakázka po smazání dál svítila v seznamu
             a uživatel nevěděl, jestli se to povedlo. */
          setCloudTickets((prev) => prev.filter((t) => t.id !== deleteTicketId));
          // Smazaná zakázka díly nedrží.
          void releaseReservations(deleteTicketId);

          // Reuse returnTo navigation logic from "Zavřít" button
          const page = returnToPage;
          const customerId = returnToCustomerIdRef.current;
          setDetailId(null);
          setReturnToPage(null);
          returnToCustomerIdRef.current = undefined;
          if (page && onReturnToPage) {
            onReturnToPage(page, customerId);
          }
          
          setDeleteDialogOpen(false);
          setDeleteTicketId(null);
        }}
        onCancel={() => {
          setDeleteDialogOpen(false);
          setDeleteTicketId(null);
        }}
      />

      <ConfirmDialog
        open={neodeslanyKomentar != null}
        title={tr("Neodeslaný komentář")}
        message={tr("U zakázky máš rozepsaný interní komentář, který ještě není uložený. Odeslat ho, nebo zahodit?")}
        confirmLabel={tr("Odeslat")}
        cancelLabel={tr("Zahodit")}
        onConfirm={async () => {
          const id = neodeslanyKomentar;
          if (!id) return;
          const ok = await addComment(id);
          setNeodeslanyKomentar(null);
          // Neuložený zůstane v poli i s hláškou; detail se nezavře.
          if (!ok) return;
          zavritBezKomentareRef.current = true;
          await handleCloseDetail();
        }}
        onCancel={async () => {
          const id = neodeslanyKomentar;
          setNeodeslanyKomentar(null);
          if (id) zahoditKoncept(id);
          zavritBezKomentareRef.current = true;
          await handleCloseDetail();
        }}
        onDismiss={() => { prejitNaRef.current = null; setNeodeslanyKomentar(null); }}
      />

      <ConfirmDialog
        open={deleteClaimDialogOpen}
        title={tr("Smazat reklamaci")}
        message={tr("Opravdu chcete smazat tuto reklamaci? Tato akce je nevratná.")}
        confirmLabel={tr("Smazat")}
        cancelLabel={tr("Zrušit")}
        variant="danger"
        onConfirm={async () => {
          if (!deleteClaimId) return;
          const ok = await deleteClaim(deleteClaimId);
          if (!ok) return;
          refetchClaims();
          setDetailClaimId(null);
          setDeleteClaimDialogOpen(false);
          setDeleteClaimId(null);
        }}
        onCancel={() => {
          setDeleteClaimDialogOpen(false);
          setDeleteClaimId(null);
        }}
      />

      <NovaReklamacePanel
        r={novaReklamace}
        isNarrow={isNarrow}
        naTelefonu={naTelefonu}
        hasBranches={hasBranches}
        branches={branches}
        branchForNew={branchForNew}
        firmy={firmy}
        nazevHlavniFirmy={nazevHlavniFirmy}
        cloudTickets={cloudTickets}
        dotahniZakazky={dotahniZakazky}
        searchCustomers={searchCustomers}
        customerPhoneRequired={uiCfg.orders.customerPhoneRequired}
        onPlacenaOprava={async (ticketId) => {
          const t = (await zajistiPlnouZakazku(ticketId)) ?? cloudTickets.find((x) => x.id === ticketId);
          if (!t) return;
          // Místo reklamace placená oprava: rozepsaná reklamace se zahodí.
          if (await zalozitPlacenouOpravu(t)) novaReklamace.zrusitBezDotazu();
        }}
      />

      <ConfirmDialog
        open={!!prevodReklamace}
        title={tr("Není to reklamace – založit zakázku?")}
        message={prevodReklamace
          ? tr("Z reklamace {code} vznikne nová zakázka ve stavu Přijato s datem přijetí reklamace, zákazníkem, zařízením (včetně IMEI, značky a modelu), popisem závady, stavem zařízení, příslušenstvím, přijímacími fotkami, reklamovanými opravami v diagnostice a komentáři. Reklamace se uzavře stavem „Převedeno na zakázku“ a odkáže na novou zakázku. Převod nejde vrátit ani zopakovat.", { code: prevodReklamace.code })
          : ""}
        confirmLabel={tr("Založit zakázku")}
        cancelLabel={tr("Zrušit")}
        onConfirm={async () => {
          const claim = prevodReklamace;
          setPrevodReklamace(null);
          if (claim) await prevedReklamaciNaZakazku(claim);
        }}
        onCancel={() => setPrevodReklamace(null)}
      />

      {/* Ticket history modal */}
      {ticketHistoryModalOpen && (
        <HistorieZakazkyModal
          entries={ticketHistoryEntries}
          loading={ticketHistoryLoading}
          error={ticketHistoryError}
          expandedId={ticketHistoryExpandedId}
          setExpandedId={setTicketHistoryExpandedId}
          onClose={() => setTicketHistoryModalOpen(false)}
          getByKey={getByKey}
          activeServiceId={activeServiceId}
          jmenoClena={clenove.jmeno}
        />
      )}

      {/* Claim history modal */}
      <BranchPickerDialog
        open={moveBranchOpen && !!detailedTicket}
        branches={branches}
        currentId={detailedTicket?.branchId ?? null}
        onClose={() => setMoveBranchOpen(false)}
        onSelect={(b: Branch) => {
          const t = detailedTicket;
          if (!t) return;
          const prev = t.branchId ?? null;
          setCloudTickets((list) => list.map((x) => (x.id === t.id ? { ...x, branchId: b.id } : x)));
          void setTicketBranch(t.id, b.id).then((res) => {
            if (!res.error) {
              showToast(tr("Zakázka přesunuta na pobočku {name}", { name: b.name }), "success");
              return;
            }
            if (jeTrvalaChyba(res.error)) {
              setCloudTickets((list) => list.map((x) => (x.id === t.id ? { ...x, branchId: prev } : x)));
              showToast(tr("Přesun se nepodařil: {error}", { error: res.error }), "error");
              return;
            }
            /* Výpadek spojení: přesun zůstane na obrazovce a fronta ho dopíše.
               Bez toho stačilo hned přenačíst stránku a zakázka byla zpátky
               na staré pobočce, aniž by se o tom kdokoli dozvěděl. */
            ulozNaPozdeji({
              klic: `tickets:${t.id}:branch`,
              tabulka: "tickets",
              id: t.id,
              data: { branch_id: b.id },
              popis: tr("Přesun na pobočku · {id}", { id: popisZakazky(t.id) }),
              serviceId: activeServiceIdRef.current,
              chyba: res.error,
            });
            showToast(tr("Spojení vypadlo – přesun se uloží sám, jakmile bude připojení."), "info");
          });
        }}
      />
      {claimHistoryModalOpen && (
        <HistorieReklamaceModal
          entries={claimHistoryEntries}
          loading={claimHistoryLoading}
          error={claimHistoryError}
          onClose={() => setClaimHistoryModalOpen(false)}
          getByKey={getByKey}
        />
      )}

      {/* Capture QR modal – fotka z telefonu */}
      {captureQRItems && captureQRItems.length > 0 && (
        <CaptureQrModal
          items={captureQRItems}
          onClose={closeCaptureQrModal}
          draftCaptureTokenRef={draftCaptureTokenRef}
          draftCaptureLiveCount={draftCaptureLiveCount}
        />
      )}

      {/* Photo lightbox – rozkliknutí diagnostických fotek */}
      {photoLightbox && (
        <FotoLightbox photoLightbox={photoLightbox} fotkyLightboxu={fotkyLightboxu} onClose={() => setPhotoLightbox(null)} />
      )}

      {/* Souběžná úprava: kolega zakázku mezitím změnil (viz src/lib/editaceZamek.ts).
          Oba dialogy patří k zakázce, u které vznikly – po přepnutí jinam se neukážou. */}
      {konfliktUpravy && detailId === konfliktUpravy.zDb.id && (
        <KonfliktUpravyDialog
          zmeny={konfliktUpravy.zmeny}
          prepise={konfliktUpravy.prepise}
          autor={konfliktUpravy.autor}
          onPrepsat={prepsatKonflikt}
          onNacist={nacistKonflikt}
          onZpet={() => setKonfliktUpravy(null)}
        />
      )}
      <ConfirmDialog
        open={!!dotazJinyZakaznik && isEditing && dotazJinyZakaznik.ticketId === detailId}
        title={tr("Je to jiný zákazník?")}
        message={tr("Změnili jste jméno i telefon ({pred} → {po}). Pokud je to někdo jiný, zakázka se přesune na jeho kartu a údaje původního zákazníka se z ní odstraní. Pokud jen opravujete údaje, karta zůstane.", { pred: dotazJinyZakaznik?.pred ?? "", po: dotazJinyZakaznik?.po ?? "" })}
        confirmLabel={tr("Je to jiný zákazník")}
        cancelLabel={tr("Jen opravuji údaje")}
        onConfirm={ulozJinehoZakaznika}
        onCancel={() => void ulozStejnehoZakaznika()}
        onDismiss={() => setDotazJinyZakaznik(null)}
      />
      {dotazKolegaUpravuje && dotazKolegaUpravuje.ticketId === detailId && detailedTicket && !isEditing && (
        <KolegaUpravujeDialog
          jmeno={dotazKolegaUpravuje.jmeno}
          od={dotazKolegaUpravuje.od}
          onPokracovat={() => {
            setDotazKolegaUpravuje(null);
            naplnFormular(detailedTicket);
          }}
          onZrusit={() => setDotazKolegaUpravuje(null)}
        />
      )}

      {canPrintExport && openQuickPrintTicket && quickPrintDropdownRect && (
        <RychlyTiskNabidka
          ticket={openQuickPrintTicket}
          rect={quickPrintDropdownRect}
          activeServiceId={activeServiceId}
          onClose={() => setOpenQuickPrintTicket(null)}
        />
      )}
    </div>
  );
}
