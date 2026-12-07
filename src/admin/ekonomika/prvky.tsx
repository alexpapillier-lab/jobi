/** Stavební prvky Ekonomiky: metodika v popoveru, velké ukazatele, graf toku, pruhy, volba období. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { kc } from "../format";
import { nastavParametry, type Cesta } from "../smerovani";
import { mesiceObdobi, nazevMesice, posunObdobi, type DruhObdobi, type Mesic, type Obdobi } from "./model";

/** Částka v původní měně („25,00 USD“). */
export const vMene = (c: number | null, mena: string) => (c === null ? "–" : mena === "CZK" ? kc(c) : `${c.toLocaleString("cs-CZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}\u00a0${mena}`);
/** Kč s haléři jen u malých částek (sazby, odhady). */
export const kcPresne = (n: number) => (Math.abs(n) < 100 && n !== Math.round(n) ? `${n.toLocaleString("cs-CZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}\u00a0Kč` : kc(n));
export const procento = (x: number | null, des = 0) => (x === null ? "–" : `${(x * 100).toLocaleString("cs-CZ", { maximumFractionDigits: des, minimumFractionDigits: des })}\u00a0%`);
/** Zkrácené Kč do grafu („12,4 tis.“). */
export const kcOsa = (n: number) => (Math.abs(n) >= 1_000_000 ? `${(n / 1_000_000).toLocaleString("cs-CZ", { maximumFractionDigits: 1 })} mil.` : Math.abs(n) >= 1000 ? `${(n / 1000).toLocaleString("cs-CZ", { maximumFractionDigits: 1 })} tis.` : String(Math.round(n)));

/** Metodika v popoveru „i“ – zavře se klikem mimo a Escapem. */
export function Info({ nadpis, children, vpravo }: { nadpis: string; children: ReactNode; vpravo?: boolean }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const zavri = (e: Event) => {
      const el = ref.current;
      if (!el?.open) return;
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !el.contains(e.target as Node)) el.open = false;
    };
    document.addEventListener("mousedown", zavri);
    document.addEventListener("keydown", zavri);
    return () => { document.removeEventListener("mousedown", zavri); document.removeEventListener("keydown", zavri); };
  }, []);
  return (
    <details className="ek-info" ref={ref} data-vpravo={vpravo ? "" : undefined} onClick={(e) => e.stopPropagation()}>
      <summary aria-label={`Jak se počítá: ${nadpis}`} title={`Jak se počítá: ${nadpis}`} onClick={(e) => e.stopPropagation()}>i</summary>
      <div className="ek-info-obsah" role="note"><b>{nadpis}</b>{children}</div>
    </details>
  );
}

export function Delta({ ted, pred, vyssiJeLepsi = true, procentne = true }: { ted: number | null; pred: number | null; vyssiJeLepsi?: boolean; procentne?: boolean }) {
  if (ted === null || pred === null) return null;
  const rozdil = ted - pred;
  if (Math.abs(rozdil) < 0.5) return <span className="ek-delta" title="Beze změny proti předchozímu období">0 %</span>;
  const smer = (rozdil > 0) === vyssiJeLepsi ? "dobre" : "spatne";
  const text = procentne && pred !== 0 ? `${rozdil > 0 ? "+" : "−"}${Math.abs(Math.round((rozdil / Math.abs(pred)) * 100))} %` : `${rozdil > 0 ? "+" : "−"}${kc(Math.abs(rozdil))}`;
  return <span className="ek-delta" data-smer={smer} title={`Předchozí období: ${kc(pred)}`}>{text}</span>;
}

export function Hero({ nazev, barva, hodnota, ton, neni, pata, href, info }: { nazev: string; barva?: string; hodnota: ReactNode; ton?: "ok" | "problem"; neni?: string | null; pata?: ReactNode; href?: string; info?: ReactNode }) {
  const obsah = (
    <>
      <span className="ek-hero-nazev">{barva && <i style={{ background: barva }} />}{nazev}{info}</span>
      {neni ? <span className="ek-hero-hodnota" data-neni>{neni}</span> : <span className="ek-hero-hodnota" data-ton={ton}>{hodnota}</span>}
      <span className="ek-hero-pata">{pata}</span>
    </>
  );
  return href ? <a href={href}>{obsah}</a> : <div>{obsah}</div>;
}

