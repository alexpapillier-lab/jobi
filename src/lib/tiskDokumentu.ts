/**
 * Tisk a export dokumentu ze zakázky – společná logika pro desktop i web.
 *
 * Proč zvlášť: obě větve dosud žily uvnitř Orders.tsx (8 000 řádků), takže se
 * nedaly otestovat. Přitom právě tady se rozhoduje, jestli uživatel uvidí, že
 * se tisk nepovedl – nebo jestli se chyba tiše ztratí a on bude čekat na papír,
 * který nikdy nevyjede.
 *
 * Desktop: data jdou do JobiDocs (localhost:3847), ten je vloží do šablony
 * servisu a pošle na tiskárnu nebo uloží PDF.
 * Web: HTML se skládá v prohlížeči ze stejného jádra (jobidocs/core) a jde do
 * tiskového dialogu prohlížeče.
 *
 * Závislosti se předávají zvenčí, aby šly v testu nahradit – ne kvůli
 * abstrakci, ale proto, že jinak se chování při zavřeném dialogu nebo
 * nedostupné tiskárně nedá ověřit jinak než ručně.
 */
import type { DocumentData } from "./documentData";
import { formatJobiDocsErrorForUser, type DocTypeForPrint } from "./jobidocs";

import { textChyby } from "../utils/errorNormalizer";
import { tr } from "../i18n/preklad";
export type RezimDokumentu = "print" | "export";

export type VysledekJobiDocs = { ok: boolean; error?: string; job?: string; printer?: string };
export type StavTiskoveUlohy = { stav: "tiskne_se" | "hotovo" | "chyba" | "neznamy"; tiskarna?: string; duvod?: string };

export type DruhHlasky = "success" | "error" | "info";

export type ZaznamTelemetrie = {
  action: RezimDokumentu;
  docType: string;
  result: "success" | "error";
  durationMs: number;
  errorMessage?: string;
};

export type ZavislostiDokumentu = {
  /** Běží JobiDocs? Bez něj se na desktopu netiskne ani neexportuje. */
  jobiDocsBezi: () => Promise<boolean>;
  /**
   * Spustí JobiDocs (jen desktop). `true` = příkaz ke spuštění prošel.
   * Bez něj se neběžící JobiDocs jen ohlásí.
   */
  spustJobiDocs?: () => Promise<boolean>;
  /**
   * Stav tiskové úlohy ve frontě systému. Bez něj (nebo se starším JobiDocs)
   * končí tisk hláškou o odeslání do fronty.
   */
  stavTisku?: (job: string) => Promise<StavTiskoveUlohy>;
  /** Čekání při startu JobiDocs a mezi dotazy na stav tisku; oddělené kvůli testům. */
  pockej?: (ms: number) => Promise<void>;
  tisk: (docType: DocTypeForPrint, serviceId: string, data: DocumentData) => Promise<VysledekJobiDocs>;
  exportPdf: (docType: DocTypeForPrint, serviceId: string, data: DocumentData, cesta: string) => Promise<VysledekJobiDocs>;
  /** Nativní dialog „Uložit jako“. `null` = uživatel dialog zavřel. */
  vyberCilovySoubor: (vychoziNazev: string) => Promise<string | null>;
  /** Tisk v prohlížeči (webová větev). */
  tiskVProhlizeci: (docType: DocTypeForPrint, serviceId: string, data: DocumentData) => Promise<void>;
  /**
   * PDF ze serveru bez tiskového dialogu (webová větev, jen export).
   * `nedostupne` = funkce není zřízená nebo selhala; pak se jde do dialogu.
   */
  exportPdfVProhlizeci?: (docType: DocTypeForPrint, serviceId: string, data: DocumentData) => Promise<
    { stav: "hotovo"; nazev: string } | { stav: "nedostupne"; duvod?: string }
  >;
  /**
   * Vloží fotky do dokumentu jako data (obrázek uvnitř místo odkazu).
   *
   * Fotky leží v neveřejném úložišti a odkaz na ně platí jen krátce. Dokument
   * se přitom vykresluje jinde – JobiDocs je samostatný program a nemá naši
   * relaci, tiskový dialog prohlížeče kreslí ze skrytého iframu, a při
   * exportu se z HTML dělá PDF, které si obsah odkazu nedotáhne. Kdyby se
   * posílal odkaz, byl by na zákaznickém listu obrázek jen do doby, než
   * podpis vyprší – a v uloženém PDF by nebyl vůbec.
   */
  pripravFotky: (data: DocumentData) => Promise<DocumentData>;
  hlaska: (text: string, druh: DruhHlasky) => void;
  /** Hotový export – na desktopu s nabídkou „Otevřít složku“. */
  hotovyExport: (cesta: string) => void;
  telemetrie: (zaznam: ZaznamTelemetrie) => void;
  /** Oddělené kvůli testům; jinak performance.now(). */
  ted: () => number;
};

