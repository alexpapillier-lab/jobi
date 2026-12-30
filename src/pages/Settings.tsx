import { pismoNaBarve } from "../lib/barvyStavu";
import { zeptejSe } from "../lib/potvrzeni";
import { UpozorneniNaUcet } from "../components/UpozorneniNaUcet";
import { srozumitelnaChyba } from "../lib/srozumitelnaChyba";
import { useMemo, useState, useEffect, useRef, useCallback, type ChangeEvent, type ReactNode } from "react";
import { prijmiPozvanku } from "../lib/pozvanky";
import { SouhlasyPriPrijmuSection } from "./Settings/SouhlasyPriPrijmuSection";
import { SmsDoplnkySection } from "./Settings/SmsDoplnkySection";
import { SmsIphoneSection } from "./Settings/SmsIphoneSection";
import { Field, Advanced, InputWithUnit, Button, Segmented, Input, SettingRow, SettingRows, UnsavedBar, useSavedHint } from "../components/ui";
import { CheckIcon, ChevronDownIcon } from "../components/icons";
import { useRozdelano } from "../lib/rozdelano";
import { UnsavedGuardProvider, type UnsavedHandle } from "./Settings/hooks/useUnsavedGuard";
import { UnsavedChangesDialog } from "./Settings/components/UnsavedChangesDialog";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { assetUrl } from "../lib/assetUrl";
import { jeZvyrazneni, VYCHOZI_ZVYRAZNENI, type ZvyrazneniStavu } from "../lib/zvyrazneniStavu";
import { prevedZobrazeniZakazek } from "../lib/zobrazeniZakazek";
import { useStatuses, type StatusMeta } from "../state/StatusesStore";
import { useTheme, splitTheme, themeFor, type ThemeMode, type ThemeAccent, type ThemePreference } from "../theme/ThemeProvider";
import { novyVzhledZVoleb, ulozVolbuVzhledu, volbaVzhledu, zapisVolbyVzhledu, type VolbaVzhledu } from "../theme/novyVzhled";
import { STATUS_COLOR_PALETTE, getContrastText } from "../utils/statusColors";
import { supabase, supabaseUrl, supabaseFetch } from "../lib/supabaseClient";
import { getTypedSupabaseClient } from "../lib/typedSupabase";
import { safeLoadCompanyData, defaultCompanyData, companyCacheBelongsTo, companyCacheHasOwner, ulozKopiiFirmy } from "../lib/companyData";
import { useActiveRole } from "../hooks/useActiveRole";
import { useSettingsActions } from "./Settings/hooks/useSettingsActions";
import { TeamSettings } from "./Settings/TeamSettings";
import { OdmenySettingsSection } from "./Settings/OdmenySettingsSection";
import { OwnerSettings } from "./Settings/OwnerSettings";
import { Card, FieldLabel, TextInput, LanguagePicker } from "../lib/settingsUi";
import { nastaveniZarukyZConfigu, normalizujMesice, VYCHOZI_ZARUKA_FIRMA, VYCHOZI_ZARUKA_SPOTREBITEL } from "../lib/zarukaOpravy";
import { DphNastaveni } from "./Settings/DphNastaveni";
import { SplatnostNastaveni } from "./Settings/SplatnostNastaveni";
import { UzamceniObdobiNastaveni } from "./Settings/UzamceniObdobiNastaveni";
import { AutomatickaFakturaNastaveni } from "./Settings/AutomatickaFakturaNastaveni";
import { SablonyDokumentuSection } from "./Settings/SablonyDokumentuSection";
import { IntegrationsSettings } from "./Settings/IntegrationsSettings";
import { HelpSupportSettings } from "./Settings/HelpSupportSettings";
import { MigraceSettings } from "./Settings/MigraceSettings";
import { SubscriptionSettings } from "./Settings/SubscriptionSettings";
import { ApiNastaveni } from "./Settings/ApiNastaveni";
import { useEntitlements } from "../hooks/useEntitlements";
import { useIsNarrow } from "../hooks/useIsNarrow";
import { DeletedTicketsSettings } from "./Settings/DeletedTicketsSettings";
import { ShortcutsSettingsSection } from "./Settings/ShortcutsSettingsSection";
import { DeviceOptionsSettingsSection } from "./Settings/DeviceOptionsSettingsSection";
import { KontrolniSeznamySettingsSection } from "./Settings/KontrolniSeznamySettingsSection";
import { TypyZarizeniSettingsSection } from "./Settings/TypyZarizeniSettingsSection";
import { OboryServisuSettingsSection } from "./Settings/OboryServisuSettingsSection";
import { PripominkySettingsSection } from "./Settings/PripominkySettingsSection";
import { NahradniZarizeniSettingsSection } from "./Settings/NahradniZarizeniSettingsSection";
import { SlevySettingsSection } from "./Settings/SlevySettingsSection";
import { DetailZakazkySettingsSection } from "./Settings/DetailZakazkySettingsSection";
import { ZasilkySettingsSection } from "./Settings/ZasilkySettingsSection";
import { DniVeStavuSettingsSection } from "./Settings/DniVeStavuSettingsSection";
import { PortalUpozorneniSettingsSection } from "./Settings/PortalUpozorneniSettingsSection";
import { PortalSettingsSection } from "./Settings/PortalSettingsSection";
import { NavrhTerminuSettingsSection } from "./Settings/NavrhTerminuSettingsSection";
import { PokladnaSettingsSection } from "./Settings/PokladnaSettingsSection";
import { EetSettingsSection } from "./Settings/EetSettingsSection";
import { PrihlaseniZabezpeceniSection } from "./Settings/PrihlaseniZabezpeceniSection";
import { SdilenyPocitacSection } from "./Settings/SdilenyPocitacSection";
import { KontaktyTelefonSection } from "./Settings/KontaktyTelefonSection";
import { VYCHOZI_ZAOKROUHLENI_PRACE, ZAOKROUHLENI_PRACE, normalizujZaokrouhleni } from "../lib/usekyPrace";
import { RezervaceSettingsSection } from "./Settings/RezervaceSettingsSection";
import { HandoffOptionsSettingsSection } from "./Settings/HandoffOptionsSettingsSection";
import { ProfileSettingsSection } from "./Settings/ProfileSettingsSection";
import { AppUpdateCard } from "./Settings/AppUpdateCard";
import { AutomationsSection } from "./Settings/Automations/AutomationsSection";
import { BranchesSettings } from "./Settings/BranchesSettings";
import { FirmySettings } from "./Settings/FirmySettings";
import { StatistikyReportSection } from "./Settings/StatistikyReportSection";
import { GdprAnonymizaceSection } from "./Settings/GdprAnonymizaceSection";
import { useIsRootOwner } from "../hooks/useIsRootOwner";
import { isDesktop, otevriVProhlizeci } from "../lib/platform";
import { showToast } from "../components/Toast";
import { tr, trD, trText } from "../i18n/preklad";
import { Tr } from "../i18n/Tr";

/**
 * Kopírování údajů pro podporu (ID uživatele, servisu, verze, relace).
 * Schránka může zápis odmítnout (bez oprávnění, nezaměřené okno) – bez
 * ošetření to byla neošetřená výjimka (E2E průzkumník, run 48057457676).
 */
function kopirovat(text: string): void {
  void zkopirovat(text).then((ok) => showToast(ok ? tr("Zkopírováno") : tr("Kopírování se nepovedlo"), ok ? "success" : "error"));
}
import { getSessionId } from "../lib/errorLog";
import { reportError } from "../lib/reportError";
import { areSoundsEnabled, setSoundsEnabled } from "../lib/sounds";
import { nactiConfigDokumentu, saveDocumentsConfigAutoPrint } from "../lib/documentSettings";
import type { AutoPrintConfig } from "../lib/documentHelpers";
import { isJobiDocsRunning, launchJobiDocsApp, openJobiDocsDownload } from "../lib/jobidocs";
import { STORAGE_KEYS } from "../constants/storageKeys";
import { subscribeServiceConfig, mergeServiceConfig, type ServiceConfig } from "../lib/serviceSettingsSync";
import { zalozServis } from "../lib/servisy";
import { VyberOboru } from "../components/VyberOboru";
import type { OborKlic } from "../../supabase/functions/_shared/obory";
import { zkontrolujFiremniUdaje, POLE_SEKCE, type SekceFirmy } from "./Settings/povinnaPoleFirmy";
import { ThemeLogo } from "../components/ThemeLogo";
import { getVersion } from "@tauri-apps/api/app";
import { zkopirovat } from "../lib/schranka";
import { useAppUpdate } from "../context/AppUpdateContext";
import { useAuth } from "../auth/AuthProvider";
import { zrusitVsechnoPoradi } from "../lib/poradiZakazek";


import {
  viditelneSkupiny, smiVidet, kategoriePodsekce, isSubsection, strankaDef,
  type SettingsCategory, type SettingsSubsection, type SkupinaDef, type StrankaDef, type Viditelnost,
} from "./Settings/strukturaNastaveni";
import { SettingsPageHeader } from "./Settings/components/SettingsPageHeader";
import { ZacinameSection } from "./Settings/ZacinameSection";
import { NastaveniNenacteno } from "./Settings/components/NastaveniNenacteno";
import { useStavNastaveni } from "./Settings/hooks/useStavNastaveni";
import { SettingsNav } from "./Settings/components/SettingsNav";
import "./Settings/nastaveni.css";
import { KLICE_FILTRU, POPISY_FILTRU, normalizujDostupneFiltry, type KlicFiltru } from "./Orders/dalsiFiltry";

/**
 * Struktura (skupiny, stránky, popisy, klíčová slova) je v
 * Settings/strukturaNastaveni.ts. Klíče podsekcí se schválně NEMĚNÍ –
 * vedou na ně hluboké odkazy z App.tsx, průvodců a data-tour kotvy.
 */
export type { SettingsCategory, SettingsSubsection };

type SettingsSection = {
  category: SettingsCategory;
  subsection: SettingsSubsection;
};

function sectionFor(subsection: SettingsSubsection): SettingsSection {
  return { category: kategoriePodsekce(subsection), subsection };
}

const ACCENT_SWATCHES: { id: ThemeAccent; label: string; color: string }[] = [
  { id: "default", label: trText("Výchozí"), color: "#2563eb" },
  { id: "blue", label: trText("Modrá"), color: "#0ea5e9" },
  { id: "green", label: trText("Zelená"), color: "#22c55e" },
  { id: "orange", label: trText("Oranžová"), color: "#f97316" },
  { id: "purple", label: trText("Fialová"), color: "#8b5cf6" },
  { id: "pink", label: trText("Růžová"), color: "#ec4899" },
];

const THEME_PRESETS: {
  id: ThemeMode; title: string; desc: string; bg: string; panel: string; accent: string; text: string;
  jenRootOwner?: boolean;
  /** Ukáže se jen se zapnutým modulem (Nastavení → Moje aplikace → Moduly). */
  modul?: "zl";
  /** Motiv, který dává smysl jen s určitým zobrazením seznamu – nastaví se spolu s ním. */
  seznam?: { displayMode: DisplayMode; zvyrazneniStavu: ZvyrazneniStavu };
}[] = [
  { id: "paper-mint", title: trText("Paper Mint"), desc: trText("Světlé, mátový akcent, papírový dojem."), bg: "#F7FBFA", panel: "#FFFFFF", accent: "#14B8A6", text: "#0F172A" },
  { id: "sand-ink", title: trText("Sand & Ink"), desc: trText("Světlé, jantarový akcent, teplé tóny."), bg: "#FBF7F1", panel: "#FFFFFF", accent: "#F59E0B", text: "#111827" },
  { id: "sky-blueprint", title: trText("Sky Blueprint"), desc: trText("Světlé, modrý akcent, technický styl."), bg: "#F5FAFF", panel: "#FFFFFF", accent: "#2563EB", text: "#0B1220" },
  { id: "lilac-frost", title: trText("Lilac Frost"), desc: trText("Světlé, fialový akcent, jemné."), bg: "#FAF8FF", panel: "#FFFFFF", accent: "#7C3AED", text: "#111827" },
  /* Modul ZL: vzhled Zakázkového listu. Plné barvy řádků a seznam k němu
     patří – bez nich to není ono, proto se nastaví spolu s motivem. */
  { id: "zl", title: trText("ZL"), desc: trText("Vzhled Zakázkového listu: bílé panely, modrý akcent, tmavá lišta. Zapne i seznam s plnými barvami řádků."), bg: "#eef1f6", panel: "#FFFFFF", accent: "#1d6ff2", text: "#111827", modul: "zl", seznam: { displayMode: "list", zvyrazneniStavu: "plne" } },
  /* Jen pro majitele aplikace – neon z osmdesátek: magenta, azurová, fialová noc. */
  { id: "synthwave", title: trText("Synthwave"), desc: trText("Tmavé, neonová magenta a azur, mřížka na obzoru. Jen pro vás."), bg: "linear-gradient(180deg, #0d0821 0%, #2a0e4f 70%, #ff2bd6 140%)", panel: "rgba(22, 11, 51, 0.92)", accent: "#ff2bd6", text: "#7ef9ff", jenRootOwner: true },
];

/** Křížek – nahrazuje textové ✕, které se v každém systému kreslilo jinak. */
function XIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 6L6 18M6 6l12 12" />
    </svg>
  );
}
function ArrowIcon({ dir }: { dir: "up" | "down" }) {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {dir === "up" ? <path d="M12 19V5M5 12l7-7 7 7" /> : <path d="M12 5v14M19 12l-7 7-7-7" />}
    </svg>
  );
}

/** Nadpis karty s popisem a místem pro „Uloženo“. */
function CardHeader({ title, description, right }: { title: ReactNode; description?: ReactNode; right?: ReactNode }) {
  return (
    <div style={{ marginBottom: "var(--space-3)" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "var(--space-2)" }}>
        <div style={{ fontWeight: 900, fontSize: "var(--text-base)", color: "var(--text)" }}>{title}</div>
        {right}
      </div>
      {description ? <div style={{ fontSize: "var(--text-sm)", color: "var(--muted)", marginTop: 2, lineHeight: 1.5 }}>{description}</div> : null}
    </div>
  );
}

const ORDERS_PAGE_SIZE_CHOICES: { value: number; label: string }[] = [
  { value: 25, label: "25" },
  { value: 50, label: "50" },
  { value: 100, label: "100" },
  { value: 200, label: "200" },
  { value: 0, label: trText("Vše") },
];

type DisplayMode = "list" | "grid" | "compact" | "compact-extra" | "timeline" | "status-grouped";
type SidebarPosition = "left" | "right" | "bottom";

type UIConfig = {
  app: {
    fabNewOrderEnabled: boolean;
    uiScale: number;
    reducedEffects?: boolean;
    /** Platí nový vzhled „Kalibr“? Výchozí ano (theme/novyVzhled.ts). */
    novyVzhled?: boolean;
    /** Výslovná volba vzhledu; bez ní platí nový. */
    vzhled?: VolbaVzhledu;
    /** Jednorázové oznámení o novém vzhledu už viděl. */
    vzhledOznamen?: boolean;
    /** Řádek kroků v detailu zakázky. Pomáhá novým lidem; zkušení si ho vypnou. */
    postupZakazky?: boolean;
    /** Stránka po přihlášení; výchozí Zakázky (App.tsx čte totéž). */
    startPage?: "orders" | "dnes";
    /** Zda je stránka Dnes v navigaci; výchozí ano. Kdo ji nepoužívá, vypne si ji. */
    dnesVNavigaci?: boolean;
  };
  sidebar: {
    position: SidebarPosition;
  };
  home: {
    orderFilters: {
      selectedQuickStatusFilters: string[];
    };
  };
  orders: {
    displayMode: DisplayMode;
    pageSize: number;
    customerPhoneRequired: boolean;
    statusGroupedOrder?: string[];
    zvyrazneniStavu?: ZvyrazneniStavu;
    /** Ruční pořadí zakázek uvnitř stavů (zobrazení Podle statusu). */
    rucniPoradi?: boolean;
    /** Další filtry nad seznamem zakázek (Orders/dalsiFiltry.ts). */
    dalsiFiltry?: KlicFiltru[];
  };
  /** Zapnutý modul Faktury. Vypnout, pokud používáte vlastní fakturační systém. */
  invoicingEnabled?: boolean;
};

const VALID_DISPLAY_MODES: DisplayMode[] = ["list", "grid", "compact", "compact-extra", "timeline", "status-grouped"];
const VALID_SIDEBAR_POSITIONS: SidebarPosition[] = ["left", "right", "bottom"];

/** Windows startují s vypnutými efekty – rozostření tam prokazatelně trhá.
 *  Musí odpovídat stejnojmenné funkci v App.tsx. */
function defaultReducedEffects(): boolean {
  if (typeof navigator === "undefined") return false;
  if (!isDesktop()) return true; // web v prohlížeči – viz App.tsx
  return /Windows|Win64|Win32/i.test(navigator.userAgent || "");
}

function defaultUIConfig(): UIConfig {
  return {
    app: { fabNewOrderEnabled: true, uiScale: 1, reducedEffects: defaultReducedEffects(), postupZakazky: true, novyVzhled: true },
    sidebar: { position: "left" },
    home: { orderFilters: { selectedQuickStatusFilters: [] } },
    orders: { displayMode: "list", pageSize: 50, customerPhoneRequired: true },
    invoicingEnabled: true,
  };
}

function safeLoadUIConfig(): UIConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.UI_SETTINGS);
    if (!raw) return defaultUIConfig();
    const parsed = JSON.parse(raw);

    const d = defaultUIConfig();
    const quick = parsed?.home?.orderFilters?.selectedQuickStatusFilters;
    const fab = parsed?.app?.fabNewOrderEnabled;
    const scale = parsed?.app?.uiScale;
    const displayMode = prevedZobrazeniZakazek(parsed?.orders?.displayMode);
    const pageSize = parsed?.orders?.pageSize;
    const customerPhoneRequired = parsed?.orders?.customerPhoneRequired;
    const invoicingEnabled = parsed?.invoicingEnabled;
    const sidebarPos = parsed?.sidebar?.position;
    const validPageSize = typeof pageSize === "number" && (pageSize === 0 || [25, 50, 100, 200].includes(pageSize))
      ? pageSize
      : d.orders.pageSize;

    return {
      app: {
        fabNewOrderEnabled: typeof fab === "boolean" ? fab : d.app.fabNewOrderEnabled,
        uiScale: typeof scale === "number" && scale >= 0.85 && scale <= 1.35 ? scale : d.app.uiScale,
        reducedEffects:
          typeof parsed?.app?.reducedEffects === "boolean"
            ? parsed.app.reducedEffects
            : d.app.reducedEffects,
        postupZakazky: typeof parsed?.app?.postupZakazky === "boolean" ? parsed.app.postupZakazky : d.app.postupZakazky,
        startPage: parsed?.app?.startPage === "dnes" ? "dnes" : "orders",
        dnesVNavigaci: parsed?.app?.dnesVNavigaci === true,
        novyVzhled: novyVzhledZVoleb(parsed?.app),
        // Výslovná volba a „oznámení už viděl“ se musí uložením z Nastavení
        // přenést dál – ukládá se celý objekt, co tu není, zmizí.
        ...(volbaVzhledu(parsed?.app) ? { vzhled: volbaVzhledu(parsed?.app) } : {}),
        ...(parsed?.app?.vzhledOznamen === true ? { vzhledOznamen: true } : {}),
      },
      sidebar: {
        position: VALID_SIDEBAR_POSITIONS.includes(sidebarPos) ? sidebarPos : d.sidebar.position,
      },
      home: {
        orderFilters: {
          selectedQuickStatusFilters: Array.isArray(quick)
            ? quick.filter((x: any) => typeof x === "string")
            : d.home.orderFilters.selectedQuickStatusFilters,
        },
      },
      orders: {
        displayMode: VALID_DISPLAY_MODES.includes(displayMode) ? displayMode : d.orders.displayMode,
        pageSize: validPageSize,
        zvyrazneniStavu: jeZvyrazneni(parsed?.orders?.zvyrazneniStavu)
          ? parsed.orders.zvyrazneniStavu
          : VYCHOZI_ZVYRAZNENI,
        customerPhoneRequired: typeof customerPhoneRequired === "boolean" ? customerPhoneRequired : d.orders.customerPhoneRequired,
        statusGroupedOrder: Array.isArray(parsed?.orders?.statusGroupedOrder) ? parsed.orders.statusGroupedOrder.filter((x: any) => typeof x === "string") : undefined,
        rucniPoradi: parsed?.orders?.rucniPoradi === true,
        dalsiFiltry: normalizujDostupneFiltry(parsed?.orders?.dalsiFiltry),
      },
      invoicingEnabled: typeof invoicingEnabled === "boolean" ? invoicingEnabled : true,
    };
  } catch {
    return defaultUIConfig();
  }
}

