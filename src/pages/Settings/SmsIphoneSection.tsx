import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Card, Field, Input } from "../../components/ui";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { useBranches } from "../../context/BranchContext";
import { showToast } from "../../components/Toast";
import { duvodTelefonu, nactiBrany, nactiStavTelefonu, naposledySeOzval, odkazParovani, odpojIphone, parovaniIphonuZapnute, udajeTelefonu, varovaniTelefonu, zalozParovani, type StavBrany, type TelefonStav } from "../../lib/smsIphone";
import { qrDataUrl } from "../../../jobidocs/src/qr";
import { telefonCitelne } from "../../lib/smsPrehled";
import { tr, trD } from "../../i18n/preklad";

/**
 * Nastavení → SMS: posílání SMS z vlastního čísla přes iPhone v servisu.
 * Servis s více pobočkami má telefon u každé zvlášť; pobočka bez telefonu
 * posílá z hlavního čísla servisu.
 */
export function SmsIphoneSection({ serviceId, onZmenaCisla }: { serviceId: string; onZmenaCisla: () => void }) {
  const { branches: pobocky } = useBranches();
  const [brany, setBrany] = useState<StavBrany[] | null>(null);
  /** Kondice telefonů je jen navíc: její výpadek nesmí skrýt párování. */
  const [telefony, setTelefony] = useState<TelefonStav[]>([]);
  const [paruje, setParuje] = useState(false);
  const [nabizet] = useState(parovaniIphonuZapnute);
  /** null = ještě nenačteno; první načtení není změna. */
  const predtim = useRef<string | null>(null);

  const nacti = useCallback(async () => {
    void nactiStavTelefonu(serviceId).then(setTelefony, () => {});
    try {
      const b = await nactiBrany(serviceId);
      setBrany(b);
      const ted = b.filter((x) => x.sparovano).map((x) => x.cislo).sort().join();
      if (predtim.current !== null && predtim.current !== ted) {
        onZmenaCisla();
        window.dispatchEvent(new CustomEvent("jobi:sms-telefon"));
      }
      predtim.current = ted;
    } catch {
      // Výpadek: nechá se poslední známý stav, zkusí se znovu.
    }
  }, [serviceId, onZmenaCisla]);

  useEffect(() => {
    void nacti();
    const t = window.setInterval(() => { if (!document.hidden) void nacti(); }, paruje ? 4000 : 30_000);
    return () => window.clearInterval(t);
  }, [nacti, paruje]);

  if (!brany || (!nabizet && !brany.some((b) => b.sparovano))) return null;
  const najdi = (id: string | null) => brany.find((b) => b.branch_id === id) ?? null;
  const vice = pobocky.length > 1;
  const celyServis = najdi(null);
  const mista: { id: string | null; nazev: string | null }[] = vice
    ? [...(celyServis?.sparovano ? [{ id: null, nazev: tr("Celý servis") }] : []), ...pobocky.map((p) => ({ id: p.id, nazev: p.name }))]
    : [{ id: null, nazev: null }, ...brany.filter((b) => b.branch_id && b.sparovano).map((b) => ({ id: b.branch_id, nazev: pobocky.find((p) => p.id === b.branch_id)?.name ?? tr("Pobočka") }))];

  return (
    <Card data-testid="sms-iphone">
      <div style={{ fontWeight: 900, fontSize: "var(--text-base)", color: "var(--text)" }}>{tr("SMS z vlastního čísla přes iPhone")}</div>
      <div style={{ fontSize: "var(--text-sm)", color: "var(--muted)", margin: "2px 0 var(--space-3)", lineHeight: 1.5 }}>
        {tr("SMS posílá a přijímá iPhone v servisu s vaší SIM kartou. Zprávy najdete v SMS chatech jako dosud a do balíčku SMS se nepočítají.")}
        {vice && ` ${tr("Každá pobočka může mít svůj telefon. Pobočka bez telefonu posílá z hlavního čísla servisu.")}`}
      </div>
      <div style={{ display: "grid", gap: "var(--space-4)" }}>
        {mista.map((m) => (
          <section key={m.id ?? "servis"} aria-label={m.nazev ?? tr("Celý servis")} data-testid={`sms-iphone-${m.id ?? "servis"}`}>
            {m.nazev && <div style={{ fontWeight: 700, fontSize: "var(--text-sm)", color: "var(--text)", marginBottom: "var(--space-2)" }}>{m.nazev}</div>}
            <TelefonPobocky serviceId={serviceId} branchId={m.id} stav={najdi(m.id)} zdravi={telefony.find((t) => t.branch_id === m.id)?.zdravi} obnov={nacti} onParuje={setParuje} />
          </section>
        ))}
      </div>
    </Card>
  );
}

