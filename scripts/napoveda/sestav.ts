/**
 * Generátor veřejné nápovědy z článků v docs/napoveda/clanky/*.md
 * (docs/CENTRUM_NAPOVEDY.md, etapa E1).
 *
 *   npm run napoveda          – vygeneruje web/napoveda.html, web/napoveda/<id>.html a web/napoveda/index.json
 *   (vyžaduje Node ≥ 22.18; CI ověřuje totéž přes vitest v src/lib/napoveda.test.ts)
 *
 * Markdown je záměrně omezený a bezpečný: veškerý text se escapuje, HTML
 * z článku se nikdy nepropustí. Podporováno: odstavce, `## nadpis`,
 * `### nadpis`, odrážky `- `, **tučně**, `klávesa`, [odkaz](/cesta)
 * (jen relativní cesty, https://appjobi.com a mailto:) a zástupné značky:
 *   {{nastaveni:klic}}       → „Nastavení → Kategorie → Podsekce“ podle Settings/strukturaNastaveni.ts
 *   {{dostupnost:web|ucetni|api|sms|uzivatele|pobocky}} → věta z src/lib/cenik.ts
 *   {{od_tarifu:modul}}      → „od tarifu Business“ podle narokyTarifu
 *   {{video:id|Popisek}}     → samostatný blok: video z web/napoveda/videa/<id>.mp4/.webm/.jpg
 * Ceny se do nápovědy nepíšou vůbec (odkaz na /cenik).
 */
import ts from "typescript";
import { DOPLNKY, TARIFY, narokyTarifu, type DoplnekKod, type TarifKod } from "../../src/lib/cenik.ts";
import { nactiSynonyma } from "../../src/lib/napovedaHledani.ts";

export type Clanek = {
  id: string;
  kategorie: string;
  nazev: string;
  shrnuti: string;
  obrazovky: string[];
  pruvodci: string[];
  klicova_slova: string[];
  overeno: string;
  /** Staré kotvy /napoveda#… , které mají vést sem (výchozí: id). */
  stare_kotvy: string[];
  telo: string;
  soubor: string;
};

export type Kategorie = { id: string; nazev: string; popis: string };

/** 17 kategorií centra nápovědy v pořadí na úvodní stránce. */
export const KATEGORIE: Kategorie[] = [
  { id: "prvni-kroky", nazev: "První kroky", popis: "Založení servisu, zkušební období a první zakázka." },
  { id: "zakazky", nazev: "Zakázky", popis: "Příjem, zpracování a výdej zakázky, reklamace." },
  { id: "zakaznici", nazev: "Zákazníci", popis: "Evidence zákazníků, historie a import." },
  { id: "procesy", nazev: "Nastavení servisních procesů", popis: "Jak si jobi přizpůsobit vašemu provozu." },
  { id: "nabidky", nazev: "Cenové nabídky a portál", popis: "Nabídka, schválení zákazníkem a zákaznický portál." },
  { id: "automatizace", nazev: "Stavy a automatizace", popis: "Stavy zakázek a automatické zprávy zákazníkům." },
  { id: "sms-a-emaily", nazev: "SMS a e-maily", popis: "Zprávy zákazníkům, balíčky SMS a odpovědi." },
  { id: "faktury-a-pokladna", nazev: "Faktury a pokladna", popis: "Faktury vašim zákazníkům, DPH, pokladna a uzávěrka." },
  { id: "sklad", nazev: "Sklad a náhradní díly", popis: "Díly, zásoby, objednávky a marže." },
  { id: "tym", nazev: "Zaměstnanci a oprávnění", popis: "Kolegové, role a práva." },
  { id: "pobocky", nazev: "Pobočky", popis: "Více provozoven, zásilky mezi nimi." },
  { id: "dokumenty", nazev: "Dokumenty a JobiDocs", popis: "Tisk zakázkových listů, protokolů a faktur." },
  { id: "portal", nazev: "Zákaznický portál", popis: "Co zákazník vidí a jak mu poslat odkaz." },
  { id: "jobi-web", nazev: "Jobi Web a rezervace", popis: "Formuláře, ceník a rezervace na vašem webu." },
  { id: "api-a-ucetnictvi", nazev: "API a účetní integrace", popis: "iDoklad, Fakturoid, API a webhooky." },
  { id: "predplatne", nazev: "Předplatné, tarify a doplňky", popis: "Předplatné jobi a jeho faktury." },
  { id: "problemy", nazev: "Nejčastější problémy", popis: "Když něco nejde, jak dál." },
];

