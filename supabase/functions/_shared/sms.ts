import { bezNulyZaPredvolbou } from "./telefon.ts";
/**
 * SMS: text, segmenty, balíček a přiřazení příchozí zprávy k servisu.
 *
 * Tohle je jediné místo v aplikaci, kde jedno špatné číslo znamená skutečný
 * účet u Twilia. Proto to nežije v `sms-send/index.ts`, ale tady: `_shared`
 * je jediná část edge funkcí, kterou umí naimportovat i vitest, takže se
 * testuje ta samá funkce, jaká za běhu posílá zprávy – ne její opis.
 *
 * Zprávu odesílá `sms-send` (ruční zpráva z chatu) a `automations-run`
 * (automatická zpráva při změně stavu). Dokud každá počítala segmenty
 * po svém, platil zákazník za víc, než mu balíček ukazoval.
 *
 * Soubor nesmí sáhnout na `Deno` – v projektu je jen jedna deklarace
 * globálního `Deno` (v billingWebhook.test.ts) a druhá by neprošla.
 */

export const SMS_MAX_BODY_LENGTH = 1600; // Twilio: strop pro spojovanou SMS

/**
 * Základní abeceda GSM 03.38. Znak mimo ni přepne CELOU zprávu do UCS-2,
 * kde se místo 160 znaků vejde 70 – zpráva tak stojí dvakrát až třikrát
 * tolik, aniž by to bylo na textu vidět.
 */
const GSM_ZAKLAD =
  "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà";

/** Znaky, které se v GSM posílají přes escape – zabírají dvě místa, ne jedno. */
const GSM_ROZSIRENI = "^{}\\[~]|€\f";

/**
 * Náhrady za znaky, které vypadají neškodně, ale v GSM abecedě nejsou.
 *
 * Pomlčka „–“ a české uvozovky se do šablon dostanou samy od sebe (zkopírují
 * se z Wordu nebo je doplní editor). Jediná taková pomlčka udělá z krátké
 * zprávy zprávu za dvě SMS. Text se tím nemění k nepoznání, jen se píše
 * znaky, které umí i ten nejstarší telefon.
 */
const NAHRADY: Record<string, string> = {
  "–": "-", "—": "-", "‒": "-", "‑": "-", "−": "-", "•": "-",
  "„": '"', "“": '"', "”": '"', "«": '"', "»": '"', "‟": '"',
  "‚": "'", "‘": "'", "’": "'", "‹": "'", "›": "'",
  "\u2026": "...", "\u00a0": " ", "\u202f": " ", "\u2009": " ", "\u200b": "", // ... a neviditelné mezery
  "×": "x", "→": "->",
};

/** Text bez diakritiky – „Vaše zakázka“ → „Vase zakazka“. */
export function bezDiakritiky(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    // Pár znaků, které rozklad NFD neřeší.
    .replace(/[ĐđŁłØøÆæŒœß]/g, (z) => ({ "Đ": "D", "đ": "d", "Ł": "L", "ł": "l", "Ø": "O", "ø": "o", "Æ": "AE", "æ": "ae", "Œ": "OE", "œ": "oe", "ß": "ss" }[z] ?? z))
    .normalize("NFC");
}

/**
 * Text připravený k odeslání: bez diakritiky a bez typografických znaků,
 * které by zprávu přepnuly do dražšího kódování. S `diakritika` (SMS z vlastního
 * čísla přes iPhone, platí se tarifem SIM karty) háčky a čárky zůstanou.
 */
export function textProSms(text: string, diakritika = false): string {
  const bezHacku = diakritika ? text.normalize("NFC") : bezDiakritiky(text);
  let out = "";
  for (const znak of bezHacku) out += znak in NAHRADY ? NAHRADY[znak] : znak;
  return out;
}

/**
 * Identifikace skutečného odesílatele (servisu) a možnost odhlášení.
 *
 * Číslo patří platformě Jobi a sdílí ho víc servisů, takže zákazník z čísla
 * nepozná, kdo píše. Rozhoduje VÝZNAM textu, ne výskyt slova:
 *   - odesílatel je uvedený, když zpráva názvem servisu začíná („Servis
 *     Novák: …“) nebo jím končí jako podpis (poslední věta/řádek „Servis
 *     Novák, 777…“, „S pozdravem Servis Novák“, „- Servis Novák“). Název
 *     uprostřed věty („opravu jste svěřili Servis Novák“) podpis není;
 *   - chybí-li podpis, doplní se ZA text na nový řádek jako „- Název“
 *     (`PODPIS_ODDELOVAC`: LF a spojovník jsou v základní GSM abecedě,
 *     zpráva tedy nepřepne do UCS-2 a každý zabírá jedno místo);
 *   - odhlášení je uvedené, jen když jedna věta obsahuje STOP jako slovo
 *     a zároveň pokyn k odhlášení („Pro odhlášení odpovězte STOP“).
 *     Samotné „STOP“ nebo „stopka“ nestačí → doplní se dovětek. Dovětek je
 *     vždy úplně poslední, až za podpisem, na vlastním řádku.
 *
 * Výsledek je stabilní: text, který už podpis (i doplněný) a dovětek má,
 * projde beze změny – podpis se nikdy nepřidá dvakrát.
 *
 * Text se NIKDY nezkracuje: příliš dlouhá zpráva se neodešle a obsluha ji
 * musí upravit (`rozborSms().prilisDlouha`). Segmenty se počítají z textu,
 * který skutečně odejde, včetně doplněné identifikace a dovětku.
 */
/** Odchází bez diakritiky (GSM-7, levnější segmenty) jako celý text SMS. */
export const DOVETEK_STOP = "Pro odhlaseni odpovezte STOP.";
export const DOVETEK_STOP_DIAKRITIKA = "Pro odhlášení odpovězte STOP.";

function proPorovnani(t: string): string {
  return textProSms(t).toLowerCase().replace(/\s+/g, " ").trim();
}

/** Oddělovač doplněného podpisu: nový řádek a spojovník (GSM-7, 3 septety). */
export const PODPIS_ODDELOVAC = "\n- ";
/** Dovětek o odhlášení jde na vlastní řádek. */
export const ODDELOVAC_DOVETKU = "\n";

