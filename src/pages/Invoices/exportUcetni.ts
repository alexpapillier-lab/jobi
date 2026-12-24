/**
 * Exporty pro účetní nad rámec přehledového CSV (prehled.ts):
 *
 *   - Pohoda XML (dataPack 2.0, vydané faktury / zálohové faktury / dobropisy),
 *   - CSV s položkami dokladů,
 *   - CSV s rozpisem DPH po sazbách (jeden řádek na doklad).
 *
 * Koncepty se nevyvážejí nikde – nejsou to doklady. Stornované doklady se
 * do Pohody nevyvážejí (v CSV zůstávají se stavem). Doklady v cizí měně
 * v dávce jsou, ale bez kurzu – Jobi ho neeviduje.
 *
 * Struktura Pohoda XML odpovídá schématům výrobce
 * (stormware.cz/schema/version_2/invoice.xsd, type.xsd, data.xsd).
 * Skutečný import do Pohody ověřuje účetní.
 */
import { bunkaCsv } from "../../lib/csv";
import { computeLine, pocitaSeShora } from "../../lib/invoiceMath";
import { asKind, asStatus, asZpusobPlatby, KIND_LABELS, STATUS_LABELS, type Invoice, type InvoiceItem, type InvoiceKind } from "./types";

/** Cena s daní (`unit_price_gross`) je jen u řádků počítaných shora – viz invoiceMath.computeLine. */
export type PolozkaExportu = Pick<InvoiceItem, "name" | "qty" | "unit" | "unit_price" | "vat_rate"> & { unit_price_gross?: number | null };
export type PolozkyDokladu = Map<string, (PolozkaExportu & Pick<InvoiceItem, "sort_order">)[]>;

const jeDoklad = (i: Pick<Invoice, "status">) => i.status !== "draft";
const mena = (i: Pick<Invoice, "currency">) => (i.currency || "CZK").trim().toUpperCase() || "CZK";

function serazene(polozky: PolozkyDokladu, id: string) {
  return [...(polozky.get(id) ?? [])].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
}

// ─── CSV ─────────────────────────────────────────────────────

function csvBunka(v: string): string {
  return bunkaCsv(v);
}

function csvCislo(n: number, mist = 2): string {
  const m = 10 ** mist;
  return (Math.round((Number(n) || 0) * m) / m).toFixed(mist).replace(".", ",");
}

function csvDatum(iso: string | null | undefined): string {
  if (!iso) return "";
  const [y, m, d] = iso.slice(0, 10).split("-");
  return y && m && d ? `${d}.${m}.${y}` : "";
}

const csvSoubor = (radky: string[][]) => "\uFEFF" + radky.map((r) => r.map((v) => csvBunka(v)).join(";")).join("\r\n") + "\r\n";

/** Jeden řádek na položku dokladu. Ceny jsou bez DPH, daň se počítá stejně jako na dokladu. */
export function csvPolozky(doklady: Invoice[], polozky: PolozkyDokladu): { csv: string; pocet: number } {
  const vybrane = doklady.filter(jeDoklad);
  const radky: string[][] = [
    ["Číslo dokladu", "Druh", "Stav", "Datum vystavení", "DUZP", "Odběratel", "IČO", "Položka", "Množství", "Jednotka", "Cena za jednotku bez DPH", "Sazba DPH %", "Základ", "DPH", "Celkem s DPH", "Měna"],
  ];
  for (const i of vybrane) {
    for (const p of serazene(polozky, i.id)) {
      const r = computeLine({ name: p.name, qty: Number(p.qty), unit: p.unit, unit_price: Number(p.unit_price), vat_rate: Number(p.vat_rate), unit_price_gross: p.unit_price_gross == null ? null : Number(p.unit_price_gross) });
      radky.push([
        i.number || "",
        KIND_LABELS[asKind(i)],
        STATUS_LABELS[asStatus(i.status)],
        csvDatum(i.issue_date),
        csvDatum(i.taxable_date),
        i.customer_name || "",
        i.customer_ico || "",
        p.name || "",
        csvCislo(Number(p.qty), 3),
        p.unit || "",
        csvCislo(Number(p.unit_price)),
        csvCislo(Number(p.vat_rate), 0),
        csvCislo(r.line_total),
        csvCislo(r.line_vat),
        csvCislo(r.line_total + r.line_vat),
        mena(i),
      ]);
    }
  }
  return { csv: csvSoubor(radky), pocet: vybrane.length };
}

