/**
 * JobiDocs core – typy.
 *
 * Čisté TypeScript bez závislosti na Node, Electronu nebo Reactu. Používá ho
 * editor (náhled), Electron (tisk) i webová verze Jobi (tisk z prohlížeče),
 * takže všude vzniká stejné HTML.
 *
 * Tři věci se tu potkávají:
 *  - DocumentData  … co se tiskne (data zakázky / reklamace / faktury z Jobi)
 *  - Template      … jak se to tiskne (bloky v toku + sloty v hlavičce a dole)
 *  - Brand / Theme … vzhled společný pro všechny dokumenty servisu
 */

/** Velikost textu názvu dokumentu („Zakázkový list“); číslo dokumentu se nemění. Bez hodnoty = střední. */
export type TitleSize = "s" | "m" | "l" | "xl";

export type DocType =
  | "zakazkovy_list"
  | "zarucni_list"
  | "diagnosticky_protokol"
  | "prijemka_reklamace"
  | "vydejka_reklamace"
  | "faktura"
  | "smlouva_zapujcka";

export const DOC_TYPES: DocType[] = [
  "zakazkovy_list",
  "zarucni_list",
  "diagnosticky_protokol",
  "prijemka_reklamace",
  "vydejka_reklamace",
  "faktura",
  "smlouva_zapujcka",
];

export const DOC_TYPE_LABELS: Record<DocType, string> = {
  zakazkovy_list: "Zakázkový list",
  zarucni_list: "Záruční list",
  diagnosticky_protokol: "Diagnostika zařízení",
  prijemka_reklamace: "Příjemka reklamace",
  vydejka_reklamace: "Výdejka reklamace",
  faktura: "Faktura",
  smlouva_zapujcka: "Smlouva o zápůjčce",
};

// ---------------------------------------------------------------------------
// Data dokumentu (posílá Jobi při tisku)
// ---------------------------------------------------------------------------

export type Party = {
  name?: string;
  /** Kontaktní osoba / majitel (u servisu „iSwap Repair Point – Jakub Zima“). */
  person?: string;
  company?: string;
  ico?: string;
  dic?: string;
  address?: string;
  phone?: string;
  email?: string;
  web?: string;
  /** Zápis v obchodním / živnostenském rejstříku (u servisu; firma zakázky). */
  registration?: string;
  /** Poznámka k zákazníkovi (customerInfo). */
  note?: string;
};

export type LineItem = {
  name: string;
  description?: string;
  qty?: number;
  unit?: string;
  unitPrice?: number;
  vatRate?: number;
  total?: number;
};

