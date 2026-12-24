/**
 * Ikony aplikace.
 *
 * Vzniklo po auditu UI (jobi-interni:docs/AUDIT_UI_2026-09.md), který našel emoji použitá
 * jako ikony rozhraní. Emoji vykresluje každý systém po svém – na Windows
 * vypadají jinak než na macOS, jsou barevná tam, kde má být jednobarevná
 * ikona, a nedají se obarvit podle motivu. Po vydání Windows verze to
 * přestalo být kosmetikou.
 *
 * Styl odpovídá ikonám v Sidebaru: viewBox 24×24, stroke currentColor,
 * strokeWidth 2, zaoblené konce. `currentColor` znamená, že se ikona
 * obarví podle textu kolem, tedy i podle zvoleného motivu.
 */

type IconProps = { size?: number; color?: string };

function Svg({ size = 16, color = "currentColor", children }: IconProps & { children: React.ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      // V těsném řádku se má zkrátit text, ne zmizet ikona.
      style={{ flexShrink: 0 }}
    >
      {children}
    </svg>
  );
}

export function UserIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </Svg>
  );
}

export function DeviceIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <rect x="5" y="2" width="14" height="20" rx="2" ry="2" />
      <path d="M12 18h.01" />
    </Svg>
  );
}

export function WrenchIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
    </Svg>
  );
}

export function ClockIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <circle cx="12" cy="12" r="10" />
      <polyline points="12 6 12 12 16 14" />
    </Svg>
  );
}

/** Stav zakázky – nahrazuje 📊 */
export function StatusIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <line x1="18" y1="20" x2="18" y2="10" />
      <line x1="12" y1="20" x2="12" y2="4" />
      <line x1="6" y1="20" x2="6" y2="14" />
    </Svg>
  );
}

/** Diagnostika – nahrazuje 🔍 */
export function SearchIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <circle cx="11" cy="11" r="8" />
      <line x1="21" y1="21" x2="16.65" y2="16.65" />
    </Svg>
  );
}

/** Interní komentáře – nahrazuje 💬 */
export function ChatIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
    </Svg>
  );
}

/** Tisk – nahrazuje 🖨️ (dosud to byl emoji span, ne ikona) */
export function PrintIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <polyline points="6 9 6 2 18 2 18 9" />
      <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
      <rect x="6" y="14" width="12" height="8" />
    </Svg>
  );
}

/** Dokument – nahrazuje 📄 a 📋 */
export function DocumentIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <polyline points="14 2 14 8 20 8" />
      <line x1="16" y1="13" x2="8" y2="13" />
      <line x1="16" y1="17" x2="8" y2="17" />
    </Svg>
  );
}

/** Peníze – nahrazuje 💰 a 💸 */
export function CoinsIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <circle cx="8" cy="8" r="6" />
      <path d="M18.09 10.37A6 6 0 1 1 10.34 18" />
      <path d="M7 6h1v4" />
      <path d="M16.71 13.88l.7.71-2.82 2.82" />
    </Svg>
  );
}

/** Růst / zisk – nahrazuje 📈 */
export function TrendIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <polyline points="23 6 13.5 15.5 8.5 10.5 1 18" />
      <polyline points="17 6 23 6 23 12" />
    </Svg>
  );
}

/** Ostatní / bonus – nahrazuje 🎁 */
export function GiftIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <polyline points="20 12 20 22 4 22 4 12" />
      <rect x="2" y="7" width="20" height="5" />
      <line x1="12" y1="22" x2="12" y2="7" />
      <path d="M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z" />
      <path d="M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z" />
    </Svg>
  );
}

export function DragIcon({ size = 16, color = "currentColor" }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      {[6, 12, 18].map((y) =>
        [9, 15].map((x) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.5" fill={color} />)
      )}
    </svg>
  );
}

/* --- Doplněno při dokončení migrace emoji → ikony (jobi-interni:docs/AUDIT_UI_2026-09.md, 7.2). --- */

