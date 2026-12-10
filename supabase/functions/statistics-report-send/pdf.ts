/**
 * PDF reportu statistik – vykreslení přes pdf-lib.
 *
 * Proč pdf-lib a ne JobiDocs: faktury e-mailem renderuje JobiDocs, což je
 * Electron na počítači zákazníka – plánovaný report o sedmé ráno 1. v měsíci
 * ale musí vzniknout na serveru, ať je počítač zapnutý nebo ne. pdf-lib běží
 * v Deno bez prohlížeče; rozvržení se kreslí ručně (obdélníky, text, pruhy),
 * proto je tenhle soubor delší, než by byla HTML šablona.
 *
 * Písmo: Liberation Sans (metricky shodné s Arialem, licence SIL OFL) se
 * přibaluje k funkci jako statický soubor – vestavěná Helvetica neumí
 * české znaky. Když se písmo nepodaří načíst, kreslí se Helveticou
 * s odstraněnou diakritikou, ať report přijde vždycky.
 */
import { PDFDocument, PDFFont, PDFPage, StandardFonts, rgb, type RGB } from "https://esm.sh/pdf-lib@1.17.1";
import * as fontkitModul from "https://esm.sh/@pdf-lib/fontkit@1.1.1";

// esm.sh vyváží fontkit jako default, typy (fontkit.d.ts) ho ale jako
// default neznají – `deno check` by jinak padal. Za běhu je to totéž.
const fontkit = ((fontkitModul as unknown as { default?: unknown }).default ?? fontkitModul) as Parameters<PDFDocument["registerFontkit"]>[0];
import { cele, doba, kc, pct, STARE_DNY, NIZKA_MARZE, zmena, type ReportData, type Zmena } from "../_shared/statistikyEmail.ts";

export type { ReportData } from "../_shared/statistikyEmail.ts";

export type Pisma = { regular: Uint8Array | null; bold: Uint8Array | null };

// --- barvy ------------------------------------------------------------------
const hex = (h: string): RGB => {
  const m = h.replace("#", "");
  return rgb(parseInt(m.slice(0, 2), 16) / 255, parseInt(m.slice(2, 4), 16) / 255, parseInt(m.slice(4, 6), 16) / 255);
};
const B = {
  tmava: hex("#0F172A"),
  text: hex("#0F172A"),
  tlumena: hex("#64748B"),
  jemna: hex("#94A3B8"),
  akcent: hex("#2563EB"),
  akcentSvetly: hex("#DBEAFE"),
  zelena: hex("#15803D"),
  zelenaSvetla: hex("#DCFCE7"),
  cervena: hex("#B91C1C"),
  cervenaSvetla: hex("#FEE2E2"),
  pozadi: hex("#F8FAFC"),
  pozadi2: hex("#F1F5F9"),
  ramecek: hex("#E2E8F0"),
  bila: rgb(1, 1, 1),
};

const A4 = { w: 595.28, h: 841.89 };
const OKRAJ = 40;
const SIRKA = A4.w - 2 * OKRAJ;

/**
 * Bez diakritiky a symbolů mimo WinAnsi – pro Helveticu, když se nepodařilo
 * načíst písmo. Cokoli, co ani po přepisu není v Latin-1, nahradí otazník;
 * vestavěné písmo by na neznámém znaku vyhodilo výjimku a report by nevznikl.
 */
function bezDiakritiky(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[–—]/g, "-")
    .replace(/[„“”]/g, '"')
    .replace(/…/g, "...")
    .replace(/▲/g, "+")
    .replace(/▼/g, "-")
    .replace(/≥/g, ">=")
    .replace(/[\u0100-\uffff]/g, "?");
}

class Platno {
  doc: PDFDocument;
  page!: PDFPage;
  y = 0;
  private strany: PDFPage[] = [];
  constructor(doc: PDFDocument, private reg: PDFFont, private bold: PDFFont, private unicode: boolean) {
    this.doc = doc;
  }

