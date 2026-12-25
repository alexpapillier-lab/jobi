/**
 * Sekce „Zákazníci – SMS“ v chatu týmu. Data jsou z `sms_prehled`
 * (src/lib/smsPrehled.ts) – tady je jen rozdělení a řazení pro seznam.
 * Viditelnost hlídá databáze (RLS: člen servisu, zakázka a její pobočka).
 */
import type { SmsPrehledRadek } from "./smsPrehled";
import { tr } from "../i18n/preklad";

export type SkupinySms = {
  /** Konverzace s nepřečtenou odpovědí zákazníka – nahoře. */
  nove: SmsPrehledRadek[];
  /** Ostatní podle poslední zprávy. */
  ostatni: SmsPrehledRadek[];
};

const cas = (r: SmsPrehledRadek): number => {
  const t = Date.parse(r.posledni_at ?? r.updated_at ?? "");
  return Number.isNaN(t) ? 0 : t;
};

/** Nové odpovědi nahoře, pak ostatní; v obou skupinách od nejnovější zprávy. */
export function rozdelSmsProChat(radky: SmsPrehledRadek[]): SkupinySms {
  const serazene = [...radky].sort((a, b) => cas(b) - cas(a));
  return {
    nove: serazene.filter((r) => r.neprectene > 0),
    ostatni: serazene.filter((r) => !(r.neprectene > 0)),
  };
}

/** Druhý řádek položky: „#SN26000123 · iPhone 13“ (bez zakázky „Bez zakázky“). */
export function popisZakazkySms(r: Pick<SmsPrehledRadek, "ticket_id" | "ticket_code" | "ticket_zarizeni">): string {
  if (!r.ticket_id) return tr("Bez zakázky");
  return [r.ticket_code ? `#${r.ticket_code.replace(/^#/, "")}` : tr("Zakázka"), r.ticket_zarizeni].filter(Boolean).join(" · ");
}

/** Otevře zakázku v Zakázkách – stejná cesta jako zmínka v chatu. */
export function otevriZakazkuZeSms(ticketId: string): void {
  window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "orders", openTicketId: ticketId } }));
}
