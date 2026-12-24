/**
 * Faktura ze zakázky – položky, ceny a sleva. Jeden kód pro aplikaci i server.
 *
 * Čistá logika bez Reactu, bez Deno API a bez databáze. Používá ji:
 *   - aplikace: tlačítko „Vystavit fakturu“ v detailu zakázky
 *     (src/pages/Orders/DetailHlavicka.tsx) a souhrnná faktura
 *     (src/lib/souhrnnaFaktura.ts re-exportuje odsud, dialog
 *     src/pages/Invoices/SouhrnnaFakturaDialog.tsx),
 *   - server: automatická faktura při změně stavu zakázky a měsíční koncepty
 *     souhrnných faktur (edge funkce faktury-automaticky).
 * Dřív byla část jen v src/lib/souhrnnaFaktura.ts a edge funkce ji nemohla
 * importovat – server by musel výpočet opsat a ten by se časem rozešel.
 *
 * Co se přebírá, ne kopíruje:
 *   - konečná cena a sleva: `castkaSlevy` / `konecnaCena` (penize.ts, shodu
 *     se src/lib/slevaZakazky.ts hlídá src/lib/penize.test.ts),
 *   - součty a DPH: `computeTotals` (invoiceMath.ts), stejné jako editor.
 */

import { nazevZarizeniZakazky } from "./zarizeniZakazky.ts";
import { cenyZCenySDph, computeTotals, naHalere, type InvoiceLineItem, type InvoiceTotals } from "./invoiceMath.ts";
import { castkaSlevy, konecnaCena, type TypSlevy } from "./penize.ts";

/** Délka názvu položky – iDoklad i Fakturoid berou 200 znaků, víc se při exportu ořízne. */
export const MAX_NAZEV_POLOZKY = 200;

/** Oprava z `tickets.performed_repairs` – jen to, co faktura potřebuje. */
export type OpravaZakazky = {
  name: string;
  type?: "selected" | "manual" | "hourly" | string;
  price?: number | null;
  hodiny?: number | null;
  sazba?: number | null;
  technik?: string | null;
};

/** Zakázka pro fakturu (z řádku `tickets`). */
export type ZakazkaProSouhrn = {
  id: string;
  code: string | null;
  status: string;
  createdAt: string;
  updatedAt: string | null;
  completedAt: string | null;
  customerId: string | null;
  customerName: string | null;
  customerCompany: string | null;
  customerIco: string | null;
  deviceLabel: string | null;
  opravy: OpravaZakazky[];
  discountType: TypSlevy;
  discountValue: number | null;
  branchId: string | null;
  /** Firma (IČO) zakázky; null = hlavní firma. Jedna faktura = jedna firma. */
  firmaId: string | null;
};

/** Sloupce `tickets`, které faktura potřebuje – jedno místo pro select i mapování. */
export const SLOUPCE_ZAKAZKY =
  "id, code, status, created_at, updated_at, completed_at, customer_id, customer_name, customer_company, customer_ico, title, device_label, device_brand, device_model, performed_repairs, discount_type, discount_value, branch_id, firma_id";

export type RadekZakazky = {
  id: string;
  code: string | null;
  status: string | null;
  created_at: string;
  updated_at: string | null;
  completed_at: string | null;
  customer_id: string | null;
  customer_name: string | null;
  customer_company: string | null;
  customer_ico: string | null;
  title?: string | null;
  device_label: string | null;
  device_brand?: string | null;
  device_model?: string | null;
  performed_repairs: unknown;
  discount_type: string | null;
  discount_value: number | null;
  branch_id: string | null;
  firma_id?: string | null;
};

/**
 * Jméno technika u hodinové práce, jak se smí vytisknout. Aplikace dává
 * `technikPrace` (src/lib/rootOwner.ts), server totéž s ROOT_OWNER_ID
 * z prostředí – práce majitele aplikace jde na fakturu bez jména.
 */
export type JmenoTechnika = (r: { technik?: string | null; technikUserId?: string | null }) => string | null;

function cislo(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}

