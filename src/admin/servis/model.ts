/**
 * Profil a správa servisu v Owneru (proud B) – čisté funkce bez Reactu a sítě.
 *
 * Nic tady nemění obchodní pravidla: ceny a nároky tarifů bere z
 * src/lib/cenik.ts, prioritu nároků z databáze (_jobi_naroky_prepocitej:
 * ruční výjimka a Stripe mají přednost, faktura a zkušební období se
 * přepočítávají). Funkce jen popisují stav a PŘESNÝ dopad změny, než se
 * pošle existující serverovou cestou (entitlements-manage, platby_nastaveni,
 * service-manage).
 */
import {
  CENA_POBOCKY, CENA_SMS_BALICKU, DOPLNKY, MAX_POBOCEK_NAVIC, MAX_SMS_BALICKU, NAZEV_MODULU, ZKUSEBNI_MODULY,
  cenaMesicne, cenaRocni, narokyTarifu, normalizujDoplnky, tarif as najdiTarif,
  type DoplnekKod, type TarifKod,
} from "../../lib/cenik";
import type { Ton } from "../prehled";
import type { FunkceServisu } from "../analytika/funkce";

// ── Moduly a oblasti ─────────────────────────────────────────────────────────

/** Stejný seznam jako KNOWN_MODULES v edge funkci entitlements-manage. */
export const VSECHNY_MODULY = [
  "access", "sms", "invoices", "api_catalog", "api_inventory", "branches", "accounting", "consolidated", "motiv_zl", "members",
  "web_formulare", "web_cenik", "rezervace_ceny", "tym", "vice_ico", "pdf_reporty", "web_stranky",
] as const;

/** Moduly prodávané po kusech (QUOTA_MODULES v entitlements-manage) a jednotka limitu. */
export const JEDNOTKA_LIMITU: Record<string, string> = { branches: "poboček", sms: "SMS měsíčně", members: "aktivních členů" };

export const OBLASTI_MODULU: readonly { id: string; nazev: string; moduly: readonly string[] }[] = [
  { id: "zaklad", nazev: "Základ", moduly: ["access", "invoices", "members"] },
  { id: "komunikace", nazev: "Komunikace", moduly: ["sms"] },
  { id: "provoz", nazev: "Provoz a pobočky", moduly: ["branches", "vice_ico", "consolidated"] },
  { id: "tym", nazev: "Tým a reporty", moduly: ["tym", "pdf_reporty"] },
  { id: "web", nazev: "Jobi Web", moduly: ["web_formulare", "web_cenik", "rezervace_ceny", "web_stranky"] },
  { id: "integrace", nazev: "Integrace", moduly: ["accounting", "api_catalog", "api_inventory"] },
  { id: "vzhled", nazev: "Vzhled dokladů", moduly: ["motiv_zl"] },
];

export const nazevModulu = (m: string): string => (m === "motiv_zl" ? "Vzhled „Zakázkový list“" : NAZEV_MODULU[m] ?? m);

export type ZdrojNaroku = "rucne" | "zkusebni" | "faktura" | "stripe";
export const NAZEV_ZDROJE: Record<string, string> = { rucne: "Ruční výjimka", zkusebni: "Zkušební období", faktura: "Faktura", stripe: "Stripe" };
export const POPIS_ZDROJE: Record<string, string> = {
  rucne: "Má přednost: přepočet z faktur ji nemění a nezaplacení ji neruší, dokud platí.",
  zkusebni: "Platí do konce zkušebního období servisu.",
  faktura: "Plyne ze zaplacené faktury; přepočet nároků ho prodlužuje a ukončuje podle plateb.",
  stripe: "Z předplatného ve Stripe (dnes se nepoužívá).",
};

export type NarokRadek = { module: string; active: boolean; valid_until: string | null; zdroj?: string | null; quota?: number | null; note?: string | null };

export type StavNaroku = "trvaly" | "do_data" | "vyprsel" | "vypnuty" | "zadny";
export const NAZEV_STAVU_NAROKU: Record<StavNaroku, string> = {
  trvaly: "Platí trvale", do_data: "Platí do data", vyprsel: "Vypršel", vypnuty: "Vypnutý", zadny: "Bez nároku",
};

const DEN = 86_400_000;

export function stavNaroku(r: NarokRadek | undefined, ted: Date): { stav: StavNaroku; platny: boolean; dniDoKonce: number | null } {
  if (!r) return { stav: "zadny", platny: false, dniDoKonce: null };
  if (!r.active) return { stav: "vypnuty", platny: false, dniDoKonce: null };
  if (!r.valid_until) return { stav: "trvaly", platny: true, dniDoKonce: null };
  const zbyva = new Date(r.valid_until).getTime() - ted.getTime();
  if (zbyva <= 0) return { stav: "vyprsel", platny: false, dniDoKonce: null };
  return { stav: "do_data", platny: true, dniDoKonce: Math.ceil(zbyva / DEN) };
}

// ── Předplatné (platby_nastaveni) ─────────────────────────────────────────────

export type RezimServisu = "standard" | "individualni" | "interni" | "testovaci";
export const NAZEV_REZIMU: Record<RezimServisu, string> = {
  standard: "Standardní", individualni: "Individuální podmínky", interni: "Interní", testovaci: "Testovací",
};

/** Řádek z RPC jobi_faktury_servisy (jen pole, která profil používá). */
export type Predplatne = {
  serviceId: string;
  maNastaveni: boolean;
  aktivni: boolean;
  tarif: TarifKod | null;
  cenaMesicne: number;
  rocne: boolean;
  cenaRocne?: number | null;
  pobockyNavic: number;
  smsBalicky: number;
  doplnky: DoplnekKod[];
  doplnkyZdarma: DoplnekKod[];
  cenaCenik: number | null;
  vyjimkaLimitu: boolean;
  rezim: RezimServisu;
  automat: boolean;
  fakturacniEmail: string | null;
  zaplacenoDo: string | null;
  kredit: number | null;
  zadostAt: string | null;
};

