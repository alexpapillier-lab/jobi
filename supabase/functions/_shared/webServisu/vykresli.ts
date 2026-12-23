/**
 * Web servisu – vykreslení do HTML. Čistá funkce: stejný kód vrací stránku
 * z edge funkce `public-site` i náhled v Nastavení, takže náhled nelže.
 *
 * Zásady:
 *  - Všechno, co napsal servis (texty, názvy modelů a oprav), jde ven přes
 *    escapeHtml. Vlastní HTML ani skripty servis vložit nemůže.
 *  - Stránka funguje bez JavaScriptu: ceník je hotový v HTML (modely jsou
 *    <details>). Skript jen přidává hledání a předvyplnění objednávky.
 *  - Žádné cookies, žádné měření, žádné zdroje třetích stran. Písma jdou
 *    z téhož původu (`fonty`), mapa je jen odkaz.
 */
import { escapeHtml as e } from "../html.ts";
import type { VerejnyKatalog, VerejnaOprava } from "../verejnyKatalog.ts";
import { AKCENT_SABLONY, barvaTextuNa, type PismoNadpisu, type ProfilWebu, type Sablona, type SekceWebu, type WebNastaveni } from "./nastaveni.ts";

export type VstupWebu = {
  profil: ProfilWebu;
  web: WebNastaveni;
  katalog: VerejnyKatalog;
  /** Kanonická adresa webu (https://<slug>.appjobi.com). */
  adresa: string;
  /** Formulář objednávky (Jobi Web): adresa skriptu, nebo null = jen telefon a e-mail. */
  objednavkaSkript: string | null;
  /** Online rezervace termínu: adresa skriptu, nebo null = servis rezervace nemá zapnuté. */
  rezervaceSkript?: string | null;
  /** Základ adresy písem, např. "/_jobi/fonts/". Prázdné = systémová písma. */
  fonty: string;
  /** Náhled v aplikaci: noindex a žádné načítání formuláře. */
  nahled?: boolean;
  /** Stránka jednoho modelu (/oprava/<adresa>); bez ní úvodní stránka. */
  stranka?: StrankaModelu | null;
};

/* ---------- ceník jako strom ---------- */

export type ModelCeniku = { id: string; nazev: string; opravy: VerejnaOprava[]; od: number | null };
export type SkupinaCeniku = { id: string; nazev: string; modely: ModelCeniku[] };

/**
 * Značka → kategorie → model → opravy. Skupina je kategorie; když má značka
 * jedinou kategorii, jmenuje se skupina po značce („Apple“), jinak
 * „Apple · iPhone“. Modely bez veřejné opravy se nevypisují.
 */
export function stromCeniku(k: VerejnyKatalog): { skupiny: SkupinaCeniku[]; obecne: VerejnaOprava[] } {
  const opravyModelu = new Map<string, VerejnaOprava[]>();
  const obecne: VerejnaOprava[] = [];
  k.repairs.forEach((o) => {
    if (o.model_ids.length === 0) { obecne.push(o); return; }
    o.model_ids.forEach((id) => {
      const s = opravyModelu.get(id);
      if (s) s.push(o); else opravyModelu.set(id, [o]);
    });
  });
  const skupiny: SkupinaCeniku[] = [];
  k.brands.forEach((z) => {
    const kategorie = k.categories.filter((c) => c.brand_id === z.id);
    kategorie.forEach((c) => {
      const modely = k.models.filter((m) => m.category_id === c.id).map((m): ModelCeniku => {
        const poradi = (o: VerejnaOprava, i: number) => (typeof o.model_order[m.id] === "number" ? o.model_order[m.id] : 1e6 + i);
        const opravy = (opravyModelu.get(m.id) ?? []).map((o, i) => ({ o, p: poradi(o, i) })).sort((a, b) => a.p - b.p).map((x) => x.o);
        const ceny = opravy.map((o) => o.price_incl_vat).filter((c) => c > 0);
        return { id: m.id, nazev: m.name, opravy, od: ceny.length ? Math.min(...ceny) : null };
      }).filter((m) => m.opravy.length > 0);
      if (modely.length === 0) return;
      const stejne = c.name.trim().toLowerCase() === z.name.trim().toLowerCase();
      skupiny.push({ id: c.id, nazev: kategorie.length === 1 || stejne ? z.name : `${z.name} · ${c.name}`, modely });
    });
  });
  return { skupiny, obecne };
}

export function kc(castka: number): string {
  const cele = Math.round(castka * 100) / 100;
  const [a, b] = cele.toFixed(2).split(".");
  const tisice = a.replace(/\B(?=(\d{3})+(?!\d))/g, "\u00a0");
  return `${tisice}${b === "00" ? "" : "," + b}\u00a0Kč`;
}

/* ---------- skript stránky ---------- */

/**
 * Jediný vložený skript webu. Je konstantní (žádná data servisu v něm
 * nejsou), takže ho CSP povoluje otiskem – viz `otiskSkriptu`.
 */
export const SKRIPT_WEBU = `(function(){
var d=document,hl=d.getElementById("hl"),box=d.getElementById("hled"),nic=d.getElementById("nic");
function n(s){return (s||"").toLowerCase().normalize("NFD").replace(/[\\u0300-\\u036f]/g,"")}
if(hl&&box){box.hidden=false;
var mody=[].slice.call(d.querySelectorAll("details.mod")),sk=[].slice.call(d.querySelectorAll(".sk"));
hl.addEventListener("input",function(){
var q=n(hl.value).split(/\\s+/).filter(Boolean),neco=false;
mody.forEach(function(m){
var jm=n(m.getAttribute("data-n")),rad=[].slice.call(m.querySelectorAll("li")),sedi=0;
var cely=q.length&&q.every(function(s){return jm.indexOf(s)>=0});
rad.forEach(function(li){var t=jm+" "+n(li.getAttribute("data-n"));var ok=!q.length||cely||q.every(function(s){return t.indexOf(s)>=0});li.hidden=!ok;if(ok)sedi++});
m.hidden=q.length>0&&!sedi;m.open=q.length>0&&sedi>0&&!cely;
if(!m.hidden)neco=true});
sk.forEach(function(s){s.hidden=!s.querySelector("details.mod:not([hidden])")});
if(nic)nic.hidden=neco||!q.length});}
d.addEventListener("click",function(ev){
var a=ev.target.closest&&ev.target.closest("a[data-o]");if(!a)return;
var v={model_id:a.getAttribute("data-m")||"",repair_id:a.getAttribute("data-o")};
window.__jobiObjednat=v;d.dispatchEvent(new CustomEvent("jobi:objednat",{detail:v}));
window.__jobiRezervovat=v;d.dispatchEvent(new CustomEvent("jobi:rezervovat",{detail:v}));});
})();`;