  private t(s: string): string {
    return this.unicode ? s : bezDiakritiky(s);
  }
  font(tucne = false): PDFFont {
    return tucne ? this.bold : this.reg;
  }
  sirkaTextu(s: string, size: number, tucne = false): number {
    try {
      return this.font(tucne).widthOfTextAtSize(this.t(s), size);
    } catch {
      return this.font(tucne).widthOfTextAtSize(bezDiakritiky(s), size);
    }
  }
  /** Zkrátí text třemi tečkami, ať se vejde do šířky. */
  orez(s: string, max: number, size: number, tucne = false): string {
    if (this.sirkaTextu(s, size, tucne) <= max) return s;
    let t = s;
    while (t.length > 1 && this.sirkaTextu(`${t}…`, size, tucne) > max) t = t.slice(0, -1);
    return `${t.trimEnd()}…`;
  }
  text(s: string, x: number, y: number, size: number, o: { tucne?: boolean; barva?: RGB; zarovnat?: "left" | "right" | "center"; max?: number } = {}) {
    const f = this.font(o.tucne);
    let txt = o.max ? this.orez(s, o.max, size, o.tucne) : s;
    let w = this.sirkaTextu(txt, size, o.tucne);
    let px = x;
    if (o.zarovnat === "right") px = x - w;
    else if (o.zarovnat === "center") px = x - w / 2;
    try {
      this.page.drawText(this.t(txt), { x: px, y, size, font: f, color: o.barva ?? B.text });
    } catch {
      // Glyf, který v písmu není (emoji, exotický znak) – radši bez diakritiky než spadnout.
      txt = bezDiakritiky(txt);
      w = f.widthOfTextAtSize(txt, size);
      if (o.zarovnat === "right") px = x - w;
      else if (o.zarovnat === "center") px = x - w / 2;
      this.page.drawText(txt, { x: px, y, size, font: f, color: o.barva ?? B.text });
    }
  }
  obdelnik(x: number, y: number, w: number, h: number, barva: RGB, o: { ramecek?: RGB; radius?: number } = {}) {
    this.page.drawRectangle({ x, y, width: w, height: h, color: barva, borderColor: o.ramecek, borderWidth: o.ramecek ? 0.75 : 0 });
  }
  linka(x1: number, y1: number, x2: number, y2: number, barva = B.ramecek, tloustka = 0.75) {
    this.page.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, color: barva, thickness: tloustka });
  }

  /** Text zalomený do šířky; vrací počet řádků. */
  odstavec(s: string, x: number, y: number, max: number, size: number, o: { tucne?: boolean; barva?: RGB; radek?: number } = {}): number {
    const slova = s.split(/\s+/).filter(Boolean);
    const radky: string[] = [];
    let akt = "";
    for (const w of slova) {
      const zkus = akt ? `${akt} ${w}` : w;
      if (akt && this.sirkaTextu(zkus, size, o.tucne) > max) {
        radky.push(akt);
        akt = w;
      } else akt = zkus;
    }
    if (akt) radky.push(akt);
    const vyska = o.radek ?? size * 1.35;
    radky.forEach((r, i) => this.text(r, x, y - i * vyska, size, { tucne: o.tucne, barva: o.barva, max }));
    return radky.length;
  }

  novaStranka(nadpis?: string) {
    this.page = this.doc.addPage([A4.w, A4.h]);
    this.strany.push(this.page);
    this.y = A4.h - OKRAJ;
    if (nadpis) {
      this.text(nadpis, OKRAJ, this.y - 10, 9, { barva: B.tlumena });
      this.linka(OKRAJ, this.y - 18, OKRAJ + SIRKA, this.y - 18);
      this.y -= 32;
    }
  }
  /** Když se blok nevejde, začne novou stránku. */
  zajisti(vyska: number, nadpisPokracovani: string) {
    if (this.y - vyska < OKRAJ + 24) this.novaStranka(nadpisPokracovani);
  }
  nadpisSekce(s: string, podtitul?: string) {
    this.zajisti(34, s);
    this.text(s.toUpperCase(), OKRAJ, this.y - 10, 9, { tucne: true, barva: B.tlumena });
    if (podtitul) this.text(podtitul, OKRAJ + this.sirkaTextu(s.toUpperCase(), 9, true) + 8, this.y - 10, 8, { barva: B.jemna });
    this.linka(OKRAJ, this.y - 16, OKRAJ + SIRKA, this.y - 16);
    this.y -= 26;
  }
  paticky(popisek: string) {
    const n = this.strany.length;
    this.strany.forEach((p, i) => {
      this.page = p;
      this.linka(OKRAJ, OKRAJ - 6, OKRAJ + SIRKA, OKRAJ - 6);
      this.text(popisek, OKRAJ, OKRAJ - 18, 7.5, { barva: B.jemna });
      this.text(`Strana ${i + 1} / ${n}`, OKRAJ + SIRKA, OKRAJ - 18, 7.5, { barva: B.jemna, zarovnat: "right" });
    });
  }
}