/** Provedené opravy z JSONu zakázky; nesmysly (bez názvu, ne-objekty) se zahodí. */
export function opravyZJsonuS(json: unknown, jmenoTechnika: JmenoTechnika): OpravaZakazky[] {
  if (!Array.isArray(json)) return [];
  const out: OpravaZakazky[] = [];
  for (const r of json) {
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    const name = typeof o.name === "string" ? o.name.trim() : "";
    if (!name) continue;
    out.push({
      name,
      type: typeof o.type === "string" ? o.type : undefined,
      price: cislo(o.price),
      hodiny: cislo(o.hodiny),
      sazba: cislo(o.sazba),
      technik: typeof o.technik === "string" ? jmenoTechnika({ technik: o.technik, technikUserId: typeof o.technikUserId === "string" ? o.technikUserId : null }) : null,
    });
  }
  return out;
}

export function zakazkaZRadkuS(r: RadekZakazky, jmenoTechnika: JmenoTechnika): ZakazkaProSouhrn {
  const zarizeni = nazevZarizeniZakazky(r) || null;
  const typ = r.discount_type === "percentage" || r.discount_type === "amount" ? r.discount_type : null;
  const sleva = cislo(r.discount_value);
  return {
    id: r.id,
    code: r.code,
    status: r.status || "received",
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    completedAt: r.completed_at,
    customerId: r.customer_id,
    customerName: r.customer_name,
    customerCompany: r.customer_company,
    customerIco: r.customer_ico,
    deviceLabel: zarizeni,
    opravy: opravyZJsonuS(r.performed_repairs, jmenoTechnika),
    discountType: typ,
    // PostgREST vrací numeric jako číslo, z SQL (jsonb) může přijít text.
    discountValue: r.discount_value === null || r.discount_value === undefined ? null : sleva,
    branchId: r.branch_id,
    firmaId: r.firma_id ?? null,
  };
}

// ─── Zákazník ────────────────────────────────────────────────

/** IČO bez mezer; prázdné → null. */
export function normalizujIco(ico: string | null | undefined): string | null {
  const s = (ico ?? "").replace(/\s+/g, "");
  return s ? s : null;
}

/**
 * Firemní (B2B) zákazník: má IČO nebo firmu, případně si ho servis označil
 * v názvu („Alza (B2B)“). Jen pro napovídání v dialogu – souhrnnou fakturu
 * lze vystavit komukoli.
 */
export function jeFiremniZakaznik(c: { name?: string | null; company?: string | null; ico?: string | null }): boolean {
  if (normalizujIco(c.ico)) return true;
  if ((c.company ?? "").trim()) return true;
  return /\bB2B\b/i.test(c.name ?? "");
}

/**
 * Patří zakázka zákazníkovi? Podle karty zákazníka, nebo podle IČO – jedna
 * firma mívá víc kontaktních osob, každá se svou kartou.
 */
export function patriZakaznikovi(z: Pick<ZakazkaProSouhrn, "customerId" | "customerIco">, zakaznik: { id: string | null; ico: string | null }): boolean {
  if (zakaznik.id && z.customerId === zakaznik.id) return true;
  const ico = normalizujIco(zakaznik.ico);
  return !!ico && normalizujIco(z.customerIco) === ico;
}

// ─── Období ──────────────────────────────────────────────────

export type DateRange = { start: Date; end: Date };

function vObdobi(cas: string, r: DateRange): boolean {
  const d = new Date(cas);
  return d >= r.start && d <= r.end;
}

/** „1 zakázka“, „3 zakázky“, „12 zakázek“. */
export function pocetZakazek(n: number): string {
  if (n === 1) return "1 zakázka";
  if (n >= 2 && n <= 4) return `${n} zakázky`;
  return `${n} zakázek`;
}

/** „1 zakázku“, „3 zakázky“, „12 zakázek“ (4. pád – „za …“). */
export function pluralZakazky(n: number): string {
  if (n === 1) return "1 zakázku";
  if (n >= 2 && n <= 4) return `${n} zakázky`;
  return `${n} zakázek`;
}

/** Poznámka na souhrnné faktuře – odkud položky jsou. `obdobi` je už česky („1. 9. 2026 – 30. 9. 2026“). */
export function poznamkaSouhrnuText(obdobi: string, pocet: number): string {
  return `Souhrnná faktura za ${pluralZakazky(pocet)} vydané v období ${obdobi}.`;
}

