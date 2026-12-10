/**
 * Logika seznamu faktur bez Reactu: filtry, období, hledání, řazení,
 * součty po měnách a export pro účetní.
 *
 * Dlaždice nahoře a filtry pod nimi počítají ze stejných funkcí, takže číslo
 * na dlaždici je vždy stejné jako počet řádků po kliknutí na ni. (Dřív
 * dlaždice „Nezaplaceno“ zahrnovala faktury po splatnosti, ale filtr, který
 * zapnula, je vynechával.)
 */
import { asKind, asZpusobPlatby, KIND_LABELS, STATUS_LABELS, asStatus, ZPUSOB_PLATBY_LABELS, type Invoice, type InvoiceKind, type KindFilter, type ListFilter } from "./types";

// ─── Měny ────────────────────────────────────────────────────

/** Částky podle měny. Koruny a eura se nikdy nesčítají dohromady. */
export type SumyMen = { mena: string; castka: number }[];

export function sectiPoMenach(list: Pick<Invoice, "total" | "currency">[]): SumyMen {
  const m = new Map<string, number>();
  for (const i of list) {
    const mena = (i.currency || "CZK").trim().toUpperCase() || "CZK";
    m.set(mena, (m.get(mena) ?? 0) + (Number(i.total) || 0));
  }
  // Koruna první, ostatní podle abecedy – pořadí se mezi načteními nemění.
  return [...m.entries()]
    .sort(([a], [b]) => (a === "CZK" ? -1 : b === "CZK" ? 1 : a.localeCompare(b)))
    .map(([mena, castka]) => ({ mena, castka: Math.round(castka * 100) / 100 }));
}

// ─── Stav ────────────────────────────────────────────────────

/**
 * Doklad, který má zákazník zaplatit: vystavený, odeslaný nebo po splatnosti.
 * Dobropis sem nepatří – u něj peníze vracíte vy, ne zákazník.
 */
export function cekaNaUhradu(i: Pick<Invoice, "status" | "kind">): boolean {
  return asKind(i) !== "credit_note" && (i.status === "issued" || i.status === "sent" || i.status === "overdue");
}

export function poSplatnosti(i: Pick<Invoice, "status" | "kind">): boolean {
  return asKind(i) !== "credit_note" && i.status === "overdue";
}

export function odpovidaStavu(i: Pick<Invoice, "status" | "kind">, f: ListFilter): boolean {
  switch (f) {
    case "all":
      return true;
    case "unpaid":
      return cekaNaUhradu(i);
    case "overdue":
      return poSplatnosti(i);
    default:
      return i.status === f;
  }
}

// ─── Období ──────────────────────────────────────────────────

export type Obdobi = "vse" | "tento-mesic" | "minuly-mesic" | "letos" | "loni";

export const OBDOBI_LABELS: Record<Obdobi, string> = {
  vse: "Celé období",
  "tento-mesic": "Tento měsíc",
  "minuly-mesic": "Minulý měsíc",
  letos: "Letos",
  loni: "Loni",
};

