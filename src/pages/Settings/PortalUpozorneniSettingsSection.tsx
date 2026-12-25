import { useCallback, useEffect, useRef, useState } from "react";
import { Card, Input, SettingRow, SettingRows, Switch, useSavedHint } from "../../components/ui";
import { nactiServiceConfig, mergeServiceConfig, subscribeServiceConfig } from "../../lib/serviceSettingsSync";
import { useConfigNacteno } from "./useConfigNacteno";
import { showToast } from "../../components/Toast";
import {
  KLIC_PORTAL_UPOZORNENI,
  VYCHOZI_PORTAL_UPOZORNENI,
  normalizujPortalUpozorneni,
  platnaAdresa,
  type NastaveniPortalUpozorneni,
} from "../../../supabase/functions/_shared/portalUpozorneni";
import { tr } from "../../i18n/preklad";

/**
 * Nastavení → Komunikace se zákazníkem → Zákaznický portál → Upozornění
 * (service_settings.config.portal_upozorneni).
 *
 * V aplikaci se na rozhodnutí zákazníka upozorňuje vždy (PortalUpozorneniServisu).
 * Tady si servis zapne navíc e-mail. Prázdná adresa = kontaktní e-mail
 * servisu, u zakázky z pobočky s vlastním e-mailem ten pobočky.
 */
export function PortalUpozorneniSettingsSection({ activeServiceId, muzeMenit }: { activeServiceId: string; muzeMenit: boolean }) {
  const [n, setN] = useState<NastaveniPortalUpozorneni>(VYCHOZI_PORTAL_UPOZORNENI);
  const [adresa, setAdresa] = useState("");
  /** Adresa naposledy převzatá z nastavení – podle ní se pozná rozepsaná. */
  const prevzata = useRef("");
  const { nacteno, oznacNacteno } = useConfigNacteno(activeServiceId);
  const hint = useSavedHint();
  const zamceno = !nacteno || !muzeMenit;

  useEffect(() => {
    let zruseno = false;
    // Jiný servis začíná načisto, rozepsaná adresa předchozího se nepřenáší.
    prevzata.current = "";
    setAdresa("");
    const prevezmi = (config: Record<string, unknown>) => {
      const x = normalizujPortalUpozorneni(config[KLIC_PORTAL_UPOZORNENI]);
      setN(x);
      // Nastavení chodí i samo (vlastní uložení přepínače, jiné zařízení).
      // Rozepsanou adresu nesmí přepsat – dřív zmizela pod rukama.
      const nova = x.adresa ?? "";
      const pred = prevzata.current;
      prevzata.current = nova;
      setAdresa((a) => (a === pred ? nova : a));
    };
    nactiServiceConfig(activeServiceId).then((r) => {
      if (zruseno || r.stav === "chyba") return;
      prevezmi(r.stav === "ok" ? r.config : {});
      oznacNacteno();
    });
    const unsubscribe = subscribeServiceConfig(activeServiceId, prevezmi, "portal-upozorneni-nastaveni");
    return () => { zruseno = true; unsubscribe(); };
  }, [activeServiceId, oznacNacteno]);

  const uloz = useCallback(async (dalsi: NastaveniPortalUpozorneni) => {
    if (zamceno) return;
    const pred = n;
    setN(dalsi);
    try {
      const r = await mergeServiceConfig(activeServiceId, { [KLIC_PORTAL_UPOZORNENI]: dalsi });
      if (r.error) throw new Error(r.error);
      hint.show();
    } catch (e) {
      console.error("[PortalUpozorneni] uložení selhalo", e);
      setN(pred);
      setAdresa(pred.adresa ?? "");
      showToast(tr("Nastavení se nepodařilo uložit"), "error");
    }
  }, [activeServiceId, zamceno, n, hint]);

  const adresaNeplatna = adresa.trim() !== "" && !platnaAdresa(adresa);
  const ulozAdresu = () => {
    const nova = adresa.trim() === "" ? null : platnaAdresa(adresa);
    if (adresa.trim() !== "" && !nova) return; // neplatná se neukládá, pole ukáže chybu
    if (nova !== n.adresa) void uloz({ ...n, adresa: nova });
  };

  return (
    <Card data-config-nacteno={nacteno ? "1" : "0"} data-sekce="portal-upozorneni">
      <div style={{ marginBottom: "var(--space-3)" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "var(--space-2)" }}>
          <div style={{ fontWeight: 900, fontSize: "var(--text-base)", color: "var(--text)" }}>{tr("Upozornění na rozhodnutí zákazníka")}</div>
          {hint.node}
        </div>
        <div style={{ fontSize: "var(--text-sm)", color: "var(--muted)", marginTop: 2, lineHeight: 1.5 }}>
          {tr("Když zákazník v portálu schválí nebo zamítne nabídku nebo podepíše převzetí, jobi vám to hned ukáže v aplikaci s tlačítkem na otevření zakázky. Navíc si můžete nechat poslat e-mail.")}
        </div>
      </div>
      <SettingRows>
        <SettingRow
          label={tr("Posílat upozornění e-mailem")}
          description={n.email ? tr("Zapnuto. E-mail obsahuje kód zakázky, zařízení, částku nabídky a poznámku zákazníka.") : tr("Vypnuto. Upozornění uvidíte jen v aplikaci.")}
          control={
            <Switch
              checked={n.email}
              disabled={zamceno}
              aria-label={tr("Posílat upozornění e-mailem")}
              onChange={(e) => void uloz({ ...n, email: e.target.checked })}
            />
          }
        />
        {n.email && (
          <SettingRow
            label={tr("Kam e-mail posílat")}
            description={adresaNeplatna ? tr("Zadejte jednu platnou e-mailovou adresu.") : tr("Nevyplníte-li adresu, e-mail půjde na kontaktní e-mail servisu (u pobočky s vlastním e-mailem na ten).")}
            control={
              <Input
                type="email"
                value={adresa}
                disabled={zamceno}
                invalid={adresaNeplatna}
                placeholder={tr("kontaktní e-mail servisu")}
                aria-label={tr("E-mail pro upozornění")}
                style={{ width: 280 }}
                onChange={(e) => setAdresa(e.target.value)}
                onBlur={ulozAdresu}
                onKeyDown={(e) => { if (e.key === "Enter") ulozAdresu(); }}
              />
            }
          />
        )}
      </SettingRows>
    </Card>
  );
}