// --- dílčí bloky --------------------------------------------------------------

function odznak(z: Zmena | null): { text: string; barva: RGB; pozadi: RGB } {
  if (!z) return { text: "bez srovnání", barva: B.tlumena, pozadi: B.pozadi2 };
  if (z.dobra === null) return { text: z.text, barva: B.tlumena, pozadi: B.pozadi2 };
  return z.dobra ? { text: z.text, barva: B.zelena, pozadi: B.zelenaSvetla } : { text: z.text, barva: B.cervena, pozadi: B.cervenaSvetla };
}

function hlavicka(p: Platno, d: ReportData) {
  const vyska = 104;
  const top = A4.h;
  p.obdelnik(0, top - vyska, A4.w, vyska, B.tmava);
  const druh = d.frekvence === "tydne" ? "TÝDENNÍ REPORT" : "MĚSÍČNÍ REPORT";
  p.text(druh, OKRAJ, top - 34, 9, { tucne: true, barva: hex("#7DDCFF") });
  p.text(d.nazevObdobi, OKRAJ, top - 60, 24, { tucne: true, barva: B.bila, max: 320 });
  p.text(`${d.rozsah}${d.dph.platce ? " · částky bez DPH" : ""}`, OKRAJ, top - 80, 10, { barva: hex("#CBD5E1") });

  const px = OKRAJ + SIRKA;
  p.text(d.servis.nazev || "Servis", px, top - 34, 12, { tucne: true, barva: B.bila, zarovnat: "right", max: 220 });
  const radky = [d.servis.ico ? `IČO ${d.servis.ico}` : "", d.servis.email, d.servis.telefon].filter(Boolean);
  radky.forEach((r, i) => p.text(r, px, top - 52 - i * 13, 9, { barva: hex("#CBD5E1"), zarovnat: "right", max: 220 }));

  p.y = top - vyska - 22;
}

