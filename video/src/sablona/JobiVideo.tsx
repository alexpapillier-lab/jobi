import type { CSSProperties, ReactNode } from "react";
import {
  AbsoluteFill, Audio, Freeze, Img, interpolate, OffthreadVideo, Sequence, spring, staticFile, useCurrentFrame, useVideoConfig,
} from "remotion";
import { TARIFY } from "../../../src/lib/cenik";
import { FORMATY, meziObdelniky, plynule, transformace, type Format, type Usporadani } from "../logika/format";
import { kameraVeSnimku, kurzorVeSnimku, scenaVeSnimku, type Osa, type Usek } from "../logika/osa";
import type { FormatId, Obdelnik, Rezim, Titulek } from "../logika/typy";
import { BARVY, nactiPismo, PISMO } from "./znacka";

nactiPismo();

type Rozmer = { width: number; height: number };

export type VideoProps = {
  scenarId: string;
  rezim: Rezim;
  formatId: FormatId;
  zaznam: string;
  viewport: Rozmer;
  /** Rozměr záznamu telefonu, pokud ho scénář má. */
  telefonViewport?: Rozmer | null;
  osa: Osa | null;
  /** Licencovaná hudba v video/public/audio/ (volitelné). */
  hudba?: string;
  /** Jemné vlastní zvuky (klik, přechod, zvýraznění) z video/public/audio/. */
  zvuky?: boolean;
};

/** Zkušební doba jako na webu (appjobi.com, sekce Ceník). */
const ZKUSEBNI_DNY = 30;
const nejnizsiCena = Math.min(...TARIFY.map((t) => t.cena));
const kc = (n: number) => `${n.toLocaleString("cs-CZ")}\u00a0Kč`;
const VYCHOZI_ZAVER = "Vytvořeno servisáky pro servisáky.";

const pruzina = (frame: number, fps: number, damping = 200) => spring({ frame, fps, config: { damping } });
const omez = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;

export function JobiVideo(p: VideoProps) {
  const { fps } = useVideoConfig();
  if (!p.osa) return <AbsoluteFill style={{ background: BARVY.plocha }} />;
  const osa = p.osa;
  return (
    <AbsoluteFill style={{ background: BARVY.plocha, fontFamily: PISMO, color: BARVY.inkoust }}>
      <Pozadi />
      {osa.uvod > 0 && osa.uvodText && (
        <Sequence durationInFrames={osa.uvod} name="Úvod">
          <Uvod nadpis={osa.uvodText.nadpis} text={osa.uvodText.text} delka={osa.uvod} fmt={FORMATY[p.formatId]} />
        </Sequence>
      )}
      <Sequence from={osa.uvod} durationInFrames={osa.obsah} name="Aplikace">
        <Obsah {...p} osa={osa} />
      </Sequence>
      {osa.zaver > 0 && (
        <Sequence from={osa.uvod + osa.obsah} durationInFrames={osa.zaver} name="Závěr">
          <Zaver nadpis={osa.zaverText?.nadpis ?? VYCHOZI_ZAVER} fmt={FORMATY[p.formatId]} />
        </Sequence>
      )}
      {p.hudba && (
        <Audio src={staticFile(p.hudba)} volume={(f) => interpolate(f, [0, fps, osa.celkem - 2 * fps, osa.celkem], [0, 0.45, 0.45, 0], omez)} />
      )}
      {p.zvuky && <Zvuky osa={osa} />}
    </AbsoluteFill>
  );
}

