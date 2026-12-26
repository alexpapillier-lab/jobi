/**
 * Tisk dokumentů ve webové verzi – bez JobiDocs.
 *
 * Desktop posílá data do JobiDocs, ten z nich přes Electron udělá PDF a pošle
 * ho na tiskárnu. V prohlížeči nic takového není, takže HTML vyrobíme rovnou
 * tady a předáme ho tiskovému dialogu prohlížeče.
 *
 * Vzhled zůstává stejný: používá se jádro JobiDocs (`jobidocs/core`, tentýž
 * modul, ne kopie) a šablony ze Supabase – tedy to, co si servis nastavil
 * v JobiDocs. Jádro je čisté TypeScript bez Node a Electronu.
 *
 * Omezení oproti JobiDocs:
 * - Tiskový dialog se vždy zobrazí, tichý tisk v prohlížeči neexistuje.
 * - Hlavičkový papír jako PDF (`letterheadPdfUrl`) se nesloučí.
 * - „Uložit PDF“ = v dialogu zvolit cíl „Uložit jako PDF“.
 */
// Z jednotlivých souborů jádra, ne z `core/index`: index vyváží i vykreslení
// a to by se tím dostalo zpátky do vstupního souboru aplikace.
import { normalizeDocuments, templateFor } from "../../jobidocs/core/defaults";
import { documentsFromConfig } from "../../jobidocs/core/migrate";
import { dorovnejDokument } from "../../jobidocs/core/dorovnani";
import type { DocType, DocumentsV2 } from "../../jobidocs/core/types";
import { nactiConfigDokumentu } from "./documentSettings";
import { stahniNaPozadi } from "./zajemOKod";
import type { DocumentData } from "./documentData";
import { nazevPdfProTisk } from "./nazevPdf";
import { tr, trD, trText } from "../i18n/preklad";

/**
 * Vykreslení dokladu (s přibaleným písmem ~75 kB) se stahuje zvlášť, až když
 * je potřeba – při prvním tisku nebo náhledu, případně předem v klidu po
 * přihlášení (App.tsx). Sestavení HTML bylo asynchronní už dřív (čte šablony).
 */
const nactiVykresleni = () => import("../../jobidocs/core/render");

/** Stáhne vykreslení dokladu předem, ať první tisk nečeká. Chyba se nehlásí – tisk si ho stáhne sám. */
export function prednactiVykresleniDokladu(): Promise<void> {
  return stahniNaPozadi(nactiVykresleni).then(() => undefined, () => undefined);
}

export type WebPrintDocType = DocType;

const cache = new Map<string, { at: number; docs: DocumentsV2 }>();

export const CHYBA_NACTENI_SABLON = trText("Šablony dokumentů se nepodařilo načíst. Zkontrolujte připojení a zkuste to znovu.");

/** Šablony servisu ze Supabase (krátká cache, ať se při tisku a náhledu nečte dvakrát). */
export async function loadDocumentsForWeb(serviceId: string | null): Promise<DocumentsV2> {
  const key = serviceId ?? "";
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 15000) return hit.docs;
  const nacteno = await nactiConfigDokumentu(serviceId);
  // Nepodařilo se načíst ≠ servis nemá vlastní šablony. Dřív obojí skončilo
  // u výchozích šablon: při výpadku spojení vyjel doklad bez loga a vlastních
  // textů, nikdo se to nedozvěděl a výsledek se ještě 15 s držel v paměti.
  if (nacteno.stav === "chyba") throw new Error(trD(CHYBA_NACTENI_SABLON));
  const docs = normalizeDocuments(documentsFromConfig(nacteno.stav === "ok" ? nacteno.config : null));
  cache.set(key, { at: Date.now(), docs });
  return docs;
}

/** Zahodí šablony z cache – po uložení v editoru šablon se má hned tisknout nová verze. */
export function zapomenSablonyProWeb(serviceId: string | null): void {
  cache.delete(serviceId ?? "");
}

