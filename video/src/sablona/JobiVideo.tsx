import type { CSSProperties } from "react";
import {
  AbsoluteFill, Audio, Freeze, Img, interpolate, OffthreadVideo, Sequence, spring, staticFile, useCurrentFrame, useVideoConfig,
} from "remotion";
import { TARIFY } from "../../../src/lib/cenik";
import { FORMATY } from "../logika/format";
import { kameraVeSnimku, kurzorVeSnimku, type Osa, type Usek } from "../logika/osa";
import type { FormatId, Rezim, Titulek } from "../logika/typy";
import { BARVY, nactiPismo, PISMO } from "./znacka";

nactiPismo();

export type VideoProps = {
  scenarId: string;
  rezim: Rezim;
  formatId: FormatId;
  zaznam: string;
  viewport: { width: number; height: number };
  osa: Osa | null;
  /** Licencovaná hudba v video/public/audio/ (volitelné). */
  hudba?: string;
  /** Zvuk kliknutí v video/public/audio/ (volitelné). */
  zvukKliku?: string;
};

/** Zkušební doba jako na webu (appjobi.com, sekce Ceník). */
const ZKUSEBNI_DNY = 30;
const nejnizsiCena = Math.min(...TARIFY.map((t) => t.cena));
const kc = (n: number) => `${n.toLocaleString("cs-CZ")}\u00a0Kč`;