/**
 * Celý kalendářní měsíc v českém čase jako okamžiky (pro server v UTC).
 * Aplikace v prohlížeči má `obdobiZMesice` v místním čase; server běží
 * v UTC a půlnoc 1. 12. v Praze je 30. 11. 23:00 UTC.
 */
export function mesicVPraze(rok: number, mesic: number): { obdobi: DateRange; popis: string; klic: string } {
  const zacatek = pulnocVPraze(rok, mesic, 1);
  const dalsi = mesic === 12 ? pulnocVPraze(rok + 1, 1, 1) : pulnocVPraze(rok, mesic + 1, 1);
  const posledni = new Date(Date.UTC(rok, mesic, 0)).getUTCDate();
  return {
    obdobi: { start: zacatek, end: new Date(dalsi.getTime() - 1) },
    popis: `1. ${mesic}. ${rok} – ${posledni}. ${mesic}. ${rok}`,
    klic: `${rok}-${String(mesic).padStart(2, "0")}`,
  };
}

/** Půlnoc daného dne v Praze jako okamžik (zohlední letní čas). */
export function pulnocVPraze(rok: number, mesic: number, den: number): Date {
  const utc = Date.UTC(rok, mesic - 1, den, 0, 0, 0);
  // Posun Prahy v ten den: kolik hodin ukazují pražské hodiny v UTC půlnoc.
  const casti = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Prague", hour: "2-digit", hour12: false }).formatToParts(new Date(utc));
  const hodina = Number(casti.find((c) => c.type === "hour")?.value ?? "1") % 24;
  return new Date(utc - hodina * 3600 * 1000);
}

/** Předchozí měsíc vůči dnešku v Praze: { rok, mesic } (1–12). */
export function minulyMesicVPraze(ted = new Date()): { rok: number; mesic: number } {
  const [r, m] = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Prague", year: "numeric", month: "2-digit" }).format(ted).split("-").map(Number);
  return m === 1 ? { rok: r - 1, mesic: 12 } : { rok: r, mesic: m - 1 };
}

/** Kalendářní den v Praze (RRRR-MM-DD) pro daný okamžik. */
export function denVPraze(kdy: Date | string): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Prague", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(kdy));
}

/**
 * Datum zdanitelného plnění dokladu: den, kdy plnění skončilo, nejpozději
 * však den vystavení (u služby je plnění uskutečněno nejpozději vystavením
 * dokladu, § 21 zákona o DPH). Bez známého dne plnění den vystavení.
 */
export function duzp(plneni: Date | string | null | undefined, denVystaveni: string): string {
  if (!plneni) return denVystaveni;
  const t = new Date(plneni);
  if (Number.isNaN(t.getTime())) return denVystaveni;
  const den = denVPraze(t);
  return den < denVystaveni ? den : denVystaveni;
}

/**
 * Data konceptu ve chvíli vystavení. Koncept nese datum vystavení ze dne,
 * kdy vznikl; vystaví-li ho obsluha později, má být dokladem toho dne: datum
 * vystavení se posune na dnešek a splatnost o stejný počet dní. Datum
 * zdanitelného plnění se nemění (plnění proběhlo tehdy). Datum zadané před
 * vznikem konceptu nebo do budoucna je záměr obsluhy a zůstává.
 * Stejně se chová Fakturoid (datum mezi vznikem a uložením konceptu přepíše
 * na den dokončení). Vrací null, když se nic nemění.
 */
export function dataPriVystaveni(
  d: { issue_date?: string | null; due_date?: string | null; created_at?: string | null },
  dnes: string,
): { issue_date: string; due_date: string | null } | null {
  if (!d.issue_date || !d.created_at || !(d.issue_date < dnes)) return null;
  if (d.issue_date < denVPraze(d.created_at)) return null;
  const den = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));
  const posun = den(dnes) - den(d.issue_date);
  const splatnost = d.due_date ? new Date(den(d.due_date) + posun).toISOString().slice(0, 10) : null;
  return { issue_date: dnes, due_date: splatnost };
}

// ─── Výběr kandidátů ─────────────────────────────────────────

