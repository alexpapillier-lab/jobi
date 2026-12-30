import { useEffect, useState } from "react";
import { Card, SettingRow, SettingRows, Switch, useSavedHint } from "../../components/ui";
import { showToast } from "../../components/Toast";
import { nactiSmsAplikaci, ulozSmsAplikaci } from "../../lib/smsIphone";
import { tr } from "../../i18n/preklad";

/**
 * Nastavení → SMS: smí spárovaný iPhone číst chaty a aktivní zakázky?
 * Výchozí ne, protože je pak vidí každý, kdo má odemčený telefon v ruce.
 */
export function SmsAplikaceSection({ serviceId }: { serviceId: string }) {
  const [cteni, setCteni] = useState<boolean | null>(null);
  const [ukladam, setUkladam] = useState(false);
  const hint = useSavedHint();

  useEffect(() => {
    let zruseno = false;
    // Výpadek, starší databáze nebo člen bez práva: karta se neukáže.
    nactiSmsAplikaci(serviceId).then((ano) => { if (!zruseno) setCteni(ano); }, () => {});
    return () => { zruseno = true; };
  }, [serviceId]);

  if (cteni === null) return null;

  const uloz = async (ano: boolean) => {
    setCteni(ano);
    setUkladam(true);
    try {
      await ulozSmsAplikaci(serviceId, ano);
      hint.show();
    } catch {
      setCteni(!ano);
      showToast(tr("Nastavení se nepodařilo uložit"), "error");
    } finally {
      setUkladam(false);
    }
  };

  return (
    <Card data-testid="sms-aplikace">
      <div style={{ fontWeight: 900, fontSize: "var(--text-base)", color: "var(--text)", marginBottom: "var(--space-3)" }}>{tr("Chaty a zakázky v iPhonu")}</div>
      <SettingRows>
        <SettingRow
          label={<>{tr("Zobrazit SMS chaty a aktivní zakázky v aplikaci Jobi SMS")} {hint.node}</>}
          description={tr("V telefonu pak jde číst a psát zprávy, najít zakázku a zavolat zákazníkovi. Uvidí je každý, kdo má odemčený telefon v ruce. Telefon pobočky ukáže jen její zakázky. Odpojením telefonu přístup hned skončí.")}
          control={<Switch checked={cteni} disabled={ukladam} aria-label={tr("Zobrazit SMS chaty a aktivní zakázky v aplikaci Jobi SMS")} onChange={(e) => void uloz(e.target.checked)} />}
        />
      </SettingRows>
    </Card>
  );
}