/** Základ a daň dokladu po sazbách, seřazeno podle sazby. */
export function rozpisDph(polozkyDokladu: PolozkaExportu[]): { sazba: number; zaklad: number; dan: number }[] {
  const poSazbach = new Map<number, { zaklad: number; dan: number }>();
  for (const p of polozkyDokladu) {
    const r = computeLine({ name: p.name, qty: Number(p.qty), unit: p.unit, unit_price: Number(p.unit_price), vat_rate: Number(p.vat_rate), unit_price_gross: p.unit_price_gross == null ? null : Number(p.unit_price_gross) });
    const s = poSazbach.get(r.vat_rate) ?? { zaklad: 0, dan: 0 };
    s.zaklad += r.line_total;
    s.dan += r.line_vat;
    poSazbach.set(r.vat_rate, s);
  }
  const na2 = (n: number) => Math.round(n * 100) / 100;
  return [...poSazbach.entries()].sort((a, b) => a[0] - b[0]).map(([sazba, s]) => ({ sazba, zaklad: na2(s.zaklad), dan: na2(s.dan) }));
}

/**
 * Jeden řádek na doklad: základ a daň v každé sazbě, která se ve výběru
 * vyskytuje, a k tomu částky uložené na dokladu (pro kontrolu součtů).
 */
export function csvRozpisDph(doklady: Invoice[], polozky: PolozkyDokladu): { csv: string; pocet: number } {
  const vybrane = doklady.filter(jeDoklad);
  const rozpisy = new Map(vybrane.map((i) => [i.id, rozpisDph(serazene(polozky, i.id))]));
  const sazby = [...new Set([...rozpisy.values()].flatMap((r) => r.map((x) => x.sazba)))].sort((a, b) => a - b);
  const radky: string[][] = [
    [
      "Číslo dokladu", "Druh", "Stav", "Datum vystavení", "DUZP", "Odběratel", "IČO", "DIČ",
      ...sazby.flatMap((s) => (s === 0 ? ["Základ 0 %"] : [`Základ ${s} %`, `DPH ${s} %`])),
      "Základ celkem", "DPH celkem", "Zaokrouhlení", "Celkem", "Měna",
    ],
  ];
  for (const i of vybrane) {
    const r = new Map((rozpisy.get(i.id) ?? []).map((x) => [x.sazba, x]));
    radky.push([
      i.number || "",
      KIND_LABELS[asKind(i)],
      STATUS_LABELS[asStatus(i.status)],
      csvDatum(i.issue_date),
      csvDatum(i.taxable_date),
      i.customer_name || "",
      i.customer_ico || "",
      i.customer_dic || "",
      ...sazby.flatMap((s) => (s === 0 ? [csvCislo(r.get(s)?.zaklad ?? 0)] : [csvCislo(r.get(s)?.zaklad ?? 0), csvCislo(r.get(s)?.dan ?? 0)])),
      csvCislo(Number(i.subtotal)),
      csvCislo(Number(i.vat_amount)),
      csvCislo(Number(i.rounding)),
      csvCislo(Number(i.total)),
      mena(i),
    ]);
  }
  return { csv: csvSoubor(radky), pocet: vybrane.length };
}

// ─── Pohoda XML ──────────────────────────────────────────────

const POHODA_TYP: Record<InvoiceKind, string> = {
  invoice: "issuedInvoice",
  proforma: "issuedAdvanceInvoice",
  credit_note: "issuedCreditNotice",
};