function escRe(t: string): string {
  return t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Věty/řádky textu (tečka, ! nebo ? následované mezerou, konec řádku). URL zůstane celá. */
function vety(t: string): string[] {
  return t.split(/(?<=[.!?])\s+|\n+/).map((v) => v.trim()).filter(Boolean);
}

const POZDRAV = "(?:s pozdravem|s pozdravy|dekujeme|dekuji|vas tym|tym|vas|vase)?[\\s,]*";
/** Podpis smí začínat pomlčkou („- Servis Novák“), i tou, kterou doplnil `rozborSms`. */
const POMLCKA = "(?:-+\\s*)?";

function jeVetaOdhlaseni(v: string): boolean {
  return /(^|[^\p{L}\p{N}])STOP($|[^\p{L}\p{N}])/iu.test(v) && POKYN_ODHLASENI.test(v);
}

export function maIdentifikaci(text: string, nazevServisu: string): boolean {
  const nazev = proPorovnani(nazevServisu ?? "");
  if (!nazev) return true;
  const t = proPorovnani(text);
  const hranice = "(?=$|[\\s:,.;!?()\\-])";
  if (new RegExp(`^${POMLCKA}${escRe(nazev)}${hranice}`).test(t)) return true;
  // Pokyn k odhlášení na konci podpis „nezakrývá“: „… - Servis Novák. Pro odhlášení odpovězte STOP.“
  const casti = vety(textProSms(text));
  while (casti.length > 1 && jeVetaOdhlaseni(casti[casti.length - 1])) casti.pop();
  const posledni = proPorovnani(casti.at(-1) ?? "");
  if (new RegExp(`^${POMLCKA}${POZDRAV}${escRe(nazev)}${hranice}`).test(posledni)) return true;
  // Název, který sám obsahuje „. “ („Novák a spol. s r.o.“), věty rozdělí –
  // u takového názvu stačí, že jím text (před pokynem k odhlášení) končí.
  if (vety(nazev).length < 2) return false;
  const bezOdhlaseni = proPorovnani(casti.join(" "));
  return new RegExp(`(^|[\\s,.;:!?()\\-])${escRe(nazev)}[.!]?$`).test(bezOdhlaseni);
}

const POKYN_ODHLASENI = /(odhlas|odhlaseni|nechcete|neprejete|zrusit odber|zruseni odberu|unsubscribe|opt.?out)/i;

export function maOdhlaseni(text: string): boolean {
  return vety(textProSms(text)).some(jeVetaOdhlaseni);
}

export type RozborSms = {
  /** Text, který skutečně odejde. */
  text: string;
  znaku: number;
  segmentu: number;
  gsm7: boolean;
  /** Na konec textu se doplnil podpis servisu. */
  doplnenaIdentifikace: boolean;
  /** Doplněný podpis bez oddělovače (název servisu, nebo vlastní text), jinak null. */
  podpis: string | null;
  /** Doplněný řádek podpisu přesně tak, jak odejde („- Servis Novak“ nebo vlastní text), jinak null. */
  radekPodpisu: string | null;
  doplnenoOdhlaseni: boolean;
  /** Doplněný dovětek o odhlášení přesně tak, jak odejde, jinak null. */
  dovetek: string | null;
  /** Nad stropem Twilia – neodesílat, uživatel musí text zkrátit. */
  prilisDlouha: boolean;
};

// ---------------------------------------------------------------------------
// Doplňky SMS: podpis servisu a dovětek o odhlášení (Nastavení → SMS)
// ---------------------------------------------------------------------------

/** Klíč v `service_settings.config`. Chybí-li, platí výchozí (dnešní) chování. */
export const KLIC_DOPLNKU_SMS = "smsDoplnky";

/** Druh zprávy podle souhlasu, který potřebuje (stejné hodnoty jako `sms_smi_poslat`). */
export type UcelSms = "servisni" | "recenze" | "marketing";

export type DoplnkySms = {
  /** Připojit podpis servisu, když ho text sám nemá. */
  podpis: boolean;
  /** Vlastní řádek podpisu; prázdný = „- Název servisu“. */
  podpisText: string;
  /** Připojit k první zprávě zákazníkovi dovětek o odhlášení (STOP). */
  stop: boolean;
  /** Vlastní dovětek; prázdný = `DOVETEK_STOP`. Musí obsahovat STOP a pokyn k odhlášení. */
  stopText: string;
};

export const VYCHOZI_DOPLNKY_SMS: DoplnkySms = { podpis: true, podpisText: "", stop: true, stopText: "" };

export const MAX_DELKA_PODPISU = 80;
export const MAX_DELKA_DOVETKU = 120;

/**
 * Obchodní sdělení (marketing) a žádost o recenzi musí podle § 7 zákona
 * č. 480/2004 Sb. nezastírat odesílatele a nabízet odhlášení. U nich se
 * podpis i dovětek připojí vždy, bez ohledu na nastavení servisu (vlastní
 * text se použije). Vypnout je jde jen u servisních zpráv o zakázce.
 */
export function doplnkyPovinne(ucel: UcelSms | undefined): boolean {
  return ucel === "marketing" || ucel === "recenze";
}

/** Text doplňku tak, jak odejde: GSM-7, jeden řádek, bez okrajových mezer. */
export function normalizujDoplnek(text: string | null | undefined, diakritika = false): string {
  return textProSms(text ?? "", diakritika).replace(/\s+/g, " ").trim();
}

/** Nastavení doplňků z configu servisu; cokoli neplatného = výchozí hodnota. */
export function doplnkySmsZConfigu(config: Record<string, unknown> | null | undefined): DoplnkySms {
  const r = config?.[KLIC_DOPLNKU_SMS];
  const o = (r && typeof r === "object" && !Array.isArray(r) ? r : {}) as Record<string, unknown>;
  const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
  return {
    podpis: o.podpis !== false,
    podpisText: text(o.podpisText, MAX_DELKA_PODPISU),
    stop: o.stop !== false,
    stopText: text(o.stopText, MAX_DELKA_DOVETKU),
  };
}

/** Proč vlastní podpis nejde uložit (null = v pořádku, prázdný je v pořádku). */
export function chybaVlastnihoPodpisu(text: string): string | null {
  const t = normalizujDoplnek(text);
  if (t.length > MAX_DELKA_PODPISU) return `Podpis může mít nejvýš ${MAX_DELKA_PODPISU} znaků.`;
  return null;
}

/**
 * Proč vlastní dovětek nejde uložit. Odhlášení technicky dělá jen slovo STOP
 * (Twilio ho zpracuje sám a zablokuje další zprávy z čísla), takže dovětek
 * musí STOP uvést i s pokynem – jinak by zákazníkovi radil něco, co nefunguje.
 */
export function chybaVlastnihoDovetku(text: string): string | null {
  const t = normalizujDoplnek(text);
  if (!t) return null;
  if (t.length > MAX_DELKA_DOVETKU) return `Dovětek může mít nejvýš ${MAX_DELKA_DOVETKU} znaků.`;
  if (!jeVetaOdhlaseni(t.replace(/[.!?]\s+/g, " "))) return "Dovětek musí obsahovat slovo STOP a pokyn k odhlášení, např. „Pro odhlášení odpovězte STOP.“";
  return null;
}

/** Řádek podpisu, který se doplní (bez oddělovače před ním), nebo null, když není co doplnit. */
function radekPodpisu(nazev: string, d: DoplnkySms, diakritika: boolean): string | null {
  const vlastni = normalizujDoplnek(d.podpisText, diakritika).slice(0, MAX_DELKA_PODPISU);
  if (vlastni) return vlastni;
  return nazev ? `- ${nazev}` : null;
}

/** Dovětek, který se doplní. Neplatný vlastní text → výchozí `DOVETEK_STOP`. */
function textDovetku(d: DoplnkySms, diakritika: boolean): string {
  const vlastni = normalizujDoplnek(d.stopText, diakritika);
  return vlastni && chybaVlastnihoDovetku(vlastni) === null ? vlastni : diakritika ? DOVETEK_STOP_DIAKRITIKA : DOVETEK_STOP;
}

/** Končí text (bez koncového dovětku o odhlášení) tímto řádkem? */
function konciRadkem(text: string, radek: string, dovetek: string): boolean {
  let t = proPorovnani(text);
  const d = proPorovnani(dovetek);
  if (d && t.endsWith(d)) t = t.slice(0, -d.length).trim();
  const casti = vety(t);
  while (casti.length > 1 && jeVetaOdhlaseni(casti[casti.length - 1])) casti.pop();
  t = casti.join(" ");
  const r = proPorovnani(radek);
  return !!r && t.endsWith(r);
}

/** Název servisu tak, jak půjde do podpisu (max. 60 znaků; bez diakritiky, pokud nejde z vlastního čísla). */
export function nazevDoPodpisu(nazevServisu: string, diakritika = false): string {
  return textProSms(nazevServisu ?? "", diakritika).replace(/\s+/g, " ").trim().slice(0, 60);
}

export type VolbyRozboru = {
  /** Nastavení servisu (Nastavení → SMS). Chybí-li, platí výchozí chování. */
  doplnky?: Partial<DoplnkySms> | null;
  /** Druh zprávy; u marketingu a recenze se doplňky vypnout nedají. Výchozí servisní. */
  ucel?: UcelSms;
  /** Nechat háčky a čárky: SMS z vlastního čísla přes iPhone. */
  diakritika?: boolean;
};

/**
 * Jediné místo, kde se skládá text SMS zákazníkovi – volá ho server
 * (sms-send, automations-run, rezervace-pripominka) i náhled v aplikaci.
 */
export function rozborSms(text: string, nazevServisu: string, prvniZprava: boolean, volby: VolbyRozboru = {}): RozborSms {
  const d: DoplnkySms = { ...VYCHOZI_DOPLNKY_SMS, ...(volby.doplnky ?? {}) };
  const povinne = doplnkyPovinne(volby.ucel);
  const diakritika = volby.diakritika === true;
  const nazev = nazevDoPodpisu(nazevServisu, diakritika);
  const t = textProSms(text, diakritika).trim();
  const dovetek = textDovetku(d, diakritika);

  // Text, který už dovětek má (i vlastní o víc větách), se posuzuje bez něj.
  const maDovetek = t.endsWith(dovetek);
  const bezDovetku = maDovetek ? t.slice(0, -dovetek.length).trim() : t;

  const radek = (d.podpis || povinne) ? radekPodpisu(nazev, d, diakritika) : null;
  const vlastniPodpis = !!normalizujDoplnek(d.podpisText);
  const doplnitPodpis = !!radek && (vlastniPodpis
    // Vlastní podpis: nedoplňuje se, když text už končí jím nebo je podepsaný názvem.
    ? !konciRadkem(bezDovetku, radek, dovetek) && !(nazev && maIdentifikaci(bezDovetku, nazev))
    : !maIdentifikaci(bezDovetku, nazev));
  const doplnitStop = (d.stop || povinne) && prvniZprava && !maDovetek && !maOdhlaseni(t);

  let vysledek = doplnitPodpis ? bezDovetku : t;
  if (doplnitPodpis && radek) {
    if (!vysledek) vysledek = vlastniPodpis ? radek : nazev;
    else vysledek = vlastniPodpis ? `${vysledek}\n${radek}` : `${vysledek}${PODPIS_ODDELOVAC}${nazev}`;
    // Podpis patří před dovětek, který text už měl.
    if (maDovetek) vysledek = `${vysledek}${ODDELOVAC_DOVETKU}${dovetek}`;
  }
  if (doplnitStop) vysledek = vysledek ? `${vysledek}${ODDELOVAC_DOVETKU}${dovetek}` : dovetek;
  return {
    text: vysledek,
    znaku: vysledek.length,
    segmentu: segmentu(vysledek),
    gsm7: jeGsm7(vysledek),
    doplnenaIdentifikace: doplnitPodpis,
    podpis: doplnitPodpis && radek ? (vlastniPodpis ? radek : nazev) : null,
    radekPodpisu: doplnitPodpis && radek ? (vlastniPodpis ? radek : `- ${nazev}`) : null,
    doplnenoOdhlaseni: doplnitStop,
    dovetek: doplnitStop ? dovetek : null,
    prilisDlouha: vysledek.length > SMS_MAX_BODY_LENGTH,
  };
}

/** Výsledný text (bez zkracování). Délku hlídá volající přes `rozborSms`. */
export function identifikovanaSms(text: string, nazevServisu: string, prvniZprava: boolean, volby: VolbyRozboru = {}): string {
  return rozborSms(text, nazevServisu, prvniZprava, volby).text;
}

export function hlaskaPrilisDlouha(r: RozborSms): string {
  return `Zpráva je po doplnění podpisu servisu a odhlášení příliš dlouhá (${r.znaku} znaků, max. ${SMS_MAX_BODY_LENGTH}). Zkraťte ji prosím.`;
}

/** Název servisu pro SMS: obchodní název z údajů firmy, jinak název servisu. */
// deno-lint-ignore no-explicit-any
export async function nazevServisuProSms(svc: { from: (t: string) => any }, serviceId: string): Promise<string> {
  return (await smsNastaveniServisu(svc, serviceId)).nazev;
}

/** Název servisu do podpisu a nastavení doplňků (podpis, STOP) jedním čtením. */
// deno-lint-ignore no-explicit-any
export async function smsNastaveniServisu(svc: { from: (t: string) => any }, serviceId: string): Promise<{ nazev: string; doplnky: DoplnkySms }> {
  const [nastaveni, servis] = await Promise.all([
    svc.from("service_settings").select("config").eq("service_id", serviceId).maybeSingle(),
    svc.from("services").select("name").eq("id", serviceId).maybeSingle(),
  ]);
  const config = (nastaveni?.data?.config ?? null) as Record<string, unknown> | null;
  const cd = (config as { companyData?: { name?: unknown } } | null)?.companyData;
  const zFirmy = typeof cd?.name === "string" ? cd.name.trim() : "";
  const zeServisu = typeof servis?.data?.name === "string" ? servis.data.name.trim() : "";
  return { nazev: zFirmy || zeServisu, doplnky: doplnkySmsZConfigu(config) };
}

/**
 * Je to první odchozí zpráva tohoto servisu tomuto telefonu? (Pak patří na
 * konec informace o STOP.) Při chybě dotazu radši ano – delší zpráva je
 * menší škoda než první zpráva bez možnosti odhlášení.
 */
// deno-lint-ignore no-explicit-any
export async function jePrvniZprava(svc: { from: (t: string) => any }, serviceId: string, telefon: string): Promise<boolean> {
  const { data: konv, error } = await svc
    .from("sms_conversations").select("id").eq("service_id", serviceId).eq("customer_phone", telefon).maybeSingle();
  if (error || !konv?.id) return true;
  const { data: odchozi, error: e2 } = await svc
    .from("sms_messages").select("id").eq("conversation_id", konv.id).eq("direction", "outbound").limit(1);
  if (e2) return true;
  return !Array.isArray(odchozi) || odchozi.length === 0;
}

/** Vejde se text do GSM abecedy, nebo poletí jako UCS-2? */
export function jeGsm7(text: string): boolean {
  for (const znak of text) {
    if (!GSM_ZAKLAD.includes(znak) && !GSM_ROZSIRENI.includes(znak)) return false;
  }
  return true;
}

/**
 * Kolik segmentů (a tedy kolik zpráv z balíčku) text spotřebuje.
 *
 * Dřív se počítalo jen podle délky, jako by šlo o GSM vždycky. Zpráva
 * s emoji nebo s pomlčkou „–“ ale letí v UCS-2 po 70 znacích: zákazník
 * zaplatil dvě SMS a z balíčku se mu odečetla jedna. Rozdíl se hromadil
 * potichu, protože na obou stranách sedělo stejné (špatné) číslo.
 */
export function segmentu(text: string): number {
  if (text.length === 0) return 1;
  if (jeGsm7(text)) {
    // GSM-7: 160 septetů v jedné zprávě, ve spojené 153 na díl. Znak
    // z rozšíření zabírá dva septety a escape se nesmí rozdělit mezi díly.
    let septetu = 0;
    for (const znak of text) septetu += GSM_ROZSIRENI.includes(znak) ? 2 : 1;
    if (septetu <= 160) return 1;
    return rozdel(text, 153, (z) => (GSM_ROZSIRENI.includes(z) ? 2 : 1));
  }
  // UCS-2 se počítá na 16bitové jednotky – emoji je jeden znak, ale dvě
  // jednotky (a pár se nesmí rozdělit mezi díly). Twilio účtuje jednotky.
  if (text.length <= 70) return 1;
  return rozdel(text, 67, (z) => z.length);
}

function rozdel(text: string, naDil: number, cena: (znak: string) => number): number {
  let dilu = 1;
  let obsazeno = 0;
  for (const znak of text) {
    const c = cena(znak);
    if (obsazeno + c > naDil) {
      dilu += 1;
      obsazeno = 0;
    }
    obsazeno += c;
  }
  return dilu;
}

/** Začátek aktuálního měsíce – balíček SMS se počítá po kalendářních měsících. */
export function zacatekMesice(ted: Date = new Date()): string {
  return new Date(Date.UTC(ted.getUTCFullYear(), ted.getUTCMonth(), 1)).toISOString();
}

/** E.164 pro Twilio. Česko: +420 a devět číslic (bez nuly na začátku). */
export function normalizeE164(phone: string): string {
  phone = bezNulyZaPredvolbou(phone);
  const digits = phone.replace(/\D/g, "");
  if (!digits.length) return phone.trim().startsWith("+") ? phone.trim() : `+${phone.trim()}`;
  // Česká mobilní čísla začínají 6, 7 i 9. Bez šestky z „603 123 456“ vzniklo
  // +603… a zákazník nikdy nedostal žádnou SMS.
  if (digits.length === 9 && /^[679]/.test(digits)) return `+420${digits}`;
  // Slovenské mobilní číslo s vnitrostátní nulou (0905…); česká čísla nulu nemají.
  if (digits.length === 10 && digits.startsWith("09")) return `+421${digits.slice(1)}`;
  if (digits.length === 10 && digits.startsWith("0") && /^0[679]/.test(digits)) return `+420${digits.slice(1)}`;
  if (digits.startsWith("420") && digits.length === 12) return `+${digits}`;
  if (digits.startsWith("00420") && digits.length === 14) return `+420${digits.slice(5)}`;
  const withPlus = digits.startsWith("+") ? digits : `+${digits}`;
  return withPlus.replace(/^\+0+/, "+") || "+";
}

/**
 * E.164 pro příchozí zprávu. Je shovívavější než odchozí varianta: číslo
 * přišlo od operátora, takže se z něj nedá nic „opravit“, jen sjednotit tvar.
 */
export function normalizeE164Prichozi(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.length === 9 && /^[5-9]/.test(digits)) return `+420${digits}`;
  if (digits.length === 10 && digits.startsWith("0") && /^0[679]/.test(digits)) return `+420${digits.slice(1)}`;
  if (digits.startsWith("420") && digits.length === 12) return `+${digits}`;
  return `+${digits}`;
}

