/**
 * Detailní porovnání tarifů na webu (web/cenik.html, sekce #cenik).
 *
 *   node scripts/web/porovnani.ts   – přegeneruje blok mezi značkami
 *                                     <!-- POROVNANI:START --> a <!-- POROVNANI:END -->
 *
 * Ceny, limity a dostupnost modulů se berou ze src/lib/cenik.ts (jediný zdroj
 * pravidel), ručně se tu píše jen název funkce a krátké vysvětlení. Shodu
 * HTML s tímto generátorem hlídá src/lib/porovnaniTarifu.test.ts.
 */
import {
  CENA_POBOCKY, CENA_SMS_BALICKU, DOPLNKY, SMS_V_BALICKU, TARIFY,
  cenaRocni, narokyTarifu, type Tarif, type TarifKod,
} from "../../src/lib/cenik.ts";

export type Bunka =
  | { k: "ano"; pozn?: string }
  | { k: "ne" }
  | { k: "text"; t: string; sr?: string; pozn?: string }
  | { k: "doplnek"; nazev: string; cena: number; pozn?: string };

export type Radek = {
  nazev: string;
  /** Krátké vysvětlení pro méně známé funkce. */
  napoveda?: string;
  odkaz?: string;
  bunka: (t: Tarif) => Bunka;
};

export type Skupina = { id: string; nazev: string; radky: Radek[] };

const ANO: Bunka = { k: "ano" };
const NE: Bunka = { k: "ne" };
const vsude = (): Bunka => ANO;

/** Dostupnost modulu podle narokyTarifu; když ho tarif nemá, ale dá se dokoupit, buňka doplňku. */
export function modul(m: string) {
  return (t: Tarif): Bunka => {
    if (m in narokyTarifu({ tarif: t.kod })) return ANO;
    const d = DOPLNKY.find((x) => x.moduly.includes(m) && x.dokoupitK.includes(t.kod));
    return d ? { k: "doplnek", nazev: d.nazev, cena: d.cena } : NE;
  };
}

const smsBalicek = `${SMS_V_BALICKU} SMS`;

