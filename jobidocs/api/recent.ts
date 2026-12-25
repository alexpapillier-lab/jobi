/**
 * Poslední zakázky, reklamace a faktury servisu ze Supabase – pro náhled
 * na reálných datech v editoru. Mapování řádků tabulek na DocumentData
 * odpovídá tomu, co posílá Jobi (src/lib/documentData.ts).
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { DocType, DocumentData, LineItem, Party } from "../core/index.js";
import { delkaZarukyOpravy, jeZakazkaFirmy, nastaveniZarukyZConfigu, zarukaZeZakazky, zarukaZMesicu, type NastaveniZarukyOpravy } from "../core/zaruka.js";
import type { SupabaseAuth } from "./documentsStore.js";

type Rec = Record<string, unknown>;
const s = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const n = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

export type RecentDocument = { id: string; label: string; data: DocumentData };

function address(street: unknown, city: unknown, zip: unknown): string | undefined {
  const out = [s(street), [s(zip), s(city)].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  return out || undefined;
}

/** Nastavení servisu, které se do dokladu promítá a v řádku zakázky není. */
export type NastaveniNahledu = {
  /** Výchozí záruka z Nastavení servisu; chybí = nepodařilo se načíst. */
  zaruka?: NastaveniZarukyOpravy;
  /** Vlastní délky záruky oprav z ceníku (id → měsíce). */
  zarukyOprav?: Map<string, number | null>;
  /** Servis je plátce DPH; `false` vypne rekapitulaci DPH. */
  vatPayer?: boolean;
  /**
   * Id majitele aplikace (`null` = žádný není). Jeho jméno u hodinové práce
   * na doklad nejde (technikPrace v Jobi). Když ho náhled nezná (desktop,
   * `undefined`), jména techniků neukáže vůbec – radši o údaj míň než
   * jméno, které se tisknout nesmí.
   */
  rootOwnerId?: string | null;
};

const naHalere = (x: number) => Math.round(x * 100) / 100;

/**
 * Řádek tabulky `tickets` jako data dokladu.
 *
 * Musí dát totéž, co při skutečném tisku poskládá Jobi
 * (mapSupabaseTicketToTicketEx + ticketDocumentData) – jinak náhled
 * „Skutečné z jobi“ ukazuje jiný doklad, než jaký vyjede z tiskárny.
 * Shodu hlídá src/lib/nahledSkutecnaData.test.ts.
 */
