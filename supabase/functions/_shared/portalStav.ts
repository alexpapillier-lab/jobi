/**
 * Stav zakázky v zákaznickém portálu – volitelný, po krocích.
 *
 * Interní stavy servisu („Čeká na díl od Pepy“, „Testování“) zákazníkovi nic
 * neřeknou a některé ani vidět nemá. Servis si proto v Nastavení → Komunikace
 * se zákazníkem → Zákaznický portál zapne „Ukazovat zákazníkovi stav zakázky“
 * a každý svůj stav přiřadí k jednomu z pár srozumitelných kroků, nebo ho
 * nechá skrytý. Zákazník vidí jen krok (vlastní text portálu) a datum
 * posledního posunu, nikdy interní klíč, název ani barvu stavu.
 *
 * Skrytý stav se navenek chová přesně jako vypnutá funkce (`null`), takže
 * z portálu nejde poznat, že zakázka je v nějakém skrytém stavu.
 *
 * Ukládá se do `service_settings.config.portal_stav` (stejně jako
 * `dni_ve_stavu`): `{ zapnuto: boolean, kroky: { [klíč stavu]: krok | "skryt" } }`.
 * Čte edge funkce portal-ticket i aplikace – proto `_shared` a žádná síť.
 */

export const KLIC_PORTAL_STAV = "portal_stav";

/** Kroky časové osy v pořadí, jak jimi zakázka prochází. */
export const KROKY_PORTALU = ["prijato", "diagnostika", "oprava", "hotovo", "predano"] as const;
/** `ukonceno` stojí mimo osu: zakázka skončila jinak než předáním opravy (zrušeno, vráceno neopravené). */
export type KrokPortalu = (typeof KROKY_PORTALU)[number] | "ukonceno";
export type VolbaKroku = KrokPortalu | "skryt";

/** Názvy kroků, jak je vidí servis v Nastavení (zákaznické texty má portál v web/z/portal.js). */
export const NAZVY_KROKU: Record<VolbaKroku, string> = {
  prijato: "Přijato",
  diagnostika: "Diagnostika",
  oprava: "V opravě",
  hotovo: "Hotovo, k vyzvednutí",
  predano: "Předáno zákazníkovi",
  ukonceno: "Ukončeno bez opravy",
  skryt: "Nezobrazovat",
};

export const VOLBY_KROKU: VolbaKroku[] = [...KROKY_PORTALU, "ukonceno", "skryt"];

export type NastaveniPortalStav = {
  zapnuto: boolean;
  /** Volba servisu u jednotlivých stavů. Stav, který tu chybí, dostane `vychoziKrok`. */
  kroky: Record<string, VolbaKroku>;
};

export const VYPNUTO_PORTAL_STAV: NastaveniPortalStav = { zapnuto: false, kroky: {} };

function jeVolba(v: unknown): v is VolbaKroku {
  return typeof v === "string" && (VOLBY_KROKU as string[]).includes(v);
}

/** Z libovolného obsahu configu udělá platné nastavení; cokoli divného = vypnuto / vynecháno. */
export function normalizujPortalStav(raw: unknown): NastaveniPortalStav {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { zapnuto: false, kroky: {} };
  const o = raw as Record<string, unknown>;
  const kroky: Record<string, VolbaKroku> = {};
  if (o.kroky && typeof o.kroky === "object" && !Array.isArray(o.kroky)) {
    for (const [k, v] of Object.entries(o.kroky as Record<string, unknown>)) {
      if (k && jeVolba(v)) kroky[k] = v;
    }
  }
  return { zapnuto: o.zapnuto === true, kroky };
}

export type StavServisu = { key: string; label?: string | null; is_final?: boolean | null };

const bezDiakritiky = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/**
 * Návrh kroku pro stav, o kterém servis ještě nerozhodl.
 *
 * Výchozí stavy Jobi mají známé klíče; u vlastních se hádá podle názvu.
 * Co se poznat nedá, zůstává skryté – lepší, když zákazník nevidí nic, než
 * když uvidí krok, který servis neschválil. Ukončené stavy bez jasného názvu
 * jdou na „Předáno“ (finální stav je u většiny servisů výdej zákazníkovi).
 */
export function vychoziKrok(s: StavServisu): VolbaKroku {
  const znama: Record<string, VolbaKroku> = {
    received: "prijato", diagnosis: "diagnostika", repair: "oprava", testing: "oprava",
    ready: "hotovo", completed: "predano", cancelled: "ukonceno",
  };
  if (znama[s.key]) return znama[s.key];
  const t = bezDiakritiky(`${s.label ?? ""} ${s.key}`);
  if (/zrus|storno|nevyzved|neopraven|vracen|odmit/.test(t)) return "ukonceno";
  if (/predan|vydan|vyzvednut[oa]?\b|dokonc|uzavr/.test(t)) return "predano";
  if (/pripraven|hotov|k vyzvednuti|ready/.test(t)) return "hotovo";
  if (/diagn|posouz|kontrol|nabid|schval/.test(t)) return "diagnostika";
  if (/oprav|test|dil|objedn|cek|servis|reklam|repair/.test(t)) return "oprava";
  if (/prijat|novy|nova|prijem|received|new/.test(t)) return "prijato";
  return s.is_final ? "predano" : "skryt";
}

/** Co u stavu platí: volba servisu, jinak výchozí návrh. */
export function volbaProStav(n: NastaveniPortalStav, s: StavServisu): VolbaKroku {
  return n.kroky[s.key] ?? vychoziKrok(s);
}

/**
 * Co o stavu smí do odpovědi portálu. `null`, když je funkce vypnutá, stav
 * skrytý nebo neznámý – navenek vždy stejně.
 */
export function stavProPortal(
  config: Record<string, unknown>,
  stav: StavServisu | null,
  zmenenoOd: string | null | undefined,
): { krok: KrokPortalu; od: string | null } | null {
  const n = normalizujPortalStav(config[KLIC_PORTAL_STAV]);
  if (!n.zapnuto || !stav || !stav.key) return null;
  const volba = volbaProStav(n, stav);
  if (volba === "skryt") return null;
  const d = zmenenoOd ? new Date(zmenenoOd) : null;
  return { krok: volba, od: d && !Number.isNaN(d.getTime()) ? d.toISOString() : null };
}

/**
 * Má zákazník zařízení zpátky, nebo se zakázka zrušila? Podle volby servisu,
 * jinak podle názvu ukončeného stavu. „Opraveno“ a „Dokončeno“ sem nepatří:
 * část servisů jimi myslí „hotovo, čeká na vyzvednutí“.
 */
export function jeVydanoNeboZruseno(
  config: Record<string, unknown> | null | undefined,
  stav: { key: string; label: string; is_final: boolean } | null,
): boolean {
  if (!stav?.is_final) return false;
  const volba = normalizujPortalStav(config?.[KLIC_PORTAL_STAV]).kroky[stav.key];
  if (volba === "predano" || volba === "ukonceno") return true;
  const t = bezDiakritiky(stav.label);
  return /zrus|storno|neoprav|vracen|odmit|vydan|predan|vyzvednut[oa]?\b/.test(t) && !/nevyzved/.test(t);
}