/**
 * Sedí telefon ze zakázky na číslo, ze kterého přišla zpráva?
 *
 * Porovnává se i na posledních devět číslic: zakázka může mít číslo zapsané
 * jako „777 123 456“, „+420777123456“ i „00420777123456“ a zákazník o to
 * nezavinil. Devět číslic je celé české číslo, takže se tím nespojí dva
 * různí lidé; kratší shoda by ano.
 */
export function telefonSediZakazce(zakazka: string | null, odesilatelNorm: string): boolean {
  if (!zakazka?.trim()) return false;
  const odesilatelCislice = odesilatelNorm.replace(/\D/g, "");
  const tp = normalizeE164Prichozi(zakazka);
  const td = tp.replace(/\D/g, "");
  if (tp === odesilatelNorm || td === odesilatelCislice) return true;
  if (
    odesilatelCislice.length >= 9 && td.length >= 9 &&
    (td.endsWith(odesilatelCislice.slice(-9)) || odesilatelCislice.endsWith(td.slice(-9)))
  ) {
    return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Balíček SMS
// ---------------------------------------------------------------------------

/**
 * Nejmenší tvar klienta Supabase, jaký tyhle funkce potřebují.
 *
 * Není to typ z `@supabase/supabase-js` schválně: ten se sem tahá z esm.sh a
 * v testu by nešel nahradit. Takhle se do funkce dá poslat i pár řádků
 * z testu a projde se **stejná** cesta, jakou jde ostrý provoz.
 */
export interface SmsDotaz extends PromiseLike<{ data: unknown; error?: unknown }> {
  select(sloupce: string): SmsDotaz;
  eq(sloupec: string, hodnota: unknown): SmsDotaz;
  in(sloupec: string, hodnoty: readonly unknown[]): SmsDotaz;
  is(sloupec: string, hodnota: unknown): SmsDotaz;
  not(sloupec: string, operator: string, hodnota: unknown): SmsDotaz;
  gte(sloupec: string, hodnota: unknown): SmsDotaz;
  order(sloupec: string, volby: { ascending: boolean }): SmsDotaz;
  limit(kolik: number): SmsDotaz;
  range(od: number, do_: number): SmsDotaz;
  maybeSingle(): PromiseLike<{ data: unknown; error?: unknown }>;
}

export interface SmsKlient {
  from(tabulka: string): SmsDotaz;
}

export type StavBalicku = {
  /** Strop na měsíc; `null` = bez omezení (jen z ruční správy nároků). */
  limit: number | null;
  /** Kolik segmentů už servis tenhle měsíc odeslal. */
  spotrebovano: number;
  /** Kolik jich chce spotřebovat teď. */
  potreba: number;
  prekroceno: boolean;
  /** Hláška pro uživatele, když je balíček vyčerpaný. */
  zprava: string | null;
  /** Balíček se nepodařilo spočítat (chyba dotazu) – volající nesmí odeslat. */
  chyba?: string;
};

export function zpravaOVycerpani(spotrebovano: number, limit: number): string {
  return `Balíček SMS je vyčerpaný (${spotrebovano} z ${limit} za tento měsíc). Další zprávy půjdou odeslat po přechodu na vyšší tarif nebo od příštího měsíce.`;
}

/**
 * Vejde se zpráva ještě do měsíčního balíčku?
 *
 * `quota` u nároku je strop, ne přesah: co je nad, se **neodešle**. Zákazník
 * tak nemůže dostat účet, se kterým nepočítal, a my nemusíme nic doúčtovávat.
 *
 * `quota: null` znamená bez omezení. Takový nárok smí vzniknout jen ruční
 * správou (entitlements-manage); webhook plateb píše vždycky číslo – hlídá to
 * billingWebhook.test.ts, protože jinak by šlo koupit balíček za sto zpráv a
 * odeslat jich sto tisíc.
 */
export async function zkontrolujBalicek(
  svc: SmsKlient,
  serviceId: string,
  potreba: number,
  ted: Date = new Date(),
): Promise<StavBalicku> {
  const { data: narok, error: chybaNaroku } = await svc
    .from("service_entitlements")
    .select("quota")
    .eq("service_id", serviceId)
    .eq("module", "sms")
    .maybeSingle();
  /*
   * Selhání se hlásí, nepolyká. Dřív z chyby dotazu vyšel `limit = null`,
   * tedy „bez omezení“, a z chyby druhého dotazu `spotrebovano = 0`:
   * rozbité počítadlo tím pádem znamenalo odesílání bez stropu – přesně
   * naopak, než má strop dělat.
   */
  if (chybaNaroku) {
    return { limit: null, spotrebovano: 0, potreba, prekroceno: true, zprava: null, chyba: String((chybaNaroku as { message?: string }).message ?? chybaNaroku) };
  }
  const quota = (narok as { quota?: unknown } | null)?.quota;
  const limit = typeof quota === "number" ? quota : null;
  if (limit === null) {
    return { limit: null, spotrebovano: 0, potreba, prekroceno: false, zprava: null };
  }

  /*
   * Odeslané zprávy se čtou po stránkách. PostgREST vrací nejvýš 1000 řádků
   * a bez chyby – servis, který za měsíc pošle víc, by se podpočítal a strop
   * by pro něj přestal platit.
   */
  let spotrebovano = 0;
  const VELIKOST = 1000;
  for (let od = 0; ; od += VELIKOST) {
    const { data, error } = await svc
      .from("sms_messages")
      .select("body, conversation_id, sms_conversations!inner(service_id)")
      .eq("direction", "outbound")
      .eq("sms_conversations.service_id", serviceId)
      .gte("sent_at", zacatekMesice(ted))
      .order("sent_at", { ascending: true })
      .range(od, od + VELIKOST - 1);
    if (error) {
      return { limit, spotrebovano, potreba, prekroceno: true, zprava: null, chyba: String((error as { message?: string }).message ?? error) };
    }
    const davka = (data as Array<{ body?: string | null }> | null) ?? [];
    for (const m of davka) spotrebovano += segmentu(m.body ?? "");
    if (davka.length < VELIKOST) break;
  }

  const prekroceno = spotrebovano + potreba > limit;
  return {
    limit,
    spotrebovano,
    potreba,
    prekroceno,
    zprava: prekroceno ? zpravaOVycerpani(spotrebovano, limit) : null,
  };
}

// ---------------------------------------------------------------------------
// Rezervace kvóty a odeslání (sms_rezervuj / sms_rezervace_dokonci)
// ---------------------------------------------------------------------------

/**
 * Segmenty zpráv odeslaných tento měsíc BEZ rezervace kvóty – tedy starším
 * kódem před zavedením rezervací. Zprávy s rezervací se počítají v databázi
 * (sms_rezervace), tady by se započítaly dvakrát.
 *
 * Při chybě vrací `chyba` – volající nesmí odeslat (fail closed).
 */
export async function spoctiZakladSms(
  svc: SmsKlient,
  serviceId: string,
  ted: Date = new Date(),
): Promise<{ segmenty: number; chyba?: string }> {
  let segmenty = 0;
  const VELIKOST = 1000;
  for (let od = 0; ; od += VELIKOST) {
    const { data, error } = await svc
      .from("sms_messages")
      .select("body, conversation_id, sms_conversations!inner(service_id)")
      .eq("direction", "outbound")
      .eq("sms_conversations.service_id", serviceId)
      .is("sms_rezervace_id", null)
      .gte("sent_at", zacatekMesice(ted))
      .order("sent_at", { ascending: true })
      .range(od, od + VELIKOST - 1);
    if (error) return { segmenty, chyba: String((error as { message?: string }).message ?? error) };
    const davka = (data as Array<{ body?: string | null }> | null) ?? [];
    for (const m of davka) segmenty += segmentu(m.body ?? "");
    if (davka.length < VELIKOST) break;
  }
  return { segmenty };
}

// deno-lint-ignore no-explicit-any
export type SmsRpc = { rpc: (...args: any[]) => any };

/**
 * Předvolby, na které smí jít SMS (bezpečnostní audit 8. 12. 2026, nález S7).
 * Dřív šla SMS na jakékoli mezinárodní číslo – i do drahých destinací, které
 * se zneužívají k „SMS pumping“. Výchozí jsou Česko a Slovensko; jiné země
 * zapne majitel aplikace v nastavení (limity_prijemcu, sms_predvolby_servis).
 */
export const VYCHOZI_PREDVOLBY = ["+420", "+421"] as const;

export function povolenaPredvolba(cisloE164: string, predvolby: readonly string[]): boolean {
  if (!/^\+[1-9][0-9]{6,14}$/.test(cisloE164)) return false;
  return predvolby.some((p) => /^\+[1-9][0-9]{0,3}$/.test(p) && cisloE164.startsWith(p));
}

/** Povolené předvolby servisu. Když se nedají načíst, platí výchozí (CZ, SK) – nikdy „všechno“. */
export async function predvolbySms(svc: SmsRpc, serviceId: string): Promise<readonly string[]> {
  try {
    const { data, error } = await svc.rpc("sms_predvolby", { p_service_id: serviceId });
    if (error || !Array.isArray(data) || data.length === 0) {
      if (error) console.error("[sms] předvolby se nepodařilo načíst, platí výchozí:", String(error.message ?? error));
      return VYCHOZI_PREDVOLBY;
    }
    return (data as unknown[]).filter((p): p is string => typeof p === "string");
  } catch (e) {
    console.error("[sms] předvolby se nepodařilo načíst, platí výchozí:", e);
    return VYCHOZI_PREDVOLBY;
  }
}

export function hlaskaPredvolby(predvolby: readonly string[]): string {
  return `SMS lze posílat jen na čísla s předvolbou ${predvolby.join(", ")}. Jiné země zapne na požádání podpora jobi.`;
}

export type Rezervace =
  | { vysledek: "rezervovano"; id: string; spotrebovano?: number; limit?: number | null }
  | { vysledek: "uz_odeslano"; id: string; twilio_sid?: string | null }
  | { vysledek: "probiha" | "nejiste"; id: string }
  | { vysledek: "vycerpano"; spotrebovano: number; limit: number; zprava: string }
  | { vysledek: "bez_naroku" }
  /** Pojistka platformy (vypínač nebo strop) – SMS se neodešle, zapsáno v pojistky_udalosti. */
  | { vysledek: "pojistka"; duvod: string; zprava: string }
  | { vysledek: "chyba"; chyba: string };

/**
 * Hláška pro obsluhu, když SMS zastaví pojistka platformy (migrace
 * 20261229100000). Nic neprozrazuje o ostatních servisech ani o stropech.
 */
export function zpravaPojistky(duvod: string): string {
  if (duvod === "vypnuto") return "Odesílání SMS je v jobi dočasně pozastavené. Zkuste to prosím později.";
  if (duvod === "strop_minuta_servis" || duvod === "strop_minuta_platforma") return "Odesíláte příliš mnoho SMS najednou. Zkuste to prosím za minutu.";
  if (duvod === "strop_den_servis") return "Servis dnes dosáhl denního limitu SMS. Další půjdou odeslat zítra, nebo se ozvěte podpoře jobi.";
  return "Odesílání SMS je teď omezené. Zkuste to prosím později.";
}

/**
 * Zarezervuje segmenty pod zámkem servisu. Souběžná odeslání tak nepřetáhnou
 * strop a opakovaný požadavek se stejným `klic` zprávu neodešle dvakrát.
 */
export async function rezervujSms(
  svc: SmsKlient & SmsRpc,
  serviceId: string,
  segmenty: number,
  klic: string,
  zdroj: "chat" | "automatizace",
  ted: Date = new Date(),
  /** Zpráva jde z vlastního čísla (iPhone) – do balíčku se nepočítá. Nevyplněné = podle hlavního čísla servisu. */
  vlastni?: boolean,
): Promise<Rezervace> {
  const zaklad = await spoctiZakladSms(svc, serviceId, ted);
  if (zaklad.chyba) return { vysledek: "chyba", chyba: zaklad.chyba };
  const { data, error } = await svc.rpc("sms_rezervuj", {
    p_service_id: serviceId,
    p_segmenty: segmenty,
    p_klic: klic,
    p_zaklad: zaklad.segmenty,
    p_zdroj: zdroj,
    ...(vlastni === undefined ? {} : { p_vlastni: vlastni }),
  });
  if (error) return { vysledek: "chyba", chyba: String(error.message ?? error) };
  const r = (data ?? {}) as Record<string, unknown>;
  if (r.vysledek === "pojistka") {
    const duvod = typeof r.duvod === "string" ? r.duvod : "vypnuto";
    return { vysledek: "pojistka", duvod, zprava: zpravaPojistky(duvod) };
  }
  if (r.vysledek === "vycerpano") {
    const spotrebovano = Number(r.spotrebovano ?? 0);
    const limit = Number(r.limit ?? 0);
    return { vysledek: "vycerpano", spotrebovano, limit, zprava: zpravaOVycerpani(spotrebovano, limit) };
  }
  if (typeof r.vysledek !== "string") return { vysledek: "chyba", chyba: "Neočekávaná odpověď rezervace SMS." };
  return r as unknown as Rezervace;
}

/** Dokončení rezervace. Chyba se jen zaloguje: nedokončená rezervace zůstává započítaná (bezpečná strana). */
export async function dokonciRezervaciSms(
  svc: SmsRpc,
  id: string,
  stav: "odeslano" | "nejiste" | "uvolneno",
  twilioSid: string | null = null,
  chyba: string | null = null,
): Promise<void> {
  try {
    const { error } = await svc.rpc("sms_rezervace_dokonci", { p_id: id, p_stav: stav, p_twilio_sid: twilioSid, p_chyba: chyba });
    if (error) console.error("[sms] dokončení rezervace:", id, stav, error.message ?? error);
  } catch (e) {
    console.error("[sms] dokončení rezervace:", id, stav, e);
  }
}

export const TWILIO_BASE = "https://api.twilio.com/2010-04-01";
/** Jak dlouho se čeká na Twilio. Potom je stav zprávy nejistý. */
export const TWILIO_TIMEOUT_MS = 15_000;

export type VysledekTwilia =
  /** Twilio zprávu přijal. */
  | { vysledek: "odeslano"; sid: string | null; status: string | null }
  /** Twilio zprávu jistě odmítl (4xx) – kvóta se uvolní. */
  | { vysledek: "odmitnuto"; httpStatus: number; code: unknown; zprava: string; data: Record<string, unknown> }
  /** Nevíme (timeout, výpadek sítě, 5xx) – zpráva mohla odejít; neopakovat, kvóta zůstává. */
  | { vysledek: "nejiste"; chyba: string };

/**
 * Odeslání přes Twilio. `statusCallback` (URL funkce `sms-status`, viz
 * `urlDorucenek` v smsDorucenky.ts) zapne doručenky: Twilio pak hlásí
 * sent / delivered / undelivered / failed. Bez něj zůstane stav `queued`.
 */
export async function odesliPresTwilio(
  p: { accountSid: string; authToken: string; from: string; to: string; body: string; statusCallback?: string | null; timeoutMs?: number },
  f: typeof fetch = fetch,
): Promise<VysledekTwilia> {
  let res: Response;
  try {
    res = await f(`${TWILIO_BASE}/Accounts/${p.accountSid}/Messages.json`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${btoa(`${p.accountSid}:${p.authToken}`)}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        From: p.from,
        To: p.to,
        Body: p.body,
        ...(p.statusCallback ? { StatusCallback: p.statusCallback } : {}),
      }).toString(),
      signal: AbortSignal.timeout(p.timeoutMs ?? TWILIO_TIMEOUT_MS),
    });
  } catch (e) {
    return { vysledek: "nejiste", chyba: `Twilio neodpověděl: ${e instanceof Error ? e.message : String(e)}` };
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (res.ok) {
    return { vysledek: "odeslano", sid: typeof data.sid === "string" ? data.sid : null, status: typeof data.status === "string" ? data.status : null };
  }
  const zprava = String(data.message ?? data.more_info ?? res.statusText ?? "neznámá chyba");
  // 408 = vypršení na straně Twilia: zpráva mohla být přijata.
  if (res.status >= 400 && res.status < 500 && res.status !== 408) {
    return { vysledek: "odmitnuto", httpStatus: res.status, code: data.code, zprava, data };
  }
  return { vysledek: "nejiste", chyba: `Twilio HTTP ${res.status}: ${zprava}` };
}