export function ticketToData(row: Rec, service: Party, nastaveni: NastaveniNahledu = {}): DocumentData {
  const repairs = Array.isArray(row.performed_repairs) ? (row.performed_repairs as Rec[]) : [];
  const items: LineItem[] = repairs
    .filter((r) => r && s(r.name))
    .map((r) => {
      const cena = n(r.price);
      const hodiny = n(r.hodiny) ?? 0;
      if (r.type === "hourly" && hodiny > 0) {
        const kdo = nastaveni.rootOwnerId !== undefined && (!nastaveni.rootOwnerId || r.technikUserId !== nastaveni.rootOwnerId) ? s(r.technik) : undefined;
        return { name: kdo ? `${String(r.name)} (${kdo})` : String(r.name), qty: hodiny, unit: "h", unitPrice: n(r.sazba), total: cena };
      }
      return { name: String(r.name), qty: 1, unit: "ks", unitPrice: cena, total: cena };
    });
  const hasPrices = items.some((i) => i.total != null);
  const hruba = naHalere(items.reduce((sum, i) => sum + (i.total ?? 0), 0));
  const typSlevy = row.discount_type === "percentage" || row.discount_type === "amount" ? row.discount_type : undefined;
  const hodnotaSlevy = row.discount_value == null ? 0 : Number(row.discount_value);
  const maSlevu = !!typSlevy && Number.isFinite(hodnotaSlevy) && hodnotaSlevy > 0;
  const sleva = maSlevu && hruba > 0 ? Math.min(hruba, naHalere(typSlevy === "percentage" ? (hruba * hodnotaSlevy) / 100 : hodnotaSlevy)) : 0;
  const total = Math.max(0, naHalere(hruba - sleva));
  const photos = Array.isArray(row.diagnostic_photos) ? (row.diagnostic_photos as unknown[]).filter((u): u is string => typeof u === "string" && u.trim().length > 0) : [];
  const completed = s(row.completed_at);
  // Zapsaná u zakázky, jinak podle Nastavení – stejně jako tisk (src/lib/zarukaProTisk.ts).
  const mesicu = nastaveni.zaruka
    ? delkaZarukyOpravy(repairs as Array<{ name?: string; repairId?: string }>, (id) => nastaveni.zarukyOprav?.get(id), jeZakazkaFirmy(s(row.customer_ico)), nastaveni.zaruka)
    : undefined;
  const zaruka = zarukaZeZakazky(s(row.warranty_until), completed) ?? zarukaZMesicu(mesicu, completed);
  const loaner = row.loaner && typeof row.loaner === "object" ? (row.loaner as Rec) : null;
  const kontrola = row.test_checklist && typeof row.test_checklist === "object" ? (row.test_checklist as Rec) : null;
  const polozkyKontroly = kontrola && Array.isArray(kontrola.polozky) ? (kontrola.polozky as Rec[]) : [];
  const stavKontroly: Record<string, "ok" | "fail" | "skipped"> = { ok: "ok", chyba: "fail", neoverovano: "skipped" };
  return {
    number: s(row.code),
    service,
    customer: {
      name: s(row.customer_name),
      company: s(row.customer_company),
      ico: s(row.customer_ico),
      phone: s(row.customer_phone),
      email: s(row.customer_email),
      address: address(row.customer_address_street, row.customer_address_city, row.customer_address_zip),
      note: s(row.customer_info),
    },
    device: {
      // V tabulce je název zařízení ve sloupci `title` a požadavek zákazníka
      // v `notes` – dřív náhled ukazoval název zařízení jako popis závady.
      name: s(row.title),
      serial: s(row.device_serial) ?? s(row.device_imei),
      passcode: s(row.device_passcode),
      condition: s(row.device_condition),
      accessories: s(row.device_accessories),
      issue: s(row.notes),
      note: s(row.device_note),
      warrantyClaim: typeof row.warranty_claim === "boolean" ? row.warranty_claim : undefined,
      purchaseDate: s(row.purchase_date),
      purchaseProof: s(row.purchase_proof),
      findMyOff: typeof row.find_my_off === "boolean" ? row.find_my_off : undefined,
    },
    dates: { received: s(row.created_at), eta: s(row.expected_completion_at), completed, diagnosed: s(row.diagnostic_text) ? s(row.updated_at) ?? s(row.created_at) : undefined },
    handoff: { receive: s(row.handoff_method), return: s(row.handback_method) },
    items,
    discount: maSlevu ? { type: typSlevy!, value: hodnotaSlevy } : undefined,
    totals: { total: hasPrices ? total : undefined, estimated: n(row.estimated_price) || undefined, currency: "CZK", ...(nastaveni.vatPayer === false ? { vatPayer: false } : {}) },
    diagnostic: s(row.diagnostic_text),
    checklist:
      polozkyKontroly.length > 0
        ? {
            title: s(kontrola!.sablonaNazev),
            items: polozkyKontroly.map((p) => ({ text: String(p.text ?? ""), status: typeof p.stav === "string" ? stavKontroly[p.stav] ?? null : null, note: p.stav === "chyba" ? s(p.poznamka) : undefined })),
          }
        : undefined,
    loaner: loaner
      ? {
          name: s(loaner.nazev),
          serial: s(loaner.seriove),
          accessories: s(loaner.prislusenstvi),
          deposit: n(loaner.kauce) && n(loaner.kauce)! > 0 ? n(loaner.kauce) : undefined,
          lentAt: s(loaner.pujceno),
          returnedAt: s(loaner.vraceno),
          note: s(loaner.poznamka),
        }
      : undefined,
    // `notes` je požadavek zákazníka (device.issue) – jako poznámka by se tiskl dvakrát.
    photos,
    warranty: zaruka,
  };
}