/**
 * Desktopová větev: tisk nebo export přes JobiDocs.
 *
 * Každá cesta ven končí buď úspěšnou hláškou, nebo chybovou – kromě jediné:
 * když uživatel sám zavře dialog pro uložení. To není chyba a hláška by jen
 * překážela.
 */
export async function spustDesktopovyDokument(
  rezim: RezimDokumentu,
  docType: DocTypeForPrint,
  serviceId: string,
  data: DocumentData,
  vychoziNazevSouboru: string,
  z: ZavislostiDokumentu
): Promise<void> {
  if (!(await jeJobiDocsSpusteny(z, rezim))) return;

  const zacatek = z.ted();
  const trvani = () => Math.round(z.ted() - zacatek);
  try {
    const sFotkami = await z.pripravFotky(data);
    if (rezim === "print") {
      const res = await z.tisk(docType, serviceId, sFotkami);
      if (res.ok) {
        z.telemetrie({ action: "print", docType, result: "success", durationMs: trvani() });
        if (res.job && z.stavTisku) void sledujTisk(res.job, res.printer, z);
        else z.hlaska(tr("Úloha odeslána do fronty"), "success");
      } else {
        z.telemetrie({ action: "print", docType, result: "error", durationMs: trvani(), errorMessage: res.error });
        z.hlaska(`JobiDocs: ${formatJobiDocsErrorForUser(res.error)}`, "error");
      }
      return;
    }

    const cesta = await z.vyberCilovySoubor(vychoziNazevSouboru);
    // Zavřený dialog = uživatel si to rozmyslel. Žádná hláška, žádná telemetrie.
    if (!cesta) return;

    const res = await z.exportPdf(docType, serviceId, sFotkami, cesta);
    if (res.ok) {
      z.telemetrie({ action: "export", docType, result: "success", durationMs: trvani() });
      z.hotovyExport(cesta);
    } else {
      z.telemetrie({ action: "export", docType, result: "error", durationMs: trvani(), errorMessage: res.error });
      z.hlaska(`JobiDocs: ${formatJobiDocsErrorForUser(res.error)}`, "error");
    }
  } catch (e) {
    // Sem spadne i selhání nativního dialogu (chybí oprávnění, plugin se
    // nenačetl). Dřív se to nedalo odlišit od zavřeného dialogu.
    const msg = textChyby(e);
    z.telemetrie({ action: rezim, docType, result: "error", durationMs: trvani(), errorMessage: msg });
    z.hlaska(rezim === "print" ? tr("Chyba tisku: {msg}", { msg }) : tr("Chyba exportu: {msg}", { msg }), "error");
  }
}

/** Jak dlouho se po odeslání sleduje, jestli papír vyjel. */
export const SLEDOVANI_TISKU_MS = 45_000;
const KROK_SLEDOVANI_MS = 1_500;

/** Název fronty tak, jak ho člověk pozná: „EPSON_XP_6000_Series“ → „EPSON XP 6000 Series“. */
export function nazevTiskarny(fronta: string | undefined): string {
  const n = (fronta ?? "").replace(/_/g, " ").trim();
  return !n || n === "default" ? tr("výchozí tiskárně") : tr("tiskárně {n}", { n });
}

/**
 * Po odeslání na tiskárnu řekne, jak to dopadlo.
 *
 * „Odesláno do fronty“ neznamená „vytištěno“: když v tiskárně došel papír
 * nebo je vypnutá, úloha ve frontě visí a obsluha to dřív zjistila až
 * u prázdného zásobníku. Sleduje se na pozadí – tisk dalšího dokladu
 * na to nečeká.
 */
