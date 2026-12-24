import { Button } from "../../../components/ui";
import { useObnovaPoVypadku } from "../../../hooks/useObnovaPoVypadku";

/**
 * Výpadek při načítání nastavení. Ukazuje se MÍSTO formuláře: s výchozími
 * hodnotami by první uložení přepsalo to, co má servis opravdu nastavené.
 */
export function NastaveniNenacteno({ co = "Nastavení servisu", onZnovu }: { co?: string; onZnovu: () => void }) {
  useObnovaPoVypadku(`nastaveni:${co}`, true, onZnovu);
  return (
    <div role="alert" className="nast-vypadek">
      <span>{co} se nepodařilo načíst. Uložené údaje nezmizely, jen se k nim teď aplikace nedostala.</span>
      <Button size="sm" variant="soft" onClick={onZnovu}>Načíst znovu</Button>
    </div>
  );
}