/**
 * Zákroky reklamace z resolution_summary (JSON pole) jako řádky dokladu – jen
 * název a cena pro zákazníka. Interní náklad (cost) na doklad nejde; dřív se
 * pole tisklo celé jako poznámka. Psaný závěr zůstává poznámkou.
 */
function claimItems(raw: unknown): LineItem[] | undefined {
  const t = s(raw);
  if (!t?.startsWith("[")) return undefined;
  try {
    const arr = JSON.parse(t) as unknown;
    if (!Array.isArray(arr)) return [];
    return arr
      .filter((x): x is Rec => !!x && typeof x === "object" && !!s((x as Rec).name))
      .map((x) => ({ name: String(s(x.name)), qty: 1, unit: "ks", unitPrice: n(x.price), total: n(x.price) }));
  } catch {
    return [];
  }
}

/**
 * Řádek `warranty_claims` jako data dokladu – totéž, co při tisku skládá
 * claimDocumentData v Jobi (shodu hlídá src/lib/nahledSkutecnaData.test.ts).
 * Chybí jen elektronický podpis z webové objednávky.
 */
export function claimToData(row: Rec, service: Party, docType: "prijemka_reklamace" | "vydejka_reklamace" = "prijemka_reklamace", nastaveni: NastaveniNahledu = {}, kodPuvodni?: string): DocumentData {
  const items = claimItems(row.resolution_summary);
  const vydejka = docType === "vydejka_reklamace";
  const released = s(row.released_at) ?? (vydejka ? (s(row.completed_at) ?? new Date().toISOString()) : undefined);
  const mesicu = vydejka && items?.length && nastaveni.zaruka ? delkaZarukyOpravy([], () => null, jeZakazkaFirmy(s(row.customer_ico)), nastaveni.zaruka) : undefined;
  const reklamovane = (Array.isArray(row.claimed_repairs) ? (row.claimed_repairs as Rec[]) : []).map((o) => s(o?.name)).filter(Boolean);
  return {
    number: s(row.code),
    relatedNumber: kodPuvodni || undefined,
    service,
    customer: {
      name: s(row.customer_name),
      company: s(row.customer_company),
      ico: s(row.customer_ico),
      phone: s(row.customer_phone),
      email: s(row.customer_email),
      address: address(row.customer_address_street, row.customer_address_city, row.customer_address_zip),
    },
    device: {
      name: s(row.device_label) ?? s([s(row.device_brand), s(row.device_model)].filter(Boolean).join(" ")),
      serial: s(row.device_serial),
      imei: s(row.device_imei),
      passcode: s(row.device_passcode),
      condition: s(row.device_condition),
      accessories: s(row.device_accessories),
      issue: s(row.notes),
      note: s(row.device_note),
    },
    dates: { received: s(row.received_at) ?? s(row.created_at), released, completed: s(row.completed_at), eta: s(row.expected_completion_at) },
    handoff: { receive: s(row.handoff_method) },
    items: items ?? [],
    note: items ? undefined : s(row.resolution_summary),
    totals: { currency: "CZK" },
    warranty: zarukaZMesicu(mesicu, released),
    extra: { reklamovaneOpravy: reklamovane.join(", ") },
  };
}

const ZPUSOB_UHRADY: Record<string, string> = { cash: "hotově", card: "kartou", transfer: "převodem" };

