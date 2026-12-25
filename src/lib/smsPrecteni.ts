/**
 * Přečtení SMS konverzace a přepočet všech odznaků nepřečtených zpráv.
 *
 * Odznaky jsou na čtyřech místech (menu, řádek v seznamu zakázek, hlavička
 * detailu, seznam SMS chatů) a každý si počet čte sám z `sms_messages`.
 * Dřív se o přečtení dozvěděly jen některé: seznam SMS chatů vůbec, menu jen
 * přes realtime UPDATE (který při výpadku spojení nepřijde). A zpráva, která
 * přišla do právě otevřeného chatu, se už neoznačila vůbec – „1“ pak svítila,
 * přestože ji obsluha měla před očima.
 *
 * Proto jedno místo: `oznacKonverzaciPrectenou` zapíše `read_at` JEN u
 * příchozích nepřečtených zpráv JEDNÉ konverzace a ohlásí to událostí v okně.
 * Každý odznak na ni zareaguje novým dotazem do DB, takže sedí okamžitě,
 * po obnovení stránky i po novém přihlášení (stav je v databázi, ne v paměti).
 */

/** Událost v okně po označení konverzace jako přečtené. */
export const UDALOST_SMS_PRECTENO = "jobi:sms-precteno";

export type SmsPrectenoDetail = { conversationId: string; pocet: number };

/** Minimum klienta Supabase, které funkce potřebuje (v testu se dá nahradit). */
export interface KlientPrecteni {
  from(tabulka: "sms_messages"): {
    update(hodnoty: { read_at: string }): {
      eq(sloupec: "conversation_id", hodnota: string): {
        eq(sloupec: "direction", hodnota: "inbound"): {
          is(sloupec: "read_at", hodnota: null): {
            select(sloupce: "id"): PromiseLike<{ data: { id: string }[] | null; error: unknown }>;
          };
        };
      };
    };
  };
}

export type VysledekPrecteni = { ok: true; pocet: number } | { ok: false; chyba: unknown };

/**
 * Označí příchozí nepřečtené zprávy jedné konverzace jako přečtené.
 * Jiné konverzace ani odchozí zprávy se nemění. Úspěch (i s nulou
 * označených) se ohlásí událostí, ať se odznaky srovnají s databází.
 */
export async function oznacKonverzaciPrectenou(
  client: KlientPrecteni,
  conversationId: string,
  ted: Date = new Date(),
): Promise<VysledekPrecteni> {
  const { data, error } = await client
    .from("sms_messages")
    .update({ read_at: ted.toISOString() })
    .eq("conversation_id", conversationId)
    .eq("direction", "inbound")
    .is("read_at", null)
    .select("id");
  if (error) return { ok: false, chyba: error };
  const pocet = data?.length ?? 0;
  ohlasPrecteni({ conversationId, pocet });
  return { ok: true, pocet };
}

export function ohlasPrecteni(detail: SmsPrectenoDetail): void {
  if (typeof window === "undefined" || typeof window.dispatchEvent !== "function") return;
  window.dispatchEvent(new CustomEvent<SmsPrectenoDetail>(UDALOST_SMS_PRECTENO, { detail }));
}

/** Přihlásí posluchače přečtení; vrací odhlášení (pro návrat z useEffect). */
export function naSmsPrecteno(posluchac: (detail: SmsPrectenoDetail) => void): () => void {
  if (typeof window === "undefined" || typeof window.addEventListener !== "function") return () => {};
  const h = (e: Event) => posluchac((e as CustomEvent<SmsPrectenoDetail>).detail);
  window.addEventListener(UDALOST_SMS_PRECTENO, h);
  return () => window.removeEventListener(UDALOST_SMS_PRECTENO, h);
}

/**
 * Má otevřený chat označit nově příchozí zprávu jako přečtenou hned?
 * Jen když je okno vidět – zpráva, která přišla do chatu na pozadí (jiná
 * záložka, minimalizovaná aplikace), přečtená není. Označí se, až se okno
 * vrátí do popředí.
 */
export function chatJeVidet(doc: { visibilityState?: string } | undefined = typeof document === "undefined" ? undefined : document): boolean {
  return !doc || doc.visibilityState !== "hidden";
}

/** Nepřečtené příchozí zprávy v seznamu (pro rozhodnutí, zda volat DB). */
export function maNeprectenePrichozi(zpravy: ReadonlyArray<{ direction: string; read_at: string | null; pending?: boolean }>): boolean {
  return zpravy.some((m) => m.direction === "inbound" && !m.read_at && !m.pending);
}

/**
 * Otevřené SMS chaty (stránka SMS, panel v zakázce, týmový chat).
 *
 * Navštívené stránky zůstávají namontované a jen se schovají. Dřív se chat
 * na schované stránce choval jako otevřený: nová zpráva od zákazníka se tiše
 * označila za přečtenou a neukázalo se upozornění ani odznak.
 */
type OtevrenyChat = { conversationId: string | null; telefon: string; videt: () => boolean };
const otevreneChaty = new Set<OtevrenyChat>();

export function registrujOtevrenyChat(chat: OtevrenyChat): () => void {
  otevreneChaty.add(chat);
  return () => { otevreneChaty.delete(chat); };
}

/** Má obsluha tuhle konverzaci právě před očima? Pak upozornění neskáče. */
export function jeKonverzaceVidet(conversationId: string, telefon: string | null): boolean {
  return [...otevreneChaty].some((c) => (c.conversationId === conversationId || (!!telefon && c.telefon === telefon)) && c.videt());
}