/** Telefon – nahrazuje 📞 */
export function PhoneIcon(p: IconProps) {
  return <Svg {...p}><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7A2 2 0 0 1 22 16.9z" /></Svg>;
}
/** Adresa / místo – nahrazuje 📍 */
export function PinIcon(p: IconProps) {
  return <Svg {...p}><path d="M21 10c0 7-9 13-9 13S3 17 3 10a9 9 0 0 1 18 0z" /><circle cx="12" cy="10" r="3" /></Svg>;
}
/** Číslo / IČO – nahrazuje 🔢 */
export function HashIcon(p: IconProps) {
  return <Svg {...p}><path d="M4 9h16M4 15h16M10 3L8 21M16 3l-2 18" /></Svg>;
}
/** Poznámka – nahrazuje 📝 */
export function NoteIcon(p: IconProps) {
  return <Svg {...p}><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" /></Svg>;
}
/** Fotografie – nahrazuje 📷 */
export function CameraIcon(p: IconProps) {
  return <Svg {...p}><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" /><circle cx="12" cy="13" r="4" /></Svg>;
}
/** Převzetí (dovnitř) – nahrazuje 📥 */
export function InboxIcon(p: IconProps) {
  return <Svg {...p}><path d="M22 12h-6l-2 3h-4l-2-3H2" /><path d="M5.5 5.1L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.5-6.9A2 2 0 0 0 16.8 4H7.2a2 2 0 0 0-1.7 1.1z" /></Svg>;
}
/** Předání (ven) – nahrazuje 📤 */
export function OutboxIcon(p: IconProps) {
  return <Svg {...p}><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><path d="M17 8l-5-5-5 5M12 3v12" /></Svg>;
}
/** Externí odkaz / vazba – nahrazuje 🔗 */
export function LinkIcon(p: IconProps) {
  return <Svg {...p}><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7" /><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" /></Svg>;
}
/** Varování – nahrazuje ⚠️ */
export function WarningIcon(p: IconProps) {
  return <Svg {...p}><path d="M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" /><path d="M12 9v4M12 17h.01" /></Svg>;
}
/** Složka / kategorie – nahrazuje 📂 */
export function FolderIcon(p: IconProps) {
  return <Svg {...p}><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" /></Svg>;
}
/** Produkt / sklad – nahrazuje 📦 (stejná kresba jako v Sidebaru) */
export function BoxIcon(p: IconProps) {
  return <Svg {...p}><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" /><path d="M3.27 6.96L12 12.01l8.73-5.05M12 22.08V12" /></Svg>;
}
/** Aktivní stav – nahrazuje ⚡ */
export function BoltIcon(p: IconProps) {
  return <Svg {...p}><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z" /></Svg>;
}
/** Hotovo / finální – nahrazuje textové ✓ vedle stavu */
export function CheckIcon(p: IconProps) {
  return <Svg {...p}><path d="M20 6L9 17l-5-5" /></Svg>;
}
/** Export / stažení – nahrazuje 💾 */
export function DownloadIcon(p: IconProps) {
  return <Svg {...p}><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3" /></Svg>;
}
/** Úprava – dosud inline SVG v hlavičce detailu */
export function EditIcon(p: IconProps) {
  return <Svg {...p}><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" /><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" /></Svg>;
}
/** Smazání – dosud inline SVG v hlavičce detailu */
export function TrashIcon(p: IconProps) {
  return <Svg {...p}><path d="M3 6h18" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /></Svg>;
}
/** Uložení – dosud inline SVG v hlavičce detailu */
export function SaveIcon(p: IconProps) {
  return <Svg {...p}><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" /><polyline points="17 21 17 13 7 13 7 21" /><polyline points="7 3 7 8 15 8" /></Svg>;
}
/** E-mail – nahrazuje ✉️ */
export function MailIcon(p: IconProps) {
  return <Svg {...p}><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 7l9 6 9-6" /></Svg>;
}
/** Další akce – tři tečky (nahrazuje textové ⋯) */
export function MoreIcon(p: IconProps) {
  return <Svg {...p}><circle cx="5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /></Svg>;
}
/** Šipka dolů u rozbalovacích tlačítek (nahrazuje textové ▾) */
export function ChevronDownIcon(p: IconProps) {
  return <Svg {...p}><path d="M6 9l6 6 6-6" /></Svg>;
}
/** Historie změn */
export function HistoryIcon(p: IconProps) {
  return <Svg {...p}><path d="M3 12a9 9 0 1 0 3-6.7" /><path d="M3 4v5h5" /><path d="M12 7v5l3 3" /></Svg>;
}
/** Zobrazit heslo */
export function EyeIcon(p: IconProps) {
  return <Svg {...p}><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7Z" /><circle cx="12" cy="12" r="3" /></Svg>;
}
/** Skrýt heslo */
export function EyeOffIcon(p: IconProps) {
  return <Svg {...p}><path d="M10.6 5.1A10.9 10.9 0 0 1 12 5c6.4 0 10 7 10 7a17.6 17.6 0 0 1-2.9 3.9M6.6 6.6A17.3 17.3 0 0 0 2 12s3.6 7 10 7a10.5 10.5 0 0 0 5.4-1.6" /><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" /><path d="M3 3l18 18" /></Svg>;
}
/** Přidat */
export function PlusIcon(p: IconProps) {
  return <Svg {...p}><path d="M12 5v14M5 12h14" /></Svg>;
}
/** Zkopírovat do schránky */
export function CopyIcon(p: IconProps) {
  return <Svg {...p}><rect x="9" y="9" width="12" height="12" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></Svg>;
}
/** Zavřít / odebrat */
export function XIcon(p: IconProps) {
  return <Svg {...p}><path d="M18 6L6 18M6 6l12 12" /></Svg>;
}
/** Archiv (krabice se štítkem) */
export function ArchiveIcon(p: IconProps) {
  return <Svg {...p}><rect x="3" y="4" width="18" height="4" rx="1" /><path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8M10 12h4" /></Svg>;
}
/** Vrátit zpět */
export function UndoIcon(p: IconProps) {
  return <Svg {...p}><path d="M9 14 4 9l5-5" /><path d="M4 9h10a6 6 0 0 1 0 12h-3" /></Svg>;
}
/** Příloha (kancelářská sponka) */
export function PaperclipIcon(p: IconProps) {
  return <Svg {...p}><path d="M21.4 11.05 12.2 20.2a6 6 0 0 1-8.5-8.5l9.2-9.15a4 4 0 0 1 5.65 5.65l-9.2 9.2a2 2 0 0 1-2.8-2.85l8.5-8.45" /></Svg>;
}
/** Upozornění zapnutá */
export function BellIcon(p: IconProps) {
  return <Svg {...p}><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0" /></Svg>;
}
/** Upozornění vypnutá */
export function BellOffIcon(p: IconProps) {
  return <Svg {...p}><path d="M13.7 21a2 2 0 0 1-3.4 0M18.6 13A17.9 17.9 0 0 1 18 8M6.3 6.3A5.9 5.9 0 0 0 6 8c0 7-3 9-3 9h14M18 8a6 6 0 0 0-9.3-5M2 2l20 20" /></Svg>;
}
/** Reakce (smajlík) */
export function SmileIcon(p: IconProps) {
  return <Svg {...p}><circle cx="12" cy="12" r="9" /><path d="M8.5 14.5a4.5 4.5 0 0 0 7 0M9 9.5h.01M15 9.5h.01" /></Svg>;
}
/** Odeslat zprávu (papírová vlaštovka) */
export function SendIcon(p: IconProps) {
  return <Svg {...p}><path d="M22 2 11 13M22 2l-7 20-4-9-9-4z" /></Svg>;
}