/**
 * Stránky marketingového webu k jednotlivým kategoriím: článek na ně odkáže
 * v části „Na webu jobi“ a stránky webu odkazují zpět na články (provázání oběma směry).
 */
export const WEB_KATEGORIE: Record<string, Array<{ url: string; nazev: string }>> = {
  "prvni-kroky": [{ url: "/prechod-na-jobi", nazev: "Přechod na jobi" }, { url: "/cenik", nazev: "Ceník" }],
  zakazky: [{ url: "/funkce/zakazky", nazev: "Evidence servisních zakázek" }],
  zakaznici: [{ url: "/funkce/zakazky", nazev: "Evidence servisních zakázek" }, { url: "/prechod-na-jobi", nazev: "Přechod na jobi" }],
  procesy: [
    { url: "/servis-mobilu", nazev: "Servis mobilů" },
    { url: "/servis-pocitacu", nazev: "Servis počítačů" },
    { url: "/opravna-elektroniky", nazev: "Opravna elektroniky a spotřebičů" },
    { url: "/servis-kol", nazev: "Servis kol a elektrokol" },
    { url: "/servis-hodinek", nazev: "Servis hodinek a šperků" },
  ],
  nabidky: [{ url: "/funkce/komunikace", nazev: "Komunikace se zákazníky" }],
  automatizace: [{ url: "/funkce/komunikace", nazev: "Komunikace se zákazníky" }],
  "sms-a-emaily": [{ url: "/funkce/komunikace", nazev: "Komunikace se zákazníky" }],
  "faktury-a-pokladna": [{ url: "/funkce/fakturace", nazev: "Fakturace a pokladna" }],
  sklad: [{ url: "/funkce/sklad", nazev: "Sklad a náhradní díly" }],
  tym: [{ url: "/funkce/pobocky", nazev: "Tým a pobočky" }],
  pobocky: [{ url: "/funkce/pobocky", nazev: "Tým a pobočky" }],
  dokumenty: [{ url: "/funkce/zakazky#dokumenty", nazev: "Dokumenty s vaším logem" }],
  portal: [{ url: "/funkce/komunikace", nazev: "Komunikace se zákazníky" }],
  "jobi-web": [{ url: "/integrace", nazev: "Integrace a jobi Web" }],
  "api-a-ucetnictvi": [{ url: "/integrace", nazev: "Integrace" }],
  predplatne: [{ url: "/cenik", nazev: "Ceník" }],
};

/** Slova, která do veřejné nápovědy nepatří (interní architektura, docs/CENTRUM_NAPOVEDY.md kap. 8). */
export const ZAKAZANA_SLOVA = ["supabase", "postgres", "rls", "edge funkc", "service_role", "twilio", "cloudflare", "bucket", "migrac", "jwt", "anon key", "root owner"];

export type Zdroje = {
  /** Obsah src/pages/Settings/strukturaNastaveni.ts (skupiny a stránky Nastavení) */
  settings: string;
  /** Obsah src/lib/pruvodci.ts */
  pruvodci: string;
  /** Obsah src/layout/Sidebar.tsx (NavKey) */
  sidebar: string;
  /** Šablona stránky (docs/napoveda/_sablona.html) */
  sablona: string;
  /** Soubory článků: název → obsah */
  clanky: Record<string, string>;
  /** docs/napoveda/synonyma.txt */
  synonyma: string;
  /** Zdrojáky hledání pro web: src/lib/napovedaHledani.ts a napovedaHledaniWeb.ts */
  hledani: string;
  hledaniWeb: string;
  /** Soubory ve web/napoveda/videa (jen názvy). */
  videa?: string[];
};

// ---------------------------------------------------------------- vstupy

export function nactiNastaveni(src: string): Map<string, string> {
  const mapa = new Map<string, string>();
  let kat: string | null = null;
  for (const line of src.split("\n")) {
    if (/category: "\w+",/.test(line)) { kat = null; continue; }
    const l = /^\s+label: (?:trText\()?"([^"]+)"\)?,\s*$/.exec(line);
    if (l && kat === null) { kat = l[1]; continue; }
    const k = /key: "(\w+)"(?: as const)?, label: (?:trText\()?"([^"]+)"/.exec(line);
    if (k && kat) mapa.set(k[1], `Nastavení → ${kat} → ${k[2]}`);
  }
  return mapa;
}

export function nactiPruvodce(src: string): Map<string, string> {
  return new Map([...nactiPruvodceSPopisem(src)].map(([id, p]) => [id, p.nazev]));
}