/** Znaky, které XML 1.0 nedovoluje, pryč; zbytek se zakóduje. */
function xml(v: string | null | undefined, max?: number): string {
  // eslint-disable-next-line no-control-regex
  let s = String(v ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "").trim();
  if (max && s.length > max) s = s.slice(0, max);
  // Půlka emoji (po zkrácení nebo z cizího textu) není platný znak – Pohoda by odmítla celý soubor.
  s = s.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]|[\uD800-\uDFFF]/g, (z) => (z.length === 2 ? z : ""));
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Číslo bez zbytečných nul na konci (1, 0.5, 2.125). */
function cislo(n: number, mist = 2): string {
  const t = (Number.isFinite(Number(n)) ? Number(n) : 0).toFixed(mist);
  return t.includes(".") ? t.replace(/0+$/, "").replace(/\.$/, "") : t;
}
const castka = (n: number) => (Number.isFinite(Number(n)) ? Number(n) : 0).toFixed(2);
const datum = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : "");

/**
 * Adresa je v Jobi jeden řádek („Dlouhá 12, 110 00 Praha“). Pohoda chce
 * ulici, PSČ a město zvlášť – co se nepodaří rozdělit, zůstane v ulici.
 */
export function rozdelAdresu(adresa: string | null | undefined): { ulice: string; psc: string; mesto: string } {
  const text = (adresa ?? "").replace(/\s+/g, " ").trim();
  if (!text) return { ulice: "", psc: "", mesto: "" };
  const m = text.match(/^(.*?)[,;]?\s*(\d{3})\s?(\d{2})\s+(.+)$/);
  if (m) return { ulice: m[1].replace(/[,;]\s*$/, "").trim(), psc: `${m[2]}${m[3]}`, mesto: m[4].replace(/^[,;]\s*/, "").trim() };
  const casti = text.split(",").map((c) => c.trim()).filter(Boolean);
  if (casti.length >= 2) return { ulice: casti.slice(0, -1).join(", "), psc: "", mesto: casti[casti.length - 1] };
  return { ulice: text, psc: "", mesto: "" };
}

function sazbaPohoda(sazba: number): string {
  if (sazba === 21) return "<inv:rateVAT>high</inv:rateVAT>";
  if (sazba === 12) return "<inv:rateVAT>low</inv:rateVAT>";
  if (sazba === 0) return "<inv:rateVAT>none</inv:rateVAT>";
  // Starší nebo jiná sazba: Pohoda ji vezme z procenta.
  return `<inv:rateVAT>historyHigh</inv:rateVAT><inv:percentVAT>${cislo(sazba, 2)}</inv:percentVAT>`;
}

export type VolbyPohody = {
  /** IČO účetní jednotky v Pohodě (dodavatel). Bez něj Pohoda dávku nepřiřadí. */
  icoDodavatele: string;
  /** Je dodavatel dokladu plátce DPH? Podle toho se doklad člení (tuzemské plnění / nezahrnovat). */
  platce: (doklad: Invoice) => boolean;
  /** Čísla souvisejících dokladů (dobropis → původní faktura). */
  cislaSouvisejicich?: Map<string, string>;
  /** Jednoznačné označení dávky. */
  idDavky: string;
};

export type VysledekPohody = {
  xml: string;
  pocet: number;
  /** Co se do dávky nedostalo a proč. */
  vynechano: { koncepty: number; stornovane: number };
  /** Doklady v cizí měně – v dávce jsou, ale bez kurzu (Jobi ho neeviduje). */
  ciziMena: number;
};

