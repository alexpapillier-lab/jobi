/**
 * Co zákaznický portál vydává ven.
 *
 * Portál je jediná stránka Jobi, kterou otevře kdokoli s odkazem, bez
 * přihlášení. Za tokenem jsou osobní údaje zákazníka, ceny a podpis
 * převzetí – a v `tickets` leží vedle nich i věci, které zákazník vidět
 * nesmí: telefon a e-mail zákazníka, IMEI, kód zámku, interní diagnostika,
 * u položek oprav nákupní cena (`costs`) a jméno technika.
 *
 * Proto je skládání odpovědi tady, a ne v těle `serve` v portal-ticket:
 * `_shared` umí spustit i vitest, takže nad **stejným** kódem, jaký běží
 * na serveru, hlídá test, že se do odpovědi nedostane nic navíc. Kdo přidá
 * sloupec do `TICKET_COLUMNS`, srazí se s testem, který porovnává přesný
 * seznam klíčů odpovědi.
 *
 * Sem se nesmí dostat nic, co sahá na síť nebo na Deno – čtení z databáze
 * zůstává v portal-ticket/index.ts.
 */
import { nazevZarizeniZakazky } from "./zarizeniZakazky.ts";
import { buildSpayd } from "./spayd.ts";
import { cenaZakazky, type TypSlevy } from "./penize.ts";
import { radkyPoli, typyZarizeniZConfigu, type HodnotyPoli } from "./obory.ts";
import { stavProPortal, jeVydanoNeboZruseno } from "./portalStav.ts";

/**
 * Sloupce `tickets`, které portál vůbec načítá. Nic mimo tenhle seznam
 * k odpovědi nemá přístup.
 */
export const TICKET_COLUMNS_ZAKLAD =
  "id, service_id, code, status, notes, created_at, expected_completion_at, " +
  "title, device_label, device_brand, device_model, estimated_price, performed_repairs, " +
  "diagnostic_photos, diagnostic_photos_before, discount_type, discount_value, " +
  "handoff_method, handback_method, quote_amount, quote_items, quote_note, quote_status, " +
  "quote_sent_at, quote_decided_at, intake_signature_url, intake_signed_at, branch_id, " +
  "portal_last_opened_at";

/**
 * Totéž plus platnost odkazu. Sloupec přidává migrace `portal_platnost_odkazu`;
 * dokud nasazená není, select s ním skončí chybou a portál se přepne na
 * `TICKET_COLUMNS_ZAKLAD` (viz `loadTicket`). Nasazení funkce a migrace se tak
 * nemusí trefit do stejné minuty – při opačném pořadí by portál přestal
 * vydávat cokoli a zákazník by neměl jinou cestu k zakázce.
 */
export const TICKET_COLUMNS = `${TICKET_COLUMNS_ZAKLAD}, portal_token_expires_at, location_branch_id, transit_shipment_id, firma_id, device_type, device_fields, status_changed_at`;

export type TicketRow = {
  id: string;
  service_id: string;
  branch_id?: string | null;
  /** Firma (IČO) zakázky – migrace 20261203190000; null = hlavní firma. */
  firma_id?: string | null;
  /** Typ zařízení a vlastní pole – migrace 20261215100000 (jen v TICKET_COLUMNS). */
  device_type?: string | null;
  device_fields?: unknown;
  code: string | null;
  status: string;
  notes: string | null;
  created_at: string;
  expected_completion_at: string | null;
  /** Název zařízení, jak ho servis vidí v zakázce. Ven jde jen přes deviceLabel(). */
  title?: string | null;
  device_label: string | null;
  device_brand: string | null;
  device_model: string | null;
  estimated_price: number | string | null;
  performed_repairs: unknown;
  diagnostic_photos: unknown;
  diagnostic_photos_before: unknown;
  discount_type: string | null;
  discount_value: number | string | null;
  handoff_method: string | null;
  handback_method: string | null;
  quote_amount: number | string | null;
  quote_items: unknown;
  quote_note: string | null;
  quote_status: string;
  quote_sent_at: string | null;
  quote_decided_at: string | null;
  intake_signature_url: string | null;
  intake_signed_at: string | null;
  portal_last_opened_at?: string | null;
  /** Do kdy odkaz platí. NULL = odkazy založené před zavedením platnosti, ty nevyprší. */
  portal_token_expires_at?: string | null;
  /** Zásilky mezi pobočkami: kde zařízení fyzicky je / jestli cestuje (migrace zasilky_mezi_pobockami). */
  location_branch_id?: string | null;
  transit_shipment_id?: string | null;
  /** Kdy zakázka přešla do aktuálního stavu (migrace zakazka_ve_stavu_od). Ven jen přes `progress`. */
  status_changed_at?: string | null;
};

