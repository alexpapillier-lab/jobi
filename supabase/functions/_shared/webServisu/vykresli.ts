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
import { AKCENT_SABLONY, barvaTextuNa, type ProfilWebu, type SekceWebu, type WebNastaveni } from "./nastaveni.ts";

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
#jobi-rezervace .jobi-rez{--jobi-akcent:var(--akcent)}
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
@media (max-width:900px){
.hl nav{display:none}.hl .w{height:56px}.hl .tl{margin-left:auto;padding:9px 12px;font-size:14px}
.hero .w{padding-block:40px}section{padding-block:44px}
.opr li{grid-template-columns:1fr auto}.opr .t{grid-column:1;grid-row:2}.opr .tl{grid-column:2;grid-row:2}
.kroky{grid-template-columns:1fr}.kroky li{padding:16px 0!important;border-right:0;border-bottom:1px solid var(--linka)}.kroky h3{margin-top:8px}
.faq .w{grid-template-columns:1fr;gap:24px}
.dole{display:grid;grid-template-columns:1fr 1.4fr;gap:8px;position:sticky;bottom:0;padding:10px 14px calc(10px + env(safe-area-inset-bottom));background:var(--bg);border-top:1px solid var(--text);z-index:15}
.dole .tl{justify-content:center}.dole.j{grid-template-columns:1fr}
}`;

const KROKY: [string, string][] = [
  ["Vyberete opravu", "V ceníku najdete své zařízení a cenu znáte dřív, než vyrazíte."],
  ["Předáte zařízení", "Přinesete ho osobně, nebo se s námi domluvíte na jiném způsobu předání."],
  ["Převezmete opravené", "Dáme vědět, až bude hotovo. Když se cena změní, nejdřív se zeptáme."],
];

const telOdkaz = (t: string) => `tel:${t.replace(/[^\d+]/g, "")}`;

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
  const { skupiny, obecne } = stromCeniku(v.katalog);
  if (skupiny.length === 0 && obecne.length === 0) {
    return `<section id="cenik"><div class="w"><div class="nad"><div class="mono">Ceník</div><h2>Kolik to bude stát</h2><p>Ceník připravujeme. Zavolejte nebo napište, cenu vám řekneme hned.</p></div></div></section>`;
  }
  const dph = v.katalog.vat.payer ? "Ceny jsou včetně DPH." : "Nejsme plátci DPH, ceny jsou konečné.";
  const telo = skupiny.map((s) =>
    `<div class="sk"><h3>${e(s.nazev)}</h3><div class="cen">` +
    s.modely.map((m) =>
      `<details class="mod" data-n="${e(s.nazev + " " + m.nazev)}"><summary><span>${e(m.nazev)}</span>${m.od != null ? `<small>od ${kc(m.od)}</small>` : ""}</summary>` +
      `<ul class="opr">${m.opravy.map((o) => radekOpravy(o, m.id, objednavat)).join("")}</ul></details>`).join("") +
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
  const zpusoby: Zpusoby = { formular: !!v.objednavkaSkript && w.sekce.cenik, rezervace: !!v.rezervaceSkript && w.sekce.cenik, neco: false };
  zpusoby.neco = zpusoby.formular || zpusoby.rezervace;
  const objednavat = zpusoby.neco;
  const slovoAkce = zpusoby.formular ? "Objednat opravu" : "Rezervovat termín";
  const nadpis = w.nadpis || `${p.nazev}${p.mesto ? ` – ${p.mesto}` : ""}`;
  const obor = w.obor || "Servis a opravy";
  const titulek = `${p.nazev} – ${obor.toLowerCase()}${p.mesto ? `, ${p.mesto}` : ""}`;
  const popis = (w.podtitul || `${obor}${p.mesto ? ` – ${p.mesto}` : ""}. Ceník oprav a kontakt.`).slice(0, 200);
  const casti = w.poradi.filter((k) => w.sekce[k]).map((k) => ({ k, html: sekce(k, v, zpusoby) })).filter((x) => x.html);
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
${v.nahled ? `<meta name="robots" content="noindex">` : `<link rel="canonical" href="${e(v.adresa)}/">`}
<meta property="og:type" content="website">
<meta property="og:title" content="${e(titulek)}">
<meta property="og:description" content="${e(popis)}">
<meta property="og:url" content="${e(v.adresa)}/">
<meta property="og:locale" content="cs_CZ">
<meta name="theme-color" content="#f3f2ee">
<style>${fontFace(v.fonty)}:root{--bg:#f3f2ee;--plocha:#fbfaf8;--text:#15171b;--tlum:#62666e;--linka:#d6d3cb;--akcent:${akcent};--na:${barvaTextuNa(akcent)};--r:${w.rohy}px;--font:"Plex Sans",system-ui,-apple-system,"Segoe UI",sans-serif;--nadpis:${PISMO_NADPISU[w.pismo]};--mono:"Plex Mono",ui-monospace,"SF Mono",Menlo,monospace}
${CSS}</style>
<script type="application/ld+json">${ldText}</script>
</head>
<body>
<a class="sr" href="#obsah">Přeskočit na obsah</a>
<div class="lista"><div class="w"><span>${e(adresa1 || obor)}</span>${p.telefon ? `<a href="${e(telOdkaz(p.telefon))}">${e(p.telefon)}</a>` : ""}</div></div>
<header class="hl"><div class="w">
<a class="logo" href="#"><i aria-hidden="true">${e(p.nazev.trim().charAt(0).toUpperCase())}</i><span>${e(p.nazev)}</span></a>
<nav aria-label="Hlavní">${casti.map((x) => `<a href="#${x.k}">${NAV[x.k]}</a>`).join("")}</nav>
${objednavat ? `<a class="tl" href="#objednavka">${slovoAkce}</a>` : p.telefon ? `<a class="tl" href="${e(telOdkaz(p.telefon))}">Zavolat</a>` : ""}
</div></header>
<div class="hero"><div class="w">
<div class="mono">${e(obor)}${p.mesto ? ` — ${e(p.mesto)}` : ""}</div>
<h1>${e(nadpis)}</h1>
${w.podtitul ? `<p>${e(w.podtitul)}</p>` : ""}
<div class="ak">${hlavniAkce}${p.telefon ? `<a class="tl ob" href="${e(telOdkaz(p.telefon))}">${e(p.telefon)}</a>` : ""}</div>
</div></div>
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