/** Jemné zvuky: klik, přechod mezi scénami a zvýraznění výsledku (vlastní, viz public/audio/README.md). */
function Zvuky({ osa }: { osa: Osa }) {
  const { fps } = useVideoConfig();
  const zvuk = (key: string, from: number, soubor: string, hlasitost: number) => (
    <Sequence key={key} from={Math.max(0, from)} durationInFrames={fps}>
      <Audio src={staticFile(`audio/${soubor}`)} volume={hlasitost} />
    </Sequence>
  );
  return (
    <>
      {osa.kliky.map((k, i) => zvuk(`k${i}`, k.snimek, "klik.wav", 0.5))}
      {osa.sceny.slice(1).filter((s, i) => s.prechod !== "strih" || s.rozvrzeni !== osa.sceny[i].rozvrzeni)
        .map((s, i) => zvuk(`p${i}`, s.od - 4, "prechod.wav", 0.35))}
      {osa.zvyrazneni.filter((z) => z.stitek).map((z, i) => zvuk(`z${i}`, z.od + 4, "zvyrazneni.wav", 0.4))}
      {osa.zaver > 0 && zvuk("zaver", osa.uvod + osa.obsah, "prechod.wav", 0.35)}
    </>
  );
}

function Pozadi() {
  const f = useCurrentFrame();
  // Pomalý pohyb barevných skvrn – pozadí žije, ale neruší.
  const a = Math.sin(f / 90) * 6, b = Math.cos(f / 110) * 5;
  return (
    <AbsoluteFill
      style={{
        background: `radial-gradient(60% 55% at ${85 + a}% ${0 + b}%, rgba(46,200,255,.22), transparent 70%),
          radial-gradient(50% 50% at ${0 - b}% ${100 + a}%, rgba(46,200,255,.14), transparent 70%), ${BARVY.plocha}`,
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

/** Nadpis, jehož slova vyjedou zespodu jedno po druhém (maska po slovech). */
function NadpisSlova({ text, f, velikost, zarovnani, zpozdeni = 0 }: { text: string; f: number; velikost: number; zarovnani: "stred" | "vlevo"; zpozdeni?: number }) {
  const { fps } = useVideoConfig();
  const slova = text.split(" ");
  return (
    <div style={{
      fontSize: velikost, fontWeight: 600, letterSpacing: "-0.03em", lineHeight: 1.06, fontStretch: "86%",
      display: "flex", flexWrap: "wrap", justifyContent: zarovnani === "stred" ? "center" : "flex-start", columnGap: velikost * 0.24,
    }}>
      {slova.map((s, i) => {
        const v = pruzina(f - zpozdeni - i * 2, fps);
        return (
          <span key={i} style={{ display: "inline-block", overflow: "hidden", paddingBottom: velikost * 0.1, marginBottom: -velikost * 0.1 }}>
            <span style={{ display: "inline-block", transform: `translateY(${(1 - v) * 110}%)` }}>{s}</span>
          </span>
        );
      })}
    </div>
  );
}

function Uvod({ nadpis, text, delka, fmt }: { nadpis: string; text?: string; delka: number; fmt: Format }) {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  const vstup = pruzina(f, fps);
  const vystup = interpolate(f, [delka - 8, delka], [1, 0], omez);
  const n = fmt.rozvrzeni.nahore.nadpis;
  return (
    <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", opacity: vystup, gap: 40, padding: 80, textAlign: "center" }}>
      <div style={{ transform: `scale(${0.9 + 0.1 * vstup})`, opacity: vstup }}>
        <LogoJobi velikost={fmt.id === "16x9" ? 76 : 92} />
      </div>
      <div style={{ maxWidth: fmt.sirka - 160 }}>
        <NadpisSlova text={nadpis} f={f} velikost={n * 1.2} zarovnani="stred" zpozdeni={5} />
        {text && <div style={{ marginTop: 18, fontSize: fmt.pismo.text * 1.1, color: BARVY.text2, lineHeight: 1.35, opacity: pruzina(f - 12, fps) }}>{text}</div>}
      </div>
    </AbsoluteFill>
  );
}

function Zaver({ nadpis, fmt }: { nadpis: string; fmt: Format }) {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  const k = (z: number) => pruzina(f - z, fps);
  const prvek = (z: number): CSSProperties => ({ opacity: k(z), transform: `translateY(${(1 - k(z)) * 26}px)` });
  const n = fmt.rozvrzeni.nahore.nadpis;
  return (
    <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", gap: fmt.id === "16x9" ? 40 : 52, padding: 70, textAlign: "center" }}>
      <div style={prvek(0)}><LogoJobi velikost={fmt.id === "16x9" ? 72 : 90} /></div>
      <div style={{ maxWidth: fmt.sirka - 140 }}>
        <NadpisSlova text={nadpis} f={f} velikost={n * 1.15} zarovnani="stred" zpozdeni={4} />
      </div>
      <div style={{ ...prvek(14), fontSize: fmt.pismo.text * 1.25, color: BARVY.text2, fontWeight: 500 }}>
        {ZKUSEBNI_DNY} dní zdarma, potom od {kc(nejnizsiCena)} měsíčně
      </div>
      <div style={{
        ...prvek(20), background: BARVY.inkoust, color: "#fff", borderRadius: 999,
        padding: fmt.id === "16x9" ? "22px 54px" : "28px 64px", fontSize: n * 0.78, fontWeight: 600, letterSpacing: "-0.01em",
        boxShadow: `0 0 0 ${6 + 4 * Math.sin(Math.max(0, f - 26) / 9)}px rgba(46,200,255,${0.22 * k(26)})`,
      }}>
        appjobi.com
      </div>
    </AbsoluteFill>
  );
}

function rozvrzeniVeSnimku(osa: Osa, f: number, fmt: Format): { u: Usporadani; telefon: Obdelnik | null; telefonViditelnost: number } {
  const { a, b, t } = scenaVeSnimku(osa, f);
  const e = plynule(t);
  const ua = fmt.rozvrzeni[a.rozvrzeni], ub = fmt.rozvrzeni[b.rozvrzeni];
  const u: Usporadani = { ...ub, okno: meziObdelniky(ua.okno, ub.okno, e) };
  const va = ua.telefon ? 1 : 0, vb = ub.telefon ? 1 : 0;
  const telefon = ub.telefon ?? ua.telefon ?? null;
  return { u, telefon, telefonViditelnost: va + (vb - va) * e };
}

function Obsah(p: VideoProps & { osa: Osa }) {
  const fl = useCurrentFrame();
  const { fps } = useVideoConfig();
  const osa = p.osa;
  const f = fl + osa.uvod;
  const fmt = FORMATY[p.formatId];
  const { u, telefon, telefonViditelnost } = rozvrzeniVeSnimku(osa, f, fmt);
  const okno = u.okno;
  const kam = transformace(kameraVeSnimku(osa, f), okno, p.viewport);
  const vstup = pruzina(fl, fps);
  const odchod = interpolate(fl, [osa.obsah - 10, osa.obsah], [1, 0], omez);
  const zdroj = staticFile(`zaznamy/${p.zaznam}/zaznam.mp4`);
  const kurzor = kurzorVeSnimku(osa, f, { x: p.viewport.width * 0.62, y: p.viewport.height * 0.72 });
  const posledniKlik = [...osa.kliky].reverse().find((k) => !k.telefon && k.snimek <= f);
  const odKliku = posledniKlik ? f - posledniKlik.snimek : 99;
  const kx = (kurzor.x - kam.x) * kam.meritko, ky = (kurzor.y - kam.y) * kam.meritko;
  const stisk = odKliku < 6 ? interpolate(odKliku, [0, 2, 6], [1, 0.82, 1]) : 1;
  const naOkno = (r: Obdelnik): Obdelnik => ({ x: (r.x - kam.x) * kam.meritko, y: (r.y - kam.y) * kam.meritko, w: r.w * kam.meritko, h: r.h * kam.meritko });
  // Kurzor jen tam, kde se kliká na počítači (u telefonu klepe prst).
  const kurzorVidet = osa.kliky.some((k) => !k.telefon && Math.abs(k.snimek - f) < 45) || telefonViditelnost < 0.5;

  return (
    <AbsoluteFill style={{ opacity: odchod }}>
      <Titulky osa={osa} f={f} fmt={fmt} />
      <div
        style={{
          position: "absolute", left: okno.x, top: okno.y, width: okno.w, height: okno.h,
          borderRadius: 24, overflow: "hidden", background: BARVY.papir,
          boxShadow: "0 1px 0 rgba(17,20,18,.06), 0 30px 70px -14px rgba(17,20,18,.30), 0 0 0 1px rgba(17,20,18,.08)",
          opacity: vstup, transform: `translateY(${(1 - vstup) * 50}px) scale(${0.95 + 0.05 * vstup})`,
        }}
      >
        <div
          style={{
            position: "absolute", left: 0, top: 0, width: p.viewport.width, height: p.viewport.height, transformOrigin: "0 0",
            transform: `scale(${kam.meritko}) translate(${-kam.x}px, ${-kam.y}px)`,
          }}
        >
          <Zabery osa={osa} zdroj={zdroj} viewport={p.viewport} fps={fps} />
        </div>
        {osa.zvyrazneni.map((z, i) => f >= z.od - 2 && f < z.do + 10 && (
          <Zvyrazneni key={i} r={naOkno({ x: z.cil.x - z.okraj, y: z.cil.y - z.okraj, w: z.cil.w + 2 * z.okraj, h: z.cil.h + 2 * z.okraj })}
            d={f - z.od} zbyva={z.do - f} stitek={z.stitek} okno={okno} pismo={fmt.id === "16x9" ? 24 : 30} />
        ))}
        {osa.kliky.filter((k) => !k.telefon).map((k, i) => {
          const d = f - k.snimek;
          if (d < 0 || d > 16) return null;
          return <Vlna key={i} x={(k.x - kam.x) * kam.meritko} y={(k.y - kam.y) * kam.meritko} d={d} />;
        })}
        {kurzorVidet && (
          <svg width="30" height="30" viewBox="0 0 24 24" style={{ position: "absolute", left: kx - 4, top: ky - 3, transform: `scale(${stisk})`, transformOrigin: "4px 3px", filter: "drop-shadow(0 2px 3px rgba(0,0,0,.3))" }}>
            <path d="M4 3l15.5 8.6-6.6 1.9-3.2 6.4z" fill={BARVY.inkoust} stroke="#fff" strokeWidth="1.6" strokeLinejoin="round" />
          </svg>
        )}
      </div>
      {telefon && p.telefonViewport && telefonViditelnost > 0 && (
        <Telefon r={telefon} viditelnost={telefonViditelnost} osa={osa} f={f} zaznam={p.zaznam} viewport={p.telefonViewport} fps={fps} />
      )}
    </AbsoluteFill>
  );
}

function Vlna({ x, y, d }: { x: number; y: number; d: number }) {
  const r = interpolate(d, [0, 16], [10, 46]);
  return (
    <div style={{
      position: "absolute", left: x - r, top: y - r, width: 2 * r, height: 2 * r, borderRadius: "50%",
      border: `3px solid ${BARVY.znacka}`, opacity: interpolate(d, [0, 16], [0.9, 0]), background: "rgba(46,200,255,.12)",
    }} />
  );
}

/** Úseky záznamu (počítač i telefon mají stejnou časovou osu). */
function Zabery({ osa, zdroj, viewport, fps }: { osa: Osa; zdroj: string; viewport: Rozmer; fps: number }) {
  return (
    <>
      {osa.useky.map((u, i) => (
        <Sequence key={i} from={u.od - osa.uvod} durationInFrames={u.delka} layout="none">
          <Zaber usek={u} zdroj={zdroj} viewport={viewport} fps={fps} />
          {u.prechod && i > 0 && <Prechod druh={u.prechod} predchozi={osa.useky[i - 1]} zdroj={zdroj} viewport={viewport} fps={fps} />}
        </Sequence>
      ))}
    </>
  );
}

function Zaber({ usek, zdroj, viewport, fps }: { usek: Usek; zdroj: string; viewport: Rozmer; fps: number }) {
  const f = useCurrentFrame();
  const styl: CSSProperties = { position: "absolute", left: 0, top: 0, width: viewport.width, height: viewport.height };
  // Nový záběr při posunu přijede kousek zprava.
  if (usek.prechod === "posun" && f < 16) {
    styl.transform = `translateX(${(1 - plynule(f / 16)) * viewport.width * 0.12}px)`;
  }
  const video = <OffthreadVideo src={zdroj} startFrom={Math.round(usek.zdroj * fps)} playbackRate={usek.rychlost || 1} muted style={styl} />;
  return usek.rychlost === 0 ? <Freeze frame={0}>{video}</Freeze> : video;
}

/** Přechod: poslední snímek předchozího úseku zmizí (prolnutí) nebo odjede doleva s rozostřením (posun). */
function Prechod({ druh, predchozi, zdroj, viewport, fps }: { druh: "prolnuti" | "posun"; predchozi: Usek; zdroj: string; viewport: Rozmer; fps: number }) {
  const f = useCurrentFrame();
  const delka = druh === "posun" ? 16 : 10;
  if (f > delka) return null;
  const konec = predchozi.zdroj + (predchozi.rychlost ? (predchozi.delka / fps) * predchozi.rychlost : 0);
  const e = plynule(f / delka);
  const styl: CSSProperties = druh === "posun"
    ? { opacity: 1 - e, transform: `translateX(${-e * viewport.width * 0.12}px)`, filter: `blur(${e * 6}px)` }
    : { opacity: 1 - e };
  return (
    <div style={{ position: "absolute", inset: 0, ...styl }}>
      <Freeze frame={0}>
        <OffthreadVideo src={zdroj} startFrom={Math.max(0, Math.round(konec * fps) - 1)} muted style={{ position: "absolute", left: 0, top: 0, width: viewport.width, height: viewport.height, background: BARVY.papir }} />
      </Freeze>
    </div>
  );
}

/** Jemné zvýraznění: rámeček se září a volitelný štítek s výsledkem. */
function Zvyrazneni({ r, d, zbyva, stitek, okno, pismo }: { r: Obdelnik; d: number; zbyva: number; stitek?: string; okno: Obdelnik; pismo: number }) {
  const { fps } = useVideoConfig();
  const v = pruzina(d, fps, 18);
  const pryc = interpolate(zbyva, [-10, 0], [0, 1], omez);
  const vlna = d > 0 ? Math.max(0, 1 - d / 24) : 0;
  const o = Math.min(1, Math.max(0, v)) * pryc;
  const sk = pruzina(d - 6, fps, 14);
  // Štítek vpravo vedle prvku, když se tam vejde (uvnitř okna).
  const sirkaStitku = (stitek?.length ?? 0) * pismo * 0.56 + pismo * 3.2;
  const vpravo = r.x + r.w + 16 + sirkaStitku < okno.w - 12;
  const sx = vpravo ? r.x + r.w + 16 + sirkaStitku : Math.min(r.x + r.w, okno.w - 20);
  // Jinak pod prvek (nad ním bývá popisek, který by štítek zakryl).
  const sy = vpravo ? r.y + r.h / 2 + pismo * 0.95 : Math.min(r.y + r.h + 14 + pismo * 2, okno.h - 12);
  return (
    <>
      <div style={{
        position: "absolute", left: r.x, top: r.y, width: r.w, height: r.h, borderRadius: 14, opacity: o,
        border: `3px solid ${BARVY.znacka}`, transform: `scale(${1.06 - 0.06 * Math.min(1, v)})`,
        boxShadow: `0 0 0 ${6 + 14 * vlna}px rgba(46,200,255,${0.18 + 0.2 * vlna}), 0 0 28px rgba(46,200,255,.35)`,
      }} />
      {stitek && (
        <div style={{
          position: "absolute", left: sx, top: sy, transform: `translate(-100%, -100%) scale(${0.6 + 0.4 * Math.min(1, sk)})`, transformOrigin: "100% 100%",
          opacity: Math.min(1, sk) * pryc, background: BARVY.inkoust, color: "#fff", borderRadius: 999,
          padding: `${pismo * 0.45}px ${pismo * 0.9}px`, fontSize: pismo, fontWeight: 600, whiteSpace: "nowrap",
          display: "flex", alignItems: "center", gap: pismo * 0.45, boxShadow: "0 10px 24px -8px rgba(17,20,18,.45)",
        }}>
          <span style={{ width: pismo * 1.1, height: pismo * 1.1, borderRadius: "50%", background: BARVY.znacka, display: "grid", placeItems: "center", color: BARVY.inkoust, fontSize: pismo * 0.7 }}>✓</span>
          {stitek}
        </div>
      )}
    </>
  );
}

/** Telefon s živým záznamem mobilní stránky (stejné hodiny jako počítač). */
function Telefon({ r, viditelnost, osa, f, zaznam, viewport, fps }: { r: Obdelnik; viditelnost: number; osa: Osa; f: number; zaznam: string; viewport: Rozmer; fps: number }) {
  const ram = r.w * 0.04;
  const obrazovka = { w: r.w - 2 * ram, h: r.h - 2 * ram };
  const meritko = Math.max(obrazovka.w / viewport.width, obrazovka.h / viewport.height);
  const zdroj = staticFile(`zaznamy/${zaznam}/telefon.mp4`);
  return (
    <div style={{
      position: "absolute", left: r.x, top: r.y, width: r.w, height: r.h, borderRadius: r.w * 0.15, background: "#0d0f0e",
      boxShadow: "0 40px 80px -20px rgba(17,20,18,.5), 0 0 0 2px #2b2f2d inset",
      opacity: Math.min(1, viditelnost * 1.5), transform: `translateY(${(1 - viditelnost) * 140}px) rotate(${(1 - viditelnost) * 5}deg)`,
    }}>
      <div style={{ position: "absolute", left: ram, top: ram, width: obrazovka.w, height: obrazovka.h, borderRadius: r.w * 0.115, overflow: "hidden", background: "#000" }}>
        <div style={{ position: "absolute", left: 0, top: 0, width: viewport.width, height: viewport.height, transform: `scale(${meritko})`, transformOrigin: "0 0" }}>
          <Zabery osa={osa} zdroj={zdroj} viewport={viewport} fps={fps} />
        </div>
        {osa.kliky.filter((k) => k.telefon).map((k, i) => {
          const d = f - k.snimek;
          if (d < 0 || d > 16) return null;
          return <Vlna key={i} x={k.x * meritko} y={k.y * meritko} d={d} />;
        })}
      </div>
    </div>
  );
}

function Titulky({ osa, f, fmt }: { osa: Osa; f: number; fmt: Format }) {
  const t = osa.titulky.find((x) => f >= x.od && f < x.do);
  if (!t) return null;
  return <TitulekBlok key={t.od} titulek={t.titulek} od={t.od} doo={t.do} f={f} fmt={fmt} u={fmt.rozvrzeni[t.rozvrzeni]} />;
}

function TitulekBlok({ titulek, od, doo, f, fmt, u }: { titulek: Titulek; od: number; doo: number; f: number; fmt: Format; u: Usporadani }) {
  const { fps } = useVideoConfig();
  const vystup = interpolate(f, [doo - 8, doo], [1, 0], omez);
  const vlevo = u.zarovnani === "vlevo";
  const cara = pruzina(f - od - 4, fps);
  const obsah: ReactNode = (
    <>
      {vlevo && <div style={{ width: 84 * cara, height: 8, borderRadius: 4, background: BARVY.znacka, marginBottom: u.nadpis * 0.35 }} />}
      <NadpisSlova text={titulek.nadpis} f={f - od} velikost={u.nadpis} zarovnani={u.zarovnani} />
      {titulek.text && (
        <div style={{ marginTop: 16, fontSize: fmt.pismo.text, color: BARVY.text2, lineHeight: 1.3, opacity: pruzina(f - od - 8, fps) }}>
          {titulek.text}
        </div>
      )}
    </>
  );
  return (
    <div style={{
      position: "absolute", left: u.titulky.x, top: u.titulky.y, width: u.titulky.w, height: u.titulky.h,
      display: "flex", flexDirection: "column", justifyContent: "center", alignItems: vlevo ? "flex-start" : "center",
      textAlign: vlevo ? "left" : "center", opacity: vystup,
    }}>
      {obsah}
    </div>
  );
}