export type DocumentData = {
  /**
   * Nadpis dokladu, když se liší od názvu typu – „Faktura – daňový doklad“,
   * „Zálohová faktura“, „Dobropis“. Má přednost před textem v šabloně,
   * protože o druhu dokladu rozhodují data, ne vzhled.
   */
  title?: string;
  /** Číslo dokumentu: kód zakázky, reklamace nebo faktury. */
  number?: string;
  /** Související číslo (u reklamace původní zakázka, u faktury zakázka). */
  relatedNumber?: string;
  /** PIN zakázky pro zákaznický portál, pokud existuje. */
  pin?: string;
  /** Odkaz na zákaznický portál (stav zakázky online) – vzniká v Jobi při tisku. */
  portalUrl?: string;
  service: Party;
  customer?: Party;
  device?: {
    name?: string;
    brand?: string;
    model?: string;
    serial?: string;
    imei?: string;
    passcode?: string;
    condition?: string;
    accessories?: string;
    /** Požadovaná oprava / popis závady. */
    issue?: string;
    note?: string;
    /** Záruční (true) / pozáruční (false) oprava; undefined = neuvedeno. */
    warrantyClaim?: boolean;
    /** Datum nákupu zařízení (ISO) – podklad záruky. */
    purchaseDate?: string;
    /** Doklad o koupi (číslo účtenky, faktura). */
    purchaseProof?: string;
    /** Apple: Find My vypnuto při příjmu (true) / nevypnuto (false); undefined = netýká se. */
    findMyOff?: boolean;
    /** Vlastní pole zařízení podle typu („Číslo rámu: …, Najeto: 1 200 km“), jen ta viditelná na daném dokladu. */
    fields?: string;
  };
  /** Data jako ISO řetězce nebo už naformátovaná (renderer pozná). */
  dates?: {
    received?: string;
    eta?: string;
    completed?: string;
    diagnosed?: string;
    released?: string;
    issued?: string;
    due?: string;
    taxable?: string;
  };
  handoff?: { receive?: string; return?: string };
  items?: LineItem[];
  discount?: { type: "percentage" | "amount"; value: number };
  totals?: {
    subtotal?: number;
    vat?: number;
    total?: number;
    rounding?: number;
    /**
     * Rekapitulace po sazbách DPH – základ a daň zvlášť pro každou sazbu.
     *
     * Daňový doklad je musí uvádět po sazbách (§ 29 zákona o DPH). Bez toho
     * se na faktuře s 21% i 12% položkou vytiskl jeden slitý řádek „DPH“,
     * zatímco aplikace v editoru ukazovala oba – účetní si z dokladu
     * nedokázala rozpočítat daň zpátky.
     */
    vatBreakdown?: Array<{ rate: number; base: number; vat: number }>;
    currency?: string;
    /** false = servis není plátce DPH; DPH řádky se netisknou. */
    vatPayer?: boolean;
    estimated?: number;
  };
  diagnostic?: string;
  /** Kontrola po opravě: co technik ověřil před předáním (ok / fail / skipped). */
  checklist?: { title?: string; items: Array<{ text: string; status?: "ok" | "fail" | "skipped" | null; note?: string }> };
  note?: string;
  /** URL fotek (https nebo data URL). */
  photos?: string[];
  // Délka záruky je buď v měsících, nebo ve dnech – přepočet dnů na měsíce
  // by na papíře lhal („45 dnů“ není „1,5 měsíce“).
  warranty?: { months?: number; days?: number; until?: string; text?: string };
  /** Údaje zakázky, které nepatří zařízení ani datům dokladu. */
  ticket?: {
    /** Záruka na provedenou opravu platí do (ISO datum) – zapisuje Jobi při vydání zakázky. */
    warrantyUntil?: string;
  };
  /** Náhradní zařízení půjčené zákazníkovi na dobu opravy (smlouva o zápůjčce). */
  loaner?: { name?: string; serial?: string; accessories?: string; deposit?: number; lentAt?: string; returnedAt?: string; note?: string };
  payment?: { account?: string; iban?: string; swift?: string; vs?: string; spayd?: string };
  /**
   * Podpis zákazníka při převzetí zařízení do opravy (data URL – Jobi ho
   * před tiskem stáhne a vloží, odkaz by v PDF nevydržel). Ruční podpis
   * z dílny / portálu, jinak obrázek z elektronického odsouhlasení na webu.
   * Tiskne se v kolonce podpisu „předání do opravy“.
   */
  intakeSignature?: string;
  /**
   * Elektronické odsouhlasení zakázkového listu na webu servisu (objednávka
   * přes API Jobi). Bez obrázku podpisu se v kolonce podpisu vytiskne text
   * „Elektronicky odsouhlaseno … · ID … · formulář …“.
   */
  consent?: {
    id?: string;
    /** ISO čas odsouhlasení. */
    signedAt?: string;
    /** checkbox | drawn | sms_code | email_code | bankid | other */
    method?: string;
    /** Odkud souhlas přišel (web, formulář) – zdroj objednávky. */
    source?: string;
    signerName?: string;
    ip?: string;
    userAgent?: string;
    termsVersion?: string;
    /** Číslo objednávky v systému webu. */
    orderNumber?: string;
  };
  /** Cokoli dalšího, na co se dá v textu odkázat přes {{extra.klic}}. */
  extra?: Record<string, string>;
};

// ---------------------------------------------------------------------------
// Šablona
// ---------------------------------------------------------------------------

/** Řádek tabulky údajů: štítek + hodnota s proměnnými {{…}}. */
export type FieldRow = {
  id: string;
  label: string;
  value: string;
  /** Prázdný řádek se vynechá (výchozí true). */
  hideEmpty?: boolean;
};

export type ItemsColumn = "name" | "qty" | "unit" | "unitPrice" | "vatRate" | "total";

/** „hasItems“: blok se tiskne, jen když doklad má položky (např. záruční podmínky na výdejce reklamace, kde se nic neopravovalo). */
export type BlockWhen = "always" | "notEmpty" | "hasItems";

export type Block =
  | { id: string; type: "fields"; title?: string; rows: FieldRow[]; layout?: "grid" | "table"; when?: BlockWhen }
  | { id: string; type: "items"; title?: string; columns: ItemsColumn[]; showTotal?: boolean; when?: BlockWhen }
  | { id: string; type: "text"; title?: string; content: string; size?: "normal" | "small"; align?: "left" | "justify" | "center"; columns?: 1 | 2; when?: BlockWhen }
  | { id: string; type: "heading"; text: string; level?: 1 | 2 }
  | { id: string; type: "divider" }
  | { id: string; type: "spacer"; height: number }
  | { id: string; type: "columns"; left: Block[]; right: Block[] }
  | { id: string; type: "signature"; label: string; align?: "left" | "center" | "right"; width?: number; source?: SignatureSource }
  | { id: string; type: "photos"; title?: string; mode: "pages" | "grid"; when?: BlockWhen }
  | { id: string; type: "warranty"; title?: string; when?: BlockWhen }
  | { id: string; type: "vatSummary"; when?: BlockWhen }
  | { id: string; type: "payment"; title?: string; showQr?: boolean; when?: BlockWhen };