export const SKUPINY: Skupina[] = [
  {
    id: "zakazky", nazev: "Zakázky a zákazníci", radky: [
      { nazev: "Neomezené zakázky, reklamace a záruky", bunka: vsude },
      { nazev: "Zákazníci, kalendář, vlastní stavy a povinná pole", bunka: vsude },
      { nazev: "Fotodokumentace, podpisy a hodinová práce", bunka: vsude },
      { nazev: "Zápůjčky náhradních zařízení", bunka: vsude },
      { nazev: "Kontrolní seznamy po opravě", napoveda: "Technik před předáním projde šablonu podle typu zařízení, výsledek se tiskne do protokolu.", bunka: vsude },
      { nazev: "Import a export dat", napoveda: "Převod z jiného systému řešíme individuálně.", bunka: vsude },
    ],
  },
  {
    id: "komunikace", nazev: "Komunikace a automatizace", radky: [
      { nazev: "E-maily zákazníkům a automatizace podle stavů", bunka: vsude },
      { nazev: "Žádosti o hodnocení po vydání zakázky", bunka: vsude },
      {
        nazev: "Obousměrné SMS zákazníkům",
        napoveda: "Počítá se po segmentech (160 znaků bez diakritiky). SMS chodí jen zákazníkům se souhlasem.",
        odkaz: "/napoveda/sms",
        bunka: (t) => t.smsVCene > 0
          ? { k: "text", t: String(t.smsVCene), pozn: "měsíčně v ceně", sr: `${t.smsVCene} SMS segmentů měsíčně v ceně` }
          : { k: "doplnek", nazev: smsBalicek, cena: CENA_SMS_BALICKU, pozn: `za ${SMS_V_BALICKU} SMS` },
      },
      { nazev: "Týmový chat s odkazy na zakázky", bunka: modul("tym") },
    ],
  },
  {
    id: "portal", nazev: "Zákaznický portál a rezervace", radky: [
      { nazev: "Zákaznický portál", napoveda: "Zákazník vidí stav a termín, schválí nabídku, zaplatí přes QR a podepíše převzetí.", odkaz: "/napoveda/nabidka-a-portal", bunka: vsude },
      { nazev: "Cenové nabídky ke schválení z telefonu", bunka: vsude },
      { nazev: "Základní online rezervace termínu", bunka: vsude },
    ],
  },
  {
    id: "web", nazev: "Jobi Web", radky: [
      { nazev: "Rezervace s výběrem opravy a ceny", napoveda: "Hotové prvky pro web servisu, vložíte je kouskem kódu bez programování.", odkaz: "/integrace#web", bunka: modul("rezervace_ceny") },
      { nazev: "Formulář „Pošlete nám zařízení“", bunka: modul("web_formulare") },
      { nazev: "Ceník oprav na webu načítaný z jobi", bunka: modul("web_cenik") },
    ],
  },
  {
    id: "finance", nazev: "Fakturace a finance", radky: [
      { nazev: "Faktury s QR platbou, zálohové faktury a dobropisy", bunka: vsude },
      { nazev: "Souhrnné faktury za období", bunka: vsude },
      { nazev: "Pokladna", bunka: vsude },
      { nazev: "Více firem (IČO) v jednom servisu", napoveda: "Doklady se vystaví za správnou firmu podle pravidel.", bunka: modul("vice_ico") },
    ],
  },
  {
    id: "integrace", nazev: "API a účetní integrace", radky: [
      { nazev: "Export faktur do iDokladu a Fakturoidu", odkaz: "/integrace#ucetnictvi", bunka: modul("accounting") },
      { nazev: "API a webhooky", napoveda: "Pro e-shopy a vlastní systémy: ceník, sklad, objednávky, faktury a upozornění na změny.", odkaz: "/integrace#api", bunka: modul("api_catalog") },
    ],
  },
  {
    id: "sklad", nazev: "Sklad a náhradní díly", radky: [
      { nazev: "Sklad, inventury a objednávky dodavatelům", bunka: vsude },
      { nazev: "Katalog zařízení a oprav", bunka: vsude },
      {
        nazev: "Sklady po pobočkách a přesuny mezi nimi",
        bunka: (t) => !t.pobockyNavic ? NE : t.pobocekVCene >= 2 ? ANO : { k: "ano", pozn: "od 2 poboček" },
      },
    ],
  },
  {
    id: "tym", nazev: "Zaměstnanci a pobočky", radky: [
      { nazev: "Pokročilá oprávnění a přepínání PINem", napoveda: "Každému členovi týmu nastavíte, co smí vidět a dělat.", odkaz: "/napoveda/tym-a-pobocky", bunka: modul("tym") },
      { nazev: "Odměny týmu za opravy", bunka: modul("tym") },
      {
        nazev: "Přeprava DPD mezi pobočkami",
        napoveda: "Štítky a svoz kurýrem přímo ze zásilky mezi pobočkami. Zapínáme na vyžádání.",
        odkaz: "/integrace#doprava",
        bunka: (t) => !t.pobockyNavic ? NE : { k: "ano", pozn: t.pobocekVCene >= 2 ? "na vyžádání" : "na vyžádání, od 2 poboček" },
      },
    ],
  },
  {
    id: "dokumenty", nazev: "Dokumenty a tisk", radky: [
      { nazev: "Zakázkové listy, protokoly a editor šablon", bunka: vsude },
      { nazev: "JobiDocs", napoveda: "Tisk dokumentů bez dialogu přímo na tiskárnu servisu.", odkaz: "/napoveda/tisk-dokumentu", bunka: vsude },
    ],
  },
  {
    id: "statistiky", nazev: "Statistiky a reporting", radky: [
      { nazev: "Statistiky servisu", bunka: vsude },
      { nazev: "Automatické PDF reporty e-mailem", bunka: modul("pdf_reporty") },
      { nazev: "Souhrnné statistiky za několik servisů", napoveda: "Přehled napříč samostatnými servisy, například franšízou.", bunka: modul("consolidated") },
    ],
  },
  {
    id: "limity", nazev: "Limity a placené doplňky", radky: [
      { nazev: "Uživatelé", bunka: (t) => ({ k: "text", t: t.uzivatelu === null ? "neomezeně" : String(t.uzivatelu) }) },
      { nazev: "Pobočky v ceně", bunka: (t) => ({ k: "text", t: String(t.pobocekVCene) }) },
      { nazev: "Další pobočka", bunka: (t) => t.pobockyNavic ? { k: "doplnek", nazev: "Pobočka", cena: CENA_POBOCKY } : NE },
      {
        nazev: "SMS segmentů v ceně",
        bunka: (t) => t.smsVCene > 0 ? { k: "text", t: String(t.smsVCene), pozn: "měsíčně" } : NE,
      },
      { nazev: `Dokoupení ${SMS_V_BALICKU} SMS segmentů`, bunka: () => ({ k: "doplnek", nazev: smsBalicek, cena: CENA_SMS_BALICKU }) },
    ],
  },
];