/** 4 hlavní čísla jako na stránce: Tržby, Zisk, Marže, Přijato zakázek. */
function velkeDlazdice(p: Platno, d: ReportData) {
  const mezera = 10;
  const w = (SIRKA - 3 * mezera) / 4;
  const h = 88;
  p.zajisti(h + 10, d.nazevObdobi);
  const k = d.kpi;
  const kp = d.kpiPredchozi;
  const st = d.dph.stitek;
  const dlazdice = [
    { nadpis: `TRŽBY${st ? ` · ${st.toUpperCase()}` : ""}`, hodnota: kc(k.obrat), z: zmena(k.obrat, kp.obrat, "procenta"), pod: `z ${cele(k.vydano)} vydaných`, barva: B.akcent },
    { nadpis: `ZISK${d.dph.platce ? " · BEZ DPH" : ""}`, hodnota: kc(k.zisk), z: zmena(k.zisk, kp.zisk, kp.zisk <= 0 ? "koruny" : "procenta"), pod: "tržby − náklady − slevy", barva: B.zelena },
    { nadpis: "MARŽE", hodnota: pct(k.marzePct), z: zmena(k.marzePct, kp.marzePct, "body"), pod: d.dph.platce ? "zisk z tržeb bez DPH" : "zisk z tržeb", barva: hex("#7C3AED") },
    { nadpis: "PŘIJATO ZAKÁZEK", hodnota: cele(k.pocet), z: zmena(k.pocet, kp.pocet, "procenta"), pod: `vydáno ${cele(k.vydano)}`, barva: hex("#0D9488") },
  ];
  dlazdice.forEach((t, i) => {
    const x = OKRAJ + i * (w + mezera);
    const y = p.y - h;
    p.obdelnik(x, y, w, h, B.pozadi, { ramecek: B.ramecek });
    p.obdelnik(x, y + h - 4, w, 4, t.barva);
    p.text(t.nadpis, x + 10, y + h - 20, 7, { tucne: true, barva: B.tlumena, max: w - 20 });
    p.text(t.hodnota, x + 10, y + h - 44, 16, { tucne: true, max: w - 20 });
    const o = odznak(t.z);
    const sz = Math.min(w - 20, p.sirkaTextu(o.text, 7.5, true) + 10);
    p.obdelnik(x + 10, y + 22, sz, 13, o.pozadi);
    p.text(o.text, x + 15, y + 26, 7.5, { tucne: true, barva: o.barva, max: w - 30 });
    p.text(t.pod, x + 10, y + 9, 7, { barva: B.tlumena, max: w - 20 });
  });
  p.y -= h + 6;
  p.text(`Změny ${d.porovnani} (${d.predchoziNazev}).`, OKRAJ, p.y - 6, 7.5, { barva: B.jemna });
  p.y -= 18;
}

function maleDlazdice(p: Platno, d: ReportData) {
  const k = d.kpi;
  const kp = d.kpiPredchozi;
  const polozky = [
    { n: "PRŮMĚRNÁ ZAKÁZKA", v: kc(k.prumernaCena), z: zmena(k.prumernaCena, kp.prumernaCena, "procenta") },
    { n: "NÁKLADY", v: kc(k.naklady), z: zmena(k.naklady, kp.naklady, "procenta", true) },
    { n: "SLEVY", v: kc(k.slevy), z: zmena(k.slevy, kp.slevy, "procenta", true) },
    { n: "REKLAMACE", v: cele(d.reklamace.ted), z: zmena(d.reklamace.ted, d.reklamace.pred, "kusy", true) },
    { n: "PRŮMĚRNÁ DOBA", v: doba(k.prumernaDobaDny), z: k.prumernaDobaDny > 0 && kp.prumernaDobaDny > 0 ? zmena(k.prumernaDobaDny, kp.prumernaDobaDny, "dny", true) : null },
    { n: "MEDIÁN DOBY OPRAVY", v: doba(d.doba.median), z: null },
  ];
  const naRadek = 3;
  const mezera = 8;
  const w = (SIRKA - (naRadek - 1) * mezera) / naRadek;
  const h = 50;
  const radku = Math.ceil(polozky.length / naRadek);
  p.zajisti(radku * (h + mezera) + 10, d.nazevObdobi);
  polozky.forEach((t, i) => {
    const x = OKRAJ + (i % naRadek) * (w + mezera);
    const y = p.y - h - Math.floor(i / naRadek) * (h + mezera);
    p.obdelnik(x, y, w, h, B.bila, { ramecek: B.ramecek });
    p.text(t.n, x + 10, y + h - 15, 7, { tucne: true, barva: B.tlumena, max: w - 20 });
    p.text(t.v, x + 10, y + h - 33, 13, { tucne: true, max: w - 20 });
    if (t.z && t.z.dobra !== null) p.text(t.z.text, x + 10, y + 6, 7, { tucne: true, barva: odznak(t.z).barva });
  });
  p.y -= radku * (h + mezera) - mezera + 18;
}

