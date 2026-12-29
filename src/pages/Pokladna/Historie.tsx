import { useMemo } from "react";
import { ZPUSOB_TEXT, souhrnPohybu, stornovane, type PohybPokladny } from "../../lib/pokladna";
import { STAV_TEXT, trzbaKReseni, type EetTrzba } from "../../lib/eet";
import { cas, denNadpis, kc } from "./format";
import { barvaEet, textDruhu } from "./pohybDetail";

function mistniDen(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Barevná tečka podle druhu – rychlá orientace v dlouhém seznamu. */
function barvaDruhu(p: PohybPokladny): string {
  if (p.druh === "storno" || p.druh === "rozdil" || p.druh === "vratka") return "var(--muted)";
  if (p.druh === "prevod") return "var(--accent)";
  return p.smer === "prijem" ? "var(--success, #16a34a)" : "var(--danger, #dc2626)";
}

/** Značka EET v řádku: jen barevná ikonka, podrobnosti jsou v detailu platby. */
function ZnackaEet({ t }: { t: EetTrzba }) {
  const problem = trzbaKReseni(t);
  const barva = barvaEet(t);
  const znak = t.stav === "potvrzeno" ? "✓" : problem ? "!" : t.stav === "zruseno" ? "–" : "…";
  const text = `EET: ${STAV_TEXT[t.stav]}${t.prostredi === "playground" ? " (Playground – zkušební)" : ""}`;
  return (
    <span title={text} aria-label={text} style={{ width: 20, height: 20, borderRadius: 999, border: `1.5px solid ${barva}`, color: barva, fontSize: 11, fontWeight: 900, display: "inline-flex", alignItems: "center", justifyContent: "center", boxSizing: "border-box" }}>
      {znak}
    </span>
  );
}

/**
 * Historie pohybů po dnech. Každý řádek: čas, co to bylo (druh, kategorie,
 * zakázka), kdo, částka ve sloupci. Klepnutí otevře detail platby (EET, vrácení,
 * storno). Stornovaný pohyb je přeškrtnutý a jeho storno je
 * hned pod ním vidět jako samostatný řádek.
 */
export function Historie({
  pohyby,
  nazevPokladny,
  ukazatPokladnu,
  jmeno,
  kodZakazky,
  onOpenTicket,
  onDetail,
  eet,
  nacitam,
}: {
  pohyby: PohybPokladny[];
  nazevPokladny: (id: string) => string;
  ukazatPokladnu: boolean;
  jmeno: (userId: string | null) => string | null;
  kodZakazky: (ticketId: string) => string | null;
  onOpenTicket: (ticketId: string) => void;
  /** Klepnutí na řádek: detail platby (EET, vrácení, storno). */
  onDetail: (p: PohybPokladny) => void;
  /** Tržby EET podle id pohybu. */
  eet?: Map<string, EetTrzba>;
  nacitam: boolean;
}) {
  const zrusene = useMemo(() => stornovane(pohyby), [pohyby]);
  const dny = useMemo(() => {
    const m = new Map<string, PohybPokladny[]>();
    for (const p of pohyby) {
      const d = mistniDen(p.createdAt);
      m.set(d, [...(m.get(d) ?? []), p]);
    }
    return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [pohyby]);

  /* Pevné sloupce: tečka, čas, popis, [EET], částka zarovnaná vpravo, šipka – částky jsou pod sebou. */
  const sEet = !!eet?.size;
  const sloupce = `8px 40px minmax(0, 1fr)${sEet ? " 20px" : ""} 128px 10px`;

  if (!nacitam && pohyby.length === 0) {
    return <div style={{ padding: "28px 8px", textAlign: "center", color: "var(--muted)", fontSize: 14 }}>V tomhle období se nic nezapsalo.</div>;
  }

  return (
    <div style={{ display: "grid", gap: 18 }}>
      {dny.map(([den, xs]) => {
        const s = souhrnPohybu(xs);
        return (
          <section key={den} style={{ display: "grid", gap: 6 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8, flexWrap: "wrap", padding: "0 4px" }}>
              <span style={{ fontWeight: 850, fontSize: 14 }}>{denNadpis(den)}</span>
              <span style={{ fontSize: 12, color: "var(--muted)" }}>
                tržba {kc(s.trzbaCelkem)}{s.vydaje ? ` · výdaje ${kc(s.vydaje)}` : ""}
              </span>
            </div>
            <div style={{ borderRadius: 14, border: "1px solid var(--border)", background: "var(--panel)", overflow: "hidden" }}>
              {xs.map((p, i) => {
                const zrusen = zrusene.has(p.id);
                const druh = textDruhu(p);
                const t = eet?.get(p.id);
                const kod = p.ticketId ? kodZakazky(p.ticketId) : null;
                const kdo = jmeno(p.createdBy);
                return (
                  <div
                    key={p.id}
                    role="button"
                    tabIndex={0}
                    aria-label={`Detail: ${p.kategorie ?? druh}, ${p.smer === "prijem" ? "+" : "−"}${kc(p.castka)}`}
                    onClick={() => onDetail(p)}
                    onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onDetail(p); } }}
                    className="pokladna-radek"
                    style={{ display: "grid", gridTemplateColumns: sloupce, alignItems: "center", gap: 12, padding: "10px 14px", borderTop: i === 0 ? "none" : "1px solid var(--border)", opacity: zrusen ? 0.85 : 1, cursor: "pointer" }}
                  >
                    <span aria-hidden style={{ width: 8, height: 8, borderRadius: 999, background: barvaDruhu(p) }} />
                    <span style={{ fontSize: 12, color: "var(--muted)", fontVariantNumeric: "tabular-nums" }}>{cas(p.createdAt)}</span>
                    <div style={{ minWidth: 0, display: "grid", gap: 2 }}>
                      <div style={{ fontWeight: 700, fontSize: 14, textDecoration: zrusen ? "line-through" : undefined, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {p.kategorie ? `${p.kategorie}` : druh}
                        {kod && p.ticketId ? (
                          <>
                            {" · "}
                            <button type="button" onClick={(e) => { e.stopPropagation(); onOpenTicket(p.ticketId!); }} style={{ border: "none", background: "none", padding: 0, color: "var(--accent-pismo, var(--accent))", fontWeight: 700, cursor: "pointer", fontFamily: "inherit", fontSize: "inherit" }}>{kod}</button>
                          </>
                        ) : null}
                      </div>
                      <div style={{ fontSize: 12, color: "var(--muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {[p.kategorie ? druh : null, p.popis, p.zpusob !== "cash" ? ZPUSOB_TEXT[p.zpusob] : null, ukazatPokladnu ? nazevPokladny(p.pokladnaId) : null, kdo].filter(Boolean).join(" · ")}
                      </div>
                    </div>
                    {sEet ? (t ? <ZnackaEet t={t} /> : <span />) : null}
                    <span style={{ fontWeight: 850, fontSize: 15, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap", textAlign: "right", color: p.smer === "prijem" ? "var(--success-text, var(--text))" : "var(--text)", textDecoration: zrusen ? "line-through" : undefined }}>
                      {p.smer === "prijem" ? "+" : "−"}{kc(p.castka)}
                    </span>
                    <span aria-hidden style={{ color: "var(--muted)", fontSize: 16 }}>›</span>
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