export function prevedPredplatne(raw: unknown): Predplatne | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.serviceId !== "string") return null;
  const pole = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is DoplnekKod => typeof x === "string") : []);
  const rezim = (["standard", "individualni", "interni", "testovaci"] as const).find((x) => x === r.rezim) ?? "standard";
  return {
    serviceId: r.serviceId,
    maNastaveni: !!r.maNastaveni,
    aktivni: !!r.aktivni,
    tarif: najdiTarif(r.tarif as string)?.kod ?? null,
    cenaMesicne: Number(r.cenaMesicne) || 0,
    rocne: !!r.rocne,
    cenaRocne: r.cenaRocne == null ? null : Number(r.cenaRocne),
    pobockyNavic: Number(r.pobockyNavic) || 0,
    smsBalicky: Number(r.smsBalicky) || 0,
    doplnky: pole(r.doplnky),
    doplnkyZdarma: pole(r.doplnkyZdarma),
    cenaCenik: r.cenaCenik == null ? null : Number(r.cenaCenik),
    vyjimkaLimitu: !!r.vyjimkaLimitu,
    rezim,
    automat: !!r.automat,
    fakturacniEmail: typeof r.fakturacniEmail === "string" ? r.fakturacniEmail : null,
    zaplacenoDo: typeof r.zaplacenoDo === "string" ? r.zaplacenoDo : null,
    kredit: r.kredit == null ? null : Number(r.kredit),
    zadostAt: typeof r.zadostAt === "string" ? r.zadostAt : null,
  };
}

/** Individuální cena = servis bez tarifu s cenou, nebo cena odlišná od ceníku. */
export function maIndividualniCenu(p: Predplatne): boolean {
  return p.maNastaveni && (!p.tarif ? p.cenaMesicne > 0 : p.cenaCenik != null && p.cenaMesicne !== p.cenaCenik);
}

export type ZmenaPredplatneho = Partial<{
  tarif: TarifKod | null;
  pobockyNavic: number;
  smsBalicky: number;
  doplnky: DoplnekKod[];
  doplnkyZdarma: DoplnekKod[];
  vyjimkaLimitu: boolean;
  /** Ruční cena (sleva, dohoda). */
  cenaMesicne: number;
  /** Výslovně přepočítat cenu podle ceníku. */
  prepocitat: boolean;
  rocne: boolean;
  aktivni: boolean;
  fakturacniEmail: string | null;
}>;

/**
 * Řádek pro upsert do platby_nastaveni – stejné pravidlo jako původní panel
 * Faktury (FakturyJobiPanel.ulozServis): změna skladby přepočítá cenu podle
 * ceníku jen servisu, který platil přesně ceník; individuální cenu změní až
 * výslovné „Přepočítat“. Doplňky v ceně tarifu se vyřadí (databáze totéž).
 */
export function radekPredplatneho(p: Predplatne, z: ZmenaPredplatneho): { radek: Record<string, unknown> | null; chyba: string | null; cena: number } {
  const t = z.tarif !== undefined ? z.tarif : p.tarif;
  const pob = Math.max(0, Math.floor(z.pobockyNavic ?? p.pobockyNavic));
  const sms = Math.max(0, Math.floor(z.smsBalicky ?? p.smsBalicky));
  const doplnky = normalizujDoplnky(t, z.doplnky ?? p.doplnky);
  const zdarma = (z.doplnkyZdarma ?? p.doplnkyZdarma).filter((d) => doplnky.includes(d));
  const zmenaSkladby = z.tarif !== undefined || z.pobockyNavic !== undefined || z.smsBalicky !== undefined || z.doplnky !== undefined || z.doplnkyZdarma !== undefined;
  const prepocet = !!t && (z.prepocitat === true || (zmenaSkladby && !maIndividualniCenu(p)));
  const vyjimka = z.vyjimkaLimitu ?? p.vyjimkaLimitu;
  if (!vyjimka && (pob > MAX_POBOCEK_NAVIC || sms > MAX_SMS_BALICKU)) {
    return { radek: null, chyba: `Nad ${MAX_POBOCEK_NAVIC} poboček nebo ${MAX_SMS_BALICKU} balíčků SMS jen s výjimkou z limitů.`, cena: p.cenaMesicne };
  }
  if (z.cenaMesicne !== undefined && (!Number.isFinite(z.cenaMesicne) || z.cenaMesicne < 0)) {
    return { radek: null, chyba: "Cena musí být nezáporné číslo.", cena: p.cenaMesicne };
  }
  const cena = z.cenaMesicne ?? (prepocet ? cenaMesicne({ tarif: t, pobocky: pob, sms, doplnky, zdarma }) : p.cenaMesicne);
  return {
    chyba: null,
    cena,
    radek: {
      service_id: p.serviceId,
      tarif: t,
      pobocky_navic: pob,
      sms_balicky: sms,
      doplnky,
      doplnky_zdarma: zdarma,
      vyjimka_limitu: vyjimka,
      cena_mesicne: cena,
      fakturacni_email: z.fakturacniEmail !== undefined ? z.fakturacniEmail : p.fakturacniEmail,
      aktivni: z.aktivni ?? (p.maNastaveni ? p.aktivni : true),
      rocne: z.rocne ?? p.rocne,
    },
  };
}

export type Dopad = { oblast: "cena" | "fakturace" | "pristup" | "limit" | "zdroj" | "historie"; text: string; ton: Ton };
export const NAZEV_OBLASTI_DOPADU: Record<Dopad["oblast"], string> = {
  cena: "Cena", fakturace: "Fakturace", pristup: "Přístup zákazníka", limit: "Limity", zdroj: "Zdroj nároku", historie: "Historie",
};

const kcText = (n: number) => `${Math.round(n).toLocaleString("cs-CZ")}\u00a0Kč`;
const znamenko = (n: number) => (n > 0 ? `+${kcText(n)}` : `−${kcText(-n)}`);

