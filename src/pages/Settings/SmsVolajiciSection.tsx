import { useCallback, useEffect, useState } from "react";
import { Card, SettingRow, SettingRows, Switch } from "../../components/ui";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { showToast } from "../../components/Toast";
import { nactiSmsVolajici, stavTelefonuVolajici, ulozSmsVolajici, type SmsVolajici } from "../../lib/smsVolajici";
import { tr, trD } from "../../i18n/preklad";

/**
 * Nastavení → SMS: jméno zákazníka u příchozího hovoru a poznámky po hovoru.
 * Kvůli jménům se čísla zákazníků ukládají do iPhonu, proto výchozí vypnuto
 * a zapnutí se potvrzuje. Vypnutí platí hned, bez potvrzování.
 */
export function SmsVolajiciSection({ serviceId }: { serviceId: string }) {
  const [stav, setStav] = useState<SmsVolajici | null>(null);
  const [potvrdit, setPotvrdit] = useState(false);
  const [ukladam, setUkladam] = useState(false);

  const nacti = useCallback(async () => {
    try { setStav(await nactiSmsVolajici(serviceId)); } catch { /* Výpadek nebo starší databáze: karta se neukáže. */ }
  }, [serviceId]);
  useEffect(() => {
    void nacti();
    const t = window.setInterval(() => { if (!document.hidden) void nacti(); }, 30_000);
    return () => window.clearInterval(t);
  }, [nacti]);

  if (!stav) return null;

  const uloz = async (zapnuto: boolean) => {
    setPotvrdit(false);
    setUkladam(true);
    try {
      await ulozSmsVolajici(serviceId, zapnuto);
      await nacti();
      showToast(zapnuto ? tr("Jména u hovorů zapnuta.") : tr("Jména u hovorů vypnuta. Telefon čísla smaže, jakmile se ozve."), "success");
    } catch (e) {
      showToast(trD(e instanceof Error ? e.message : String(e)), "error");
    } finally {
      setUkladam(false);
    }
  };

  return (
    <Card data-testid="sms-volajici">
      <div style={{ fontWeight: 900, fontSize: "var(--text-base)", color: "var(--text)" }}>{tr("Jména u hovorů a poznámky")}</div>
      <div style={{ fontSize: "var(--text-sm)", color: "var(--muted)", margin: "2px 0 var(--space-3)", lineHeight: 1.5 }}>
        {tr("Když zákazník zavolá, iPhone servisu ukáže jeho jméno a zakázku. Po hovoru jde v telefonu napsat poznámku, uloží se do komentářů zakázky a zákazník ji nevidí.")}
      </div>
      <SettingRows>
        <SettingRow
          clickable
          label={tr("Zobrazovat jména zákazníků u hovorů")}
          description={tr("iPhone jméno ukáže, jen když má číslo uložené předem. Do telefonu se proto uloží jména, čísla, zařízení a stav zakázek, které nejsou dokončené nebo se dokončily v posledních 14 dnech. Telefon pobočky dostane jen její zakázky. Po vypnutí nebo odpojení telefon všechno smaže.")}
          control={<Switch aria-label={tr("Zobrazovat jména zákazníků u hovorů")} checked={stav.zapnuto} disabled={ukladam} onChange={(e) => (e.target.checked ? setPotvrdit(true) : void uloz(false))} />}
        />
      </SettingRows>
      {(stav.zapnuto || stav.telefony.some((t) => t.pocet > 0)) && (
        <div role="status" data-testid="sms-volajici-stav" style={{ marginTop: "var(--space-3)", display: "grid", gap: "var(--space-2)", fontSize: "var(--text-sm)", lineHeight: 1.5 }}>
          {stav.telefony.map((t, i) => {
            const s = stavTelefonuVolajici(stav.zapnuto, t);
            return (
              <div key={i} style={{ color: s.druh === "ok" ? "var(--success)" : s.druh === "pozor" ? "var(--danger)" : "var(--muted)" }}>
                {stav.telefony.length > 1 && <strong>{t.pobocka ?? tr("Celý servis")}: </strong>}
                {trD(s.text, { n: t.pocet })}
              </div>
            );
          })}
        </div>
      )}
      <ConfirmDialog
        open={potvrdit}
        title={tr("Uložit čísla zákazníků do iPhonu?")}
        message={tr("Do iPhonu servisu se uloží jména a čísla zákazníků s nedokončenou nebo nedávno dokončenou zakázkou. Kdo má telefon v ruce, uvidí u příchozího hovoru jméno a zakázku i na zamčené obrazovce. Telefon mějte zabezpečený kódem.")}
        confirmLabel={tr("Zapnout")}
        cancelLabel={tr("Zrušit")}
        onConfirm={() => void uloz(true)}
        onCancel={() => setPotvrdit(false)}
      />
    </Card>
  );
}