function coSeZmenilo(p: Platno, d: ReportData) {
  p.nadpisSekce(`Co se změnilo ${d.porovnani}`);
  if (d.postrehy.length === 0) {
    p.text("Žádná výrazná změna.", OKRAJ, p.y - 8, 8.5, { barva: B.tlumena });
    p.y -= 22;
    return;
  }
  for (const r of d.postrehy) {
    p.zajisti(30, d.nazevObdobi);
    const barva = r.typ === "up" ? B.zelena : r.typ === "down" ? B.cervena : hex("#B45309");
    p.text(r.typ === "up" ? "▲" : r.typ === "down" ? "▼" : "!", OKRAJ, p.y - 9, 9, { tucne: true, barva });
    p.text(r.nadpis, OKRAJ + 14, p.y - 9, 9, { tucne: true, max: SIRKA - 14 });
    const n = p.odstavec(r.text, OKRAJ + 14, p.y - 21, SIRKA - 14, 8.5, { barva: B.tlumena });
    p.y -= 16 + n * 11.5;
  }
  p.y -= 6;
}

function grafMesicu(p: Platno, d: ReportData) {
  if (d.mesice.length === 0) return;
  const h = 120;
  // Nadpis drží s grafem – jinak zůstane sám na konci stránky.
  p.zajisti(h + 60, d.nazevObdobi);
  p.nadpisSekce("Tržby a zisk po měsících", `${d.dph.stitek ? `tržby ${d.dph.stitek} · ` : ""}zisk tmavší barvou`);
  const top = p.y;
  const spodek = top - h + 22;
  const max = Math.max(1, ...d.mesice.map((m) => m.obrat));
  const osa = 56;
  const slot = (SIRKA - osa) / d.mesice.length;
  const sirkaSloupce = Math.min(46, slot * 0.55);
  for (let i = 0; i <= 3; i++) {
    const y = spodek + ((h - 40) * i) / 3;
    p.linka(OKRAJ + osa, y, OKRAJ + SIRKA, y, B.pozadi2);
    p.text(kc((max * i) / 3), OKRAJ + osa - 6, y - 2, 6.5, { barva: B.jemna, zarovnat: "right" });
  }
  d.mesice.forEach((m, i) => {
    const cx = OKRAJ + osa + slot * i + slot / 2;
    const x = cx - sirkaSloupce / 2;
    const vyska = ((h - 40) * Math.max(0, m.obrat)) / max;
    const vyskaZisku = ((h - 40) * Math.max(0, m.zisk)) / max;
    const posledni = i === d.mesice.length - 1;
    p.obdelnik(x, spodek, sirkaSloupce, Math.max(vyska, 0.5), posledni ? hex("#2EC8FF") : hex("#BFEFFF"));
    if (vyskaZisku > 0) p.obdelnik(x, spodek, sirkaSloupce, vyskaZisku, posledni ? hex("#00698F") : hex("#7DDCFF"));
    if (m.obrat > 0) p.text(kc(m.obrat), cx, spodek + vyska + 4, 6.5, { barva: B.tlumena, zarovnat: "center" });
    p.text(m.popisek, cx, spodek - 11, 8, { tucne: posledni, barva: posledni ? B.text : B.tlumena, zarovnat: "center" });
    p.text(`${m.pocet} zak.`, cx, spodek - 20, 6.5, { barva: B.jemna, zarovnat: "center" });
  });
  p.y = spodek - 34;
}

type Sloupec = { n: string; w: number; zarovnat?: "left" | "right" };

