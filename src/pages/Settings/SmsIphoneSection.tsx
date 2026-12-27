import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Card, Field, Input } from "../../components/ui";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { showToast } from "../../components/Toast";
import { nactiStavBrany, odkazParovani, odpojIphone, parovaniIphonuZapnute, zalozParovani, type StavBrany } from "../../lib/smsIphone";
import { qrDataUrl } from "../../../jobidocs/src/qr";
import { telefonCitelne } from "../../lib/smsPrehled";
import { datumCasText } from "../../i18n/format";
import { tr, trD } from "../../i18n/preklad";

/** Nastavení → SMS: posílání SMS z vlastního čísla přes iPhone v servisu. */
export function SmsIphoneSection({ serviceId, onZmenaCisla }: { serviceId: string; onZmenaCisla: () => void }) {
  const [stav, setStav] = useState<StavBrany | null>(null);
  const [nacteno, setNacteno] = useState(false);
  const [cislo, setCislo] = useState("");
  const [kod, setKod] = useState<string | null>(null);
  const [pracuji, setPracuji] = useState(false);
  const [chyba, setChyba] = useState<string | null>(null);
  const [odpojit, setOdpojit] = useState(false);
  const nabizet = useRef(parovaniIphonuZapnute()).current;
  const sparovano = !!stav?.sparovano;
  /** null = ještě nenačteno; první načtení není změna. */
  const predtim = useRef<boolean | null>(null);

  const nacti = useCallback(async () => {
    try {
      const s = await nactiStavBrany(serviceId);
      setStav(s);
      setNacteno(true);
      if (predtim.current === false && s?.sparovano) { setKod(null); onZmenaCisla(); }
      predtim.current = !!s?.sparovano;
    } catch {
      // Výpadek: nechá se poslední známý stav, zkusí se znovu.
    }
  }, [serviceId, onZmenaCisla]);

  useEffect(() => {
    void nacti();
    const t = window.setInterval(() => { if (!document.hidden) void nacti(); }, kod ? 4000 : 30_000);
    return () => window.clearInterval(t);
  }, [nacti, kod]);

  if (!nacteno || (!nabizet && !sparovano)) return null;

  const sparuj = async () => {
    setPracuji(true);
    setChyba(null);
    try {
      setKod(await zalozParovani(serviceId, cislo));
    } catch (e) {
      setChyba(trD(e instanceof Error ? e.message : String(e)));
    } finally {
      setPracuji(false);
    }
  };
  const potvrdOdpojeni = async () => {
    setOdpojit(false);
    setPracuji(true);
    try {
      await odpojIphone(serviceId);
      predtim.current = false;
      setStav(null);
      onZmenaCisla();
      showToast(tr("Telefon je odpojený."), "success");
    } catch (e) {
      showToast(trD(e instanceof Error ? e.message : String(e)), "error");
    } finally {
      setPracuji(false);
    }
  };

  const vPoradku = sparovano && stav.online && stav.pripraveno;
  return (
    <Card data-testid="sms-iphone">
      <div style={{ fontWeight: 900, fontSize: "var(--text-base)", color: "var(--text)" }}>{tr("SMS z vlastního čísla přes iPhone")}</div>
      <div style={{ fontSize: "var(--text-sm)", color: "var(--muted)", margin: "2px 0 var(--space-3)", lineHeight: 1.5 }}>
        {tr("SMS posílá a přijímá iPhone v servisu s vaší SIM kartou. Zprávy najdete v SMS chatech jako dosud a do balíčku SMS se nepočítají.")}
      </div>
      {sparovano ? (
        <>
          <div role="status" data-testid="sms-iphone-stav" style={{ padding: "var(--space-3)", borderRadius: "var(--radius-xs)", border: `1px solid ${vPoradku ? "var(--border)" : "var(--danger)"}`, background: "var(--panel-2)", fontSize: "var(--text-sm)", color: "var(--text)", lineHeight: 1.6 }}>
            <strong style={{ color: vPoradku ? "var(--success)" : "var(--danger)" }}>
              {vPoradku ? tr("Telefon je připravený") : stav.online ? tr("Telefon teď nemůže posílat SMS") : tr("Telefon se neozývá")}
            </strong>
            <div>{telefonCitelne(stav.cislo)}{stav.zarizeni ? ` · ${stav.zarizeni}` : ""}</div>
            {!vPoradku && (
              <div>{stav.online
                ? tr("Zkontrolujte signál, SIM kartu a že je Jobi SMS v iPhonu nastavená jako výchozí aplikace pro zprávy.")
                : tr("Otevřete v něm aplikaci Jobi SMS a nechte ji puštěnou na nabíječce.")}
                {stav.naposledy_at ? ` ${tr("Naposledy se ozval {kdy}.", { kdy: datumCasText(new Date(stav.naposledy_at), { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" }) })}` : ""}</div>
            )}
            {stav.ceka > 0 && <div>{tr("Čeká na odeslání: {n}", { n: stav.ceka })}</div>}
          </div>
          <div style={{ marginTop: "var(--space-3)" }}>
            <Button variant="ghost" disabled={pracuji} onClick={() => setOdpojit(true)}>{tr("Odpojit telefon")}</Button>
          </div>
          <ConfirmDialog
            open={odpojit}
            variant="danger"
            title={tr("Odpojit telefon?")}
            message={tr("SMS se přestanou posílat z vašeho čísla. Pokud jste dřív měli číslo jobi, použije se znovu. Konverzace zůstanou.")}
            confirmLabel={tr("Odpojit telefon")}
            onCancel={() => setOdpojit(false)}
            onConfirm={() => void potvrdOdpojeni()}
          />
        </>
      ) : kod ? (
        <div data-testid="sms-iphone-kod">
          <div style={{ fontSize: "var(--text-sm)", color: "var(--text)" }}>{tr("V aplikaci Jobi SMS v iPhonu klepněte na Naskenovat QR kód. Platí 15 minut.")}</div>
          {/* Bílý okraj patří ke kódu – bez něj ho foťák v tmavém vzhledu nepřečte. */}
          <img src={qrDataUrl(odkazParovani(kod), 200)} alt={tr("QR kód pro spárování telefonu")} style={{ display: "block", width: 200, height: 200, padding: 16, background: "#fff", borderRadius: "var(--radius-xs)", border: "1px solid var(--border)", margin: "var(--space-3) 0", imageRendering: "pixelated" }} />
          <div style={{ fontSize: "var(--text-sm)", color: "var(--muted)", marginBottom: "var(--space-3)" }}>
            {tr("Nejde naskenovat? Opište kód:")} <strong style={{ color: "var(--text)", letterSpacing: 1, whiteSpace: "nowrap" }}>{kod}</strong>
          </div>
          <Button variant="ghost" onClick={() => setKod(null)}>{tr("Zrušit")}</Button>
        </div>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); void sparuj(); }} style={{ display: "grid", gap: "var(--space-3)", maxWidth: 360 }}>
          <Field label={tr("Číslo SIM karty v iPhonu")} hint={tr("Vyhraďte na to samostatný telefon: aplikace Jobi SMS v něm nahradí Zprávy.")} error={chyba}>
            {({ id, describedBy, invalid }) => (
              <Input id={id} aria-describedby={describedBy} invalid={invalid} type="tel" value={cislo} placeholder="+420 601 000 000" onChange={(e) => { setCislo(e.target.value); setChyba(null); }} />
            )}
          </Field>
          <div><Button type="submit" variant="primary" disabled={pracuji || cislo.trim().length < 9}>{tr("Spárovat telefon")}</Button></div>
        </form>
      )}
    </Card>
  );
}
