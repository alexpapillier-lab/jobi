import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "../../components/ui";
import { BARVY_STITKU, nazevStitku, seraditStitky, stitekExistuje, type BarvaStitku, type Stitek } from "./slouceni";
import { tr, trD } from "../../i18n/preklad";

/** Barevný štítek (v seznamu i na kartě). */
export function StitekPill({ stitek, maly, onOdebrat }: { stitek: Stitek; maly?: boolean; onOdebrat?: () => void }) {
  return (
    <span className={`zk-tag${maly ? " zk-tag--maly" : ""}`} data-barva-stitku={stitek.color} data-stitek={stitek.name}>
      {stitek.name}
      {onOdebrat && (
        <button type="button" className="zk-tag__x" aria-label={tr("Odebrat štítek {nazev}", { nazev: stitek.name })} onClick={onOdebrat}>×</button>
      )}
    </span>
  );
}

type Props = {
  stitky: readonly Stitek[];
  prirazene: ReadonlySet<string>;
  smiUpravovat: boolean;
  onPrepnout: (tagId: string, prirazeno: boolean) => Promise<void>;
  onZalozit: (nazev: string, barva: BarvaStitku) => Promise<Stitek | null>;
};

/** Štítky na kartě zákazníka: přiřazené + nabídka „+ Štítek“ (přiřadit, založit nový s barvou). */
export function StitkyZakaznika({ stitky, prirazene, smiUpravovat, onPrepnout, onZalozit }: Props) {
  const [otevreno, setOtevreno] = useState(false);
  const [novy, setNovy] = useState("");
  const [barva, setBarva] = useState<BarvaStitku>("modra");
  const [pracuji, setPracuji] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!otevreno) return;
    const venku = (e: Event) => { if (ref.current && !ref.current.contains(e.target as Node)) setOtevreno(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOtevreno(false); };
    document.addEventListener("pointerdown", venku);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", venku); document.removeEventListener("keydown", esc); };
  }, [otevreno]);

  // Nabídka se drží v obrazovce. S každým přiřazeným štítkem se tlačítko posouvá
  // doprava a na telefonu by z ní část barev a tlačítko vyjely ven.
  const nabidkaRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const el = nabidkaRef.current;
    if (!otevreno || !el) return;
    el.style.marginLeft = "0px";
    const r = el.getBoundingClientRect();
    const posun = Math.max(8 - r.left, Math.min(0, window.innerWidth - 8 - r.right));
    if (posun) el.style.marginLeft = `${posun}px`;
  });

  const moje = seraditStitky(stitky.filter((s) => prirazene.has(s.id)));
  if (!smiUpravovat && moje.length === 0) return null;

  const nazev = nazevStitku(novy);
  const existujici = nazev ? stitekExistuje(stitky, nazev) : null;

  const zalozit = async () => {
    if (!nazev || pracuji) return;
    setPracuji(true);
    try {
      if (existujici) {
        if (!prirazene.has(existujici.id)) await onPrepnout(existujici.id, true);
      } else {
        const s = await onZalozit(nazev, barva);
        if (s) await onPrepnout(s.id, true);
      }
      setNovy("");
    } finally {
      setPracuji(false);
    }
  };

  return (
    <div className="zk-tagy" data-stitky-zakaznika>
      {moje.map((s) => (
        <StitekPill key={s.id} stitek={s} onOdebrat={smiUpravovat ? () => void onPrepnout(s.id, false) : undefined} />
      ))}
      {smiUpravovat && (
        <div className="zk-menu" ref={ref}>
          <button type="button" className="zk-tag zk-tag--pridat" aria-haspopup="dialog" aria-expanded={otevreno} onClick={() => setOtevreno((o) => !o)}>
            {tr("+ Štítek")}
          </button>
          {otevreno && (
            <div ref={nabidkaRef} className="zk-menu__obsah zk-tagy-nabidka" role="dialog" aria-label={tr("Štítky zákazníka")}>
              {stitky.length > 0 && (
                <div className="zk-tagy-nabidka__seznam">
                  {seraditStitky(stitky).map((s) => (
                    <label key={s.id} className="zk-tagy-nabidka__polozka">
                      <input
                        type="checkbox"
                        checked={prirazene.has(s.id)}
                        disabled={pracuji}
                        onChange={(e) => {
                          setPracuji(true);
                          void onPrepnout(s.id, e.target.checked).finally(() => setPracuji(false));
                        }}
                      />
                      <StitekPill stitek={s} maly />
                    </label>
                  ))}
                </div>
              )}
              <div className="zk-tagy-nabidka__novy">
                <div className="zk-formular-skupina" style={{ margin: "4px 0 6px" }}>{tr("Nový štítek")}</div>
                <div className="zk-hledani" style={{ padding: "0 8px" }}>
                  <input
                    aria-label={tr("Název nového štítku")}
                    placeholder={tr("Např. Stálý zákazník")}
                    maxLength={40}
                    value={novy}
                    onChange={(e) => setNovy(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void zalozit(); } }}
                  />
                </div>
                <div className="zk-barvy" role="radiogroup" aria-label={tr("Barva štítku")}>
                  {BARVY_STITKU.map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      role="radio"
                      aria-checked={barva === b.id}
                      aria-label={trD(b.nazev)}
                      title={trD(b.nazev)}
                      className="zk-barva"
                      data-barva-stitku={b.id}
                      onClick={() => setBarva(b.id)}
                    />
                  ))}
                </div>
                <Button size="sm" variant="primary" disabled={!nazev || pracuji} onClick={() => void zalozit()} style={{ width: "100%" }}>
                  {existujici ? (prirazene.has(existujici.id) ? tr("Už přiřazeno") : tr("Přiřadit „{nazev}“", { nazev: existujici.name })) : tr("Založit a přiřadit")}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
