/**
 * Ceník Jobi – tarify, doplňky a nároky (moduly), které z nich plynou.
 *
 * JEDINÝ ZDROJ PRAVIDEL pro aplikaci. Stejná čísla a pravidla musí mít:
 *   - databáze: jobi_predplatne_cena / jobi_tarif_naroky / jobi_zkusebni_moduly
 *     (supabase/migrations/20261210100000_tarify_doplnky.sql),
 *   - kalkulačka na webu: web/kalkulacka.js (blok CENIK),
 *   - Stripe zrcadlo: supabase/functions/_shared/stripe.ts (Stripe se zatím nepoužívá).
 * Shodu hlídají src/lib/cenik.test.ts (web + TS) a supabase/tests/tarify_doplnky.sql (SQL).
 *
 * Obchodní zadání: 7. 12. 2026 (jobi-interni:docs/TARIFY_DOPLNKY.md).
 */

/**
 * Označí text pro slovník (jako `trText` z i18n/preklad). Ceník čtou i skripty
 * nápovědy a webu přímo v Node, proto nesmí nic z aplikace načítat. Texty
 * zůstávají česky, přeloží je až obrazovka přes `trD`.
 */
const trText = (cs: string): string => cs;

export type TarifKod = "starter" | "business" | "enterprise";
export type DoplnekKod = "web" | "ucetni" | "api";

export type Tarif = {
  kod: TarifKod;
  nazev: string;
  /** Krátké sdělení na webu i v aplikaci. */
  proKoho: string;
  cena: number;
  /** null = bez omezení */
  uzivatelu: number | null;
  pobocekVCene: number;
  smsVCene: number;
  /** Lze dokoupit další pobočky. */
  pobockyNavic: boolean;
};

// bez-prekladu-od: názvy tarifů
export const TARIFY: Tarif[] = [
  { kod: "starter", nazev: "Starter", proKoho: trText("Pro samostatné techniky"), cena: 590, uzivatelu: 1, pobocekVCene: 1, smsVCene: 0, pobockyNavic: false },
  { kod: "business", nazev: "Business", proKoho: trText("Pro servisní týmy"), cena: 1490, uzivatelu: null, pobocekVCene: 1, smsVCene: 300, pobockyNavic: true },
  { kod: "enterprise", nazev: "Enterprise", proKoho: trText("Pro servisní sítě a pokročilé integrace"), cena: 2490, uzivatelu: null, pobocekVCene: 2, smsVCene: 600, pobockyNavic: true },
];
// bez-prekladu-do

export const CENA_POBOCKY = 490;
export const CENA_SMS_BALICKU = 249;
export const SMS_V_BALICKU = 100;
/** Limity pro žádost servisu i Owner panel; výš jen s individuální výjimkou
 *  (platby_nastaveni.vyjimka_limitu). Hlídá je databáze (platby_nastaveni_limity_check). */
export const MAX_POBOCEK_NAVIC = 50;
export const MAX_SMS_BALICKU = 20;
/** Výchozí roční sleva; skutečnou hodnotu drží jobi_fakturace.sleva_rocni_pct. */
export const SLEVA_ROCNI_PCT = 15;

export type Doplnek = {
  kod: DoplnekKod;
  nazev: string;
  cena: number;
  /** Tarify, ke kterým se doplněk dokupuje. */
  dokoupitK: TarifKod[];
  /** Tarify, které ho mají v ceně (nesmí se účtovat podruhé). */
  vCene: TarifKod[];
  /** Nároky, které doplněk dává. */
  moduly: string[];
  popis: string;
};

/** Nároky Jobi Webu – hotové webové funkce bez API. */
export const MODULY_WEB = ["web_formulare", "web_cenik", "rezervace_ceny"] as const;
/** Nároky API a webhooků – autentizované integrační operace. */
export const MODULY_API = ["api_catalog", "api_inventory"] as const;
/** Týmové funkce Businessu. */
export const MODULY_TYM = ["tym", "vice_ico", "pdf_reporty"] as const;