/** Datum vydání: koncový stav a přepnutí do něj (completed_at), jinak poslední změna. */
export function datumVydaniZakazky(z: Pick<ZakazkaProSouhrn, "status" | "completedAt" | "updatedAt">, jeKoncovy: (status: string) => boolean): string | null {
  if (!jeKoncovy(z.status)) return null;
  return z.completedAt || z.updatedAt || null;
}

export type Kandidat = {
  zakazka: ZakazkaProSouhrn;
  /** Součet oprav před slevou. */
  hruba: number;
  sleva: number;
  /** Konečná cena po slevě – to, co zákazník za zakázku platí. */
  cena: number;
  vydano: string;
  /** Číslo dokladu, na kterém už zakázka je (nestornovaném). */
  vyfakturovanoV: string | null;
};

export type VyberKandidatu = {
  /** Lze vyfakturovat – nabídnou se k zaškrtnutí. */
  kandidati: Kandidat[];
  /** Už jsou na jiné faktuře – jen pro informaci, zaškrtnout nejdou. */
  vyfakturovane: Kandidat[];
};

/** Hrubá cena – součet oprav zaokrouhlený na haléře (jako hrubaCena v aplikaci). */
function hruba(opravy: OpravaZakazky[]): number {
  return naHalere(opravy.reduce((s, r) => s + (Number(r?.price) || 0), 0));
}

export function kandidatZeZakazky(z: ZakazkaProSouhrn, vydano: string, vyfakturovanoV: string | null = null): Kandidat {
  const h = hruba(z.opravy);
  return {
    zakazka: z,
    hruba: h,
    sleva: castkaSlevy(h, z.discountType, z.discountValue),
    cena: konecnaCena(h, z.discountType, z.discountValue),
    vydano,
    vyfakturovanoV,
  };
}

/**
 * Zakázky pro souhrnnou fakturu: zákazníkovy (karta nebo IČO), vydané
 * v období (koncový stav, ne storno), bez smazaných. Vyfakturované
 * (`vyfakturovano`: id zakázky → číslo dokladu) jdou zvlášť. Řazeno podle
 * data vydání, ať faktura čte jako měsíční výpis.
 */
export function vyberKandidaty(
  zakazky: ZakazkaProSouhrn[],
  volby: {
    zakaznik: { id: string | null; ico: string | null };
    obdobi: DateRange;
    jeKoncovy: (status: string) => boolean;
    jeStorno: (status: string) => boolean;
    vyfakturovano: ReadonlyMap<string, string>;
  },
): VyberKandidatu {
  const kandidati: Kandidat[] = [];
  const vyfakturovane: Kandidat[] = [];
  for (const z of zakazky) {
    if (!patriZakaznikovi(z, volby.zakaznik)) continue;
    if (volby.jeStorno(z.status)) continue;
    const vydano = datumVydaniZakazky(z, volby.jeKoncovy);
    if (!vydano || !vObdobi(vydano, volby.obdobi)) continue;
    const faktura = volby.vyfakturovano.get(z.id) ?? null;
    const k = kandidatZeZakazky(z, vydano, faktura);
    (faktura !== null ? vyfakturovane : kandidati).push(k);
  }
  const podleData = (a: Kandidat, b: Kandidat) => a.vydano.localeCompare(b.vydano) || (a.zakazka.code ?? "").localeCompare(b.zakazka.code ?? "");
  kandidati.sort(podleData);
  vyfakturovane.sort(podleData);
  return { kandidati, vyfakturovane };
}

/** Výchozí zaškrtnutí: vše, co má cenu. Zakázka za 0 Kč (reklamace, záruka) se nabídne, ale nezaškrtne. */
export function vychoziVyber(kandidati: Kandidat[]): Set<string> {
  return new Set(kandidati.filter((k) => k.cena > 0).map((k) => k.zakazka.id));
}

// ─── Položky faktury ─────────────────────────────────────────

export type NastaveniDph = {
  /** Sazba nové položky – `sazbaProNovouPolozku(dph)`, neplátce 0. */
  sazba: number;
  /** Ceny oprav jsou zadané včetně DPH (Nastavení → Fakturace a DPH). */
  cenySDph: boolean;
};

