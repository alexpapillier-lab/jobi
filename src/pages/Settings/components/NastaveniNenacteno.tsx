import { Button } from "../../../components/ui";
import { useObnovaPoVypadku } from "../../../hooks/useObnovaPoVypadku";
import { tr } from "../../../i18n/preklad";

/**
 * Výpadek při načítání nastavení. Ukazuje se MÍSTO formuláře: s výchozími
 * hodnotami by první uložení přepsalo to, co má servis opravdu nastavené.
 */
export function NastaveniNenacteno({ co = tr("Nastavení servisu"), onZnovu }: { co?: string; onZnovu: () => void }) {
  useObnovaPoVypadku(`nastaveni:${co}`, true, onZnovu);
  return (
    <div role="alert" className="nast-vypadek">
      <span>{tr("{co} se nepodařilo načíst. Uložené údaje nezmizely, jen se k nim teď aplikace nedostala.", { co })}</span>
      <Button size="sm" variant="soft" onClick={onZnovu}>{tr("Načíst znovu")}</Button>
    </div>
  );
}
