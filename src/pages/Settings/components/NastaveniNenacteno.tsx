import { Button } from "../../../components/ui";

/**
 * Výpadek při načítání nastavení. Ukazuje se MÍSTO formuláře: s výchozími
 * hodnotami by první uložení přepsalo to, co má servis opravdu nastavené.
 */
export function NastaveniNenacteno({ co = "Nastavení servisu", onZnovu }: { co?: string; onZnovu: () => void }) {
  return (
    <div role="alert" className="nast-vypadek">
      <span>{co} se nepodařilo načíst. Uložené údaje nezmizely, jen se k nim teď aplikace nedostala.</span>
      <Button size="sm" variant="soft" onClick={onZnovu}>Načíst znovu</Button>
    </div>
  );
}
