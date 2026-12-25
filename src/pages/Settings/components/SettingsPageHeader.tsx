import type { ReactNode } from "react";
import { trD } from "../../../i18n/preklad";
import { ROZSAH_POPISEK, type Rozsah } from "../strukturaNastaveni";

/**
 * Hlavička stránky Nastavení: skupina › název, jedna věta „k čemu to je“
 * a štítek, pro koho změna platí (celý servis / jen vy).
 *
 * Dřív nebylo poznat, jestli přepnutím mění aplikaci sobě, nebo celému
 * týmu – Vzhled a Rozhraní vypadaly stejně jako Statusy zakázek.
 */
export function SettingsPageHeader({
  skupina,
  nazev,
  popis,
  rozsah,
  vpravo,
}: {
  skupina?: string;
  nazev: string;
  popis: ReactNode;
  rozsah: Rozsah;
  vpravo?: ReactNode;
}) {
  const r = ROZSAH_POPISEK[rozsah];
  return (
    <header className="settings-hlavicka">
      <div className="settings-hlavicka__text">
        {skupina && <div className="settings-hlavicka__skupina">{skupina}</div>}
        <h2 className="settings-hlavicka__nazev">{nazev}</h2>
        <p className="settings-hlavicka__popis">{popis}</p>
      </div>
      <div className="settings-hlavicka__vpravo">
        <span className={`settings-rozsah settings-rozsah--${rozsah}`} title={trD(r.dlouze)}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            {rozsah === "osobni"
              ? <><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></>
              : <><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" /><circle cx="9" cy="7" r="4" /></>}
          </svg>
          {trD(r.kratce)}
        </span>
        {vpravo}
      </div>
    </header>
  );
}