export function JobiVideo(p: VideoProps) {
  const { fps } = useVideoConfig();
  if (!p.osa) return <AbsoluteFill style={{ background: BARVY.plocha }} />;
  const osa = p.osa;
  return (
    <AbsoluteFill style={{ background: BARVY.plocha, fontFamily: PISMO, color: BARVY.inkoust }}>
      <Pozadi />
      {osa.uvod > 0 && osa.uvodText && (
        <Sequence durationInFrames={osa.uvod + 10} name="Úvod">
          <Uvod nadpis={osa.uvodText.nadpis} text={osa.uvodText.text} delka={osa.uvod + 10} formatId={p.formatId} />
        </Sequence>
      )}
      <Sequence from={osa.uvod} durationInFrames={osa.obsah} name="Aplikace">
        <Obsah {...p} osa={osa} />
      </Sequence>
      {osa.zaver > 0 && (
        <Sequence from={osa.uvod + osa.obsah} durationInFrames={osa.zaver} name="Závěr">
          <Zaver nadpis={osa.zaverText?.nadpis} formatId={p.formatId} />
        </Sequence>
      )}
      {p.hudba && <Audio src={staticFile(p.hudba)} volume={(f) => interpolate(f, [0, fps, osa.celkem - 2 * fps, osa.celkem], [0, 0.5, 0.5, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" })} />}
      {p.zvukKliku && osa.kliky.map((k, i) => (
        <Sequence key={i} from={k.snimek} durationInFrames={fps}>
          <Audio src={staticFile(p.zvukKliku!)} volume={0.35} />
        </Sequence>
      ))}
    </AbsoluteFill>
  );
}

function Pozadi() {
  return (
    <AbsoluteFill
      style={{
        background: `radial-gradient(60% 55% at 85% 0%, rgba(46,200,255,.22), transparent 70%),
          radial-gradient(50% 50% at 0% 100%, rgba(46,200,255,.14), transparent 70%), ${BARVY.plocha}`,
      }}
    />
  );
}

function LogoJobi({ velikost }: { velikost: number }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: velikost * 0.28 }}>
      <div style={{ width: velikost, height: velikost, borderRadius: velikost * 0.26, background: BARVY.inkoust, display: "grid", placeItems: "center" }}>
        <Img src={staticFile("logo.svg")} style={{ width: velikost * 0.62, height: velikost * 0.62 }} />
      </div>
      {/* Logo a samostatný název značky je vždy „jobi“. */}
      <span style={{ fontSize: velikost * 0.78, fontWeight: 600, letterSpacing: "-0.02em", fontStretch: "88%" }}>jobi</span>
    </div>
  );
}

function Uvod({ nadpis, text, delka, formatId }: { nadpis: string; text?: string; delka: number; formatId: FormatId }) {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fmt = FORMATY[formatId];
  const vstup = spring({ frame: f, fps, config: { damping: 200 } });
  const vystup = interpolate(f, [delka - 12, delka], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const nadpisVstup = spring({ frame: f - 6, fps, config: { damping: 200 } });
  return (
    <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", opacity: vystup, gap: 36, padding: 80, textAlign: "center" }}>
      <div style={{ transform: `scale(${0.9 + 0.1 * vstup})`, opacity: vstup }}>
        <LogoJobi velikost={fmt.id === "16x9" ? 76 : 88} />
      </div>
      <div style={{ opacity: nadpisVstup, transform: `translateY(${(1 - nadpisVstup) * 24}px)` }}>
        <div style={{ fontSize: fmt.pismo.nadpis * 1.25, fontWeight: 600, letterSpacing: "-0.025em", lineHeight: 1.08, fontStretch: "88%", maxWidth: fmt.sirka - 160 }}>{nadpis}</div>
        {text && <div style={{ marginTop: 18, fontSize: fmt.pismo.text * 1.1, color: BARVY.text2, lineHeight: 1.35 }}>{text}</div>}
      </div>
    </AbsoluteFill>
  );
}

function Zaver({ nadpis, formatId }: { nadpis?: string; formatId: FormatId }) {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fmt = FORMATY[formatId];
  const k = (zpozdeni: number) => spring({ frame: f - zpozdeni, fps, config: { damping: 200 } });
  const prvek = (zpozdeni: number): CSSProperties => ({ opacity: k(zpozdeni), transform: `translateY(${(1 - k(zpozdeni)) * 22}px)` });
  return (
    <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", gap: 34, padding: 80, textAlign: "center" }}>
      <div style={prvek(0)}><LogoJobi velikost={fmt.id === "16x9" ? 84 : 96} /></div>
      {nadpis && <div style={{ ...prvek(5), fontSize: fmt.pismo.nadpis * 1.15, fontWeight: 600, letterSpacing: "-0.025em", lineHeight: 1.1, fontStretch: "88%", maxWidth: fmt.sirka - 160 }}>{nadpis}</div>}
      <div style={{ ...prvek(10), fontSize: fmt.pismo.text * 1.15, color: BARVY.text2 }}>
        {ZKUSEBNI_DNY} dní zdarma, potom od {kc(nejnizsiCena)} měsíčně
      </div>
      <div style={{ ...prvek(15), background: BARVY.inkoust, color: "#fff", borderRadius: 999, padding: "16px 34px", fontSize: fmt.pismo.text * 1.15, fontWeight: 600, letterSpacing: "0.01em" }}>
        appjobi.com
      </div>
    </AbsoluteFill>
  );
}

function Obsah(p: VideoProps & { osa: Osa }) {
  const fl = useCurrentFrame();
  const { fps } = useVideoConfig();
  const osa = p.osa;
  const f = fl + osa.uvod;
  const fmt = FORMATY[p.formatId];
  const kam = kameraVeSnimku(osa, f);
  const vstup = spring({ frame: fl, fps, config: { damping: 200 } });
  const odchod = interpolate(fl, [osa.obsah - 10, osa.obsah], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const zdroj = staticFile(`zaznamy/${p.zaznam}/zaznam.mp4`);
  const kurzor = kurzorVeSnimku(osa, f, { x: p.viewport.width * 0.62, y: p.viewport.height * 0.72 });
  const posledniKlik = [...osa.kliky].reverse().find((k) => k.snimek <= f);
  const odKliku = posledniKlik ? f - posledniKlik.snimek : 99;
  const kx = (kurzor.x - kam.x) * kam.meritko, ky = (kurzor.y - kam.y) * kam.meritko;
  const stisk = odKliku < 6 ? interpolate(odKliku, [0, 2, 6], [1, 0.82, 1]) : 1;

  return (
    <AbsoluteFill>
      <Titulky osa={osa} f={f} formatId={p.formatId} />
      <div
        style={{
          position: "absolute", left: fmt.okno.x, top: fmt.okno.y, width: fmt.okno.w, height: fmt.okno.h,
          borderRadius: 22, overflow: "hidden", background: BARVY.papir,
          boxShadow: "0 1px 0 rgba(17,20,18,.06), 0 24px 60px -12px rgba(17,20,18,.28), 0 0 0 1px rgba(17,20,18,.08)",
          opacity: vstup * odchod, transform: `translateY(${(1 - vstup) * 40}px) scale(${0.96 + 0.04 * vstup})`,
        }}
      >
        <div
          style={{
            position: "absolute", left: 0, top: 0, width: p.viewport.width, height: p.viewport.height, transformOrigin: "0 0",
            transform: `scale(${kam.meritko}) translate(${-kam.x}px, ${-kam.y}px)`,
          }}
        >
          {osa.useky.map((u, i) => (
            <Sequence key={i} from={u.od - osa.uvod} durationInFrames={u.delka} layout="none">
              <Zaber usek={u} zdroj={zdroj} viewport={p.viewport} fps={fps} />
              {u.prolnuti && i > 0 && <Prolnuti predchozi={osa.useky[i - 1]} zdroj={zdroj} viewport={p.viewport} fps={fps} />}
            </Sequence>
          ))}
        </div>
        {osa.kliky.map((k, i) => {
          const d = f - k.snimek;
          if (d < 0 || d > 16) return null;
          const x = (k.x - kam.x) * kam.meritko, y = (k.y - kam.y) * kam.meritko;
          const r = interpolate(d, [0, 16], [10, 46]);
          return (
            <div key={i} style={{
              position: "absolute", left: x - r, top: y - r, width: 2 * r, height: 2 * r, borderRadius: "50%",
              border: `3px solid ${BARVY.znacka}`, opacity: interpolate(d, [0, 16], [0.9, 0]), background: "rgba(46,200,255,.12)",
            }} />
          );
        })}
        <svg width="30" height="30" viewBox="0 0 24 24" style={{ position: "absolute", left: kx - 4, top: ky - 3, transform: `scale(${stisk})`, transformOrigin: "4px 3px", filter: "drop-shadow(0 2px 3px rgba(0,0,0,.3))" }}>
          <path d="M4 3l15.5 8.6-6.6 1.9-3.2 6.4z" fill={BARVY.inkoust} stroke="#fff" strokeWidth="1.6" strokeLinejoin="round" />
        </svg>
      </div>
    </AbsoluteFill>
  );
}

function Zaber({ usek, zdroj, viewport, fps }: { usek: Usek; zdroj: string; viewport: { width: number; height: number }; fps: number }) {
  const styl: CSSProperties = { position: "absolute", left: 0, top: 0, width: viewport.width, height: viewport.height };
  const video = <OffthreadVideo src={zdroj} startFrom={Math.round(usek.zdroj * fps)} playbackRate={usek.rychlost || 1} muted style={styl} />;
  return usek.rychlost === 0 ? <Freeze frame={0}>{video}</Freeze> : video;
}

/** Prolnutí: poslední snímek předchozího úseku přes nový během 10 snímků zmizí. */
function Prolnuti({ predchozi, zdroj, viewport, fps }: { predchozi: Usek; zdroj: string; viewport: { width: number; height: number }; fps: number }) {
  const f = useCurrentFrame();
  if (f > 10) return null;
  const konec = predchozi.zdroj + (predchozi.rychlost ? (predchozi.delka / fps) * predchozi.rychlost : 0);
  return (
    <div style={{ position: "absolute", inset: 0, opacity: interpolate(f, [0, 10], [1, 0]) }}>
      <Freeze frame={0}>
        <OffthreadVideo src={zdroj} startFrom={Math.max(0, Math.round(konec * fps) - 1)} muted style={{ position: "absolute", left: 0, top: 0, width: viewport.width, height: viewport.height }} />
      </Freeze>
    </div>
  );
}

function Titulky({ osa, f, formatId }: { osa: Osa; f: number; formatId: FormatId }) {
  const fmt = FORMATY[formatId];
  const t = osa.titulky.find((x) => f >= x.od && f < x.do);
  if (!t) return null;
  return <TitulekBlok key={t.od} titulek={t.titulek} od={t.od} doo={t.do} f={f} fmt={fmt} />;
}

function TitulekBlok({ titulek, od, doo, f, fmt }: { titulek: Titulek; od: number; doo: number; f: number; fmt: (typeof FORMATY)[FormatId] }) {
  const { fps } = useVideoConfig();
  const vstup = spring({ frame: f - od, fps, config: { damping: 200 } });
  const textVstup = spring({ frame: f - od - 4, fps, config: { damping: 200 } });
  const vystup = interpolate(f, [doo - 8, doo], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  return (
    <div style={{
      position: "absolute", left: fmt.titulky.x, top: fmt.titulky.y, width: fmt.titulky.w, height: fmt.titulky.h,
      display: "flex", flexDirection: "column", justifyContent: "center", alignItems: "center", textAlign: "center", opacity: vystup,
    }}>
      <div style={{ fontSize: fmt.pismo.nadpis, fontWeight: 600, letterSpacing: "-0.025em", lineHeight: 1.08, fontStretch: "88%", opacity: vstup, transform: `translateY(${(1 - vstup) * 18}px)` }}>
        {titulek.nadpis}
      </div>
      {titulek.text && (
        <div style={{ marginTop: 12, fontSize: fmt.pismo.text, color: BARVY.text2, lineHeight: 1.3, opacity: textVstup, transform: `translateY(${(1 - textVstup) * 14}px)` }}>
          {titulek.text}
        </div>
      )}
    </div>
  );
}
