import { srozumitelnaChyba } from "../../lib/srozumitelnaChyba";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Card, Button } from "../../components/ui";
import { showToast } from "../../components/Toast";
import { VyberOboru } from "../../components/VyberOboru";
import { VSECHNY_CASTI, type CastSablony, type OborKlic } from "../../../supabase/functions/_shared/obory";
import {
  NAZVY_CASTI,
  ZmenaBehemNahledu,
  nactiStavProNahled,
  naplanuj,
  popisPlanu,
  popisPreskoceneho,
  pouzijPlan,
  pouziteObory,
  type StavNahledu,
} from "../../lib/oborPridat";
import { formatCZ } from "../../components/tickets";
import { tr, trD, type TextKPrekladu } from "../../i18n/preklad";

/**
 * Nastavení → Zařízení a obory → Obory a šablony (E3).
 *
 * Přidá k servisu další obor: nejdřív náhled, co přesně přibude, potom
 * uložení. Nic se nepřepíše ani nesmaže – existující stavy, typy, pole,
 * kontroly a položky seznamů zůstanou, jak si je servis upravil. Když
 * mezitím někdo nastavení změnil, náhled se načte znovu.
 */
export function OboryServisuSettingsSection({ activeServiceId }: { activeServiceId: string | null }) {
  const [stav, setStav] = useState<StavNahledu | null>(null);
  const [chyba, setChyba] = useState<string | null>(null);
  const [obory, setObory] = useState<OborKlic[]>([]);
  const [casti, setCasti] = useState<CastSablony[]>(VSECHNY_CASTI);
  const [ukladam, setUkladam] = useState(false);

  const nacti = useCallback(async () => {
    if (!activeServiceId) return;
    setChyba(null);
    try {
      setStav(await nactiStavProNahled(activeServiceId));
    } catch (e) {
      setChyba(e instanceof Error ? srozumitelnaChyba(e.message) : String(e));
    }
  }, [activeServiceId]);

  useEffect(() => { void nacti(); }, [nacti]);

  const vybrane = useMemo(() => obory.filter((o) => o !== "vlastni"), [obory]);
  const plan = useMemo(() => (stav && vybrane.length ? naplanuj(stav, vybrane, casti) : null), [stav, vybrane, casti]);
  const popis = useMemo(() => (plan && stav ? popisPlanu(plan, stav.config) : []), [plan, stav]);
  const pouzite = stav ? pouziteObory(stav.config) : [];

  const pouzij = async () => {
    if (!activeServiceId || !stav || !plan) return;
    setUkladam(true);
    try {
      await pouzijPlan(activeServiceId, stav.otisk, plan);
      showToast(tr("Obor přidán. Nic stávajícího se nezměnilo."), "success");
      setObory([]);
      // Ostatní části aplikace (Zakázky, stavy) si změnu přečtou z realtime.
      window.dispatchEvent(new CustomEvent("jobsheet:ui-updated"));
      await nacti();
    } catch (e) {
      if (e instanceof ZmenaBehemNahledu) {
        showToast(tr("Nastavení se mezitím změnilo. Zkontrolujte nový náhled a potvrďte znovu."), "info");
        await nacti();
      } else showToast(tr("Obor se nepodařilo přidat: ") + (e instanceof Error ? e.message : String(e)), "error");
    } finally {
      setUkladam(false);
    }
  };

  return (
    <Card>
      <div style={{ fontWeight: 800, fontSize: 15 }}>{tr("Obory a šablony")}</div>
      <div style={{ color: "var(--muted)", fontSize: 13, marginTop: 4, marginBottom: 12 }}>
        {tr("Rozšiřujete služby? Přidejte další obor. Uvidíte přesně, co přibude; nic stávajícího se nepřepíše ani nesmaže.")}
      </div>

      {chyba && (
        <div role="alert" style={{ marginBottom: 12, padding: 10, borderRadius: 8, border: "1px solid var(--danger, #dc2626)", color: "var(--danger-text, #dc2626)", fontSize: 13 }}>
          {chyba}
        </div>
      )}

      {pouzite.length > 0 && (
        <div style={{ marginBottom: 14, fontSize: 13 }}>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>{tr("Použité šablony")}</div>
          {pouzite.map((p) => (
            <div key={p.obor} style={{ color: "var(--text)" }}>
              {trD(p.nazev as TextKPrekladu)} <span style={{ color: "var(--muted)" }}>· {tr("verze {verze}", { verze: p.verze })}{p.pouzito ? ` · ${formatCZ(p.pouzito)}` : ""}</span>
              {p.novejsi && <span style={{ color: "var(--accent-pismo, var(--accent))", fontWeight: 600 }}> {tr("· je k dispozici novější verze, můžete ji přidat znovu")}</span>}
            </div>
          ))}
        </div>
      )}

      <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 8 }}>{tr("Přidat obor")}</div>
      <VyberOboru hodnota={obory} onZmena={setObory} vzhled="aplikace" disabled={!stav || ukladam} bezVlastniho />

      {vybrane.length > 0 && (
        <>
          <div style={{ fontWeight: 700, fontSize: 13, margin: "14px 0 6px" }}>{tr("Co z šablony použít")}</div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 14 }}>
            {VSECHNY_CASTI.map((c) => (
              <label key={c} style={{ display: "inline-flex", gap: 6, alignItems: "center", fontSize: 13, cursor: "pointer" }}>
                <input type="checkbox" checked={casti.includes(c)} onChange={(e) => setCasti((p) => (e.target.checked ? [...p, c] : p.filter((x) => x !== c)))} />
                {trD(NAZVY_CASTI[c])}
              </label>
            ))}
          </div>

          <div style={{ marginTop: 14, padding: 12, borderRadius: 12, background: "var(--panel-2)", fontSize: 13 }}>
            <div style={{ fontWeight: 700, marginBottom: 6 }}>{tr("Náhled změn")}</div>
            {popis.length === 0 ? (
              <div style={{ color: "var(--muted)" }}>{tr("Nic nového – všechno z vybraných částí už servis má.")}</div>
            ) : (
              <div style={{ display: "grid", gap: 8 }}>
                {popis.map((p) => (
                  <div key={p.cast}>
                    <div style={{ fontWeight: 600 }}>{trD(p.cast)} <span style={{ color: "var(--muted)", fontWeight: 500 }}>(+{p.polozky.length})</span></div>
                    <div style={{ color: "var(--muted)" }}>{p.polozky.join(" · ")}</div>
                  </div>
                ))}
              </div>
            )}
            {plan && plan.preskoceno.length > 0 && (
              <div style={{ marginTop: 8, color: "var(--muted)" }}>{tr("Ponecháno beze změny: {preskoceno}", { preskoceno: plan.preskoceno.map(popisPreskoceneho).join(", ") })}</div>
            )}
          </div>

          <div style={{ marginTop: 12, display: "flex", gap: 8 }}>
            <Button variant="primary" disabled={ukladam || !plan || (popis.length === 0 && !plan.config.obory)} onClick={() => void pouzij()}>
              {ukladam ? tr("Přidávám…") : tr("Přidat do servisu")}
            </Button>
            <Button variant="ghost" disabled={ukladam} onClick={() => setObory([])}>{tr("Zrušit")}</Button>
          </div>
        </>
      )}
    </Card>
  );
}