/** Přesný dopad změny předplatného na cenu, fakturaci a přístup. */
export function dopadZmenyPredplatneho(p: Predplatne, z: ZmenaPredplatneho, k: { clenu: number | null; pobocek: number | null; slevaRocniPct?: number }): { dopady: Dopad[]; radek: Record<string, unknown> | null; chyba: string | null } {
  const { radek, chyba, cena } = radekPredplatneho(p, z);
  if (!radek) return { dopady: [], radek: null, chyba };
  const d: Dopad[] = [];
  const noveRocne = radek.rocne as boolean;
  const t = radek.tarif as TarifKod | null;

  // Cena
  if (cena !== p.cenaMesicne) d.push({ oblast: "cena", text: `Měsíční cena ${kcText(p.cenaMesicne)} → ${kcText(cena)} (${znamenko(cena - p.cenaMesicne)}).`, ton: cena > p.cenaMesicne ? "ok" : "pozor" });
  else d.push({ oblast: "cena", text: `Měsíční cena se nemění (${kcText(cena)}).`, ton: "klid" });
  if (noveRocne && (noveRocne !== p.rocne || cena !== p.cenaMesicne)) d.push({ oblast: "cena", text: `Roční platba: ${kcText(cenaRocni(cena, k.slevaRocniPct))} za 12 měsíců (sleva ${k.slevaRocniPct ?? 15} %).`, ton: "klid" });
  if (!noveRocne && p.rocne) d.push({ oblast: "cena", text: "Servis přejde z roční na měsíční platbu.", ton: "pozor" });
  const zmenaSkladby = z.tarif !== undefined || z.pobockyNavic !== undefined || z.smsBalicky !== undefined || z.doplnky !== undefined || z.doplnkyZdarma !== undefined;
  if (zmenaSkladby && z.cenaMesicne === undefined && z.prepocitat !== true && maIndividualniCenu(p) && t) {
    const cenik = cenaMesicne({ tarif: t, pobocky: radek.pobocky_navic as number, sms: radek.sms_balicky as number, doplnky: radek.doplnky as string[], zdarma: radek.doplnky_zdarma as string[] });
    d.push({ oblast: "cena", text: `Servis má individuální cenu – zůstává ${kcText(cena)} (ceník by byl ${kcText(cenik)}). Cenu podle ceníku nastavíte zrušením volby „individuální“.`, ton: "pozor" });
  }

  // Fakturace
  if (cena !== p.cenaMesicne || noveRocne !== p.rocne || zmenaSkladby) {
    d.push({ oblast: "fakturace", text: "Nová skladba a cena platí od příští vystavené faktury. Vystavené faktury ani zapsané platby se nemění.", ton: "klid" });
    d.push({ oblast: "fakturace", text: p.automat ? "Servis má zapnutou automatickou fakturaci – další faktura se vystaví už s novou cenou (jen když je automat Jobi v ostrém režimu)." : "Faktury servisu se vystavují ručně.", ton: p.automat ? "pozor" : "klid" });
  }
  if (z.aktivni === false && p.aktivni) d.push({ oblast: "fakturace", text: "Předplatné se vypne: v Platbách se od servisu přestane očekávat platba a nevystaví se další faktura.", ton: "pozor" });
  if (z.aktivni === true && !p.aktivni) d.push({ oblast: "fakturace", text: "Předplatné se zapne: v Platbách se začne očekávat měsíční platba.", ton: "pozor" });
  if (z.fakturacniEmail !== undefined && z.fakturacniEmail !== p.fakturacniEmail) d.push({ oblast: "fakturace", text: z.fakturacniEmail ? `Faktury se budou posílat na ${z.fakturacniEmail}.` : "Faktury se budou posílat na e-mail z údajů firmy.", ton: "klid" });

  // Přístup (nároky)
  if (zmenaSkladby) {
    const pred = new Set(Object.keys(narokyTarifu({ tarif: p.tarif, pobocky: p.pobockyNavic, sms: p.smsBalicky, doplnky: p.doplnky })));
    const poN = narokyTarifu({ tarif: t, pobocky: radek.pobocky_navic as number, sms: radek.sms_balicky as number, doplnky: radek.doplnky as string[] });
    const po = new Set(Object.keys(poN));
    const ztrati = [...pred].filter((m) => !po.has(m)).map(nazevModulu);
    const ziska = [...po].filter((m) => !pred.has(m)).map(nazevModulu);
    d.push({ oblast: "pristup", text: "Přístup se změní až přepočtem nároků po zaplacení faktury za novou skladbu. Ruční výjimky zůstávají beze změny.", ton: "klid" });
    if (ziska.length) d.push({ oblast: "pristup", text: `Po zaplacení přibude: ${ziska.join(", ")}.`, ton: "ok" });
    if (ztrati.length) d.push({ oblast: "pristup", text: `Po zaplacení servis přijde o: ${ztrati.join(", ")} (pokud na ně nemá ruční výjimku).`, ton: "problem" });
    const limitClenu = poN.members;
    if (typeof limitClenu === "number" && k.clenu !== null && k.clenu > limitClenu) d.push({ oblast: "limit", text: `Tarif dovoluje ${limitClenu} aktivního člena, servis jich má ${k.clenu}: po přepočtu bude jen pro čtení, dokud vlastník nevybere aktivní členy.`, ton: "problem" });
    const limitPob = poN.branches;
    if (typeof limitPob === "number" && k.pobocek !== null && k.pobocek > limitPob) d.push({ oblast: "limit", text: `Tarif dovoluje ${limitPob} poboček, servis jich má ${k.pobocek}: po přepočtu bude jen pro čtení, dokud vlastník nevybere aktivní pobočky.`, ton: "problem" });
  }
  if ((z.vyjimkaLimitu ?? p.vyjimkaLimitu) !== p.vyjimkaLimitu) d.push({ oblast: "limit", text: z.vyjimkaLimitu ? `Výjimka z limitů: povolí víc než ${MAX_POBOCEK_NAVIC} poboček a ${MAX_SMS_BALICKU} balíčků SMS.` : "Výjimka z limitů se zruší.", ton: "pozor" });

  d.push({ oblast: "historie", text: "Změna se uloží do historie cen (platby_ceny) s časem a autorem.", ton: "klid" });
  return { dopady: d, radek, chyba: null };
}