/**
 * Sestaví HTML dokumentu stejně, jako to dělá JobiDocs.
 *
 * browserPrint (výchozí): papír řídí prohlížeč, ne my. Safari na iOS si
 * z A4 ubere ~48 mm na vlastní hlavičku a patičku, takže rámec stránky
 * nesmí mít pevnou výšku – jinak spodní řádek s podpisy spadne na druhý
 * list. Pro PDF ze serveru (headless Chromium) se vypíná – tam platí
 * pevné A4 jako na desktopu.
 */
export async function buildDocumentHtmlForWeb(
  docType: WebPrintDocType,
  serviceId: string | null,
  data: DocumentData,
  volby: { browserPrint?: boolean } = {},
): Promise<string> {
  const [docs, { renderDocument }] = await Promise.all([loadDocumentsForWeb(serviceId), nactiVykresleni()]);
  return renderDocument({
    template: templateFor(docs, docType), data, brand: docs.brand, theme: docs.theme,
    options: { mode: "print", browserPrint: volby.browserPrint !== false },
  });
}

/**
 * Sandbox pro rámy s vygenerovaným HTML dokladu (tisk, náhled, uzávěrka).
 *
 * Bez `allow-scripts`: kdyby se do HTML dostal skript (data zakázky, šablona),
 * nespustí se – ani s CSP, ani bez ní. `allow-same-origin` nechává aplikaci
 * sáhnout do dokumentu (měření stránky, titulek PDF) a `allow-modals` pustí
 * tiskový dialog. Měření, které dřív dělal skript uvnitř dokumentu, dělá
 * `dorovnejDokument()` zvenku.
 */
export const SANDBOX_DOKLADU = "allow-same-origin allow-modals";

/**
 * Skrytý iframe, ze kterého se tiskne. Je JEDEN na celou dobu běhu
 * aplikace a záměrně se nikdy nemaže.
 *
 * PROČ: dřív se pro každý tisk vyráběl nový a po `afterprint` (a nejpozději
 * po minutě) se odstraňoval. Na iOS ale `afterprint` přijde už ve chvíli,
 * kdy se otevře tiskový sheet – ne po dotisku. Iframe tedy zmizel po
 * vteřině, zatímco uživatel teprve vybíral tiskárnu nebo formát papíru.
 *
 * A protože Safari při každé změně nastavení v dialogu (formát papíru,
 * orientace, měřítko) sazbu přepočítá ZE ZDROJE, neměl už z čeho tisknout:
 * vyjela prázdná stránka, na které byla jen hlavička a patička prohlížeče.
 *
 * Výběr tiskárny může trvat libovolně dlouho, takže žádný časový limit
 * nesedí. Jediné bezpečné je iframe držet a při dalším tisku mu jen
 * vyměnit obsah – v paměti tak zůstává jeden skrytý dokument.
 */
let tiskovyIframe: HTMLIFrameElement | null = null;

/** Vrátí připravený iframe a řekne, jestli právě vznikl. */
function ziskatTiskovyIframe(): { iframe: HTMLIFrameElement; novy: boolean } {
  if (tiskovyIframe?.isConnected) return { iframe: tiskovyIframe, novy: false };

  const iframe = document.createElement("iframe");
  iframe.setAttribute("aria-hidden", "true");
  iframe.title = tr("Tiskový náhled");
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";
  iframe.style.visibility = "hidden";
  iframe.setAttribute("sandbox", SANDBOX_DOKLADU);
  tiskovyIframe = iframe;
  return { iframe, novy: true };
}