function TelefonPobocky({ serviceId, branchId, stav, zdravi, obnov, onParuje }: { serviceId: string; branchId: string | null; stav: StavBrany | null; zdravi: TelefonStav["zdravi"]; obnov: () => Promise<void>; onParuje: (ano: boolean) => void }) {
  const [cislo, setCislo] = useState("");
  const [kod, setKod] = useState<string | null>(null);
  const [pracuji, setPracuji] = useState(false);
  const [chyba, setChyba] = useState<string | null>(null);
  const [odpojit, setOdpojit] = useState(false);
  const sparovano = !!stav?.sparovano;
  const zrusKod = useCallback(() => { setKod(null); onParuje(false); }, [onParuje]);
  useEffect(() => { if (sparovano && kod) zrusKod(); }, [sparovano, kod, zrusKod]);

  const sparuj = async () => {
    setPracuji(true);
    setChyba(null);
    try {
      setKod(await zalozParovani(serviceId, cislo, branchId));
      onParuje(true);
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
      await odpojIphone(serviceId, branchId);
      await obnov();
      showToast(tr("Telefon je odpojený."), "success");
    } catch (e) {
      showToast(trD(e instanceof Error ? e.message : String(e)), "error");
    } finally {
      setPracuji(false);
    }
  };

  const vPoradku = sparovano && stav.online && stav.pripraveno;
  const varovani = vPoradku ? varovaniTelefonu(zdravi) : [];
  return (
    <>
      {sparovano ? (
        <>
          <div role="status" data-testid="sms-iphone-stav" style={{ padding: "var(--space-3)", borderRadius: "var(--radius-xs)", border: `1px solid ${!vPoradku ? "var(--danger)" : varovani.length ? "var(--warning)" : "var(--border)"}`, background: "var(--panel-2)", fontSize: "var(--text-sm)", color: "var(--text)", lineHeight: 1.6 }}>
            <strong style={{ color: !vPoradku ? "var(--danger)" : varovani.length ? "var(--warning-text)" : "var(--success)" }}>
              {vPoradku ? varovani.length ? `⚠ ${tr("Telefon posílá, ale brzy nemusí")}` : tr("Telefon je připravený") : stav.online ? tr("Telefon teď nemůže posílat SMS") : tr("Telefon se neozývá")}
            </strong>
            {varovani.map((v) => <div key={v}>{v}</div>)}
            <div>{telefonCitelne(stav.cislo)}{stav.zarizeni ? ` · ${stav.zarizeni}` : ""}</div>
            {!vPoradku && (
              <div>{stav.online
                ? duvodTelefonu(zdravi)
                : tr("Otevřete v něm aplikaci Jobi SMS a nechte ji puštěnou na nabíječce.")}
              </div>
            )}
            {naposledySeOzval(stav.naposledy_at, vPoradku) && <div>{naposledySeOzval(stav.naposledy_at, vPoradku)}</div>}
            {udajeTelefonu(zdravi).map((u) => <div key={u} style={{ color: "var(--muted)" }}>{u}</div>)}
            {stav.ceka > 0 && <div>{tr("Čeká na odeslání: {n}", { n: stav.ceka })}</div>}
          </div>
          <div style={{ marginTop: "var(--space-3)" }}>
            <Button variant="ghost" disabled={pracuji} onClick={() => setOdpojit(true)}>{tr("Odpojit telefon")}</Button>
          </div>
          <ConfirmDialog
            open={odpojit}
            variant="danger"
            title={tr("Odpojit telefon?")}
            message={branchId ? tr("SMS téhle pobočky budou odcházet z hlavního čísla servisu. Konverzace zůstanou.") : tr("SMS se přestanou posílat z vašeho čísla. Pokud jste dřív měli číslo jobi, použije se znovu. Konverzace zůstanou.")}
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
          <Button variant="ghost" onClick={zrusKod}>{tr("Zrušit")}</Button>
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
    </>
  );
}