export type BlockType = Block["type"];

/**
 * Co se tiskne nad čarou podpisu: `intake` = podpis / elektronické
 * odsouhlasení zákazníka při převzetí do opravy (DocumentData.intakeSignature
 * a consent), `none` = prázdná kolonka k ručnímu podpisu. Bez hodnoty se to
 * u zakázkového listu pozná z popisku („předání do opravy“, „převzetí“) –
 * tak to funguje i v šablonách uložených před zavedením volby.
 */
export type SignatureSource = "intake" | "none";

/** Prvek ve slotu (hlavička / spodek stránky). */
export type SlotItem =
  | { id: string; type: "title"; text?: string; style?: "box" | "plain"; showNumber?: boolean; showDate?: boolean; size?: TitleSize }
  | { id: string; type: "brand"; showContact?: boolean }
  | { id: string; type: "logo"; height?: number }
  | { id: string; type: "stamp"; label?: string; height?: number }
  /** QR kód: `review` = odkaz na hodnocení ze Značky, `portal` = odkaz na stav zakázky online (z dat dokumentu). */
  | { id: string; type: "qr"; source?: "review" | "portal"; text?: string; size?: number }
  | { id: string; type: "signature"; label: string; width?: number; source?: SignatureSource }
  | { id: string; type: "text"; content: string; size?: "normal" | "small" }
  | { id: string; type: "contact" }
  | { id: string; type: "pageNumber" };

export type SlotItemType = SlotItem["type"];

export type HeaderSlot = "headerLeft" | "headerRight";
export type BottomSlot = "bottomLeft" | "bottomCenter" | "bottomRight";
export type SlotName = HeaderSlot | BottomSlot;

export const SLOT_NAMES: SlotName[] = ["headerLeft", "headerRight", "bottomLeft", "bottomCenter", "bottomRight"];

export const SLOT_LABELS: Record<SlotName, string> = {
  headerLeft: "Hlavička vlevo",
  headerRight: "Hlavička vpravo",
  bottomLeft: "Dole vlevo",
  bottomCenter: "Dole uprostřed",
  bottomRight: "Dole vpravo",
};

export type Template = {
  schemaVersion: 2;
  docType: DocType;
  page: {
    /** Okraje v mm. */
    margins: { top: number; right: number; bottom: number; left: number };
    /** onePage = zmenšovat písmo, dokud se dokument nevejde na jednu stranu. */
    fit: "onePage" | "auto";
    /** Základní velikost písma v pt. */
    fontSize: number;
  };
  slots: Record<SlotName, SlotItem[]>;
  blocks: Block[];
};

// ---------------------------------------------------------------------------
// Značka a motiv (per servis, společné pro všechny dokumenty)
// ---------------------------------------------------------------------------

export type Brand = {
  logoUrl?: string;
  stampUrl?: string;
  /** Předtištěný hlavičkový papír, sloučí se pod každou stranu. */
  letterheadPdfUrl?: string;
  reviewUrl?: string;
  reviewText?: string;
};

export type ThemeStyle = "modern" | "plain" | "form";

export type Theme = {
  /** Celkový vzhled: moderní (výchozí), strohý, formulář. */
  style: ThemeStyle;
  font: "roboto" | "inter" | "system";
  /** Barva rámečku nadpisu a linek nadpisů. */
  accent: string;
  /** Linky v tabulce údajů. */
  tableLines: "all" | "rows" | "none";
  /** Barevný nebo černobílý tisk (obrázky se převedou do šedi). */
  color: "color" | "bw";
};

/** Kompletní nastavení dokumentů servisu, uložené v service_document_settings.config.v2. */
export type DocumentsV2 = {
  schemaVersion: 2;
  brand: Brand;
  theme: Theme;
  templates: Partial<Record<DocType, Template>>;
};

// ---------------------------------------------------------------------------
// Render
// ---------------------------------------------------------------------------

export type RenderMode = "print" | "editor";

export type RenderOptions = {
  mode: RenderMode;
  /** V editoru: zástupné texty {{…}} místo hodnot. */
  showPlaceholders?: boolean;
  /**
   * Tisk z prohlížeče (webová verze), ne z JobiDocs.
   *
   * JobiDocs si papír řídí sám, takže se stránka může roztáhnout na plnou
   * výšku A4 a spodní řádek s podpisy sedí na spodním okraji. Prohlížeč
   * ale papír neřídí: Safari na iOS si z A4 ubere ~14 mm nahoře a ~34 mm
   * dole na vlastní hlavičku a patičku a `@page{margin:0}` to nezmění.
   * Rámec vysoký 296,6 mm se pak na zbylých ~249 mm nevejde a všechno,
   * co je přilepené k jeho spodku, spadne na druhou stránku.
   *
   * S touhle volbou je stránka vysoká podle obsahu, takže se vejde na
   * jakýkoli papír, který si prohlížeč vybere.
   */
  browserPrint?: boolean;
};