export function Mini({ nazev, hodnota, neni, href, info }: { nazev: string; hodnota: ReactNode; neni?: string | null; href?: string; info?: ReactNode }) {
  const obsah = <><span>{nazev}{info}</span>{neni ? <strong data-neni>{neni}</strong> : <strong>{hodnota}</strong>}</>;
  return href ? <a href={href}>{obsah}</a> : <div>{obsah}</div>;
}

export function Pruh({ nazev, pozn, castka, podil, druh, href, onClick, mimo, segmenty }: { nazev: ReactNode; pozn?: ReactNode; castka: ReactNode; podil: number; druh?: "prijem" | "odhad"; href?: string; onClick?: () => void; mimo?: boolean; segmenty?: { podil: number; druh?: "prijem" | "odhad" | "limit" }[] }) {
  const obsah = (
    <>
      <span className="ek-pruh-nazev">{nazev}{pozn && <small>{pozn}</small>}</span>
      <span className="ek-pruh-castka">{castka}</span>
      <span className="ek-pruh-lista" aria-hidden="true">
        {segmenty ? segmenty.map((s, i) => <i key={i} data-druh={s.druh} style={{ width: `${Math.max(0, Math.min(100, s.podil * 100))}%` }} />)
          : <i data-druh={druh} style={{ width: `${Math.max(0, Math.min(100, podil * 100))}%` }} />}
      </span>
    </>
  );
  if (href) return <a className="ek-pruh" href={href} data-mimo={mimo ? "" : undefined}>{obsah}</a>;
  if (onClick) return <button type="button" className="ek-pruh" onClick={onClick} data-mimo={mimo ? "" : undefined}>{obsah}</button>;
  return <div className="ek-pruh" data-mimo={mimo ? "" : undefined}>{obsah}</div>;
}

const DRUHY: { id: DruhObdobi; nazev: string }[] = [{ id: "mesic", nazev: "Měsíc" }, { id: "ctvrtleti", nazev: "Čtvrtletí" }, { id: "rok", nazev: "Rok" }, { id: "vlastni", nazev: "Vlastní" }];

/** Volba období: druh + šipky; vlastní období dvěma měsíci. Stav je v adrese (o, k, od, do). */
export function VolbaObdobi({ cesta, o }: { cesta: Cesta; o: Obdobi }) {
  const posun = (smer: 1 | -1) => {
    const n = posunObdobi(o, smer);
    nastavParametry(cesta, o.druh === "vlastni" ? { od: n.od, do: n.do } : { k: n.od });
  };
  return (
    <>
      <div className="ow-segment" role="group" aria-label="Délka období">
        {DRUHY.map((d) => <button key={d.id} type="button" aria-pressed={o.druh === d.id} onClick={() => nastavParametry(cesta, d.id === "vlastni" ? { o: "vlastni", od: o.od, do: o.do, k: null } : { o: d.id === "mesic" ? null : d.id, k: o.do, od: null, do: null })}>{d.nazev}</button>)}
      </div>
      <div className="ek-obdobi">
        <button type="button" onClick={() => posun(-1)} aria-label="Předchozí období">‹</button>
        {o.druh === "vlastni" ? (
          <>
            <input type="month" aria-label="Od měsíce" value={o.od} onChange={(e) => e.target.value && nastavParametry(cesta, { od: e.target.value })} />
            <i>–</i>
            <input type="month" aria-label="Do měsíce" value={o.do} onChange={(e) => e.target.value && nastavParametry(cesta, { do: e.target.value })} />
          </>
        ) : <b aria-live="polite">{o.nazev}</b>}
        <button type="button" onClick={() => posun(1)} aria-label="Další období">›</button>
      </div>
    </>
  );
}