export const DOPLNKY: Doplnek[] = [
  {
    kod: "web", nazev: trText("Jobi Web"), cena: 199, dokoupitK: ["starter"], vCene: ["business", "enterprise"],
    moduly: [...MODULY_WEB],
    popis: trText("Hotové formuláře, ceník a rezervace pro vlastní web servisu."),
  },
  {
    kod: "ucetni", nazev: trText("Účetní integrace"), cena: 199, dokoupitK: ["starter"], vCene: ["business", "enterprise"],
    moduly: ["accounting"],
    popis: trText("Export faktur do iDokladu a Fakturoidu."),
  },
  {
    kod: "api", nazev: trText("API a webhooky"), cena: 490, dokoupitK: ["business"], vCene: ["enterprise"],
    moduly: [...MODULY_API],
    popis: trText("Vlastní integrace s e-shopy, externími systémy a individuálně vyvíjenými řešeními, včetně vystavování faktur."),
  },
];

export const KODY_DOPLNKU: DoplnekKod[] = DOPLNKY.map((d) => d.kod);

export function tarif(kod: TarifKod | string | null | undefined): Tarif | undefined {
  return TARIFY.find((t) => t.kod === kod);
}

export function nazevTarifu(kod: string | null | undefined): string {
  return tarif(kod)?.nazev ?? "";
}

export function doplnek(kod: DoplnekKod | string): Doplnek | undefined {
  return DOPLNKY.find((d) => d.kod === kod);
}

export function doplnekVCene(t: TarifKod | null | undefined, d: DoplnekKod): boolean {
  return !!t && !!doplnek(d)?.vCene.includes(t);
}

export function doplnekKDokoupeni(t: TarifKod | null | undefined, d: DoplnekKod): boolean {
  return !!t && !!doplnek(d)?.dokoupitK.includes(t);
}

/**
 * Doplňky, které má smysl k tarifu evidovat: jen ty, které se k němu
 * dokupují. Doplněk v ceně tarifu ani nedostupný se nepočítá (stejně jako
 * trigger platby_nastaveni_doplnky v databázi). Seřazené, bez duplicit.
 */
export function normalizujDoplnky(t: TarifKod | null | undefined, doplnky: readonly string[] | null | undefined): DoplnekKod[] {
  if (!t) return [];
  const mnozina = new Set(doplnky ?? []);
  return KODY_DOPLNKU.filter((k) => mnozina.has(k) && doplnekKDokoupeni(t, k)).sort();
}

export type Predplatne = {
  tarif: TarifKod | null;
  pobocky?: number;
  sms?: number;
  doplnky?: readonly string[];
  /** Doplňky poskytnuté zdarma (jen majitel aplikace). */
  zdarma?: readonly string[];
};

export type Polozka = { kod: string; nazev: string; mnozstvi: number; cena: number; zdarma?: boolean };

/** Rozpis měsíční ceny podle ceníku. */
export function rozpisCeny(p: Predplatne): { polozky: Polozka[]; mesicne: number } {
  const t = tarif(p.tarif);
  if (!t) return { polozky: [], mesicne: 0 };
  const polozky: Polozka[] = [{ kod: t.kod, nazev: `Tarif ${t.nazev}`, mnozstvi: 1, cena: t.cena }]; // bez-prekladu: na obrazovce překládá SubscriptionSettings
  const pobocky = t.pobockyNavic ? Math.max(0, Math.floor(p.pobocky ?? 0)) : 0;
  if (pobocky > 0) polozky.push({ kod: "pobocka", nazev: trText("Další pobočka"), mnozstvi: pobocky, cena: CENA_POBOCKY * pobocky });
  const sms = Math.max(0, Math.floor(p.sms ?? 0));
  if (sms > 0) polozky.push({ kod: "sms", nazev: `${SMS_V_BALICKU} SMS segmentů`, mnozstvi: sms, cena: CENA_SMS_BALICKU * sms }); // bez-prekladu: na obrazovce překládá SubscriptionSettings
  const zdarma = new Set(p.zdarma ?? []);
  for (const k of normalizujDoplnky(t.kod, p.doplnky)) {
    const d = doplnek(k)!;
    const free = zdarma.has(k);
    polozky.push({ kod: k, nazev: d.nazev, mnozstvi: 1, cena: free ? 0 : d.cena, ...(free ? { zdarma: true } : {}) });
  }
  return { polozky, mesicne: polozky.reduce((a, x) => a + x.cena, 0) };
}