// ── HTML ──────────────────────────────────────────────────────────────────

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** Typografie jako ve zbytku webu: nezlomitelná mezera po jednoznakových předložkách a v číslech. */
const typo = (s: string) => esc(s).replace(/(^|\s)([kKsSvVzZoOuUaAiI]) /g, "$1$2&nbsp;").replace(/(\d) (\d{3})/g, "$1&nbsp;$2").replace(/(\d) (Kč|SMS|měs)/g, "$1&nbsp;$2");
const kc = (n: number) => `${n.toLocaleString("cs-CZ").replace(/\s/g, "&nbsp;")}&nbsp;Kč`;
const kcDes = (n: number) => `${n.toLocaleString("cs-CZ", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 }).replace(/\s/g, "&nbsp;")}&nbsp;Kč`;

/** Normalizovaná hodnota buňky – podle ní se pozná řádek bez rozdílů. */
export const klic = (b: Bunka) => JSON.stringify(b);

const IKONA_ANO = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M20 6 9 17l-5-5"/></svg>';

function bunkaHtml(b: Bunka): string {
  switch (b.k) {
    case "ano":
      return `<span class="pt-ano">${IKONA_ANO}<span class="sr-only">v ceně</span></span>${b.pozn ? `<small>${typo(b.pozn)}</small>` : ""}`;
    case "ne":
      return '<span class="pt-ne" aria-hidden="true">–</span><span class="sr-only">není k dispozici</span>';
    case "text":
      return (b.sr
        ? `<span class="pt-txt" aria-hidden="true">${typo(b.t)}</span><span class="sr-only">${typo(b.sr)}</span>`
        : `<span class="pt-txt">${typo(b.t)}</span>`)
        + (b.pozn ? `<small${b.sr ? ' aria-hidden="true"' : ""}>${typo(b.pozn)}</small>` : "");
    case "doplnek":
      return `<span class="pt-dopl"><span class="pt-plus" aria-hidden="true">+</span><span><span class="sr-only">placený doplněk ${typo(b.nazev.replace(/^Jobi\b/, "jobi"))}, </span><b>${kc(b.cena)}</b><span class="pt-mes">&nbsp;/&nbsp;měs.</span></span></span>`
        + `<small>${b.pozn ? typo(b.pozn) : typo(b.nazev)}</small>`;
  }
}

function zahlaviTarifu(t: Tarif): string {
  const rocne = cenaRocni(t.cena);
  const rec = t.kod === "business";
  return `<th scope="col" data-tarif="${t.kod}"${rec ? ' class="pt-rec"' : ""}>`
    + (rec ? '<span class="pt-badge">Doporučujeme</span>' : "")
    + `<span class="pt-nazev">${esc(t.nazev)}</span>`
    + `<span class="pt-cena"><span class="per-m">${kc(t.cena)}<small> / měs.</small></span><span class="per-y">${kc(rocne)}<small> / rok</small></span></span>`
    + `<span class="pt-pro"><span class="per-m">${typo(t.proKoho)}</span><span class="per-y">${kcDes(rocne / 12)} měsíčně</span></span>`
    + "</th>";
}

