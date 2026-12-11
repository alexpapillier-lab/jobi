import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "../../components/ui";
import { cisloZasilky, druhaPobocka, muzeJetDomu, nactiVracejiciSe, otevrenyKoncept, type Zasilka, type ZakazkaZasilky } from "../../lib/zasilky";

/**
 * Dialog „Nová zásilka“: odkud → kam (s prohozením), nabídka zakázek, které
 * na pobočce odeslání čekají na cestu domů do cílové, a upozornění na už
 * otevřený koncept stejné trasy (ať nevznikají dvě krabice vedle sebe).
 */
export function NovaZasilkaDialog({
  open,
  serviceId,
  branches,
  vychoziOdkud,
  zasilky,
  nazevPobocky,
  stavyDomu,
  zaneprazdneno,
  onZavrit,
  onOtevrit,
  onZalozit,
}: {
  open: boolean;
  serviceId: string | null;
  branches: Array<{ id: string; name: string }>;
  vychoziOdkud: string;
  zasilky: readonly Zasilka[];
  nazevPobocky: (id: string) => string;
  /** Stavy, ve kterých zakázka může jet domů; null = servis nevybral (všechny). */
  stavyDomu: string[] | null;
  zaneprazdneno: boolean;
  onZavrit: () => void;
  onOtevrit: (shipmentId: string) => void;
  onZalozit: (v: { odkud: string; kam: string; pridat: string[] }) => void;
}) {
  const [odkud, setOdkud] = useState(vychoziOdkud);
  const [kam, setKam] = useState("");
  const [vraceji, setVraceji] = useState<ZakazkaZasilky[]>([]);
  const [pridatVracejici, setPridatVracejici] = useState(true);

  useEffect(() => {
    if (!open) return;
    setOdkud(vychoziOdkud);
    setKam(druhaPobocka(branches, vychoziOdkud) ?? branches.find((b) => b.id !== vychoziOdkud)?.id ?? "");
    setPridatVracejici(true);
  }, [open, vychoziOdkud, branches]);

  useEffect(() => {
    setVraceji([]);
    if (!open || !serviceId || !odkud || !kam) return;
    let zruseno = false;
    nactiVracejiciSe(serviceId, odkud, kam)
      .then((r) => { if (!zruseno) setVraceji(r); })
      .catch(() => { /* nabídka je jen pohodlí – bez ní jde založit taky */ });
    return () => { zruseno = true; };
  }, [open, serviceId, odkud, kam]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); onZavrit(); } };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [open, onZavrit]);

  if (!open) return null;
  // Zakázka už ležící v jiném konceptu by se v něm „zdvojila“ – nenabízet.
  const vKonceptech = new Set(zasilky.filter((z) => z.status === "draft").flatMap((z) => z.polozky.map((p) => p.ticketId)));
  const nabidka = vraceji.filter((t) => !vKonceptech.has(t.id) && muzeJetDomu(t, kam, stavyDomu));
  const koncept = odkud && kam ? otevrenyKoncept([...zasilky], odkud, kam) : null;
  const prohodit = () => { if (kam) { setOdkud(kam); setKam(odkud); } };

  return createPortal(
    <div className="zs-dialog-pozadi" data-escape-vlastni onClick={onZavrit}>
      <div className="zs-dialog" role="dialog" aria-modal="true" aria-labelledby="zs-nova-nadpis" onClick={(e) => e.stopPropagation()}>
        <div className="zs-dialog__hlava" id="zs-nova-nadpis">Nová zásilka</div>
        <div className="zs-dialog__telo">
          <div className="zs-odkudkam" data-tour="zasilky-pobocky">
            <label>
              Odkud
              <select data-tour="zasilky-z-pobocky" className="ui-input" aria-label="Z pobočky" value={odkud} onChange={(e) => { setOdkud(e.target.value); if (e.target.value === kam) setKam(druhaPobocka(branches, e.target.value) ?? ""); }}>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </label>
            <Button variant="soft" onClick={prohodit} disabled={!kam} aria-label="Prohodit odkud a kam" title="Prohodit odkud a kam">⇄</Button>
            <label>
              Kam
              <select data-tour="zasilky-cilova-pobocka" className="ui-input" aria-label="Na pobočku" value={kam} onChange={(e) => setKam(e.target.value)}>
                <option value="">– cílová pobočka –</option>
                {branches.filter((b) => b.id !== odkud).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </label>
          </div>

          {nabidka.length > 0 && (
            <label className="zs-navrh" style={{ cursor: "pointer", justifyContent: "flex-start" }}>
              <input type="checkbox" checked={pridatVracejici} onChange={(e) => setPridatVracejici(e.target.checked)} style={{ width: 18, height: 18 }} />
              <span>
                <b>Na cestu domů do pobočky {nazevPobocky(kam)} čeká {nabidka.length} {nabidka.length === 1 ? "zakázka" : nabidka.length < 5 ? "zakázky" : "zakázek"}.</b>
                <br />
                <span style={{ color: "var(--muted)" }}>Přidat je rovnou do zásilky.</span>
              </span>
            </label>
          )}

          {koncept && (
            <div style={{ fontSize: 13, color: "var(--muted)" }}>
              Na tuhle trasu už je otevřený koncept <b style={{ color: "var(--text)" }}>{cisloZasilky(koncept)}</b> ({koncept.polozky.length} v něm). Můžete pokračovat v něm.
            </div>
          )}
        </div>
        <div className="zs-dialog__pata">
          <Button variant="ghost" onClick={onZavrit}>Zrušit</Button>
          {koncept && <Button variant="soft" onClick={() => onOtevrit(koncept.id)}>Otevřít {cisloZasilky(koncept)}</Button>}
          <Button
            data-tour="zasilky-zalozit"
            variant="primary"
            disabled={zaneprazdneno || !odkud || !kam}
            onClick={() => onZalozit({ odkud, kam, pridat: pridatVracejici ? nabidka.map((t) => t.id) : [] })}
          >
            Založit zásilku
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
