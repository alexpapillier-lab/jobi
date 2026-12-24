import type { StatusMeta } from "../../state/StatusesStore";
import { hrubaCena, konecnaCena } from "../../lib/slevaZakazky";
import type { StavTerminu } from "../../lib/terminZakazky";
import { datumCasText, denMesicRok } from "../../i18n/format";
import { jazyk } from "../../i18n/jazyk";

/**
 * Formát částky na kartě zakázky – tentýž jako na dokladu.
 *
 * Karty dřív psaly částku přes `toLocaleString`, což u ceny
 * s haléři vyrobilo „1 234,5 Kč“ (jedno desetinné místo), zatímco doklad,
 * portál i e-mail říkaly „1 234,50 Kč“. Re-export drží karty na společném
 * formátovači, aby se to znovu nerozešlo.
 */
export { korunami } from "../../lib/slevaZakazky";

export type TicketCardData = {
  id: string;
  code: string;
  customerName: string;
  customerPhone?: string;
  deviceLabel: string;
  serialOrImei?: string;
  issueShort: string;
  requestedRepair?: string;
  createdAt: string;
  status: string | null;
  discountType?: "percentage" | "amount" | null;
  discountValue?: number;
  performedRepairs?: { name?: string; price?: number }[];
  expectedDoneAt?: string;
  /** Jak moc hoří termín dokončení (lib/terminZakazky); null = nic se neukazuje. */
  termin?: StavTerminu | null;
  /** Jméno přiděleného technika; jen když má servis přidělování zapnuté. */
  technik?: string | null;
  /** Pobočka přijetí, když není ta právě vybraná (nebo je vybráno „Všechny pobočky“). */
  pobocka?: string | null;
  /** Kde zakázka fyzicky je, když ne na své pobočce („Praha“, „→ Praha“); jen se zapnutými zásilkami. */
  umisteni?: string | null;
  /** Kolik dní leží mimo pobočku bez změny, když přesáhla nastavený limit. */
  umisteniVaruje?: number | null;
  /** Kolik dní je zakázka v hlídaném stavu, když přesáhla limit (Nastavení → Dlouho ve stavu); null = nic. */
  veStavuDni?: number | null;
  /** Číslo faktury, která zakázku kryje (i souhrnná); null = nevyfakturováno. */
  faktura?: string | null;
  /** Název náhradního zařízení, které má zákazník vrátit (zakázka připravená k převzetí). */
  vratitZapujcku?: string | null;
};

export type TicketCardActions = {
  onClickDetail: (id: string) => void;
  onStatusChange: (id: string, status: string) => void;
  onQuickPrint?: (ticket: TicketCardData) => void;
  canPrintExport?: boolean;
};

export type StatusHelpers = {
  statuses: StatusMeta[];
  getByKey: (k: string) => StatusMeta | undefined;
  normalizeStatus: (raw: any) => string | null;
  isFinal: (key: string) => boolean;
};

/**
 * Datum na kartě zakázky. `new Date("nesmysl")` nevyhazuje, vrací Invalid
 * Date – `try/catch` proto nikdy nezabral a na kartě se objevilo
 * „NaN.NaN.NaN". Nečitelné datum se radši vypíše, jak přišlo.
 */
export function formatCZDate(dtIso: string): string {
  const d = new Date(dtIso);
  if (Number.isNaN(d.getTime())) return dtIso;
  return jazyk() === "cs" ? `${d.getDate()}. ${d.getMonth() + 1}. ${d.getFullYear()}` : denMesicRok(d);
}

export function formatPhone(value: string): string {
  const digits = value.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("420")) {
    return `+420 ${digits.slice(3, 6)} ${digits.slice(6, 9)} ${digits.slice(9)}`;
  }
  if (digits.length === 9) {
    return `${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6)}`;
  }
  return value;
}

export function computeFinalPrice(t: TicketCardData): number {
  return konecnaCena(hrubaCena(t.performedRepairs), t.discountType, t.discountValue);
}

export type TicketComment = {
  id: string;
  ticketId: string;
  author: string;
  text: string;
  createdAt: string;
  pinned?: boolean;
  author_id?: string | null;
  author_nickname?: string | null;
  author_avatar_url?: string | null;
};

export function formatCZ(dtIso: string) {
  const d = new Date(dtIso);
  return datumCasText(d, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