export async function sledujTisk(job: string, tiskarna: string | undefined, z: Pick<ZavislostiDokumentu, "stavTisku" | "pockej" | "hlaska">): Promise<void> {
  const pockej = z.pockej ?? ((ms: number) => new Promise<void>((hotovo) => setTimeout(hotovo, ms)));
  const kde = (s: StavTiskoveUlohy) => nazevTiskarny(s.tiskarna ?? tiskarna);
  let posledni: StavTiskoveUlohy = { stav: "neznamy" };
  for (let cekano = 0; cekano <= SLEDOVANI_TISKU_MS; cekano += KROK_SLEDOVANI_MS) {
    try {
      posledni = (await z.stavTisku?.(job)) ?? { stav: "neznamy" };
    } catch {
      posledni = { stav: "neznamy" };
    }
    if (posledni.stav === "hotovo") return z.hlaska(tr("Vytištěno na {tiskarna}", { tiskarna: kde(posledni) }), "success");
    if (posledni.stav === "chyba") return z.hlaska(tr("Nevytištěno: {duvod} (na {tiskarna}). Doklad čeká ve frontě a vytiskne se, až bude tiskárna v pořádku.", { duvod: posledni.duvod ?? tr("tiskárna neodpovídá"), tiskarna: kde(posledni) }), "error");
    // Starší JobiDocs nebo systém, kde se stav zjistit nedá.
    if (posledni.stav === "neznamy") return z.hlaska(tr("Úloha odeslána do fronty"), "success");
    await pockej(KROK_SLEDOVANI_MS);
  }
  z.hlaska(tr("Doklad pořád čeká ve frontě na {tiskarna}. Zkontrolujte, že je tiskárna zapnutá a má papír.", { tiskarna: kde(posledni) }), "info");
}

/**
 * Spojí složku a název souboru.
 *
 * Proč ne prosté `${slozka}/${nazev}`: složka od Tauri může končit
 * oddělovačem (pak vznikne „//“) a na Windows je oddělovač zpětné lomítko –
 * smíchané cesty typu `C:\Users\x\Downloads/faktura.pdf` sice většina API
 * spolkne, ale objevují se pak v hláškách, které uživatel čte.
 */
export function spojCestu(slozka: string, nazevSouboru: string): string {
  const oddelovac = slozka.includes("\\") && !slozka.includes("/") ? "\\" : "/";
  return `${slozka.replace(/[\\/]+$/, "")}${oddelovac}${nazevSouboru}`;
}

/**
 * Výchozí složka pro export bez ptaní (doklady se exportují po dávkách,
 * dialog u každého by zdržoval): Stažené, jinak Plocha.
 *
 * Když nejde ani jedna, je to chyba. Dřív se v takovém případě psalo do
 * `/tmp` a uživateli se ohlásilo „PDF uložen“ – soubor existoval, ale nikdo
 * ho nenašel a systém ho po čase smazal.
 */
export async function vychoziSlozkaProExport(cesty: {
  downloadDir: () => Promise<string>;
  desktopDir: () => Promise<string>;
}): Promise<string> {
  try {
    return await cesty.downloadDir();
  } catch {
    // Složka Stažené nemusí existovat (přejmenovaná, přesunutá).
  }
  try {
    return await cesty.desktopDir();
  } catch (e) {
    throw new Error(tr("Nepodařilo se najít složku pro uložení (Stažené ani Plocha): {e}", { e: textChyby(e) }));
  }
}

/** Jak dlouho se čeká, než se právě spuštěný JobiDocs ohlásí. */
export const START_JOBIDOCS_MS = 20_000;
const KROK_CEKANI_MS = 500;
/**
 * Jobi posílá JobiDocs přihlášení a šablony každých 5 s (App.tsx). Čerstvě
 * spuštěný JobiDocs je bez nich „offline“ a tiskl by výchozí šablonou.
 */
export const CEKANI_NA_KONTEXT_MS = 6_000;