// ---------------------------------------------------------------------------
// Sdílené číslo: vazba (číslo Jobi, telefon zákazníka) → servis
// ---------------------------------------------------------------------------
//
// Jedno Twilio číslo obsluhuje víc servisů. Komu patří odpověď zákazníka,
// určuje JEN vazba v DB (sms_vazby), která vzniká první odchozí zprávou
// servisu. Příchozí zprávy směruje sms_prijmi() v DB; bez vazby se zpráva
// zadrží (Owner → SMS), nikdy se neodhaduje podle zákazníků či zakázek.
// Pravidla a testy: jobi-interni:docs/SMS_SDILENA_CISLA.md, supabase/tests/sms_smerovani.sql.

/** Hláška při kolizi – nesmí prozradit nic o jiném servisu ani zákazníkovi. */
/** Kdo zprávu fyzicky posílá: Twilio (číslo Jobi), nebo spárovaný iPhone servisu. */
export type DruhCisla = "twilio" | "iphone";

export type CisloOdeslani = { cislo: string; druh: DruhCisla };

/**
 * Ze kterého čísla zpráva odejde: v chatu z toho, na které zákazník psal, jinak
 * z telefonu pobočky zakázky, jinak z hlavního čísla. Rozhoduje databáze
 * (sms_cislo_pro_odeslani). null = servis SMS nemá; „chyba“ = neposílat.
 */
