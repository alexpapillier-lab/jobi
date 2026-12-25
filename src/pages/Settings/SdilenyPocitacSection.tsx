import { useEffect, useState, type FormEvent } from "react";
import { Card, FieldLabel, TextInput } from "../../lib/settingsUi";
import { Button, SettingRow, SettingRows } from "../../components/ui";
import { showToast } from "../../components/Toast";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { useAuth } from "../../auth/AuthProvider";
import { useIsNarrow } from "../../hooks/useIsNarrow";
import {
  UDALOST_OTEVRIT_PREPINAC, UDALOST_ZAMKNOUT, UDALOST_ZAPARKOVANE, ZAMEK_MOZNOSTI,
  jePlatnyPin, maPin, nactiZaparkovane, nastavPin, nastavZamekPoMinutach, odeberZaparkovanyUcet, zamekPoMinutach,
  type ZaparkovanyUcet,
} from "../../lib/prepinaniUctu";

import { textChyby } from "../../utils/errorNormalizer";
import { tr } from "../../i18n/preklad";
/**
 * Nastavení → Můj účet → Sdílený počítač: PIN, zámek po nečinnosti,
 * zaparkované účty. PIN patří k účtu (server), zámek a zaparkované účty
 * k tomuhle počítači (localStorage) – u pultu se zamyká, na notebooku
 * majitele ne.
 *
 * Na telefonu se sekce neukazuje vůbec: je to osobní zařízení, zamyká ho
 * systém a lidé se u něj nestřídají (rozhodnutí majitele 8. 9. 2026).
 * Tablet na šířku je širší než 900 px a bere se jako sdílený počítač.
 */