/** Dopad změny režimu servisu (jobi_servis_fakturace_nastav). */
export function dopadZmenyRezimu(pred: RezimServisu, po: RezimServisu, automat: boolean): Dopad[] {
  if (pred === po) return [];
  const d: Dopad[] = [{ oblast: "fakturace", text: `Režim ${NAZEV_REZIMU[pred]} → ${NAZEV_REZIMU[po]}.`, ton: "pozor" }];
  if (po === "interni" || po === "testovaci") d.push({ oblast: "fakturace", text: "Servis se přestane počítat do obchodních čísel (MRR, platby, ekonomika) a automatická fakturace se mu vypne.", ton: "pozor" });
  if ((pred === "interni" || pred === "testovaci") && (po === "standard" || po === "individualni")) d.push({ oblast: "fakturace", text: "Servis se začne počítat do obchodních čísel.", ton: "pozor" });
  if (automat && (po === "interni" || po === "testovaci")) d.push({ oblast: "fakturace", text: "Automatická fakturace servisu se vypne.", ton: "pozor" });
  d.push({ oblast: "pristup", text: "Přístup zákazníka ani nároky se změnou režimu nemění.", ton: "klid" });
  return d;
}

// ── Nároky (entitlements-manage) ────────────────────────────────────────────

export type ZmenaNaroku = {
  modul: string;
  akce: "zapnout" | "vypnout" | "upravit";
  /** undefined = beze změny, null = trvale, jinak datum YYYY-MM-DD (platí do konce dne). */
  platnostDo?: string | null;
  /** undefined = beze změny, null = bez omezení. */
  limit?: number | null;
  poznamka?: string | null;
};

/** Datum z formuláře (YYYY-MM-DD) → konec dne v Praze jako ISO (UTC). */
export function konecDne(iso: string): string {
  const [r, m, d] = iso.split("-").map(Number);
  // 23:59:59 místního času prohlížeče (Owner se používá v ČR).
  return new Date(r, m - 1, d, 23, 59, 59).toISOString();
}

export type KontextNaroku = {
  serviceId: string;
  /** Kolik kusů servis právě má (pobočky, aktivní členové, SMS tento měsíc). */
  vyuzito: number | null;
  /** Modul je v nárocích současného tarifu (narokyTarifu). */
  vTarifu: boolean;
  /** Název tarifu servisu, nebo null. */
  tarif: TarifKod | null;
  ted: Date;
};

/**
 * Přesný dopad změny nároku a tělo požadavku pro entitlements-manage.
 * Pravidla serveru: grant vždy nastaví zdroj „rucne“ a active=true a nemění
 * neposlaná pole; revoke jen active=false (záznam zůstane).
 */