export function cenaMesicne(p: Predplatne): number {
  return rozpisCeny(p).mesicne;
}

/** Roční cena z měsíční – stejně jako jobi_cena_rocni v databázi (celé koruny, sleva i z příplatků). */
export function cenaRocni(mesicne: number, slevaPct = SLEVA_ROCNI_PCT): number {
  return Math.round((mesicne * 12 * (100 - slevaPct)) / 100);
}

/** Kolik se ročně ušetří proti 12 měsíčním platbám. */
export function usporaRocne(mesicne: number, slevaPct = SLEVA_ROCNI_PCT): number {
  return mesicne * 12 - cenaRocni(mesicne, slevaPct);
}

/**
 * Nároky z tarifu a doplňků: {modul: kvóta}. Kvóta null = bez omezení.
 * Stejné jako jobi_tarif_naroky v databázi.
 */
export function narokyTarifu(p: Predplatne): Record<string, number | null> {
  const t = tarif(p.tarif);
  if (!t) return {};
  const sms = Math.max(0, Math.floor(p.sms ?? 0));
  const pobocky = t.pobockyNavic ? Math.max(0, Math.floor(p.pobocky ?? 0)) : 0;
  const out: Record<string, number | null> = { access: null, invoices: null };
  // members: null = bez omezení (přepočet podle toho smaže limit z dřívější faktury Starteru).
  out.members = t.uzivatelu;
  const smsCelkem = t.smsVCene + SMS_V_BALICKU * sms;
  if (smsCelkem > 0) out.sms = smsCelkem;
  if (t.pobockyNavic) out.branches = t.pobocekVCene + pobocky;
  if (t.kod !== "starter") for (const m of MODULY_TYM) out[m] = null;
  if (t.kod === "enterprise") out.consolidated = null;
  const aktivni = new Set<DoplnekKod>([
    ...normalizujDoplnky(t.kod, p.doplnky),
    ...KODY_DOPLNKU.filter((k) => doplnekVCene(t.kod, k)),
  ]);
  for (const k of aktivni) for (const m of doplnek(k)!.moduly) out[m] = null;
  return out;
}

/**
 * Moduly zkušebního období (30 dní): standardní funkce včetně Jobi Webu,
 * účetních integrací a API – bez SMS a souhrnných statistik. Stejné jako
 * jobi_zkusebni_moduly v databázi a TRIAL_MODULES v service-create.
 */
export const ZKUSEBNI_MODULY = [
  "access", "invoices", "accounting", "branches", "api_catalog", "api_inventory",
  ...MODULY_WEB, ...MODULY_TYM,
] as const;

export type Doporuceni = { tarif: TarifKod; mesicne: number; soucasne: number; uspora: number; proc: string };

/**
 * Nenápadné doporučení vyššího tarifu: vyšší tarif s doplňky, které servis
 * potřebuje (SMS a pobočky přepočtené na to, co tarif má v ceně), vyjde
 * stejně nebo levněji než současná skladba. Jen podle ceníku – ruční cenu
 * ani doplňky zdarma nezohledňuje.
 */