export function SdilenyPocitacSection() {
  const { session } = useAuth();
  const telefon = useIsNarrow();
  const userId = session?.user?.id ?? null;
  const [mamPin, setMamPin] = useState<boolean | null>(null);
  const [pin, setPin] = useState("");
  const [pinZnovu, setPinZnovu] = useState("");
  const [ukladam, setUkladam] = useState(false);
  const [rusim, setRusim] = useState(false);
  const [zamek, setZamek] = useState<number>(() => zamekPoMinutach());
  const [zaparkovane, setZaparkovane] = useState<ZaparkovanyUcet[]>(() => nactiZaparkovane());

  useEffect(() => {
    if (!userId) return;
    maPin(userId).then(setMamPin).catch(() => setMamPin(null));
  }, [userId]);

  useEffect(() => {
    const obnov = () => setZaparkovane(nactiZaparkovane());
    window.addEventListener(UDALOST_ZAPARKOVANE, obnov);
    window.addEventListener("storage", obnov);
    return () => {
      window.removeEventListener(UDALOST_ZAPARKOVANE, obnov);
      window.removeEventListener("storage", obnov);
    };
  }, []);

  const ulozPin = async (e: FormEvent) => {
    e.preventDefault();
    if (!jePlatnyPin(pin)) { showToast(tr("PIN musí mít přesně čtyři číslice."), "error"); return; }
    if (pin !== pinZnovu) { showToast(tr("PIN se v obou polích neshoduje."), "error"); return; }
    setUkladam(true);
    try {
      await nastavPin(pin);
      setMamPin(true);
      setPin("");
      setPinZnovu("");
      showToast(tr("PIN uložen"), "success");
    } catch (err) {
      showToast(tr("PIN se nepodařilo uložit: {err}", { err: textChyby(err) }), "error");
    } finally {
      setUkladam(false);
    }
  };

  const zrusPin = async () => {
    await nastavPin(null);
    setMamPin(false);
    showToast(tr("PIN zrušen"), "success");
  };

  const pole = { width: 110, textAlign: "center" as const, letterSpacing: 6 };

  if (telefon) return null;

  return (
    <>
      <Card>
        <div style={{ fontWeight: 900, fontSize: "var(--text-base)", marginBottom: "var(--space-2)", color: "var(--text)" }}>{tr("Sdílený počítač")}</div>
        <div style={{ fontSize: "var(--text-sm)", color: "var(--muted)", marginBottom: "var(--space-4)" }}>
          {tr("Když se u jednoho počítače střídá víc lidí, nemusí se odhlašovat: účty zůstanou přihlášené a přepíná se mezi nimi čtyřmístným PINem. Kdo PIN nemá, vrací se ke svému účtu heslem a PIN si při tom nastaví.")}
        </div>
        <SettingRows>
          <SettingRow
            dataTour="settings-profil-pin"
            label={tr("Můj PIN")}
            description={mamPin === null ? tr("Zjišťuji…") : mamPin ? tr("PIN je nastavený. Zadáním nového ho změníte.") : tr("PIN není nastavený.")}
            control={
              <form onSubmit={ulozPin} style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", justifyContent: "flex-end" }}>
                <TextInput type="password" inputMode="numeric" pattern="[0-9]*" maxLength={4} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} placeholder={tr("PIN")} aria-label={tr("Nový PIN")} autoComplete="new-password" style={pole} />
                <TextInput type="password" inputMode="numeric" pattern="[0-9]*" maxLength={4} value={pinZnovu} onChange={(e) => setPinZnovu(e.target.value.replace(/\D/g, ""))} placeholder={tr("Znovu")} aria-label={tr("Nový PIN znovu")} autoComplete="new-password" style={pole} />
                <Button size="sm" variant="primary" type="submit" disabled={ukladam || !userId || pin.length !== 4 || pinZnovu.length !== 4}>{ukladam ? tr("Ukládám…") : mamPin ? tr("Změnit") : tr("Nastavit")}</Button>
                {mamPin && <Button size="sm" variant="danger" type="button" onClick={() => setRusim(true)}>{tr("Zrušit PIN")}</Button>}
              </form>
            }
          />
          <SettingRow
            dataTour="settings-profil-zamek"
            label={tr("Zamknout po nečinnosti")}
            description={tr("Nastavení tohoto počítače. Po uplynutí se ukáže obrazovka s účty; odemkne ji PIN. Bez nastaveného PINu se nezamyká.")}
            control={
              <select aria-label={tr("Zamknout po nečinnosti")} value={zamek} onChange={(e) => { const n = Number(e.target.value); setZamek(n); nastavZamekPoMinutach(n); }}>
                {ZAMEK_MOZNOSTI.map((m) => <option key={m} value={m}>{m === 0 ? tr("Vypnuto") : tr("po {m} min", { m })}</option>)}
              </select>
            }
          />
          <SettingRow
            dataTour="settings-profil-prepnout"
            label={tr("Přepnout nebo zamknout teď")}
            description={tr("Totéž je v nabídce pod vaším jménem v postranním panelu.")}
            control={
              <span style={{ display: "inline-flex", gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>
                <Button size="sm" variant="soft" onClick={() => window.dispatchEvent(new CustomEvent(UDALOST_OTEVRIT_PREPINAC))}>{tr("Přepnout účet…")}</Button>
                <Button size="sm" variant="soft" onClick={() => window.dispatchEvent(new CustomEvent(UDALOST_ZAMKNOUT))} disabled={mamPin !== true} title={mamPin ? undefined : tr("Nejdřív nastavte PIN")}>{tr("Zamknout")}</Button>
              </span>
            }
          />
        </SettingRows>
        {zaparkovane.filter((u) => u.userId !== userId).length > 0 && (
          <div style={{ marginTop: "var(--space-4)" }}>
            <FieldLabel>{tr("Další přihlášené účty na tomto počítači")}</FieldLabel>
            <div style={{ display: "grid", gap: 6 }}>
              {zaparkovane.filter((u) => u.userId !== userId).map((u) => (
                <div key={u.userId} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, padding: "8px 12px", borderRadius: 10, border: "1px solid var(--border)", background: "var(--panel)" }}>
                  <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    <b>{u.nickname?.trim() || u.email?.split("@")[0] || tr("Účet")}</b>
                    {u.email && <span style={{ color: "var(--muted)" }}> · {u.email}</span>}
                  </span>
                  <Button size="sm" variant="ghost" onClick={() => odeberZaparkovanyUcet(u.userId)} title={tr("Odebrat z tohoto počítače – ke svému účtu se pak člověk vrátí jen heslem.")}>{tr("Odebrat")}</Button>
                </div>
              ))}
            </div>
          </div>
        )}
      </Card>
      <ConfirmDialog
        open={rusim}
        title={tr("Zrušit PIN?")}
        message={tr("Bez PINu se váš účet nedá zaparkovat ani odemknout – při přepínání se budete muset přihlásit heslem.")}
        confirmLabel={tr("Zrušit PIN")}
        variant="danger"
        onConfirm={async () => { await zrusPin(); setRusim(false); }}
        onCancel={() => setRusim(false)}
      />
    </>
  );
}