export async function cisloProOdeslani(
  svc: SmsRpc, serviceId: string, p: { telefon: string; ticketId?: string | null; odpoved?: boolean },
): Promise<CisloOdeslani | null | "chyba"> {
  try {
    const { data, error } = await svc.rpc("sms_cislo_pro_odeslani", {
      p_service: serviceId, p_telefon: p.telefon, p_ticket: p.ticketId ?? null, p_odpoved: p.odpoved === true,
    });
    if (error) { console.error("[sms] výběr čísla:", serviceId, error); return "chyba"; }
    const d = data as { cislo?: string; druh?: string } | null;
    return d?.cislo ? { cislo: d.cislo, druh: d.druh === "iphone" ? "iphone" : "twilio" } : null;
  } catch (e) {
    console.error("[sms] výběr čísla:", serviceId, e);
    return "chyba";
  }
}

export const HLASKA_IPHONE_NESPAROVANY = "Telefon pro SMS není spárovaný. Spárujte ho znovu v Nastavení → SMS.";

/**
 * Odešle zprávu podle druhu čísla servisu. U vlastního čísla ji jen zařadí do
 * fronty pro iPhone (sms_brana_zarad) a vrátí stav „accepted“; skutečné odeslání
 * nahlásí telefon a stav v chatu se posune sám (sms_dorucenka).
 *
 * Zařazení je idempotentní podle rezervace. Když databáze neodpoví, je výsledek
 * nejistý (zpráva ve frontě být může) – nikdy se nepřepne na Twilio, zákazník by
 * dostal zprávu dvakrát a z cizího čísla.
 */