/** Den úhrady v Praze, „22. 12. 2026“. */
function denUhrady(paidAt: string | undefined): string {
  if (!paidAt) return "";
  const d = new Date(paidAt);
  if (Number.isNaN(d.getTime())) return "";
  const [r, m, den] = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Prague", year: "numeric", month: "2-digit", day: "2-digit" }).format(d).split("-");
  return `${Number(den)}. ${Number(m)}. ${r}`;
}

/** Faktura z tabulek `invoices` a `invoice_items` – stejná pravidla jako fakturaDokument.ts v Jobi. */
export function invoiceToData(row: Rec, items: Rec[], service: Party, nastaveni: NastaveniNahledu = {}): DocumentData {
  const iban = (s(row.supplier_iban) ?? "").replace(/\s/g, "");
  const total = n(row.total) ?? 0;
  const vatPayer = nastaveni.vatPayer !== false;
  const kind = row.kind === "proforma" || row.kind === "credit_note" ? row.kind : "invoice";
  // Zaplacený doklad nemá QR platbu a říká to; dobropis se neplatí vůbec.
  const zaplaceno = row.status === "paid" && kind !== "credit_note";
  const uhrazeno = zaplaceno ? ["Uhrazeno", denUhrady(s(row.paid_at)), ZPUSOB_UHRADY[String(row.payment_method ?? "")] ?? ""].filter(Boolean).join(" ") + " – neplaťte." : undefined;
  return {
    title: kind === "proforma" ? "Zálohová faktura" : kind === "credit_note" ? "Dobropis" : vatPayer ? "Faktura – daňový doklad" : "Faktura",
    number: s(row.number),
    service: { ...service, name: s(row.supplier_name) ?? service.name, ico: s(row.supplier_ico) ?? service.ico, dic: s(row.supplier_dic) ?? service.dic, address: s(row.supplier_address) ?? service.address },
    customer: { name: s(row.customer_name), ico: s(row.customer_ico), dic: s(row.customer_dic), address: s(row.customer_address), email: s(row.customer_email), phone: s(row.customer_phone) },
    dates: { issued: s(row.issue_date), due: s(row.due_date), taxable: kind === "proforma" ? undefined : s(row.taxable_date) },
    items: [...items].sort((a, b) => (n(a.sort_order) ?? 0) - (n(b.sort_order) ?? 0)).map((it) => ({ name: String(it.name ?? ""), qty: n(it.qty), unit: s(it.unit), unitPrice: n(it.unit_price), vatRate: n(it.vat_rate), total: n(it.line_total) })),
    totals: { subtotal: n(row.subtotal), vat: n(row.vat_amount), total: n(row.total), rounding: n(row.rounding) || undefined, currency: s(row.currency) ?? "CZK", vatPayer },
    note: [uhrazeno, s(row.notes)].filter(Boolean).join("\n") || undefined,
    extra: { druhDokladu: kind, souvisejiciDoklad: "", uhrazeno: uhrazeno ?? "", uhrazenoDne: uhrazeno ? denUhrady(s(row.paid_at)) : "", zpusobUhrady: uhrazeno ? ZPUSOB_UHRADY[String(row.payment_method ?? "")] ?? "" : "" },
    payment: {
      account: s(row.supplier_bank_account),
      iban: s(row.supplier_iban),
      swift: s(row.supplier_swift),
      vs: s(row.variable_symbol),
      spayd: iban && total > 0 && !uhrazeno ? ["SPD*1.0", `ACC:${iban}`, `AM:${total.toFixed(2)}`, `CC:${s(row.currency) ?? "CZK"}`, s(row.variable_symbol) ? `X-VS:${s(row.variable_symbol)}` : "", `MSG:${kind === "proforma" ? "Zaloha" : "Faktura"} ${s(row.number) ?? ""}`].filter(Boolean).join("*") : undefined,
    },
  };
}

/**
 * Cesta v bucketu `diagnostic-photos` z uložené URL, nebo `null`.
 * Stejná úvaha jako v Jobi (src/lib/podepsaneFotky.ts) – sdílet jeden soubor
 * nejde, JobiDocs je samostatný balík.
 */
