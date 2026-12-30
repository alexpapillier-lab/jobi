import React, { useState, useRef, useEffect, useMemo } from "react";
import { MenuItem } from "../components/ui";
import { createPortal } from "react-dom";
import { useIsRootOwner } from "../hooks/useIsRootOwner";
import { maPrepinacServisu } from "./prepinacServisu";
import { AppLogo } from "../components/AppLogo";
import { useTheme } from "../theme/ThemeProvider";
import { getLogoColors, type LogoPresetId } from "../lib/logoPresets";
import { STORAGE_KEYS } from "../constants/storageKeys";
import { useAppUpdate } from "../context/AppUpdateContext";
import { devLog } from "../lib/devLog";
import { assetUrl } from "../lib/assetUrl";
import { JobiDocsStatus } from "../components/JobiDocsStatus";
import { IphoneStatus } from "../components/IphoneStatus";
import { isDesktop } from "../lib/platform";
import { useBranches } from "../context/BranchContext";
import { getShortcut, formatShortcutForDisplay, SHORTCUTS_CHANGED_EVENT, type ShortcutId } from "../lib/keyboardShortcuts";
import { useNovyVzhled } from "../theme/useNovyVzhled";
import { PaletaPrikazu, UDALOST_OTEVRIT_PALETU } from "../components/PaletaPrikazu";
import { KLIC_HLEDANI, pozadejHledaniVZakazkach, type Prikaz } from "../lib/paletaPrikazu";
import { BellIcon, SearchIcon } from "../components/icons";
import { hustotaListy, hustotaNovehoVzhledu } from "./hustotaListy";
import { useHistorieHlasek } from "../lib/historieHlasek";
import { tr, trD, trN, trText } from "../i18n/preklad";

export type NavKey = "dnes" | "orders" | "sms" | "calendar" | "inventory" | "devices" | "customers" | "invoices" | "zasilky" | "pokladna" | "statistics" | "provize" | "odmeny" | "settings";

function IconBox({ children, size = 40 }: { children: React.ReactNode; size?: number }) {
  return (
    <div
      className="app-lista__ikona"
      style={{
        width: size,
        height: size,
        minWidth: size,
        minHeight: size,
        maxWidth: size,
        maxHeight: size,
        borderRadius: size * 0.4,
        display: "grid",
        placeItems: "center",
        background: "var(--panel-2)",
        backdropFilter: "var(--blur)",
        WebkitBackdropFilter: "var(--blur)",
        border: "1px solid var(--border)",
        transition: "var(--transition-smooth)",
        color: "var(--icon)",
        flexShrink: 0,
      }}
    >
      {children}
    </div>
  );
}

/** Dnes: slunce nad obzorem – den, ne kalendář (ten má vlastní ikonu). */
function DnesIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M17 18a5 5 0 0 0-10 0M12 2v7M4.22 10.22l1.42 1.42M1 18h2M21 18h2M18.36 11.64l1.42-1.42M23 22H1M8 6l4-4 4 4"/>
    </svg>
  );
}

function OrdersIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 12h6M9 16h6M10 8h4M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z"/>
    </svg>
  );
}

function BoxIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/>
      <path d="M3.27 6.96L12 12.01l8.73-5.05M12 22.08V12"/>
    </svg>
  );
}

function UsersIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/>
      <circle cx="9" cy="7" r="4"/>
      <path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>
    </svg>
  );
}

function SettingsIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z"/>
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1Z"/>
    </svg>
  );
}

function DevicesIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="5" y="2" width="14" height="20" rx="2" ry="2"/>
      <path d="M12 18h.01"/>
    </svg>
  );
}

function ProvizeIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <circle cx="8" cy="8" r="6" />
      <path d="M18.09 10.37A6 6 0 1 1 10.34 18M7 6h1v4M16.71 13.88l.7.71-2.82 2.82" />
    </svg>
  );
}
function OdmenyIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M8 21h8M12 17v4M7 4h10v4a5 5 0 0 1-10 0zM7 6H4a2 2 0 0 0 0 4h3M17 6h3a2 2 0 0 1 0 4h-3" />
    </svg>
  );
}
/**
 * Položka „Oznámení“ (oba vzhledy): otevírá centrum oznámení a ukazuje,
 * kolik hlášek člověk ještě neviděl. Centrum samo žije v App (CentrumOznameni).
 */
function PolozkaOznameni({ expanded }: { expanded: boolean }) {
  const { neprectene } = useHistorieHlasek();
  return (
    <button
      type="button"
      data-oznameni-tlacitko=""
      className="app-lista__polozka"
      data-rozbaleno={expanded ? "" : undefined}
      onClick={() => window.dispatchEvent(new CustomEvent("jobi:oznameni"))}
      aria-label={neprectene > 0 ? tr("Oznámení, {pocet} nepřečtených", { pocet: neprectene }) : tr("Oznámení")}
      title={expanded ? undefined : tr("Oznámení")}
      style={{ position: "relative", width: "100%", border: "none", background: "transparent", color: "var(--text)", padding: expanded ? "10px 12px" : "12px 4px", borderRadius: 16, display: "flex", alignItems: "center", justifyContent: expanded ? "flex-start" : "center", gap: expanded ? 12 : 0, cursor: "pointer", textAlign: "left", outline: "none", minWidth: 0, fontFamily: "inherit" }}
    >
      <span style={{ position: "relative", display: "inline-flex", flexShrink: 0 }}>
        <BellIcon size={expanded ? 20 : 16} />
        {neprectene > 0 && (
          <span aria-hidden style={{ position: "absolute", top: -4, right: -6, minWidth: 14, height: 14, padding: "0 3px", borderRadius: 999, background: "var(--accent)", color: "var(--accent-fg)", fontSize: 10, fontWeight: 700, lineHeight: "14px", textAlign: "center" }}>
            {neprectene > 9 ? "9+" : neprectene}
          </span>
        )}
      </span>
      {expanded && <span style={{ fontSize: 14, fontWeight: 600 }}>{tr("Oznámení")}</span>}
    </button>
  );
}

/** Malý zvonek: v řádku Průvodce (`vpravo` = odsazení od kraje) nebo v menu dole (bez `vpravo`). */
function ZvonekOznameni({ vpravo }: { vpravo?: number }) {
  const { neprectene } = useHistorieHlasek();
  return (
    <button
      type="button"
      data-oznameni-tlacitko=""
      onClick={(e) => { e.stopPropagation(); window.dispatchEvent(new CustomEvent("jobi:oznameni")); }}
      aria-label={neprectene > 0 ? tr("Oznámení, {pocet} nepřečtených", { pocet: neprectene }) : tr("Oznámení")}
      title={tr("Oznámení – chyby, novinky a rozdělaný průvodce")}
      style={{ ...(vpravo === undefined ? { flexShrink: 0, width: 32, height: 32 } : { position: "absolute", right: vpravo, top: "50%", transform: "translateY(-50%)", width: 26, height: 26 }), display: "grid", placeItems: "center", border: "none", borderRadius: 8, background: "transparent", color: neprectene > 0 ? "var(--accent-pismo, var(--accent))" : "var(--muted)", cursor: "pointer", padding: 0 }}
      onMouseEnter={(e) => { e.currentTarget.style.background = "var(--panel-2)"; }}
      onMouseLeave={(e) => { e.currentTarget.style.background = "transparent"; }}
    >
      <span style={{ position: "relative", display: "inline-flex" }}>
        <BellIcon size={16} />
        {neprectene > 0 && (
          <span aria-hidden style={{ position: "absolute", top: -5, right: -7, minWidth: 13, height: 13, padding: "0 3px", borderRadius: 999, background: "var(--accent)", color: "var(--accent-fg)", fontSize: 9, fontWeight: 700, display: "grid", placeItems: "center" }}>
            {neprectene > 9 ? "9+" : neprectene}
          </span>
        )}
      </span>
    </button>
  );
}

function HelpIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <circle cx="12" cy="12" r="10" />
      <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3M12 17h.01" />
    </svg>
  );
}
function StatisticsIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <line x1="18" y1="20" x2="18" y2="10"/>
      <line x1="12" y1="20" x2="12" y2="4"/>
      <line x1="6" y1="20" x2="6" y2="14"/>
    </svg>
  );
}

function CalendarIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="18" rx="2" ry="2"/>
      <line x1="16" y1="2" x2="16" y2="6"/>
      <line x1="8" y1="2" x2="8" y2="6"/>
      <line x1="3" y1="10" x2="21" y2="10"/>
    </svg>
  );
}

// NAV items are created inside the component to access expanded state