export function dopadZmenyNaroku(pred: NarokRadek | undefined, z: ZmenaNaroku, k: KontextNaroku): { dopady: Dopad[]; telo: Record<string, unknown> | null; chyba: string | null } {
  const d: Dopad[] = [];
  const nazev = nazevModulu(z.modul);
  if (!(VSECHNY_MODULY as readonly string[]).includes(z.modul)) return { dopady: [], telo: null, chyba: `Neznámý modul ${z.modul}.` };
  const stav = stavNaroku(pred, k.ted);
  const zdrojPred = pred?.zdroj ?? null;

  if (z.akce === "vypnout") {
    if (!stav.platny) return { dopady: [], telo: null, chyba: `${nazev}: nárok už neplatí.` };
    if (z.modul === "access") d.push({ oblast: "pristup", text: "Servis okamžitě ztratí platné předplatné: aplikace bude pro všechny členy jen pro čtení (zamčený servis). Data zůstanou.", ton: "problem" });
    else d.push({ oblast: "pristup", text: `${nazev} přestane servisu okamžitě fungovat. Data a nastavení modulu zůstanou.`, ton: "problem" });
    if (zdrojPred === "faktura" || zdrojPred === "zkusebni") d.push({ oblast: "zdroj", text: `Nárok je ${zdrojPred === "faktura" ? "z faktury" : "ze zkušebního období"}: přepočet nároků ho znovu zapne, dokud ${zdrojPred === "faktura" ? "platí zaplacená faktura" : "trvá zkušební období"}. Trvale jen změnou tarifu.`, ton: "pozor" });
    d.push({ oblast: "cena", text: "Cena předplatného ani faktury se nemění.", ton: "klid" });
    d.push({ oblast: "historie", text: "Záznam se nemaže, jen zneplatní (lze znovu zapnout).", ton: "klid" });
    return { dopady: d, telo: { action: "revoke", serviceId: k.serviceId, module: z.modul }, chyba: null };
  }

  const telo: Record<string, unknown> = { action: "grant", serviceId: k.serviceId, module: z.modul };
  // Platnost
  if (z.platnostDo !== undefined) {
    if (z.platnostDo === null) telo.validUntil = null;
    else {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(z.platnostDo)) return { dopady: [], telo: null, chyba: "Platnost zadejte jako datum." };
      const iso = konecDne(z.platnostDo);
      if (new Date(iso).getTime() <= k.ted.getTime()) return { dopady: [], telo: null, chyba: "Platnost musí být v budoucnu. Pro okamžité ukončení modul vypněte." };
      telo.validUntil = iso;
    }
  }
  // Server nechá neposlanou platnost beze změny – u vypršelého nároku by
  // „zapnout“ bez data nic nezapnulo. Proto výslovně „trvale“.
  if (z.platnostDo === undefined && !stav.platny && pred?.valid_until && new Date(pred.valid_until).getTime() <= k.ted.getTime()) telo.validUntil = null;
  // Limit
  if (z.limit !== undefined) {
    if (!(z.modul in JEDNOTKA_LIMITU)) { if (z.limit !== null) return { dopady: [], telo: null, chyba: `${nazev} se nepočítá na kusy.` }; }
    else if (z.limit !== null && (!Number.isInteger(z.limit) || z.limit < 1)) return { dopady: [], telo: null, chyba: "Limit musí být celé číslo aspoň 1 (prázdné = bez omezení)." };
    if (z.modul in JEDNOTKA_LIMITU) telo.quota = z.limit;
  }
  if (z.poznamka !== undefined) telo.note = z.poznamka?.trim() ? z.poznamka.trim() : null;

  const novaPlatnost = "validUntil" in telo ? (telo.validUntil as string | null) : (pred?.valid_until ?? null);
  const novyLimit = "quota" in telo ? (telo.quota as number | null) : (pred?.quota ?? null);

  // Přístup
  if (!stav.platny) d.push({ oblast: "pristup", text: `${nazev} začne servisu fungovat hned${novaPlatnost ? `, do ${new Date(novaPlatnost).toLocaleDateString("cs-CZ")}` : " a bez časového omezení"}.`, ton: "ok" });
  else if ("validUntil" in telo && novaPlatnost !== (pred?.valid_until ?? null)) {
    d.push({ oblast: "pristup", text: novaPlatnost ? `Platnost: ${pred?.valid_until ? new Date(pred.valid_until).toLocaleDateString("cs-CZ") : "trvale"} → do ${new Date(novaPlatnost).toLocaleDateString("cs-CZ")}. Potom modul přestane fungovat, pokud ho nepokryje faktura.` : "Modul bude platit trvale (bez data konce).", ton: novaPlatnost ? "pozor" : "ok" });
  }
  // Limit
  if ("quota" in telo && novyLimit !== (pred?.quota ?? null)) {
    const jednotka = JEDNOTKA_LIMITU[z.modul];
    d.push({ oblast: "limit", text: `Limit: ${pred?.quota ?? "bez omezení"} → ${novyLimit ?? "bez omezení"} ${jednotka}.`, ton: "klid" });
    if (novyLimit !== null && k.vyuzito !== null && k.vyuzito > novyLimit && z.modul !== "sms") {
      d.push({ oblast: "limit", text: `Servis má teď ${k.vyuzito} ${jednotka}: bude nad limitem a jen pro čtení, dokud vlastník nevybere aktivní ${z.modul === "members" ? "členy" : "pobočky"}. Nic se nesmaže.`, ton: "problem" });
    }
    if (novyLimit !== null && k.vyuzito !== null && k.vyuzito > novyLimit && z.modul === "sms") {
      d.push({ oblast: "limit", text: `Servis tento měsíc už poslal ${k.vyuzito} SMS: další se do konce měsíce neodešlou.`, ton: "problem" });
    }
  }
  // Zdroj
  if (zdrojPred !== "rucne") {
    d.push({ oblast: "zdroj", text: `${zdrojPred ? `Zdroj ${NAZEV_ZDROJE[zdrojPred]?.toLowerCase() ?? zdrojPred} → ruční výjimka` : "Vznikne ruční výjimka"}: ${POPIS_ZDROJE.rucne}`, ton: "pozor" });
  }
  // Cena a fakturace
  const doplnek = DOPLNKY.find((x) => x.moduly.includes(z.modul));
  if (!k.vTarifu && doplnek && !stav.platny) d.push({ oblast: "cena", text: `Modul patří k doplňku ${doplnek.nazev} (${kcText(doplnek.cena)} měsíčně), ruční výjimka se ale NEÚČTUJE. Pro fakturaci přidejte doplněk v Předplatném.`, ton: "pozor" });
  else d.push({ oblast: "cena", text: "Cena předplatného ani faktury se nemění.", ton: "klid" });
  if (z.modul === "sms" && "quota" in telo && novyLimit !== null && k.tarif) {
    d.push({ oblast: "cena", text: `Placené balíčky SMS (${kcText(CENA_SMS_BALICKU)} / 100 SMS) se nastavují v Předplatném; tento limit je jen technický strop.`, ton: "klid" });
  }
  if (z.modul === "branches" && "quota" in telo && novyLimit !== null && k.tarif) {
    d.push({ oblast: "cena", text: `Placené pobočky navíc (${kcText(CENA_POBOCKY)} měsíčně) se nastavují v Předplatném; tento limit je jen technický strop.`, ton: "klid" });
  }
  if (z.poznamka !== undefined && (telo.note ?? null) !== (pred?.note ?? null)) d.push({ oblast: "historie", text: telo.note ? `Poznámka: „${telo.note as string}“.` : "Poznámka se smaže.", ton: "klid" });
  if (Object.keys(telo).length === 3 && stav.platny && zdrojPred === "rucne") return { dopady: [], telo: null, chyba: "Nic se nemění." };
  return { dopady: d, telo, chyba: null };
}

/**
 * Prodloužení zkušebního období: posune konec zkoušky servisu (services.zkusebni_do)
 * a nároky se přepočtou – zdroj zůstává „zkušební období“ (RPC owner_zkusebni_prodlouzit).
 */
export function navrhProdlouzeniZkusebniho(naroky: NarokRadek[], noveDo: string, k: { serviceId: string; ted: Date }): { prodlouzit: { serviceId: string; do: string } | null; dopady: Dopad[]; chyba: string | null } {
  const nic = (chyba: string) => ({ prodlouzit: null, dopady: [], chyba });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(noveDo)) return nic("Zadejte datum.");
  const iso = konecDne(noveDo);
  if (new Date(iso).getTime() <= k.ted.getTime()) return nic("Datum musí být v budoucnu.");
  const zkusebni = naroky.filter((n) => n.zdroj === "zkusebni" && (ZKUSEBNI_MODULY as readonly string[]).includes(n.module));
  if (zkusebni.length === 0) return nic("Servis nemá žádný nárok ze zkušebního období.");
  const kratsi = zkusebni.filter((n) => n.valid_until && new Date(n.valid_until).getTime() > new Date(iso).getTime());
  if (kratsi.length) return nic(`Nové datum je dřív než současný konec (${new Date(kratsi[0].valid_until!).toLocaleDateString("cs-CZ")}). Zkrácení se dělá u jednotlivých modulů.`);
  const datumText = new Date(iso).toLocaleDateString("cs-CZ");
  return {
    chyba: null,
    prodlouzit: { serviceId: k.serviceId, do: iso },
    dopady: [
      { oblast: "pristup", text: `${zkusebni.length} ${zkusebni.length === 1 ? "modul" : zkusebni.length < 5 ? "moduly" : "modulů"} bude fungovat do ${datumText}: ${zkusebni.map((n) => nazevModulu(n.module)).join(", ")}.`, ton: "ok" },
      { oblast: "zdroj", text: `Zůstává zkušební období, jen s novým koncem ${datumText}. Ruční výjimky se nemění. Fakturace (pokud je zapnutá) začne až po novém konci.`, ton: "klid" },
      { oblast: "cena", text: "Cena, faktury ani platby se nemění.", ton: "klid" },
    ],
  };
}