/**
 * Jednotková cena na fakturu. Faktura drží ceny bez DPH (DPH přičte
 * computeTotals, iDoklad dostává PriceType „bez DPH“). Když má servis ceny
 * oprav s DPH, daň se z ceny vyjme, aby faktura zněla na stejnou částku,
 * jakou zákazník vidí u zakázky.
 */
export function cenaBezDph(cena: number, dph: NastaveniDph): number {
  if (!dph.cenySDph || !(dph.sazba > 0)) return naHalere(cena);
  return naHalere(cena / (1 + dph.sazba / 100));
}

/**
 * Ceny řádku faktury z ceny zakázky. Když má servis ceny oprav s DPH, řádek
 * si vedle základu nese i cenu s daní a daň se počítá shora (computeLine) –
 * faktura pak zní přesně na částku, kterou zákazník vidí u zakázky.
 */
export function cenyRadku(cena: number, dph: NastaveniDph): Pick<InvoiceLineItem, "unit_price" | "unit_price_gross"> {
  if (!dph.cenySDph || !(dph.sazba > 0)) return { unit_price: naHalere(cena) };
  return cenyZCenySDph(cena, dph.sazba);
}

function oriznout(text: string, max = MAX_NAZEV_POLOZKY): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`;
}

/**
 * Položka faktury z detailu zakázky: „iPhone 13 · Výměna displeje“. Model
 * zařízení jde před název opravy (přání servisu – ve Fakturoidu byl jen popis
 * opravy). Když ho název opravy už obsahuje, neopakuje se.
 */
export function nazevPolozkySModelem(model: string | null | undefined, nazev: string): string {
  const m = (model ?? "").replace(/\s+/g, " ").trim();
  const n = nazev.replace(/\s+/g, " ").trim();
  if (!m || n.toLowerCase().includes(m.toLowerCase())) return oriznout(n);
  return oriznout(`${m} · ${n}`);
}

/** „Zakázka SRV26000123“ – bez čísla jen „Zakázka“. */
export function oznaceniZakazky(z: Pick<ZakazkaProSouhrn, "code">): string {
  return z.code?.trim() ? `Zakázka ${z.code.trim()}` : "Zakázka";
}

/**
 * „plnění 3. 12. 2026“ – den vydání zakázky v Praze. Souhrnná faktura kryje
 * víc plnění v různé dny, datum v hlavičce je jen jedno (konec období), takže
 * den každého plnění musí být vidět na jeho řádku. Bez platného data prázdné.
 */
export function denPlneniText(vydano: string | null | undefined): string {
  if (!vydano || Number.isNaN(new Date(vydano).getTime())) return "";
  const [r, m, d] = denVPraze(vydano).split("-").map(Number);
  return `plnění ${d}. ${m}. ${r}`;
}

/** Řádek za celou zakázku: „Zakázka SRV… · plnění 3. 12. 2026 · iPhone 13 · Výměna displeje, Baterie“. */
export function nazevRadkuZakazky(z: ZakazkaProSouhrn, vydano?: string | null): string {
  const opravy = z.opravy.map((o) => o.name).join(", ");
  return oriznout([oznaceniZakazky(z), denPlneniText(vydano), z.deviceLabel?.trim(), opravy].filter(Boolean).join(" · "));
}

/**
 * Položka za jednu opravu – stejně jako faktura z detailu zakázky: hodinová
 * práce jde jako hodiny × sazba (jednotka h), ostatní 1 ks za cenu opravy.
 */
export function polozkaZOpravy(o: OpravaZakazky, predpona: string, dph: NastaveniDph): InvoiceLineItem {
  const hodinova = o.type === "hourly" && (o.hodiny ?? 0) > 0;
  const nazev = o.type === "hourly" && o.technik ? `${o.name} (${o.technik})` : o.name;
  return {
    name: oriznout(`${predpona} · ${nazev}`),
    qty: hodinova ? o.hodiny! : 1,
    unit: o.type === "hourly" ? "h" : "ks",
    ...cenyRadku(hodinova ? o.sazba ?? 0 : o.price ?? 0, dph),
    vat_rate: dph.sazba,
  };
}

/**
 * Položky jednotlivé faktury za jednu zakázku – tlačítko „Vystavit fakturu“
 * v detailu zakázky i automatická faktura při změně stavu.
 *
 * Každá oprava je řádek „iPhone 13 · Výměna displeje“ (hodinová práce jako
 * hodiny × sazba), sleva zakázky záporný řádek „Sleva“. Součet je tedy
 * konečná cena zakázky po slevě – totéž, co zákazník vidí v zakázce, na
 * zakázkovém listu i v pokladně. Ceny jdou bez DPH (s `cenySDph` se daň
 * vyjme), jako u souhrnné faktury.
 */
export function polozkyFakturyZeZakazky(z: Pick<ZakazkaProSouhrn, "deviceLabel" | "opravy" | "discountType" | "discountValue">, dph: NastaveniDph): InvoiceLineItem[] {
  const out: InvoiceLineItem[] = z.opravy.map((o) => {
    const hodinova = o.type === "hourly" && (o.hodiny ?? 0) > 0;
    const nazev = o.type === "hourly" && o.technik ? `${o.name} (${o.technik})` : o.name;
    return {
      name: nazevPolozkySModelem(z.deviceLabel, nazev),
      qty: hodinova ? o.hodiny! : 1,
      unit: o.type === "hourly" ? "h" : "ks",
      ...cenyRadku(hodinova ? o.sazba ?? 0 : o.price ?? 0, dph),
      vat_rate: dph.sazba,
    };
  });
  const sleva = castkaSlevy(hruba(z.opravy), z.discountType, z.discountValue);
  if (sleva > 0) {
    const popis = z.discountType === "percentage" && (z.discountValue ?? 0) > 0 ? `Sleva ${String(z.discountValue).replace(".", ",")} %` : "Sleva";
    out.push({ name: popis, qty: 1, unit: "ks", ...cenyRadku(-sleva, dph), vat_rate: dph.sazba });
  }
  return out;
}

/**
 * Položky souhrnné faktury.
 *
 * Výchozí: jeden řádek za zakázku s cenou po slevě. S `rozpad` jde každá
 * oprava zvlášť a sleva zakázky jako záporný řádek pod ní – součet za
 * zakázku je stejný, jen je vidět, z čeho se skládá.
 */
export function sestavPolozky(vybrane: Kandidat[], dph: NastaveniDph, rozpad = false): InvoiceLineItem[] {
  const out: InvoiceLineItem[] = [];
  for (const k of vybrane) {
    const z = k.zakazka;
    if (!rozpad || z.opravy.length === 0) {
      out.push({ name: nazevRadkuZakazky(z, k.vydano), qty: 1, unit: "ks", ...cenyRadku(k.cena, dph), vat_rate: dph.sazba });
      continue;
    }
    const predpona = [oznaceniZakazky(z), denPlneniText(k.vydano), z.deviceLabel?.trim()].filter(Boolean).join(" · ");
    for (const o of z.opravy) out.push(polozkaZOpravy(o, predpona, dph));
    if (k.sleva > 0) {
      out.push({ name: oriznout([oznaceniZakazky(z), denPlneniText(k.vydano), "Sleva"].filter(Boolean).join(" · ")), qty: 1, unit: "ks", ...cenyRadku(-k.sleva, dph), vat_rate: dph.sazba });
    }
  }
  return out;
}

/** Vazby pro `invoice_tickets`: zakázka a její konečná cena. */
export function vazbyZVyberu(vybrane: Kandidat[]): { ticket_id: string; castka: number }[] {
  return vybrane.map((k) => ({ ticket_id: k.zakazka.id, castka: k.cena }));
}

export type SouhrnVyberu = {
  pocet: number;
  /** Součet konečných cen zakázek (co zákazník vidí u zakázek). */
  soucetZakazek: number;
  /** Součty faktury z položek – stejný výpočet jako editor. */
  faktura: InvoiceTotals;
};

export function souhrnVyberu(vybrane: Kandidat[], polozky: InvoiceLineItem[], mena = "CZK"): SouhrnVyberu {
  return {
    pocet: vybrane.length,
    soucetZakazek: naHalere(vybrane.reduce((s, k) => s + k.cena, 0)),
    faktura: computeTotals(polozky, mena),
  };
}
