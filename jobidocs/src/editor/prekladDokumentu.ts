/**
 * Angličtina ovládání editoru uvnitř náhledu dokumentu.
 *
 * Náhled vykresluje jádro (core/render.ts), stejné pro editor, tisk i serverové
 * PDF, a píše česky. Jádro se kvůli jazyku rozhraní nemění: tady se v hotovém
 * rámu přeloží jen to, co patří editoru – popisky tlačítek, šedé nápovědy
 * a názvy polí. Texty dokladu zůstávají, jak se vytisknou. V češtině se nic
 * nespouští.
 */
import { VARIABLES } from "../../core/index";
import { jazyk } from "../../../src/i18n/jazyk";
import { tr, trD, trText, type TextKPrekladu } from "../../../src/i18n/preklad";

/** Slova jádra, která mají jinde v aplikaci jiný překlad (skupina „Data“ jsou data příjmu a dokončení). */
export const JINY_VYZNAM: TextKPrekladu[] = [trText("Zařízení", "editor dokumentů"), trText("Data", "editor dokumentů"), trText("Výdejka reklamace", "editor dokumentů")];
/** Text jádra (název pole, skupiny, místa, dokumentu) v jazyce rozhraní. */
export const popisekJadra = (cs: TextKPrekladu): string =>
  // bez-prekladu: označení významu do klíče slovníku
  trD(cs, undefined, "editor dokumentů");

/** Co jádro v režimu editoru píše samo. Že to v něm opravdu je, hlídá test. */
export const TEXTY_NAHLEDU: TextKPrekladu[] = [
  // Tlačítka u vybraného prvku a u řádku tabulky
  trText("Táhnout"), trText("Posunout výš"), trText("Posunout níž"), trText("Duplikovat"), trText("Přidat prvek"), trText("Vlastnosti"), trText("Odebrat"),
  trText("Řádek výš"), trText("Řádek níž"), trText("Přidat řádek pod"), trText("Odebrat řádek"), trText("Vložit údaj (proměnnou)"), trText("＋ údaj"), trText("Vložit blok sem"),
  // Šedé nápovědy na místě prázdného obsahu
  trText("Nadpis"), trText("Nadpis (nepovinný)"), trText("Tabulka bez řádků"), trText("Tabulka bez řádků – přidejte řádek v panelu vpravo."),
  trText("Žádné položky – při tisku se blok vynechá."), trText("Prázdný text – klikněte a pište."), trText("Text – klikněte a pište"),
  trText("Záruka – doplní se z dat zakázky."), trText("Rekapitulace – doplní se z faktury."), trText("Platební údaje – doplní se z faktury."),
  trText("QR platba"), trText("Prázdný sloupec"), trText("Fotky z Jobi"), trText("Logo – nahrajte ve Značce"), trText("Razítko – nahrajte ve Značce"),
  trText("Odkaz na stav zakázky doplní Jobi při tisku"), trText("Odkaz na hodnocení nastavte ve Značce"),
];
/** Názvy polí v režimu „Názvy polí místo dat“, které nejsou proměnnou. */
export const NAZVY_POLI: TextKPrekladu[] = [trText("Číslo dokumentu"), trText("Datum"), trText("Podpis nebo elektronické odsouhlasení zákazníka")];

const NAPOVEDY = ".ph, .ph-title, .ph-box, .ph-note, .ph-box + .muted, .etb button";
// bez-prekladu: pozná text jádra, které píše vždy česky
const FOTKY = /^Fotodokumentace: (?:(\d+)× vlastní strana níže|žádné fotky, při tisku se vynechá)$/;

function preloz(cs: string): string {
  const fotky = FOTKY.exec(cs);
  if (fotky) return fotky[1] ? tr("Fotodokumentace: {n}× vlastní strana níže", { n: fotky[1] }) : tr("Fotodokumentace: žádné fotky, při tisku se vynechá");
  return TEXTY_NAHLEDU.includes(cs) ? popisekJadra(cs) : cs;
}

function prelozCast(koren: Element): void {
  const vse = (vyber: string) => [...(koren.matches(vyber) ? [koren] : []), ...koren.querySelectorAll(vyber)];
  for (const e of vse("[title]")) e.setAttribute("title", preloz(e.getAttribute("title")!));
  for (const e of vse(NAPOVEDY)) {
    // Jen text samotný; nápověda s vloženým prvkem se projde po částech.
    if (e.childElementCount) continue;
    const cs = e.textContent ?? "", en = preloz(cs);
    if (en !== cs) e.textContent = en;
  }
  for (const e of vse(".var[data-var]")) {
    const pole = VARIABLES.find((v) => v.key === e.getAttribute("data-var"));
    if (pole && e.textContent === pole.label) e.textContent = popisekJadra(pole.label);
  }
  const texty = koren.ownerDocument.createTreeWalker(koren, 4 /* NodeFilter.SHOW_TEXT */);
  for (let t = texty.nextNode(); t; t = texty.nextNode()) {
    if (!t.nodeValue?.includes("⟨") || t.parentElement?.tagName === "SCRIPT") continue;
    t.nodeValue = t.nodeValue.replace(/⟨([^⟩]+)⟩/g, (cele, nazev: string) =>
      VARIABLES.some((v) => v.label === nazev) || NAZVY_POLI.includes(nazev) ? `⟨${popisekJadra(nazev)}⟩` : cele);
  }
}

const hotove = new WeakSet<Document>();

/** Přeloží ovládání v načteném náhledu a hlídá, co do něj skript editoru přidá. */
export function prelozNahled(doc: Document | null | undefined): void {
  if (jazyk() === "cs" || !doc?.body || !doc.querySelector(".mode-editor") || hotove.has(doc)) return;
  hotove.add(doc);
  prelozCast(doc.body);
  const styl = doc.createElement("style");
  styl.textContent = `.slot.empty::after{content:${JSON.stringify(tr("+ prvek"))}}`;
  doc.head.append(styl);
  // MutationObserver z okna editoru funguje i nad dokumentem rámu; s výměnou náhledu zanikne.
  new MutationObserver((zmeny) => {
    for (const z of zmeny) for (const n of z.addedNodes) if (n.nodeType === 1) prelozCast(n as Element);
  }).observe(doc.body, { childList: true, subtree: true });
}