export function doporuceniTarifu(p: Predplatne): Doporuceni | null {
  const t = tarif(p.tarif);
  if (!t) return null;
  const soucasne = cenaMesicne({ ...p, zdarma: [] });
  const smsPotreba = t.smsVCene + SMS_V_BALICKU * Math.max(0, Math.floor(p.sms ?? 0));
  const pobocekPotreba = t.pobocekVCene + (t.pobockyNavic ? Math.max(0, Math.floor(p.pobocky ?? 0)) : 0);
  const potrebne = new Set(normalizujDoplnky(t.kod, p.doplnky));
  let nejlepsi: Doporuceni | null = null;
  for (const vyssi of TARIFY.filter((x) => x.cena > t.cena)) {
    const sms = Math.max(0, Math.ceil((smsPotreba - vyssi.smsVCene) / SMS_V_BALICKU));
    const pobocky = Math.max(0, pobocekPotreba - vyssi.pobocekVCene);
    // Doplňky, které vyšší tarif nemá v ceně, se dokoupí i k němu.
    const doplnky = [...potrebne].filter((k) => !doplnekVCene(vyssi.kod, k));
    if (doplnky.some((k) => !doplnekKDokoupeni(vyssi.kod, k))) continue;
    const mesicne = cenaMesicne({ tarif: vyssi.kod, sms, pobocky, doplnky });
    if (mesicne <= soucasne && (!nejlepsi || mesicne < nejlepsi.mesicne)) {
      const navic = vyssi.kod === "business" ? trText("neomezený počet uživatelů, týmové funkce, 300 SMS") : trText("API a webhooky, 2 pobočky, 600 SMS, souhrnné statistiky");
      nejlepsi = { tarif: vyssi.kod, mesicne, soucasne, uspora: soucasne - mesicne, proc: navic };
    }
  }
  return nejlepsi;
}

/** Názvy nároků pro přehledy (Předplatné, Owner panel). */
export const NAZEV_MODULU: Record<string, string> = {
  access: trText("Práce v aplikaci"),
  invoices: trText("Fakturace"),
  accounting: trText("Účetní integrace (iDoklad, Fakturoid)"),
  sms: trText("SMS zákazníkům"),
  branches: trText("Pobočky"),
  members: trText("Limit uživatelů"),
  web_formulare: trText("Jobi Web – formulář zaslání zařízení"),
  web_cenik: trText("Jobi Web – ceník oprav na webu"),
  rezervace_ceny: trText("Jobi Web – rezervace s výběrem opravy a ceny"),
  web_stranky: trText("Jobi Web – hotový web servisu"),
  api_catalog: trText("API – ceník, katalog, objednávky, faktury, webhooky"),
  api_inventory: trText("API – sklad"),
  tym: trText("Týmové funkce (chat, odměny, PIN, oprávnění)"),
  vice_ico: trText("Více IČO"),
  pdf_reporty: trText("Automatické PDF reporty statistik"),
  consolidated: trText("Souhrnné statistiky více servisů"),
  motiv_zl: trText("Vzhled „Zakázkový list“"),
};

/** Co je v tarifu (pro přehled v Předplatném a na webu). */
export const FUNKCE_TARIFU: Record<TarifKod, string[]> = {
  starter: [
    trText("Neomezené zakázky, reklamace a záruky"),
    trText("Zákazníci, kalendář, vlastní stavy a povinná pole"),
    trText("Fotodokumentace, podpisy, hodinová práce, zápůjčky"),
    trText("Zákaznický portál, nabídky, automatizace a e-maily"),
    trText("Dokumenty, šablony, JobiDocs, fakturace a pokladna"),
    trText("Kompletní sklad, inventury, objednávky dodavatelům"),
    trText("Statistiky servisu, základní online rezervace"),
  ],
  business: [
    trText("Vše ze Starteru"),
    trText("Neomezený počet uživatelů, 300 SMS měsíčně"),
    trText("Týmový chat, odměny, PIN, pokročilá oprávnění"),
    trText("Více IČO, automatické PDF reporty"),
    trText("iDoklad a Fakturoid, jobi Web v ceně"),
    trText("Další pobočky, sklady a přesuny mezi pobočkami"),
  ],
  enterprise: [
    trText("Vše z Businessu"),
    trText("Dvě pobočky v ceně, 600 SMS měsíčně"),
    trText("API a webhooky v ceně"),
    trText("Souhrnné statistiky více servisů"),
  ],
};