/**
 * Volby ve stejném klíči, které Nastavení neupravuje, ale jiná místa ano:
 * připnutí lišty (App, špendlík v liště) a „Jen moje / Celý tým“ na stránce
 * Dnes. Uložení odsud přepisuje celý klíč, takže se berou z úložiště – ze
 * stavu Nastavení by byly zastaralé nebo by chyběly úplně (připnutá lišta
 * se po každé změně v Nastavení odepnula).
 */
function ciziVolby(): Record<string, unknown> {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.UI_SETTINGS);
    const p = raw ? JSON.parse(raw) : null;
    const out: Record<string, unknown> = {};
    if (typeof p?.sidebar?.pinned === "boolean") out.pinned = p.sidebar.pinned;
    if (p?.dnes && typeof p.dnes === "object") out.dnes = p.dnes;
    return out;
  } catch {
    return {};
  }
}

function saveUIConfig(cfg: UIConfig & { invoicingEnabled?: boolean }) {
  const { pinned, dnes } = ciziVolby();
  const out = {
    ...cfg,
    sidebar: { ...cfg.sidebar, ...(pinned !== undefined ? { pinned } : {}) },
    ...(dnes !== undefined ? { dnes } : {}),
  };
  localStorage.setItem(STORAGE_KEYS.UI_SETTINGS, JSON.stringify(out));
  window.dispatchEvent(new CustomEvent("jobsheet:ui-updated"));
}

type CompanyData = {
  abbreviation: string;
  name: string;
  ico: string;
  dic: string;
  language: string;
  defaultPhonePrefix: string;
  addressStreet: string;
  addressCity: string;
  addressZip: string;
  phone: string;
  email: string;
  website: string;
  bankAccount: string;
  iban: string;
  swift: string;
};

// safeLoadCompanyData is imported from Orders.tsx
// defaultCompanyData is not needed here as it's only used internally in Orders.tsx





type SettingsProps = {
  activeServiceId: string | null;
  setActiveServiceId: (serviceId: string | null) => void;
  services: Array<{ service_id: string; service_name: string; role: string; active?: boolean }>;
  refreshServices?: () => Promise<void>;
  onStartTour?: () => void;
  /** Spustí průvodce z katalogu (lib/pruvodci) podle id – seznam v Nápovědě. */
  onSpustitPruvodce?: (id: string) => void;
  /** When set (e.g. by app tour), switch to this category/subsection so the highlighted tab is visible. */
  tourSection?: { category: string; subsection: string } | null;
  /** Když uživatel přijde z toastu „Jít do nastavení“ (aktualizace), otevřít tuto subsekci a pak vyvolat callback. */
  openToSubsection?: { category: SettingsCategory; subsection: SettingsSubsection } | null;
  onOpenToSubsectionConsumed?: () => void;
};