export type SidebarProps = {
  expanded: boolean;
  active: NavKey;
  onNavigate: (k: NavKey) => void;
  userEmail: string | null;
  userProfile?: { nickname: string | null; avatarUrl: string | null } | null;
  onSignOut: () => Promise<void>;
  services: Array<{ service_id: string; service_name: string; role: string }>;
  activeServiceId: string | null;
  setActiveServiceId: (serviceId: string | null) => void;
  /**
   * Hlásí ven, že je otevřená nabídka servisů. Nabídka se vykresluje
   * portálem mimo lištu, takže by ji najetí myší jinak zavřelo dřív,
   * než se na ni dá kliknout.
   */
  onServiceMenuOpenChange?: (open: boolean) => void;
  invoicingEnabled?: boolean;
  smsUnreadCount?: number;
  /** When false, "SMS chaty" is hidden from the nav. */
  smsEnabled?: boolean;
  /** Člen bez práva can_view_statistics stránku Statistiky v navigaci nevidí. */
  statisticsEnabled?: boolean;
  /** Modul „Přesuny mezi pobočkami“ (Nastavení → Zakázky) přidá stránku Zásilky. */
  zasilkyEnabled?: boolean;
  /** Modul Pokladna a právo can_use_pokladna. */
  pokladnaEnabled?: boolean;
  dnesEnabled?: boolean;
  /** Majitel aplikace s tímhle účtem sdílí své provize (provize_sdileni). */
  provizeEnabled?: boolean;
  /** Servis má pravidla odměn za opravy (Nastavení → Tým → Odměny za opravy). */
  odmenyEnabled?: boolean;
  /** Počet zásilek na cestě k vybrané pobočce – odznak u položky Zásilky. */
  zasilkyBadge?: number;
  /** Nové (nepotvrzené) rezervace z webu – odznak u Kalendáře. */
  rezervaceBadge?: number;
  /** Otazník: průvodce pro aktuální stránku (lib/pruvodci). */
  onHelp?: () => void;
  /** Neprošlé novinky – odznak u otazníku. */
  helpBadge?: number;
  /** Zavřít novinky (křížek vedle „Průvodce · N novinky“ v rozbalené liště). */
  onZavritNovinky?: () => void;
  onJobiDocsFirstConnect?: () => void;
  horizontal?: boolean;
  /** Strana obrazovky – určuje hranu, na které leží proužek aktivní položky. */
  side?: "left" | "right";
  /** Připnutá lišta zůstává rozbalená a odsunuje obsah (viz AppLayout). */
  pinned?: boolean;
  /** Bez callbacku se přepínač připnutí nevykreslí (spodní lišta). */
  onTogglePin?: () => void;
};

type NavItem = { key: NavKey; label: string; icon: React.ComponentType<{ size?: number }> };

const NAV_SHORTCUT_IDS: Partial<Record<NavKey, ShortcutId>> = {
  dnes: "nav_dnes",
  orders: "nav_orders",
  calendar: "nav_calendar",
  invoices: "nav_invoices",
  inventory: "nav_inventory",
  devices: "nav_devices",
  customers: "nav_customers",
  statistics: "nav_statistics",
  settings: "nav_settings",
};

/** Zkratka pro zobrazení u položky; null, když pro stránku žádná není. */
function navShortcutLabel(key: NavKey): string | null {
  const id = NAV_SHORTCUT_IDS[key];
  if (!id) return null;
  const combo = getShortcut(id);
  if (!combo || !combo.trim()) return null;
  const shown = formatShortcutForDisplay(combo);
  return shown.length === 1 ? shown.toUpperCase() : shown;
}

const ROLE_LABELS: Record<string, string> = {
  owner: trText("Majitel"),
  admin: trText("Správce"),
  member: trText("Člen"),
  technician: trText("Technik"),
};

function PinIcon({ size = 16, pinned = false }: { size?: number; pinned?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={pinned ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 17v5" />
      <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />
      {!pinned && <path d="M4 4l16 16" />}
    </svg>
  );
}

function ChevronDownIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

function InvoicesIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <polyline points="14 2 14 8 20 8" />
      <line x1="8" y1="13" x2="16" y2="13" />
      <line x1="8" y1="17" x2="12" y2="17" />
    </svg>
  );
}

function PokladnaIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2" y="6" width="20" height="12" rx="2" />
      <circle cx="12" cy="12" r="2.5" />
      <path d="M6 12h.01M18 12h.01" />
    </svg>
  );
}

function ZasilkyIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M1 3h15v13H1z" />
      <path d="M16 8h4l3 3v5h-7V8z" />
      <circle cx="5.5" cy="18.5" r="2.5" />
      <circle cx="18.5" cy="18.5" r="2.5" />
    </svg>
  );
}

function SmsIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
    </svg>
  );
}


const SETTINGS_ITEM: NavItem = { key: "settings", label: trText("Nastavení"), icon: SettingsIcon };