function tabulka(p: Platno, d: ReportData, nadpis: string, podtitul: string | undefined, sloupce: Sloupec[], radky: string[][], prazdne = "Žádná data v období.", tucnyPosledni = false) {
  const radekH = 18;
  // Nadpis nesmí zůstat sám na konci stránky – drží se s hlavičkou a prvními řádky.
  p.zajisti(34 + radekH * (Math.min(radky.length, 4) + 1) + 6, `${d.nazevObdobi} · ${nadpis}`);
  p.nadpisSekce(nadpis, podtitul);
  if (radky.length === 0) {
    p.text(prazdne, OKRAJ, p.y - 8, 8, { barva: B.jemna });
    p.y -= 22;
    return;
  }
  const celkem = sloupce.reduce((s, c) => s + c.w, 0);
  const meritko = SIRKA / celkem;
  if (sloupce.some((c) => c.n)) {
    let x = OKRAJ;
    const yh = p.y - 12;
    sloupce.forEach((c) => {
      const w = c.w * meritko;
      p.text(c.n, c.zarovnat === "right" ? x + w - 6 : x + 6, yh, 7.5, { tucne: true, barva: B.tlumena, zarovnat: c.zarovnat === "right" ? "right" : "left" });
      x += w;
    });
    p.y -= radekH;
  }
  radky.forEach((r, ri) => {
    if (p.y - radekH < OKRAJ + 24) p.novaStranka(`${d.nazevObdobi} · ${nadpis}`);
    const y = p.y - radekH;
    if (ri % 2 === 0) p.obdelnik(OKRAJ, y, SIRKA, radekH, B.pozadi);
    const tucne = tucnyPosledni && ri === radky.length - 1;
    let cx = OKRAJ;
    sloupce.forEach((c, ci) => {
      const w = c.w * meritko;
      p.text(r[ci] ?? "", c.zarovnat === "right" ? cx + w - 6 : cx + 6, y + 5.5, 8, { max: w - 12, zarovnat: c.zarovnat === "right" ? "right" : "left", tucne });
      cx += w;
    });
    p.y = y;
  });
  p.y -= 14;
}

function zmenaKusu(akt: number, pred: number | null): string {
  if (pred === null) return "";
  const z = zmena(akt, pred, "kusy");
  return z && z.dobra !== null ? z.text : "";
}

// --- vstup ----------------------------------------------------------------------