export type StavRow = { key: string; label: string; bg: string | null; fg: string | null; is_final: boolean } | null;

export type PobockaRow = {
  name: string;
  phone: string | null;
  email: string | null;
  address_street: string | null;
  address_city: string | null;
  address_zip: string | null;
  opening_hours: string | null;
  is_default: boolean;
  company_name: string | null;
  ico: string | null;
  bank_account: string | null;
  iban: string | null;
} | null;

/** Firma zakázky (Nastavení → Firmy): v portálu název, IČO, sídlo a účet pro QR platbu. */
export type FirmaRow = {
  nazev: string;
  bank_account: string | null;
  iban: string | null;
  ico?: string | null;
  dic?: string | null;
  adresa_ulice?: string | null;
  adresa_mesto?: string | null;
  adresa_psc?: string | null;
} | null;

export type Repair = { name: string; price: number };

// ---------------------------------------------------------------------------
// Pomocné

export function toNumber(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

export function stringArray(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.filter((x): x is string => typeof x === "string" && x.length > 0);
}

/**
 * Z položky opravy vezme JEN název a cenu.
 *
 * V `performed_repairs` i `quote_items` sedí vedle ceny i `costs` (nákupní
 * cena, tedy marže servisu), `technik` a `sazba`. Kdyby se položky poslaly
 * tak, jak jsou, zákazník by v odpovědi četl, kolik na něm servis vydělá.
 */
export function parseRepairs(v: unknown): Repair[] {
  if (!Array.isArray(v)) return [];
  const out: Repair[] = [];
  for (const r of v) {
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    out.push({
      name: typeof o.name === "string" ? o.name : "",
      price: toNumber(o.price) ?? 0,
    });
  }
  return out;
}

/**
 * Konečná cena zakázky – sdílený vzorec (_shared/penize.ts), shodný
 * s `konecnaCena` v aplikaci. Číslo odsud vidí zákazník v portálu a nese
 * ho i QR platba, takže se od karty zakázky nesmí lišit ani o haléř.
 */
export function computeFinalPrice(repairs: Repair[], discountType: string | null, discountValue: number | null): number {
  return cenaZakazky(repairs, discountType as TypSlevy, discountValue);
}

export function deviceLabel(t: TicketRow): string {
  return nazevZarizeniZakazky(t);
}

export function strOrNull(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

/**
 * Vypršel odkaz?
 *
 * Bez data platnosti (odkazy z doby před jejím zavedením) platí dál – zákazník
 * s rozdělanou zakázkou nesmí ze dne na den přijít o jedinou cestu k ní.
 */
export function odkazVyprsel(t: Pick<TicketRow, "portal_token_expires_at">, ted: Date = new Date()): boolean {
  const s = t.portal_token_expires_at;
  if (!s) return false;
  const d = new Date(s);
  return !Number.isNaN(d.getTime()) && d.getTime() <= ted.getTime();
}

/**
 * Smí portál zakázku vůbec vydat?
 *
 * Tři důvody odvolání přístupu na jednom místě, aby se daly otestovat bez
 * databáze a aby žádný z nich nešlo omylem vynechat:
 *  - zakázka neexistuje (neznámý token) nebo je v koši,
 *  - odkazu vypršela platnost,
 *  - servis vypnul majitel aplikace. Edge funkce běží pod `service_role`,
 *    takže databázová hradba (`vypnute_servisy()`) na ni neplatí a kontrola
 *    musí být v kódu.
 *
 * `servisAktivni === null` znamená „nepodařilo se zjistit“ – v tom případě se
 * zakázka vydá. Portál je pro zákazníka jediná cesta k jeho zakázce a výpadek
 * dotazu na `services` ho o ni nesmí připravit; vypnutí servisu je stav, který
 * hlídá i účtování, ne bezpečnostní hradba proti útočníkovi.
 *
 * Volající na všechny tři případy odpovídá stejným „Odkaz není platný.“, aby
 * se přes portál nedalo zjišťovat, co existuje a který servis je vypnutý.
 */
export function smiVydatZakazku(
  ticket: Pick<TicketRow, "portal_token_expires_at"> | null | undefined,
  servisAktivni: boolean | null | undefined,
  ted: Date = new Date(),
): boolean {
  if (!ticket) return false;
  if (odkazVyprsel(ticket, ted)) return false;
  if (servisAktivni === false) return false;
  return true;
}

export type Zdroje = {
  ticket: TicketRow;
  stav: StavRow;
  /** `service_settings.config` servisu. */
  config: Record<string, unknown>;
  /** `services.name` – použije se, když firemní ani pobočkový název nejsou vyplněné. */
  nazevServisu: string | null;
  pobocka: PobockaRow;
  /** Firma zakázky; bez ní hlavní firma / pobočka jako dřív. */
  firma?: FirmaRow;
  /** Servis má další firmy (víc IČO) – portál pak ukazuje IČO a sídlo, kdo zakázku přijímá. */
  viceFirem?: boolean;
  /** Zakázka má zaplacenou fakturu – portál už k platbě nevybízí. */
  zaplaceno?: boolean;
};

/** Zdroje, ze kterých se skládá název a kontakt servisu (bez dat zakázky). */
export type ZdrojeServisu = Pick<Zdroje, "config" | "nazevServisu" | "pobocka" | "firma" | "viceFirem">;

/**
 * Název, kontakt a účet servisu tak, jak je vidí zákazník: firma zakázky
 * a pobočka mají přednost před údaji servisu.
 */
export function udajeServisu(z: ZdrojeServisu) {
  const branch = z.pobocka;
  const branchHasAddress = !!(branch && (strOrNull(branch.address_street) || strOrNull(branch.address_city) || strOrNull(branch.address_zip)));
  const cd = (z.config.companyData && typeof z.config.companyData === "object"
    ? z.config.companyData
    : {}) as Record<string, unknown>;
  // Pobočka jako vlastní subjekt: název a účet pobočky mají přednost před firemními.
  // Firma zakázky (víc IČO v servisu) má přednost: platí se na její účet.
  const firma = z.firma ?? null;
  const serviceName = (firma && strOrNull(firma.nazev)) ?? (branch && strOrNull(branch.company_name)) ?? strOrNull(cd.name) ?? strOrNull(z.nazevServisu) ?? "";
  const branchHasBank = !!(branch && (strOrNull(branch.bank_account) || strOrNull(branch.iban)));

  // Kdo zakázku přijímá (podpis převzetí, patička): IČO a sídlo firmy zakázky
  // (víc IČO v servisu, migrace 20270115100000), jinak hlavní firmy z Údajů
  // firmy – stejně jako na zakázkovém listu. Sídlo firmy bez vlastní adresy
  // = adresa provozovny (companyDataForFirma).
  // Pobočka s vlastním IČO (vlastní subjekt) bez firmy zakázky: zakázkový list
  // nese název, IČO i adresu pobočky (companyDataForBranch), portál musí
  // ukázat totéž – dřív stál název pobočky vedle IČO hlavní firmy. V servisu
  // s jednou firmou se IČO neukazuje vůbec, tedy ani IČO pobočky.
  const adresa = (ulice: unknown, mesto: unknown, psc: unknown) =>
    [strOrNull(ulice), [strOrNull(psc), strOrNull(mesto)].filter(Boolean).join(" ")].filter(Boolean).join(", ") || null;
  const adresaProvozovny = branchHasAddress
    ? adresa(branch!.address_street, branch!.address_city, branch!.address_zip)
    : adresa(cd.addressStreet, cd.addressCity, cd.addressZip);
  // Servis s jednou firmou: beze změny (IČO a sídlo v portálu nebyly).
  const ukazatSubjekt = !!firma || z.viceFirem === true;
  // Pobočka se stejným IČO jako hlavní firma je táž firma (jen jiná provozovna) – sídlo zůstává firmy.
  const cislice = (v: unknown) => String(v ?? "").replace(/\D/g, "");
  const icoPobocky = !firma && branch && cislice(branch.ico) !== cislice(cd.ico) ? strOrNull(branch.ico) : null;
  const ico = !ukazatSubjekt ? null : firma ? strOrNull(firma.ico) : (icoPobocky ?? strOrNull(cd.ico));
  const sidlo = !ukazatSubjekt
    ? null
    : firma
      ? (adresa(firma.adresa_ulice, firma.adresa_mesto, firma.adresa_psc) ?? adresaProvozovny)
      : icoPobocky
        ? adresaProvozovny
        : adresa(cd.addressStreet, cd.addressCity, cd.addressZip) ?? adresaProvozovny;

  return {
    name: serviceName,
    ico,
    sidlo,
    // Název pobočky jen u vedlejších poboček – u výchozí („Hlavní pobočka“) by za názvem servisu jen překážel.
    branch: branch && !branch.is_default ? strOrNull(branch.name) : null,
    openingHours: branch ? strOrNull(branch.opening_hours) : null,
    phone: (branch && strOrNull(branch.phone)) ?? strOrNull(cd.phone),
    email: (branch && strOrNull(branch.email)) ?? strOrNull(cd.email),
    website: strOrNull(cd.website),
    addressStreet: branchHasAddress ? strOrNull(branch!.address_street) : strOrNull(cd.addressStreet),
    addressCity: branchHasAddress ? strOrNull(branch!.address_city) : strOrNull(cd.addressCity),
    addressZip: branchHasAddress ? strOrNull(branch!.address_zip) : strOrNull(cd.addressZip),
    bankAccount: firma ? strOrNull(firma.bank_account) : branchHasBank ? strOrNull(branch!.bank_account) : strOrNull(cd.bankAccount),
    iban: firma ? strOrNull(firma.iban) : branchHasBank ? strOrNull(branch!.iban) : strOrNull(cd.iban),
  };
}

/**
 * Odkaz vypršel: zákazník dostane jen to, jak se servisu ozvat.
 *
 * Nic ze zakázky (zařízení, ceny, fotky, stav) ani účet pro platbu. Odkaz
 * vyprší až u uzavřené zakázky, takže kdo ho má, dostal ho od servisu;
 * kontakt na servis je stejně veřejný (web, Google). Zneplatněný odkaz
 * (servis vytvořil nový) dál končí obecným „Odkaz není platný.“ – token
 * v databázi už není a nic se z něj zjistit nedá.
 */
export function kontaktPoVyprseni(z: ZdrojeServisu) {
  const s = udajeServisu(z);
  return {
    ok: false as const,
    expired: true as const,
    error: "Platnost odkazu vypršela.",
    service: {
      name: s.name,
      branch: s.branch,
      openingHours: s.openingHours,
      phone: s.phone,
      email: s.email,
      website: s.website,
      addressStreet: s.addressStreet,
      addressCity: s.addressCity,
      addressZip: s.addressZip,
    },
  };
}

/**
 * Odpověď pro zákazníka. Čistá funkce – co není tady, portál nevydá.
 */
export function sestavPayload(z: Zdroje) {
  const t = z.ticket;

  // Zákazníkovi jde jen „uzavřeno / neuzavřeno“; interní název a barva
  // stavu jsou pracovní členění servisu a na portál nepatří.
  const status = { isFinal: z.stav?.is_final === true };
  /* Krok pro zákazníka – jen když ho servis zapnul a stav nemá skrytý
     (_shared/portalStav.ts). Ven jde jen krok a datum, nikdy klíč, název
     ani barva stavu; skrytý stav vypadá stejně jako vypnutá funkce. */
  const stavKrok = stavProPortal(z.config, z.stav, t.status_changed_at);
  const progress = stavKrok ? { step: stavKrok.krok, since: stavKrok.od } : null;

  const service = udajeServisu(z);

  const repairs = parseRepairs(t.performed_repairs);
  const discountValue = toNumber(t.discount_value);
  const discount =
    t.discount_type && discountValue !== null ? { type: t.discount_type, value: discountValue } : null;
  const totalPrice = computeFinalPrice(repairs, t.discount_type, discountValue);
  const quoteAmount = toNumber(t.quote_amount);

  /* Zásilky mezi pobočkami: zákazník se nedozví, na které pobočce zařízení
     je (to je interní věc), jen že je v opravně a ne na místě, kde ho podal.
     Jen se zapnutým modulem a volbou zasilky_portal. */
  const mimoPobocku = !!t.transit_shipment_id || (!!t.location_branch_id && t.location_branch_id !== (t.branch_id ?? null));
  const locationNote =
    z.config.zasilky === true && z.config.zasilky_portal !== false && mimoPobocku
      ? "Zařízení je v opravně. K vyzvednutí bude na pobočce, kde jste ho předali."
      : null;

  const ticket = {
    code: t.code ?? "",
    createdAt: t.created_at,
    expectedCompletionAt: t.expected_completion_at,
    deviceLabel: deviceLabel(t),
    // Jen pole, která má servis u typu zapnutá pro portál; citlivá nikdy.
    deviceFields: radkyPoli(
      typyZarizeniZConfigu(z.config, true),
      t.device_type,
      t.device_fields && typeof t.device_fields === "object" && !Array.isArray(t.device_fields) ? (t.device_fields as HodnotyPoli) : null,
      "portal",
    ).map((r) => ({ label: r.nazev, value: r.hodnota })),
    requestedRepair: t.notes ?? "",
    status,
    progress,
    locationNote,
    photosBefore: stringArray(t.diagnostic_photos_before),
    photos: stringArray(t.diagnostic_photos),
    performedRepairs: repairs,
    discount,
    totalPrice,
    estimatedPrice: toNumber(t.estimated_price),
    quote: nabidkaPropadla(z.config, z.stav, t.quote_status) ? { amount: null, items: [], note: null, status: "none", sentAt: null, decidedAt: null } : {
      amount: quoteAmount,
      // Rozpis nabídky – zákazník má vidět, za co platí, ne jen součet.
      items: parseRepairs(t.quote_items),
      note: t.quote_note,
      status: t.quote_status ?? "none",
      sentAt: t.quote_sent_at,
      decidedAt: t.quote_decided_at,
    },
    intakeSignedAt: t.intake_signed_at,
    intakeSignatureUrl: t.intake_signature_url,
    handoffMethod: t.handoff_method,
    handbackMethod: t.handback_method,
  };

  /* Platba = stejná částka, jakou zákazník vidí v kartě „Cena opravy“:
     - nabídka čeká na schválení → žádná platba (platit předem za něco, o čem
       se ještě rozhoduje, nedává smysl, a cena se může změnit),
     - jsou provedené opravy → jejich konečná cena (podle ní je i faktura),
     - jinak schválená nabídka, kterou servis ještě nepřenesl do oprav.
     Dřív měla schválená nabídka přednost vždy, takže po slevě nebo úpravě
     oprav ukazovala karta jednu částku a QR platba pod ní jinou. */
  let amount: number | null = null;
  // Vydaná nebo zrušená zakázka: „Zaplatit předem“ by vybízelo zaplatit podruhé.
  // „Opraveno“ a „Dokončeno“ platbu nechávají – tam zákazník teprve přijde.
  if (z.zaplaceno === true || jeVydanoNeboZruseno(z.config, z.stav) || t.quote_status === "sent") amount = null;
  else if (totalPrice > 0) amount = totalPrice;
  else if (t.quote_status === "approved" && quoteAmount !== null && quoteAmount > 0) amount = quoteAmount;

  let payment: { amount: number; vs: string; spayd: string | null } | null = null;
  if (amount !== null && (service.iban || service.bankAccount)) {
    const vs = (t.code ?? "").replace(/\D/g, "").slice(-10);
    payment = {
      amount,
      vs,
      spayd: buildSpayd({
        iban: service.iban,
        bankAccount: service.bankAccount,
        amount,
        vs,
        message: `Zakazka ${t.code ?? ""}`.trim(),
      }),
    };
  }

  return { ok: true as const, ticket, service, payment };
}

// ---------------------------------------------------------------------------
// Rozhodnutí o nabídce: o čem zákazník rozhodoval

/**
 * Neschválená nabídka u vydané nebo zrušené zakázky. Není o čem rozhodovat:
 * portál ji neukáže a funkce rozhodnutí nepřijme. Dřív zákazník dál viděl
 * „Potřebujeme vaše vyjádření“ a mohl schválit opravu, která už neproběhne.
 */
export function nabidkaPropadla(config: Record<string, unknown> | null | undefined, stav: StavRow, quoteStatus: string | null): boolean {
  return quoteStatus === "sent" && jeVydanoNeboZruseno(config, stav);
}

/**
 * Změnil servis nabídku od chvíle, kdy ji zákazník viděl?
 *
 * Portál obnovuje data jednou za minutu. Když servis mezitím nabídku zruší
 * a pošle novou (jiná částka, jiné položky), zůstává `quote_status = 'sent'`
 * a zákazník, který má otevřenou starou verzi, by kliknutím „Potvrdit“
 * u textu „souhlasíte s opravou za 3 000 Kč“ schválil nabídku za 5 000 Kč.
 * Portál proto posílá částku a čas odeslání nabídky, kterou zákazník viděl,
 * a server je porovná s tím, co je v zakázce.
 *
 * Starší portál (z keše prohlížeče) tyhle údaje neposílá – pak se nic
 * neporovnává a platí dosavadní chování, aby rozhodnutí neselhalo úplně.
 */
export function nabidkaSeZmenila(
  t: Pick<TicketRow, "quote_amount" | "quote_sent_at">,
  videl: { quoteAmount?: unknown; quoteSentAt?: unknown },
): boolean {
  if (videl.quoteAmount !== undefined) {
    const videnaCastka = toNumber(videl.quoteAmount);
    const castka = toNumber(t.quote_amount);
    if (videnaCastka === null || castka === null || Math.abs(videnaCastka - castka) > 0.005) return true;
  }
  if (videl.quoteSentAt !== undefined) {
    const videno = typeof videl.quoteSentAt === "string" ? new Date(videl.quoteSentAt).getTime() : NaN;
    const odeslano = t.quote_sent_at ? new Date(t.quote_sent_at).getTime() : NaN;
    if (Number.isNaN(videno) || Number.isNaN(odeslano) || videno !== odeslano) return true;
  }
  return false;
}

/**
 * Co přesně zákazník schválil nebo zamítl – ukládá se k rozhodnutí
 * (`quote_decision_meta`, událost v `ticket_portal_events`). Bez toho doklad
 * „pro případ sporu“ obsahuje čas a IP, ale ne částku: když servis nabídku
 * později změní, z dokladu nejde poznat, k čemu se zákazník vyjádřil.
 */
export function predmetRozhodnuti(t: Pick<TicketRow, "quote_amount" | "quote_sent_at" | "quote_items">) {
  return {
    quoteAmount: toNumber(t.quote_amount),
    quoteSentAt: t.quote_sent_at ?? null,
    quoteItems: parseRepairs(t.quote_items),
  };
}

// ---------------------------------------------------------------------------
// Otisk akce zákazníka

/**
 * Hlavička `User-Agent` chodí od klienta a nikdo ji neomezuje: brána pustí
 * i šestnáct kilobajtů. Bez zkrácení by se to celé uložilo do
 * `quote_decision_meta` a `ticket_portal_events.meta`, tedy do jsonb, který
 * se pak vykresluje v zakázce. Na rozpoznání prohlížeče stačí 300 znaků.
 */
export const MAX_USER_AGENT = 300;

export function otiskAkce(ip: string | null, userAgent: string | null, note: string | null) {
  return {
    ip,
    userAgent: typeof userAgent === "string" ? userAgent.slice(0, MAX_USER_AGENT) : null,
    note: note || null,
  };
}