/**
 * Otevře tiskový dialog prohlížeče nad daným HTML.
 *
 * Tiskne se ze skrytého iframu, aby uživatel nepřišel o rozdělanou práci
 * ve stránce. Iframe zůstává i po zavření dialogu – viz komentář výš.
 *
 * `nazevSouboru` se po dobu dialogu nastaví jako titulek stránky, protože
 * z něj prohlížeč bere název PDF při „Uložit jako PDF“ (viz nazevPdf.ts).
 * Chrome čte titulek při otevření dialogu a `print()` mezitím blokuje,
 * Safari ho čte při otevření sheetu a vrací se hned; v obou případech
 * stačí titulek vrátit hned po návratu z `print()`.
 */
export function printHtmlInBrowser(html: string, nazevSouboru?: string): Promise<void> {
  // Iframe je jeden: druhý doklad by přepsal první dřív, než se vytiskne
  // (zakázkový list + záruční list při téže změně stavu). Tiskne se po jednom.
  const uloha = frontaTisku.then(() => vytiskni(html, nazevSouboru));
  frontaTisku = uloha.then((r) => r.zavreno, () => undefined);
  return uloha.then(() => undefined);
}

let frontaTisku: Promise<unknown> = Promise.resolve();

/** Déle na zavření dialogu nečekat – další doklad by jinak mohl uváznout. */
const NEJDELSI_CEKANI_NA_DIALOG = 30_000;

/** Chrome během `print()` stojí, Safari se vrací hned a dialog zavře až `afterprint`. */
function pockejNaZavreni(win: Window): Promise<void> {
  return new Promise((hotovo) => {
    const casovac = window.setTimeout(hotovo, NEJDELSI_CEKANI_NA_DIALOG);
    win.addEventListener("afterprint", () => { window.clearTimeout(casovac); window.setTimeout(hotovo, 500); }, { once: true });
  });
}

async function vytiskni(html: string, nazevSouboru?: string): Promise<{ zavreno: Promise<void> }> {
  const { iframe, novy } = ziskatTiskovyIframe();

  const loaded = new Promise<void>((resolve) => {
    iframe.addEventListener("load", () => resolve(), { once: true });
  });

  if (novy) {
    // POZOR na pořadí: srcdoc se musí nastavit PŘED vložením do stránky.
    // Jinak se "load" spustí už pro about:blank a tiskne se prázdná stránka.
    iframe.srcdoc = html;
    document.body.appendChild(iframe);
  } else {
    // Už je ve stránce, načtení about:blank má dávno za sebou – tady
    // "load" přijde až pro nový obsah.
    iframe.srcdoc = html;
  }
  await loaded;

  const win = iframe.contentWindow;
  const doc = iframe.contentDocument;
  if (!win || !doc) {
    // Rozbitý iframe zahodit, ať se příští tisk nepokouší o totéž znovu.
    iframe.remove();
    tiskovyIframe = null;
    throw new Error(tr("Nepodařilo se připravit tiskový náhled."));
  }

  await dorovnejDokument(doc);

  const puvodniTitulek = document.title;
  if (nazevSouboru) {
    document.title = nazevSouboru;
    doc.title = nazevSouboru;
  }
  const zavreno = pockejNaZavreni(win);
  try {
    win.focus();
    win.print();
  } finally {
    if (nazevSouboru) document.title = puvodniTitulek;
  }
  return { zavreno };
}

/** Sestaví dokument a rovnou otevře tiskový dialog. */
export async function printDocumentInBrowser(docType: WebPrintDocType, serviceId: string | null, data: DocumentData): Promise<void> {
  const html = await buildDocumentHtmlForWeb(docType, serviceId, data);
  await printHtmlInBrowser(html, nazevPdfProTisk(docType, data));
}

/**
 * Náhled dokumentu ve webu jako blob URL s HTML.
 * Volající je zodpovědný za URL.revokeObjectURL() po zavření náhledu.
 */
export async function buildDocumentPreviewUrlForWeb(docType: WebPrintDocType, serviceId: string | null, data: DocumentData): Promise<string> {
  const html = await buildDocumentHtmlForWeb(docType, serviceId, data);
  return URL.createObjectURL(new Blob([html], { type: "text/html" }));
}
