import { useEffect, useState, type ComponentType } from "react";

/**
 * Stránka, jejíž kód se stahuje zvlášť (vlastní soubor JS), ne s prvním
 * načtením aplikace.
 *
 * Proč ne React.lazy: ten si chybu stažení pamatuje navždy a hodí ji do
 * společné ErrorBoundary – jedna nepovedená stránka (výpadek signálu) by
 * shodila celou aplikaci. Tady se chyba ukáže jen místo té stránky a jde
 * zkusit znovu. (Chrome si nepovedené stažení modulu pamatuje do obnovení
 * záložky, proto po druhém neúspěchu přibude tlačítko „Obnovit aplikaci“.) Když je kód už přednačtený (`prednacti`), stránka se
 * vykreslí hned v témže průchodu, bez probliknutí kostry.
 */
export type LinaStranka<P> = ComponentType<P> & {
  /** Začne stahovat kód stránky; opakované volání nic nestojí. */
  prednacti: () => Promise<void>;
};

export function linaStranka<P extends object>(zavadec: () => Promise<ComponentType<P>>): LinaStranka<P> {
  let Hotova: ComponentType<P> | null = null;
  let slib: Promise<void> | null = null;
  const nacti = (): Promise<void> =>
    (slib ??= zavadec().then(
      (K) => { Hotova = K; },
      (e) => { slib = null; throw e; },
    ));

  function Stranka(props: P) {
    const [, prekresli] = useState(0);
    const [selhalo, setSelhalo] = useState(false);
    const [pokusu, setPokusu] = useState(0);
    useEffect(() => {
      if (Hotova || selhalo) return;
      let zije = true;
      nacti().then(
        () => { if (zije) prekresli((n) => n + 1); },
        () => { if (zije) { setSelhalo(true); setPokusu((n) => n + 1); } },
      );
      return () => { zije = false; };
    }, [selhalo]);

    if (Hotova) {
      const K = Hotova;
      return <K {...props} />;
    }
    if (selhalo) {
      return (
        <div data-stranka-nacita="chyba" role="alert" style={{ padding: 32, display: "flex", flexDirection: "column", alignItems: "center", gap: 12, color: "var(--muted)", textAlign: "center" }}>
          <div>Stránku se nepodařilo načíst. Zkontrolujte připojení.</div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "center" }}>
            <button type="button" className="ui-btn ui-btn--soft" onClick={() => setSelhalo(false)}>Zkusit znovu</button>
            {pokusu > 1 && (
              <button type="button" className="ui-btn ui-btn--soft" onClick={() => window.location.reload()}>Obnovit aplikaci</button>
            )}
          </div>
        </div>
      );
    }
    return <KostraStranky />;
  }
  const S = Stranka as LinaStranka<P>;
  S.prednacti = () => nacti().catch(() => { /* zkusí se znovu při otevření */ });
  return S;
}

/**
 * Co je vidět, než dorazí kód stránky. Ukáže se až po chvilce
 * (`stranka-nacita` v ui.css) – rychlé stažení tak neproblikne.
 */
function KostraStranky() {
  return (
    <div data-stranka-nacita="" className="stranka-nacita" aria-busy="true" aria-label="Načítám stránku">
      <div className="stranka-nacita__radek" style={{ width: 220, height: 28 }} />
      <div className="stranka-nacita__radek" style={{ width: "100%", height: 44 }} />
      <div className="stranka-nacita__radek" style={{ width: "100%", height: 56 }} />
      <div className="stranka-nacita__radek" style={{ width: "100%", height: 56 }} />
      <div className="stranka-nacita__radek" style={{ width: "100%", height: 56 }} />
    </div>
  );
}

/**
 * Přednačte stránky jednu po druhé ve chvílích, kdy prohlížeč nemá co dělat.
 * Vrací funkci, která zbytek fronty zruší.
 */
export function prednactiVKlidu(stranky: Array<{ prednacti: () => Promise<void> }>, prodlevaMs = 1500): () => void {
  if (typeof window === "undefined") return () => {};
  let zruseno = false;
  const fronta = [...stranky];
  const vKlidu = (f: () => void) => {
    const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
    if (ric) ric(f, { timeout: 4000 });
    else setTimeout(f, 200);
  };
  const dalsi = () => {
    if (zruseno) return;
    const s = fronta.shift();
    if (!s) return;
    vKlidu(() => {
      if (zruseno) return;
      void s.prednacti().then(dalsi);
    });
  };
  const casovac = setTimeout(dalsi, prodlevaMs);
  return () => { zruseno = true; clearTimeout(casovac); };
}