/** Rozsah období jako [od, do) v ISO datech; null = bez omezení. */
export function rozsahObdobi(o: Obdobi, today: string): [string, string] | null {
  const [y, m] = today.split("-").map(Number);
  const mesic = (rok: number, mes: number) => {
    const d = new Date(rok, mes - 1, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
  };
  switch (o) {
    case "vse":
      return null;
    case "tento-mesic":
      return [mesic(y, m), mesic(y, m + 1)];
    case "minuly-mesic":
      return [mesic(y, m - 1), mesic(y, m)];
    case "letos":
      return [`${y}-01-01`, `${y + 1}-01-01`];
    case "loni":
      return [`${y - 1}-01-01`, `${y}-01-01`];
  }
}

/** Místní datum (YYYY-MM-DD) z časového razítka. */
export function mistniDatum(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * Datum, podle kterého doklad patří do období. U filtru „Zaplacené“ je to
 * den úhrady („co přišlo v prosinci“), jinak datum vystavení.
 */
export function datumProObdobi(i: Pick<Invoice, "issue_date" | "paid_at">, stav: ListFilter): string {
  if (stav === "paid" && i.paid_at) return mistniDatum(i.paid_at);
  return (i.issue_date || "").slice(0, 10);
}

export function vObdobi(datum: string, rozsah: [string, string] | null): boolean {
  if (!rozsah) return true;
  return datum >= rozsah[0] && datum < rozsah[1];
}

/**
 * Datum úhrady jako časové razítko: dnešek s aktuálním časem, jiný den
 * v poledne místního času (uzávěrka ho pak přiřadí ke správnému dni).
 */
export function paidAtZDatumu(datum: string, dnesek: string): string {
  if (datum === dnesek) return new Date().toISOString();
  return new Date(`${datum}T12:00:00`).toISOString();
}

// ─── Vrácení úhrady ──────────────────────────────────────────

type UdalostFaktury = { type: string; payload: unknown; created_at?: string | null };

function payloadUdalosti(e: UdalostFaktury): Record<string, unknown> {
  return e.payload && typeof e.payload === "object" && !Array.isArray(e.payload) ? (e.payload as Record<string, unknown>) : {};
}

/**
 * Jestli a jak jde vrátit úhradu zaplaceného dokladu.
 *
 * Úhradu zapsanou v Pokladně vrátit nejde – peníze jsou v pokladně a musí se
 * z ní vrátit stornem pohybu (to vrátí i stav faktury). Jinak by hotovost
 * v pokladně neseděla s fakturami. Pokladna to zapisuje do historie faktury
 * (`payload.pokladna`), kterou vidí každý, kdo vidí fakturu – i bez práva
 * na Pokladnu.
 *
 * Stav po vrácení: ten, ze kterého se platilo (podle historie), a když už je
 * po splatnosti, rovnou „po splatnosti“.
 */
export function vraceniUhrady(
  inv: Pick<Invoice, "status" | "kind" | "due_date" | "sent_at">,
  udalosti: UdalostFaktury[],
  today: string,
): { lze: true; novyStav: "issued" | "sent" | "overdue" } | { lze: false; duvod: string } {
  if (inv.status !== "paid") return { lze: false, duvod: "Doklad není zaplacený." };
  // Události jsou od nejnovější; rozhoduje poslední zápis úhrady.
  const uhrada = udalosti.find((e) => e.type === "status_changed" && payloadUdalosti(e).to === "paid");
  const p = uhrada ? payloadUdalosti(uhrada) : {};
  if (typeof p.pokladna === "string" && p.pokladna.trim()) {
    return { lze: false, duvod: `Úhrada je zapsaná v Pokladně „${p.pokladna.trim()}“. Vraťte ji stornem pohybu v Pokladně, aby seděla hotovost – faktura se tím vrátí sama.` };
  }
  const predtim = p.from === "sent" || p.from === "issued" || p.from === "overdue" ? p.from : inv.sent_at ? "sent" : "issued";
  const poSplatnosti = asKind(inv) !== "credit_note" && !!inv.due_date && inv.due_date.slice(0, 10) < today;
  if (poSplatnosti) return { lze: true, novyStav: "overdue" };
  return { lze: true, novyStav: predtim === "overdue" ? (inv.sent_at ? "sent" : "issued") : predtim };
}

// ─── Hledání ─────────────────────────────────────────────────

const bezDiakritiky = (v: string) => v.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Hledá v čísle, odběrateli, IČO, VS a částce (bez ohledu na mezery a diakritiku). */
export function odpovidaHledani(i: Invoice, dotaz: string): boolean {
  const q = bezDiakritiky(dotaz.trim());
  if (!q) return true;
  const text = [i.number, i.customer_name, i.customer_ico, i.variable_symbol].map((v) => bezDiakritiky(v || ""));
  if (text.some((t) => t.includes(q))) return true;
  // Částka: „8 470“, „8470“, „8470,00“ najde fakturu na 8 470 Kč.
  if (/^[\d\s.,]+$/.test(q)) {
    const cislo = Number(q.replace(/\s/g, "").replace(",", "."));
    if (Number.isFinite(cislo) && cislo > 0) {
      const total = Math.abs(Number(i.total) || 0);
      if (Math.abs(total - cislo) < 0.005 || String(Math.round(total)).startsWith(String(Math.round(cislo)))) return true;
    }
  }
  return false;
}

// ─── Firma ───────────────────────────────────────────────────

/** „all“ = všechny firmy, „hlavni“ = doklady bez firmy (hlavní IČO), jinak id firmy. */
export type FirmaFilter = string;

export function odpovidaFirme(i: Pick<Invoice, "firma_id">, f: FirmaFilter): boolean {
  if (f === "all") return true;
  if (f === "hlavni") return !i.firma_id;
  return i.firma_id === f;
}

// ─── Filtr celkem ────────────────────────────────────────────

export type FiltrFaktur = {
  stav: ListFilter;
  druh: KindFilter;
  obdobi: Obdobi;
  firma: FirmaFilter;
  hledat: string;
};

export const VYCHOZI_FILTR: FiltrFaktur = { stav: "all", druh: "all", obdobi: "vse", firma: "all", hledat: "" };

/** Všechno kromě stavu – z toho se počítají čísla u přepínače stavu. */
export function odpovidaOstatnim(i: Invoice, f: FiltrFaktur, stavProObdobi: ListFilter, rozsah: [string, string] | null): boolean {
  return (
    (f.druh === "all" || asKind(i) === f.druh) &&
    odpovidaFirme(i, f.firma) &&
    vObdobi(datumProObdobi(i, stavProObdobi), rozsah) &&
    odpovidaHledani(i, f.hledat)
  );
}

export const STAVY_FILTRU: ListFilter[] = ["all", "unpaid", "overdue", "paid", "draft", "cancelled"];

export function filtruj(invoices: Invoice[], f: FiltrFaktur, today: string): { vysledek: Invoice[]; pocty: Record<ListFilter, number> } {
  const rozsah = rozsahObdobi(f.obdobi, today);
  const pocty = Object.fromEntries(STAVY_FILTRU.map((s) => [s, 0])) as Record<ListFilter, number>;
  const vysledek: Invoice[] = [];
  for (const i of invoices) {
    for (const s of STAVY_FILTRU) {
      if (odpovidaStavu(i, s) && odpovidaOstatnim(i, f, s, rozsah)) pocty[s]++;
    }
    if (odpovidaStavu(i, f.stav) && odpovidaOstatnim(i, f, f.stav, rozsah)) vysledek.push(i);
  }
  return { vysledek, pocty };
}

// ─── Řazení ──────────────────────────────────────────────────

export type RadiciKlic = "vystaveno" | "splatnost" | "castka" | "odberatel";
export type Razeni = { klic: RadiciKlic; smer: "asc" | "desc" };
export const VYCHOZI_RAZENI: Razeni = { klic: "vystaveno", smer: "desc" };

export function serad(list: Invoice[], r: Razeni): Invoice[] {
  const k = r.smer === "asc" ? 1 : -1;
  const hodnota = (i: Invoice): string | number => {
    switch (r.klic) {
      case "vystaveno":
        return i.issue_date || "";
      case "splatnost":
        return i.due_date || "";
      case "castka":
        return Number(i.total) || 0;
      case "odberatel":
        return bezDiakritiky(i.customer_name || "");
    }
  };
  return [...list].sort((a, b) => {
    const va = hodnota(a);
    const vb = hodnota(b);
    const c = typeof va === "number" && typeof vb === "number" ? va - vb : String(va).localeCompare(String(vb), "cs");
    if (c !== 0) return c * k;
    // Stejné datum: novější číslo / později založený doklad výš.
    return (b.number || "").localeCompare(a.number || "", "cs", { numeric: true }) || (b.created_at || "").localeCompare(a.created_at || "");
  });
}

// ─── Přehled (dlaždice) ──────────────────────────────────────

export type PrehledFaktur = {
  kUhrade: { pocet: number; sumy: SumyMen; poSplatnostiPocet: number };
  poSplatnosti: { pocet: number; sumy: SumyMen; nejstarsiDni: number };
  zaplacenoMesic: { pocet: number; sumy: SumyMen };
  vystavenoMesic: { pocet: number; sumy: SumyMen; konceptu: number };
};

export function spoctiPrehled(invoices: Invoice[], today: string, dnyPoSplatnosti: (due: string) => number): PrehledFaktur {
  const mesic = rozsahObdobi("tento-mesic", today);
  const kUhrade = invoices.filter(cekaNaUhradu);
  const poSpl = invoices.filter(poSplatnosti);
  const zaplaceno = invoices.filter((i) => i.status === "paid" && i.paid_at && vObdobi(mistniDatum(i.paid_at), mesic));
  const vystaveno = invoices.filter((i) => i.status !== "draft" && i.status !== "cancelled" && vObdobi((i.issue_date || "").slice(0, 10), mesic));
  return {
    kUhrade: { pocet: kUhrade.length, sumy: sectiPoMenach(kUhrade), poSplatnostiPocet: poSpl.length },
    poSplatnosti: { pocet: poSpl.length, sumy: sectiPoMenach(poSpl), nejstarsiDni: poSpl.reduce((max, i) => Math.max(max, dnyPoSplatnosti(i.due_date)), 0) },
    zaplacenoMesic: { pocet: zaplaceno.length, sumy: sectiPoMenach(zaplaceno) },
    vystavenoMesic: { pocet: vystaveno.length, sumy: sectiPoMenach(vystaveno), konceptu: invoices.filter((i) => i.status === "draft").length },
  };
}

// ─── Export pro účetní ───────────────────────────────────────

const CSV_SLOUPCE = [
  "Číslo",
  "Druh",
  "Stav",
  "Variabilní symbol",
  "Odběratel",
  "IČO",
  "DIČ",
  "Datum vystavení",
  "DUZP",
  "Splatnost",
  "Datum úhrady",
  "Způsob úhrady",
  "Základ",
  "DPH",
  "Celkem",
  "Měna",
  "Související doklad",
] as const;

function csvBunka(v: string): string {
  // Vzorce v Excelu (=, +, -, @ na začátku) se neprovedou – buňka se brání apostrofem.
  const bezpecne = /^[=+\-@\t\r]/.test(v) && !/^-?\d/.test(v) ? `'${v}` : v;
  return /[";\n\r]/.test(bezpecne) ? `"${bezpecne.replace(/"/g, '""')}"` : bezpecne;
}

/** Číslo s desetinnou čárkou, jak ho čte český Excel. */
function csvCislo(n: number): string {
  return (Math.round((Number(n) || 0) * 100) / 100).toFixed(2).replace(".", ",");
}

function csvDatum(iso: string | null | undefined): string {
  if (!iso) return "";
  const [y, m, d] = iso.slice(0, 10).split("-");
  return y && m && d ? `${d}.${m}.${y}` : "";
}

/**
 * CSV pro účetní: středník a desetinná čárka (český Excel), UTF-8 s BOM.
 * Koncepty se nevyvážejí – nemají číslo z řady a nejsou to doklady.
 * Data jsou jen ta, která má uživatel načtená (RLS, vybraná pobočka).
 */
export function exportCsv(invoices: Invoice[], cislaSouvisejicich: Map<string, string> = new Map()): { csv: string; pocet: number } {
  const radky = invoices.filter((i) => i.status !== "draft");
  const out = [CSV_SLOUPCE.join(";")];
  for (const i of radky) {
    const kind: InvoiceKind = asKind(i);
    const zpusob = asZpusobPlatby(i.payment_method);
    out.push(
      [
        i.number || "",
        KIND_LABELS[kind],
        STATUS_LABELS[asStatus(i.status)],
        i.variable_symbol || "",
        i.customer_name || "",
        i.customer_ico || "",
        i.customer_dic || "",
        csvDatum(i.issue_date),
        csvDatum(i.taxable_date),
        csvDatum(i.due_date),
        i.status === "paid" && i.paid_at ? csvDatum(mistniDatum(i.paid_at)) : "",
        i.status === "paid" && zpusob ? ZPUSOB_PLATBY_LABELS[zpusob] : "",
        csvCislo(i.subtotal),
        csvCislo(i.vat_amount),
        csvCislo(i.total),
        i.currency || "CZK",
        i.related_invoice_id ? cislaSouvisejicich.get(i.related_invoice_id) ?? "" : "",
      ]
        .map((v) => csvBunka(String(v)))
        .join(";"),
    );
  }
  return { csv: "﻿" + out.join("\r\n") + "\r\n", pocet: radky.length };
}

/** Název souboru exportu: faktury_2026-12_tento-mesic.csv apod., bez diakritiky. */
export function nazevExportu(obdobi: Obdobi, today: string): string {
  const rozsah = rozsahObdobi(obdobi, today);
  if (!rozsah) return `faktury_vse_${today}.csv`;
  const [od] = rozsah;
  if (obdobi === "letos" || obdobi === "loni") return `faktury_${od.slice(0, 4)}.csv`;
  return `faktury_${od.slice(0, 7)}.csv`;
}