function cestaFotky(url: string): string | null {
  if (typeof url !== "string" || !url.trim() || url.startsWith("data:")) return null;
  try {
    const u = new URL(url);
    const m = u.pathname.match(/\/storage\/v1\/object\/(?:public|sign|authenticated)\/diagnostic-photos\/(.+)$/);
    return m ? decodeURIComponent(m[1]) : null;
  } catch {
    return null;
  }
}

/**
 * Podepíše odkazy na fotky v náhledu na reálných datech.
 *
 * Bucket s fotkami zákazníků není veřejný, takže uložená URL sama o sobě nic
 * nevydá – náhled šablony by ukázal prázdné rámečky. Podepisuje se tokenem
 * přihlášeného uživatele, takže se uplatní RLS: na cizí servis se odkaz
 * nevystaví ani tady.
 */
/**
 * Nejmenší tvar klienta, jaký podepisování potřebuje.
 *
 * Ne `ReturnType<typeof createClient>`: ten se bez typových parametrů rozpadne
 * na variantu s `never` a build Electronu na tom skončil chybou
 * („Type 'public' is not assignable to type 'never'“). Struktura navíc říká,
 * co funkce opravdu dělá – sahá jen na úložiště, ne na databázi.
 */
type KlientUloziste = {
  storage: {
    from(bucket: string): {
      createSignedUrls(
        cesty: string[],
        platnostSekund: number,
      ): Promise<{ data: Array<{ path?: string | null; signedUrl?: string | null }> | null; error: unknown }>;
    };
  };
};

async function podepsFotkyNahledu(
  sb: KlientUloziste,
  fotky: string[],
): Promise<string[]> {
  const cesty = fotky.map(cestaFotky);
  const kPodepsani = [...new Set(cesty.filter((c): c is string => c != null))];
  if (kPodepsani.length === 0) return fotky;
  try {
    // Náhled je otevřený, dokud si uživatel hraje se šablonou – hodina stačí.
    const { data, error } = await sb.storage.from("diagnostic-photos").createSignedUrls(kPodepsani, 3600);
    if (error || !data) return fotky;
    const podle = new Map<string, string>();
    for (const p of data) if (p?.path && p?.signedUrl) podle.set(p.path, p.signedUrl);
    return fotky.map((u, i) => {
      const c = cesty[i];
      return (c && podle.get(c)) || u;
    });
  } catch {
    return fotky;
  }
}