// ── Přehled modulů ───────────────────────────────────────────────────────────

/** Použití modulu z analytiky (src/admin/analytika/funkce.ts). */
export type PouzitiModulu = { stav: string; aktivni: boolean | null; nastaveno: boolean | null; pocet: number | null; posledni: string | null; definice: string | null };

export type ModulVPrehledu = {
  modul: string;
  nazev: string;
  oblast: string;
  radek: NarokRadek | undefined;
  stav: StavNaroku;
  platny: boolean;
  dniDoKonce: number | null;
  zdroj: string | null;
  limit: number | null;
  vyuzito: number | null;
  nadLimitem: boolean;
  /** Modul plyne ze současného tarifu (a doplňků) podle ceníku. */
  vTarifu: boolean;
  pouziti: PouzitiModulu | null;
  /** Nesoulad nároku a tarifu, který stojí za pozornost. */
  rozpor: string | null;
};

export function prehledModulu(a: {
  naroky: NarokRadek[];
  predplatne: Predplatne | null;
  vyuziti: Partial<Record<string, number | null>>;
  pouziti: Partial<Record<string, PouzitiModulu>>;
  ted: Date;
}): { oblast: { id: string; nazev: string }; moduly: ModulVPrehledu[] }[] {
  const tarifNaroky = a.predplatne?.tarif && a.predplatne.aktivni
    ? narokyTarifu({ tarif: a.predplatne.tarif, pobocky: a.predplatne.pobockyNavic, sms: a.predplatne.smsBalicky, doplnky: a.predplatne.doplnky })
    : {};
  return OBLASTI_MODULU.map((o) => ({
    oblast: { id: o.id, nazev: o.nazev },
    moduly: o.moduly.map((m) => {
      const r = a.naroky.find((n) => n.module === m);
      const s = stavNaroku(r, a.ted);
      const vTarifu = m in tarifNaroky;
      const limit = s.platny ? (r?.quota ?? null) : null;
      const vyuzito = a.vyuziti[m] ?? null;
      let rozpor: string | null = null;
      if (vTarifu && !s.platny && m !== "members") rozpor = "Je v tarifu, ale nárok neplatí – čeká na zaplacení faktury, nebo ho někdo vypnul.";
      else if (!vTarifu && s.platny && r?.zdroj === "faktura" && a.predplatne?.tarif) rozpor = "Nárok z dřívější faktury; v současném tarifu není a po jejím vypršení skončí.";
      else if (vTarifu && s.platny && typeof tarifNaroky[m] === "number" && limit !== null && limit !== tarifNaroky[m] && r?.zdroj === "faktura") rozpor = `Limit z faktury (${limit}) se liší od současné skladby (${tarifNaroky[m]}) – srovná ho příští zaplacená faktura.`;
      return {
        modul: m, nazev: nazevModulu(m), oblast: o.id, radek: r, stav: s.stav, platny: s.platny, dniDoKonce: s.dniDoKonce,
        zdroj: r?.zdroj ?? null, limit, vyuzito, nadLimitem: limit !== null && vyuzito !== null && vyuzito > limit,
        vTarifu, pouziti: a.pouziti[m] ?? null, rozpor,
      };
    }),
  }));
}

// ── Tým ─────────────────────────────────────────────────────────────────────

export const NAZEV_ROLE: Record<string, string> = { owner: "Vlastník", admin: "Správce", member: "Člen" };
export type Clen = { user_id: string; role: string; email: string | null; created_at: string; capabilities: Record<string, boolean> | null };
export type Pozvanka = { id: string; email: string; role: string; created_at: string; expires_at: string | null };

export function stavPozvanky(p: Pozvanka, ted: Date): "plati" | "prosla" {
  return p.expires_at && new Date(p.expires_at).getTime() <= ted.getTime() ? "prosla" : "plati";
}

/** Limit členů: members_allowed vrací 2147483647 pro „bez omezení“. */
export function limitClenu(hodnota: unknown): number | null {
  return typeof hodnota === "number" && hodnota < 1_000_000 ? hodnota : null;
}

export function overEmail(e: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e.trim());
}

/** Může majitel Jobi v Owneru měnit roli/oprávnění/odebrat člena? (pravidla edge funkcí) */
export function akceClena(c: Clen, vlastniku: number): { role: boolean; opravneni: boolean; odebrat: boolean; proc: string | null } {
  if (c.role === "owner" && vlastniku <= 1) return { role: false, opravneni: false, odebrat: false, proc: "Jediný vlastník servisu – nejdřív přidejte dalšího vlastníka." };
  return { role: true, opravneni: c.role === "member", odebrat: true, proc: null };
}

// ── Integrace ──────────────────────────────────────────────────────────────

export type ProfilServisu = {
  servis: { id: string; nazev: string; aktivni: boolean; zalozen: string | null; zkusebniDo: string | null; verejnySlug: string | null } | null;
  aktivita: { posledniZakazka: string | null; posledniPrihlaseni: string | null; clenu: number; pozastavenych: number };
  pobocky: { id: string; nazev: string; mesto: string | null; vychozi: boolean; pozastavena: boolean; jinaFirma: boolean }[];
  sms: { cisla: { cislo: string; aktivni: boolean; zeme: string | null; sdilene: boolean; od: string | null }[]; posledniOdeslana: string | null; chyb30: number };
  ucetnictvi: { provider: string; aktivni: boolean; posledniUspech: string | null; chyba: string | null; zmeneno: string | null }[];
  dpd: { zapnuto: boolean; testovaci: boolean; maKlic: boolean; dsw: string | null; zmeneno: string | null; posledniZasilka: string | null; zasilek30: number } | null;
  api: { tokeny: { id: string; nazev: string; rozsah: string[]; posledniPouziti: string | null; zrusen: string | null; zalozen: string }[] };
  webhooky: { id: string; host: string | null; aktivni: boolean; udalosti: string[]; posledniUspech: string | null; chyba: string | null; chybaAt: string | null; nedorucenych7: number }[];
  verejnyWebhook: { host: string | null; posledni: string | null; status: number | null } | null;
};