export type BodToku = { mesic: Mesic; prijmy: number; naklady: number; ocekavane: number; vysledek: number | null; mimo?: boolean; neuplny?: boolean };

/** Graf toku: příjmy × náklady (doložené + šrafované očekávané) a čára výsledku. Tooltip myší i klávesnicí. */
export function GrafToku({ body, popisPrijmu, popisNakladu }: { body: readonly BodToku[]; popisPrijmu: string; popisNakladu: string }) {
  const [aktivni, setAktivni] = useState<number | null>(null);
  const W = 720, H = 230, L = 46, T = 8, B = 22;
  const ph = H - T - B, pw = W - L;
  const hodnoty = body.flatMap((b) => [b.prijmy, b.naklady + b.ocekavane, b.vysledek ?? 0]);
  const maxV = Math.max(1, ...hodnoty), minV = Math.min(0, ...hodnoty);
  const krok = hezkyKrok((maxV - minV) / 4);
  const top = Math.ceil(maxV / krok) * krok, dno = Math.floor(minV / krok) * krok;
  const y = (v: number) => T + ((top - v) / (top - dno || 1)) * ph;
  const sirka = pw / Math.max(1, body.length);
  const bw = Math.min(18, sirka * 0.3);
  const cary: number[] = [];
  for (let v = dno; v <= top + 0.001; v += krok) cary.push(v);
  const vys = body.map((b, i) => (b.vysledek === null ? null : [L + sirka * i + sirka / 2, y(b.vysledek)] as const));
  const cesta = vys.reduce((s, p, i) => (p ? `${s}${s && vys[i - 1] ? " L" : " M"}${p[0].toFixed(1)},${p[1].toFixed(1)}` : s), "").trim();
  const a = aktivni !== null ? body[aktivni] : null;
  return (
    <div className="ek-graf" onMouseLeave={() => setAktivni(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`Graf ${body.length} měsíců: příjmy, náklady a výsledek`}>
        <defs><pattern id="ek-sraf" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="2" height="5" fill="currentColor" opacity="0.28" /></pattern></defs>
        <g className="mrizka">{cary.map((v) => <line key={v} x1={L} x2={W} y1={y(v)} y2={y(v)} />)}</g>
        <g className="osa">{cary.map((v) => <text key={v} x={L - 8} y={y(v) + 4} textAnchor="end">{kcOsa(v)}</text>)}</g>
        <line className="nula" x1={L} x2={W} y1={y(0)} y2={y(0)} />
        {body.map((b, i) => {
          const x = L + sirka * i;
          const stred = x + sirka / 2;
          return (
            <g key={b.mesic} data-mimo={b.mimo ? "" : undefined}>
              <rect className="sloupec-hit" x={x + 1} y={T} width={sirka - 2} height={ph} rx={4} data-aktivni={aktivni === i ? "" : undefined} tabIndex={0}
                aria-label={`${nazevMesice(b.mesic)}: příjmy ${kc(b.prijmy)}, náklady ${kc(b.naklady)}${b.ocekavane ? `, očekávané ${kc(b.ocekavane)}` : ""}${b.vysledek !== null ? `, výsledek ${kc(b.vysledek)}` : ""}`}
                onMouseEnter={() => setAktivni(i)} onFocus={() => setAktivni(i)} onBlur={() => setAktivni(null)} />
              <rect className="prijem" x={stred - bw - 1} y={y(Math.max(0, b.prijmy))} width={bw} height={Math.max(0, y(0) - y(b.prijmy))} rx={2} pointerEvents="none" />
              <rect className="naklad" x={stred + 1} y={y(b.naklady)} width={bw} height={Math.max(0, y(0) - y(b.naklady))} rx={2} pointerEvents="none" />
              {b.ocekavane > 0 && <rect className="ocekavany" x={stred + 1} y={y(b.naklady + b.ocekavane)} width={bw} height={Math.max(0, y(b.naklady) - y(b.naklady + b.ocekavane))} rx={2} pointerEvents="none" style={{ color: "var(--text)" }} />}
              <text className="osa" x={stred} y={H - 6} textAnchor="middle" style={{ fill: "var(--ow-faint)", fontSize: 11 }}>{body.length > 8 && i % 2 && i !== body.length - 1 ? "" : nazevMesice(b.mesic, true)}</text>
            </g>
          );
        })}
        {cesta && <path className="vysledek" d={cesta} pointerEvents="none" />}
        {vys.map((p, i) => p && <circle key={i} className="bod" cx={p[0]} cy={p[1]} r={aktivni === i ? 4 : 2.8} data-zaporny={(body[i].vysledek ?? 0) < 0 ? "" : undefined} pointerEvents="none" />)}
      </svg>
      {a && (
        <div className="ek-graf-tip" role="status" style={aktivni! > body.length / 2 ? { right: `${((body.length - aktivni!) / body.length) * 92}%` } : { left: `${(L / W) * 100 + ((aktivni! + 1) / body.length) * 92}%` }}>
          <b>{nazevMesice(a.mesic)}{a.neuplny ? " · probíhá" : ""}</b>
          <div><span><i style={{ background: "var(--ek-prijem)" }} />{popisPrijmu}</span>{kc(a.prijmy)}</div>
          <div><span><i style={{ background: "var(--ek-naklad)" }} />{popisNakladu}</span>{kc(a.naklady)}</div>
          {a.ocekavane > 0 && <div><span><i style={{ background: "var(--ek-sraf)" }} />očekávané</span>{kc(a.ocekavane)}</div>}
          <div style={{ marginTop: 4, paddingTop: 4, borderTop: "1px solid var(--ow-line-soft)" }}><span>Výsledek</span><b style={{ margin: 0, color: a.vysledek !== null && a.vysledek < 0 ? "var(--ow-bad)" : undefined }}>{a.vysledek === null ? "–" : kc(a.vysledek)}</b></div>
        </div>
      )}
      <div className="ek-legenda" style={{ padding: "6px 0 0" }}>
        <span><i data-druh="prijem" />{popisPrijmu}</span><span><i data-druh="naklad" />{popisNakladu}</span><span><i data-druh="ocekavany" />očekávané, nepotvrzené</span><span><i data-druh="vysledek" />výsledek</span>
      </div>
    </div>
  );
}
function hezkyKrok(x: number): number {
  if (x <= 0) return 1;
  const rad = 10 ** Math.floor(Math.log10(x));
  for (const k of [1, 2, 2.5, 5, 10]) if (k * rad >= x) return k * rad;
  return 10 * rad;
}

/** Sparkline (MRR) – jen tvar, přesné hodnoty jsou v tabulce vedle. */
export function Sparkline({ hodnoty }: { hodnoty: readonly (number | null)[] }) {
  const platne = hodnoty.map((v, i) => [i, v] as const).filter((x): x is readonly [number, number] => x[1] !== null);
  if (platne.length < 2) return null;
  const max = Math.max(...platne.map((x) => x[1])), min = Math.min(...platne.map((x) => x[1]));
  const W = 300, H = 56;
  const x = (i: number) => (i / Math.max(1, hodnoty.length - 1)) * W;
  const y = (v: number) => H - 4 - ((v - min) / (max - min || 1)) * (H - 10);
  const d = platne.map(([i, v], k) => `${k ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  return (
    <svg className="ek-sparkline" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
      <path className="plocha" d={`${d} L${x(platne[platne.length - 1][0])},${H} L${x(platne[0][0])},${H} Z`} />
      <path d={d} />
    </svg>
  );
}

export const mesiceGrafu = (o: Obdobi): Mesic[] => {
  const m = mesiceObdobi(o);
  if (m.length >= 6) return m.slice(-24);
  const out: Mesic[] = [];
  const [r, mm] = o.do.split("-").map(Number);
  for (let i = 11; i >= 0; i--) { const d = new Date(r, mm - 1 - i, 1); out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`); }
  return out;
};
