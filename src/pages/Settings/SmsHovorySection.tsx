import { useCallback, useEffect, useState } from "react";
import { Button, Card, Field, Input, SettingRow, SettingRows, Switch, Textarea } from "../../components/ui";
import { showToast } from "../../components/Toast";
import { HlidejNeulozene } from "./hooks/useUnsavedGuard";
import { nactiSmsHovory, ulozSmsHovory, type SmsHovory } from "../../lib/smsIphone";
import { tr, trD } from "../../i18n/preklad";

/**
 * Nastavení → SMS: jedna automatická SMS zákazníkovi po zmeškaném hovoru.
 * Ukazuje se jen servisu se spárovaným iPhonem – o hovoru ví jen telefon.
 */
export function SmsHovorySection({ serviceId }: { serviceId: string }) {
  const [ulozene, setUlozene] = useState<SmsHovory | null>(null);
  const [upraveno, setUpraveno] = useState<SmsHovory | null>(null);
  const [ukladam, setUkladam] = useState(false);

  const nacti = useCallback(async () => {
    try { setUlozene(await nactiSmsHovory(serviceId)); } catch { /* Výpadek nebo starší databáze: karta se neukáže. */ }
  }, [serviceId]);
  useEffect(() => {
    void nacti();
    const t = window.setInterval(() => { if (!document.hidden) void nacti(); }, 30_000);
    return () => window.clearInterval(t);
  }, [nacti]);

  if (!ulozene) return null;
  const n = upraveno ?? ulozene;
  const set = (z: Partial<SmsHovory>) => setUpraveno({ ...n, ...z });
  const zmeneno = (["zapnuto", "text", "od", "do", "vikend"] as const).some((k) => n[k] !== ulozene[k]);
  const delka = n.text.trim().length;
  const chybaTextu = delka > 0 && (delka < 10 || delka > 300) ? tr("Text SMS musí mít 10 až 300 znaků.") : null;
  const chybaDoby = !n.od || !n.do || n.od >= n.do ? tr("Začátek doby musí být dřív než konec.") : null;

  const uloz = async () => {
    if (chybaTextu || chybaDoby) return false;
    setUkladam(true);
    try {
      await ulozSmsHovory(serviceId, n);
      await nacti();
      setUpraveno(null);
      showToast(tr("SMS po zmeškaném hovoru uložena."), "success");
      return true;
    } catch (e) {
      showToast(trD(e instanceof Error ? e.message : String(e)), "error");
      return false;
    } finally {
      setUkladam(false);
    }
  };

  return (
    <Card data-testid="sms-hovory">
      <HlidejNeulozene dirty={zmeneno} save={async () => { if (!(await uloz())) throw new Error(tr("Změny se neuložily.")); }} discard={() => setUpraveno(null)} />
      <div style={{ fontWeight: 900, fontSize: "var(--text-base)", color: "var(--text)" }}>{tr("SMS po zmeškaném hovoru")}</div>
      <div style={{ fontSize: "var(--text-sm)", color: "var(--muted)", margin: "2px 0 var(--space-3)", lineHeight: 1.5 }}>
        {tr("Když v iPhonu servisu zmeškáte hovor, jobi zákazníkovi pošle jednu SMS z téhož čísla. Každé číslo ji dostane nejvýš jednou za 24 hodin, jen mobily a nikdy po odpovědi STOP.")}
      </div>
      <SettingRows>
        <SettingRow
          clickable
          label={tr("Posílat SMS po zmeškaném hovoru")}
          description={tr("Pro celý servis. Odejde asi minutu po hovoru, pokud se zákazník mezitím nedovolal.")}
          control={<Switch aria-label={tr("Posílat SMS po zmeškaném hovoru")} checked={n.zapnuto} onChange={(e) => set({ zapnuto: e.target.checked })} />}
        />
        {n.zapnuto && (
          <>
            <div style={{ padding: "var(--space-3) 0", display: "grid", gap: "var(--space-3)" }}>
              <Field label={tr("Text SMS")} error={chybaTextu} hint={tr("Název servisu a „Pro odhlášení odpovězte STOP.“ se doplní samy. Nepište sem nabídky ani slevy: na ty potřebujete souhlas zákazníka.")}>
                {({ id, describedBy, invalid }) => <Textarea id={id} aria-describedby={describedBy} invalid={invalid} rows={3} maxLength={320} value={n.text} onChange={(e) => set({ text: e.target.value })} />}
              </Field>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-3)" }}>
                <Field label={tr("Posílat od")} error={chybaDoby}>
                  {({ id, describedBy, invalid }) => <Input id={id} aria-describedby={describedBy} invalid={invalid} type="time" value={n.od} onChange={(e) => set({ od: e.target.value })} />}
                </Field>
                <Field label={tr("Posílat do")}>
                  {({ id }) => <Input id={id} type="time" value={n.do} onChange={(e) => set({ do: e.target.value })} />}
                </Field>
              </div>
            </div>
            <SettingRow
              clickable
              label={tr("Posílat i v sobotu a v neděli")}
              description={tr("Na hovor mimo nastavenou dobu se SMS nepošle ani později.")}
              control={<Switch aria-label={tr("Posílat i v sobotu a v neděli")} checked={n.vikend} onChange={(e) => set({ vikend: e.target.checked })} />}
            />
          </>
        )}
      </SettingRows>

      {ulozene.zapnuto && !zmeneno && (
        <div role="status" data-testid="sms-hovory-stav" style={{ marginTop: "var(--space-3)", padding: "var(--space-3)", borderRadius: "var(--radius-xs)", border: `1px solid ${ulozene.telefon_vidi ? "var(--border)" : "var(--danger)"}`, background: "var(--panel-2)", fontSize: "var(--text-sm)", color: "var(--text)", lineHeight: 1.6 }}>
          {ulozene.telefon_vidi ? (
            <>
              <strong style={{ color: "var(--success)" }}>{tr("Telefon hlásí zmeškané hovory")}</strong>
              <div>{tr("Odesláno za 30 dní: {n}", { n: ulozene.poslano })}</div>
            </>
          ) : (
            <>
              <strong style={{ color: "var(--danger-text)" }}>{tr("Telefon zatím hovory nehlásí")}</strong>
              <div>{tr("V iPhonu otevřete Nastavení → Aplikace → Výchozí aplikace a pro telefonování vyberte Jobi SMS. Potom aplikaci otevřete a nechte v ní vybraný Neslyšitelný zvuk; projeví se to do několika minut.")}</div>
            </>
          )}
          <div style={{ color: "var(--muted)", marginTop: "var(--space-2)" }}>{tr("Zákazníkovi přijde:")}</div>
          <div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{ulozene.odejde}</div>
        </div>
      )}

      {zmeneno && (
        <div style={{ display: "flex", justifyContent: "flex-end", gap: "var(--space-2)", marginTop: "var(--space-3)" }}>
          <Button variant="ghost" disabled={ukladam} onClick={() => setUpraveno(null)}>{tr("Vrátit")}</Button>
          <Button variant="primary" disabled={ukladam || !!chybaTextu || !!chybaDoby} onClick={() => void uloz()}>{ukladam ? tr("Ukládám…") : tr("Uložit")}</Button>
        </div>
      )}
    </Card>
  );
}