export async function odesliSms(
  svc: SmsRpc,
  druh: DruhCisla | string | null | undefined,
  p: { serviceId: string; rezervaceId: string; accountSid?: string; authToken?: string; from: string; to: string; body: string; statusCallback?: string | null },
  f: typeof fetch = fetch,
): Promise<VysledekTwilia> {
  if (druh !== "iphone") {
    if (!p.accountSid || !p.authToken) return { vysledek: "odmitnuto", httpStatus: 503, code: undefined, zprava: "Chybí přístup k Twiliu.", data: {} };
    return odesliPresTwilio({ accountSid: p.accountSid, authToken: p.authToken, from: p.from, to: p.to, body: p.body, statusCallback: p.statusCallback }, f);
  }
  try {
    const { data, error } = await svc.rpc("sms_brana_zarad", {
      p_service_id: p.serviceId, p_cislo: p.from, p_telefon: p.to, p_text: p.body, p_rezervace: p.rezervaceId,
    });
    const d = data as { stav?: string; sid?: string } | null;
    if (error || !d) return { vysledek: "nejiste", chyba: "Frontu pro iPhone se nepodařilo potvrdit." };
    if (d.stav === "ok" && d.sid) return { vysledek: "odeslano", sid: d.sid, status: "accepted" };
    return { vysledek: "odmitnuto", httpStatus: 409, code: "iphone_nesparovany", zprava: HLASKA_IPHONE_NESPAROVANY, data: {} };
  } catch (e) {
    return { vysledek: "nejiste", chyba: `Frontu pro iPhone se nepodařilo potvrdit: ${e instanceof Error ? e.message : String(e)}` };
  }
}