export type StavIntegrace = {
  id: "sms" | "dpd" | "ucetnictvi" | "api" | "webhooky" | "verejny_webhook";
  nazev: string;
  /** Má servis nárok? null = integrace nárok nepotřebuje. */
  narok: boolean | null;
  aktivni: boolean;
  konfigurace: string;
  /** Poslední DOLOŽENÝ úspěch; null = neevidováno. */
  posledniUspech: string | null;
  popisUspechu: string;
  chyba: string | null;
  ton: Ton;
};

const ma = (naroky: NarokRadek[], moduly: string[], ted: Date) => moduly.some((m) => stavNaroku(naroky.find((n) => n.module === m), ted).platny);
const max = (xs: (string | null)[]) => xs.filter((x): x is string => !!x).sort().at(-1) ?? null;
const PROVIDER: Record<string, string> = { idoklad: "iDoklad", fakturoid: "Fakturoid" };

export function stavIntegraci(p: ProfilServisu, naroky: NarokRadek[], ted: Date): StavIntegrace[] {
  const out: StavIntegrace[] = [];
  // SMS
  const smsNarok = ma(naroky, ["sms"], ted);
  const aktivniCisla = p.sms.cisla.filter((c) => c.aktivni);
  out.push({
    id: "sms", nazev: "SMS", narok: smsNarok, aktivni: aktivniCisla.length > 0,
    konfigurace: aktivniCisla.length ? aktivniCisla.map((c) => `${c.cislo}${c.sdilene ? " (sdílené)" : " (vlastní)"}`).join(", ") : "bez přiděleného čísla",
    posledniUspech: p.sms.posledniOdeslana, popisUspechu: "poslední odeslaná SMS",
    chyba: p.sms.chyb30 > 0 ? `${p.sms.chyb30} SMS s chybou za 30 dní` : null,
    ton: smsNarok && !aktivniCisla.length ? "pozor" : p.sms.chyb30 > 0 ? "pozor" : aktivniCisla.length ? "ok" : "klid",
  });
  // DPD
  const dpd = p.dpd;
  out.push({
    id: "dpd", nazev: "Přeprava DPD", narok: null, aktivni: !!dpd?.zapnuto,
    konfigurace: !dpd ? "nenastaveno" : [dpd.dsw ? `zákazník DPD ${dpd.dsw}` : "chybí číslo zákazníka", dpd.maKlic ? "klíč API uložen" : "chybí klíč API", dpd.testovaci ? "testovací prostředí" : "ostré prostředí"].join(" · "),
    posledniUspech: dpd?.posledniZasilka ?? null, popisUspechu: "poslední vytvořená zásilka",
    chyba: dpd?.zapnuto && (!dpd.dsw || !dpd.maKlic) ? "Zapnuto bez úplného nastavení" : null,
    ton: dpd?.zapnuto ? (!dpd.dsw || !dpd.maKlic ? "problem" : "ok") : "klid",
  });
  // Účetnictví
  const ucNarok = ma(naroky, ["accounting"], ted);
  const uc = p.ucetnictvi.filter((u) => u.aktivni);
  const ucChyba = uc.find((u) => u.chyba && (!u.posledniUspech || (u.zmeneno ?? "") >= u.posledniUspech));
  out.push({
    id: "ucetnictvi", nazev: "Účetnictví", narok: ucNarok, aktivni: uc.length > 0,
    konfigurace: uc.length ? uc.map((u) => PROVIDER[u.provider] ?? u.provider).join(", ") : p.ucetnictvi.length ? "napojení vypnuté" : "nenapojeno",
    posledniUspech: max(uc.map((u) => u.posledniUspech)), popisUspechu: "poslední úspěšný přenos",
    chyba: ucChyba?.chyba ?? null,
    ton: ucChyba ? "problem" : uc.length && !ucNarok ? "pozor" : uc.length ? "ok" : "klid",
  });
  // API
  const apiNarok = ma(naroky, ["api_catalog", "api_inventory"], ted);
  const tokeny = p.api.tokeny.filter((t) => !t.zrusen);
  out.push({
    id: "api", nazev: "API", narok: apiNarok, aktivni: tokeny.length > 0,
    konfigurace: tokeny.length ? `${tokeny.length} ${tokeny.length === 1 ? "aktivní token" : tokeny.length < 5 ? "aktivní tokeny" : "aktivních tokenů"}` : "bez tokenu",
    posledniUspech: max(tokeny.map((t) => t.posledniPouziti)), popisUspechu: "poslední použití tokenu",
    chyba: tokeny.length && !apiNarok ? "Tokeny existují, ale servis nemá nárok na API" : null,
    ton: tokeny.length && !apiNarok ? "pozor" : tokeny.length ? "ok" : "klid",
  });
  // Webhooky API
  const wh = p.webhooky.filter((w) => w.aktivni);
  const whChyba = wh.find((w) => w.chyba && (!w.posledniUspech || (w.chybaAt ?? "") > w.posledniUspech));
  const nedoruceno = wh.reduce((a, w) => a + w.nedorucenych7, 0);
  out.push({
    id: "webhooky", nazev: "Webhooky", narok: apiNarok, aktivni: wh.length > 0,
    konfigurace: wh.length ? wh.map((w) => w.host ?? "neplatná adresa").join(", ") : "bez webhooku",
    posledniUspech: max(wh.map((w) => w.posledniUspech)), popisUspechu: "poslední doručený webhook",
    chyba: whChyba?.chyba ?? (nedoruceno ? `${nedoruceno} nedoručených za 7 dní` : null),
    ton: whChyba || nedoruceno ? "problem" : wh.length ? "ok" : "klid",
  });
  // Veřejný webhook (starší jednoduchý ping)
  if (p.verejnyWebhook) {
    const v = p.verejnyWebhook;
    const ok = v.status !== null && v.status >= 200 && v.status < 300;
    out.push({
      id: "verejny_webhook", nazev: "Veřejný webhook", narok: null, aktivni: true, konfigurace: v.host ?? "neplatná adresa",
      posledniUspech: ok ? v.posledni : null, popisUspechu: "poslední odpověď 2xx",
      chyba: v.status !== null && !ok ? `Poslední odpověď HTTP ${v.status}` : null,
      ton: v.status === null ? "klid" : ok ? "ok" : "problem",
    });
  }
  return out;
}