export function porovnaniHtml(): string {
  const o: string[] = [];
  o.push('<div class="pt" id="porovnani">');
  o.push('  <div class="pt-ovl">');
  o.push('    <fieldset class="pt-filtr"><legend class="sr-only">Zobrazit</legend><div class="seg-toggle">'
    + '<input type="radio" name="pt-filtr" id="pt-vse" value="vse" checked><label for="pt-vse">Všechny funkce</label>'
    + '<input type="radio" name="pt-filtr" id="pt-roz" value="rozdily"><label for="pt-roz">Jen rozdíly</label></div></fieldset>');
  o.push('    <div class="pt-par" hidden><span class="mono">Porovnat</span>'
    + `<label><span class="sr-only">První tarif</span><select data-pt="a">${TARIFY.map((t) => `<option value="${t.kod}"${t.kod === "starter" ? " selected" : ""}>${esc(t.nazev)}</option>`).join("")}</select></label>`
    + '<span aria-hidden="true">×</span>'
    + `<label><span class="sr-only">Druhý tarif</span><select data-pt="b">${TARIFY.map((t) => `<option value="${t.kod}"${t.kod === "business" ? " selected" : ""}>${esc(t.nazev)}</option>`).join("")}</select></label></div>`);
  o.push('    <ul class="pt-legenda" aria-label="Legenda">'
    + `<li><span class="pt-ano">${IKONA_ANO}</span>v&nbsp;ceně tarifu</li>`
    + '<li><span class="pt-dopl"><span class="pt-plus" aria-hidden="true">+</span></span>placený doplněk, cena měsíčně</li>'
    + '<li><span class="pt-ne" aria-hidden="true">–</span>není k&nbsp;dispozici</li></ul>');
  o.push("  </div>");
  o.push('  <table class="pt-tab">');
  o.push('    <caption class="sr-only">Podrobné porovnání tarifů Starter, Business a&nbsp;Enterprise</caption>');
  o.push('    <colgroup><col class="pt-col-f">' + TARIFY.map((t) => `<col data-tarif="${t.kod}">`).join("") + "</colgroup>");
  o.push('    <thead><tr><th scope="col" class="pt-f"><span class="sr-only">Funkce</span></th>' + TARIFY.map(zahlaviTarifu).join("") + "</tr></thead>");
  for (const s of SKUPINY) {
    const radky = s.radky.map((r) => ({ r, b: TARIFY.map((t) => r.bunka(t)) }));
    const stejne = (b: Bunka[]) => b.every((x) => klic(x) === klic(b[0]));
    const skupinaStejna = radky.every((x) => stejne(x.b));
    o.push(`    <tbody class="pt-sk" id="porovnani-${s.id}"${skupinaStejna ? " data-stejne" : ""}>`);
    o.push(`      <tr class="pt-sk-h"><th scope="colgroup" colspan="${TARIFY.length + 1}">${typo(s.nazev)}</th></tr>`);
    for (const { r, b } of radky) {
      const f = `<span class="pt-fn">${typo(r.nazev)}</span>`
        + (r.napoveda ? `<span class="pt-hint">${typo(r.napoveda)}${r.odkaz ? ` <a class="link" href="${r.odkaz}">Více<span class="sr-only"> o&nbsp;funkci ${typo(r.nazev)}</span></a>` : ""}</span>` : "")
        + (!r.napoveda && r.odkaz ? `<span class="pt-hint"><a class="link" href="${r.odkaz}">Více<span class="sr-only"> o&nbsp;funkci ${typo(r.nazev)}</span></a></span>` : "");
      o.push(`      <tr${stejne(b) ? " data-stejne" : ""}><th scope="row" class="pt-f">${f}</th>`
        + TARIFY.map((t, i) => `<td data-tarif="${t.kod}" data-v="${esc(klic(b[i]))}"${t.kod === "business" ? ' class="pt-rec"' : ""}>${bunkaHtml(b[i])}</td>`).join("")
        + "</tr>");
    }
    o.push("    </tbody>");
  }
  o.push("  </table>");
  o.push('  <p class="pt-pozn">Zkušební období 30&nbsp;dní zahrnuje všechny funkce kromě SMS a&nbsp;souhrnných statistik za několik servisů. Ceny jsou konečné, nejsme plátci DPH. Roční sleva 15&nbsp;% platí i&nbsp;pro doplňky.</p>');
  o.push("</div>");
  return o.join("\n");
}

export const ZNACKA_START = "<!-- POROVNANI:START – generuje scripts/web/porovnani.ts, ručně neupravovat -->";
export const ZNACKA_KONEC = "<!-- POROVNANI:END -->";

export function vlozDoIndexu(html: string): string {
  const a = html.indexOf(ZNACKA_START);
  const b = html.indexOf(ZNACKA_KONEC);
  if (a < 0 || b < a) throw new Error("V cenik.html chybí značky POROVNANI:START / POROVNANI:END.");
  return html.slice(0, a + ZNACKA_START.length) + "\n" + porovnaniHtml() + "\n" + html.slice(b);
}

// Spuštění: node scripts/web/porovnani.ts
if (import.meta.url === `file://${process.argv[1]}`) {
  const { readFileSync, writeFileSync } = await import("node:fs");
  const cesta = new URL("../../web/cenik.html", import.meta.url);
  writeFileSync(cesta, vlozDoIndexu(readFileSync(cesta, "utf8")));
  console.log("web/cenik.html: porovnání tarifů přegenerováno");
}

export type { TarifKod };
