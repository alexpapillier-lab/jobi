import { Button } from "../ui";
import { CheckIcon } from "../icons";
import { tr } from "../../i18n/preklad";

/**
 * Asistent postupu v detailu zakázky.
 *
 * Řádek kroků od přijetí po předání se zvýrazněným dalším krokem a jedním
 * tlačítkem, které tam skočí. Nový člověk u pultu nemusí vědět, co po čem
 * následuje – vidí, kde zakázka je a co je na řadě. Kroky se odškrtávají
 * z dat zakázky, nic se zvlášť neukládá.
 *
 * Inspirace: MyRepair má „Postup 1/8" s dalším krokem; tam je to pevná
 * osmikroková pipeline. Tady je kroků méně a dva jsou nepovinné (fotky,
 * nabídka), protože ne každá oprava je potřebuje a povinný krok, který se
 * nedá splnit, by asistenta znehodnotil.
 */
export type KrokPostupu = {
  id: string;
  label: string;
  hotovo: boolean;
  /** Nepovinný krok se nezapočítá do „dalšího kroku", ale jde na něj skočit. */
  volitelny?: boolean;
  /** Text tlačítka u dalšího kroku. */
  akce?: string;
  /** Co udělat po kliknutí (obvykle sjet na kartu). */
  onAkce?: () => void;
  /** Krátká poznámka místo tlačítka, když akce nemá smysl (čeká se na zákazníka). */
  poznamka?: string;
};

export function PostupZakazky({ kroky, onSkryt }: {
  kroky: KrokPostupu[];
  /** Křížek vpravo: uživatel už asistenta nepotřebuje. Vypíná ho natrvalo (předvolba), ne jen pro tuhle zakázku. */
  onSkryt?: () => void;
}) {
  const hotovych = kroky.filter((k) => k.hotovo).length;
  const dalsi = kroky.find((k) => !k.hotovo && !k.volitelny);
  // Všechno povinné hotové: asistent už nemá co radit a jen by zabíral místo.
  if (!dalsi) return null;

  return (
    <div
      role="group"
      className="postup-zakazky"
      aria-label={tr("Postup zakázky, hotovo {hotovych} z {pocet}", { hotovych, pocet: kroky.length })}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 12,
        flexWrap: "wrap",
        padding: "10px 14px",
        borderRadius: 12,
        border: "1px solid var(--border)",
        background: "var(--panel-2)",
        marginBottom: 16,
      }}
    >
      {/* Základ `auto`: když se kroky nevejdou na řádek, zaberou celou šířku a další krok jde pod ně. */}
      <ol style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", listStyle: "none", margin: 0, padding: 0, flex: "1 1 auto", minWidth: 0 }}>
        {kroky.map((k, i) => {
          const jeDalsi = k.id === dalsi.id;
          return (
            <li key={k.id} style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span
                aria-hidden
                style={{
                  width: 22,
                  height: 22,
                  borderRadius: "50%",
                  display: "grid",
                  placeItems: "center",
                  fontSize: 11,
                  fontWeight: 800,
                  flexShrink: 0,
                  background: k.hotovo ? "var(--success-strong)" : jeDalsi ? "var(--accent)" : "transparent",
                  color: k.hotovo ? "#fff" : jeDalsi ? "var(--accent-fg)" : "var(--muted)",
                  border: k.hotovo || jeDalsi ? "none" : "2px solid var(--border)",
                }}
              >
                {k.hotovo ? <CheckIcon size={12} color="#fff" /> : i + 1}
              </span>
              <span
                className="postup-zakazky__popis"
                style={{
                  fontSize: 12,
                  fontWeight: jeDalsi ? 800 : 600,
                  color: k.hotovo ? "var(--muted)" : jeDalsi ? "var(--text)" : "var(--muted)",
                  textDecoration: k.hotovo ? "line-through" : "none",
                  whiteSpace: "nowrap",
                }}
              >
                {k.label}
                {k.volitelny && !k.hotovo && <span style={{ fontWeight: 500 }}> {tr("· nepovinné")}</span>}
              </span>
              {i < kroky.length - 1 && (
                <span aria-hidden className="postup-zakazky__spojka" style={{ width: 14, height: 2, background: "var(--border)", flexShrink: 0 }} />
              )}
            </li>
          );
        })}
      </ol>

      <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
        <span style={{ fontSize: 12, color: "var(--muted)", whiteSpace: "nowrap" }}>{tr("Další krok")}</span>
        {dalsi.onAkce && dalsi.akce ? (
          <Button size="sm" variant="primary" onClick={dalsi.onAkce}>{dalsi.akce}</Button>
        ) : (
          <span style={{ fontSize: 12, fontWeight: 700, color: "var(--text)" }}>{dalsi.poznamka ?? dalsi.label}</span>
        )}
        {onSkryt && (
          <button
            type="button"
            onClick={onSkryt}
            aria-label={tr("Skrýt asistenta postupu")}
            title={tr("Skrýt asistenta postupu (znovu zapnete v Nastavení → Rozhraní)")}
            style={{
              marginLeft: 4,
              width: 28,
              height: 28,
              borderRadius: 6,
              border: "none",
              background: "transparent",
              color: "var(--muted)",
              cursor: "pointer",
              fontSize: 16,
              lineHeight: 1,
              display: "grid",
              placeItems: "center",
            }}
          >
            ×
          </button>
        )}
      </div>
    </div>
  );
}

/** Sjede na kartu v detailu a na okamžik ji zvýrazní, aby bylo jasné, kam se skočilo. */
export function sjetNaKartu(id: string): void {
  const el = document.getElementById(id);
  if (!el) return;
  el.scrollIntoView({ behavior: "smooth", block: "start" });
  el.style.transition = "box-shadow 0.2s ease";
  el.style.boxShadow = "0 0 0 3px var(--accent-soft)";
  window.setTimeout(() => { el.style.boxShadow = ""; }, 1400);
}