export async function vykresliReportPdf(d: ReportData, pisma: Pisma): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`${d.frekvence === "tydne" ? "Týdenní" : "Měsíční"} report – ${d.nazevObdobi} – ${d.servis.nazev}`);
  doc.setAuthor("Jobi");
  doc.setCreator("Jobi · statistics-report-send");
  doc.setLanguage("cs");

  let reg: PDFFont;
  let bold: PDFFont;
  let unicode = true;
  try {
    if (!pisma.regular || !pisma.bold) throw new Error("bez písma");
    doc.registerFontkit(fontkit);
    reg = await doc.embedFont(pisma.regular, { subset: true });
    bold = await doc.embedFont(pisma.bold, { subset: true });
  } catch (e) {
    console.warn("[statistics-report-send] písmo se nepodařilo vložit, kreslím Helveticou bez diakritiky:", e);
    reg = await doc.embedFont(StandardFonts.Helvetica);
    bold = await doc.embedFont(StandardFonts.HelveticaBold);
    unicode = false;
  }

  const p = new Platno(doc, reg, bold, unicode);
  p.novaStranka();
  hlavicka(p, d);
  velkeDlazdice(p, d);
  maleDlazdice(p, d);
  coSeZmenilo(p, d);

  const r = d.rozpracovano;
  tabulka(
    p,
    d,
    "Rozpracované zakázky",
    `${cele(r.pocet)} otevřených${r.nacenenych > 0 ? ` · naceněno ${kc(r.prijem)}` : ""} · bez ohledu na období`,
    [{ n: "Stav", w: 50 }, { n: "Zakázek", w: 20, zarovnat: "right" }, { n: `Déle než ${STARE_DNY} dní`, w: 30, zarovnat: "right" }],
    r.stavy.map((s) => [s.nazev, cele(s.pocet), s.stare > 0 ? cele(s.stare) : "—"]),
    "Žádná rozpracovaná zakázka – všechno je vydané.",
  );
  if (r.nejstarsi.length > 0) {
    const n = p.odstavec(`Nejdéle stojí: ${r.nejstarsi.map((z) => `${z.kod} (${z.stav}, ${z.dni} dní)`).join(", ")}`, OKRAJ, p.y + 4, SIRKA, 8, { barva: B.tlumena });
    p.y -= n * 11 + 8;
  }

  grafMesicu(p, d);

  if (d.pobocky.length > 1) {
    tabulka(
      p,
      d,
      "Pobočky vedle sebe",
      undefined,
      [{ n: "Pobočka", w: 40 }, { n: "Zakázek", w: 15, zarovnat: "right" }, { n: "Tržby", w: 20, zarovnat: "right" }, { n: "Zisk", w: 20, zarovnat: "right" }, { n: "Marže", w: 15, zarovnat: "right" }],
      [...d.pobocky].sort((a, b) => b.obrat - a.obrat).map((b) => [b.nazev, cele(b.pocet), kc(b.obrat), kc(b.marze), pct(b.marzePct, 0)]),
    );
  }

  const z = d.ztraty;
  tabulka(
    p,
    d,
    "Kde se ztrácí marže",
    undefined,
    [{ n: "", w: 45 }, { n: "", w: 55, zarovnat: "right" }],
    [
      [`Opravy s marží pod ${NIZKA_MARZE} %`, z.nizkaMarze.length === 0 ? "žádné" : `${z.nizkaMarze.slice(0, 2).map((x) => `${x.nazev} ${pct(x.marzePct, 0)}`).join(", ")}${z.nizkaMarze.length > 2 ? ` a ${z.nizkaMarze.length - 2} další` : ""}`],
      ["Slevy", `${kc(z.slevy)}${z.podilSlev >= 0.5 ? ` · ${pct(z.podilSlev)} z ceny` : ""}`],
      ["Opravy bez nákladů", z.bezNakladu > 0 ? `${cele(z.bezNakladu)} – doplnit v ceníku` : "žádné"],
      ["Díly bez nákupní ceny", z.bezNakupniCeny > 0 ? `${cele(z.bezNakupniCeny)} – doplnit ve skladu` : "žádné"],
    ],
  );

  const zebr = (nazev: string, radky: ReportData["opravy"]) =>
    tabulka(
      p,
      d,
      nazev,
      `podle zisku · změna kusů ${d.porovnani}`,
      [{ n: "", w: 40 }, { n: "Kusů", w: 12, zarovnat: "right" }, { n: "Změna", w: 12, zarovnat: "right" }, { n: "Tržby", w: 14, zarovnat: "right" }, { n: "Zisk", w: 14, zarovnat: "right" }, { n: "Marže", w: 10, zarovnat: "right" }],
      radky.map((x) => [x.nazev, `${cele(x.pocet)}×`, zmenaKusu(x.pocet, x.pocetPred), kc(x.obrat), kc(x.zisk), x.bezNakladu ? "bez nákl." : pct(x.marzePct, 0)]),
      "V období se nic nevydalo.",
    );
  zebr("Nejvýdělečnější opravy", d.opravy);
  zebr("Nejvýdělečnější zařízení", d.zarizeni);

  const dl = d.dily;
  tabulka(
    p,
    d,
    "Díly",
    dl.kusu > 0 ? `${cele(dl.kusu)} ks · nákup ${kc(dl.naklad)} · marže ${dl.marze === null ? "—" : kc(dl.marze)}` : "na vydaných zakázkách",
    [{ n: "Díl", w: 50 }, { n: "Kusů", w: 15, zarovnat: "right" }, { n: "Nákup", w: 17, zarovnat: "right" }, { n: "Marže", w: 18, zarovnat: "right" }],
    dl.top.map((x) => [x.nazev, cele(x.kusu), x.naklad > 0 ? kc(x.naklad) : "—", x.marze === null ? "—" : `${kc(x.marze)} · ${pct(x.marzePct ?? 0, 0)}`]),
    "V období se na vydaných zakázkách nepoužil žádný díl ze skladu.",
  );

  tabulka(
    p,
    d,
    "Doba opravy",
    `medián ${doba(d.doba.median)} · průměr ${doba(d.doba.prumer)} · z ${cele(d.doba.pocet)} vydaných`,
    [{ n: "Nejdéle trvá", w: 60 }, { n: "Zakázek", w: 20, zarovnat: "right" }, { n: "Medián", w: 20, zarovnat: "right" }],
    d.doba.nejdelsi.map((x) => [x.nazev, cele(x.pocet), doba(x.median)]),
    "V období se nevydala žádná zakázka.",
  );

  tabulka(
    p,
    d,
    "Členové týmu",
    "přijaté a dokončené zakázky, tržby a zisk z vydaných",
    [{ n: "", w: 30 }, { n: "Přijal", w: 10, zarovnat: "right" }, { n: "Dokončil", w: 12, zarovnat: "right" }, { n: `Tržby${d.dph.stitek ? ` ${d.dph.stitek}` : ""}`, w: 17, zarovnat: "right" }, { n: "Zisk", w: 15, zarovnat: "right" }, { n: "Medián", w: 16, zarovnat: "right" }],
    d.clenove.length === 0
      ? []
      : [
          ...d.clenove.map((c) => [c.jmeno, cele(c.prijato), cele(c.dokonceno), kc(c.trzba), kc(c.zisk), doba(c.dobaMedian)]),
          ["Celkem", "", "", kc(d.clenoveSoucet.trzba), kc(d.clenoveSoucet.zisk), ""],
        ],
    "V období nikdo nepřijal ani nedokončil zakázku.",
    true,
  );

  tabulka(
    p,
    d,
    "Hodnotní zákazníci",
    "podle tržeb v období",
    [{ n: "#", w: 5 }, { n: "Zákazník", w: 40 }, { n: "Zakázek", w: 15, zarovnat: "right" }, { n: "Tržby", w: 22, zarovnat: "right" }, { n: "Podíl", w: 18, zarovnat: "right" }],
    d.hodnotni.map((x, i) => [String(i + 1), x.jmeno, cele(x.pocet), kc(x.obrat), pct(x.podil)]),
  );
  tabulka(
    p,
    d,
    "Pravidelní zákazníci",
    "≥ 2 zakázky v období nebo ≥ 3 za posledních 12 měsíců",
    [{ n: "#", w: 5 }, { n: "Zákazník", w: 40 }, { n: "V období", w: 15, zarovnat: "right" }, { n: "12 měsíců", w: 18, zarovnat: "right" }, { n: "Tržby v období", w: 22, zarovnat: "right" }],
    d.pravidelni.map((x, i) => [String(i + 1), x.jmeno, cele(x.pocetVObdobi), cele(x.pocet12m), kc(x.obrat)]),
  );

  // Poznámka k metodice – ať čísla nikdo nečte jinak, než jak vznikla.
  p.zajisti(90, d.nazevObdobi);
  p.text("Jak se počítá", OKRAJ, p.y - 8, 7.5, { tucne: true, barva: B.tlumena });
  let y = p.y - 20;
  for (const t of [
    "Tržby = konečné ceny provedených oprav po slevě u zakázek VYDANÝCH v období (koncový stav, podle data vydání); stornované zakázky se do peněz nepočítají.",
    "Zisk = tržby − náklady − slevy (náklady z ceníku oprav a nákupní ceny dílů ze skladu). Položky bez nákladů zisk nadhodnocují.",
    d.dph.veta,
    "Počet zakázek podle data PŘIJETÍ v období (Europe/Prague). Rozpracované = otevřené k datu reportu, do tržeb nepatří, dokud se nevydají.",
    `Stejná čísla najdete v aplikaci: Statistiky za stejné období (${d.odkaz}).`,
  ].filter(Boolean)) {
    const n = p.odstavec(t, OKRAJ, y, SIRKA, 7, { barva: B.jemna, radek: 9.5 });
    y -= n * 9.5 + 2;
  }
  p.y = y - 6;

  p.paticky(`Jobi · ${d.servis.nazev} · vygenerováno ${d.vygenerovano}`);
  return doc.save();
}