export const HLASKA_KOLIZE =
  "Tomuto zákazníkovi teď nejde poslat SMS ze sdíleného čísla jobi. Ozvěte se prosím podpoře jobi, problém vyřešíme.";
export const HLASKA_ODHLASENO =
  "Zákazník si odhlásil SMS z čísla jobi (odpověděl STOP). Znovu je dostane, až sám pošle START.";

export type VazbaOdeslani =
  | { stav: "ok"; nova: boolean }
  | { stav: "kolize" | "odhlaseno" | "nezname_cislo" | "chyba" };

/** Smí servis psát na telefon z čísla? Vytvoří vazbu, pokud ještě není. Chyba = neposílat. */
export async function vazbaProOdeslani(svc: SmsRpc, serviceId: string, cislo: string, telefon: string): Promise<VazbaOdeslani> {
  try {
    const { data, error } = await svc.rpc("sms_vazba_pro_odeslani", { p_service: serviceId, p_cislo: cislo, p_telefon: telefon });
    if (error || !data || typeof data !== "object") {
      console.error("[sms] vazba pro odeslání:", serviceId, error);
      return { stav: "chyba" };
    }
    const d = data as { stav?: string; nova?: boolean };
    if (d.stav === "ok") return { stav: "ok", nova: d.nova === true };
    if (d.stav === "kolize" || d.stav === "odhlaseno" || d.stav === "nezname_cislo") return { stav: d.stav };
    return { stav: "chyba" };
  } catch (e) {
    console.error("[sms] vazba pro odeslání:", serviceId, e);
    return { stav: "chyba" };
  }
}