/**
 * Běží JobiDocs? Když ne (někdo ho během dne zavřel), Jobi ho samo spustí
 * a počká, až se ohlásí – u pultu nemá tisk končit hláškou „spusťte si to“.
 * `false` = neběží a spustit se nepodařilo; co s tím, říká volající.
 */
export async function nastartujJobiDocs(z: Pick<ZavislostiDokumentu, "jobiDocsBezi" | "spustJobiDocs" | "pockej" | "hlaska">): Promise<boolean> {
  if (await z.jobiDocsBezi()) return true;
  if (!z.spustJobiDocs) return false;
  z.hlaska(tr("JobiDocs neběží, spouštím ho…"), "info");
  const pockej = z.pockej ?? ((ms: number) => new Promise<void>((hotovo) => setTimeout(hotovo, ms)));
  let spusteno = false;
  try {
    spusteno = await z.spustJobiDocs();
  } catch {
    spusteno = false;
  }
  if (!spusteno) return false;
  for (let cekano = 0; cekano < START_JOBIDOCS_MS; cekano += KROK_CEKANI_MS) {
    await pockej(KROK_CEKANI_MS);
    if (await z.jobiDocsBezi()) {
      await pockej(CEKANI_NA_KONTEXT_MS);
      return true;
    }
  }
  return false;
}

/** Kontrola dostupnosti JobiDocs i s hláškou, co má uživatel udělat. */
async function jeJobiDocsSpusteny(z: ZavislostiDokumentu, rezim: RezimDokumentu): Promise<boolean> {
  if (await nastartujJobiDocs(z)) return true;
  const nejde = rezim === "print"
    ? tr("JobiDocs se nepodařilo spustit. Zkontrolujte, že je nainstalovaný, otevřete ho a zkuste tisk znovu.")
    : tr("JobiDocs se nepodařilo spustit. Zkontrolujte, že je nainstalovaný, otevřete ho a zkuste export do PDF znovu.");
  const spustte = rezim === "print" ? tr("Spusťte JobiDocs pro tisk.") : tr("Spusťte JobiDocs pro export do PDF.");
  z.hlaska(z.spustJobiDocs ? nejde : spustte, "error");
  return false;
}

/**
 * Webová větev: PDF ze serveru, jinak tiskový dialog prohlížeče.
 *
 * Export zkusí nejdřív server (document-pdf) – soubor se rovnou stáhne.
 * Když server není zřízený nebo selže, je export jen jiná volba cíle
 * v témže dialogu, proto ta hláška navíc. Selhání serveru se uživateli
 * řekne, ale nezastaví ho: k PDF se dostane dialogem.
 */
export async function spustWebovyDokument(
  rezim: RezimDokumentu,
  docType: DocTypeForPrint,
  serviceId: string,
  data: DocumentData,
  z: ZavislostiDokumentu
): Promise<void> {
  const zacatek = z.ted();
  try {
    const sFotkami = await z.pripravFotky(data);
    if (rezim === "export" && z.exportPdfVProhlizeci) {
      const v = await z.exportPdfVProhlizeci(docType, serviceId, sFotkami);
      if (v.stav === "hotovo") {
        z.telemetrie({ action: "export", docType, result: "success", durationMs: Math.round(z.ted() - zacatek) });
        z.hotovyExport(v.nazev);
        return;
      }
      if (v.duvod) z.hlaska(tr("PDF ze serveru se nepovedlo ({duvod}), otevírám tiskový dialog.", { duvod: v.duvod }), "info");
    }
    if (rezim === "export") z.hlaska(tr("V tiskovém dialogu zvolte cíl „Uložit jako PDF“."), "info");
    await z.tiskVProhlizeci(docType, serviceId, sFotkami);
    z.telemetrie({ action: rezim, docType, result: "success", durationMs: Math.round(z.ted() - zacatek) });
  } catch (e) {
    const msg = textChyby(e);
    z.telemetrie({ action: rezim, docType, result: "error", durationMs: Math.round(z.ted() - zacatek), errorMessage: msg });
    z.hlaska(rezim === "print" ? tr("Tisk se nezdařil: {msg}", { msg }) : tr("Export se nezdařil: {msg}", { msg }), "error");
  }
}