// ── Životní cyklus ─────────────────────────────────────────────────────────

/** Trvalé smazání: přesná shoda názvu (bez okrajových mezer, rozlišuje velikost písmen). */
export function nazevSouhlasi(zadany: string, nazev: string): boolean {
  const n = nazev.trim();
  return n.length > 0 && zadany.trim() === n;
}

export function dusledkyDeaktivace(k: { clenu: number | null; maPredplatne: boolean }): string[] {
  return [
    `Všichni členové (${k.clenu ?? "?"}) se do servisu nedostanou ani ke čtení; data zůstanou beze změny.`,
    "Zákaznický portál, veřejné formuláře, rezervace, katalog a API servisu přestanou odpovídat.",
    k.maPredplatne ? "Předplatné ani faktury se nemění – pokud nemá platit, vypněte ho v Předplatném." : "Servis nemá aktivní předplatné.",
    "Jde vrátit tlačítkem Aktivovat.",
  ];
}

export function dusledkySmazani(k: { clenu: number | null; pobocek: number | null }): string[] {
  return [
    "Nenávratně se smaže celý servis: zakázky, zákazníci, sklad, faktury, nastavení, SMS konverzace a historie.",
    `Smaže se tým (${k.clenu ?? "?"} členů) a ${k.pobocek ?? "?"} poboček; členům zůstanou jejich účty v jiných servisech.`,
    "Z úložiště se smažou fotky a podpisy servisu.",
    "Evidence plateb a faktur Jobi k servisu se smaže s ním (kaskáda).",
    "Akci nejde vrátit. Před smazáním stáhněte export.",
  ];
}

/** Název souboru exportu – bez diakritiky, stejně jako původní panel. */
export function nazevExportu(nazev: string, ted: Date): string {
  const slug = (nazev || "servis").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase() || "servis";
  return `jobi-export-${slug}-${ted.toISOString().slice(0, 10)}.json`;
}

export function souhrnExportu(pocty: Record<string, number> | undefined, bajtu: number): string {
  const tvar = (n: number, a: string, b: string, c: string) => `${n} ${n === 1 ? a : n >= 2 && n <= 4 ? b : c}`;
  const p = pocty ?? {};
  const casti = ([
    ["tickets", ["zakázka", "zakázky", "zakázek"]],
    ["customers", ["zákazník", "zákazníci", "zákazníků"]],
    ["invoices", ["faktura", "faktury", "faktur"]],
    ["inventory_products", ["položka skladu", "položky skladu", "položek skladu"]],
    ["storage_files", ["soubor", "soubory", "souborů"]],
  ] as [string, [string, string, string]][]).filter(([k]) => (p[k] ?? 0) > 0).map(([k, [a, b, c]]) => tvar(p[k], a, b, c));
  const kb = Math.round(bajtu / 1024);
  return `${casti.join(" · ") || "Servis je prázdný"} — soubor ${kb >= 1024 ? `${(kb / 1024).toFixed(1).replace(".", ",")} MB` : `${kb} kB`}`;
}

// ── Profil: odvozené údaje ───────────────────────────────────────────────

/** Poslední doložená aktivita: nejnovější z (zakázka, přihlášení člena, SMS, zásilka, použití API). */
export function posledniAktivita(p: ProfilServisu): { kdy: string; co: string } | null {
  const kandidati: { kdy: string | null; co: string }[] = [
    { kdy: p.aktivita.posledniZakazka, co: "založená zakázka" },
    { kdy: p.aktivita.posledniPrihlaseni, co: "přihlášení člena" },
    { kdy: p.sms.posledniOdeslana, co: "odeslaná SMS" },
    { kdy: p.dpd?.posledniZasilka ?? null, co: "zásilka DPD" },
    { kdy: max(p.api.tokeny.map((t) => t.posledniPouziti)), co: "volání API" },
  ];
  const nej = kandidati.filter((k): k is { kdy: string; co: string } => !!k.kdy).sort((a, b) => b.kdy.localeCompare(a.kdy))[0];
  return nej ?? null;
}

/** „3 roky 2 měsíce“, „5 měsíců“, „12 dní“. */
export function delkaVztahu(od: string, ted: Date): string {
  const a = new Date(od);
  let m = (ted.getFullYear() - a.getFullYear()) * 12 + ted.getMonth() - a.getMonth() - (ted.getDate() < a.getDate() ? 1 : 0);
  if (m < 1) { const dni = Math.max(0, Math.floor((ted.getTime() - a.getTime()) / DEN)); return `${dni} ${dni === 1 ? "den" : dni < 5 && dni > 0 ? "dny" : "dní"}`; }
  const r = Math.floor(m / 12); m %= 12;
  const tr = r ? `${r} ${r === 1 ? "rok" : r < 5 ? "roky" : "let"}` : "";
  const tm = m ? `${m} ${m === 1 ? "měsíc" : m < 5 ? "měsíce" : "měsíců"}` : "";
  return [tr, tm].filter(Boolean).join(" ");
}

/** Oblíbené (připnuté) servisy – seznam id bez duplicit, nejnovější první. */
export function prepniOblibeny(seznam: readonly string[], id: string): string[] {
  return seznam.includes(id) ? seznam.filter((x) => x !== id) : [id, ...seznam].slice(0, 50);
}
export function prectiOblibene(raw: string | null): string[] {
  try {
    const v = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && /^[0-9a-f-]{36}$/i.test(x)))] : [];
  } catch { return []; }
}

/** Použití modulů z analytiky servisu (funkce s nárokem → modul). */
export function pouzitiZAnalytiky(funkce: FunkceServisu[] | null | undefined): Partial<Record<string, PouzitiModulu>> {
  const out: Partial<Record<string, PouzitiModulu>> = {};
  for (const f of funkce ?? []) {
    for (const m of f.funkce.narok ?? []) {
      if (out[m]) continue;
      const p = f.pouziti && "pocet" in f.pouziti ? f.pouziti : null;
      out[m] = { stav: f.stav, aktivni: f.aktivni, nastaveno: f.nastaveno, pocet: p?.pocet ?? null, posledni: p?.posledni ?? null, definice: f.funkce.mira?.definice ?? null };
    }
  }
  return out;
}