export async function loadRecent(serviceId: string, docType: DocType, service: Party, auth: SupabaseAuth, limit = 6): Promise<RecentDocument[]> {
  const sb = createClient(auth.supabaseUrl, auth.supabaseAnonKey, {
    global: { headers: { Authorization: `Bearer ${auth.supabaseAccessToken}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return loadRecentWithClient(sb, serviceId, docType, service, limit);
}

/**
 * Výchozí záruka a plátcovství DPH servisu. Když se nepodaří načíst, náhled
 * se vykreslí bez záruční doby a s DPH – nikdy kvůli tomu nespadne.
 */
async function nactiNastaveniNahledu(sb: Pick<SupabaseClient, "from">, serviceId: string): Promise<NastaveniNahledu> {
  const out: NastaveniNahledu = {};
  try {
    const { data, error } = await sb.from("service_settings").select("config").eq("service_id", serviceId).maybeSingle();
    if (!error) out.zaruka = nastaveniZarukyZConfigu((data as Rec | null)?.config as Rec | null);
  } catch {
    /* bez záruční doby */
  }
  try {
    const { data } = await sb.from("services").select("vat_payer").eq("id", serviceId).maybeSingle();
    if ((data as Rec | null)?.vat_payer === false) out.vatPayer = false;
  } catch {
    /* počítá se s plátcem */
  }
  return out;
}

/** Klient pro čtení posledních dokladů: databáze a podepisování fotek. */
export type KlientPoslednichDokladu = Pick<SupabaseClient, "from"> & KlientUloziste;

/**
 * Poslední doklady s hotovým klientem. Desktop si klienta zakládá z tokenu,
 * který mu poslalo Jobi (`loadRecent`); webová verze Jobi předá svého
 * přihlášeného klienta (src/lib/sablonyDokumentuWeb.ts).
 */
export async function loadRecentWithClient(sb: KlientPoslednichDokladu, serviceId: string, docType: DocType, service: Party, limit = 6, rootOwnerId?: string | null): Promise<RecentDocument[]> {
  try {
    const nastaveni: NastaveniNahledu = { ...(await nactiNastaveniNahledu(sb, serviceId)), rootOwnerId };
    if (docType === "faktura") {
      const { data } = await sb.from("invoices").select("*").eq("service_id", serviceId).is("deleted_at", null).order("created_at", { ascending: false }).limit(limit);
      const rows = (data ?? []) as Rec[];
      const out: RecentDocument[] = [];
      for (const row of rows) {
        const { data: items } = await sb.from("invoice_items").select("*").eq("invoice_id", String(row.id)).order("sort_order");
        out.push({ id: String(row.id), label: `${s(row.number) ?? "?"} · ${s(row.customer_name) ?? ""}`.trim(), data: invoiceToData(row, (items ?? []) as Rec[], service, nastaveni) });
      }
      return out;
    }
    if (docType === "prijemka_reklamace" || docType === "vydejka_reklamace") {
      const { data } = await sb.from("warranty_claims").select("*").eq("service_id", serviceId).order("created_at", { ascending: false }).limit(limit);
      const radky = (data ?? []) as Rec[];
      const kody = new Map<string, string>();
      const puvodni = [...new Set(radky.map((r) => s(r.source_ticket_id)).filter((x): x is string => !!x))];
      if (puvodni.length > 0) {
        const { data: zakazky } = await sb.from("tickets").select("id, code").eq("service_id", serviceId).in("id", puvodni);
        for (const z of (zakazky ?? []) as Rec[]) kody.set(String(z.id), s(z.code) ?? "");
      }
      return radky.map((row) => ({ id: String(row.id), label: `${s(row.code) ?? "?"} · ${s(row.customer_name) ?? ""} · ${s(row.device_label) ?? ""}`.trim(), data: claimToData(row, service, docType, nastaveni, kody.get(String(row.source_ticket_id))) }));
    }
    const { data } = await sb.from("tickets").select("*").eq("service_id", serviceId).is("deleted_at", null).order("created_at", { ascending: false }).limit(limit);
    const ids = [...new Set(((data ?? []) as Rec[]).flatMap((r) => (Array.isArray(r.performed_repairs) ? (r.performed_repairs as Rec[]) : []).map((o) => s(o?.repairId))))].filter((x): x is string => !!x && /^[0-9a-f-]{36}$/i.test(x));
    if (ids.length > 0) {
      const { data: opravy } = await sb.from("repairs").select("id, warranty_months").eq("service_id", serviceId).in("id", ids);
      nastaveni.zarukyOprav = new Map(((opravy ?? []) as Rec[]).map((r) => [String(r.id), n(r.warranty_months) ?? null]));
    }
    const zakazky = ((data ?? []) as Rec[]).map((row) => ({ id: String(row.id), label: `${s(row.code) ?? "?"} · ${s(row.customer_name) ?? ""} · ${s(row.title) ?? ""}`.trim(), data: ticketToData(row, service, nastaveni) }));
    for (const z of zakazky) {
      if (z.data.photos && z.data.photos.length > 0) z.data.photos = await podepsFotkyNahledu(sb, z.data.photos);
    }
    return zakazky;
  } catch {
    return [];
  }
}