export function nactiPruvodceSPopisem(src: string): Map<string, { nazev: string; popis: string }> {
  const mapa = new Map<string, { nazev: string; popis: string }>();
  const re = /\bid: "([a-z0-9-]+)",\s*\n\s*nazev: "([^"]+)",\s*\n(?:\s*\/\*\*[^\n]*\n)?\s*popis: "([^"]*)"/g;
  for (let m; (m = re.exec(src)); ) mapa.set(m[1], { nazev: m[2], popis: m[3] });
  return mapa;
}

/** Přeloží zdroják hledání do JS pro prohlížeč (bez bundleru, ES modul). */
export function prelozDoJs(src: string): string {
  const out = ts.transpileModule(src, { compilerOptions: { target: ts.ScriptTarget.ES2019, module: ts.ModuleKind.ESNext, removeComments: false } }).outputText;
  return "// Vygenerováno ze src/lib – needitovat, spusť npm run napoveda.\n" + out.replace(/from "\.\/napovedaHledani\.ts"/g, 'from "./hledani.js"');
}

export function nactiStranky(sidebar: string): Set<string> {
  const m = /export type NavKey = ([^;]+);/.exec(sidebar);
  return new Set(m ? [...m[1].matchAll(/"(\w+)"/g)].map((x) => x[1]) : []);
}

function seznam(v: string): string[] {
  const t = v.trim();
  if (!t.startsWith("[")) return t ? [t] : [];
  return t.slice(1, -1).split(",").map((x) => x.trim()).filter(Boolean);
}

export function parsujClanek(soubor: string, obsah: string): Clanek {
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(obsah);
  if (!m) throw new Error(`${soubor}: chybí hlavička --- … ---`);
  const h: Record<string, string> = {};
  for (const line of m[1].split("\n")) {
    const kv = /^([a-z_]+):\s*(.*)$/.exec(line);
    if (kv) h[kv[1]] = kv[2];
  }
  return {
    id: h.id ?? "",
    kategorie: h.kategorie ?? "",
    nazev: h.nazev ?? "",
    shrnuti: h.shrnuti ?? "",
    obrazovky: seznam(h.obrazovky ?? ""),
    pruvodci: seznam(h.pruvodci ?? ""),
    klicova_slova: seznam(h.klicova_slova ?? ""),
    overeno: h.overeno ?? "",
    stare_kotvy: seznam(h.stare_kotvy ?? ""),
    telo: m[2].trim(),
    soubor,
  };
}

// ---------------------------------------------------------------- dostupnost z ceníku

const NAZEV: Record<TarifKod, string> = Object.fromEntries(TARIFY.map((t) => [t.kod, t.nazev])) as Record<TarifKod, string>;
const CISLOVKA: Record<number, string> = { 1: "jednu", 2: "dvě", 3: "tři", 4: "čtyři" };

function tarifyText(kody: TarifKod[]): string {
  const n = kody.map((k) => NAZEV[k]);
  return n.length === 1 ? `tarifu ${n[0]}` : `tarifů ${n.slice(0, -1).join(", ")} a ${n[n.length - 1]}`;
}
function kTarifu(kody: TarifKod[]): string {
  if (kody.length === 1 && kody[0] === "starter") return "ke Starteru";
  return `k ${tarifyText(kody)}`;
}
/** Mluvnice doplňků (jednotné / množné číslo). Nový doplněk = doplnit sem, jinak build selže. */
const MLUVNICE: Record<DoplnekKod, { je: string; dokupuje: string }> = {
  web: { je: "je", dokupuje: "dokupuje" },
  ucetni: { je: "je", dokupuje: "dokupuje" },
  api: { je: "jsou", dokupuje: "dokupují" },
};

export function odTarifu(modul: string): string | null {
  const s = TARIFY.filter((t) => modul in narokyTarifu({ tarif: t.kod }));
  if (s.length === 0) return null;
  // Musí jít o souvislou řadu až po nejvyšší tarif, jinak „od tarifu“ neplatí.
  const prvni = TARIFY.findIndex((t) => t.kod === s[0].kod);
  if (s.length !== TARIFY.length - prvni) return null;
  return prvni === 0 ? "v každém tarifu" : `od tarifu ${s[0].nazev}`;
}

export function dostupnost(co: string): string | null {
  const d = DOPLNKY.find((x) => x.kod === co);
  if (d) {
    const g = MLUVNICE[d.kod];
    if (!g) return null;
    const casti = [`${d.nazev} ${g.je} v ceně ${tarifyText(d.vCene)}`];
    if (d.dokoupitK.length) casti.push(`${kTarifu(d.dokoupitK)} se ${g.dokupuje} jako doplněk`);
    return casti.join(", ") + ".";
  }
  if (co === "sms") {
    const v = TARIFY.filter((t) => t.smsVCene > 0).map((t) => t.kod);
    const bez = TARIFY.filter((t) => t.smsVCene === 0).map((t) => NAZEV[t.kod]);
    return `SMS jsou v ceně ${tarifyText(v)}${bez.length ? `, ve ${bez.map((b) => b + "u").join(" a ")} se dokupují` : ""}.`;
  }
  if (co === "uzivatele") {
    const omezene = TARIFY.filter((t) => t.uzivatelu !== null).map((t) => `${t.nazev} je pro ${t.uzivatelu === 1 ? "jednoho uživatele" : `${t.uzivatelu} uživatele`}`);
    const neomezene = TARIFY.filter((t) => t.uzivatelu === null).map((t) => t.nazev);
    if (neomezene.length) omezene.push(`${neomezene.length > 1 ? `${neomezene.slice(0, -1).join(", ")} a ${neomezene[neomezene.length - 1]} nemají` : `${neomezene[0]} nemá`} počet uživatelů omezený`);
    return omezene.join(", ") + ". Za jednotlivé uživatele se nepřiplácí.";
  }
  if (co === "pobocky") {
    return TARIFY.map((t) => {
      const c = CISLOVKA[t.pobocekVCene] ?? String(t.pobocekVCene);
      if (!t.pobockyNavic) return `${t.nazev} je pro ${t.pobocekVCene === 1 ? "jednu pobočku" : `${c} pobočky`}`;
      return `${t.nazev} má v ceně ${c} a další se přikupují`;
    }).join(", ") + ".";
  }
  return null;
}

// ---------------------------------------------------------------- bezpečný Markdown

export function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function slug(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

/** Jednopísmenné předložky a spojky nesmí zůstat na konci řádku. */
function nbsp(html: string): string {
  return html.replace(/(^|[\s(>„;])([vszkaiouVSZKAIOU]) (?=\S)/g, "$1$2&nbsp;");
}

function bezpecnyOdkaz(url: string): boolean {
  return /^\/(?!\/)[^\s"<>]*$/.test(url) || /^https:\/\/appjobi\.com(\/[^\s"<>]*)?$/.test(url) || /^mailto:[^\s"<>@]+@[^\s"<>]+$/.test(url) || /^#[a-z0-9-]+$/.test(url);
}

type Kontext = { nastaveni: Map<string, string>; chyby: string[]; soubor: string; odkazy: string[]; videa?: Set<string> };

export function inline(text: string, k: Kontext): string {
  let s = text.replace(/\{\{(\w+):([\w-]+)\}\}/g, (_c, druh: string, klic: string) => {
    let v: string | null | undefined = null;
    if (druh === "nastaveni") v = k.nastaveni.get(klic);
    else if (druh === "dostupnost") v = dostupnost(klic);
    else if (druh === "od_tarifu") v = odTarifu(klic);
    if (!v) { k.chyby.push(`${k.soubor}: neznámá značka {{${druh}:${klic}}}`); return ""; }
    return v;
  });
  s = esc(s);
  s = s.replace(/`([^`]+)`/g, "<kbd>$1</kbd>");
  s = s.replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>");
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_c, t: string, url: string) => {
    const u = url.replace(/&amp;/g, "&");
    if (!bezpecnyOdkaz(u)) { k.chyby.push(`${k.soubor}: nepovolený odkaz ${u}`); return t; }
    k.odkazy.push(u);
    return `<a href="${esc(u)}">${t}</a>`;
  });
  return nbsp(s);
}

export type Sekce = { id: string; nadpis: string; text: string };

export function telo(md: string, k: Kontext): { html: string; sekce: Sekce[] } {
  const bloky = md.split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean);
  const out: string[] = [];
  const sekce: Sekce[] = [{ id: "", nadpis: "", text: "" }];
  const pridejText = (t: string) => { sekce[sekce.length - 1].text += (sekce[sekce.length - 1].text ? " " : "") + t; };
  const cisty = (h: string) => h.replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">");
  for (const b of bloky) {
    const vid = /^\{\{video:([a-z0-9-]+)\|([^}]+)\}\}$/.exec(b);
    if (vid) {
      const [, id, popisek] = vid;
      const chybi = ["mp4", "webm", "jpg"].filter((x) => !k.videa?.has(`${id}.${x}`));
      if (chybi.length) k.chyby.push(`${k.soubor}: video „${id}“ nemá ve web/napoveda/videa soubory ${chybi.join(", ")}`);
      const u = `/napoveda/videa/${id}`;
      // preload="none": video se stáhne až po kliknutí, do té doby jen plakát.
      out.push(`<figure class="napoveda-video">
<video controls playsinline preload="none" width="1280" height="800" poster="${u}.jpg" aria-label="${esc(popisek)}">
<source src="${u}.mp4" type="video/mp4">
<source src="${u}.webm" type="video/webm">
</video>
<figcaption>${inline(popisek, k)}</figcaption>
</figure>`);
      continue;
    }
    const h = /^(#{2,3}) (.+)$/.exec(b);
    if (h) {
      const nadpis = inline(h[2], k);
      const id = slug(cisty(nadpis));
      out.push(`<h${h[1].length} id="${id}">${nadpis}</h${h[1].length}>`);
      if (h[1].length === 2) sekce.push({ id, nadpis: cisty(nadpis), text: "" });
      continue;
    }
    if (b.split("\n").every((l) => l.startsWith("- "))) {
      const polozky = b.split("\n").map((l) => inline(l.slice(2), k));
      out.push(`<ul>\n${polozky.map((p) => `<li>${p}</li>`).join("\n")}\n</ul>`);
      pridejText(polozky.map(cisty).join(" "));
      continue;
    }
    if (/^#|^<|^\d+\. /.test(b)) k.chyby.push(`${k.soubor}: nepodporovaný blok „${b.slice(0, 30)}…“`);
    const p = inline(b.replace(/\n/g, " "), k);
    out.push(`<p>${p}</p>`);
    pridejText(cisty(p));
  }
  return { html: out.join("\n"), sekce: sekce.filter((s) => s.text || s.nadpis) };
}

// ---------------------------------------------------------------- stránky

const ZAKLAD = "https://appjobi.com";

/** Drobečková navigace pro vyhledávače (schema.org BreadcrumbList): jobi → Nápověda → článek. */
function drobecky(polozky: { nazev: string; cesta: string }[]): string {
  const data = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: polozky.map((p, i) => ({ "@type": "ListItem", position: i + 1, name: p.nazev, item: ZAKLAD + p.cesta })),
  };
  // „<“ escapujeme, aby text článku nemohl ukončit <script>.
  return `<script type="application/ld+json">${JSON.stringify(data).replaceAll("<", "\\u003c")}</script>`;
}

function stranka(sablona: string, o: { titulek: string; popis: string; cesta: string; ogTyp: string; obsah: string; drobecky: { nazev: string; cesta: string }[] }): string {
  return sablona
    .replace("{{strukturovana_data}}", drobecky(o.drobecky))
    .replaceAll("{{titulek}}", esc(o.titulek))
    .replaceAll("{{popis}}", esc(o.popis))
    .replaceAll("{{kanonicka}}", ZAKLAD + o.cesta)
    .replaceAll("{{og_typ}}", o.ogTyp)
    .replace("{{obsah}}", o.obsah);
}

const NENASLI = `      <aside class="note" aria-labelledby="nenasli-h">
        <h2 id="nenasli-h">Když tu odpověď nenajdete</h2>
        <p>Napište na <a href="mailto:info@appjobi.com">info@appjobi.com</a>. Když jde o&nbsp;chybu v&nbsp;aplikaci, použijte raději <b>Nahlásit chybu</b> přímo v&nbsp;jobi. Přiloží se technické údaje a&nbsp;chyba se najde rychleji.</p>
      </aside>`;

export type Vystup = { soubory: Record<string, string>; chyby: string[]; index: IndexClanku[] };
export type IndexClanku = {
  id: string; url: string; kategorie: string; nazev: string; shrnuti: string;
  klicova_slova: string[]; obrazovky: string[]; pruvodci: string[]; overeno: string; sekce: Sekce[];
};

export function sestav(z: Zdroje): Vystup {
  const chyby: string[] = [];
  const nastaveni = nactiNastaveni(z.settings);
  const pruvodci = nactiPruvodce(z.pruvodci);
  const pruvodciPopis = nactiPruvodceSPopisem(z.pruvodci);
  if (pruvodciPopis.size !== pruvodci.size) chyby.push(`pruvodci.ts: ${pruvodci.size - pruvodciPopis.size} průvodců bez načteného popisu`);
  const stranky = nactiStranky(z.sidebar);
  if (nastaveni.size < 20) chyby.push(`strukturaNastaveni.ts: načteno jen ${nastaveni.size} podsekcí – změnil se formát?`);
  if (pruvodci.size < 40) chyby.push(`pruvodci.ts: načteno jen ${pruvodci.size} průvodců – změnil se formát?`);
  if (stranky.size < 10) chyby.push(`Sidebar.tsx: načteno jen ${stranky.size} stránek – změnil se formát?`);

  const clanky = Object.entries(z.clanky).sort(([a], [b]) => a.localeCompare(b)).map(([f, c]) => parsujClanek(f, c));
  const ids = new Set<string>();
  const soubory: Record<string, string> = {};
  const index: IndexClanku[] = [];
  const vsechnyOdkazy: Array<{ soubor: string; url: string }> = [];
  const kotvy = new Map<string, Set<string>>();

  for (const c of clanky) {
    const pref = c.soubor;
    if (!/^[a-z0-9-]+$/.test(c.id)) chyby.push(`${pref}: neplatné id „${c.id}“`);
    if (`${c.id}.md` !== c.soubor) chyby.push(`${pref}: id musí odpovídat názvu souboru`);
    if (ids.has(c.id)) chyby.push(`${pref}: duplicitní id`);
    ids.add(c.id);
    if (!KATEGORIE.some((k) => k.id === c.kategorie)) chyby.push(`${pref}: neznámá kategorie „${c.kategorie}“`);
    if (!c.nazev || !c.shrnuti) chyby.push(`${pref}: chybí název nebo shrnutí`);
    if (c.shrnuti.length > 160) chyby.push(`${pref}: shrnutí je delší než 160 znaků (meta description)`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(c.overeno) || Number.isNaN(Date.parse(c.overeno))) chyby.push(`${pref}: chybí nebo je neplatné „overeno“`);
    for (const o of c.obrazovky) {
      const [druh, klic] = o.includes(":") ? o.split(":") : ["page", o];
      if (druh === "settings" ? !nastaveni.has(klic) : !stranky.has(klic)) chyby.push(`${pref}: obrazovka „${o}“ v aplikaci neexistuje`);
    }
    for (const p of c.pruvodci) if (!pruvodci.has(p)) chyby.push(`${pref}: průvodce „${p}“ neexistuje`);

    const k: Kontext = { nastaveni, chyby, soubor: pref, odkazy: [], videa: new Set(z.videa ?? []) };
    const { html, sekce } = telo(c.telo, k);
    for (const u of k.odkazy) vsechnyOdkazy.push({ soubor: pref, url: u });
    kotvy.set(c.id, new Set(sekce.map((s) => s.id).filter(Boolean)));
    const text = sekce.map((s) => s.text).join(" ");
    if (/\d[\d\s]*Kč/.test(text)) chyby.push(`${pref}: ručně psaná cena – ceny patří jen do ceníku`);
    const maly = (c.nazev + " " + text).toLowerCase();
    for (const zak of ZAKAZANA_SLOVA) if (new RegExp(`(^|[^a-zá-ž])${zak}`).test(maly)) chyby.push(`${pref}: neveřejný technický pojem „${zak}“`);

    index.push({ id: c.id, url: `/napoveda/${c.id}`, kategorie: c.kategorie, nazev: c.nazev, shrnuti: c.shrnuti, klicova_slova: c.klicova_slova, obrazovky: c.obrazovky, pruvodci: c.pruvodci, overeno: c.overeno, sekce });

    const kat = KATEGORIE.find((x) => x.id === c.kategorie);
    const obsahH2 = sekce.filter((s) => s.id);
    const souvisejici = clanky.filter((x) => x.kategorie === c.kategorie && x.id !== c.id);
    const pruvodciHtml = c.pruvodci.filter((p) => pruvodci.has(p)).map((p) => `<li><a href="/servis/?pruvodce=${encodeURIComponent(p)}">${esc(pruvodci.get(p)!)}</a></li>`).join("\n");
    const overenoText = c.overeno.split("-").map(Number);
    const obsah = `
<header class="page-head">
  <div class="wrap">
    <p class="mono"><a href="/napoveda">Nápověda</a> / <a href="/napoveda#${esc(c.kategorie)}">${esc(kat?.nazev ?? "")}</a></p>
    <h1>${esc(c.nazev)}</h1>
    <p class="lead">${nbsp(esc(c.shrnuti))}</p>
  </div>
</header>

<section class="sec" aria-label="${esc(c.nazev)}">
  <div class="wrap grid">
    <div class="rail">
${obsahH2.length > 1 ? `      <nav class="toc" aria-label="Obsah článku">
        <span class="mono">V článku</span>
        <ol>
${obsahH2.map((s, i) => `          <li><a href="#${s.id}"><span class="n">${String(i + 1).padStart(2, "0")}</span><span>${esc(s.nadpis)}</span></a></li>`).join("\n")}
        </ol>
      </nav>` : ""}
    </div>
    <div class="body prose-body">
      <div class="prose">
${html}
${pruvodciHtml ? `<h2 id="pruvodce-v-aplikaci">Ukázat přímo v aplikaci</h2>
<p>Průvodce vás provede obrazovkou krok za krokem. Odkaz ho spustí ve webové verzi jobi po přihlášení; v&nbsp;desktopové aplikaci ho najdete pod <b>?</b> v&nbsp;levém menu.</p>
<ul>
${pruvodciHtml}
</ul>` : ""}
${souvisejici.length ? `<h2 id="souvisejici">Související návody</h2>
<ul>
${souvisejici.map((x) => `<li><a href="/napoveda/${x.id}">${esc(x.nazev)}</a></li>`).join("\n")}
</ul>` : ""}
${(WEB_KATEGORIE[c.kategorie] ?? []).length ? `<h2 id="na-webu">Na webu jobi</h2>
<ul>
${WEB_KATEGORIE[c.kategorie].map((w) => `<li><a href="${w.url}">${nbsp(esc(w.nazev))}</a></li>`).join("\n")}
</ul>` : ""}
<p class="mono">Ověřeno v&nbsp;aplikaci ${overenoText[2]}.&nbsp;${overenoText[1]}.&nbsp;${overenoText[0]}</p>
      </div>
${NENASLI}
    </div>
  </div>
</section>
`;
    soubory[`web/napoveda/${c.id}.html`] = stranka(z.sablona, { titulek: `${c.nazev} – nápověda jobi`, popis: c.shrnuti, cesta: `/napoveda/${c.id}`, ogTyp: "article", obsah, drobecky: [{ nazev: "jobi", cesta: "/" }, { nazev: "Nápověda", cesta: "/napoveda" }, { nazev: c.nazev, cesta: `/napoveda/${c.id}` }] });
  }

  // Odkazy mezi články a kotvy
  for (const { soubor, url } of vsechnyOdkazy) {
    const m = /^\/napoveda\/([a-z0-9-]+)(?:#([a-z0-9-]+))?$/.exec(url);
    if (url.startsWith("/napoveda/") && !m) chyby.push(`${soubor}: neplatný odkaz ${url}`);
    if (m && !ids.has(m[1])) chyby.push(`${soubor}: odkaz na neexistující článek ${url}`);
    if (m && m[2] && !kotvy.get(m[1])?.has(m[2])) chyby.push(`${soubor}: odkaz na neexistující kotvu ${url}`);
  }

  // Přesměrování starých kotev /napoveda#… na články
  const stare: Record<string, string> = {};
  for (const c of clanky) for (const s of [c.id, ...c.stare_kotvy]) {
    if (stare[s]) chyby.push(`${c.soubor}: stará kotva „${s}“ je už u ${stare[s]}`);
    stare[s] = `/napoveda/${c.id}`;
  }

  // Úvodní stránka
  const kategorie = KATEGORIE.map((k) => ({ ...k, clanky: clanky.filter((c) => c.kategorie === k.id) })).filter((k) => k.clanky.length);
  const uvod = `
<header class="page-head">
  <div class="wrap">
    <h1>Nápověda</h1>
    <p class="lead">Návody k&nbsp;tomu, co v&nbsp;jobi budete dělat každý den. U&nbsp;většiny je i&nbsp;interaktivní průvodce přímo v&nbsp;aplikaci.</p>
    <form role="search" action="/napoveda" method="get" style="margin-top:20px;max-width:640px">
      <label for="napoveda-hledani" class="mono">Hledat v&nbsp;nápovědě</label>
      <input id="napoveda-hledani" name="q" type="search" autocomplete="off" placeholder="Např. faktura, tisk, SMS, pozvat kolegu" style="display:block;width:100%;box-sizing:border-box;margin-top:6px;padding:12px 14px;font:inherit;font-size:16px;border:1px solid currentColor;border-radius:10px;background:transparent;color:inherit">
    </form>
    <div id="napoveda-vysledky" class="prose" aria-live="polite" style="max-width:640px;margin-top:12px"></div>
  </div>
</header>

<section class="sec" aria-label="Kategorie nápovědy">
  <div class="wrap grid">
    <div class="rail">
      <nav class="toc" aria-label="Obsah">
        <span class="mono">Kategorie</span>
        <ol>
${kategorie.map((k, i) => `          <li><a href="#${k.id}"><span class="n">${String(i + 1).padStart(2, "0")}</span><span>${esc(k.nazev)}</span></a></li>`).join("\n")}
        </ol>
      </nav>
    </div>
    <div class="body prose-body">
      <div class="prose">
${kategorie.map((k) => `<h2 id="${k.id}">${esc(k.nazev)}</h2>
<p>${nbsp(esc(k.popis))}</p>
<ul>
${k.clanky.map((c) => `<li><a href="/napoveda/${c.id}"><b>${esc(c.nazev)}</b></a> – ${nbsp(esc(c.shrnuti))}</li>`).join("\n")}
</ul>`).join("\n")}
      </div>
${NENASLI}
    </div>
  </div>
</section>
<script type="module" src="/napoveda/hledani-web.js"></script>
<script>
/* Staré odkazy /napoveda#kapitola vedou na nové články. */
(function () {
  var mapa = ${JSON.stringify(stare)};
  var h = location.hash.slice(1);
  if (mapa[h] && !document.getElementById(h)) location.replace(mapa[h]);
})();
</script>
`;
  // Stará kotva shodná s kategorií (#prvni-kroky, #sklad) zůstane na úvodní stránce u kategorie – i to je správný cíl.
  soubory["web/napoveda.html"] = stranka(z.sablona, {
    titulek: "Nápověda jobi – návody k zakázkám, skladu a fakturám",
    popis: "Návody k jobi: příjem zakázky, cenová nabídka a zákaznický portál, SMS, faktury, sklad, tým, pobočky, jobi Web a API.",
    cesta: "/napoveda",
    ogTyp: "website",
    obsah: uvod,
    drobecky: [{ nazev: "jobi", cesta: "/" }, { nazev: "Nápověda", cesta: "/napoveda" }],
  });
  const synonyma = [...nactiSynonyma(z.synonyma)];
  if (synonyma.length < 10) chyby.push("synonyma.txt: slovník je prázdný nebo se nenačetl");
  const katalogPruvodcu = [...pruvodciPopis].map(([id, p]) => {
    const clanek = clanky.find((c) => c.pruvodci.includes(id));
    return { id, nazev: p.nazev, popis: p.popis, ...(clanek ? { clanek: clanek.id } : {}) };
  });
  soubory["web/napoveda/index.json"] = JSON.stringify({ verze: 1, clanky: index, pruvodci: katalogPruvodcu, synonyma }) + "\n";
  soubory["web/napoveda/hledani.js"] = prelozDoJs(z.hledani);
  soubory["web/napoveda/hledani-web.js"] = prelozDoJs(z.hledaniWeb);
  return { soubory, chyby, index };
}

// ---------------------------------------------------------------- CLI

async function main() {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const koren = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..");
  const cti = (p: string) => fs.readFileSync(path.join(koren, p), "utf8");
  const dir = path.join(koren, "docs/napoveda/clanky");
  const clanky: Record<string, string> = {};
  for (const f of fs.readdirSync(dir)) if (f.endsWith(".md")) clanky[f] = fs.readFileSync(path.join(dir, f), "utf8");
  const v = sestav({ settings: cti("src/pages/Settings/strukturaNastaveni.ts"), pruvodci: cti("src/lib/pruvodci.ts"), sidebar: cti("src/layout/Sidebar.tsx"), sablona: cti("docs/napoveda/_sablona.html"), clanky, synonyma: cti("docs/napoveda/synonyma.txt"), hledani: cti("src/lib/napovedaHledani.ts"), hledaniWeb: cti("src/lib/napovedaHledaniWeb.ts"), videa: fs.existsSync(path.join(koren, "web/napoveda/videa")) ? fs.readdirSync(path.join(koren, "web/napoveda/videa")) : [] });
  if (v.chyby.length) { console.error(v.chyby.join("\n")); process.exit(1); }
  const cil = path.join(koren, "web/napoveda");
  fs.mkdirSync(cil, { recursive: true });
  for (const f of fs.readdirSync(cil)) if (f !== "videa" && !v.soubory[`web/napoveda/${f}`]) fs.rmSync(path.join(cil, f));
  for (const [p, obsah] of Object.entries(v.soubory)) fs.writeFileSync(path.join(koren, p), obsah);
  console.log(`Nápověda: ${v.index.length} článků, ${Object.keys(v.soubory).length} souborů.`);
}

if (typeof process !== "undefined" && process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop()!)) void main();