export default function Settings({ activeServiceId, setActiveServiceId, services, refreshServices, onStartTour, onSpustitPruvodce, tourSection, openToSubsection, onOpenToSubsectionConsumed }: SettingsProps) {
  const isNarrow = useIsNarrow();
  const { session } = useAuth();
  const { statuses, fallbackKey, moveStatus } = useStatuses();
  const { preference, setPreference } = useTheme();
  const appUpdate = useAppUpdate();
  const updateAvailable = !!(appUpdate?.update);
  const { isAdmin, hasCapability, loaded: roleNactena } = useActiveRole(activeServiceId);
  const { has: maModul } = useEntitlements(activeServiceId);
  /** Sekce „Jobi Web a API“ se ukazuje, jen když servis aspoň jeden z modulů má. */
  const maApi = maModul("api_catalog") || maModul("api_inventory") || maModul("web_formulare") || maModul("web_cenik") || maModul("rezervace_ceny") || maModul("web_stranky");
  /* Motiv ZL je modul servisu: povoluje ho majitel aplikace v Owner →
     Nároky servisů. Bez něj se předvolba v nabídce vůbec neukáže. */
  const motivZlZapnuty = maModul("motiv_zl");
  const isRootOwner = useIsRootOwner();
  const canManageDocuments = isAdmin || (hasCapability && hasCapability("can_manage_documents"));
  /** Zápis do service_settings.config povoluje server adminovi a členovi s can_edit_service_settings (update_service_settings). */
  const canEditServiceSettings = isAdmin || !!(hasCapability && hasCapability("can_edit_service_settings"));
  const { createStatus, deleteStatus, saveServiceSettings } = useSettingsActions({ activeServiceId });
  
  // Helper to handle status create/update (they use the same upsert function)
  const handleStatusUpsert = async (status: StatusMeta) => {
    await createStatus(status);
  };
  const [section, setSection] = useState<SettingsSection>(sectionFor("start_overview"));
  const [navQuery, setNavQuery] = useState("");
  const [pendingSection, setPendingSection] = useState<SettingsSection | null>(null);
  // Status ke smazání – čeká na potvrzení (mazalo se bez dotazu jedním klikem).
  const [statusToDelete, setStatusToDelete] = useState<StatusMeta | null>(null);

  // Průvodce: přepnutí na správnou záložku, aby byl zvýrazněný prvek viditelný
  useEffect(() => {
    if (isSubsection(tourSection?.subsection)) {
      setSection(sectionFor(tourSection.subsection));
    }
  }, [tourSection?.category, tourSection?.subsection]);

  // Otevřít konkrétní subsekci (např. Aktualizace po kliku na „Jít do nastavení“ v toastu)
  useEffect(() => {
    if (!isSubsection(openToSubsection?.subsection)) return;
    setSection(sectionFor(openToSubsection.subsection));
    onOpenToSubsectionConsumed?.();
  }, [openToSubsection?.category, openToSubsection?.subsection, onOpenToSubsectionConsumed]);

  // Na stránce Klávesové zkratky vypnout globální zkratky (aby Ctrl+Q nevyhodilo jinam)
  useEffect(() => {
    if (section.subsection === "appearance_shortcuts") {
      document.body.dataset.jobsheetShortcutsConfig = "true";
      return () => {
        delete document.body.dataset.jobsheetShortcutsConfig;
      };
    }
  }, [section.subsection]);

  const [uiCfg, setUiCfg] = useState<UIConfig>(defaultUIConfig());
  const [soundsEnabled, setSoundsEnabledState] = useState(() => areSoundsEnabled());
  const [companyData, setCompanyData] = useState<CompanyData>(() => safeLoadCompanyData());
  /** Poslední uložený stav firemních údajů – proti němu se pozná „neuloženo“. */
  const companySavedRef = useRef<CompanyData>(companyData);
  /** Pro který servis se formulář už vyprázdnil – další pokus o načtení nesmí smazat rozepsané. */
  const vyprazdnenoProRef = useRef<string | null>(null);
  const [companySaving, setCompanySaving] = useState(false);
  const [inviteCodeInput, setInviteCodeInput] = useState("");
  const [inviteAcceptLoading, setInviteAcceptLoading] = useState(false);
  const [novyServisNazev, setNovyServisNazev] = useState("");
  const [novyServisObory, setNovyServisObory] = useState<OborKlic[]>([]);
  const [novyServisLoading, setNovyServisLoading] = useState(false);
  
  
  // Calculate tooltip position
  
  
  
  // State for service settings from DB
  const [, setServiceSettingsLoading] = useState(false);
  const [serviceSettingsError, setServiceSettingsError] = useState<string | null>(null);
  /** Servis, jehož údaje firmy opravdu dorazily ze serveru. Bez toho se nesmí ukládat (viz saveCompany). */
  const [firmaNactenaPro, setFirmaNactenaPro] = useState<string | null>(null);
  const [pokusNacteni, setPokusNacteni] = useState(0);
  const [ordersShowClaimsInList, setOrdersShowClaimsInList] = useState(false);
  const [autoPrintForm, setAutoPrintForm] = useState<{
    ticketListOnCreate: boolean;
    ticketListOnStatusKey: string | null;
    warrantyOnCreate: boolean;
    warrantyOnStatusKey: string | null;
    prijetiReklamaceOnCreate: boolean;
    prijetiReklamaceOnStatusKey: string | null;
    vydaniReklamaceOnStatusKey: string | null;
  }>({
    ticketListOnCreate: false,
    ticketListOnStatusKey: null,
    warrantyOnCreate: false,
    warrantyOnStatusKey: null,
    prijetiReklamaceOnCreate: false,
    prijetiReklamaceOnStatusKey: null,
    vydaniReklamaceOnStatusKey: null,
  });
  const [autoPrintFormLoading, setAutoPrintFormLoading] = useState(false);
  const [autoPrintNenacteno, setAutoPrintNenacteno] = useState(false);
  const [autoPrintPokus, setAutoPrintPokus] = useState(0);
  const [jobiDocsConnected, setJobiDocsConnected] = useState<boolean | null>(null);
  const [appVersion, setAppVersion] = useState<string>("…");
  const [smsPhoneRow, setSmsPhoneRow] = useState<{ twilio_number: string; forwarding_number: string | null } | null>(null);
  const [smsPhoneLoading, setSmsPhoneLoading] = useState(false);
  /** Po spárování nebo odpojení iPhonu se číslo servisu načte znovu. */
  const [smsCisloVerze, setSmsCisloVerze] = useState(0);
  const obnovSmsCislo = useCallback(() => setSmsCisloVerze((n) => n + 1), []);
  const [smsProvisionLoading, setSmsProvisionLoading] = useState(false);
  const [smsDisconnectLoading, setSmsDisconnectLoading] = useState(false);
  const [smsOdpojit, setSmsOdpojit] = useState(false);

  useEffect(() => setUiCfg(safeLoadUIConfig()), []);

  useEffect(() => {
    getVersion().then(setAppVersion).catch(() => setAppVersion("?"));
  }, []);
  
  /**
   * Firemní údaje (IČO, DIČ, adresa, bankovní účet...) se čtou z
   * service_settings.config.companyData a mirrorují do localStorage, kde
   * je pořád čtou dokumenty a faktury (safeLoadCompanyData) synchronně –
   * DB je zdroj pravdy, localStorage jen rychlá cache pro místa, která
   * dnes nejdou přes async načtení. Bez týhle druhé zápisu by Nastavení
   * ukazovalo čerstvá data, ale vygenerovaná faktura by pořád použila
   * starou lokální kopii.
   */
  /** Aktuální servis pro callbacky s prázdnými závislostmi (applyServiceConfig). */
  const activeServiceIdRef = useRef(activeServiceId);
  useEffect(() => { activeServiceIdRef.current = activeServiceId; }, [activeServiceId]);

  const applyServiceConfig = useCallback((config: ServiceConfig) => {
    if (config.abbreviation || config.companyData) {
      setCompanyData((prev) => {
        /*
         * Rozdělané pole se ze serveru nepřepisuje.
         *
         * Config chodí i z realtime (druhé okno, jiný počítač). Dřív se jím
         * přepsalo všechno včetně toho, co měl člověk zrovna napsané a
         * neuložené – rozepsané údaje firmy zmizely v půlce psaní a formulář
         * pak hlásil, že chybí povinné pole, které uživatel právě vyplnil.
         * Pole, které se liší od naposledy uloženého stavu, si proto drží
         * hodnotu uživatele; zbytek se ze serveru vezme.
         */
        const zeServeru = {
          ...prev,
          ...(config.companyData as Partial<CompanyData> | undefined),
          abbreviation: config.abbreviation || prev.abbreviation,
        };
        const ulozene = companySavedRef.current;
        const next = { ...zeServeru };
        for (const klic of Object.keys(next) as Array<keyof CompanyData>) {
          const rozdelane = String(prev[klic] ?? "") !== String(ulozene[klic] ?? "");
          if (rozdelane) (next as Record<string, unknown>)[klic] = prev[klic];
        }
        ulozKopiiFirmy(activeServiceIdRef.current, next);
        // Základ je to, co je na serveru – rozdělané změny tak zůstanou
        // v liště „Neuložené změny“ a nezmizí tiše.
        companySavedRef.current = zeServeru;
        return next;
      });
    }
    setOrdersShowClaimsInList(!!config.orders_show_claims_in_list);
    setHodinovaSazbaText(typeof config.hodinova_sazba === "number" ? String(config.hodinova_sazba) : "");
    {
      const zaruka = nastaveniZarukyZConfigu(config as Record<string, unknown>);
      setZarukaSpotrebitelText(String(zaruka.spotrebitel));
      setZarukaFirmaText(String(zaruka.firma));
    }
    setZaokrouhleniPrace(normalizujZaokrouhleni(config.zaokrouhleni_prace));
    setCasNaOprave(config.cas_na_oprave === true);
    setChatZapnuty(config.chat !== false);
  }, []);

  // Load service_settings from DB when activeServiceId changes
  useEffect(() => {
    if (!activeServiceId || !supabase) {
      setServiceSettingsLoading(false);
      setServiceSettingsError(null);
      return;
    }

    setServiceSettingsLoading(true);
    setServiceSettingsError(null);

    // Kopie firemních údajů v prohlížeči patří vždycky jednomu servisu.
    // Po přepnutí (nebo u čerstvě založeného servisu) se musí zahodit, jinak
    // se do formuláře propíše zkratka a adresa cizího servisu.
    if (!companyCacheBelongsTo(activeServiceId) && vyprazdnenoProRef.current !== activeServiceId) {
      const prazdne = defaultCompanyData();
      setCompanyData(prazdne);
      companySavedRef.current = prazdne;
      // Kopii převezme až ulozKopiiFirmy po načtení. Převzít ji hned prázdnou by
      // znamenalo doklady bez údajů firmy, dokud (a jestli) databáze odpoví.
      if (!companyCacheHasOwner()) { try { localStorage.removeItem(STORAGE_KEYS.COMPANY); } catch { /* ignore */ } }
    }
    vyprazdnenoProRef.current = activeServiceId;

    const loadServiceSettings = async () => {
      if (!supabase) {
        setServiceSettingsLoading(false);
        return;
      }

      try {
        const { data, error } = await (supabase
          .from("service_settings") as any)
          .select("config")
          .eq("service_id", activeServiceId)
          .maybeSingle();

        if (error) throw error;

        // Mezitím přepnutý servis: tahle odpověď patří tomu předchozímu.
        if (activeServiceIdRef.current !== activeServiceId) return;
        const config = (data?.config ?? {}) as ServiceConfig;
        if (data?.config) applyServiceConfig(config);
        setFirmaNactenaPro(activeServiceId);

        // Jednorázová migrace: firemní údaje dřív žily jen v localStorage
        // každého zařízení. Když je DB ještě nemá a tady vyplněné jsou,
        // pošlou se nahoru – jinak by kolegové (a web) viděli prázdná pole,
        // dokud by někdo neklikl na Uložit. Kdo nemá oprávnění, RPC odmítne
        // a nic se neděje.
        // Jen kopie, která tomuhle servisu opravdu patří: po přepnutí tu do
        // načtení leží údaje předchozího.
        if (!config.companyData && companyCacheBelongsTo(activeServiceId)) {
          const local = safeLoadCompanyData();
          const hasLocal = !!(local.name?.trim() || local.ico?.trim() || local.addressStreet?.trim() || local.email?.trim());
          if (hasLocal) {
            const res = await mergeServiceConfig(activeServiceId, {
              abbreviation: local.abbreviation || config.abbreviation,
              companyData: local as unknown as Record<string, unknown>,
            });
            if (!res.error) {
              companySavedRef.current = local;
              setCompanyData(local);
            }
          }
        }

        setServiceSettingsLoading(false);
      } catch (err) {
        console.error("[Settings] Error loading service settings:", err);
        setServiceSettingsError(err instanceof Error ? srozumitelnaChyba(err.message) : tr("Neznámá chyba"));
        setServiceSettingsLoading(false);
      }
    };

    loadServiceSettings();
  }, [activeServiceId, applyServiceConfig, pokusNacteni]);

  // Po výpadku načíst znovu, jakmile je zařízení zase online.
  useEffect(() => {
    if (!serviceSettingsError) return;
    const znovu = () => setPokusNacteni((n) => n + 1);
    window.addEventListener("online", znovu);
    return () => window.removeEventListener("online", znovu);
  }, [serviceSettingsError]);

  // Realtime: firemní údaje a nabídky změněné kolegou/jiným zařízením se
  // propíšou i bez obnovení stránky.
  useEffect(() => {
    if (!activeServiceId) return;
    return subscribeServiceConfig(activeServiceId, applyServiceConfig);
  }, [activeServiceId, applyServiceConfig]);

  useEffect(() => {
    const client = getTypedSupabaseClient();
    if (!activeServiceId || !client) {
      setSmsPhoneRow(null);
      setSmsPhoneLoading(false);
      return;
    }
    let zruseno = false;
    setSmsPhoneRow(null);
    setSmsPhoneLoading(true);
    client
      .from("service_phone_numbers")
      .select("twilio_number, forwarding_number")
      .eq("service_id", activeServiceId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (zruseno) return; // mezitím je otevřený jiný servis
        setSmsPhoneLoading(false);
        if (error) {
          setSmsPhoneRow(null);
          return;
        }
        setSmsPhoneRow(data ?? null);
      });
    return () => { zruseno = true; };
  }, [activeServiceId, smsCisloVerze]);

  useEffect(() => {
    if (section.subsection !== "orders_tisk_dokumentu") return;
    let cancelled = false;
    const check = () => { isJobiDocsRunning().then((ok) => { if (!cancelled) setJobiDocsConnected(ok); }); };
    check();
    const id = setInterval(check, 3000);
    return () => { cancelled = true; clearInterval(id); };
  }, [section.subsection]);

  // Load auto-print config when opening Tisk dokumentů
  useEffect(() => {
    if (section.subsection !== "orders_tisk_dokumentu" || !activeServiceId) return;
    let cancelled = false;
    setAutoPrintFormLoading(true);
    setAutoPrintNenacteno(false);
    nactiConfigDokumentu(activeServiceId).then((r) => {
      if (cancelled) return;
      setAutoPrintFormLoading(false);
      // Bez načteného stavu by se ukázalo „vše vypnuto“ a uložení by to potvrdilo.
      if (r.stav === "chyba") { setAutoPrintNenacteno(true); return; }
      const ap = (r.stav === "ok" ? (r.config.autoPrint as Partial<AutoPrintConfig> | undefined) : undefined) ?? {};
      setAutoPrintForm({
        ticketListOnCreate: !!ap.ticketListOnCreate,
        ticketListOnStatusKey: ap.ticketListOnStatusKey ?? null,
        warrantyOnCreate: !!ap.warrantyOnCreate,
        warrantyOnStatusKey: ap.warrantyOnStatusKey ?? null,
        prijetiReklamaceOnCreate: !!ap.prijetiReklamaceOnCreate,
        prijetiReklamaceOnStatusKey: ap.prijetiReklamaceOnStatusKey ?? null,
        vydaniReklamaceOnStatusKey: ap.vydaniReklamaceOnStatusKey ?? null,
      });
    }).catch(() => { if (!cancelled) { setAutoPrintFormLoading(false); setAutoPrintNenacteno(true); } });
    return () => { cancelled = true; };
  }, [section.subsection, activeServiceId, autoPrintPokus]);

  /** Hodinová sazba servisu (Kč/h) – výchozí pro položku „Hodinová práce“ v zakázce. */
  const [hodinovaSazbaText, setHodinovaSazbaText] = useState("");
  /** Výchozí záruka na opravu v měsících (config.zaruka_opravy_mesice / _firma) – text pole. */
  const [zarukaSpotrebitelText, setZarukaSpotrebitelText] = useState(String(VYCHOZI_ZARUKA_SPOTREBITEL));
  const [zarukaFirmaText, setZarukaFirmaText] = useState(String(VYCHOZI_ZARUKA_FIRMA));
  /** Krok zaokrouhlení naměřeného času při přenosu do hodinové práce (config.zaokrouhleni_prace). */
  const [zaokrouhleniPrace, setZaokrouhleniPrace] = useState<number>(VYCHOZI_ZAOKROUHLENI_PRACE);
  /*
   * Samoukládací prvky vrací, jestli se zápis povedl.
   *
   * Volají se jako `save…(…).then(() => hint.show())`, a protože chybu
   * spolknou uvnitř, doběhly i po neúspěchu – vedle hlášky „nepodařilo se
   * uložit“ tak naskočilo zelené „Uloženo“. Kdo to přehlédl, odešel od
   * počítače s tím, že je hotovo, a hodnota zůstala stará.
   */
  const saveZaokrouhleniPrace = useCallback(async (minut: number): Promise<boolean> => {
    if (!activeServiceId || !supabase) return false;
    setZaokrouhleniPrace(minut);
    try {
      const { error } = await (supabase as any).rpc("update_service_settings", { p_service_id: activeServiceId, p_patch: { config: { zaokrouhleni_prace: minut } } });
      if (error) throw new Error(error.message);
      window.dispatchEvent(new CustomEvent("jobsheet:ui-updated"));
      return true;
    } catch (err) {
      console.error("[Settings] saveZaokrouhleniPrace", err);
      showToast(tr("Nastavení se nepodařilo uložit"), "error");
      return false;
    }
  }, [activeServiceId]);
  /** Chat týmu (service_settings.config.chat, výchozí zapnuto – je zdarma). */
  const [chatZapnuty, setChatZapnuty] = useState(true);
  const saveChatZapnuty = useCallback(async (zapnuto: boolean): Promise<boolean> => {
    if (!activeServiceId || !supabase) return false;
    setChatZapnuty(zapnuto);
    try {
      const { error } = await (supabase as any).rpc("update_service_settings", { p_service_id: activeServiceId, p_patch: { config: { chat: zapnuto } } });
      if (error) throw new Error(error.message);
      window.dispatchEvent(new CustomEvent("jobsheet:ui-updated"));
      return true;
    } catch (err) {
      console.error("[Settings] saveChatZapnuty", err);
      showToast(tr("Nastavení se nepodařilo uložit"), "error");
      return false;
    }
  }, [activeServiceId]);
  /** Stopky na zakázce – volitelná funkce (service_settings.config.cas_na_oprave). */
  const [casNaOprave, setCasNaOprave] = useState(false);
  const saveCasNaOprave = useCallback(async (zapnuto: boolean): Promise<boolean> => {
    if (!activeServiceId || !supabase) return false;
    setCasNaOprave(zapnuto);
    try {
      // RPC chybu nevyhazuje, vrací ji – bez téhle kontroly by `catch` níž
      // nikdy nezabral a přepínač by se tvářil uloženě.
      const { error } = await (supabase as any).rpc("update_service_settings", { p_service_id: activeServiceId, p_patch: { config: { cas_na_oprave: zapnuto } } });
      if (error) throw new Error(error.message);
      window.dispatchEvent(new CustomEvent("jobsheet:ui-updated"));
      return true;
    } catch (err) {
      console.error("[Settings] saveCasNaOprave", err);
      showToast(tr("Nastavení se nepodařilo uložit"), "error");
      return false;
    }
  }, [activeServiceId]);

  const saveHodinovaSazba = useCallback(async (text: string): Promise<boolean> => {
    // Nenačtená sazba je v poli prázdná; pouhé opuštění pole by ji smazalo.
    if (supabase && activeServiceId && firmaNactenaPro !== activeServiceId) return false;
    if (!activeServiceId || !supabase) return false;
    const cislo = parseFloat(text.replace(",", "."));
    const hodnota = Number.isFinite(cislo) && cislo > 0 ? Math.round(cislo * 100) / 100 : null;
    try {
      const { error } = await (supabase as any).rpc("update_service_settings", {
        p_service_id: activeServiceId,
        p_patch: { config: { hodinova_sazba: hodnota } },
      });
      if (error) throw new Error(error.message);
      setHodinovaSazbaText(hodnota == null ? "" : String(hodnota));
      window.dispatchEvent(new CustomEvent("jobsheet:ui-updated"));
      return true;
    } catch (err) {
      console.error("[Settings] saveHodinovaSazba", err);
      showToast(tr("Sazbu se nepodařilo uložit"), "error");
      return false;
    }
  }, [activeServiceId, firmaNactenaPro]);

  /**
   * Výchozí záruka na opravu. Čte ji trigger v databázi při vydání zakázky
   * (migrace 20260927150000), proto se ukládá jako číslo. Prázdné pole
   * vrátí výchozí hodnotu (24 / 12 měsíců).
   */
  const saveZarukaOpravy = useCallback(async (druh: "spotrebitel" | "firma", text: string): Promise<boolean> => {
    if (!activeServiceId || !supabase) return false;
    const vychozi = druh === "firma" ? VYCHOZI_ZARUKA_FIRMA : VYCHOZI_ZARUKA_SPOTREBITEL;
    const hodnota = normalizujMesice(text) ?? vychozi;
    const klic = druh === "firma" ? "zaruka_opravy_mesice_firma" : "zaruka_opravy_mesice";
    try {
      const { error } = await (supabase as any).rpc("update_service_settings", {
        p_service_id: activeServiceId,
        p_patch: { config: { [klic]: hodnota } },
      });
      if (error) throw new Error(error.message);
      (druh === "firma" ? setZarukaFirmaText : setZarukaSpotrebitelText)(String(hodnota));
      window.dispatchEvent(new CustomEvent("jobsheet:ui-updated"));
      return true;
    } catch (err) {
      console.error("[Settings] saveZarukaOpravy", err);
      showToast(tr("Záruku se nepodařilo uložit"), "error");
      return false;
    }
  }, [activeServiceId]);

  const saveOrdersShowClaimsInList = useCallback(async (value: boolean) => {
    if (!activeServiceId || !supabase) return;
    try {
      const { error } = await (supabase as any).rpc("update_service_settings", {
        p_service_id: activeServiceId,
        p_patch: { config: { orders_show_claims_in_list: value } },
      });
      if (error) throw new Error(error.message);
      setOrdersShowClaimsInList(value);
      showToast(tr("Uloženo"), "success");
      window.dispatchEvent(new CustomEvent("jobsheet:ui-updated"));
    } catch (err) {
      console.error("[Settings] saveOrdersShowClaimsInList", err);
      reportError({
        code: "settings.save_failed",
        error: err,
        userMessage: tr("Chyba při ukládání"),
        source: "Settings.save",
      });
    }
  }, [activeServiceId]);

  // Save only when explicitly changed, not on every render
  const prevUiCfgRef = useRef<UIConfig | null>(null);
  useEffect(() => {
    if (prevUiCfgRef.current && JSON.stringify(prevUiCfgRef.current) !== JSON.stringify(uiCfg)) {
      saveUIConfig(uiCfg);
    }
    prevUiCfgRef.current = uiCfg;
  }, [uiCfg]);
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      // Firemní údaje se z jiného okna nepřebírají: může v něm být jiný servis.
      // Změny stejného servisu přijdou ze serveru (subscribeServiceConfig).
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

  const [draft, setDraft] = useState<StatusMeta>({
    key: "",
    label: "",
    bg: STATUS_COLOR_PALETTE[0].bg,
    fg: STATUS_COLOR_PALETTE[0].fg,
    isFinal: false,
  });
  
  const [showCustomColor, setShowCustomColor] = useState(false);
  /* „Upravit“ u existujícího statusu: editor je nad seznamem, u delšího
     seznamu mimo obrazovku – kliknutí dřív jen tiše naplnilo formulář
     a nic viditelného se nestalo. Sjede se k němu a fokus jde do názvu. */
  const statusEditorRef = useRef<HTMLDivElement | null>(null);
  const statusNazevRef = useRef<HTMLInputElement | null>(null);
  const upravitStatus = (s: StatusMeta) => {
    setDraft({ ...s });
    // Vlastní barva mimo paletu: rovnou ukázat pole s barvou, ať je jasné, odkud je.
    setShowCustomColor(!!s.bg && !STATUS_COLOR_PALETTE.some((c) => c.bg.toLowerCase() === s.bg!.toLowerCase()));
    window.setTimeout(() => {
      statusEditorRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      statusNazevRef.current?.focus({ preventScroll: true });
    }, 30);
  };
  const zrusitUpravuStatusu = () => {
    setDraft({ key: "", label: "", bg: STATUS_COLOR_PALETTE[0].bg, fg: STATUS_COLOR_PALETTE[0].fg, isFinal: false });
    setShowCustomColor(false);
  };
  /** Nativní výběr barvy (kolečko) chce vždycky #rrggbb; nevalidní hex nechá poslední platnou. */
  const hexProKolecko = (v: string | undefined, zaloha: string) => (/^#[0-9a-f]{6}$/i.test(v ?? "") ? (v as string) : zaloha);

  // Generate unique key from label automatically
  const generateKeyFromLabel = (label: string, existingKeys: Set<string> = new Set()): string => {
    if (!label) return "";
    
    // Convert to lowercase
    let baseKey = label.toLowerCase();
    
    // Remove diacritics (Czech characters)
    // bez-prekladu-od: převod názvu na klíč
    const diacriticsMap: Record<string, string> = {
      'á': 'a', 'č': 'c', 'ď': 'd', 'é': 'e', 'ě': 'e', 'í': 'i', 'ň': 'n',
      'ó': 'o', 'ř': 'r', 'š': 's', 'ť': 't', 'ú': 'u', 'ů': 'u', 'ý': 'y', 'ž': 'z'
    };
    baseKey = baseKey.replace(/[áčďéěíňóřšťúůýž]/g, (char) => diacriticsMap[char] || char);
    // bez-prekladu-do
    
    // Replace spaces and special characters with underscores
    baseKey = baseKey.replace(/[^a-z0-9]+/g, '_');
    
    // Remove leading/trailing underscores
    baseKey = baseKey.replace(/^_+|_+$/g, '');
    
    // Limit length to 50 characters
    if (baseKey.length > 50) {
      baseKey = baseKey.substring(0, 50);
      baseKey = baseKey.replace(/_+$/, ''); // Remove trailing underscores after truncation
    }
    
    // Ensure uniqueness by appending a number if needed
    let key = baseKey;
    let counter = 1;
    while (existingKeys.has(key)) {
      key = `${baseKey}_${counter}`;
      counter++;
      // Prevent infinite loop
      if (counter > 1000) break;
    }
    
    return key;
  };

  const keyTrim = draft.key.trim();
  const labelTrim = draft.label.trim();

  const keyExists = useMemo(() => {
    if (!keyTrim) return false;
    return statuses.some((s) => s.key === keyTrim);
  }, [keyTrim, statuses]);

  const canSave = keyTrim.length > 0 && labelTrim.length > 0;

  const selectedQuick = uiCfg.home.orderFilters.selectedQuickStatusFilters;

  useEffect(() => {
    const existingKeys = new Set(statuses.map((s) => s.key));
    const cleaned = selectedQuick.filter((k) => existingKeys.has(k));
    if (cleaned.length !== selectedQuick.length) {
      setUiCfg((p) => ({
        ...p,
        home: { ...p.home, orderFilters: { ...p.home.orderFilters, selectedQuickStatusFilters: cleaned } },
      }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statuses]);

  const toggleQuick = (key: string) => {
    setUiCfg((p) => {
      const curr = p.home.orderFilters.selectedQuickStatusFilters;
      const exists = curr.includes(key);
      const next = exists ? curr.filter((x) => x !== key) : [...curr, key];
      return {
        ...p,
        home: {
          ...p.home,
          orderFilters: { ...p.home.orderFilters, selectedQuickStatusFilters: next },
        },
      };
    });
  };

  const border = "1px solid var(--border)";

  // „Uloženo“ u samoukládacích prvků – jedno na kartu.
  const hintEfekty = useSavedHint();
  const hintNovyVzhled = useSavedHint();
  const hintMeritko = useSavedHint();
  const hintFab = useSavedHint();
  const hintZvuky = useSavedHint();
  const hintZobrazeni = useSavedHint();
  const hintZvyrazneni = useSavedHint();
  const hintPoradi = useSavedHint();
  const hintRucniPoradi = useSavedHint();
  const hintSidebar = useSavedHint();
  const hintModuly = useSavedHint();
  const hintStrankovani = useSavedHint();
  const hintFiltry = useSavedHint();
  const hintDalsiFiltry = useSavedHint();
  const hintReklamace = useSavedHint();
  const hintZaruka = useSavedHint();
  const hintSazba = useSavedHint();
  const hintPovinne = useSavedHint();
  const hintTisk = useSavedHint();
  const hintTema = useSavedHint();

  const updateUi = (next: UIConfig, hint?: { show: () => void }) => {
    setUiCfg(next);
    saveUIConfig(next);
    hint?.show();
  };

  // ---- Firemní údaje: jedna lišta „Neuložené změny“ pro Údaje firmy i Kontakty ----
  const companyDirty = JSON.stringify(companyData) !== JSON.stringify(companySavedRef.current);
  /** Povinná pole (označená * v Údajích firmy a Kontaktech) a formát e-mailu – dřív se
   *  uložila i prázdná zkratka, ze které se generují kódy zakázek. */
  /*
   * Povinná pole se hlídají **po sekcích**, ne všechna najednou.
   *
   * Firemní údaje jsou rozdělené na dvě obrazovky (Údaje firmy, Kontakty), ale
   * ukládají se jedním zápisem. Když se kontrolovalo všechno naráz, nový servis
   * se nedal vyplnit vůbec: v Údajích firmy to vynadalo za telefon a e-mail
   * (které jsou na druhé obrazovce), v Kontaktech za zkratku a IČO – a mezi
   * přepnutím se rozdělaná polovina ztratila. Uživatel tak dokola dostával
   * hlášku o polích, která před sebou ani neviděl.
   *
   * Teď se ukládá po částech: každá obrazovka hlídá to svoje. Že chybí zbytek,
   * připomene karta „První kroky“ a hláška u tisku dokladů.
   */
  const validateCompany = (d: CompanyData, kde: SekceFirmy = "vse"): string | null => zkontrolujFiremniUdaje(d, kde);

  /** Povinná pole, která při posledním pokusu o uložení chyběla – zvýrazní se přímo u pole. */
  const [chybnaPole, setChybnaPole] = useState<Set<string>>(() => new Set());
  const chybaPole = (k: keyof CompanyData): string | undefined => (chybnaPole.has(k) ? tr("Vyplňte toto pole.") : undefined);
  const upravFirmu = <K extends keyof CompanyData>(k: K, v: CompanyData[K]) => {
    setCompanyData((p) => ({ ...p, [k]: v }));
    if (chybnaPole.has(k)) setChybnaPole((prev) => { const n = new Set(prev); n.delete(k); return n; });
  };

  const saveCompany = async (kde: SekceFirmy = "vse") => {
    /* Ukládá se celý objekt údajů firmy najednou. Dokud nedorazil ze serveru,
       je ve formuláři prázdno nebo stará kopie z prohlížeče a uložení by
       přepsalo IČO, účet i kontakty. */
    if (supabase && activeServiceId && firmaNactenaPro !== activeServiceId) {
      const zprava = tr("Údaje firmy se zatím nenačetly ze serveru, proto je teď nejde uložit. Zkusím je načíst znovu, vaše změny zůstanou.");
      showToast(zprava, "error");
      setPokusNacteni((n) => n + 1);
      throw new Error(zprava);
    }
    const problem = validateCompany(companyData, kde);
    if (problem) {
      const hlida = kde === "vse" ? [...POLE_SEKCE.service_basic, ...POLE_SEKCE.service_contact] : POLE_SEKCE[kde];
      setChybnaPole(new Set(hlida.filter(([k]) => !String((companyData as Record<string, unknown>)[k] ?? "").trim()).map(([k]) => k)));
      showToast(problem, "error");
      throw new Error(problem);
    }
    setChybnaPole(new Set());
    setCompanySaving(true);
    try {
      await saveServiceSettings(companyData);
      companySavedRef.current = companyData;
    } finally {
      setCompanySaving(false);
    }
  };
  const discardCompany = () => setCompanyData(companySavedRef.current);

  // ---- Hlídání neuložených změn při přepnutí sekce ----
  const childUnsavedRef = useRef<UnsavedHandle | null>(null);
  const registerUnsaved = useCallback((h: UnsavedHandle | null) => { childUnsavedRef.current = h; }, []);
  const isCompanySection = section.subsection === "service_basic" || section.subsection === "service_contact";
  const currentUnsaved = (): UnsavedHandle | null =>
    isCompanySection
      // Ukládá se ta sekce, ze které uživatel odchází – jinak by ho odchod
      // z Údajů firmy zastavil kvůli telefonu, který je až v Kontaktech.
      ? { dirty: companyDirty, save: () => saveCompany(section.subsection as "service_basic" | "service_contact"), discard: discardCompany }
      : childUnsavedRef.current;
  useRozdelano(() => companyDirty || !!childUnsavedRef.current?.dirty);
  const requestSection = (next: SettingsSection) => {
    if (next.subsection === section.subsection) return;
    const h = currentUnsaved();
    if (h?.dirty) { setPendingSection(next); return; }
    setSection(next);
  };

  /** Co uživatel smí vidět – podle role, nároků servisu a platformy. */
  const viditelnost = useMemo<Viditelnost>(() => ({
    isAdmin: !!isAdmin,
    isRootOwner: !!isRootOwner,
    canManageDocuments: !!canManageDocuments,
    maModul,
    maApi,
    desktop: isDesktop(),
  }), [isAdmin, isRootOwner, canManageDocuments, maModul, maApi]);

  /** Stav důležitých nastavení (hotovo / chybí) – pro Začínáme a tečky v navigaci. */
  const stavNastaveni = useStavNastaveni({
    activeServiceId,
    companyData,
    hodinovaSazba: hodinovaSazbaText,
    smsCislo: !!smsPhoneRow?.twilio_number,
    viditelnost,
  });

  const categories = useMemo<SkupinaDef[]>(() => viditelneSkupiny(viditelnost).map((s) => ({
    ...s,
    stranky: s.stranky.map((p) => (p.key === "about_updates" && updateAvailable ? { ...p, badge: 1 } : p)),
  })), [viditelnost, updateAvailable]);

  /*
   * Hluboký odkaz (nebo přepnutí servisu) na stránku, kterou uživatel nesmí
   * vidět, vede na Začínáme. Rozhoduje role a platforma – ne nároky servisu:
   * ty se načítají později a stránka bez nároku sama vysvětlí, že funkce
   * není v tarifu (FunkceTarifu). Tak se to chovalo i dřív.
   */
  useEffect(() => {
    const bezNaroku: Viditelnost = { ...viditelnost, maModul: () => true, maApi: true };
    if (smiVidet(section.subsection, bezNaroku)) return;
    // Šablony dokumentů jsou jen ve webu – na desktopu vede odkaz do JobiDocs a tisku.
    if (section.subsection === "documents_sablony") { setSection(sectionFor("orders_tisk_dokumentu")); return; }
    // Bez načtené role se nepřesměrovává (admin by na chvilku vypadal jako člen).
    if (!roleNactena && section.subsection !== "service_owner") return;
    setSection(sectionFor("start_overview"));
  }, [section.subsection, viditelnost, roleNactena]);

  const aktualniSkupina = categories.find((c) => c.stranky.some((p) => p.key === section.subsection));
  const aktualniStranka: StrankaDef | undefined = aktualniSkupina?.stranky.find((p) => p.key === section.subsection) ?? strankaDef(section.subsection);

  const pendingHandle = pendingSection ? currentUnsaved() : null;

  return (
    <UnsavedGuardProvider register={registerUnsaved}>
    <div data-tour="settings-content" data-section={section.subsection} style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}>
      <div className="str-nadpis" style={{ fontSize: "var(--text-xl)", fontWeight: 950, color: "var(--text)" }}>{tr("Nastavení")}</div>

      <div
        className={isNarrow ? undefined : "settings-mrizka--pocitac"}
        style={{
          display: isNarrow ? "flex" : "grid",
          flexDirection: "column",
          gridTemplateColumns: "236px minmax(0, 1fr)",
          gap: "var(--space-5)",
          // Ve sloupci (telefon) musí být stretch: se start se obsah
          // nesmršťuje na šířku displeje, ale roste podle nejširšího prvku
          // (dlaždice režimů zobrazení měly 800 px) a stránka přetékala.
          alignItems: isNarrow ? "stretch" : "start",
        }}
      >
      <SettingsNav
        categories={categories}
        aktivni={section.subsection}
        onSelect={(sub) => requestSection(sectionFor(sub))}
        query={navQuery}
        onQueryChange={setNavQuery}
        isNarrow={isNarrow}
        stav={stavNastaveni.stav}
      />

      <div className="settings-obsah" style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)", minWidth: 0, maxWidth: "100%" }}>

      {aktualniStranka && (
        <SettingsPageHeader
          skupina={aktualniSkupina?.category === "start" ? undefined : aktualniSkupina?.label}
          nazev={aktualniStranka.label}
          popis={aktualniStranka.popis}
          rozsah={aktualniStranka.rozsah}
        />
      )}

      {serviceSettingsError && ["start_overview", "service_basic", "service_contact", "orders_prace", "orders_reklamace"].includes(section.subsection) && (
        <NastaveniNenacteno onZnovu={() => setPokusNacteni((n) => n + 1)} />
      )}

      {section.subsection === "start_overview" && (
        <ZacinameSection
          // Bez načtených údajů by přehled tvrdil „Chybí“ i u vyplněných věcí.
          polozky={serviceSettingsError ? [] : stavNastaveni.polozky}
          skupiny={categories}
          onOtevrit={(sub) => requestSection(sectionFor(sub))}
          muzeSpravovat={!!isAdmin}
        />
      )}

      {/* FIRMA - ÚDAJE FIRMY */}
      {section.subsection === "service_basic" && (
        <>
          <Card>
            <CardHeader title={tr("Identifikace")} description={tr("Tiskne se v hlavičce zakázkového listu, faktury a protokolů. Pole s * jsou povinná.")} />
            <div className="ui-form">
              <div className="ui-field-grid">
                <Field label={tr("Název servisu")} required error={chybaPole("name")} dataTour="settings-firma-nazev">
                  {({ id, describedBy, invalid }) => (
                    <Input id={id} aria-describedby={describedBy} invalid={invalid} value={companyData.name} onChange={(e) => upravFirmu("name", e.target.value)} placeholder={tr("Servis Novák")} autoComplete="organization" />
                  )}
                </Field>
                <Field label={tr("Zkratka")} required error={chybaPole("abbreviation")} hint={tr("Krátká značka servisu, např. SRV – z ní je číslo zakázky (SRV26000001).")} dataTour="settings-firma-zkratka">
                  {({ id, describedBy, invalid }) => (
                    <Input id={id} aria-describedby={describedBy} invalid={invalid} value={companyData.abbreviation} onChange={(e) => upravFirmu("abbreviation", e.target.value)} placeholder={tr("SRV")} maxLength={10} />
                  )}
                </Field>
              </div>
              <div className="ui-field-grid" data-tour="settings-firma-ico">
                <Field label={tr("IČO")} required error={chybaPole("ico")}>
                  {({ id, describedBy, invalid }) => (
                    <Input id={id} aria-describedby={describedBy} invalid={invalid} value={companyData.ico} onChange={(e) => upravFirmu("ico", e.target.value)} placeholder="12345678" inputMode="numeric" />
                  )}
                </Field>
                <Field label={tr("DIČ")} optional hint={tr("Jen pokud jste plátce DPH.")}>
                  {({ id, describedBy }) => (
                    <Input id={id} aria-describedby={describedBy} value={companyData.dic} onChange={(e) => upravFirmu("dic", e.target.value)} placeholder={tr("CZ12345678")} />
                  )}
                </Field>
              </div>

              <div className="ui-form" data-tour="settings-firma-adresa">
              <div className="ui-form__section">{tr("Adresa")}</div>
              <Field label={tr("Ulice a číslo popisné")} required error={chybaPole("addressStreet")}>
                {({ id, describedBy, invalid }) => (
                  <Input id={id} aria-describedby={describedBy} invalid={invalid} value={companyData.addressStreet} onChange={(e) => upravFirmu("addressStreet", e.target.value)} placeholder={tr("Dlouhá 12")} autoComplete="street-address" />
                )}
              </Field>
              <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 2fr) minmax(110px, 1fr)", gap: "var(--space-4)" }}>
                <Field label={tr("Město")} required error={chybaPole("addressCity")}>
                  {({ id, describedBy, invalid }) => (
                    <Input id={id} aria-describedby={describedBy} invalid={invalid} value={companyData.addressCity} onChange={(e) => upravFirmu("addressCity", e.target.value)} placeholder={tr("Praha")} autoComplete="address-level2" />
                  )}
                </Field>
                <Field label={tr("PSČ")} required error={chybaPole("addressZip")}>
                  {({ id, describedBy, invalid }) => (
                    <Input id={id} aria-describedby={describedBy} invalid={invalid} value={companyData.addressZip} onChange={(e) => upravFirmu("addressZip", e.target.value)} placeholder="110 00" inputMode="numeric" autoComplete="postal-code" />
                  )}
                </Field>
              </div>
              </div>

              <div className="ui-form__section">{tr("Jazyk a telefon")}</div>
              <div className="ui-field-grid">
                <Field label={tr("Jazyk dokumentů")} required hint={tr("V jakém jazyce se tisknou doklady.")}>
                  <LanguagePicker
                    value={companyData.language}
                    onChange={(value) => upravFirmu("language", value)}
                  />
                </Field>
                <Field label={tr("Výchozí předvolba telefonu")} required error={chybaPole("defaultPhonePrefix")} hint={tr("Doplní se k číslu zákazníka bez předvolby.")}>
                  {({ id, describedBy, invalid }) => (
                    <Input id={id} aria-describedby={describedBy} invalid={invalid} value={companyData.defaultPhonePrefix} onChange={(e) => upravFirmu("defaultPhonePrefix", e.target.value)} placeholder="+420" style={{ maxWidth: 140 }} />
                  )}
                </Field>
              </div>
            </div>
          </Card>

          <UnsavedBar dirty={companyDirty} saving={companySaving} onSave={() => { saveCompany("service_basic").catch(() => {}); }} onDiscard={discardCompany} />
        </>
      )}

      {/* FIRMA - KONTAKTY */}
      {section.subsection === "service_contact" && (
        <>
          <Card data-tour="settings-kontakty">
            <CardHeader title={tr("Kontakt na servis")} description={tr("Zákazník ho uvidí na dokladech, v SMS a v odkazu na stav zakázky.")} />
            <div className="ui-form">
              <div className="ui-field-grid">
                <Field label={tr("Telefon")} required error={chybaPole("phone")}>
                  {({ id, describedBy, invalid }) => (
                    <Input id={id} type="tel" aria-describedby={describedBy} invalid={invalid} value={companyData.phone} onChange={(e) => upravFirmu("phone", e.target.value)} placeholder="+420 123 456 789" autoComplete="tel" />
                  )}
                </Field>
                <Field label={tr("E-mail")} required error={chybaPole("email")}>
                  {({ id, describedBy, invalid }) => (
                    <Input id={id} type="email" aria-describedby={describedBy} invalid={invalid} value={companyData.email} onChange={(e) => upravFirmu("email", e.target.value)} placeholder={tr("servis@example.cz")} autoComplete="email" />
                  )}
                </Field>
              </div>
              <Field label={tr("Web")} optional>
                {({ id, describedBy }) => (
                  <Input id={id} type="url" aria-describedby={describedBy} value={companyData.website} onChange={(e) => upravFirmu("website", e.target.value)} placeholder={tr("www.example.cz")} autoComplete="url" />
                )}
              </Field>
            </div>
          </Card>
          <Card>
            <CardHeader title={tr("Bankovní účet")} description={tr("Tiskne se na fakturu; s vyplněným účtem dostane faktura i QR kód pro platbu.")} />
            <div className="ui-form">
              <Field label={tr("Číslo účtu")} optional hint={tr("Ve tvaru číslo/kód banky.")}>
                {({ id, describedBy }) => (
                  <Input id={id} aria-describedby={describedBy} value={companyData.bankAccount} onChange={(e) => upravFirmu("bankAccount", e.target.value)} placeholder="123456789/0100" />
                )}
              </Field>
              <UpozorneniNaUcet ucet={companyData.bankAccount} iban={companyData.iban} />
              <Advanced label={tr("IBAN a SWIFT (platby ze zahraničí)")} defaultOpen={!!(companyData.iban || companyData.swift)}>
                <div className="ui-field-grid" style={{ paddingTop: "var(--space-2)" }}>
                  <Field label={tr("IBAN")} optional>
                    {({ id }) => (
                      <Input id={id} value={companyData.iban} onChange={(e) => upravFirmu("iban", e.target.value)} placeholder={tr("CZ6508000000192000145399")} />
                    )}
                  </Field>
                  <Field label={tr("SWIFT / BIC")} optional>
                    {({ id }) => (
                      <Input id={id} value={companyData.swift} onChange={(e) => upravFirmu("swift", e.target.value)} placeholder={tr("GIBACZPX")} />
                    )}
                  </Field>
                </div>
              </Advanced>
            </div>
          </Card>
          <UnsavedBar dirty={companyDirty} saving={companySaving} onSave={() => { saveCompany("service_contact").catch(() => {}); }} onDiscard={discardCompany} />
        </>
      )}

      {/* FIRMA - FAKTURACE A DPH */}
      {section.subsection === "service_billing" && (
        <>
          <DphNastaveni activeServiceId={activeServiceId} />
          <SplatnostNastaveni activeServiceId={activeServiceId} />
          {activeServiceId && isAdmin && maModul("invoices") && <UzamceniObdobiNastaveni activeServiceId={activeServiceId} />}
          {activeServiceId && maModul("invoices") && <AutomatickaFakturaNastaveni activeServiceId={activeServiceId} smiUpravit={isAdmin} />}
          {activeServiceId && isAdmin && maModul("accounting") && <IntegrationsSettings key={activeServiceId} activeServiceId={activeServiceId} />}
        </>
      )}

      {/* KOMUNIKACE - SMS */}
      {section.subsection === "communication_kontakty" && (
        <KontaktyTelefonSection serviceId={activeServiceId} serviceName={services.find((x) => x.service_id === activeServiceId)?.service_name ?? tr("servisu")} />
      )}

      {section.subsection === "service_sms" && activeServiceId && (
        <>
          <Card>
            <div style={{ fontWeight: 900, fontSize: "var(--text-base)", marginBottom: "var(--space-2)", color: "var(--text)" }}>{tr("SMS komunikace")}</div>
            <div style={{ fontSize: "var(--text-base)", color: "var(--muted)", marginBottom: 16 }}>
              {tr("Vlastní telefonní číslo pro SMS a hovory se zákazníky")}
            </div>

            {smsPhoneLoading ? (
              <div style={{ padding: "var(--space-4)", textAlign: "center", color: "var(--muted)" }}>{tr("Načítám…")}</div>
            ) : !smsPhoneRow ? (
              <>
                <p style={{ marginBottom: 16, color: "var(--text)", fontSize: "var(--text-base)" }}>
                  {tr("Aktivací SMS získáte vlastní telefonní číslo pro komunikaci se zákazníky.")}
                </p>
                <button
                  type="button"
                  disabled={smsProvisionLoading}
                  onClick={async () => {
                    const token = session?.access_token;
                    if (!token || !activeServiceId) {
                      showToast(tr("Přihlaste se a zvolte servis"), "error");
                      return;
                    }
                    setSmsProvisionLoading(true);
                    try {
                      const res = await supabaseFetch(`${supabaseUrl}/functions/v1/sms-provision`, {
                        method: "POST",
                        headers: {
                          "Content-Type": "application/json",
                          Authorization: `Bearer ${token}`,
                        },
                        body: JSON.stringify({ service_id: activeServiceId }),
                      });
                      const raw = await res.text();
                      let data: { error?: string; detail?: string; twilio_number?: string } = {};
                      try {
                        if (raw) data = JSON.parse(raw);
                      } catch {
                        if (!res.ok) data = { error: raw || `HTTP ${res.status}` };
                      }
                      if (!res.ok) {
                        const msg = (data.error ?? data.detail ?? raw) || `Chyba ${res.status}`;
                        throw new Error(msg);
                      }
                      const errMsg = data.error;
                      if (errMsg) throw new Error(errMsg);
                      if (data.twilio_number) {
                        setSmsPhoneRow({ twilio_number: data.twilio_number, forwarding_number: null });
                        showToast(tr("SMS aktivována. Číslo: ") + data.twilio_number, "success");
                      }
                    } catch (e) {
                      const msg = e instanceof Error ? e.message : tr("Nepodařilo se aktivovat SMS");
                      showToast(msg, "error");
                    } finally {
                      setSmsProvisionLoading(false);
                    }
                  }}
                  style={{
                    padding: "12px 24px",
                    borderRadius: 12,
                    border: "none",
                    background: smsProvisionLoading ? "var(--panel-2)" : "var(--accent)",
                    color: smsProvisionLoading ? "var(--muted)" : "var(--accent-fg)",
                    fontWeight: 700,
                    fontSize: "var(--text-base)",
                    cursor: smsProvisionLoading ? "not-allowed" : "pointer",
                  }}
                >
                  {smsProvisionLoading ? tr("Aktivuji…") : tr("Aktivovat SMS")}
                </button>
              </>
            ) : (
              <>
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 16 }}>
                  <span style={{ fontSize: "var(--text-base)", color: "var(--text)" }}>
                    {tr("Přidělené číslo:")} <strong>{smsPhoneRow.twilio_number.replace(/(\+420)(\d{3})(\d{3})(\d{3})/, "$1 $2 $3 $4")}</strong>
                  </span>
                  <span style={{ fontSize: "var(--text-xs)", fontWeight: 700, color: "var(--success-text)", background: "var(--success-muted)", padding: "4px 8px", borderRadius: 8 }}>{tr("Aktivní")}</span>
                </div>
                {/* Přesměrování hovorů tu bylo, ale sdílené číslo má v Twiliu jen SMS
                    (hlas ne), takže se hovor nikdy nespojí a nastavení nemělo účinek.
                    Vrátit, až bude číslo s hlasem – logika v sms-voice zůstává. */}
                <div style={{ fontSize: "var(--text-sm)", color: "var(--muted)", marginBottom: 12 }}>
                  {tr("Číslo je jen pro SMS, hovory na něj se nespojí. Do zpráv zákazníkům proto přidávejte telefon servisu.")}
                </div>
                {isAdmin && (
                  <div
                    style={{
                      marginTop: 24,
                      paddingTop: 20,
                      borderTop: "1px solid var(--border)",
                    }}
                  >
                    <button
                      type="button"
                      disabled={smsDisconnectLoading}
                      onClick={() => setSmsOdpojit(true)}
                      style={{
                        padding: "10px 16px",
                        borderRadius: 10,
                        border: "1px solid var(--danger, #c62828)",
                        background: "transparent",
                        color: "var(--danger-text, #c62828)",
                        fontWeight: 700,
                        fontSize: "var(--text-sm)",
                        cursor: smsDisconnectLoading ? "not-allowed" : "pointer",
                        opacity: smsDisconnectLoading ? 0.6 : 1,
                      }}
                    >
                      {smsDisconnectLoading ? tr("Odpojuji…") : tr("Odpojit SMS u tohoto servisu")}
                    </button>
                    <ConfirmDialog
                      open={smsOdpojit}
                      variant="danger"
                      title={tr("Odpojit SMS u tohoto servisu?")}
                      message={tr("Tento servis přestane používat přiřazené číslo. Konverzace v jobi zůstanou. U jiných servisů se stejným sdíleným číslem nic nemění.")}
                      confirmLabel={tr("Odpojit SMS")}
                      onCancel={() => setSmsOdpojit(false)}
                      onConfirm={async () => {
                        setSmsOdpojit(false);
                        const client = getTypedSupabaseClient();
                        if (!client || !activeServiceId) return;
                        setSmsDisconnectLoading(true);
                        try {
                          const { error } = await client.from("service_phone_numbers").delete().eq("service_id", activeServiceId);
                          if (error) throw error;
                          setSmsPhoneRow(null);
                          showToast(tr("SMS odpojena. Můžete znovu aktivovat."), "success");
                        } catch (e) {
                          reportError({
                            code: "settings.sms_disconnect_failed",
                            error: e,
                            userMessage: e instanceof Error ? e.message : tr("Nepodařilo se odpojit SMS"),
                            source: "Settings.disconnectSms",
                          });
                        } finally {
                          setSmsDisconnectLoading(false);
                        }
                      }}
                    />
                  </div>
                )}
              </>
            )}
          </Card>

          {isAdmin && (
            <div style={{ marginTop: 24 }}>
              <SmsIphoneSection key={activeServiceId} serviceId={activeServiceId} onZmenaCisla={obnovSmsCislo} />
            </div>
          )}

          <div style={{ marginTop: 24 }}>
            <SmsDoplnkySection serviceId={activeServiceId} />
          </div>

          <div style={{ marginTop: 24 }}>
            <Card>
              <div style={{ fontWeight: 950, fontSize: "var(--text-base)", marginBottom: 4, color: "var(--text)" }}>{tr("Automatické zprávy")}</div>
              <div style={{ fontSize: "var(--text-sm)", color: "var(--muted)", marginBottom: 12 }}>
                {tr("Automatické SMS při změně stavu, připomínky vyzvednutí, další pravidla i rychlé odpovědi do SMS chatu nastavíte v sekci Komunikace se zákazníkem → Automatizace.")}
              </div>
              <Button size="sm" onClick={() => requestSection(sectionFor("communication_automations"))}>{tr("Otevřít Automatizace")}</Button>
            </Card>
          </div>
        </>
      )}

      {/* KOMUNIKACE - ZÁKAZNICKÝ PORTÁL */}
      {section.subsection === "communication_portal" && activeServiceId && (
        <div style={{ display: "grid", gap: "var(--space-4)" }}>
          <PortalSettingsSection activeServiceId={activeServiceId} muzeMenit={canEditServiceSettings} />
          <PortalUpozorneniSettingsSection activeServiceId={activeServiceId} muzeMenit={canEditServiceSettings} />
        </div>
      )}

      {/* KOMUNIKACE - AUTOMATIZACE */}
      {section.subsection === "communication_automations" && activeServiceId && (
        <AutomationsSection activeServiceId={activeServiceId} />
      )}

      {/* KOMUNIKACE - REPORT STATISTIK E-MAILEM */}
      {section.subsection === "communication_report" && activeServiceId && isAdmin && (
        maModul("pdf_reporty")
          ? <StatistikyReportSection activeServiceId={activeServiceId} />
          : <FunkceTarifu nazev={tr("Automatické PDF reporty")} />
      )}

      {section.subsection === "service_subscription" && activeServiceId && isAdmin && (
        <SubscriptionSettings activeServiceId={activeServiceId} />
      )}

      {/* FIRMA - POBOČKY */}
      {section.subsection === "service_branches" && activeServiceId && isAdmin && maModul("branches") && (
        <BranchesSettings activeServiceId={activeServiceId} abbreviation={companyData.abbreviation} />
      )}

      {/* FIRMA - FIRMY: další subjekty (IČO) pro doklady zakázek */}
      {section.subsection === "service_firmy" && activeServiceId && isAdmin && (
        maModul("vice_ico")
          ? <FirmySettings activeServiceId={activeServiceId} hlavniFirma={{ nazev: companyData.name, ico: companyData.ico }} />
          : <FunkceTarifu nazev={tr("Více firem (IČO)")} />
      )}

      {/* FIRMA - POKLADNA: zapnutí modulu, pokladny, stav po zaplacení */}
      {section.subsection === "service_pokladna" && activeServiceId && isAdmin && (
        <PokladnaSettingsSection activeServiceId={activeServiceId} />
      )}

      {/* FIRMA - EET 2.0: evidence tržeb po firmách */}
      {section.subsection === "service_eet" && activeServiceId && isAdmin && (
        <EetSettingsSection activeServiceId={activeServiceId} />
      )}

      {/* FIRMA - MIGRACE Z JINÉHO SYSTÉMU: zákazníci, zakázky a ceník z CSV pohromadě */}
      {section.subsection === "service_migrace" && isAdmin && (
        <MigraceSettings activeServiceId={activeServiceId} />
      )}

      {/* FIRMA - OCHRANA ÚDAJŮ: anonymizace starých zákazníků (GDPR) */}
      {section.subsection === "service_gdpr" && activeServiceId && isAdmin && (
        <GdprAnonymizaceSection activeServiceId={activeServiceId} />
      )}

      {/* SERVIS - TÝM / PŘÍSTUPY */}
      {section.subsection === "service_team" && (
        <TeamSettings activeServiceId={activeServiceId} setActiveServiceId={setActiveServiceId} services={services} />
      )}

      {/* TÝM – ODMĚNY ZA OPRAVY: pravidla prémií (stránka Odměny je počítá ze zakázek) */}
      {section.subsection === "service_odmeny" && !maModul("tym") && <FunkceTarifu nazev={tr("Odměny zaměstnancům")} />}
      {section.subsection === "service_odmeny" && maModul("tym") && (
        <OdmenySettingsSection
          activeServiceId={activeServiceId}
          onOtevritOdmeny={() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "odmeny" } }))}
        />
      )}

      {/* Owner – pouze pro root ownera; správa servisů (vytvoření, mazání, deaktivace). Admin vidí vše kromě této záložky a nemůže přidávat/mazat servisy. */}
      {section.subsection === "service_api" && maApi && (
        <ApiNastaveni activeServiceId={activeServiceId} />
      )}

      {section.subsection === "service_owner" && isRootOwner && refreshServices && (
        <>
          {/* bez-prekladu-od: jen pro majitele Jobi */}
          {/* Nový admin běží souběžně; tahle záložka zůstává, dokud ho majitel nepotvrdí. */}
          <Card>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
              <div>
                <div style={{ fontWeight: 800, color: "var(--text)" }}>Nový Jobi admin</div>
                <div style={{ color: "var(--muted)", fontSize: 13, marginTop: 2 }}>Stejné funkce přehledněji: úkoly k vyřízení, servisy s detailem a hledání přes ⌘K.</div>
              </div>
              <button type="button" className="ui-btn ui-btn--primary" onClick={() => void otevriVProhlizeci("https://appjobi.com/servisadmin/")}>Otevřít nový admin</button>
            </div>
          </Card>
          {/* bez-prekladu-do */}
          <OwnerSettings services={services} refreshServices={refreshServices} setActiveServiceId={setActiveServiceId} />
        </>
      )}

      {/* MŮJ PROFIL - FOTKA A PŘEZDÍVKA + PŘIDAT SERVIS POZVÁNKOU */}
      {section.subsection === "profile_me" && (
        <>
          <ProfileSettingsSection />
          <PrihlaseniZabezpeceniSection doporucit={isRootOwner || isAdmin} />
          <SdilenyPocitacSection />
          <div>
            <Card>
              <CardHeader title={tr("Přidat servis pomocí pozvánky")} description={tr("Máte kód z e-mailu s pozvánkou do dalšího servisu? Zadejte ho a přidáte se bez odhlášení.")} />
              <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "flex-end" }}>
                <div style={{ flex: "1 1 200px", minWidth: 0 }}>
                  <FieldLabel>{tr("Kód z e-mailu")}</FieldLabel>
                  <TextInput
                    type="text"
                    value={inviteCodeInput}
                    onChange={(e: ChangeEvent<HTMLInputElement>) => setInviteCodeInput(e.target.value)}
                    placeholder={tr("Vložte kód z pozvánky")}
                    disabled={inviteAcceptLoading}
                    style={{ width: "100%" }}
                  />
                </div>
                <Button
                  variant="primary"
                  disabled={!inviteCodeInput.trim() || inviteAcceptLoading}
                  onClick={async () => {
                    const token = inviteCodeInput.trim();
                    if (!token || !refreshServices || !supabase) return;
                    setInviteAcceptLoading(true);
                    try {
                      // Server vrací českou větu (jiný e-mail, propadlá, použitá) – dřív se tu
                      // ukazovala technická chyba i s tělem odpovědi.
                      const r = await prijmiPozvanku(token);
                      if (!r.ok) {
                        showToast(r.chyba, "error");
                        return;
                      }
                      setInviteCodeInput("");
                      await refreshServices();
                      showToast(
                        r.data.uzClen
                          ? tr("Do servisu {serviceName} už patříte – najdete ho v přepínači servisů.", { serviceName: r.data.serviceName })
                          : tr("Pozvánka přijata – servis {serviceName} najdete v přepínači servisů.", { serviceName: r.data.serviceName }),
                        "success",
                      );
                    } finally {
                      setInviteAcceptLoading(false);
                    }
                  }}
                >
                  {inviteAcceptLoading ? tr("Přidávám…") : tr("Přidat servis")}
                </Button>
              </div>
            </Card>
          </div>
          {/* Založení dalšího servisu. Do teď šlo servis založit jen na
              obrazovce po registraci, takže kdo už jeden měl, musel psát
              podporu i kvůli druhé provozovně. */}
          <div>
            <Card>
              <CardHeader title={tr("Založit nový servis")} description={tr("Druhá provozovna nebo firma s vlastními zakázkami, skladem a ceníkem. Prvních 30 dní bez omezení.")} />
              <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "flex-end" }}>
                <div style={{ flex: "1 1 200px", minWidth: 0 }}>
                  <FieldLabel>{tr("Název servisu")}</FieldLabel>
                  <TextInput
                    type="text"
                    value={novyServisNazev}
                    onChange={(e: ChangeEvent<HTMLInputElement>) => setNovyServisNazev(e.target.value)}
                    placeholder={tr("např. Servis Novák")}
                    disabled={novyServisLoading}
                    style={{ width: "100%" }}
                  />
                </div>
                <Button
                  variant="primary"
                  disabled={!novyServisNazev.trim() || novyServisObory.length === 0 || novyServisLoading}
                  onClick={async () => {
                    const nazev = novyServisNazev.trim();
                    if (!nazev) return;
                    setNovyServisLoading(true);
                    try {
                      const serviceId = await zalozServis(nazev, novyServisObory);
                      setNovyServisNazev("");
                      setNovyServisObory([]);
                      // `refreshServices` je nepovinná prop; kdyby chyběla,
                      // servis je i tak založený a smí se do něj přepnout –
                      // jen se seznam dotáhne až po znovunačtení. Dřív se
                      // tlačítko bez ní tvářilo, že nic nedělá.
                      if (refreshServices) await refreshServices();
                      // Přepnout rovnou do nového servisu: kdo ho zakládá, chce
                      // v něm pokračovat, ne ho pak hledat v přepínači.
                      setActiveServiceId(serviceId);
                      showToast(tr("Servis „{nazev}“ je připravený", { nazev }), "success");
                    } catch (err) {
                      showToast(err instanceof Error ? err.message : tr("Servis se nepodařilo založit"), "error");
                    } finally {
                      setNovyServisLoading(false);
                    }
                  }}
                >
                  {novyServisLoading ? tr("Zakládám…") : tr("Založit servis")}
                </Button>
              </div>
              <div style={{ marginTop: 14 }}>
                <FieldLabel>{tr("Čím se servis zabývá")}</FieldLabel>
                <VyberOboru hodnota={novyServisObory} onZmena={setNovyServisObory} vzhled="aplikace" disabled={novyServisLoading} />
              </div>
            </Card>
          </div>
        </>
      )}

      {/* APLIKACE - VZHLED */}
      {section.subsection === "appearance_theme" && (() => {
        // Uložená volba → režim × akcent. Pojmenované předvolby nemají akcent.
        const isSystem = preference.startsWith("system:");
        const split = isSystem ? null : splitTheme(preference as ThemeMode);
        const mode: "light" | "dark" | "system" = isSystem ? "system" : split!.mode;
        const accent: ThemeAccent | null = isSystem ? (preference.slice("system:".length) as ThemeAccent) : split!.accent;
        const activePreset = !isSystem && accent === null ? (preference as ThemeMode) : null;
        const apply = (p: ThemePreference) => { setPreference(p); hintTema.show(); };
        const applyModeAccent = (m: "light" | "dark" | "system", a: ThemeAccent | null) => {
          const acc = a ?? "default";
          apply(m === "system" ? `system:${acc}` : themeFor(m, acc));
        };
        return (
          <>
            <Card>
              <CardHeader title={tr("Vzhled")} description={tr("Změna se použije hned na celou aplikaci a přenese se i na ostatní zařízení.")} right={hintTema.node} />
              <SettingRows>
                <SettingRow
                  label={tr("Režim")}
                  description={mode === "system" ? tr("Světlý nebo tmavý podle nastavení systému.") : undefined}
                  control={
                    <Segmented<"light" | "dark" | "system">
                      size="sm"
                      ariaLabel={tr("Režim vzhledu")}
                      value={mode}
                      onChange={(m) => applyModeAccent(m, accent)}
                      options={[
                        { value: "light", label: tr("Světlý") },
                        { value: "dark", label: tr("Tmavý") },
                        { value: "system", label: tr("Podle systému") },
                      ]}
                    />
                  }
                />
                <SettingRow
                  label={tr("Akcent")}
                  description={activePreset ? tr("Vybraná předvolba má vlastní barvy – zvolením akcentu se přepnete zpět.") : undefined}
                  control={
                    <div role="radiogroup" aria-label={tr("Akcentová barva")} style={{ display: "flex", gap: "var(--space-2)", flexWrap: "wrap" }}>
                      {ACCENT_SWATCHES.map((sw) => {
                        const selected = !activePreset && accent === sw.id;
                        return (
                          <button
                            key={sw.id}
                            type="button"
                            role="radio"
                            aria-checked={selected}
                            title={trD(sw.label)}
                            aria-label={trD(sw.label)}
                            onClick={() => applyModeAccent(mode, sw.id)}
                            style={{
                              width: 30, height: 30, borderRadius: "50%", border: "none", cursor: "pointer", padding: 0,
                              background: sw.color, display: "grid", placeItems: "center", color: "white",
                              boxShadow: selected ? "0 0 0 2px var(--panel), 0 0 0 4px var(--accent)" : "var(--shadow-soft)",
                              transition: "box-shadow 0.15s ease, transform 0.12s ease",
                              transform: selected ? "scale(1.06)" : "none",
                            }}
                          >
                            {selected ? <CheckIcon size={14} color="#fff" /> : null}
                          </button>
                        );
                      })}
                    </div>
                  }
                />
              </SettingRows>

              <details style={{ marginTop: "var(--space-3)" }}>
                <summary style={{ cursor: "pointer", fontWeight: 700, fontSize: "var(--text-base)", color: "var(--text)", padding: "var(--space-2) 0" }}>
                  {tr("Předvolby")}
                  <span style={{ color: "var(--muted)", fontWeight: 500, marginLeft: "var(--space-2)", fontSize: "var(--text-sm)" }}>
                    {activePreset ? THEME_PRESETS.find((t) => t.id === activePreset)?.title ?? "" : tr("pojmenované motivy")}
                  </span>
                </summary>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(140px, 1fr))", gap: "var(--space-2)", paddingTop: "var(--space-2)" }}>
                  {THEME_PRESETS.filter((t) => (!t.jenRootOwner || isRootOwner) && (t.modul !== "zl" || motivZlZapnuty)).map((t) => {
                    const selected = activePreset === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => {
                          apply(t.id);
                          // Seznam k motivu: mění se jen při jeho zapnutí, zpátky se nevrací.
                          if (t.seznam) updateUi({ ...uiCfg, orders: { ...uiCfg.orders, ...t.seznam } });
                        }}
                        style={{
                          padding: 0, overflow: "hidden", textAlign: "left", cursor: "pointer",
                          border: "1px solid var(--border)", borderRadius: "var(--radius-sm)", background: "var(--panel)",
                          boxShadow: selected ? "0 0 0 2px var(--accent)" : "none",
                        }}
                      >
                        <div style={{ height: 52, background: t.bg, display: "flex", alignItems: "center", justifyContent: "center" }}>
                          <div style={{ width: "70%", height: "56%", background: t.panel, borderRadius: 6, border: `1px solid ${t.accent}40`, display: "flex", flexDirection: "column", gap: 4, padding: 6, justifyContent: "center" }}>
                            <div style={{ width: "60%", height: 5, background: t.accent, borderRadius: 3 }} />
                            <div style={{ width: "40%", height: 4, background: `${t.text}30`, borderRadius: 2 }} />
                          </div>
                        </div>
                        <div style={{ padding: "var(--space-2) var(--space-3)" }}>
                          <div style={{ fontWeight: 800, fontSize: "var(--text-sm)", color: "var(--text)", display: "flex", alignItems: "center", gap: "var(--space-1)" }}>
                            {trD(t.title)}
                            {selected ? <span style={{ color: "var(--accent-pismo, var(--accent))", display: "flex" }}><CheckIcon size={12} /></span> : null}
                          </div>
                          <div style={{ fontSize: "var(--text-xs)", color: "var(--muted)" }}>{trD(t.desc)}</div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </details>
            </Card>

          </>
        );
      })()}

      {/* ZAKÁZKY - STATUSY */}
      {section.subsection === "orders_statuses" && (
        <>
          <Card>
            <div ref={statusEditorRef} style={{ scrollMarginTop: 16, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: "var(--space-2)" }}>
              <div style={{ fontWeight: 900, fontSize: "var(--text-base)", color: "var(--text)" }}>
                {keyExists ? <Tr t="Upravit status <span>{nazev}</span>" span={(o) => <span style={{ color: "var(--accent-pismo, var(--accent))" }}>{o}</span>} nazev={statuses.find((x) => x.key === draft.key)?.label ?? draft.label} /> : tr("Přidat status")}
              </div>
              {keyExists && <Button size="sm" variant="ghost" onClick={zrusitUpravuStatusu}>{tr("Zrušit úpravu")}</Button>}
            </div>

            <div style={{ display: "grid", gap: 10 }}>
              <div data-tour="settings-status-nazev">
                <FieldLabel>{tr("Název (zobrazovaný text)")}</FieldLabel>
                <TextInput
                  ref={statusNazevRef}
                  placeholder={tr("Přijato, V opravě, Hotovo")}
                  value={draft.label}
                  onChange={(e: any) => {
                    const newLabel = e.target.value;
                    // Generate key automatically only for new statuses (when key is empty)
                    // For existing statuses, keep the original key
                    if (!draft.key) {
                      // Only generate new key if we're creating a new status
                      const existingKeys = new Set(statuses.map((s) => s.key));
                      const generatedKey = generateKeyFromLabel(newLabel, existingKeys);
                      setDraft((p) => ({ 
                        ...p, 
                        label: newLabel, 
                        key: generatedKey
                      }));
                    } else {
                      // Keep existing key when editing
                      setDraft((p) => ({ 
                        ...p, 
                        label: newLabel
                      }));
                    }
                  }}
                />
              </div>

              <div data-tour="settings-status-barva">
                <FieldLabel>{tr("Barva statusu")}</FieldLabel>
                <div style={{ display: "grid", gap: 12 }}>
                  {/* Paleta předvybraných barev */}
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(40px, 1fr))", gap: 8 }}>
                    {STATUS_COLOR_PALETTE.map((color, idx) => {
                      const isSelected = draft.bg === color.bg;
                      return (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => {
                            setDraft((p) => ({ ...p, bg: color.bg, fg: color.fg }));
                            setShowCustomColor(false);
                          }}
                          style={{
                            width: "100%",
                            aspectRatio: "1",
                            borderRadius: 12,
                            border: isSelected ? "3px solid var(--accent)" : "2px solid var(--border)",
                            background: color.bg,
                            cursor: "pointer",
                            transition: "var(--transition-smooth)",
                            transform: isSelected ? "scale(1.1)" : "scale(1)",
                            boxShadow: isSelected ? `0 4px 12px var(--accent-glow)` : "var(--shadow-soft)",
                            position: "relative",
                            overflow: "hidden",
                          }}
                          title={trD(color.name)}
                          onMouseEnter={(e) => {
                            if (!isSelected) {
                              e.currentTarget.style.transform = "scale(1.05)";
                              e.currentTarget.style.boxShadow = "var(--shadow)";
                            }
                          }}
                          onMouseLeave={(e) => {
                            if (!isSelected) {
                              e.currentTarget.style.transform = "scale(1)";
                              e.currentTarget.style.boxShadow = "var(--shadow-soft)";
                            }
                          }}
                        >
                          {isSelected && (
                            <div
                              style={{
                                position: "absolute",
                                top: "50%",
                                left: "50%",
                                transform: "translate(-50%, -50%)",
                                width: 20,
                                height: 20,
                                borderRadius: "50%",
                                background: "var(--accent)",
                                display: "grid",
                                placeItems: "center",
                                color: "white",
                                fontWeight: 900,
                                fontSize: "var(--text-sm)",
                                boxShadow: `0 2px 8px var(--accent-glow)`,
                              }}
                            >
                              <CheckIcon size={12} color="#fff" />
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                  
                  {/* Tlačítko pro vlastní barvu */}
                  <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                    <button
                      type="button"
                      onClick={() => setShowCustomColor(!showCustomColor)}
                      style={{
                        padding: "8px 12px",
                        borderRadius: 12,
                        border: "1px solid var(--border)",
                        background: showCustomColor ? "var(--accent-soft)" : "var(--panel)",
                        backdropFilter: "var(--blur)",
                        WebkitBackdropFilter: "var(--blur)",
                        color: showCustomColor ? "var(--accent-citelny, var(--accent))" : "var(--text)",
                        fontWeight: 700,
                        fontSize: "var(--text-sm)",
                        cursor: "pointer",
                        transition: "var(--transition-smooth)",
                        boxShadow: "var(--shadow-soft)",
                      }}
                    >
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>{showCustomColor ? <XIcon size={12} /> : <span aria-hidden="true">+</span>} {tr("Vlastní barva")}</span>
                    </button>
                    {showCustomColor && (
                      <div style={{ display: "flex", gap: 8, flex: 1, flexWrap: "wrap" }}>
                        {/* Kolečko = nativní výběr barvy prohlížeče (na Macu barevný kruh, na
                            Windows paleta); hex vedle něj zůstává pro přesné zadání. */}
                        <div style={{ flex: 1, minWidth: 160 }}>
                          <FieldLabel>{tr("Pozadí")}</FieldLabel>
                          <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                            <input
                              type="color"
                              aria-label={tr("Barva pozadí – výběr kolečkem")}
                              title={tr("Vybrat barvu pozadí")}
                              value={hexProKolecko(draft.bg, "#dcfce7")}
                              onChange={(e) => { const bg = e.target.value.toUpperCase(); setDraft((p) => ({ ...p, bg, fg: getContrastText(bg) })); }}
                              style={{ width: 36, height: 36, padding: 0, border: "2px solid var(--border)", borderRadius: "50%", background: "transparent", cursor: "pointer", flexShrink: 0 }}
                            />
                            <TextInput
                              placeholder={tr("#DCFCE7")}
                              value={draft.bg ?? ""}
                              onChange={(e: any) => {
                                const bg = e.target.value;
                                setDraft((p) => ({ ...p, bg, fg: getContrastText(bg) }));
                              }}
                            />
                          </div>
                        </div>
                        <div style={{ flex: 1, minWidth: 160 }}>
                          <FieldLabel>{tr("Text")}</FieldLabel>
                          <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                            <input
                              type="color"
                              aria-label={tr("Barva textu – výběr kolečkem")}
                              title={tr("Vybrat barvu textu")}
                              value={hexProKolecko(draft.fg, "#14532d")}
                              onChange={(e) => { const fg = e.target.value.toUpperCase(); setDraft((p) => ({ ...p, fg })); }}
                              style={{ width: 36, height: 36, padding: 0, border: "2px solid var(--border)", borderRadius: "50%", background: "transparent", cursor: "pointer", flexShrink: 0 }}
                            />
                            <TextInput
                              placeholder="#14532D"
                              value={draft.fg ?? ""}
                              onChange={(e: any) => setDraft((p) => ({ ...p, fg: e.target.value }))}
                            />
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <label data-tour="settings-status-finalni" style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 6 }}>
                <input
                  type="checkbox"
                  checked={!!draft.isFinal}
                  onChange={(e) => setDraft((p) => ({ ...p, isFinal: e.target.checked }))}
                />
                <span style={{ color: "var(--text)", fontWeight: 700, fontSize: "var(--text-base)" }}>{tr("Je finální stav")}</span>
              </label>

              <div style={{ display: "flex", gap: 10, alignItems: "center", marginTop: 8 }}>
                <div
                  style={{
                    padding: "8px 14px",
                    borderRadius: 999,
                    border: `1px solid ${draft.bg ? `${draft.bg}40` : "var(--border)"}`,
                    background: draft.bg || "var(--panel-2)",
                    color: pismoNaBarve(draft.bg, draft.fg),
                    fontWeight: 900,
                    fontSize: "var(--text-sm)",
                    boxShadow: draft.bg ? `0 2px 8px ${draft.bg}30` : "var(--shadow-soft)",
                    transition: "var(--transition-smooth)",
                  }}
                >
                  {draft.label || tr("Náhled")}
                </div>

                  <Button
                    data-tour="settings-status-pridat"
                    variant="primary"
                    disabled={!canSave}
                    onClick={async () => {
                    if (!canSave) return;
                    await handleStatusUpsert({
                      key: keyTrim,
                      label: labelTrim,
                      bg: draft.bg?.trim() || undefined,
                      fg: draft.fg?.trim() || undefined,
                      isFinal: !!draft.isFinal,
                    });
                    setDraft({ key: "", label: "", bg: STATUS_COLOR_PALETTE[0].bg, fg: STATUS_COLOR_PALETTE[0].fg, isFinal: false });
                    setShowCustomColor(false);
                  }}
                  >
                    {keyExists ? tr("Aktualizovat") : tr("Přidat")}
                  </Button>
              </div>
            </div>
          </Card>

          <Card data-tour="settings-statusy-seznam">
            <div style={{ fontWeight: 900, fontSize: "var(--text-base)", marginBottom: "var(--space-2)", color: "var(--text)" }}>{tr("Existující statusy")}</div>
            <div style={{ fontSize: "var(--text-sm)", color: "var(--muted)", marginBottom: 12 }}>
              {tr("Výchozí status „{nazev}“ smazat nejde. Použije se u zakázky, která žádný platný status nemá.", { nazev: statuses.find((s) => s.key === fallbackKey)?.label ?? fallbackKey })}
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {statuses.map((s, poradi) => (
                <div
                  key={s.key}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 8,
                    padding: 12,
                    borderRadius: 10,
                    border,
                    background: "var(--panel)",
                  }}
                >
                  <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                    <div
                      style={{
                        padding: "6px 12px",
                        borderRadius: 999,
                        border,
                        background: s.bg || "var(--panel)",
                        color: pismoNaBarve(s.bg, s.fg),
                        fontWeight: 900,
                        fontSize: "var(--text-sm)",
                      }}
                    >
                      {s.label}
                    </div>
                    {s.isFinal && <div style={{ fontSize: "var(--text-xs)", fontWeight: 900, color: "var(--muted)" }}>{tr("FINAL")}</div>}
                    {s.key === fallbackKey && (
                      <div style={{ fontSize: "var(--text-xs)", fontWeight: 900, color: "var(--accent-pismo, var(--accent))" }}>{tr("FALLBACK")}</div>
                    )}
                  </div>

                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>
                    {/* Pořadí statusů je i pořadí v nabídkách a ve sloupcích – šipky
                        místo tažení, ať to jde i na dotykové obrazovce. */}
                    <Button size="sm" iconOnly icon={<span style={{ display: "inline-flex", transform: "rotate(180deg)" }}><ChevronDownIcon size={14} /></span>} aria-label={tr("Posunout výš")} title={tr("Posunout výš")} disabled={poradi === 0} onClick={() => { void moveStatus(s.key, -1); }} />
                    <Button size="sm" iconOnly icon={<ChevronDownIcon size={14} />} aria-label={tr("Posunout níž")} title={tr("Posunout níž")} disabled={poradi === statuses.length - 1} onClick={() => { void moveStatus(s.key, 1); }} />
                    <Button size="sm" onClick={() => upravitStatus(s)}>
                      {tr("Upravit")}
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() => setStatusToDelete(s)}
                      disabled={s.key === fallbackKey}
                      title={s.key === fallbackKey ? tr("Výchozí status nelze smazat") : tr("Smazat status")}
                    >
                      {tr("Smazat")}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </>
      )}

      {/* VZHLED A CHOVÁNÍ - UI */}
      {section.subsection === "appearance_ui" && (
        <>
          <Card>
            <CardHeader
              title={tr("Vzhled aplikace")}
              description={tr("Vyberte si, jak má Jobi vypadat. Oba vzhledy umí totéž a o žádné nastavení nepřijdete, ať zvolíte kterýkoli.")}
              right={hintNovyVzhled.node}
            />
            <SettingRows>
              <SettingRow
                label={tr("Vzhled")}
                description={tr("Platí jen pro vás a přenese se na vaše další zařízení. Původní vzhled je ten, na který jste byli zvyklí; zůstane vám, dokud si ho sami nezměníte. Váš motiv zůstává uložený; v novém vzhledu se z něj použije světlý nebo tmavý režim a barva akcentu.")}
                control={
                  <div data-prepinac-vzhledu={uiCfg.app.novyVzhled !== false ? "novy" : "stary"}>
                    <Segmented<VolbaVzhledu>
                      size="sm"
                      ariaLabel={tr("Vzhled aplikace")}
                      value={uiCfg.app.novyVzhled !== false ? "novy" : "stary"}
                      onChange={(v) => {
                        ulozVolbuVzhledu(v === "novy");
                        updateUi({ ...uiCfg, app: { ...uiCfg.app, ...zapisVolbyVzhledu(v === "novy") } }, hintNovyVzhled);
                      }}
                      options={[
                        { value: "stary", label: tr("Původní") },
                        { value: "novy", label: tr("Nový") },
                      ]}
                    />
                  </div>
                }
              />
            </SettingRows>
          </Card>
          <Card>
            <CardHeader title={tr("Zobrazení zakázek")} description={tr("Způsob zobrazení seznamu na stránce Zakázky.")} right={hintZobrazeni.node} />
            {(() => {
              const bar = (w: string | number, h = 5, c = "var(--muted)", o = 0.55) => (
                <div style={{ width: w, height: h, borderRadius: 2, background: c, opacity: o }} />
              );
              const modes: { value: DisplayMode; label: string; description: string; thumb: ReactNode }[] = [
                { value: "list", label: tr("Seznam"), description: tr("Klasické řádky pod sebou."), thumb: (
                  <div style={{ display: "flex", flexDirection: "column", gap: 4, width: "100%" }}>{bar("100%", 9)}{bar("100%", 9)}{bar("100%", 9)}</div>
                ) },
                { value: "grid", label: tr("Mřížka"), description: tr("Karty vedle sebe."), thumb: (
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 4, width: "100%" }}>{bar("100%", 14)}{bar("100%", 14)}{bar("100%", 14)}{bar("100%", 14)}</div>
                ) },
                { value: "compact", label: tr("Kompaktní"), description: tr("Menší řádky s méně informacemi."), thumb: (
                  <div style={{ display: "flex", flexDirection: "column", gap: 3, width: "100%" }}>{bar("100%", 5)}{bar("100%", 5)}{bar("100%", 5)}{bar("100%", 5)}{bar("100%", 5)}</div>
                ) },
                { value: "compact-extra", label: tr("Kompaktní extra"), description: tr("Jeden řádek na zakázku, nejvíc zakázek na obrazovku."), thumb: (
                  <div style={{ display: "flex", flexDirection: "column", gap: 2, width: "100%" }}>{bar("100%", 3)}{bar("100%", 3)}{bar("100%", 3)}{bar("100%", 3)}{bar("100%", 3)}{bar("100%", 3)}{bar("100%", 3)}</div>
                ) },
                { value: "status-grouped", label: tr("Podle statusu"), description: tr("Zakázky seskupené a seřazené podle statusu."), thumb: (
                  <div style={{ display: "flex", flexDirection: "column", gap: 3, width: "100%" }}>
                    {bar("45%", 4, "var(--accent)", 1)}{bar("100%", 6)}{bar("100%", 6)}
                    {bar("40%", 4, "var(--warning)", 1)}{bar("100%", 6)}
                  </div>
                ) },
                { value: "timeline", label: tr("Časová osa"), description: tr("Zakázky seskupené podle data na ose."), thumb: (
                  <div style={{ display: "flex", gap: 6, width: "100%" }}>
                    <div style={{ width: 2, background: "var(--border)", borderRadius: 1, position: "relative" }}>
                      <div style={{ position: "absolute", left: -2, top: 2, width: 6, height: 6, borderRadius: 3, background: "var(--accent)" }} />
                      <div style={{ position: "absolute", left: -2, top: 22, width: 6, height: 6, borderRadius: 3, background: "var(--muted)" }} />
                    </div>
                    <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 3 }}>{bar("35%", 4, "var(--accent)", 1)}{bar("100%", 6)}{bar("35%", 4)}{bar("100%", 6)}</div>
                  </div>
                ) },
              ];
              const current = uiCfg.orders?.displayMode ?? "list";
              const selectedMode = modes.find((m) => m.value === current);
              return (
                <>
                  <div role="radiogroup" aria-label={tr("Zobrazení zakázek")} style={{ display: "flex", gap: "var(--space-2)", overflowX: "auto", paddingBottom: "var(--space-1)" }}>
                    {modes.map((mode) => {
                      const isSelected = current === mode.value;
                      return (
                        <button
                          key={mode.value}
                          type="button"
                          role="radio"
                          aria-checked={isSelected}
                          onClick={() => updateUi({ ...uiCfg, orders: { ...uiCfg.orders, displayMode: mode.value } }, hintZobrazeni)}
                          style={{
                            flex: "0 0 auto", width: 108, padding: "var(--space-2)", cursor: "pointer", textAlign: "center",
                            border: isSelected ? "1px solid var(--accent)" : border, borderRadius: "var(--radius-xs)",
                            background: isSelected ? "var(--accent-soft)" : "var(--panel)", color: isSelected ? "var(--accent-citelny, var(--accent))" : "var(--text)",
                            boxShadow: isSelected ? "inset 0 0 0 1px var(--accent)" : "none",
                            transition: "background 0.15s ease, border-color 0.15s ease",
                          }}
                        >
                          <div style={{ height: 48, display: "flex", alignItems: "center", padding: "var(--space-1) var(--space-2)", borderRadius: 6, background: "var(--panel-2)", border: "1px solid var(--border)", marginBottom: "var(--space-2)", color: "var(--text)" }}>
                            {mode.thumb}
                          </div>
                          <div style={{ fontSize: "var(--text-xs)", fontWeight: 700, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{mode.label}</div>
                        </button>
                      );
                    })}
                  </div>
                  {selectedMode && (
                    <div style={{ fontSize: "var(--text-sm)", color: "var(--muted)", marginTop: "var(--space-2)" }}>
                      <strong style={{ color: "var(--text)" }}>{selectedMode.label}</strong> – {selectedMode.description}
                    </div>
                  )}
                </>
              );
            })()}
          </Card>

          <Card>
            <CardHeader title={tr("Velikost rozhraní")} description={tr("Doporučeno 100–125 %.")} right={hintMeritko.node} />
            <SettingRows>
              <SettingRow
                label={<>{tr("Měřítko")} <span style={{ color: "var(--accent-pismo, var(--accent))", marginLeft: "var(--space-2)" }}>{Math.round(uiCfg.app.uiScale * 100)}%</span></>}
                control={
                  <Segmented<number>
                    ariaLabel={tr("Měřítko rozhraní")}
                    size="sm"
                    value={uiCfg.app.uiScale}
                    onChange={(v) => updateUi({ ...uiCfg, app: { ...uiCfg.app, uiScale: v } }, hintMeritko)}
                    options={[0.85, 0.9, 1, 1.1, 1.25, 1.35].map((v) => ({ value: v, label: `${Math.round(v * 100)}%` }))}
                  />
                }
              />
            </SettingRows>
            <input
              type="range"
              aria-label={tr("Měřítko rozhraní (plynule)")}
              min={0.85}
              max={1.35}
              step={0.05}
              value={uiCfg.app.uiScale}
              onChange={(e) => updateUi({ ...uiCfg, app: { ...uiCfg.app, uiScale: Number(e.target.value) } }, hintMeritko)}
              style={{ width: "100%", marginTop: "var(--space-2)", accentColor: "var(--accent)" }}
            />
          </Card>

          <Card>
            <CardHeader title={tr("Ovládání a navigace")} right={<>{hintFab.node}{hintZvuky.node}</>} />
            <SettingRows>
              <SettingRow
                clickable
                label={tr("Plovoucí tlačítko „+ Nová zakázka“")}
                description={tr("Vpravo dole na stránkách se seznamy (ne v Nastavení a ve Fakturách). Po vypnutí zůstane jen tlačítko v záhlaví stránky Zakázky.")}
                control={
                  <input
                    type="checkbox"
                    checked={uiCfg.app.fabNewOrderEnabled}
                    onChange={(e) => updateUi({ ...uiCfg, app: { ...uiCfg.app, fabNewOrderEnabled: e.target.checked } }, hintFab)}
                  />
                }
              />
              <SettingRow
                clickable
                label={tr("Asistent postupu v detailu zakázky")}
                description={tr("Řádek kroků od přijetí po předání s tlačítkem na další krok. Hodí se, když se s aplikací seznamujete; až postup znáte, vypněte ho a detail bude kratší.")}
                control={
                  <input
                    type="checkbox"
                    checked={uiCfg.app.postupZakazky !== false}
                    onChange={(e) => updateUi({ ...uiCfg, app: { ...uiCfg.app, postupZakazky: e.target.checked } }, hintFab)}
                  />
                }
              />
              <SettingRow
                clickable
                label={tr("Přehrávat zvuky při akcích")}
                description={tr("Krátké zvuky při založení zakázky, uložení změn a smazání.")}
                control={
                  <input
                    type="checkbox"
                    checked={soundsEnabled}
                    onChange={(e) => {
                      const v = e.target.checked;
                      setSoundsEnabled(v);
                      setSoundsEnabledState(v);
                      hintZvuky.show();
                    }}
                  />
                }
              />
              <SettingRow
                clickable
                label={tr("Dnes v postranním panelu")}
                description={tr("Přehled na jednu obrazovku: po termínu, dnešní termíny, rezervace, k převzetí, čeká na díl, přidělené vám a nepřečtené zprávy. Ve výchozím stavu v panelu není (otevře se zkratkou T nebo po přihlášení, viz níže); zapnutím se objeví v panelu jako první.")}
                control={
                  <input
                    type="checkbox"
                    checked={uiCfg.app.dnesVNavigaci === true}
                    onChange={(e) => {
                      const zapnuto = e.target.checked;
                      updateUi(
                        { ...uiCfg, app: { ...uiCfg.app, dnesVNavigaci: zapnuto } },
                        hintFab,
                      );
                    }}
                  />
                }
              />
              <SettingRow
                dataTour="settings-po-prihlaseni"
                label={tr("Po přihlášení otevřít")}
                description={tr("Dnes je přehled na jednu obrazovku: po termínu, dnešní termíny, rezervace, k převzetí, čeká na díl, přidělené vám a nepřečtené zprávy.")}
                control={
                  <Segmented<"orders" | "dnes">
                    size="sm"
                    ariaLabel={tr("Stránka po přihlášení")}
                    value={uiCfg.app.startPage === "dnes" ? "dnes" : "orders"}
                    onChange={(v) => updateUi({ ...uiCfg, app: { ...uiCfg.app, startPage: v } }, hintFab)}
                    options={[
                      { value: "orders", label: tr("Zakázky") },
                      { value: "dnes", label: tr("Dnes") },
                    ]}
                  />
                }
              />
              <SettingRow
                label={tr("Umístění navigace")}
                control={
                  <Segmented<SidebarPosition>
                    size="sm"
                    ariaLabel={tr("Umístění navigačního panelu")}
                    value={uiCfg.sidebar?.position ?? "left"}
                    onChange={(v) => updateUi({ ...uiCfg, sidebar: { ...uiCfg.sidebar, position: v } }, hintSidebar)}
                    options={[
                      { value: "left", label: tr("Vlevo") },
                      { value: "right", label: tr("Vpravo") },
                      { value: "bottom", label: tr("Dole") },
                    ]}
                  />
                }
              />
            </SettingRows>
          </Card>


          {/* Jak výrazně se ve výpisu propíše barva stavu */}
          <Card>
            <CardHeader
              title={tr("Zvýraznění stavu")}
              description={tr("Jak silně se barva stavu propíše do řádku zakázky – platí pro všechny režimy zobrazení výše. Samotné barvy nastavujete u jednotlivých stavů. Kromě volby „Plné“ jsou hotové zakázky ztlumené, ať vyskočí ty, které na někoho čekají.")}
              right={hintZvyrazneni.node}
            />
            {(() => {
              const volby: [ZvyrazneniStavu, string, string][] = [
                ["jemne", tr("Jemné"), tr("Řádek je lehce podbarvený barvou stavu. Doporučeno.")],
                ["vyrazne", tr("Výrazné"), tr("Celý řádek se vyplní barvou stavu, hotové zakázky jsou ztlumené. Barva písma se dopočítá, ať zůstane čitelné.")],
                ["plne", tr("Plné"), tr("Jako v Zakázkovém listu: každý řádek plnou barvou stavu bez průhlednosti, hotové zakázky stejně syté jako ostatní.")],
                ["zadne", tr("Žádné"), tr("Jen tenký proužek vlevo a odznak vpravo.")],
              ];
              const aktualni = uiCfg.orders?.zvyrazneniStavu ?? VYCHOZI_ZVYRAZNENI;
              return (
                <SettingRows>
                  <SettingRow
                    label={tr("Síla zvýraznění")}
                    description={volby.find(([v]) => v === aktualni)?.[2]}
                    control={
                      <Segmented<ZvyrazneniStavu>
                        size="sm"
                        ariaLabel={tr("Zvýraznění stavu")}
                        value={aktualni}
                        onChange={(v) => updateUi({ ...uiCfg, orders: { ...uiCfg.orders, zvyrazneniStavu: v } }, hintZvyrazneni)}
                        options={volby.map(([value, label]) => ({ value, label }))}
                      />
                    }
                  />
                </SettingRows>
              );
            })()}
          </Card>

          {/* Status-grouped order configuration */}
          {uiCfg.orders?.displayMode === "status-grouped" && (
            <Card>
              <CardHeader title={tr("Pořadí statusů v zobrazení")} description={tr("Přesuňte statusy do požadovaného pořadí. Skryté statusy se v seznamu nezobrazí.")} right={hintPoradi.node} />
              {(() => {
                const order: string[] = uiCfg.orders?.statusGroupedOrder ?? statuses.map((s) => s.key);
                const enabledSet = new Set(order);
                const allKeys = statuses.map((s) => s.key);
                const disabledKeys = allKeys.filter((k) => !enabledSet.has(k));
                const setOrder = (next: string[] | undefined) =>
                  updateUi({ ...uiCfg, orders: { ...uiCfg.orders, statusGroupedOrder: next } }, hintPoradi);

                const moveUp = (key: string) => {
                  const idx = order.indexOf(key);
                  if (idx <= 0) return;
                  const next = [...order];
                  [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
                  setOrder(next);
                };
                const moveDown = (key: string) => {
                  const idx = order.indexOf(key);
                  if (idx < 0 || idx >= order.length - 1) return;
                  const next = [...order];
                  [next[idx], next[idx + 1]] = [next[idx + 1], next[idx]];
                  setOrder(next);
                };
                const toggleStatus = (key: string) => setOrder(enabledSet.has(key) ? order.filter((k) => k !== key) : [...order, key]);

                return (
                  <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-1)" }}>
                    {order.map((key, idx) => {
                      const s = statuses.find((st) => st.key === key);
                      if (!s) return null;
                      const color = s.bg || "var(--muted)";
                      return (
                        <div key={key} style={{
                          display: "flex", alignItems: "center", gap: "var(--space-2)",
                          padding: "4px var(--space-2)", borderRadius: "var(--radius-xs)", minHeight: 36,
                          border: `1px solid ${color}25`, background: `${color}06`,
                        }}>
                          <div style={{ width: 10, height: 10, borderRadius: 5, background: color, flexShrink: 0 }} />
                          <span style={{ fontWeight: 700, fontSize: "var(--text-base)", color: "var(--text)", flex: 1 }}>{s.label}</span>
                          <Button variant="ghost" size="sm" iconOnly aria-label={tr("Posunout nahoru")} title={tr("Posunout nahoru")} icon={<ArrowIcon dir="up" />} onClick={() => moveUp(key)} disabled={idx === 0} />
                          <Button variant="ghost" size="sm" iconOnly aria-label={tr("Posunout dolů")} title={tr("Posunout dolů")} icon={<ArrowIcon dir="down" />} onClick={() => moveDown(key)} disabled={idx === order.length - 1} />
                          <Button variant="ghost" size="sm" iconOnly aria-label={tr("Skrýt status")} title={tr("Skrýt status")} icon={<XIcon size={13} />} onClick={() => toggleStatus(key)} style={{ color: "var(--danger-text)" }} />
                        </div>
                      );
                    })}
                    {disabledKeys.length > 0 && (
                      <div style={{ marginTop: "var(--space-2)" }}>
                        <div style={{ fontSize: "var(--text-xs)", color: "var(--muted)", fontWeight: 600, marginBottom: "var(--space-1)" }}>{tr("Skryté statusy:")}</div>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                          {disabledKeys.map((key) => {
                            const s = statuses.find((st) => st.key === key);
                            if (!s) return null;
                            return (
                              <button key={key} type="button" onClick={() => toggleStatus(key)} style={{
                                border: `1px dashed ${s.bg || "var(--muted)"}40`, background: "transparent",
                                borderRadius: 6, padding: "4px 10px", cursor: "pointer",
                                fontSize: "var(--text-sm)", fontWeight: 600, color: "var(--muted)",
                                display: "flex", alignItems: "center", gap: 4,
                              }}>
                                <div style={{ width: 6, height: 6, borderRadius: 3, background: s.bg || "var(--muted)", opacity: 0.5 }} />
                                {s.label}
                                <span style={{ fontSize: "var(--text-xs)", color: "var(--accent-pismo, var(--accent))" }}>+</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                    <Button variant="ghost" size="sm" onClick={() => setOrder(undefined)} style={{ alignSelf: "flex-start", marginTop: "var(--space-2)" }}>
                      {tr("Obnovit výchozí pořadí")}
                    </Button>
                  </div>
                );
              })()}
            </Card>
          )}

          {uiCfg.orders?.displayMode === "status-grouped" && (
            <Card>
              <CardHeader title={tr("Pořadí zakázek ve stavech")} description={tr("Jen pro vás – ostatní v týmu mají své vlastní pořadí.")} right={hintRucniPoradi.node} />
              <SettingRows>
                <SettingRow
                  clickable
                  dataTour="settings-rucni-poradi"
                  label={tr("Řadit zakázky ručně")}
                  description={tr("Na počítači zakázku přetáhnete za úchyt ⋮⋮ vlevo, na telefonu šipkami. Nová zakázka, nebo zakázka přepnutá do stavu, se zařadí na konec.")}
                  control={
                    <input
                      type="checkbox"
                      checked={uiCfg.orders?.rucniPoradi === true}
                      onChange={(e) => updateUi({ ...uiCfg, orders: { ...uiCfg.orders, rucniPoradi: e.target.checked } }, hintRucniPoradi)}
                    />
                  }
                />
              </SettingRows>
              {uiCfg.orders?.rucniPoradi === true && (
                <Button
                  variant="ghost"
                  size="sm"
                  style={{ marginTop: "var(--space-2)" }}
                  onClick={async () => {
                    if (!await zeptejSe(tr("Zapomenout ruční pořadí zakázek? Zakázky se seřadí zase od nejnovější."))) return;
                    zrusitVsechnoPoradi();
                    hintRucniPoradi.show();
                  }}
                >
                  {tr("Zrušit ruční pořadí")}
                </Button>
              )}
            </Card>
          )}
          <Advanced label={tr("Pokročilé: výkon a efekty")}>
          <Card>
            <CardHeader
              title={tr("Výkon")}
              description={tr("Rozostření za průhlednými panely je náročné na grafiku. Pokud aplikace sekne při posouvání, omezením efektů se chod znatelně zrychlí. Na Windows a ve webové verzi je to zapnuté od začátku. Volba platí jen pro tohle zařízení – na ostatní se nepřenáší.")}
              right={hintEfekty.node}
            />
            <SettingRows>
              <SettingRow
                clickable
                label={tr("Omezit efekty (rychlejší chod)")}
                control={
                  <input
                    type="checkbox"
                    checked={uiCfg.app.reducedEffects === true}
                    onChange={(e) => updateUi({ ...uiCfg, app: { ...uiCfg.app, reducedEffects: e.target.checked } }, hintEfekty)}
                  />
                }
              />
            </SettingRows>
          </Card>
          </Advanced>
        </>
      )}

      {/* VZHLED - KLAVESOVÉ ZKRATKY */}
      {section.subsection === "appearance_shortcuts" && (
        <ShortcutsSettingsSection />
      )}

      {/* APLIKACE - MODULY */}
      {section.subsection === "appearance_modules" && (
        <Card>
          <CardHeader
            title={tr("Moduly")}
            description={tr("Části aplikace, které jdou vypnout, pokud je nepoužíváte.")}
            right={hintModuly.node}
          />
          <SettingRows>
            <SettingRow
              clickable
              label={tr("Faktury")}
              description={tr("Stránka Faktury a tlačítka „Vystavit fakturu“ / „Přejít na fakturu“ u zakázek. Vypněte, pokud používáte vlastní fakturační systém.")}
              control={
                <input
                  type="checkbox"
                  checked={uiCfg.invoicingEnabled !== false}
                  onChange={(e) => updateUi({ ...uiCfg, invoicingEnabled: e.target.checked }, hintModuly)}
                />
              }
            />
          </SettingRows>
        </Card>
      )}
      {section.subsection === "orders_device_options" && (
        <DeviceOptionsSettingsSection activeServiceId={activeServiceId} />
      )}
      {section.subsection === "orders_rezervace" && (
        <RezervaceSettingsSection activeServiceId={activeServiceId} />
      )}
      {section.subsection === "orders_nahradni" && (
        <NahradniZarizeniSettingsSection activeServiceId={activeServiceId} />
      )}
      {section.subsection === "orders_slevy" && (
        <SlevySettingsSection activeServiceId={activeServiceId} />
      )}
      {section.subsection === "orders_detail" && (
        <DetailZakazkySettingsSection activeServiceId={activeServiceId} />
      )}
      {section.subsection === "orders_dni_ve_stavu" && (
        <DniVeStavuSettingsSection activeServiceId={activeServiceId} muzeMenit={canEditServiceSettings} />
      )}
      {section.subsection === "orders_navrh_terminu" && (
        <NavrhTerminuSettingsSection activeServiceId={activeServiceId} muzeMenit={canEditServiceSettings} />
      )}
      {section.subsection === "orders_zasilky" && isAdmin && maModul("branches") && (
        <ZasilkySettingsSection activeServiceId={activeServiceId} />
      )}
      {section.subsection === "orders_pripominky" && (
        <PripominkySettingsSection activeServiceId={activeServiceId} muzeMenit={isAdmin} />
      )}
      {section.subsection === "orders_obory" && isAdmin && (
        <OboryServisuSettingsSection activeServiceId={activeServiceId} />
      )}
      {section.subsection === "orders_typy_zarizeni" && (
        <TypyZarizeniSettingsSection activeServiceId={activeServiceId} />
      )}
      {section.subsection === "orders_kontrola" && (
        <KontrolniSeznamySettingsSection activeServiceId={activeServiceId} />
      )}
      {section.subsection === "orders_handoff_options" && (
        <HandoffOptionsSettingsSection activeServiceId={activeServiceId} />
      )}

      {section.subsection === "orders_filters" && (
        <>
          <Card>
            <CardHeader title={tr("Stránkování")} description={tr("Počet zakázek na stránce v seznamu. „Vše“ zobrazí všechny zakázky bez stránkování.")} right={hintStrankovani.node} />
            <SettingRows>
              <SettingRow
                label={tr("Zakázek na stránce")}
                control={
                  <Segmented
                    size="sm"
                    ariaLabel={tr("Počet zakázek na stránce")}
                    value={uiCfg.orders.pageSize}
                    onChange={(value) => updateUi({ ...uiCfg, orders: { ...uiCfg.orders, pageSize: value } }, hintStrankovani)}
                    options={ORDERS_PAGE_SIZE_CHOICES.map(({ value, label }) => ({ value, label: trD(label) }))}
                  />
                }
              />
            </SettingRows>
          </Card>
          <Card>
            <CardHeader title={tr("Rychlé filtry zakázek")} description={tr("Statusy, které se zobrazí jako rychlé filtry na stránce Zakázky.")} right={hintFiltry.node} />
            <SettingRows>
              {statuses.map((s) => {
                const checked = selectedQuick.includes(s.key);
                return (
                  <SettingRow
                    key={s.key}
                    clickable
                    label={
                      <span style={{ display: "inline-flex", gap: "var(--space-2)", alignItems: "center" }}>
                        <span
                          style={{
                            padding: "3px 10px", borderRadius: "var(--radius-pill)", border,
                            background: s.bg || "var(--panel-2)", color: pismoNaBarve(s.bg, s.fg),
                            fontWeight: 800, fontSize: "var(--text-sm)",
                          }}
                        >
                          {s.label}
                        </span>
                        {s.isFinal && <span style={{ fontSize: "var(--text-xs)", fontWeight: 800, color: "var(--muted)" }}>{tr("FINÁLNÍ")}</span>}
                      </span>
                    }
                    control={<input type="checkbox" checked={checked} onChange={() => { toggleQuick(s.key); hintFiltry.show(); }} />}
                  />
                );
              })}
            </SettingRows>
          </Card>
          <Card>
            <CardHeader
              title={tr("Další filtry zakázek")}
              description={tr("Filtry, které se ukážou nad seznamem zakázek vedle filtru podle stavu. V přehledu pak u každého vyberete hodnotu, třeba jen zakázky, které přišly poštou. Na začátku jsou zapnuté Převzetí a Odevzdání.")}
              right={hintDalsiFiltry.node}
            />
            <SettingRows>
              {KLICE_FILTRU.map((k) => {
                const zapnute = normalizujDostupneFiltry(uiCfg.orders.dalsiFiltry);
                const checked = zapnute.includes(k);
                return (
                  <SettingRow
                    key={k}
                    clickable
                    dataTour={`settings-dalsi-filtr-${k}`}
                    label={trD(POPISY_FILTRU[k].nazev)}
                    description={trD(POPISY_FILTRU[k].popis)}
                    control={
                      <input
                        type="checkbox"
                        aria-label={tr("Filtr {nazev} v přehledu zakázek", { nazev: trD(POPISY_FILTRU[k].nazev) })}
                        checked={checked}
                        onChange={() => {
                          const dalsi = normalizujDostupneFiltry(checked ? zapnute.filter((x) => x !== k) : [...zapnute, k]);
                          updateUi({ ...uiCfg, orders: { ...uiCfg.orders, dalsiFiltry: dalsi } }, hintDalsiFiltry);
                        }}
                      />
                    }
                  />
                );
              })}
            </SettingRows>
          </Card>
        </>
      )}

      {/* ZAKÁZKY - REKLAMACE */}
      {section.subsection === "orders_reklamace" && (
        <Card data-tour="settings-zaruka-opravy">
          <CardHeader
            title={tr("Záruka na opravu")}
            description={tr("Při vydání zakázky se na ni zapíše, do kdy platí záruka: datum vydání + nejdelší záruka z provedených oprav. Opravy z ceníku můžou mít vlastní délku (Zařízení → oprava → Záruka); ostatní dostanou výchozí. Při zakládání reklamace pak jobi ukáže, jestli je zakázka ještě v záruce.")}
            right={hintZaruka.node}
          />
          <SettingRows>
            <SettingRow
              dataTour="settings-zaruka-spotrebitel"
              label={tr("Výchozí záruka na opravu – spotřebitel")}
              description={tr("Zákazník bez IČO na zakázce. Zákonná lhůta pro spotřebitele je 24 měsíců.")}
              control={
                <InputWithUnit
                    type="number"
                    min={0}
                    max={120}
                    step={1}
                    value={zarukaSpotrebitelText}
                    onChange={(e) => setZarukaSpotrebitelText(e.target.value)}
                    disabled={!!supabase && firmaNactenaPro !== activeServiceId}
                    onBlur={(e) => { void saveZarukaOpravy("spotrebitel", e.target.value).then((ok) => { if (ok) hintZaruka.show(); }); }}
                    aria-label={tr("Výchozí záruka na opravu pro spotřebitele v měsících")}
                    unit={tr("měsíců")}
                    width={150}
                  />
              }
            />
            <SettingRow
              dataTour="settings-zaruka-firma"
              label={tr("Výchozí záruka na opravu – firma")}
              description={tr("Zákazník s IČO na zakázce. 0 = bez záruky.")}
              control={
                <InputWithUnit
                    type="number"
                    min={0}
                    max={120}
                    step={1}
                    value={zarukaFirmaText}
                    onChange={(e) => setZarukaFirmaText(e.target.value)}
                    disabled={!!supabase && firmaNactenaPro !== activeServiceId}
                    onBlur={(e) => { void saveZarukaOpravy("firma", e.target.value).then((ok) => { if (ok) hintZaruka.show(); }); }}
                    aria-label={tr("Výchozí záruka na opravu pro firmu v měsících")}
                    unit={tr("měsíců")}
                    width={150}
                  />
              }
            />
          </SettingRows>
        </Card>
      )}
      {section.subsection === "orders_reklamace" && (
        <Card>
          <CardHeader title={tr("Reklamace v seznamu")} description={tr("V záložce Aktivní jsou aktivní reklamace vždy pod zakázkami v bloku „Aktivní reklamace“ – nejnovějších 20, další tlačítkem Zobrazit další. Tady nastavíte, jestli se reklamace mají navíc míchat mezi zakázky podle data i v záložkách Vše a Dokončené.")} right={hintReklamace.node} />
          <SettingRows>
            <SettingRow
              clickable
              dataTour="settings-reklamace-v-seznamu"
              label={tr("Zobrazit reklamace i v záložkách Vše a Dokončené")}
              control={
                <input
                  type="checkbox"
                  checked={ordersShowClaimsInList}
                  onChange={(e) => { void saveOrdersShowClaimsInList(e.target.checked).then(() => hintReklamace.show()); }}
                />
              }
            />
          </SettingRows>
        </Card>
      )}

      {/* ZAKÁZKY - HODINOVÁ PRÁCE */}
      {section.subsection === "communication_chat" && (
        <Card>
          <CardHeader
            title={tr("Chat týmu")}
            description={tr("Zprávy mezi lidmi v servisu: kanál celého servisu, kanál každé pobočky (jen pro ty, kdo na ni vidí) a soukromé zprávy. Ve zprávě jde zmínit zakázku (#SN26000012) nebo zákazníka (#Pavel Konečný) a kolegu (@Aleki). Zdarma, pro každý servis.")}
          />
          <SettingRows>
            <SettingRow
              clickable
              dataTour="settings-chat-zapnuty"
              label={tr("Chat zapnutý")}
              description={tr("Vpravo dole vedle tlačítka nové zakázky se ukáže bublina s obálkou a počtem nepřečtených zpráv. Vypnutí chat schová všem, zprávy zůstanou uložené.")}
              control={<input type="checkbox" checked={chatZapnuty} onChange={(e) => { void saveChatZapnuty(e.target.checked); }} />}
            />
            <SettingRow
              dataTour="settings-chat-upozorneni"
              label={tr("Zvuk a upozornění")}
              description={tr("Zvuk a systémová upozornění si každý zapíná sám v panelu chatu (ikona zvonku); platí pro jeho zařízení.")}
              control={<span style={{ fontSize: 12, color: "var(--muted)" }}>{tr("v panelu chatu")}</span>}
            />
          </SettingRows>
        </Card>
      )}

      {section.subsection === "orders_prace" && (
        <Card>
          <CardHeader
            title={tr("Hodinová práce")}
            description={tr("V zakázce jde k opravám přidat položku „Hodinová práce“: hodiny × sazba, s technikem. Na fakturu a dokumenty jde jako hodiny × Kč/h.")}
            right={hintSazba.node}
          />
          <SettingRows>
            <SettingRow
              dataTour="settings-prace-sazba"
              label={tr("Výchozí hodinová sazba")}
              description={tr("Předvyplní se u každé nové hodinové práce; u konkrétní zakázky ji lze přepsat. Prázdné = sazbu zadává technik pokaždé.")}
              control={
                <InputWithUnit
                    type="number"
                    min={0}
                    step={10}
                    value={hodinovaSazbaText}
                    onChange={(e) => setHodinovaSazbaText(e.target.value)}
                    disabled={!!supabase && firmaNactenaPro !== activeServiceId}
                    onBlur={(e) => { void saveHodinovaSazba(e.target.value).then((ok) => { if (ok) hintSazba.show(); }); }}
                    placeholder="800"
                    aria-label={tr("Výchozí hodinová sazba v Kč za hodinu")}
                    unit={tr("Kč/h")}
                    width={160}
                  />
              }
            />
            <SettingRow
              clickable
              dataTour="settings-prace-stopky"
              label={tr("Stopky na zakázce")}
              description={tr("V detailu zakázky karta „Čas na opravě“: technik spustí a zastaví práci, vidí se, kdo právě pracuje a kolik času zakázka stála. Odpracovaný čas jde do KPI techniků ve Statistikách.")}
              control={
                <input
                  type="checkbox"
                  checked={casNaOprave}
                  onChange={(e) => { void saveCasNaOprave(e.target.checked).then((ok) => { if (ok) hintSazba.show(); }); }}
                />
              }
            />
            {casNaOprave && (
              <SettingRow
                dataTour="settings-prace-zaokrouhleni"
                label={tr("Zaokrouhlení naměřeného času")}
                description={tr("Když se čas ze stopek přidá do zakázky jako hodinová práce, zaokrouhlí se nahoru na započatý krok. Bez zaokrouhlení se účtují minuty (na setiny hodiny).")}
                control={
                  <select
                    aria-label={tr("Zaokrouhlení naměřeného času")}
                    value={zaokrouhleniPrace}
                    onChange={(e) => { void saveZaokrouhleniPrace(Number(e.target.value)).then((ok) => { if (ok) hintSazba.show(); }); }}
                  >
                    {ZAOKROUHLENI_PRACE.map((z) => <option key={z.minut} value={z.minut}>{trD(z.label)}</option>)}
                  </select>
                }
              />
            )}
          </SettingRows>
        </Card>
      )}

      {/* ZAKÁZKY - POVINNÁ POLE */}
      {section.subsection === "orders_required_fields" && (
        <Card>
          <CardHeader title={tr("Povinná pole u zakázky")} description={tr("U nové zakázky a při úpravě: která pole musí uživatel vyplnit.")} right={hintPovinne.node} />
          <SettingRows>
            <SettingRow
              clickable
              dataTour="settings-povinny-telefon"
              label={tr("Telefon zákazníka povinný")}
              description={tr("Po vypnutí lze zakázku uložit i bez telefonu (pole zůstane volitelné).")}
              control={
                <input
                  type="checkbox"
                  checked={uiCfg.orders.customerPhoneRequired}
                  onChange={(e) => updateUi({ ...uiCfg, orders: { ...uiCfg.orders, customerPhoneRequired: e.target.checked } }, hintPovinne)}
                />
              }
            />
          </SettingRows>
        </Card>
      )}
      {section.subsection === "orders_required_fields" && isAdmin && (
        <SouhlasyPriPrijmuSection activeServiceId={activeServiceId} />
      )}

      {/* DOKUMENTY A TISK - ŠABLONY (jen web, editor JobiDocs v prohlížeči) */}
      {section.subsection === "documents_sablony" && !isDesktop() && (
        <SablonyDokumentuSection
          serviceId={activeServiceId}
          serviceName={services.find((s) => s.service_id === activeServiceId)?.service_name ?? ""}
          canManage={!!canManageDocuments}
        />
      )}

      {/* DOKUMENTY A TISK - JOBIDOCS + AUTOMATICKÝ TISK */}
      {section.subsection === "orders_tisk_dokumentu" && (
        <>
          {/* Kotvy data-tour patří průvodci „JobiDocs a tisk“ (lib/pruvodci). */}
          <Card data-tour="settings-tisk-jobidocs">
            <CardHeader
              title={tr("Šablony dokumentů")}
              description={
                <>
                  <Tr t="Vzhled dokumentů (rozvržení, sekce, logo, razítko, design a vlastní texty) se upravuje v aplikaci <strong>JobiDocs</strong>." strong={(o) => <strong>{o}</strong>} />{" "}
                  {isDesktop()
                    ? tr("Zde v Nastavení se nastavuje jen automatický tisk.")
                    : tr("Ve webové verzi se tiskne přímo z prohlížeče a nastavený vzhled se použije; upravit ho jde tady v části Šablony dokumentů nebo v JobiDocs na počítači.")}
                </>
              }
            />
            {!isDesktop() && (
              <div>
                <Button variant="primary" onClick={() => requestSection(sectionFor("documents_sablony"))}>
                  {tr("Upravit šablony dokumentů")}
                </Button>
              </div>
            )}
            {/* Spuštění JobiDocs má smysl jen na desktopu – ve webu tam není co spouštět. */}
            {isDesktop() && (
              <div style={{ display: "flex", alignItems: "center", gap: "var(--space-3)", flexWrap: "wrap" }}>
                <Button
                  variant="primary"
                  icon={<img src={assetUrl("logos/jdlogo.png")} alt="" style={{ width: 18, height: 18, objectFit: "contain" }} />}
                  onClick={async () => {
                    if (jobiDocsConnected) {
                      try {
                        const { openUrl } = await import("@tauri-apps/plugin-opener");
                        await openUrl("http://127.0.0.1:3847");
                      } catch { /* fallback below */ }
                    } else {
                      const launched = await launchJobiDocsApp();
                      if (!launched) await openJobiDocsDownload();
                    }
                  }}
                >
                  {jobiDocsConnected ? tr("Otevřít JobiDocs") : tr("Spustit JobiDocs")}
                </Button>
                <span style={{
                  display: "inline-flex", alignItems: "center", gap: 6, fontSize: "var(--text-sm)", fontWeight: 600,
                  color: jobiDocsConnected === true ? "var(--success-text)" : jobiDocsConnected === false ? "var(--muted)" : "var(--warning-text)",
                }}>
                  <span style={{
                    width: 8, height: 8, borderRadius: "50%", display: "inline-block",
                    background: jobiDocsConnected === true ? "var(--success)" : jobiDocsConnected === false ? "var(--muted)" : "var(--warning)",
                  }} />
                  {jobiDocsConnected === true ? tr("Připojeno") : jobiDocsConnected === false ? tr("Nepřipojeno") : tr("Kontroluji…")}
                </span>
              </div>
            )}
          </Card>
          <Card data-tour="settings-tisk-automaticky">
            <CardHeader
              title={tr("Automatický tisk")}
              description={tr("Kdy se má automaticky otevřít dialog tisku – při vytvoření zakázky/reklamace nebo při přepnutí do stavu.")}
              right={hintTisk.node}
            />
            {autoPrintFormLoading ? (
              <div style={{ padding: "var(--space-4)", textAlign: "center", color: "var(--muted)", fontSize: "var(--text-base)" }}>{tr("Načítání…")}</div>
            ) : autoPrintNenacteno ? (
              <NastaveniNenacteno co={tr("Automatický tisk")} onZnovu={() => setAutoPrintPokus((n) => n + 1)} />
            ) : (() => {
              type AutoPrintForm = typeof autoPrintForm;
              const ulozAutoPrint = async (patch: Partial<AutoPrintForm>) => {
                const pred = autoPrintForm;
                setAutoPrintForm((f) => ({ ...f, ...patch }));
                const ok = await saveDocumentsConfigAutoPrint(activeServiceId, patch);
                if (ok) { hintTisk.show(); return; }
                const zpet = Object.fromEntries(Object.keys(patch).map((k) => [k, pred[k as keyof AutoPrintForm]])) as Partial<AutoPrintForm>;
                setAutoPrintForm((f) => ({ ...f, ...zpet }));
                showToast(tr("Automatický tisk se nepodařilo uložit."), "error");
              };
              const statusSelect = (value: string | null, onChange: (v: string | null) => void, label: string) => (
                <select aria-label={label} value={value ?? ""} onChange={(e) => onChange(e.target.value || null)}>
                  <option value="">{tr("— žádný —")}</option>
                  {statuses.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                </select>
              );
              const skupina = (nazev: string) => (
                <div style={{ fontSize: "var(--text-sm)", fontWeight: 800, color: "var(--muted)", textTransform: "uppercase", letterSpacing: 0.4, marginTop: "var(--space-3)", marginBottom: "var(--space-1)" }}>{nazev}</div>
              );
              return (
                <div>
                  {skupina(tr("Zakázkový list"))}
                  <SettingRows>
                    <SettingRow clickable label={tr("Tisknout při vytvoření zakázky")} control={<input type="checkbox" checked={autoPrintForm.ticketListOnCreate} onChange={(e) => ulozAutoPrint({ ticketListOnCreate: e.target.checked })} />} />
                    <SettingRow label={tr("Tisknout při přepnutí do stavu")} control={statusSelect(autoPrintForm.ticketListOnStatusKey, (v) => ulozAutoPrint({ ticketListOnStatusKey: v }), tr("Zakázkový list – tisknout při přepnutí do stavu"))} />
                  </SettingRows>
                  {skupina(tr("Záruční list"))}
                  <SettingRows>
                    <SettingRow clickable label={tr("Tisknout při vytvoření zakázky")} control={<input type="checkbox" checked={autoPrintForm.warrantyOnCreate} onChange={(e) => ulozAutoPrint({ warrantyOnCreate: e.target.checked })} />} />
                    <SettingRow label={tr("Tisknout při přepnutí do stavu")} control={statusSelect(autoPrintForm.warrantyOnStatusKey, (v) => ulozAutoPrint({ warrantyOnStatusKey: v }), tr("Záruční list – tisknout při přepnutí do stavu"))} />
                  </SettingRows>
                  {/* Obal kvůli kotvě průvodce – zvýrazní obě skupiny reklamací naráz. */}
                  <div data-tour="settings-tisk-reklamace">
                    {skupina(tr("Přijetí reklamace"))}
                    <SettingRows>
                      <SettingRow clickable label={tr("Tisknout při vytvoření reklamace")} control={<input type="checkbox" checked={autoPrintForm.prijetiReklamaceOnCreate} onChange={(e) => ulozAutoPrint({ prijetiReklamaceOnCreate: e.target.checked })} />} />
                      <SettingRow label={tr("Tisknout při přepnutí do stavu")} control={statusSelect(autoPrintForm.prijetiReklamaceOnStatusKey, (v) => ulozAutoPrint({ prijetiReklamaceOnStatusKey: v }), tr("Přijetí reklamace – tisknout při přepnutí do stavu"))} />
                    </SettingRows>
                    {skupina(tr("Vydání reklamace"))}
                    <SettingRows>
                      <SettingRow label={tr("Tisknout při přepnutí do stavu")} control={statusSelect(autoPrintForm.vydaniReklamaceOnStatusKey, (v) => ulozAutoPrint({ vydaniReklamaceOnStatusKey: v }), tr("Vydání reklamace – tisknout při přepnutí do stavu"))} />
                    </SettingRows>
                  </div>
                </div>
              );
            })()}
          </Card>
        </>
      )}

      {/* ZAKÁZKY - SMAZANÉ */}
      {section.subsection === "orders_deleted" && (
        <DeletedTicketsSettings activeServiceId={activeServiceId} />
      )}

      {/* O APLIKACI */}
      {section.subsection === "about_help" && <HelpSupportSettings activeServiceId={activeServiceId ?? null} onSpustitPruvodce={onSpustitPruvodce} muzeSpravovat={!!isAdmin} />}

      {section.subsection === "about_app" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}>
          <Card>
            <div style={{ display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
              <div style={{ width: 64, height: 64, flexShrink: 0 }}>
                <ThemeLogo size={64} />
              </div>
              <div>
                <div style={{ fontWeight: 950, fontSize: "var(--text-lg)", marginBottom: 4, color: "var(--text)" }}>{tr("Jobi")}</div>
                <div style={{ fontSize: "var(--text-base)", color: "var(--muted)" }}>
                  {tr("Evidence zakázek a zákazníků pro servisy. Tisk a export dokumentů přes JobiDocs.")}
                </div>
              </div>
            </div>
          </Card>
          {onStartTour && (
            <Card>
              <div style={{ fontWeight: 900, fontSize: "var(--text-base)", marginBottom: "var(--space-2)", color: "var(--text)" }}>{tr("Průvodce aplikací")}</div>
              <div style={{ fontSize: "var(--text-base)", color: "var(--muted)", marginBottom: 16 }}>
                {tr("Spusťte průvodce – provede vás krok za krokem po celé aplikaci a u každé části ukáže, co a jak funguje.")}
              </div>
              <Button variant="primary" onClick={onStartTour}>{tr("Spustit průvodce")}</Button>
            </Card>
          )}
          <Card>
            <div style={{ fontWeight: 900, fontSize: "var(--text-base)", marginBottom: "var(--space-2)", color: "var(--text)" }}>{tr("Pro podporu")}</div>
            <div style={{ fontSize: "var(--text-base)", color: "var(--muted)", marginBottom: 12 }}>
              {tr("Tyto údaje můžete poskytnout při řešení problému (kliknutím zkopírujete).")}
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 8, fontFamily: "ui-monospace, monospace", fontSize: "var(--text-sm)" }}>
              <div
                title={tr("Kliknutím zkopírovat")}
                onClick={() => session?.user?.id && kopirovat(session.user.id)}
                style={{
                  padding: "8px 12px",
                  borderRadius: 8,
                  background: "var(--panel-2)",
                  border: "1px solid var(--border)",
                  cursor: session?.user?.id ? "pointer" : "default",
                  userSelect: "text",
                  color: "var(--text)",
                }}
              >
                <span style={{ color: "var(--muted)", marginRight: 8 }}>{tr("userId:")}</span>
                {session?.user?.id ?? "—"}
              </div>
              <div
                title={tr("Kliknutím zkopírovat")}
                onClick={() => activeServiceId && kopirovat(activeServiceId)}
                style={{
                  padding: "8px 12px",
                  borderRadius: 8,
                  background: "var(--panel-2)",
                  border: "1px solid var(--border)",
                  cursor: activeServiceId ? "pointer" : "default",
                  userSelect: "text",
                  color: "var(--text)",
                }}
              >
                <span style={{ color: "var(--muted)", marginRight: 8 }}>{tr("serviceId:")}</span>
                {activeServiceId ?? "—"}
              </div>
              <div
                title={tr("Kliknutím zkopírovat")}
                onClick={() => kopirovat(appVersion)}
                style={{
                  padding: "8px 12px",
                  borderRadius: 8,
                  background: "var(--panel-2)",
                  border: "1px solid var(--border)",
                  cursor: "pointer",
                  userSelect: "text",
                  color: "var(--text)",
                }}
              >
                <span style={{ color: "var(--muted)", marginRight: 8 }}>{tr("verze:")}</span>
                {appVersion}
              </div>

              {/*
                ID běhu aplikace. Uživatel ho nadiktuje při hlášení problému
                a v chybových logech se podle něj najdou všechny chyby
                z téhož spuštění – včetně těch, které se staly předtím
                a mohly být příčinou.
              */}
              <div
                title={tr("Kliknutím zkopírovat. Uveďte při hlášení problému.")}
                onClick={() => kopirovat(getSessionId())}
                style={{
                  marginTop: "var(--space-2)",
                  fontFamily: "ui-monospace, monospace",
                  fontSize: "var(--text-xs)",
                  cursor: "pointer",
                  userSelect: "text",
                  color: "var(--muted)",
                }}
              >
                <span style={{ marginRight: 8 }}>{tr("ID relace:")}</span>
                {getSessionId()}
              </div>
            </div>
          </Card>
        </div>
      )}

      {/* AKTUALIZACE (samostatná subsekce) */}
      {section.subsection === "about_updates" && (
        <Card>
          <div style={{ fontWeight: 900, fontSize: "var(--text-base)", marginBottom: "var(--space-2)", color: "var(--text)" }}>{tr("Aktualizace")}</div>
          {typeof window !== "undefined" && !!(window as any).__TAURI_INTERNALS__ ? (
            <AppUpdateCard />
          ) : (
            <div style={{ fontSize: "var(--text-base)", color: "var(--muted)" }}>{tr("Aktualizace jsou dostupné pouze v desktopové aplikaci.")}</div>
          )}
        </Card>
      )}
      </div>
      </div>

      <ConfirmDialog
        open={statusToDelete != null}
        title={tr("Smazat status")}
        message={tr("Opravdu smazat status „{label}“? Pokud ho používají zakázky, smazání se zamítne.", { label: statusToDelete?.label ?? "" })}
        confirmLabel={tr("Smazat")}
        variant="danger"
        onCancel={() => setStatusToDelete(null)}
        onConfirm={async () => {
          if (!statusToDelete) return;
          await deleteStatus(statusToDelete.key);
          setStatusToDelete(null);
        }}
      />
      <UnsavedChangesDialog
        open={!!pendingSection}
        onBack={() => setPendingSection(null)}
        onDiscard={() => {
          pendingHandle?.discard();
          if (pendingSection) setSection(pendingSection);
          setPendingSection(null);
        }}
        onSave={async () => {
          await pendingHandle?.save();
          if (pendingSection) setSection(pendingSection);
          setPendingSection(null);
        }}
      />
    </div>
    </UnsavedGuardProvider>
  );
}

// Service Picker Component (similar to LanguagePicker) – reserved for future use

// Role Picker Component – reserved for future use



/** Funkce, kterou servis v tarifu nemá. Server ji hlídá sám – tady jde o vysvětlení. */
function FunkceTarifu({ nazev }: { nazev: string }) {
  return (
    <Card>
      <CardHeader title={nazev} description={tr("Součást tarifu Business a Enterprise.")} />
      <div style={{ fontSize: 13, color: "var(--muted)", lineHeight: 1.6 }}>
        {tr("Tarif změníte v Nastavení → Firma → Předplatné. Stávající data zůstanou zachovaná.")}
      </div>
    </Card>
  );
}