/** Odpověď klientovi, když vazba odeslání nepustí (null = smí se poslat). */
export function odmitnutiVazbou(v: VazbaOdeslani): { status: number; error: string; code: string } | null {
  switch (v.stav) {
    case "ok": return null;
    case "kolize": return { status: 409, error: HLASKA_KOLIZE, code: "kolize_cisla" };
    case "odhlaseno": return { status: 409, error: HLASKA_ODHLASENO, code: "odhlaseno" };
    case "nezname_cislo": return { status: 503, error: "SMS číslo servisu není v poolu jobi. Ozvěte se prosím podpoře jobi.", code: "nezname_cislo" };
    default: return { status: 503, error: "Zprávu teď nejde odeslat. Zkuste to prosím za chvíli.", code: "chyba" };
  }
}

/** Twilio chyba 21610: příjemce poslal STOP (blokuje Twilio). */
export function jeOdhlaseniTwilio(code: unknown): boolean {
  return code === 21610 || code === "21610";
}

/**
 * Twilio zprávu JISTĚ odmítl. Nová vazba, ze které nic neodešlo, se zruší,
 * aby telefon nezůstal zablokovaný pro ostatní servisy; 21610 se zapíše
 * jako odhlášení. Při nejistém výsledku se nevolá – zpráva mohla odejít.
 */
export async function poOdmitnutiTwilia(
  svc: SmsRpc, serviceId: string, cislo: string, telefon: string, vazba: VazbaOdeslani, code: unknown,
): Promise<void> {
  try {
    if (jeOdhlaseniTwilio(code)) {
      await svc.rpc("sms_zaznamenej_odhlaseni", { p_cislo: cislo, p_telefon: telefon });
    }
    if (vazba.stav === "ok" && vazba.nova) {
      await svc.rpc("sms_vazba_zrus_novou", { p_service: serviceId, p_cislo: cislo, p_telefon: telefon });
    }
  } catch (e) {
    console.error("[sms] úklid vazby po odmítnutí:", serviceId, e);
  }
}