/** Otisk skriptu pro CSP: `script-src 'sha256-…'`. */
export async function otiskSkriptu(): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(SKRIPT_WEBU));
  let bin = "";
  new Uint8Array(hash).forEach((b) => { bin += String.fromCharCode(b); });
  return `sha256-${btoa(bin)}`;
}

/**
 * CSP veřejného webu. Skript jen náš (otiskem) a formulář objednávky z jobi;
 * spojení jen na jobi. `puvodFunkci` je původ edge funkcí (formulář odesílá
 * přímo tam, aby limity viděly adresu návštěvníka).
 */
export function cspWebu(otisk: string, puvodFunkci: string | null, rezervace = false): string {
  const jobi = ["https://api.appjobi.com", ...(puvodFunkci ? [puvodFunkci] : [])].join(" ");
  return [
    "default-src 'none'",
    `script-src '${otisk}' ${jobi}`,
    "style-src 'unsafe-inline'",
    "font-src 'self'",
    "img-src 'self' data:",
    `connect-src ${jobi}`,
    // Rezervace: rám s ověřením „nejste robot“ běží na appjobi.com/overeni.
    ...(rezervace ? ["frame-src https://appjobi.com"] : []),
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
}

/* ---------- šablona Dílna ---------- */

const PATKOVE = `"Iowan Old Style", "Palatino Linotype", Palatino, "Book Antiqua", Georgia, serif`;
const BEZPATKOVE = `"Plex Sans", system-ui, -apple-system, "Segoe UI", sans-serif`;

/** Barvy a základní písmo šablony; akcent, rohy a písmo nadpisů si servis mění sám. */
const VZHLED: Record<Sablona, { bg: string; plocha: string; text: string; tlum: string; linka: string; font: string; nadpis: Exclude<PismoNadpisu, "sablona"> }> = {
  dilna: { bg: "#f3f2ee", plocha: "#fbfaf8", text: "#15171b", tlum: "#62666e", linka: "#d6d3cb", font: BEZPATKOVE, nadpis: "bezpatkove" },
  atelier: { bg: "#f5efe4", plocha: "#fbf7ef", text: "#241f19", tlum: "#6f665a", linka: "#d9cfbe", font: PATKOVE, nadpis: "patkove" },
  puls: { bg: "#0c0e11", plocha: "#16191e", text: "#f3f5f7", tlum: "#9aa1ab", linka: "#2a2f37", font: BEZPATKOVE, nadpis: "bezpatkove" },
};

const PISMO_NADPISU = {
  bezpatkove: `"Plex Sans", system-ui, -apple-system, "Segoe UI", sans-serif`,
  patkove: `"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif`,
  technicke: `"Plex Mono", ui-monospace, "SF Mono", Menlo, monospace`,
} as const;

function fontFace(zaklad: string): string {
  if (!zaklad) return "";
  const z = zaklad.replace(/["\\\n<>]/g, "");
  const ff = (rodina: string, soubor: string, vaha: string, ext: boolean) =>
    `@font-face{font-family:"${rodina}";src:url("${z}${soubor}") format("woff2");font-weight:${vaha};font-display:swap;${ext ? "unicode-range:U+0100-024F,U+1E00-1EFF,U+2020,U+20A0-20AB;" : ""}}`;
  return ff("Plex Sans", "ibm-plex-sans-var-latin-ext.woff2", "100 700", true) + ff("Plex Sans", "ibm-plex-sans-var-latin.woff2", "100 700", false) +
    ff("Plex Mono", "ibm-plex-mono-400-latin-ext.woff2", "400", true) + ff("Plex Mono", "ibm-plex-mono-400-latin.woff2", "400", false) +
    ff("Plex Mono", "ibm-plex-mono-500-latin-ext.woff2", "500", true) + ff("Plex Mono", "ibm-plex-mono-500-latin.woff2", "500", false);
}

const CSS = `*,*::before,*::after{box-sizing:border-box}
html{-webkit-text-size-adjust:100%;scroll-behavior:smooth;scroll-padding-top:84px}
body{margin:0;background:var(--bg);color:var(--text);font:16px/1.55 var(--font)}
[hidden]{display:none!important}
a{color:inherit}
:focus-visible{outline:2px solid var(--akcent);outline-offset:2px}
@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
.sr:focus{position:fixed;left:8px;top:8px;width:auto;height:auto;clip-path:none;background:var(--plocha);padding:8px 12px;z-index:50}
.w{max-width:1180px;margin:0 auto;padding:0 24px}
.mono{font:500 12px/1.4 var(--mono);letter-spacing:.06em;text-transform:uppercase;color:var(--tlum)}
h1,h2,h3{font-family:var(--nadpis);margin:0;letter-spacing:-.02em}
h2{font-size:clamp(26px,3.4vw,38px);font-weight:600;line-height:1.1}
.tl{display:inline-flex;align-items:center;gap:8px;font:600 15px var(--font);padding:11px 16px;border-radius:var(--r);background:var(--akcent);color:var(--na);border:0;text-decoration:none;cursor:pointer;white-space:nowrap}
.tl:hover{filter:brightness(1.07)}
.tl.ob{background:none;color:var(--text);box-shadow:inset 0 0 0 1px var(--text)}
.lista{border-bottom:1px solid var(--linka);font:400 12.5px/1.3 var(--mono);color:var(--tlum)}
.lista .w{display:flex;gap:22px;padding-block:9px;align-items:center}
.lista a{text-decoration:none;color:var(--text);margin-left:auto;white-space:nowrap}
.lista span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.hl{position:sticky;top:0;z-index:20;background:var(--bg);border-bottom:1px solid var(--linka)}
.hl .w{display:flex;align-items:center;gap:28px;height:64px}
.logo{display:flex;align-items:center;gap:10px;font-weight:600;font-size:18px;text-decoration:none;letter-spacing:-.01em;min-width:0}
.logo i{flex:none;width:30px;height:30px;background:var(--text);color:var(--bg);display:grid;place-items:center;font:500 15px var(--mono);font-style:normal;border-radius:var(--r)}
.logo span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.hl nav{display:flex;gap:22px;margin-left:auto;font-size:15px}
.hl nav a{text-decoration:none;color:var(--tlum)}
.hl nav a:hover{color:var(--text)}
.hero{border-bottom:1px solid var(--linka);background-image:linear-gradient(var(--linka) 1px,transparent 1px),linear-gradient(90deg,var(--linka) 1px,transparent 1px);background-size:48px 48px;background-position:center top;position:relative}
.hero::before{content:"";position:absolute;inset:0;background:radial-gradient(ellipse at 30% 40%,var(--bg) 35%,rgba(243,242,238,.6) 75%)}
.hero .w{position:relative;padding-block:72px 64px}
.hero h1{font-size:clamp(36px,6vw,72px);font-weight:600;line-height:1;margin:16px 0 18px;max-width:14em;text-wrap:balance}
.hero p{font-size:18px;color:var(--tlum);max-width:34em;margin:0 0 28px;white-space:pre-line}
.hero .ak{display:flex;gap:10px;flex-wrap:wrap}
main{display:flex;flex-direction:column}
section{padding-block:64px;border-bottom:1px solid var(--linka)}
.nad{margin-bottom:26px}
.nad p{margin:8px 0 0;color:var(--tlum);max-width:40em}
.hled{position:relative;margin-bottom:18px;max-width:520px}
.hled input{width:100%;font:400 17px var(--font);padding:14px 16px;border:1.5px solid var(--text);border-radius:var(--r);background:var(--plocha);color:var(--text)}
.sk{margin-top:26px}
.sk>h3{font:500 12px var(--mono);letter-spacing:.06em;text-transform:uppercase;color:var(--tlum);margin-bottom:8px}
.cen{border:1px solid var(--text);border-radius:var(--r);background:var(--plocha);overflow:hidden}
details.mod{border-bottom:1px solid var(--linka)}
details.mod:last-child{border-bottom:0}
details.mod>summary{list-style:none;cursor:pointer;display:flex;justify-content:space-between;gap:12px;align-items:baseline;padding:13px 16px;font-weight:600}
details.mod>summary::-webkit-details-marker{display:none}
details.mod>summary:hover{background:var(--bg)}
details.mod[open]>summary{background:var(--text);color:var(--bg)}
details.mod>summary small{font:400 12.5px var(--mono);opacity:.7;white-space:nowrap}
.opr{list-style:none;margin:0;padding:0}
.opr li{display:grid;grid-template-columns:1fr auto auto auto;gap:6px 18px;align-items:center;padding:12px 16px;border-top:1px solid var(--linka)}
.opr p{margin:2px 0 0;color:var(--tlum);font-size:13.5px;white-space:pre-line}
.opr .t{font:400 13px var(--mono);color:var(--tlum);white-space:nowrap}
.opr .c{font:500 15px var(--mono);white-space:nowrap}
.opr .tl{padding:8px 12px;font-size:14px}
.pozn{margin-top:14px;font-size:14px;color:var(--tlum)}
.vic{margin:0;padding:10px 16px;border-top:1px solid var(--linka);font-size:13.5px;color:var(--tlum)}
.kroky{display:grid;grid-template-columns:repeat(3,1fr);border-top:1px solid var(--text);margin:0;padding:0;list-style:none}
.kroky li{padding:20px 20px 0 0;border-right:1px solid var(--linka)}
.kroky li+li{padding-left:20px}
.kroky li:last-child{border:0}
.kroky b{font:500 13px var(--mono);color:var(--akcent)}
.kroky h3{font-size:19px;margin:22px 0 6px;letter-spacing:-.01em}
.kroky p{margin:0;color:var(--tlum);font-size:15px}
.onas p{font-size:19px;line-height:1.6;margin:16px 0 0;max-width:38em;white-space:pre-line}
.faq .w{display:grid;grid-template-columns:1fr 2fr;gap:48px}
.faq details{border-top:1px solid var(--linka)}
.faq details:last-child{border-bottom:1px solid var(--linka)}
.faq summary{cursor:pointer;padding:18px 0;font-weight:600;font-size:18px;list-style:none;display:flex;justify-content:space-between;gap:16px}
.zp>label{display:inline-flex;align-items:center;margin:0 8px 14px 0;padding:10px 14px;border:1px solid var(--text);border-radius:var(--r);font:600 14px var(--font);cursor:pointer}
.zp>input:checked+label{background:var(--text);color:var(--bg)}.zp>input:focus-visible+label{outline:2px solid var(--akcent);outline-offset:2px}
.zp-p{display:none}#zp-r:checked~.zp-pr,#zp-o:checked~.zp-po{display:block}
#jobi-rezervace .jobi-rez{--jobi-akcent:var(--akcent)}#jobi-rezervace .jobi-rez__odeslat{color:var(--na)}
.faq summary::after{content:"+";font:400 22px var(--mono);color:var(--akcent)}
.faq details[open] summary::after{content:"–"}
.faq summary::-webkit-details-marker{display:none}
.faq details p{margin:0 0 20px;color:var(--tlum);max-width:46em;white-space:pre-line}
.pob{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:32px}
.pob h3{font:500 12px var(--mono);letter-spacing:.06em;text-transform:uppercase;color:var(--tlum);margin-bottom:10px}
.pob .v{font-size:21px;font-weight:600;text-decoration:none;display:block;letter-spacing:-.01em}
.pob p{margin:8px 0 0;white-space:pre-line}
.pob .ot{color:var(--tlum);font-size:15px}
.pata{padding-block:28px;font-size:14px;color:var(--tlum)}
.pata .w{display:flex;gap:20px;flex-wrap:wrap;justify-content:space-between}
.pata a{color:inherit}
.dole{display:none}
.oblouk{display:none}
@media (max-width:900px){
.hl nav{display:none}.hl .w{height:56px}.hl .tl{margin-left:auto;padding:9px 12px;font-size:14px}
.hero .w{padding-block:40px}section{padding-block:44px}
.opr li{grid-template-columns:1fr auto}.opr .t{grid-column:1;grid-row:2}.opr .tl{grid-column:2;grid-row:2}
.kroky{grid-template-columns:1fr}.kroky li{padding:16px 0!important;border-right:0;border-bottom:1px solid var(--linka)}.kroky h3{margin-top:8px}
.faq .w{grid-template-columns:1fr;gap:24px}
.dole{display:grid;grid-template-columns:1fr 1.4fr;gap:8px;position:sticky;bottom:0;padding:10px 14px calc(10px + env(safe-area-inset-bottom));background:var(--bg);border-top:1px solid var(--text);z-index:15}
.dole .tl{justify-content:center}.dole.j{grid-template-columns:1fr}
}`;

/**
 * Šablona Ateliér: stejná kostra stránky, jiný vzhled i rozvržení (úvod ve
 * dvou sloupcích s obloukem, ceník jako lístek uprostřed, kroky s římskými
 * číslicemi, iniciála v „O nás“). Pravidla jsou pod třídou .s-atelier, takže
 * přebíjejí základ bez !important.
 */
const CSS_ATELIER = `.s-atelier{font-size:18px;line-height:1.65}
.s-atelier h1,.s-atelier h2,.s-atelier h3{font-weight:400;letter-spacing:-.015em}
.s-atelier h2{font-size:clamp(32px,4.6vw,54px);line-height:1.05;text-wrap:balance}
.s-atelier .mono{font:500 12px/1.4 var(--sans);letter-spacing:.16em;color:var(--akcent)}
.s-atelier .tl{font:500 13px var(--sans);letter-spacing:.12em;text-transform:uppercase;padding:15px 24px}
.s-atelier .tl.ob{box-shadow:none;padding:0 0 3px;border-radius:0;border-bottom:1px solid currentColor}
.s-atelier .lista{font:400 12.5px/1.3 var(--sans)}
.s-atelier .hl .w{height:76px}
.s-atelier .logo{font:italic 400 25px var(--nadpis)}
.s-atelier .logo i{display:none}
.s-atelier .hl nav{font:400 14px var(--sans)}
.s-atelier .hero{background:none}
.s-atelier .hero::before{display:none}
.s-atelier .hero .w{display:grid;grid-template-columns:1.15fr .85fr;gap:64px;align-items:center;padding-block:72px}
.s-atelier .hero h1{font-size:clamp(44px,7vw,92px);font-weight:400;line-height:1;margin:22px 0 26px}
.s-atelier .hero p{font-size:20px;margin-bottom:34px}
.s-atelier .hero .ak{gap:26px;align-items:center}
.s-atelier .oblouk{display:block;aspect-ratio:4/5;border-radius:999px 999px var(--r) var(--r);background:var(--akcent);background-image:radial-gradient(circle at 30% 25%,rgba(255,255,255,.38),transparent 70%),repeating-radial-gradient(circle at 50% 110%,transparent 0 38px,rgba(255,255,255,.1) 38px 39px)}
.s-atelier section{padding-block:96px}
.s-atelier .nad{text-align:center;margin-bottom:36px}
.s-atelier .nad p{margin:16px auto 0;max-width:32em}
.s-atelier .hled{margin-inline:auto;max-width:560px}
.s-atelier .hled input{font:italic 400 22px var(--font);border:0;border-bottom:1px solid var(--text);border-radius:0;background:none;padding:10px 0;text-align:center}
.s-atelier .sk{max-width:760px;margin-inline:auto;margin-top:40px}
.s-atelier .sk>h3{font:italic 400 24px var(--nadpis);letter-spacing:0;text-transform:none;color:var(--text);text-align:center;margin-bottom:14px}
.s-atelier .cen{position:relative;border:1px solid var(--linka);padding:12px 34px 16px;overflow:visible}
.s-atelier .cen::before{content:"";position:absolute;inset:6px;border:1px solid var(--linka);pointer-events:none}
.s-atelier details.mod>summary{padding:14px 0;font-size:20px;font-weight:400}
.s-atelier details.mod>summary:hover{background:none;color:var(--akcent)}
.s-atelier details.mod[open]>summary{background:none;color:var(--akcent);font-style:italic}
.s-atelier details.mod>summary small{font:400 13px var(--sans)}
.s-atelier .opr li{padding:12px 0;border-top:1px dotted var(--tlum)}
.s-atelier .opr p{font:400 14px var(--sans)}
.s-atelier .opr .t{font:400 13px var(--sans)}
.s-atelier .opr .c{font:italic 400 20px var(--font)}
.s-atelier .opr .tl{padding:9px 14px;font-size:11px}
.s-atelier .vic{padding:10px 0;font:400 13.5px var(--sans)}
.s-atelier .pozn{text-align:center;font:400 15px var(--sans)}
.s-atelier .zp{text-align:center}
.s-atelier .zp>label{font:500 12px var(--sans);letter-spacing:.12em;text-transform:uppercase;border-color:var(--linka);border-radius:99px}
.s-atelier .zp-p{text-align:left}
.s-atelier .kroky{grid-template-columns:1fr;max-width:760px;margin-inline:auto;border-top:0;counter-reset:krok}
.s-atelier .kroky li,.s-atelier .kroky li+li{display:grid;grid-template-columns:86px 1fr;padding:26px 0;border-right:0;border-bottom:1px solid var(--linka);counter-increment:krok}
.s-atelier .kroky li:last-child{border-bottom:0}
.s-atelier .kroky b{grid-row:1/3;font-size:0}
.s-atelier .kroky b::before{content:counter(krok,upper-roman) ".";font:italic 400 44px/1 var(--nadpis);color:var(--akcent)}
.s-atelier .kroky h3{font-size:26px;margin:0 0 6px}
.s-atelier .kroky p{font-size:17px}
.s-atelier .onas .w{max-width:760px}
.s-atelier .onas .mono,.s-atelier .onas h2{text-align:center}
.s-atelier .onas p{font-size:22px;margin-top:28px;max-width:none}
.s-atelier .onas p::first-letter{font:italic 400 3.6em/.82 var(--nadpis);float:left;padding:6px 12px 0 0;color:var(--akcent)}
.s-atelier .faq .w{grid-template-columns:1fr;gap:36px;max-width:760px;text-align:center}
.s-atelier .faq details{text-align:left}
.s-atelier .faq summary{font:italic 400 23px var(--nadpis)}
.s-atelier .faq summary::after{font-family:var(--sans)}
.s-atelier .faq details p{font-size:17px}
.s-atelier .pob{text-align:center}
.s-atelier .pob h3{font:500 12px var(--sans);letter-spacing:.16em;color:var(--akcent)}
.s-atelier .pob .v{font:italic 400 26px/1.3 var(--nadpis)}
.s-atelier .pob p{font:400 16px/1.6 var(--sans)}
.s-atelier .pata{font:400 13px var(--sans);text-align:center}
.s-atelier .pata .w{justify-content:center}
.s-atelier .dole{border-top-color:var(--linka)}
@media (max-width:900px){
.s-atelier{font-size:17px}
.s-atelier .hl .w{height:60px}.s-atelier .logo{font-size:21px}.s-atelier .hl .tl{padding:11px 14px;font-size:11px}
.s-atelier .hero .w{grid-template-columns:1fr;gap:32px;padding-block:44px}.s-atelier .oblouk{aspect-ratio:5/3}
.s-atelier section{padding-block:60px}
.s-atelier .cen{padding:8px 20px 12px}
.s-atelier .kroky li,.s-atelier .kroky li+li{grid-template-columns:64px 1fr;padding:22px 0}
.s-atelier .dole .tl{padding:13px 10px}.s-atelier .dole .tl.ob{border:0;text-decoration:underline;text-underline-offset:4px}
}`;

/**
 * Šablona Puls: tmavá, sekce jako zaoblené panely, plovoucí hlavička,
 * obří nadpis verzálkami, ceník jako samostatné karty modelů. Zaoblení
 * panelů se odvozuje od nastavení rohů (--r), tlačítka jsou vždy pilulky.
 */
const CSS_PULS = `.s-puls{color-scheme:dark}
.s-puls h1,.s-puls h2,.s-puls h3{font-weight:700;letter-spacing:-.04em}
.s-puls h2{font-size:clamp(34px,5.4vw,64px);line-height:.98}
.s-puls .mono{font:600 13px/1.4 var(--font);letter-spacing:.08em;color:var(--akcent)}
.s-puls .tl{font-weight:700;padding:13px 20px;border-radius:99px;justify-content:center}
.s-puls .tl.ob{background:var(--plocha);box-shadow:inset 0 0 0 1px var(--linka)}
.s-puls .lista{border:0;font:500 13px/1.3 var(--font)}
.s-puls .hl{top:0;padding-top:10px;background:linear-gradient(var(--bg) 55%,transparent);border:0;margin-bottom:6px}
.s-puls .hl .w{height:auto;gap:6px;padding:7px 7px 7px 20px;max-width:1132px;border-radius:99px;background:rgba(22,25,30,.86);-webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px);box-shadow:inset 0 0 0 1px var(--linka)}
.s-puls .logo{font-weight:700;font-size:19px;letter-spacing:-.03em;margin-right:auto}
.s-puls .logo i{width:12px;height:12px;border-radius:50%;background:var(--akcent);font-size:0}
.s-puls .hl nav{gap:0;margin-left:0}
.s-puls .hl nav a{padding:9px 14px;border-radius:99px;font-size:14px;font-weight:500}
.s-puls .hl nav a:hover{background:var(--bg)}
.s-puls .hero{background:none;border:0}
.s-puls .hero::before{inset:auto -10% 0 auto;width:60%;height:70%;background:radial-gradient(ellipse at 70% 60%,var(--akcent),transparent 65%);opacity:.14;filter:blur(40px)}
.s-puls .hero .w{padding-block:56px 44px}
.s-puls .hero h1{font-size:clamp(48px,10.5vw,148px);font-weight:700;text-transform:uppercase;letter-spacing:-.055em;line-height:.96;max-width:none;margin:18px 0 26px}
.s-puls .hero p{font-size:20px}
.s-puls main{gap:10px;padding-bottom:40px}
.s-puls section{border:0;padding-block:0}
.s-puls section>.w{background:var(--plocha);border-radius:calc(var(--r)*1.6 + 8px);padding:clamp(22px,4vw,52px);box-shadow:inset 0 0 0 1px var(--linka);max-width:1132px}
.s-puls .hled input{border:0;border-radius:99px;background:var(--bg);box-shadow:inset 0 0 0 1px var(--linka);padding:15px 22px}
.s-puls .sk>h3{font:600 13px var(--font);letter-spacing:.08em}
.s-puls .cen{border:0;background:none;display:grid;gap:8px;overflow:visible}
.s-puls details.mod,.s-puls details.mod:last-child{border:0;border-radius:calc(var(--r) + 6px);background:var(--bg);box-shadow:inset 0 0 0 1px var(--linka);overflow:hidden}
.s-puls details.mod>summary{padding:18px 20px;font-size:18px;font-weight:700;letter-spacing:-.02em}
.s-puls details.mod>summary:hover{background:none;box-shadow:inset 0 0 0 1px var(--akcent);border-radius:inherit}
.s-puls details.mod[open]>summary{background:var(--akcent);color:var(--na)}
.s-puls details.mod>summary small{font:600 13px var(--font);opacity:.8}
.s-puls .opr li{padding:14px 20px}
.s-puls .vic{padding:12px 20px}
.s-puls .opr .t{font:500 13px var(--font)}
.s-puls .opr .c{font:700 17px var(--font);letter-spacing:-.02em}
.s-puls .zp>label{border-radius:99px;border-color:var(--linka);font-weight:600}
.s-puls .zp>input:checked+label{background:var(--akcent);color:var(--na);border-color:var(--akcent)}
.s-puls .kroky{border-top:0;gap:10px}
.s-puls .kroky li,.s-puls .kroky li+li{padding:22px;border:0;border-radius:calc(var(--r) + 6px);background:var(--bg);box-shadow:inset 0 0 0 1px var(--linka)}
.s-puls .kroky li:first-child{background:var(--akcent);color:var(--na);box-shadow:none}
.s-puls .kroky li:first-child b,.s-puls .kroky li:first-child p{color:inherit}
.s-puls .kroky b{font:700 34px/1 var(--font);letter-spacing:-.04em}
.s-puls .kroky h3{font-size:22px;margin-top:38px}
.s-puls .onas p{font-size:clamp(20px,2.6vw,30px);line-height:1.35;letter-spacing:-.02em;font-weight:500;max-width:30em}
.s-puls .faq details{border:0;border-radius:calc(var(--r) + 6px);background:var(--bg);box-shadow:inset 0 0 0 1px var(--linka);padding:0 20px;margin-bottom:8px}
.s-puls .faq details:last-child{border:0}
.s-puls .faq summary{font-weight:700;letter-spacing:-.02em}
.s-puls .pob>div{padding:22px;border-radius:calc(var(--r) + 6px);background:var(--bg);box-shadow:inset 0 0 0 1px var(--linka)}
.s-puls .pob{gap:10px}
.s-puls .pob h3{font:600 13px var(--font);letter-spacing:.08em;color:var(--akcent)}
.s-puls .pob .v{font-size:26px;font-weight:700;letter-spacing:-.03em}
.s-puls .dole{border-top-color:var(--linka)}
@media (max-width:900px){
.s-puls .hl .w{margin-inline:10px;padding-left:16px}
.s-puls .hero .w{padding-block:32px}
.s-puls section{padding-inline:10px}
.s-puls .kroky li,.s-puls .kroky li+li{padding:20px!important}.s-puls .kroky h3{margin-top:16px}
.s-puls .opr li{padding:14px 16px}
}`;

const CSS_SABLONY: Record<Sablona, string> = { dilna: "", atelier: CSS_ATELIER, puls: CSS_PULS };

const KROKY: [string, string][] = [
  ["Vyberete opravu", "V ceníku najdete své zařízení a cenu znáte dřív, než vyrazíte."],
  ["Předáte zařízení", "Přinesete ho osobně, nebo se s námi domluvíte na jiném způsobu předání."],
  ["Převezmete opravené", "Dáme vědět, až bude hotovo. Když se cena změní, nejdřív se zeptáme."],
];

const telOdkaz = (t: string) => `tel:${t.replace(/[^\d+]/g, "")}`;

/** Stránka modelu: vlastní adresa, titulek a ceník jen toho modelu. */
export type StrankaModelu = { adresa: string; skupina: string; model: ModelCeniku };

export const CESTA_MODELU = "/oprava/";
const MAX_STRANEK = 2000;

/** „iPhone 15 Pro Max“ → „iphone-15-pro-max“. */
export function adresaModelu(nazev: string): string {
  return nazev.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "");
}

/**
 * Modely s veřejnou opravou a jejich adresy. Stejně pojmenované modely
 * (stejný název u dvou značek) dostanou příponu -2, -3… v pořadí ceníku.
 */
export function strankyModelu(k: VerejnyKatalog): StrankaModelu[] {
  const pouzite = new Set<string>();
  const ven: StrankaModelu[] = [];
  for (const s of stromCeniku(k).skupiny) {
    for (const model of s.modely) {
      if (ven.length >= MAX_STRANEK) return ven;
      const zaklad = adresaModelu(model.nazev);
      if (!zaklad) continue;
      let adresa = zaklad;
      for (let i = 2; pouzite.has(adresa); i++) adresa = `${zaklad}-${i}`;
      pouzite.add(adresa);
      ven.push({ adresa, skupina: s.nazev, model });
    }
  }
  return ven;
}

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** sitemap.xml: úvodní stránka a stránky modelů (jen když web ceník ukazuje). */
export function sitemapWebu(adresa: string, web: WebNastaveni, k: VerejnyKatalog): string {
  const adresy = [`${adresa}/`, ...(web.sekce.cenik ? strankyModelu(k).map((s) => `${adresa}${CESTA_MODELU}${s.adresa}`) : [])];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    adresy.map((a) => `<url><loc>${xml(a)}</loc></url>`).join("\n") + `\n</urlset>\n`;
}

function radekOpravy(o: VerejnaOprava, modelId: string, objednavat: Zpusoby): string {
  const slovo = objednavat.formular ? "Objednat" : "Rezervovat";
  const cena = o.price_incl_vat > 0 ? kc(o.price_incl_vat) : "na dotaz";
  return `<li data-n="${e(o.name)}"><div><strong>${e(o.name)}</strong>${o.details ? `<p>${e(o.details.slice(0, 400))}</p>` : ""}</div>` +
    `<span class="t">${o.estimated_time_label ? e(o.estimated_time_label) : ""}</span><span class="c">${cena}</span>` +
    (objednavat.neco ? `<a class="tl" href="#objednavka" data-m="${e(modelId)}" data-o="${e(o.id)}" aria-label="${slovo}: ${e(o.name)}">${slovo}</a>` : "<span></span>") + `</li>`;
}

/** Jak jde na webu objednat: formulář objednávky (i poštou) a/nebo rezervace termínu. */
type Zpusoby = { formular: boolean; rezervace: boolean; neco: boolean };

function blokObjednavky(v: VstupWebu, z: Zpusoby): string {
  if (!z.neco) return "";
  const akcent = e(v.web.akcent ?? AKCENT_SABLONY[v.web.sablona]);
  const bezJs = `<noscript><p class="pozn">Objednávka potřebuje zapnutý JavaScript. Můžete nám také zavolat nebo napsat.</p></noscript>`;
  const formular = v.nahled
    ? `<p class="pozn">Tady bude váš formulář objednávky (v náhledu se nenačítá).</p>`
    : `<div id="jobi-objednavka" data-akcent="${akcent}"></div>`;
  const rezervace = v.nahled
    ? `<p class="pozn">Tady bude výběr termínu z vašich online rezervací (v náhledu se nenačítá).</p>`
    : `<div id="jobi-rezervace"></div>`;
  if (z.formular && z.rezervace) {
    // Přepínání bez skriptu: dvě volby a CSS podle té zaškrtnuté.
    return `<div class="sk zp" id="objednavka"><h3>Objednávka opravy</h3>` +
      `<input class="sr" type="radio" name="zp" id="zp-r" checked><label for="zp-r">Přijdu osobně – vybrat termín</label>` +
      `<input class="sr" type="radio" name="zp" id="zp-o"><label for="zp-o">Pošlu zařízení nebo objednám bez termínu</label>` +
      `<div class="zp-p zp-pr">${rezervace}</div><div class="zp-p zp-po">${formular}</div>${v.nahled ? "" : bezJs}</div>`;
  }
  return `<div class="sk" id="objednavka"><h3>${z.formular ? "Objednávka opravy" : "Rezervace termínu"}</h3>${z.formular ? formular : rezervace}${v.nahled ? "" : bezJs}</div>`;
}

function sekceCenik(v: VstupWebu, objednavat: Zpusoby): string {
  const dphVeta = v.katalog.vat.payer ? "Ceny jsou včetně DPH." : "Nejsme plátci DPH, ceny jsou konečné.";
  if (v.stranka) {
    const { model: m, skupina } = v.stranka;
    return `<section id="cenik"><div class="w"><div class="nad"><div class="mono">${e(skupina)}</div><h2>Ceník oprav ${e(m.nazev)}</h2><p>${dphVeta} Když při opravě zjistíme něco navíc, nejdřív se ozveme.</p></div>` +
      `<div class="sk"><div class="cen"><details class="mod" open><summary><span>${e(m.nazev)}</span>${m.od != null ? `<small>od ${kc(m.od)}</small>` : ""}</summary>` +
      `<ul class="opr">${m.opravy.map((o) => radekOpravy(o, m.id, objednavat)).join("")}</ul></details></div></div>` +
      `<p class="pozn"><a href="/#cenik">Celý ceník – všechna zařízení</a></p>` +
      blokObjednavky(v, objednavat) + `</div></section>`;
  }
  const adresy = new Map(v.nahled ? [] : strankyModelu(v.katalog).map((s) => [s.model.id, s.adresa] as const));
  const { skupiny, obecne } = stromCeniku(v.katalog);
  if (skupiny.length === 0 && obecne.length === 0) {
    return `<section id="cenik"><div class="w"><div class="nad"><div class="mono">Ceník</div><h2>Kolik to bude stát</h2><p>Ceník připravujeme. Zavolejte nebo napište, cenu vám řekneme hned.</p></div></div></section>`;
  }
  const dph = dphVeta;
  const telo = skupiny.map((s) =>
    `<div class="sk"><h3>${e(s.nazev)}</h3><div class="cen">` +
    s.modely.map((m) =>
      `<details class="mod" data-n="${e(s.nazev + " " + m.nazev)}"><summary><span>${e(m.nazev)}</span>${m.od != null ? `<small>od ${kc(m.od)}</small>` : ""}</summary>` +
      `<ul class="opr">${m.opravy.map((o) => radekOpravy(o, m.id, objednavat)).join("")}</ul>` +
      (adresy.has(m.id) ? `<p class="vic"><a href="${CESTA_MODELU}${adresy.get(m.id)}">Opravy ${e(m.nazev)} na samostatné stránce</a></p>` : "") + `</details>`).join("") +
    `</div></div>`).join("") +
    (obecne.length
      ? `<div class="sk"><h3>Ostatní služby</h3><div class="cen"><details class="mod" data-n="Ostatní služby"${skupiny.length ? "" : " open"}><summary><span>Služby pro všechna zařízení</span></summary>` +
        `<ul class="opr">${obecne.map((o) => radekOpravy(o, "", objednavat)).join("")}</ul></details></div></div>`
      : "");
  return `<section id="cenik"><div class="w"><div class="nad"><div class="mono">Ceník</div><h2>Kolik to bude stát</h2><p>${dph} Když při opravě zjistíme něco navíc, nejdřív se ozveme.</p></div>` +
    `<div class="hled" id="hled" hidden><label class="sr" for="hl">Hledat zařízení nebo opravu</label><input id="hl" type="search" autocomplete="off" placeholder="Hledat zařízení nebo opravu…"></div>` +
    telo + `<p class="pozn" id="nic" hidden>Nic jsme nenašli. Ozvěte se nám, cenu vám řekneme.</p>` +
    blokObjednavky(v, objednavat) +
    `</div></section>`;
}

function sekceKontakt(v: VstupWebu): string {
  const bloky = v.profil.pobocky.map((p) => {
    const adresa = [p.ulice, [p.psc, p.mesto].filter(Boolean).join(" ")].filter(Boolean).join(", ");
    const mapa = adresa ? `https://mapy.cz/zakladni?q=${encodeURIComponent(adresa)}` : null;
    return `<div><h3>${e(p.nazev ?? "Kde nás najdete")}</h3>` +
      (p.telefon ? `<a class="v" href="${e(telOdkaz(p.telefon))}">${e(p.telefon)}</a>` : "") +
      (p.email ? `<p><a href="mailto:${e(p.email)}">${e(p.email)}</a></p>` : "") +
      (adresa ? `<p>${e(adresa)}${mapa ? ` · <a href="${e(mapa)}" rel="noopener">mapa</a>` : ""}</p>` : "") +
      (p.oteviraci ? `<p class="ot">${e(p.oteviraci.slice(0, 400))}</p>` : "") + `</div>`;
  }).join("");
  return `<section id="kontakt"><div class="w"><div class="nad"><div class="mono">Kontakt</div><h2>Ozvěte se nebo se stavte</h2></div><div class="pob">${bloky}</div></div></section>`;
}

function sekce(k: SekceWebu, v: VstupWebu, objednavat: Zpusoby): string {
  const w = v.web;
  if (k === "cenik") return sekceCenik(v, objednavat);
  if (k === "postup") {
    return `<section id="postup"><div class="w"><div class="nad"><div class="mono">Postup</div><h2>Jak oprava probíhá</h2></div><ol class="kroky">` +
      KROKY.map(([t, p], i) => `<li><b>0${i + 1}</b><h3>${t}</h3><p>${p}</p></li>`).join("") + `</ol></div></section>`;
  }
  if (k === "onas") return w.onas ? `<section id="onas" class="onas"><div class="w"><div class="mono">O nás</div><h2>Kdo vám to opraví</h2><p>${e(w.onas)}</p></div></section>` : "";
  if (k === "faq") {
    return w.faq.length
      ? `<section id="faq" class="faq"><div class="w"><div><div class="mono">Otázky</div><h2>Na co se ptáte nejčastěji</h2></div><div>` +
        w.faq.map((o) => `<details><summary>${e(o.q)}</summary><p>${e(o.a)}</p></details>`).join("") + `</div></div></section>`
      : "";
  }
  return sekceKontakt(v);
}

const NAV: Record<SekceWebu, string> = { cenik: "Ceník", postup: "Jak to probíhá", onas: "O nás", faq: "Otázky", kontakt: "Kontakt" };

/** Celá stránka webu servisu jako HTML dokument. */
export function vykresliWeb(v: VstupWebu): string {
  const { profil: p, web: w } = v;
  const akcent = w.akcent ?? AKCENT_SABLONY[w.sablona];
  const vz = VZHLED[w.sablona];
  const pismoNadpisu = PISMO_NADPISU[w.pismo === "sablona" ? vz.nadpis : w.pismo];
  const zpusoby: Zpusoby = { formular: !!v.objednavkaSkript && w.sekce.cenik, rezervace: !!v.rezervaceSkript && w.sekce.cenik, neco: false };
  zpusoby.neco = zpusoby.formular || zpusoby.rezervace;
  const objednavat = zpusoby.neco;
  const slovoAkce = zpusoby.formular ? "Objednat opravu" : "Rezervovat termín";
  const st = v.stranka && w.sekce.cenik ? v.stranka : null;
  const obor = w.obor || "Servis a opravy";
  const nadpis = st ? `Oprava ${st.model.nazev}${p.mesto ? ` – ${p.mesto}` : ""}` : w.nadpis || `${p.nazev}${p.mesto ? ` – ${p.mesto}` : ""}`;
  const titulek = st
    ? `Oprava ${st.model.nazev} – ceník${p.mesto ? `, ${p.mesto}` : ""} | ${p.nazev}`
    : `${p.nazev} – ${obor.toLowerCase()}${p.mesto ? `, ${p.mesto}` : ""}`;
  const sCenou = st ? st.model.opravy.filter((o) => o.price_incl_vat > 0).slice(0, 3).map((o) => `${o.name} ${kc(o.price_incl_vat)}`).join(", ") : "";
  const popis = (st
    ? `Ceník oprav ${st.model.nazev}${p.mesto ? ` – ${p.mesto}` : ""}${sCenou ? `: ${sCenou}` : ""}. ${p.nazev}.`
    : w.podtitul || `${obor}${p.mesto ? ` – ${p.mesto}` : ""}. Ceník oprav a kontakt.`).slice(0, 200);
  const podtitul = st ? (st.model.od != null ? `Opravy ${st.model.nazev} od ${kc(st.model.od)}. Cenu znáte předem.` : "") : w.podtitul;
  const kanonicka = st ? `${v.adresa}${CESTA_MODELU}${st.adresa}` : `${v.adresa}/`;
  // Stránka modelu má jen ceník toho modelu a kontakt; ostatní sekce jsou na úvodní stránce.
  const naStrance = (k: SekceWebu) => !st || k === "cenik" || k === "kontakt";
  const vsechny = w.poradi.filter((k) => w.sekce[k]);
  const casti = vsechny.filter(naStrance).map((k) => ({ k, html: sekce(k, st ? v : { ...v, stranka: null }, zpusoby) })).filter((x) => x.html);
  const doma = st ? "/" : "";
  const prvni = p.pobocky[0];
  const adresa1 = [prvni?.ulice, [prvni?.psc, prvni?.mesto].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  const maCenik = casti.some((x) => x.k === "cenik");
  const hlavniAkce = maCenik
    ? `<a class="tl" href="#cenik">${objednavat ? "Zjistit cenu a objednat" : "Zjistit cenu opravy"}</a>`
    : "";

  const ld = {
    "@context": "https://schema.org",
    "@type": "LocalBusiness",
    name: p.nazev,
    url: v.adresa,
    ...(st
      ? { makesOffer: st.model.opravy.filter((o) => o.price_incl_vat > 0).slice(0, 40).map((o) => ({ "@type": "Offer", name: `${o.name} – ${st.model.nazev}`, price: o.price_incl_vat, priceCurrency: "CZK" })) }
      : {}),
    ...(p.telefon ? { telephone: p.telefon } : {}),
    ...(p.email ? { email: p.email } : {}),
    ...(prvni && (prvni.ulice || prvni.mesto)
      ? { address: { "@type": "PostalAddress", streetAddress: prvni.ulice ?? undefined, addressLocality: prvni.mesto ?? undefined, postalCode: prvni.psc ?? undefined, addressCountry: "CZ" } }
      : {}),
  };
  // </script> uvnitř JSON-LD nesmí ukončit značku.
  const ldText = JSON.stringify(ld).replace(/</g, "\\u003c");

  return `<!doctype html>
<html lang="cs">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${e(titulek)}</title>
<meta name="description" content="${e(popis)}">
${v.nahled ? `<meta name="robots" content="noindex">` : `<link rel="canonical" href="${e(kanonicka)}">`}
<meta property="og:type" content="website">
<meta property="og:title" content="${e(titulek)}">
<meta property="og:description" content="${e(popis)}">
<meta property="og:url" content="${e(kanonicka)}">
<meta property="og:locale" content="cs_CZ">
<meta name="theme-color" content="${vz.bg}">
<style>${fontFace(v.fonty)}:root{--bg:${vz.bg};--plocha:${vz.plocha};--text:${vz.text};--tlum:${vz.tlum};--linka:${vz.linka};--akcent:${akcent};--na:${barvaTextuNa(akcent)};--r:${w.rohy}px;--font:${vz.font};--sans:${BEZPATKOVE};--nadpis:${pismoNadpisu};--mono:"Plex Mono",ui-monospace,"SF Mono",Menlo,monospace}
${CSS}${CSS_SABLONY[w.sablona]}</style>
<script type="application/ld+json">${ldText}</script>
</head>
<body class="s-${w.sablona}">
<a class="sr" href="#obsah">Přeskočit na obsah</a>
<div class="lista"><div class="w"><span>${e(adresa1 || obor)}</span>${p.telefon ? `<a href="${e(telOdkaz(p.telefon))}">${e(p.telefon)}</a>` : ""}</div></div>
<header class="hl"><div class="w">
<a class="logo" href="${st ? "/" : "#"}"><i aria-hidden="true">${e(p.nazev.trim().charAt(0).toUpperCase())}</i><span>${e(p.nazev)}</span></a>
<nav aria-label="Hlavní">${(st ? vsechny : casti.map((x) => x.k)).map((k) => `<a href="${naStrance(k) ? "" : doma}#${k}">${NAV[k]}</a>`).join("")}</nav>
${objednavat ? `<a class="tl" href="#objednavka">${slovoAkce}</a>` : p.telefon ? `<a class="tl" href="${e(telOdkaz(p.telefon))}">Zavolat</a>` : ""}
</div></header>
<div class="hero"><div class="w"><div>
<div class="mono">${e(obor)}${p.mesto ? ` — ${e(p.mesto)}` : ""}</div>
<h1>${e(nadpis)}</h1>
${podtitul ? `<p>${e(podtitul)}</p>` : ""}
<div class="ak">${hlavniAkce}${p.telefon ? `<a class="tl ob" href="${e(telOdkaz(p.telefon))}">${e(p.telefon)}</a>` : ""}</div>
</div><div class="oblouk" aria-hidden="true"></div></div></div>
<main id="obsah">
${casti.map((x) => x.html).join("\n")}
</main>
<footer class="pata"><div class="w"><span>© ${new Date().getFullYear()} ${e(p.nazev)}</span><span>Web běží na <a href="https://appjobi.com" rel="noopener">jobi</a></span></div></footer>
${p.telefon || objednavat ? `<div class="dole${p.telefon && objednavat ? "" : " j"}">${p.telefon ? `<a class="tl ob" href="${e(telOdkaz(p.telefon))}">Zavolat</a>` : ""}${objednavat ? `<a class="tl" href="#objednavka">${slovoAkce}</a>` : ""}</div>` : ""}
<script>${SKRIPT_WEBU}</script>
${zpusoby.formular && !v.nahled ? `<script src="${e(v.objednavkaSkript!)}" defer></script>` : ""}
${zpusoby.rezervace && !v.nahled ? `<script src="${e(v.rezervaceSkript!)}" defer></script>` : ""}
</body>
</html>`;
}