export function Sidebar({
  expanded,
  active,
  onNavigate,
  userEmail,
  userProfile,
  onSignOut,
  services,
  activeServiceId,
  setActiveServiceId,
  onServiceMenuOpenChange,
  invoicingEnabled = true,
  smsUnreadCount = 0,
  smsEnabled = false,
  statisticsEnabled = true,
  zasilkyEnabled = false,
  pokladnaEnabled = false,
  dnesEnabled = true,
  provizeEnabled = false,
  odmenyEnabled = false,
  zasilkyBadge = 0,
  rezervaceBadge = 0,
  onHelp,
  helpBadge = 0,
  onZavritNovinky,
  onJobiDocsFirstConnect,
  horizontal = false,
  side = "left",
  pinned = false,
  onTogglePin,
}: SidebarProps) {
  const novyVzhled = useNovyVzhled();
  /* Zkratky žijí v localStorage; Nastavení po změně vysílá událost. */
  const [shortcutsVersion, setShortcutsVersion] = useState(0);
  useEffect(() => {
    const handler = () => setShortcutsVersion((v) => v + 1);
    window.addEventListener(SHORTCUTS_CHANGED_EVENT, handler);
    return () => window.removeEventListener(SHORTCUTS_CHANGED_EVENT, handler);
  }, []);
  const shortcuts = useMemo(() => {
    const out: Partial<Record<NavKey, string>> = {};
    (Object.keys(NAV_SHORTCUT_IDS) as NavKey[]).forEach((k) => {
      const label = navShortcutLabel(k);
      if (label) out[k] = label;
    });
    return out;
  // shortcutsVersion je záměrný cache-buster – getShortcut čte localStorage.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shortcutsVersion]);

  /* Pořadí a skupiny: Práce / Katalog / Statistiky. Nastavení bydlí dole u účtu. */
  const navGroups = useMemo<NavItem[][]>(() => {
    const prace: NavItem[] = [
      ...(dnesEnabled ? [{ key: "dnes" as const, label: trText("Dnes"), icon: DnesIcon }] : []),
      { key: "orders", label: trText("Zakázky"), icon: OrdersIcon },
      { key: "calendar", label: trText("Kalendář"), icon: CalendarIcon },
      { key: "customers", label: trText("Zákazníci"), icon: UsersIcon },
      ...(smsEnabled ? [{ key: "sms" as const, label: trText("SMS chaty"), icon: SmsIcon }] : []),
      ...(invoicingEnabled ? [{ key: "invoices" as const, label: trText("Faktury"), icon: InvoicesIcon }] : []),
      ...(zasilkyEnabled ? [{ key: "zasilky" as const, label: trText("Zásilky"), icon: ZasilkyIcon }] : []),
      ...(pokladnaEnabled ? [{ key: "pokladna" as const, label: trText("Pokladna"), icon: PokladnaIcon }] : []),
    ];
    const katalog: NavItem[] = [
      { key: "inventory", label: trText("Sklad"), icon: BoxIcon },
      { key: "devices", label: trText("Zařízení"), icon: DevicesIcon },
    ];
    /* Bez práva na statistiky skupina zmizí celá – prázdná by nechala jen oddělovač. */
    const ostatni: NavItem[] = [
      ...(statisticsEnabled ? [{ key: "statistics" as const, label: trText("Statistiky"), icon: StatisticsIcon }] : []),
      ...(provizeEnabled ? [{ key: "provize" as const, label: trText("Provize"), icon: ProvizeIcon }] : []),
      ...(odmenyEnabled ? [{ key: "odmeny" as const, label: trText("Odměny"), icon: OdmenyIcon }] : []),
    ];
    return ostatni.length > 0 ? [prace, katalog, ostatni] : [prace, katalog];
  }, [smsEnabled, invoicingEnabled, statisticsEnabled, zasilkyEnabled, pokladnaEnabled, provizeEnabled, odmenyEnabled, dnesEnabled]);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [serviceMenuOpen, setServiceMenuOpen] = useState(false);
  const [serviceMenuPosition, setServiceMenuPosition] = useState<
    | { anchor: "top"; top: number; left: number; maxHeight: number }
    | { anchor: "bottom"; bottom: number; left: number; maxHeight: number }
    | null
  >(null);

  /* Pobočky: přepínač pod servisem, jen když jich servis má víc. */
  const branchCtx = useBranches();
  const [branchMenuOpen, setBranchMenuOpen] = useState(false);
  const [branchMenuPosition, setBranchMenuPosition] = useState<
    | { anchor: "top"; top: number; left: number; maxHeight: number }
    | { anchor: "bottom"; bottom: number; left: number; maxHeight: number }
    | null
  >(null);
  const branchMenuRef = useRef<HTMLDivElement>(null);
  const branchMenuButtonRef = useRef<HTMLButtonElement>(null);
  const branchMenuDropdownRef = useRef<HTMLDivElement>(null);

  const PREFERRED_DROPDOWN_MAX = 280;
  const MIN_HEIGHT_BELOW_TO_OPEN_DOWN = 120; // otevřít nahoru jen když dole není aspoň tolik místa
  const computeServiceDropdownPosition = (rect: DOMRect) => {
    const gap = 8;
    const availableBelow = window.innerHeight - rect.bottom - gap;
    const availableAbove = rect.top - gap;
    // Preferovat otevření dolů – těsně pod tlačítkem (max výška podle místa)
    if (availableBelow >= MIN_HEIGHT_BELOW_TO_OPEN_DOWN) {
      return {
        anchor: "top" as const,
        top: rect.bottom + 4,
        left: rect.left,
        maxHeight: Math.min(PREFERRED_DROPDOWN_MAX, Math.max(120, availableBelow)),
      };
    }
    // Dole skoro žádné místo – otevřít nahoru. Kotvíme zespodu (`bottom`),
    // ne odhadem shora: box nese jen maxHeight, ne pevnou výšku, takže
    // s odhadem místa pro nejvyšší možný obsah zůstávala u kratších
    // seznamů mezera mezi tlačítkem a nabídkou.
    return {
      anchor: "bottom" as const,
      bottom: window.innerHeight - rect.top + 4,
      left: rect.left,
      maxHeight: Math.max(120, Math.min(PREFERRED_DROPDOWN_MAX, availableAbove)),
    };
  };
  const userMenuRef = useRef<HTMLDivElement>(null);
  const userMenuDropdownRef = useRef<HTMLDivElement>(null);
  const serviceMenuRef = useRef<HTMLDivElement>(null);
  const serviceMenuButtonRef = useRef<HTMLButtonElement>(null);
  const serviceMenuDropdownRef = useRef<HTMLDivElement>(null);

  const { theme } = useTheme();
  const [logoPresetVersion, setLogoPresetVersion] = useState(0);
  const [pngLoadFailed, setPngLoadFailed] = useState(false);

  useEffect(() => {
    const handler = () => setLogoPresetVersion((v) => v + 1);
    window.addEventListener("jobsheet:logo-preset-changed", handler);
    return () => window.removeEventListener("jobsheet:logo-preset-changed", handler);
  }, []);

  const logoPresetId = useMemo((): LogoPresetId => {
    if (typeof localStorage === "undefined") return "auto";
    return (localStorage.getItem(STORAGE_KEYS.LOGO_PRESET) as LogoPresetId | null) ?? "auto";
  // logoPresetVersion je záměrný cache-buster: useMemo čte localStorage, což
  // React nevidí jako stav. Verzi zvyšuje událost jobsheet:logo-preset-changed
  // (posílá ji Settings.tsx). Bez téhle závislosti by se logo po změně presetu
  // nepřekreslilo, proto ji lint hlásí jako zbytečnou neprávem.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [logoPresetVersion]);

  const effectiveLogoId = useMemo(() => {
    return logoPresetId === "auto" || !logoPresetId ? theme : logoPresetId;
  }, [theme, logoPresetId]);

  /* Natvrdo "/logos/…" mířilo mimo aplikaci, když web běží v podsložce
     (appjobi.com/servis/) – Cloudflare Pages na takovou cestu vrací
     index.html se stavem 200, prohlížeč to zkusí vykreslit jako obrázek
     a spadne na náhradní ikonu. assetUrl() stejný problém řeší všude
     jinde (AppLogo, Settings), tady na to jen zbylo natvrdo psané "/". */
  const logoPngUrl = useMemo(() => assetUrl(`logos/${effectiveLogoId}.png`), [effectiveLogoId]);

  useEffect(() => {
    setPngLoadFailed(false);
  }, [logoPngUrl]);

  const logoColors = useMemo(() => getLogoColors(theme, logoPresetId), [theme, logoPresetId]);
  const logoBackground = logoColors.background;
  const isLogoBgLight = useMemo(() => {
    const hex = logoBackground.replace(/^#/, "");
    if (hex.length !== 6) return false;
    const r = parseInt(hex.slice(0, 2), 16) / 255;
    const g = parseInt(hex.slice(2, 4), 16) / 255;
    const b = parseInt(hex.slice(4, 6), 16) / 255;
    const luminance = 0.299 * r + 0.587 * g + 0.114 * b;
    return luminance > 0.6;
  }, [logoBackground]);

  const isRootOwner = useIsRootOwner();
  const appUpdate = useAppUpdate();
  const updateAvailable = !!(appUpdate?.update);
  const activeService = services.find(s => s.service_id === activeServiceId);
  const serviceName = activeService?.service_name || "Service desk"; // bez-prekladu: anglicky i v češtině
  /* Přepínač se ukazuje i tomu, kdo má jediný servis: je v něm položka
     „Nový servis“, a bez ní se druhá provozovna nedá v aplikaci vůbec
     založit. */
  const showServiceDropdown = services.length > 0 || isRootOwner;
  /* Samostatný přepínač v panelu: v novém vzhledu jen tomu, kdo má z čeho
     vybírat. Název servisu je u účtu a „Nový servis“ v nabídce účtu. */
  const ukazPrepinacServisu = maPrepinacServisu({ pocetServisu: services.length, majitelAplikace: isRootOwner });
  const displayName = (userProfile?.nickname?.trim() || userEmail?.split("@")[0] || "Admin").trim() || "Admin";
  const avatarUrl = userProfile?.avatarUrl?.trim() || null;
  const roleLabel = activeService?.role ? trD(ROLE_LABELS[activeService.role] ?? "") || null : null;
  const activeBranchName = branchCtx.isMulti ? (branchCtx.activeBranch?.name ?? tr("Všechny pobočky")) : null;
  const profileSubtitle = [serviceName, activeBranchName, roleLabel].filter(Boolean).join(" · ");
  /*
   * Založení dalšího servisu. Formulář je v Nastavení → Moje aplikace → Můj účet vedle
   * přidání servisu pozvánkou; přepínač na něj jen odkáže, aby stejná věc
   * nebyla ve dvou různých dialozích.
   */
  const otevriZalozeniServisu = () => {
    window.dispatchEvent(
      new CustomEvent("jobsheet:navigate", { detail: { page: "settings", subsection: "profile_me" } }),
    );
  };

  const badgeCountFor = (key: NavKey): number => {
    if (key === "sms") return smsUnreadCount;
    if (key === "zasilky") return zasilkyBadge;
    if (key === "calendar") return rezervaceBadge;
    if (key === "settings" && updateAvailable) return 1;
    return 0;
  };

  // Close user menu when clicking outside
  useEffect(() => {
    if (!userMenuOpen) return;

    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        userMenuRef.current &&
        !userMenuRef.current.contains(target) &&
        userMenuDropdownRef.current &&
        !userMenuDropdownRef.current.contains(target)
      ) {
        setUserMenuOpen(false);
      }
    };

    // Use click instead of mousedown to avoid conflicts
    document.addEventListener("click", handleClickOutside, true);
    return () => {
      document.removeEventListener("click", handleClickOutside, true);
    };
  }, [userMenuOpen]);

  // Dokud je nabídka otevřená, lišta se nesmí sbalit – jinak se nabídka
  // zavře cestou myši k ní.
  useEffect(() => {
    onServiceMenuOpenChange?.(serviceMenuOpen || branchMenuOpen);
  }, [serviceMenuOpen, branchMenuOpen, onServiceMenuOpenChange]);

  // Zavřít nabídku poboček klikem mimo.
  useEffect(() => {
    if (!branchMenuOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (branchMenuRef.current?.contains(target) || branchMenuButtonRef.current?.contains(target) || branchMenuDropdownRef.current?.contains(target)) return;
      setBranchMenuOpen(false);
      setBranchMenuPosition(null);
    };
    const timeoutId = setTimeout(() => document.addEventListener("mousedown", handleClickOutside, true), 100);
    return () => {
      clearTimeout(timeoutId);
      document.removeEventListener("mousedown", handleClickOutside, true);
    };
  }, [branchMenuOpen]);

  // Update service menu position on scroll/resize
  useEffect(() => {
    if (!serviceMenuOpen || !serviceMenuButtonRef.current || !expanded) return;

    const updatePosition = () => {
      if (serviceMenuButtonRef.current) {
        const rect = serviceMenuButtonRef.current.getBoundingClientRect();
        setServiceMenuPosition(computeServiceDropdownPosition(rect));
      }
    };

    window.addEventListener("scroll", updatePosition, true);
    window.addEventListener("resize", updatePosition);

    return () => {
      window.removeEventListener("scroll", updatePosition, true);
      window.removeEventListener("resize", updatePosition);
    };
  }, [serviceMenuOpen, expanded]);

  // Close service menu when clicking outside
  useEffect(() => {
    if (!serviceMenuOpen) return;

    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      // Check if click is inside the service menu container, button, or dropdown
      const isInsideContainer = serviceMenuRef.current?.contains(target);
      const isInsideButton = serviceMenuButtonRef.current?.contains(target);
      const isInsideDropdown = serviceMenuDropdownRef.current?.contains(target);
      
      if (!isInsideContainer && !isInsideButton && !isInsideDropdown) {
        setServiceMenuOpen(false);
        setServiceMenuPosition(null);
      }
    };

    // Use a small delay to avoid closing immediately when opening
    const timeoutId = setTimeout(() => {
      document.addEventListener("mousedown", handleClickOutside, true);
    }, 100);

    return () => {
      clearTimeout(timeoutId);
      document.removeEventListener("mousedown", handleClickOutside, true);
    };
  }, [serviceMenuOpen]);
  /* Původní vzhled: když se položky na výšku nevejdou, stáhnou se tak, aby byly
     vidět všechny (hustotaListy.ts). Nový vzhled má řádky nízké, tam se stáhnou hlavně mezery. */
  const navOblastRef = useRef<HTMLDivElement>(null);
  const jobiDocsRef = useRef<HTMLDivElement>(null);
  /* Řádek Nastavení je dole mimo navigaci, ale v původním vzhledu se stahuje s ní.
     Kdyby se do místa nepočítal, každá změna výšky by změnila i místo pro navigaci
     a lišta by se přepočítávala pořád dokola (poskakovala). Součet je stálý. */
  const nastaveniRef = useRef<HTMLDivElement>(null);
  const [mistoNavigace, setMistoNavigace] = useState(0);
  useEffect(() => {
    const el = navOblastRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const vyska = (e: HTMLElement | null) => e?.getBoundingClientRect().height ?? 0;
    const zmer = () => setMistoNavigace(Math.round(
      vyska(el) + (novyVzhled ? 0 : vyska(nastaveniRef.current)) - (jobiDocsRef.current ? vyska(jobiDocsRef.current) + 6 : 0),
    ));
    zmer();
    const ro = new ResizeObserver(zmer);
    ro.observe(el);
    if (jobiDocsRef.current) ro.observe(jobiDocsRef.current);
    return () => ro.disconnect();
  }, [horizontal, novyVzhled]);
  const pocetPolozek = navGroups.reduce((n, g) => n + g.length, 0);
  const hustota = novyVzhled
    ? hustotaNovehoVzhledu(mistoNavigace, pocetPolozek, navGroups.length - 1)
    : hustotaListy(mistoNavigace, pocetPolozek + 1, navGroups.length - 1);

  // Aktivní stránka (třeba otevřená zkratkou) má být v liště vidět i tam, kde se posouvá.
  useEffect(() => {
    const oblast = navOblastRef.current;
    const aktivni = oblast?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!oblast || !aktivni) return;
    const o = oblast.getBoundingClientRect();
    const a = aktivni.getBoundingClientRect();
    if (a.top < o.top) oblast.scrollTop -= o.top - a.top + 6;
    else if (a.bottom > o.bottom) oblast.scrollTop += a.bottom - o.bottom + 6;
  }, [active, hustota.radek]);

  const renderAvatar = (size: number) => (
    <>
      {avatarUrl ? (
        <img
          src={avatarUrl}
          alt=""
          style={{
            width: size,
            height: size,
            borderRadius: size * 0.4,
            objectFit: "cover",
            border: "1px solid var(--border)",
            flex: "0 0 auto",
          }}
          onError={(e) => {
            (e.target as HTMLImageElement).style.display = "none";
            const fallback = (e.target as HTMLImageElement).nextElementSibling as HTMLElement | null;
            if (fallback) fallback.style.display = "grid";
          }}
        />
      ) : null}
      <div
        aria-hidden
        style={{
          width: size,
          height: size,
          borderRadius: size * 0.4,
          background: "var(--accent)",
          color: "var(--accent-fg)",
          display: avatarUrl ? "none" : "grid",
          placeItems: "center",
          fontWeight: 700,
          fontSize: size >= 36 ? "var(--text-base)" : "var(--text-xs)",
          boxShadow: "var(--shadow-soft)",
          flex: "0 0 auto",
        }}
      >
        {(displayName || "A").charAt(0).toUpperCase()}
      </div>
    </>
  );

  const renderBadge = (count: number, compact: boolean) => {
    if (count <= 0) return null;
    return (
      <span
        style={{
          position: "absolute",
          top: compact ? -5 : -6,
          right: compact ? -2 : -6,
          minWidth: compact ? 16 : 18,
          height: compact ? 16 : 18,
          borderRadius: "var(--radius-pill)",
          background: "var(--danger-strong)",
          color: "#fff",
          fontSize: "var(--text-xs)",
          fontWeight: 700,
          lineHeight: 1,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: "0 4px",
          pointerEvents: "none",
        }}
      >
        {count > 99 ? "99+" : count}
      </span>
    );
  };

  /* Hledání a rychlý skok ⌘K / Ctrl+K – v obou vzhledech. */
  const zkratkaPalety = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘K" : "Ctrl+K";
  const prikazyPalety: Prikaz[] = [
    { klic: "akce:nova-zakazka", nazev: tr("Nová zakázka"), druh: trText("Akce") },
    ...[...navGroups.flat(), SETTINGS_ITEM].map((n): Prikaz => ({ klic: `nav:${n.key}`, nazev: trD(n.label), druh: trText("Stránka"), zkratka: shortcuts[n.key] ?? null })),
  ];
  const paleta = (
    <PaletaPrikazu
      prikazy={prikazyPalety}
      serviceId={activeServiceId}
      onVyber={(klic, dotaz) => {
        if (klic === KLIC_HLEDANI) { pozadejHledaniVZakazkach(dotaz); onNavigate("orders"); }
        else if (klic === "akce:nova-zakazka") window.dispatchEvent(new CustomEvent("jobsheet:request-new-order", { detail: {} }));
        else if (klic.startsWith("zakazka:")) window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "orders", openTicketId: klic.slice(8) } }));
        else if (klic.startsWith("zakaznik:")) window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "customers", openCustomerId: klic.slice(9) } }));
        else if (klic.startsWith("reklamace:")) window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "orders", openClaimId: klic.slice(10) } }));
        else if (klic.startsWith("nav:")) onNavigate(klic.slice(4) as NavKey);
      }}
    />
  );

  if (horizontal) {
    const tlacitkoDole: React.CSSProperties = { flexShrink: 0, width: 32, height: 32, display: "grid", placeItems: "center", border: "none", borderRadius: 8, background: "transparent", color: "var(--muted)", cursor: "pointer", padding: 0 };
    const horizontalItems: NavItem[] = [...navGroups.flat(), SETTINGS_ITEM];
    return (
      <div
        style={{
          padding: "4px 12px",
          display: "flex",
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 6,
          transition: "var(--transition-smooth)",
          width: "100%",
          height: "100%",
          overflow: "hidden",
          position: "relative",
          minWidth: 0,
        }}
      >
        {paleta}
        {/* Nav items in a row – horizontální scroll při větším počtu položek */}
        <nav aria-label={tr("Hlavní navigace")} style={{ display: "flex", flexDirection: "row", gap: 12, alignItems: "center", flex: "1 1 0", minWidth: 0, overflowX: "auto", overflowY: "hidden", scrollbarWidth: "thin", WebkitOverflowScrolling: "touch", padding: "2px 4px" }}>
          {horizontalItems.map((item) => {
            const isActive = item.key === active;
            const IconComponent = item.icon;
            const shortcut = shortcuts[item.key];
            return (
              <button
                key={item.key}
                type="button"
                data-tour={`sidebar-nav-${item.key}`}
                onClick={() => onNavigate(item.key)}
                aria-label={trD(item.label)}
                aria-current={isActive ? "page" : undefined}
                title={shortcut ? `${trD(item.label)} · ${shortcut}` : trD(item.label)}
                style={{
                  border: "none",
                  background: isActive ? "var(--accent-soft)" : "transparent",
                  color: isActive ? "var(--accent-citelny, var(--accent))" : "var(--text)",
                  padding: 6,
                  borderRadius: 10,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  cursor: "pointer",
                  outline: "none",
                  boxShadow: isActive ? "0 2px 6px var(--accent-glow)" : "none",
                  flexShrink: 0,
                  width: 36,
                  height: 36,
                }}
                onMouseEnter={(e) => { if (!isActive) e.currentTarget.style.background = "var(--panel-2)"; }}
                onMouseLeave={(e) => { if (!isActive) e.currentTarget.style.background = "transparent"; }}
              >
                <span style={{ position: "relative", display: "flex", alignItems: "center", justifyContent: "center" }}>
                  <IconComponent size={18} />
                  {renderBadge(badgeCountFor(item.key), true)}
                </span>
              </button>
            );
          })}
        </nav>

        <div style={{ width: 1, height: 20, background: "var(--border)", margin: "0 10px", flexShrink: 0 }} />

        {/* Hledání, Průvodce a Oznámení: ve svislé liště mají svá místa, menu dole je dřív nemělo. */}
        <button
          type="button"
          onClick={() => window.dispatchEvent(new CustomEvent(UDALOST_OTEVRIT_PALETU))}
          aria-label={tr("Hledat a přejít")}
          title={tr("Hledat a přejít · {zkratka}", { zkratka: zkratkaPalety })}
          style={tlacitkoDole}
        >
          <SearchIcon size={16} />
        </button>
        {onHelp && (
          <button type="button" data-tour="sidebar-help" onClick={onHelp} aria-label={tr("Průvodce a novinky")} title={helpBadge > 0 ? `${tr("Průvodce")} · ${trN(helpBadge, "{n} novinka", "{n} novinky", "{n} novinky")}` : tr("Průvodce touto stránkou")} style={tlacitkoDole}>
            <span style={{ position: "relative", display: "inline-flex" }}>
              <HelpIcon size={16} />
              {helpBadge > 0 && <span aria-hidden style={{ position: "absolute", top: -3, right: -4, width: 7, height: 7, borderRadius: 999, background: "var(--accent)" }} />}
            </span>
          </button>
        )}
        {smsEnabled && <div style={{ flexShrink: 0 }}><IphoneStatus serviceId={activeServiceId} compact /></div>}
        <ZvonekOznameni />

        {/* User avatar */}
        <div style={{ flexShrink: 0 }} ref={userMenuRef}>
          <button
            type="button"
            onClick={() => setUserMenuOpen(!userMenuOpen)}
            title={`${displayName} · ${profileSubtitle}`}
            aria-label={tr("Účet")}
            aria-haspopup="menu"
            aria-expanded={userMenuOpen}
            style={{
              border: "none",
              background: "transparent",
              cursor: "pointer",
              padding: 0,
              flexShrink: 0,
              display: "flex",
              alignItems: "center",
            }}
          >
            {renderAvatar(28)}
          </button>

          {userMenuOpen && createPortal(
            <div
              ref={userMenuDropdownRef}
              style={{
                position: "fixed",
                bottom: 58,
                right: 16,
                minWidth: 200,
                background: "var(--panel)",
                backdropFilter: "var(--blur)",
                WebkitBackdropFilter: "var(--blur)",
                border: "1px solid var(--border)",
                borderRadius: 12,
                boxShadow: "0 -4px 24px rgba(0,0,0,0.15)",
                overflow: "hidden",
                zIndex: 10000,
              }}
            >
              <div style={{ padding: "10px 14px", borderBottom: "1px solid var(--border)", fontSize: "var(--text-sm)", color: "var(--muted)", fontWeight: 600 }}>
                {displayName}
              </div>

              {showServiceDropdown && (
                <div style={{ borderBottom: "1px solid var(--border)" }}>
                  <div style={{ padding: "6px 14px", fontSize: "var(--text-xs)", color: "var(--muted)", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.5px" }}>
                    {tr("Servis")}
                  </div>
                  {services.length === 0 ? (
                    <div style={{ padding: "6px 14px", color: "var(--muted)", fontSize: "var(--text-sm)" }}>{tr("Zatím žádné servisy")}</div>
                  ) : (
                    services.map((service) => (
                      <MenuItem
                        layout="row"
                        selected={service.service_id === activeServiceId}
                        key={service.service_id}
                        /* Aby šlo v testech trefit konkrétní servis: názvy se
                           v seznamu opakují a e2e servis nesmí nikdy skončit
                           přepnutý omylem do ostrého. */
                        data-servis={service.service_id}
                        onClick={(e) => {
                          e.stopPropagation();
                          setActiveServiceId(service.service_id);
                          setUserMenuOpen(false);
                        }}
                      >
                        <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis" }}>{service.service_name}</span>
                        {service.service_id === activeServiceId && <span style={{ fontSize: "var(--text-sm)" }}>✓</span>}
                      </MenuItem>
                    ))
                  )}
                  <MenuItem
                    layout="row"
                    onClick={(e) => {
                      e.stopPropagation();
                      setUserMenuOpen(false);
                      otevriZalozeniServisu();
                    }}
                  >
                    <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis" }}>{tr("+ Nový servis")}</span>
                  </MenuItem>
                </div>
              )}

              <MenuItem
                size="md"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setUserMenuOpen(false);
                  onSignOut().catch((error) => {
                    console.error("[Sidebar] Error signing out:", error);
                  });
                }}
              >
                {tr("Odhlásit se")}
              </MenuItem>
            </div>,
            document.body
          )}
        </div>
      </div>
    );
  }

  /* Jedna položka svislé lišty – používá ji hlavní seznam i Nastavení dole. */
  const renderNavButton = (item: NavItem) => {
    const isActive = item.key === active;
    const IconComponent = item.icon;
    const iconSize = expanded ? 20 : 16;
    const shortcut = shortcuts[item.key];
    /* Ve sbalené liště je container na hraně použitelné šířky
       (36px na 28px ikonu) – pro vnější glow tam není žádné místo,
       žádné odsazení by ho neschovalo. Tam se proto použije prstenec
       uvnitř vlastní hranice tlačítka, který nikdy nepotřebuje
       přesahovat ven, a tedy ho nemá co oříznout. */
    const glow = expanded ? "0 4px 16px var(--accent-glow)" : "inset 0 0 0 1.5px var(--accent-glow)";

    return (
      <button
        key={item.key}
        type="button"
        data-tour={`sidebar-nav-${item.key}`}
        className="app-lista__polozka"
        data-rozbaleno={expanded ? "" : undefined}
        onClick={() => onNavigate(item.key)}
        aria-label={trD(item.label)}
        aria-current={isActive ? "page" : undefined}
        title={expanded ? undefined : shortcut ? `${trD(item.label)} · ${shortcut}` : trD(item.label)}
        style={{
          position: "relative",
          width: "100%",
          border: "none",
          background: isActive ? "var(--accent-soft)" : "transparent",
          color: isActive ? "var(--accent-citelny, var(--accent))" : "var(--text)",
          padding: expanded ? `${(hustota.radek - hustota.ikona) / 2}px 12px` : `${Math.min(12, Math.max(3, (hustota.radek - 28) / 2))}px 4px`,
          borderRadius: 16,
          display: "flex",
          alignItems: "center",
          justifyContent: expanded ? "flex-start" : "center",
          gap: expanded ? 12 : 0,
          transition: "all 250ms cubic-bezier(0.4, 0, 0.2, 1)",
          cursor: "pointer",
          textAlign: "left",
          outline: "none",
          boxShadow: isActive ? glow : "none",
          minWidth: 0,
          overflow: "hidden",
        }}
        onMouseEnter={(e) => {
          if (!isActive) {
            e.currentTarget.style.background = "var(--panel-2)";
            e.currentTarget.style.boxShadow = glow;
          }
        }}
        onMouseLeave={(e) => {
          if (!isActive) {
            e.currentTarget.style.background = "transparent";
            e.currentTarget.style.boxShadow = "none";
          }
        }}
      >
        {/* Proužek na vnitřní hraně – aktivní položka je vidět i s nevýrazným akcentem. */}
        {isActive && (
          <span
            aria-hidden
            style={{
              position: "absolute",
              top: "22%",
              bottom: "22%",
              ...(side === "right" ? { right: 0 } : { left: 0 }),
              width: "var(--sidebar-active-bar)",
              borderRadius: "var(--radius-pill)",
              background: "var(--accent)",
            }}
          />
        )}
        <span style={{ position: "relative", display: "flex", flexShrink: 0 }}>
          <IconBox size={expanded ? hustota.ikona : Math.min(28, hustota.ikona)}>
            <IconComponent size={iconSize} />
          </IconBox>
          {renderBadge(badgeCountFor(item.key), !expanded)}
        </span>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "var(--space-2)",
            flex: expanded ? 1 : 0,
            minWidth: 0,
            opacity: expanded ? 1 : 0,
            width: expanded ? "auto" : 0,
            maxWidth: expanded ? "100%" : 0,
            transition: "opacity 200ms cubic-bezier(0.4, 0, 0.2, 1), width 250ms cubic-bezier(0.4, 0, 0.2, 1), max-width 250ms cubic-bezier(0.4, 0, 0.2, 1)",
            transitionDelay: expanded ? "50ms" : "0ms",
            overflow: "hidden",
            pointerEvents: expanded ? "auto" : "none",
          }}
        >
          <span className="app-lista__popis" style={{ fontWeight: 600, fontSize: "var(--text-base)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", color: isActive ? "var(--accent-citelny, var(--accent))" : "var(--text)" }}>
            {trD(item.label)}
          </span>
          {shortcut && (
            <kbd
              aria-hidden
              className="app-lista__zkratka"
              style={{
                flexShrink: 0,
                fontSize: "var(--text-xs)",
                fontWeight: 500,
                lineHeight: 1.4,
                color: "var(--muted)",
                background: "var(--panel-2)",
                border: "1px solid var(--border)",
                borderRadius: "var(--radius-2xs)",
                padding: "1px 5px",
                whiteSpace: "nowrap",
              }}
            >
              {/* „⌘2“ místo „⌘+2“: delší zkratka ukrajovala z názvu („Statist…“). */}
              {shortcut.replace(/⌘\+/g, "⌘")}
            </kbd>
          )}
        </div>
      </button>
    );
  };

  /* Přepínač servisu a pobočky. Ve starém vzhledu dole pod účtem, v novém
     nahoře pod značkou – „kde jsem“ patří k sobě a na jedno místo. */
  const prepinace = (
    <>
        {/* Výběr servisu – jen rozbalené; ve sbalené liště nese název servisu tooltip účtu. */}
        {expanded && ukazPrepinacServisu && (
          <div ref={serviceMenuRef} data-prepinac-servisu style={{ position: "relative", padding: "0 4px" }}>
            <button
              ref={serviceMenuButtonRef}
              type="button"
              aria-haspopup="listbox"
              aria-expanded={serviceMenuOpen}
              aria-label={tr("Servis: {nazev}", { nazev: serviceName })}
              onClick={(e) => {
                e.stopPropagation();
                e.preventDefault();
                if (serviceMenuButtonRef.current) {
                  const rect = serviceMenuButtonRef.current.getBoundingClientRect();
                  setServiceMenuPosition(computeServiceDropdownPosition(rect));
                }
                setServiceMenuOpen((prev) => !prev);
              }}
              style={{
                background: "var(--panel-2)",
                border: "1px solid var(--border)",
                color: "var(--text)",
                fontSize: "var(--text-sm)",
                fontWeight: 600,
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
                cursor: "pointer",
                padding: "6px 10px",
                borderRadius: "var(--radius-xs)",
                display: "flex",
                alignItems: "center",
                gap: "var(--space-2)",
                width: "100%",
                textAlign: "left",
                transition: "background 0.2s",
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.background = "var(--accent-soft)";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = "var(--panel-2)";
              }}
            >
              <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis" }}>{serviceName}</span>
              <span style={{ color: "var(--muted)", display: "flex", flexShrink: 0 }}><ChevronDownIcon size={14} /></span>
            </button>
            {serviceMenuOpen && serviceMenuPosition && createPortal(
              <div
                ref={serviceMenuDropdownRef}
                role="listbox"
                style={{
                  position: "fixed",
                  ...(serviceMenuPosition.anchor === "top"
                    ? { top: serviceMenuPosition.top }
                    : { bottom: serviceMenuPosition.bottom }),
                  left: serviceMenuPosition.left,
                  background: "var(--panel)",
                  border: "1px solid var(--border)",
                  borderRadius: "var(--radius-md)",
                  boxShadow: "var(--shadow)",
                  zIndex: 10000,
                  minWidth: 200,
                  maxWidth: 300,
                  maxHeight: serviceMenuPosition.maxHeight,
                  overflowX: "hidden",
                  overflowY: "auto",
                  pointerEvents: "auto",
                }}
                onClick={(e) => {
                  e.stopPropagation();
                }}
              >
                {services.length === 0 ? (
                  <div style={{ padding: "12px 12px", color: "var(--muted)", fontSize: "var(--text-sm)" }}>
                    {tr("Zatím žádné servisy")}
                  </div>
                ) : (
                  services.map((service) => (
                    <MenuItem
                      layout="row"
                      selected={service.service_id === activeServiceId}
                      key={service.service_id}
                      data-servis={service.service_id}
                      onClick={(e) => {
                        e.stopPropagation();
                        e.preventDefault();
                        setActiveServiceId(service.service_id);
                        setServiceMenuOpen(false);
                        setServiceMenuPosition(null);
                      }}
                    >
                      <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis" }}>
                        {service.service_name}
                      </span>
                      {service.service_id === activeServiceId && (
                        <span style={{ fontSize: "var(--text-sm)" }}>✓</span>
                      )}
                    </MenuItem>
                  ))
                )}
                <MenuItem
                  layout="row"
                  onClick={(e) => {
                    e.stopPropagation();
                    e.preventDefault();
                    setServiceMenuOpen(false);
                    setServiceMenuPosition(null);
                    otevriZalozeniServisu();
                  }}
                >
                  <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis" }}>{tr("+ Nový servis")}</span>
                </MenuItem>
              </div>,
              document.body
            )}
          </div>
        )}

        {/* Výběr pobočky – jen když jich servis má víc. „Všechny“ = bez filtru. */}
        {expanded && branchCtx.isMulti && (
          <div ref={branchMenuRef} style={{ position: "relative", padding: "0 4px" }}>
            <button
              ref={branchMenuButtonRef}
              type="button"
              aria-haspopup="listbox"
              aria-expanded={branchMenuOpen}
              aria-label={tr("Pobočka: {nazev}", { nazev: activeBranchName ?? "" })}
              title={tr("Pobočka – filtr zakázek, kalendáře, skladu a statistik")}
              onClick={(e) => {
                e.stopPropagation();
                e.preventDefault();
                if (branchMenuButtonRef.current) {
                  setBranchMenuPosition(computeServiceDropdownPosition(branchMenuButtonRef.current.getBoundingClientRect()));
                }
                setBranchMenuOpen((prev) => !prev);
              }}
              style={{
                background: branchCtx.activeBranch ? "var(--accent-soft)" : "var(--panel-2)",
                border: "1px solid var(--border)",
                color: branchCtx.activeBranch ? "var(--accent-citelny, var(--accent))" : "var(--text)",
                fontSize: "var(--text-xs)",
                fontWeight: 600,
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
                cursor: "pointer",
                padding: "5px 10px",
                borderRadius: "var(--radius-xs)",
                display: "flex",
                alignItems: "center",
                gap: "var(--space-2)",
                width: "100%",
                textAlign: "left",
                transition: "background 0.2s",
              }}
            >
              <span aria-hidden style={{ display: "flex", flexShrink: 0 }}>
                <svg width={12} height={12} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 10c0 7-9 13-9 13S3 17 3 10a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>
              </span>
              <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis" }}>{activeBranchName}</span>
              <span style={{ color: "var(--muted)", display: "flex", flexShrink: 0 }}><ChevronDownIcon size={12} /></span>
            </button>
            {branchMenuOpen && branchMenuPosition && createPortal(
              <div
                ref={branchMenuDropdownRef}
                role="listbox"
                style={{
                  position: "fixed",
                  ...(branchMenuPosition.anchor === "top" ? { top: branchMenuPosition.top } : { bottom: branchMenuPosition.bottom }),
                  left: branchMenuPosition.left,
                  background: "var(--panel)",
                  border: "1px solid var(--border)",
                  borderRadius: "var(--radius-md)",
                  boxShadow: "var(--shadow)",
                  zIndex: 10000,
                  minWidth: 200,
                  maxWidth: 300,
                  maxHeight: branchMenuPosition.maxHeight,
                  overflowX: "hidden",
                  overflowY: "auto",
                  pointerEvents: "auto",
                }}
                onClick={(e) => e.stopPropagation()}
              >
                {[{ id: null as string | null, name: tr("Všechny pobočky") }, ...branchCtx.branches.map((b) => ({ id: b.id as string | null, name: b.name }))].map((opt) => (
                  <MenuItem
                    layout="row"
                    selected={opt.id === branchCtx.activeBranchId}
                    key={opt.id ?? "all"}
                    onClick={(e) => {
                      e.stopPropagation();
                      e.preventDefault();
                      branchCtx.setActiveBranchId(opt.id);
                      setBranchMenuOpen(false);
                      setBranchMenuPosition(null);
                    }}
                  >
                    <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis" }}>{opt.name}</span>
                    {opt.id === branchCtx.activeBranchId && <span style={{ fontSize: "var(--text-sm)" }}>✓</span>}
                  </MenuItem>
                ))}
              </div>,
              document.body
            )}
          </div>
        )}
    </>
  );

  return (
    <div
      className="app-lista__telo"
      style={{
        padding: "var(--pad-16)",
        display: "flex",
        flexDirection: "column",
        gap: "var(--space-3)",
        transition: "var(--transition-smooth)",
        height: "100%",
        minHeight: 0,
        overflow: "hidden",
      }}
    >
      {/* Hlavička: značka + připnutí. Přepínač stačí v rozbaleném stavu –
          ve sbaleném se lišta rozbalí dřív, než by se dal stisknout. */}
      <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)", flexShrink: 0 }}>
        {/* Brand – pozadí = barva pozadí aktuálně zvoleného loga Jobi */}
        <div style={{
          flex: 1,
          minWidth: 0,
          display: "flex",
          alignItems: "center",
          gap: expanded ? 12 : 0,
          padding: expanded ? "8px 12px" : "8px",
          borderRadius: expanded ? 16 : 14,
          justifyContent: expanded ? "flex-start" : "center",
          background: logoBackground,
          transition: "all 250ms cubic-bezier(0.4, 0, 0.2, 1)",
          boxShadow: "0 4px 16px rgba(0,0,0,0.12)",
          minHeight: expanded ? "auto" : 40,
          position: "relative",
          overflow: "visible",
        }} className="app-lista__znacka">
          {/* Expanded content */}
          <div
            style={{
              minWidth: 0,
              opacity: expanded ? 1 : 0,
              width: expanded ? "auto" : 0,
              maxWidth: expanded ? "100%" : 0,
              transition: "opacity 200ms cubic-bezier(0.4, 0, 0.2, 1), width 250ms cubic-bezier(0.4, 0, 0.2, 1), max-width 250ms cubic-bezier(0.4, 0, 0.2, 1)",
              transitionDelay: expanded ? "50ms" : "0ms",
              display: expanded ? "flex" : "none",
              flexDirection: "column",
              gap: 2,
              flex: expanded ? 1 : 0,
              overflow: "visible",
              pointerEvents: expanded ? "auto" : "none",
            }}
          >
            <div style={{
              display: "flex",
              alignItems: "center",
              gap: expanded ? 10 : 0,
              minWidth: 0,
              flex: 1,
            }}>
              {pngLoadFailed ? (
                <AppLogo size={expanded ? 28 : 24} colors={logoColors} style={{ flexShrink: 0 }} />
              ) : (
                <img
                  src={logoPngUrl}
                  alt=""
                  onError={() => setPngLoadFailed(true)}
                  style={{
                    width: expanded ? 28 : 24,
                    height: expanded ? 28 : 24,
                    objectFit: "contain",
                    flexShrink: 0,
                  }}
                />
              )}
              {expanded && (
                <span style={{
                  fontWeight: 800,
                  lineHeight: 1.2,
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  color: isLogoBgLight ? "#111827" : "white",
                  fontSize: "var(--text-xl)",
                  letterSpacing: "-0.02em",
                  textShadow: isLogoBgLight ? "none" : "0 2px 8px rgba(0,0,0,0.1)",
                }}>
                  {/* bez-prekladu: název */ "jobi"}
                </span>
              )}
            </div>
          </div>

          {/* Collapsed content */}
          <div style={{
            position: expanded ? "absolute" : "static",
            opacity: expanded ? 0 : 1,
            width: expanded ? 0 : "100%",
            transition: "opacity 200ms cubic-bezier(0.4, 0, 0.2, 1), width 250ms cubic-bezier(0.4, 0, 0.2, 1)",
            transitionDelay: expanded ? "0ms" : "50ms",
            display: expanded ? "none" : "flex",
            alignItems: "center",
            justifyContent: "center",
            pointerEvents: expanded ? "none" : "auto",
            left: 0,
            right: 0,
          }}>
            {pngLoadFailed ? (
              <AppLogo size={24} colors={logoColors} />
            ) : (
              <img
                src={logoPngUrl}
                alt=""
                onError={() => setPngLoadFailed(true)}
                style={{ width: 24, height: 24, objectFit: "contain" }}
              />
            )}
          </div>
        </div>

        {/* Původní vzhled: hledání je malé tlačítko v záhlaví lišty, ať se položky
            navigace neposunou. Nový vzhled má pro něj vlastní řádek níž. */}
        {expanded && !novyVzhled && (
          <button
            type="button"
            data-hledat-v-liste=""
            onClick={() => window.dispatchEvent(new CustomEvent(UDALOST_OTEVRIT_PALETU))}
            aria-label={tr("Hledat nebo skočit")}
            title={tr("Hledat nebo skočit · {zkratka}", { zkratka: zkratkaPalety })}
            style={{
              width: 32,
              height: 32,
              flexShrink: 0,
              border: "1px solid var(--border)",
              borderRadius: "var(--radius-xs)",
              background: "var(--panel-2)",
              color: "var(--muted)",
              display: "grid",
              placeItems: "center",
              cursor: "pointer",
              transition: "background 0.2s, color 0.2s",
            }}
            onMouseEnter={(e) => { e.currentTarget.style.color = "var(--accent)"; }}
            onMouseLeave={(e) => { e.currentTarget.style.color = "var(--muted)"; }}
          >
            <SearchIcon size={16} />
          </button>
        )}
        {expanded && onTogglePin && (
          <button
            type="button"
            onClick={onTogglePin}
            aria-label={pinned ? tr("Odepnout lištu") : tr("Připnout lištu")}
            aria-pressed={pinned}
            title={pinned ? tr("Odepnout lištu – rozbalí se jen po najetí myší") : tr("Připnout lištu – zůstane rozbalená")}
            style={{
              width: 32,
              height: 32,
              flexShrink: 0,
              border: "1px solid var(--border)",
              borderRadius: "var(--radius-xs)",
              background: pinned ? "var(--accent-soft)" : "var(--panel-2)",
              color: pinned ? "var(--accent-citelny, var(--accent))" : "var(--muted)",
              display: "grid",
              placeItems: "center",
              cursor: "pointer",
              transition: "background 0.2s, color 0.2s",
            }}
            onMouseEnter={(e) => { e.currentTarget.style.color = "var(--accent)"; }}
            onMouseLeave={(e) => { e.currentTarget.style.color = pinned ? "var(--accent)" : "var(--muted)"; }}
          >
            <PinIcon size={16} pinned={pinned} />
          </button>
        )}
      </div>

      {novyVzhled && (
        <div className="app-lista__kde" style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)", flexShrink: 0 }}>
          {/* Hledání je první: po rozbalení lišty se pod ním objeví přepínače,
              ale samo se nepohne – klik ze sbalené lišty tak neskončí vedle. */}
          <button
            type="button"
            className="app-lista__hledat"
            data-rozbaleno={expanded ? "" : undefined}
            aria-label={tr("Hledat nebo skočit")}
            title={expanded ? undefined : tr("Hledat nebo skočit · {zkratka}", { zkratka: zkratkaPalety })}
            onClick={() => window.dispatchEvent(new CustomEvent(UDALOST_OTEVRIT_PALETU))}
          >
            <SearchIcon size={16} />
            {expanded && <span>{tr("Hledat…")}</span>}
            {expanded && <kbd aria-hidden>{zkratkaPalety}</kbd>}
          </button>
          {prepinace}
        </div>
      )}
      {paleta}

      <div style={{ height: 1, background: "var(--border)", margin: "2px 0", flexShrink: 0 }} />

      {/* Nav – scroll when many items.
          Aktivní/najetá položka má poloprůhledný glow (box-shadow), který
          záměrně přesahuje mimo obdélník tlačítka. Element se svislým
          posouváním ale nejde nastavit tak, aby vodorovně nestínoval –
          overflow-x se podle specifikace CSS vždy odvodí od overflow-y
          (visible zůstane jen když jsou visible obě osy), takže container
          ořízne i to, co má zůstat vidět mimo řádek. Bez odsazení tak
          glow mizel přesně na hraně tlačítka. Odsazení se přidává, jen
          když je lišta rozbalená – ve sbalené je container na hraně
          použitelné šířky (36px na 28px ikonu) a odsazení by ikony
          zmáčklo. */}
      <div ref={navOblastRef} style={{ flex: "1 1 0", minHeight: 0, overflowY: "auto", overflowX: "hidden", scrollbarWidth: "thin", WebkitOverflowScrolling: "touch", padding: expanded ? "6px 10px" : 0 }}>
        <nav aria-label={tr("Hlavní navigace")} style={{ display: "flex", flexDirection: "column", gap: hustota.mezera, ["--radek-listy" as string]: `${hustota.radek}px` }}>
          {navGroups.map((group, gi) => (
            <React.Fragment key={gi}>
              {gi > 0 && (
                <div
                  role="separator"
                  style={{ height: 1, background: "var(--border)", margin: expanded ? "4px 8px" : "4px 6px", flexShrink: 0 }}
                />
              )}
              {group.map(renderNavButton)}
            </React.Fragment>
          ))}
        </nav>

        {/* JobiDocs je desktopový doplněk – ve webu se tiskne přímo z prohlížeče. */}
        {isDesktop() && (
          <div ref={jobiDocsRef} style={{ marginTop: 6, flexShrink: 0 }}>
            <JobiDocsStatus onFirstConnect={onJobiDocsFirstConnect} compact={!expanded} />
          </div>
        )}
      </div>

      {/* Mimo rolovací část: v nízkém okně by varování zmizelo pod okrajem. */}
      {smsEnabled && (
        <div style={{ flexShrink: 0, padding: expanded ? "0 10px" : 0 }}>
          <IphoneStatus serviceId={activeServiceId} compact={!expanded} />
        </div>
      )}

      {/* Spodní blok: Nastavení, účet, přepínač servisu – jedna sekce s horní linkou. */}
      <div
        style={{
          flexShrink: 0,
          borderTop: "1px solid var(--border)",
          paddingTop: "var(--space-2)",
          display: "flex",
          flexDirection: "column",
          gap: "var(--space-1)",
        }}
      >
        {/* Průvodce a novinky: otazník nad Nastavením, s odznakem neprošlých novinek.
            Křížek vedle (v rozbalené liště) novinky zavře bez procházení průvodců. */}
        {/* Nový vzhled má pro Oznámení vlastní řádek. Původní vzhled dostal jen malý
            zvonek v řádku Průvodce, ať se navigace nad ním neposune ani o řádek. */}
        {(novyVzhled || !onHelp) && <PolozkaOznameni expanded={expanded} />}
        {onHelp && (
          <div style={{ position: "relative" }}>
          <button
            type="button"
            data-tour="sidebar-help"
            className="app-lista__polozka app-lista__polozka--pruvodce"
            data-rozbaleno={expanded ? "" : undefined}
            onClick={onHelp}
            aria-label={tr("Průvodce a novinky")}
            title={expanded ? undefined : helpBadge > 0 ? `${tr("Průvodce")} · ${trN(helpBadge, "{n} novinka", "{n} novinky", "{n} novinky")}` : tr("Průvodce touto stránkou")}
            style={{
              position: "relative",
              width: "100%",
              border: "none",
              background: "transparent",
              color: "var(--text)",
              padding: expanded ? "10px 12px" : "12px 4px",
              borderRadius: 16,
              display: "flex",
              alignItems: "center",
              justifyContent: expanded ? "flex-start" : "center",
              gap: expanded ? 12 : 0,
              cursor: "pointer",
              textAlign: "left",
              outline: "none",
              minWidth: 0,
              fontFamily: "inherit",
            }}
            onMouseEnter={(e) => { e.currentTarget.style.background = "var(--panel-2)"; }}
            onMouseLeave={(e) => { e.currentTarget.style.background = "transparent"; }}
          >
            <span style={{ position: "relative", display: "inline-flex", flexShrink: 0 }}>
              <HelpIcon size={expanded ? 20 : 16} />
              {helpBadge > 0 && (
                <span aria-hidden style={{ position: "absolute", top: -4, right: -6, minWidth: 14, height: 14, padding: "0 3px", borderRadius: 999, background: "var(--accent)", color: "var(--accent-fg)", fontSize: 9, fontWeight: 800, display: "grid", placeItems: "center", lineHeight: 1 }}>
                  {helpBadge > 9 ? "9+" : helpBadge}
                </span>
              )}
            </span>
            {expanded && (
              <span style={{ fontSize: 14, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", paddingRight: (helpBadge > 0 && onZavritNovinky ? 28 : 0) + (novyVzhled ? 0 : 30) }}>
                {tr("Průvodce")}{helpBadge > 0 ? ` · ${trN(helpBadge, "{n} novinka", "{n} novinky", "{n} novinky")}` : ""}
              </span>
            )}
          </button>
          {expanded && !novyVzhled && <ZvonekOznameni vpravo={helpBadge > 0 && onZavritNovinky ? 34 : 6} />}
          {expanded && helpBadge > 0 && onZavritNovinky && (
            <button
              type="button"
              aria-label={tr("Zavřít novinky")}
              title={tr("Zavřít novinky – průvodci zůstanou v Nápovědě")}
              onClick={(e) => {
                e.stopPropagation();
                onZavritNovinky();
              }}
              style={{
                position: "absolute",
                right: 6,
                top: "50%",
                transform: "translateY(-50%)",
                width: 26,
                height: 26,
                display: "grid",
                placeItems: "center",
                border: "none",
                borderRadius: 8,
                background: "transparent",
                color: "var(--muted)",
                fontSize: 17,
                lineHeight: 1,
                cursor: "pointer",
                fontFamily: "inherit",
              }}
              onMouseEnter={(e) => { e.currentTarget.style.background = "var(--panel-2)"; e.currentTarget.style.color = "var(--text)"; }}
              onMouseLeave={(e) => { e.currentTarget.style.background = "transparent"; e.currentTarget.style.color = "var(--muted)"; }}
            >
              ×
            </button>
          )}
          </div>
        )}
        <div ref={nastaveniRef} style={{ display: "flex", flexDirection: "column" }}>{renderNavButton(SETTINGS_ITEM)}</div>

        {/* Účet */}
        <div ref={userMenuRef} style={{ position: "relative" }}>
          <button
            type="button"
            onClick={() => setUserMenuOpen(!userMenuOpen)}
            aria-label={tr("Účet")}
            aria-haspopup="menu"
            aria-expanded={userMenuOpen}
            title={expanded ? undefined : `${displayName} · ${profileSubtitle}`}
            style={{
              width: "100%",
              display: "flex",
              alignItems: "center",
              justifyContent: expanded ? "flex-start" : "center",
              gap: expanded ? 12 : 0,
              border: "none",
              background: userMenuOpen ? "var(--panel-2)" : "transparent",
              cursor: "pointer",
              padding: expanded ? "8px 12px" : "8px 4px",
              borderRadius: 16,
              minWidth: 0,
              overflow: "hidden",
              transition: "background 0.2s",
              textAlign: "left",
            }}
            onMouseEnter={(e) => { e.currentTarget.style.background = "var(--panel-2)"; }}
            onMouseLeave={(e) => { e.currentTarget.style.background = userMenuOpen ? "var(--panel-2)" : "transparent"; }}
          >
            {renderAvatar(expanded ? 36 : 28)}
            {expanded && (
              <div style={{ minWidth: 0, flex: 1 }}>
                <div
                  style={{
                    fontWeight: 700,
                    fontSize: "var(--text-base)",
                    lineHeight: 1.3,
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    color: "var(--text)",
                  }}
                >
                  {displayName}
                </div>
                <div
                  style={{
                    color: "var(--muted)",
                    fontSize: "var(--text-sm)",
                    marginTop: 2,
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                  }}
                >
                  {profileSubtitle}
                </div>
              </div>
            )}
          </button>

          {userMenuOpen && (
            <div
              ref={userMenuDropdownRef}
              role="menu"
              style={{
                position: "absolute",
                bottom: "100%",
                left: 0,
                marginBottom: 6,
                width: "100%",
                minWidth: 180,
                background: "var(--panel)",
                backdropFilter: "var(--blur)",
                WebkitBackdropFilter: "var(--blur)",
                border: "1px solid var(--border)",
                borderRadius: 12,
                boxShadow: "var(--shadow-soft)",
                overflow: "hidden",
                zIndex: 1000,
              }}
            >
              <div style={{ padding: "8px 12px", borderBottom: "1px solid var(--border)", fontSize: "var(--text-sm)", color: "var(--muted)", fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                {userEmail || displayName}
              </div>
              {/* Sdílený počítač: přepnutí na kolegu PINem a zámek obrazovky (viz PrepinacUctu). */}
              <MenuItem
                size="md"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setUserMenuOpen(false);
                  window.dispatchEvent(new CustomEvent("jobi:prepnout-ucet"));
                }}
              >
                {tr("Přepnout účet…")}
              </MenuItem>
              <MenuItem
                size="md"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setUserMenuOpen(false);
                  window.dispatchEvent(new CustomEvent("jobi:zamknout"));
                }}
              >
                {tr("Zamknout obrazovku")}
              </MenuItem>
              <MenuItem
                size="md"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  devLog("[Sidebar] Sign out button clicked");

                  // Close menu immediately
                  setUserMenuOpen(false);

                  // Call signOut asynchronously
                  onSignOut()
                    .then(() => {
                      devLog("[Sidebar] Sign out completed successfully");
                    })
                    .catch((error) => {
                      console.error("[Sidebar] Error signing out:", error);
                    });
                }}
              >
                {tr("Odhlásit se")}
              </MenuItem>
            </div>
          )}
        </div>

        {!novyVzhled && prepinace}
      </div>
    </div>
  );
}