export function pohodaXml(doklady: Invoice[], polozky: PolozkyDokladu, volby: VolbyPohody): VysledekPohody {
  const vynechano = { koncepty: 0, stornovane: 0 };
  const vybrane: Invoice[] = [];
  for (const i of doklady) {
    if (!jeDoklad(i)) vynechano.koncepty++;
    /* Stornovaný doklad do dávky nejde: Pohoda příznak storna při importu
       nepřijímá (inv:storno je jen pro export z Pohody) a stornující doklad
       (inv:cancelDocument) umí vytvořit jen k faktuře, kterou už má. Účetní
       storno provede v Pohodě ručně (Záznam → Storno); počet se hlásí. */
    else if (i.status === "cancelled") vynechano.stornovane++;
    else vybrane.push(i);
  }
  const ciziMena = vybrane.filter((i) => mena(i) !== "CZK").length;

  const out: string[] = [];
  out.push('<?xml version="1.0" encoding="UTF-8"?>');
  out.push(
    `<dat:dataPack xmlns:dat="http://www.stormware.cz/schema/version_2/data.xsd" xmlns:inv="http://www.stormware.cz/schema/version_2/invoice.xsd" xmlns:typ="http://www.stormware.cz/schema/version_2/type.xsd" version="2.0" id="${xml(volby.idDavky, 64)}" ico="${xml(volby.icoDodavatele.replace(/\s/g, ""), 15)}" application="Jobi" note="Vydané doklady z Jobi">`,
  );

  for (const i of vybrane) {
    const kind = asKind(i);
    const platce = volby.platce(i);
    const adresa = rozdelAdresu(i.customer_address);
    const zpusob = i.status === "paid" ? asZpusobPlatby(i.payment_method) : null;
    const platba = zpusob === "cash" ? "cash" : zpusob === "card" ? "creditcard" : "draft";
    const souvisejici = i.related_invoice_id ? volby.cislaSouvisejicich?.get(i.related_invoice_id) ?? "" : "";
    const symVar = (i.variable_symbol || "").replace(/\D/g, "").slice(0, 20);
    /* Cizí měna: částky jdou v inv:foreignCurrency a tuzemské se neuvádějí
       (Pohoda je při cizí měně ignoruje). Kurz Jobi neeviduje – Pohoda ho
       doplní z kurzového lístku podle svého nastavení. */
    const cizi = mena(i) !== "CZK";
    const blokMeny = cizi ? "inv:foreignCurrency" : "inv:homeCurrency";
    // Dobropis plátce je opravný daňový doklad, u neplátce prostý dobropis.
    const typ = kind === "credit_note" && platce ? "issuedCorrectiveTax" : POHODA_TYP[kind];
    const text =
      kind === "credit_note" && souvisejici
        ? `Dobropis k faktuře ${souvisejici}`
        : serazene(polozky, i.id)[0]?.name || KIND_LABELS[kind];

    out.push(` <dat:dataPackItem version="2.0" id="${xml(i.number, 64)}">`);
    out.push('  <inv:invoice version="2.0">');
    out.push("   <inv:invoiceHeader>");
    out.push(`    <inv:invoiceType>${typ}</inv:invoiceType>`);
    out.push(`    <inv:number><typ:numberRequested>${xml(i.number, 32)}</typ:numberRequested></inv:number>`);
    if (symVar) out.push(`    <inv:symVar>${symVar}</inv:symVar>`);
    if (souvisejici) out.push(`    <inv:originalDocument>${xml(souvisejici, 32)}</inv:originalDocument>`);
    out.push(`    <inv:date>${datum(i.issue_date)}</inv:date>`);
    // Záloha není zdanitelné plnění – DUZP nemá.
    if (kind !== "proforma" && i.taxable_date) out.push(`    <inv:dateTax>${datum(i.taxable_date)}</inv:dateTax>`);
    out.push(`    <inv:dateAccounting>${datum(kind !== "proforma" && i.taxable_date ? i.taxable_date : i.issue_date)}</inv:dateAccounting>`);
    if (i.due_date) out.push(`    <inv:dateDue>${datum(i.due_date)}</inv:dateDue>`);
    out.push(`    <inv:classificationVAT><typ:classificationVATType>${platce ? "inland" : "nonSubsume"}</typ:classificationVATType></inv:classificationVAT>`);
    out.push(`    <inv:text>${xml(text, 240)}</inv:text>`);
    out.push("    <inv:partnerIdentity><typ:address>");
    out.push(`     <typ:company>${xml(i.customer_name, 255)}</typ:company>`);
    if (adresa.mesto) out.push(`     <typ:city>${xml(adresa.mesto, 45)}</typ:city>`);
    if (adresa.ulice) out.push(`     <typ:street>${xml(adresa.ulice, 64)}</typ:street>`);
    if (adresa.psc) out.push(`     <typ:zip>${xml(adresa.psc, 15)}</typ:zip>`);
    if (i.customer_ico) out.push(`     <typ:ico>${xml(i.customer_ico.replace(/\s/g, ""), 15)}</typ:ico>`);
    if (i.customer_dic) out.push(`     <typ:dic>${xml(i.customer_dic.replace(/\s/g, ""), 18)}</typ:dic>`);
    if (i.customer_email) out.push(`     <typ:email>${xml(i.customer_email, 98)}</typ:email>`);
    out.push("    </typ:address></inv:partnerIdentity>");
    out.push(`    <inv:paymentType><typ:paymentType>${platba}</typ:paymentType></inv:paymentType>`);
    if (i.notes) out.push(`    <inv:note>${xml(i.notes)}</inv:note>`);
    out.push(`    <inv:intNote>${xml(`Jobi ${i.number}`)}</inv:intNote>`);
    out.push("   </inv:invoiceHeader>");
    out.push("   <inv:invoiceDetail>");
    for (const p of serazene(polozky, i.id)) {
      out.push("    <inv:invoiceItem>");
      out.push(`     <inv:text>${xml(p.name, 90)}</inv:text>`);
      out.push(`     <inv:quantity>${cislo(Number(p.qty), 4)}</inv:quantity>`);
      if (p.unit) out.push(`     <inv:unit>${xml(p.unit, 10)}</inv:unit>`);
      // Ceny v Jobi jsou bez DPH; řádek zadaný s daní jde s cenou včetně DPH,
      // aby Pohoda došla ke stejné dani (cena s daní − základ).
      const sDani = platce && pocitaSeShora({ unit_price_gross: p.unit_price_gross == null ? null : Number(p.unit_price_gross), vat_rate: Number(p.vat_rate) });
      out.push(`     <inv:payVAT>${sDani ? "true" : "false"}</inv:payVAT>`);
      out.push(`     ${sazbaPohoda(platce ? Number(p.vat_rate) : 0)}`);
      out.push(`     <${blokMeny}><typ:unitPrice>${castka(Number(sDani ? p.unit_price_gross : p.unit_price))}</typ:unitPrice></${blokMeny}>`);
      out.push("    </inv:invoiceItem>");
    }
    out.push("   </inv:invoiceDetail>");
    out.push("   <inv:invoiceSummary>");
    out.push(`    <inv:roundingDocument>${Math.abs(Number(i.rounding) || 0) >= 0.005 ? "math2one" : "none"}</inv:roundingDocument>`);
    if (cizi) out.push(`    <inv:foreignCurrency><typ:currency><typ:ids>${xml(mena(i), 3)}</typ:ids></typ:currency><typ:amount>1</typ:amount></inv:foreignCurrency>`);
    out.push("   </inv:invoiceSummary>");
    out.push("  </inv:invoice>");
    out.push(" </dat:dataPackItem>");
  }

  out.push("</dat:dataPack>");
  return { xml: out.join("\n") + "\n", pocet: vybrane.length, vynechano, ciziMena };
}

/** Název souboru exportu bez diakritiky: faktury_polozky_2026-12-22.csv apod. */
export function nazevSouboru(druh: "polozky" | "dph" | "pohoda", dnes: string): string {
  return druh === "pohoda" ? `faktury_pohoda_${dnes}.xml` : `faktury_${druh}_${dnes}.csv`;
}
