import { useEffect, useState } from "react";
import { SettingRow, SettingRows, Switch, useSavedHint } from "../../components/ui";
import { showToast } from "../../components/Toast";
import { nactiServiceConfig, mergeServiceConfig, subscribeServiceConfig } from "../../lib/serviceSettingsSync";
import { KLIC_VYPADEK_MAIL } from "../../lib/smsVypadky";
import { useConfigNacteno } from "./useConfigNacteno";
import { tr } from "../../i18n/preklad";

const zapnuto = (config: Record<string, unknown>) => (config[KLIC_VYPADEK_MAIL] as { email?: unknown } | undefined)?.email !== false;

/** Přepínač e-mailu o výpadku iPhonu; oznámení ve zvonku chodí vždy. */
export function SmsVypadekMail({ serviceId }: { serviceId: string }) {
  const [email, setEmail] = useState(true);
  const { nacteno, oznacNacteno } = useConfigNacteno(serviceId);
  const hint = useSavedHint();

  useEffect(() => {
    let zruseno = false;
    nactiServiceConfig(serviceId).then((r) => {
      if (zruseno || r.stav === "chyba") return;
      setEmail(zapnuto(r.stav === "ok" ? r.config : {}));
      oznacNacteno();
    });
    const odhlas = subscribeServiceConfig(serviceId, (c) => setEmail(zapnuto(c)), "sms-vypadek-mail");
    return () => { zruseno = true; odhlas(); };
  }, [serviceId, oznacNacteno]);

  const uloz = async (ano: boolean) => {
    setEmail(ano);
    try {
      const r = await mergeServiceConfig(serviceId, { [KLIC_VYPADEK_MAIL]: { email: ano } });
      if (r.error) throw new Error(r.error);
      hint.show();
    } catch {
      setEmail(!ano);
      showToast(tr("Nastavení se nepodařilo uložit"), "error");
    }
  };

  return (
    <SettingRows>
      <SettingRow
        label={<>{tr("Poslat e-mail, když telefon přestane posílat SMS")} {hint.node}</>}
        description={tr("Přijde vlastníkovi a správcům, a znovu, až bude telefon v pořádku. Ve zvonku Oznámení se výpadek ukáže vždy.")}
        control={<Switch checked={email} disabled={!nacteno} aria-label={tr("Poslat e-mail, když telefon přestane posílat SMS")} onChange={(e) => void uloz(e.target.checked)} />}
      />
    </SettingRows>
  );
}
