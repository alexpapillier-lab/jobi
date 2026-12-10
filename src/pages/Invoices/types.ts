import type { Database } from "../../types/supabase";
import type { InvoiceLineItem } from "../../lib/invoiceMath";

export type Invoice = Database["public"]["Tables"]["invoices"]["Row"];
export type InvoiceItem = Database["public"]["Tables"]["invoice_items"]["Row"];
export type InvoiceEvent = Database["public"]["Tables"]["invoice_events"]["Row"];

export type InvoiceStatus = "draft" | "issued" | "sent" | "paid" | "overdue" | "cancelled";

/** Druh dokladu – sloupec invoices.kind. */
export type InvoiceKind = "invoice" | "proforma" | "credit_note";

export const KIND_LABELS: Record<InvoiceKind, string> = {
  invoice: "Faktura",
  proforma: "Zálohová faktura",
  credit_note: "Dobropis",
};

/** Druh ve 4. pádě – „zasíláme fakturu / zálohovou fakturu / dobropis“. */
export const KIND_ACCUSATIVE: Record<InvoiceKind, string> = {
  invoice: "fakturu",
  proforma: "zálohovou fakturu",
  credit_note: "dobropis",
};

/** Předpona číselné řady; řady drží next_invoice_number() zvlášť pro každou předponu. */
export const KIND_PREFIX: Record<InvoiceKind, string> = {
  invoice: "FV",
  proforma: "ZF",
  credit_note: "DB",
};

/**
 * Úvodní číslice variabilního symbolu podle druhu dokladu.
 *
 * Číselné řady běží zvlášť pro každý druh, takže FV2026-0001 a ZF2026-0001
 * mají stejné číslice. Variabilní symbol se odvozuje právě z číslic, takže
 * by na výpisu z účtu byly dvě platby k nerozeznání a banka je nespárovala.
 * Číslice vpředu je rozliší a čísla dokladů přitom zůstanou taková, jaká
 * je zákazníci znají.
 */
export const KIND_VS_PREFIX: Record<InvoiceKind, string> = {
  invoice: "1",
  proforma: "2",
  credit_note: "3",
};

export const KIND_COLORS: Record<InvoiceKind, { bg: string; fg: string }> = {
  invoice: { bg: "var(--panel-2)", fg: "var(--muted)" },
  proforma: { bg: "rgba(245,158,11,0.15)", fg: "#b45309" },
  credit_note: { bg: "rgba(236,72,153,0.15)", fg: "#be185d" },
};

/** Druh dokladu; starší řádky bez sloupce se berou jako faktura. */
export function asKind(inv: Pick<Partial<Invoice>, "kind"> | null | undefined): InvoiceKind {
  const k = inv?.kind;
  return (k && k in KIND_LABELS ? k : "invoice") as InvoiceKind;
}

/** „Faktura FV2026-1 vystavena“ / „Dobropis DB2026-1 vystaven“. */
export function vystavenoText(kind: InvoiceKind, number: string): string {
  return `${KIND_LABELS[kind]} ${number} ${kind === "credit_note" ? "vystaven" : "vystavena"}`;
}

/** Řádek položky v editoru – u existující faktury nese i id z databáze. */
export type EditorLineItem = InvoiceLineItem & { id?: string };

/**
 * Filtr seznamu podle stavu. „unpaid“ (K úhradě) jsou vystavené, odeslané
 * i po splatnosti doklady kromě dobropisů – stejná hromádka, jakou ukazuje
 * dlaždice nahoře; „overdue“ je její část po splatnosti.
 */
export type ListFilter = "all" | "unpaid" | "overdue" | "paid" | "draft" | "cancelled";

/** Filtr druhu dokladu v seznamu. */
export type KindFilter = "all" | InvoiceKind;

export const STATUS_LABELS: Record<InvoiceStatus, string> = {
  draft: "Koncept",
  issued: "Vystaveno",
  sent: "Odesláno",
  paid: "Zaplaceno",
  overdue: "Po splatnosti",
  cancelled: "Stornováno",
};

export const STATUS_COLORS: Record<InvoiceStatus, { bg: string; fg: string }> = {
  draft: { bg: "rgba(107,114,128,0.15)", fg: "var(--muted)" },
  issued: { bg: "rgba(37,99,235,0.15)", fg: "#2563eb" },
  sent: { bg: "rgba(139,92,246,0.15)", fg: "#8b5cf6" },
  paid: { bg: "var(--success-soft)", fg: "var(--success-text)" },
  overdue: { bg: "var(--danger-soft)", fg: "var(--danger-text)" },
  cancelled: { bg: "var(--panel-2)", fg: "var(--muted)" },
};

/** Stavy, ve kterých faktura čeká na zaplacení. */
export const UNPAID_STATUSES: InvoiceStatus[] = ["issued", "sent", "overdue"];

export function asStatus(s: string): InvoiceStatus {
  return (s in STATUS_LABELS ? s : "draft") as InvoiceStatus;
}

export function matchesFilter(inv: Pick<Invoice, "status" | "kind">, filter: ListFilter): boolean {
  if (filter === "all") return true;
  const dobropis = asKind(inv) === "credit_note";
  if (filter === "unpaid") return !dobropis && (inv.status === "issued" || inv.status === "sent" || inv.status === "overdue");
  if (filter === "overdue") return !dobropis && inv.status === "overdue";
  return inv.status === filter;
}

export function matchesKind(inv: Invoice, filter: KindFilter): boolean {
  return filter === "all" || asKind(inv) === filter;
}

/** Dnešní datum jako YYYY-MM-DD (lokální čas). */
export function todayIso(): string {
  const d = new Date();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

export function addDaysIso(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(y, (m || 1) - 1, (d || 1) + days);
  const mm = String(dt.getMonth() + 1).padStart(2, "0");
  const dd = String(dt.getDate()).padStart(2, "0");
  return `${dt.getFullYear()}-${mm}-${dd}`;
}

/** Počet dní po splatnosti; 0, když faktura ještě není po splatnosti. */
export function daysOverdue(dueDate: string | null | undefined, today = todayIso()): number {
  if (!dueDate) return 0;
  const parse = (iso: string) => {
    const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
    return Date.UTC(y, (m || 1) - 1, d || 1);
  };
  const diff = Math.floor((parse(today) - parse(dueDate)) / 86400000);
  return diff > 0 ? diff : 0;
}

export type ZpusobPlatby = "cash" | "card" | "transfer" | "other";
export const ZPUSOB_PLATBY_LABELS: Record<ZpusobPlatby, string> = { cash: "Hotově", card: "Kartou", transfer: "Převodem", other: "Jinak" };
export function asZpusobPlatby(v: unknown): ZpusobPlatby | null {
  return v === "cash" || v === "card" || v === "transfer" || v === "other" ? v : null;
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("cs-CZ");
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("cs-CZ", { day: "numeric", month: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** „1 faktura“, „3 faktury“, „12 faktur“. */
export function pluralFaktury(n: number): string {
  if (n === 1) return "1 faktura";
  if (n >= 2 && n <= 4) return `${n} faktury`;
  return `${n} faktur`;
}

/** „o 1 den“, „o 3 dny“, „o 12 dní“. */
export function pluralDny(n: number): string {
  if (n === 1) return "1 den";
  if (n >= 2 && n <= 4) return `${n} dny`;
  return `${n} dní`;
}
