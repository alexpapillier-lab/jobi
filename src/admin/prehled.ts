/**
 * Čistá logika Owneru: z načtených dat skládá souhrn servisu (čtyři nezávislé
 * stavy – obchodní, platba, aktivita, technika), pohledy, čísla Přehledu
 * a seznam „K vyřízení“. Bez Reactu a bez sítě, aby šla testovat.
 *
 * Zásada: co není podložené daty, je `null` (rozhraní ukáže „nedostupné“),
 * nikdy vymyšlená nula.
 */
import { dniPoSplatnosti, stavPlatby, type PlatbaServisu, type StavPlatby } from "../lib/platbyServisu";
import type { Cesta } from "./smerovani";
import { zacatekObdobi } from "./analytika/rady";

export type Servis = { service_id: string; service_name: string; role?: string; active?: boolean; member_count?: number; created_at?: string | null; owner_email?: string | null };
export type Narok = { service_id: string; module: string; active: boolean; valid_until: string | null; zdroj?: string | null; quota?: number | null };
export type Chyba = { service_id: string | null; service_name: string | null; code: string; created_at: string; message?: string | null; app_version?: string | null; platform?: string | null };
export type SmsPrehled = { kolize: unknown[]; neprirazene: unknown[] };
export type Fakturace = {
  serviceId: string;
  tarif?: string | null;
  /** standard | individualni | interni | testovaci */
  rezim?: string | null;
  fakturacniEmail?: string | null;
  zkusebniDo?: string | null;
  kredit?: number | null;
  firma?: { ulice?: string | null; mesto?: string | null; ico?: string | null; email?: string | null } | null;
};
/** Zakázky založené za posledních `dni` dní (jen servis a čas, žádný obsah). */
/**
 * Aktivita servisů pro seznam. Ze serverové agregace přijde rovnou
 * `poServisech` (radky prázdné); bez ní (nebo v ukázce) se počítá z řádků.
 */
export type Zakazky = {
  radky: { service_id: string; created_at: string }[];
  dni: number;
  uplne: boolean;
  poServisech?: Record<string, { ted: number; pred: number; posledni: string | null }>;
  zdroj?: "server" | "prohlizec";
};

export type Ton = "ok" | "pozor" | "problem" | "klid";
export type Obchod = "platici" | "zkusebni" | "bez_tarifu" | "interni" | "testovaci" | "vypnuty";
export type Aktivita = "aktivni" | "klesa" | "neaktivni" | "neznama";

export const NAZEV_OBCHODU: Record<Obchod, string> = {
  platici: "Platící", zkusebni: "Zkušební", bez_tarifu: "Bez tarifu", interni: "Interní", testovaci: "Testovací", vypnuty: "Vypnutý",
};
export const NAZEV_AKTIVITY: Record<Aktivita, string> = { aktivni: "Aktivní", klesa: "Klesá", neaktivni: "Bez aktivity", neznama: "Nedostupné" };

export const TON_OBCHODU: Record<Obchod, Ton> = { platici: "ok", zkusebni: "pozor", bez_tarifu: "klid", interni: "klid", testovaci: "klid", vypnuty: "klid" };
export const TON_PLATBY: Record<StavPlatby, Ton> = { zaplaceno: "ok", ceka: "klid", splatne: "pozor", po_splatnosti: "problem", neaktivni: "klid" };
export const TON_AKTIVITY: Record<Aktivita, Ton> = { aktivni: "ok", klesa: "pozor", neaktivni: "klid", neznama: "klid" };

export type SouhrnServisu = {
  id: string;
  nazev: string;
  obchod: Obchod;
  /** Počítá se do obchodních čísel (není interní, testovací ani vypnutý). */
  obchodni: boolean;
  tarif: string | null;
  cenaMesicne: number | null;
  zkusebniDo: string | null;
  platba: StavPlatby;
  /** Servis sám nahlásil zaplacení – čeká na ověření v bance. */
  platbaOverit: boolean;
  dniPoSplatnosti: number;
  /** null = data o zakázkách nejsou k dispozici. */
  zakazky30: number | null;
  zakazkyPred30: number | null;
  posledniZakazka: string | null;
  aktivita: Aktivita;
  clenu: number | null;
  /** Přihlašovací e-mail zakladatele (nejstaršího vlastníka); null = neznámý. */
  vlastnikEmail: string | null;
  /** Kdy servis vznikl. */
  zalozeno: string | null;
  modulu: number;
  chyb24h: number;
  chybiFakturacni: string[];
};

const DEN = 86_400_000;

export function platnyNarok(n: Narok, ted: Date): boolean {
  return n.active && (!n.valid_until || new Date(n.valid_until).getTime() > ted.getTime());
}

export function sklonuj(n: number, jeden: string, dva: string, pet: string): string {
  return `${n} ${n === 1 ? jeden : n >= 2 && n <= 4 ? dva : pet}`;
}

export type Zdroje = {
  servisy: Servis[];
  naroky: Narok[];
  platby: PlatbaServisu[];
  chyby: Chyba[];
  sms: SmsPrehled | null;
  fakturace: Fakturace[] | null;
  zakazky: Zakazky | null;
};

/** Souhrny všech servisů jedním průchodem (žádné vnořené hledání na servis). */
export function sestavSouhrny(z: Zdroje, ted: Date): SouhrnServisu[] {
  const platby = new Map(z.platby.map((p) => [p.serviceId, p]));
  const fakturace = new Map((z.fakturace ?? []).map((f) => [f.serviceId, f]));
  const naroky = new Map<string, Narok[]>();
  for (const n of z.naroky) {
    if (!platnyNarok(n, ted)) continue;
    const s = naroky.get(n.service_id); if (s) s.push(n); else naroky.set(n.service_id, [n]);
  }
  const chyby = new Map<string, number>();
  const od24 = ted.getTime() - DEN;
  for (const ch of z.chyby) if (ch.service_id && new Date(ch.created_at).getTime() >= od24) chyby.set(ch.service_id, (chyby.get(ch.service_id) ?? 0) + 1);

  // Neúplná data se nepočítají vůbec – dolní odhad by vypadal jako pokles.
  const zakazky = z.zakazky?.uplne ? z.zakazky : null;
  const zak = new Map<string, { ted: number; pred: number; posledni: string }>();
  if (zakazky?.poServisech) {
    for (const [id, a] of Object.entries(zakazky.poServisech)) zak.set(id, { ted: a.ted, pred: a.pred, posledni: a.posledni ?? "" });
  } else if (zakazky) {
    // N kalendářních dnů v Praze včetně dneška – stejně jako server a analytika.
    const od30 = zacatekObdobi(ted, 30).getTime(), od60 = zacatekObdobi(ted, 60).getTime();
    for (const r of zakazky.radky) {
      const t = new Date(r.created_at).getTime();
      if (t < od60) continue;
      const s = zak.get(r.service_id) ?? { ted: 0, pred: 0, posledni: r.created_at };
      if (t >= od30) s.ted += 1; else s.pred += 1;
      if (r.created_at > s.posledni) s.posledni = r.created_at;
      zak.set(r.service_id, s);
    }
  }

  return z.servisy.map((s) => {
    const moje = naroky.get(s.service_id) ?? [];
    const pristup = moje.find((n) => n.module === "access");
    const p = platby.get(s.service_id);
    const f = fakturace.get(s.service_id);
    const plati = !!p && p.aktivni && p.cenaMesicne > 0;
    const zkusebniDo = !plati && pristup?.valid_until ? pristup.valid_until : null;

    let obchod: Obchod;
    if (s.active === false) obchod = "vypnuty";
    else if (f?.rezim === "interni") obchod = "interni";
    else if (f?.rezim === "testovaci") obchod = "testovaci";
    else if (plati) obchod = "platici";
    else if (zkusebniDo) obchod = "zkusebni";
    else obchod = "bez_tarifu";

    const a = zak.get(s.service_id);
    const zakazky30 = zakazky ? (a?.ted ?? 0) : null;
    const zakazkyPred30 = zakazky && zakazky.dni >= 60 ? (a?.pred ?? 0) : null;
    let aktivita: Aktivita = "neznama";
    if (zakazky30 !== null) {
      if (zakazky30 === 0) aktivita = "neaktivni";
      else if (zakazkyPred30 !== null && zakazkyPred30 >= 4 && zakazky30 < zakazkyPred30 / 2) aktivita = "klesa";
      else aktivita = "aktivni";
    }

    const chybi: string[] = [];
    if (f && plati && f.rezim !== "interni" && f.rezim !== "testovaci") {
      if (!f.firma?.ulice || !f.firma?.mesto) chybi.push("adresa");
      if (!f.firma?.ico) chybi.push("IČO");
      if (!(f.fakturacniEmail || f.firma?.email)) chybi.push("e-mail");
    }

    return {
      id: s.service_id,
      nazev: s.service_name || "Bez názvu",
      obchod,
      obchodni: obchod === "platici" || obchod === "zkusebni" || obchod === "bez_tarifu",
      tarif: f?.tarif ?? null,
      cenaMesicne: plati ? p!.cenaMesicne : null,
      zkusebniDo,
      platba: p ? stavPlatby(p, ted) : "neaktivni",
      platbaOverit: !!p && !!p.nahlasenoAt && !p.zaplacenoAt,
      dniPoSplatnosti: p ? dniPoSplatnosti(p.denPlatby, p.obdobi, ted) : 0,
      zakazky30, zakazkyPred30,
      posledniZakazka: a?.posledni || null,
      aktivita,
      clenu: typeof s.member_count === "number" ? s.member_count : null,
      vlastnikEmail: s.owner_email || null,
      zalozeno: s.created_at || null,
      modulu: moje.filter((n) => n.module !== "access").length,
      chyb24h: chyby.get(s.service_id) ?? 0,
      chybiFakturacni: chybi,
    };
  });
}

// ── Pohledy na seznam servisů ───────────────────────────────────────────────

export const POHLEDY = ["zakaznici", "pozornost", "platici", "zkusebni", "dluzici", "neaktivni", "testovaci", "interni", "vypnute", "vse"] as const;
export type Pohled = (typeof POHLEDY)[number];
export const NAZEV_POHLEDU: Record<Pohled, string> = {
  zakaznici: "Zákazníci", pozornost: "K pozornosti", platici: "Platící", zkusebni: "Zkušební", dluzici: "Dluží", neaktivni: "Bez aktivity",
  testovaci: "Testovací", interni: "Interní a testovací", vypnute: "Vypnuté", vse: "Vše",
};

export function odpovidaPohledu(s: SouhrnServisu, p: Pohled): boolean {
  switch (p) {
    case "vse": return true;
    // Počítá obrazovka Servisy ze signálů (analytika/signaly.ts).
    case "pozornost": return false;
    // Interní servisy (vlastní servis majitele) jsou v první záložce taky – do čísel se nepočítají (obchodni = false).
    case "zakaznici": return s.obchodni || s.obchod === "interni";
    case "platici": return s.obchod === "platici";
    case "zkusebni": return s.obchod === "zkusebni";
    case "dluzici": return s.obchodni && (s.platba === "po_splatnosti" || s.platba === "splatne");
    case "neaktivni": return s.obchodni && (s.aktivita === "neaktivni" || s.aktivita === "klesa");
    case "testovaci": return s.obchod === "testovaci";
    case "interni": return s.obchod === "interni" || s.obchod === "testovaci";
    case "vypnute": return s.obchod === "vypnuty";
  }
}

/** Hledání bez diakritiky a velikosti písmen; hledá i v začátku ID. */
export function bezDiakritiky(t: string): string {
  return t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}
export function odpovidaHledani(s: { id: string; nazev: string; vlastnikEmail?: string | null }, dotaz: string): boolean {
  const d = bezDiakritiky(dotaz);
  if (!d) return true;
  if (s.vlastnikEmail && s.vlastnikEmail.toLowerCase().includes(d)) return true;
  return bezDiakritiky(s.nazev).includes(d) || s.id.replace(/-/g, "").startsWith(d.replace(/-/g, ""));
}

export const SLOUPCE_RAZENI = ["nazev", "obchod", "cena", "platba", "aktivita", "zakazky", "clenu", "chyby", "vlastnik", "zalozeno"] as const;
export type Razeni = { sloupec: (typeof SLOUPCE_RAZENI)[number]; sestupne: boolean };

const PORADI_PLATBY: Record<StavPlatby, number> = { po_splatnosti: 0, splatne: 1, ceka: 2, zaplaceno: 3, neaktivni: 4 };
const PORADI_OBCHODU: Record<Obchod, number> = { platici: 0, zkusebni: 1, bez_tarifu: 2, interni: 3, testovaci: 4, vypnuty: 5 };

export function seradServisy(seznam: SouhrnServisu[], r: Razeni): SouhrnServisu[] {
  const cislo = (n: number | null) => (n === null ? -1 : n);
  const klic = (s: SouhrnServisu): number | string => {
    switch (r.sloupec) {
      case "nazev": return bezDiakritiky(s.nazev);
      case "obchod": return PORADI_OBCHODU[s.obchod];
      case "cena": return cislo(s.cenaMesicne);
      case "platba": return PORADI_PLATBY[s.platba];
      case "aktivita": return s.posledniZakazka ?? "";
      case "zakazky": return cislo(s.zakazky30);
      case "clenu": return cislo(s.clenu);
      case "chyby": return s.chyb24h;
      case "vlastnik": return (s.vlastnikEmail ?? "").toLowerCase();
      case "zalozeno": return s.zalozeno ?? "";
    }
  };
  const smer = r.sestupne ? -1 : 1;
  // Klíč se spočítá jednou na servis (ne 2× na každé porovnání) a porovnává se
  // sdíleným Collatorem – `localeCompare(x, "cs")` staví collator při každém
  // volání. Výsledek je stejný, při 1 000 servisech ~10× rychlejší.
  const s = seznam.map((x) => ({ x, k: klic(x) }));
  s.sort((a, b) => {
    const v = typeof a.k === "string" ? CS.compare(a.k, b.k as string) : a.k - (b.k as number);
    return v !== 0 ? v * smer : CS.compare(a.x.nazev, b.x.nazev);
  });
  return s.map((y) => y.x);
}
const CS = new Intl.Collator("cs");

// ── K vyřízení ──────────────────────────────────────────────────────────────

/** Skupiny úkolů v centru K vyřízení (pořadí = priorita zobrazení). */
export const SKUPINY_UKOLU = [
  { id: "po_splatnosti", nazev: "Platby po splatnosti", popis: "Tento měsíc nezaplaceno víc než 3 dny po dni platby. Starší dluhy jsou v Platby → Pohledávky." },
  { id: "k_overeni", nazev: "Platby k ověření", popis: "Servis nahlásil „Zaplaceno“ – ověřte v bance a zapište." },
  { id: "splatne", nazev: "Splatné platby", popis: "Den platby tohoto měsíce nastal, běží tolerance 3 dnů." },
  { id: "technicke", nazev: "Technické problémy", popis: "Chyby hlášené aplikací za 24 h." },
  { id: "zkusebni", nazev: "Končící zkušební období", popis: "Zkušební období skončí do 7 dní a servis nemá tarif." },
  { id: "pokles", nazev: "Pokles aktivity", popis: "Platící servis zakládá výrazně méně zakázek než v předchozích 30 dnech, nebo žádné." },
  { id: "sms", nazev: "Zadržené SMS a kolize", popis: "Příchozí SMS čekají na přiřazení, nebo kolize telefonů." },
  { id: "konfigurace", nazev: "Chybějící konfigurace", popis: "Chybí fakturační údaje potřebné k fakturaci." },
  { id: "naklady", nazev: "Náklady Jobi", popis: "Překročený měsíční limit kategorie nebo očekávané platby čekající na potvrzení. Nic se neplatí automaticky." },
  { id: "crm", nazev: "Interní úkoly a kontakty", popis: "Úkoly z CRM po termínu nebo na dnešek a naplánované kontakty zákazníků. Jen připomínky – nic se nikomu neposílá." },
] as const;
export type SkupinaUkolu = (typeof SKUPINY_UKOLU)[number]["id"];

export type Ukol = {
  klic: string;
  ton: Exclude<Ton, "ok">;
  druh: "Platba" | "Zkušební" | "SMS" | "Chyba" | "Fakturace" | "Aktivita" | "Náklad" | "Úkol";
  skupina: SkupinaUkolu;
  /** Finanční dopad (Kč), kde dává smysl; null = bez přímého dopadu / nevíme. */
  castka: number | null;
  text: string;
  detail: string;
  /** Jak dlouho to čeká, lidsky („10 dní“, „dnes“). */
  stari: string | null;
  servis: string | null;
  akce: string;
  cil: Cesta;
};

const PORADI: Record<Ukol["ton"], number> = { problem: 0, pozor: 1, klid: 2 };
const kc = (n: number) => `${Math.round(n).toLocaleString("cs-CZ")} Kč`;

function pred(iso: string, ted: Date): string {
  const dni = Math.floor((ted.getTime() - new Date(iso).getTime()) / DEN);
  if (dni <= 0) return "dnes";
  return dni === 1 ? "včera" : `${dni} dní`;
}

export function sestavUkoly(z: Zdroje, souhrny: SouhrnServisu[], ted: Date): Ukol[] {
  const ukoly: Ukol[] = [];
  const podleId = new Map(souhrny.map((s) => [s.id, s]));
  const platby = new Map(z.platby.map((p) => [p.serviceId, p]));

  for (const s of souhrny) {
    if (s.obchod === "vypnuty") continue;
    const p = platby.get(s.id);
    const platbyCil: Cesta = { sekce: "penize", cast: "platby" };
    if (p && s.platbaOverit) {
      ukoly.push({ klic: `overit:${s.id}`, ton: "pozor", druh: "Platba", skupina: "k_overeni", castka: p.cenaMesicne, text: `${s.nazev} nahlásil zaplacení`, detail: `${kc(p.nahlasenoCastka ?? p.cenaMesicne)}${(p.provize ?? 0) > 0 ? ` (z toho provize ${kc(p.provize ?? 0)})` : ""} · ověřte v bance a zapište`, stari: pred(p.nahlasenoAt!, ted), servis: s.id, akce: "Zapsat platbu", cil: platbyCil });
    } else if (p && s.platba === "po_splatnosti") {
      ukoly.push({ klic: `platba:${s.id}`, ton: "problem", druh: "Platba", skupina: "po_splatnosti", castka: p.cenaMesicne, text: `${s.nazev} je po splatnosti`, detail: kc(p.cenaMesicne), stari: sklonuj(s.dniPoSplatnosti, "den", "dny", "dní"), servis: s.id, akce: "Otevřít platby", cil: platbyCil });
    } else if (p && s.platba === "splatne") {
      ukoly.push({ klic: `platba:${s.id}`, ton: "pozor", druh: "Platba", skupina: "splatne", castka: p.cenaMesicne, text: `${s.nazev} má zaplatit`, detail: kc(p.cenaMesicne), stari: s.dniPoSplatnosti === 0 ? "dnes" : sklonuj(s.dniPoSplatnosti, "den", "dny", "dní"), servis: s.id, akce: "Otevřít platby", cil: platbyCil });
    }
    if (s.obchod === "zkusebni" && s.zkusebniDo) {
      const zbyva = Math.ceil((new Date(s.zkusebniDo).getTime() - ted.getTime()) / DEN);
      if (zbyva >= 0 && zbyva <= 7) {
        ukoly.push({ klic: `zkusebni:${s.id}`, ton: "pozor", druh: "Zkušební", skupina: "zkusebni", castka: null, text: `${s.nazev}: zkušební období končí ${zbyva === 0 ? "dnes" : `za ${sklonuj(zbyva, "den", "dny", "dní")}`}`, detail: s.zakazky30 === null ? "Zatím bez placeného tarifu" : `${sklonuj(s.zakazky30, "zakázka", "zakázky", "zakázek")} za 30 dní · zatím bez tarifu`, stari: null, servis: s.id, akce: "Nastavit tarif", cil: { sekce: "servisy", servis: s.id, zalozka: "moduly" } });
      }
    }
    // Pokles aktivity jen u platících zákazníků (stejné pravidlo jako pohled „Bez aktivity“ v Servisech).
    if (s.obchodni && s.obchod === "platici" && (s.aktivita === "klesa" || s.aktivita === "neaktivni")) {
      ukoly.push({ klic: `aktivita:${s.id}`, ton: s.aktivita === "klesa" ? "pozor" : "klid", druh: "Aktivita", skupina: "pokles", castka: s.cenaMesicne,
        text: s.aktivita === "klesa" ? `${s.nazev}: aktivita klesá` : `${s.nazev}: žádná zakázka za 30 dní`,
        detail: `${sklonuj(s.zakazky30 ?? 0, "zakázka", "zakázky", "zakázek")} za 30 dní, předtím ${s.zakazkyPred30 ?? "–"} · platí ${s.cenaMesicne ? kc(s.cenaMesicne) : "–"}/měs.`,
        stari: s.posledniZakazka ? pred(s.posledniZakazka, ted) : null, servis: s.id, akce: "Analytika", cil: { sekce: "servisy", servis: s.id, zalozka: "analytika" } });
    }
    if (s.chybiFakturacni.length > 0) {
      ukoly.push({ klic: `udaje:${s.id}`, ton: "klid", druh: "Fakturace", skupina: "konfigurace", castka: null, text: `${s.nazev}: chybí fakturační údaje`, detail: `Chybí ${s.chybiFakturacni.join(", ")}`, stari: null, servis: s.id, akce: "Doplnit", cil: { sekce: "penize", cast: "faktury" } });
    }
  }

  const zadrzene = z.sms?.neprirazene.length ?? 0;
  if (zadrzene > 0) ukoly.push({ klic: "sms:zadrzene", ton: "pozor", druh: "SMS", skupina: "sms", castka: null, text: `${sklonuj(zadrzene, "zadržená zpráva čeká", "zadržené zprávy čekají", "zadržených zpráv čeká")} na rozhodnutí`, detail: "Příchozí SMS, které nešly bezpečně přiřadit servisu", stari: null, servis: null, akce: "Rozhodnout", cil: { sekce: "provoz", cast: "sms" } });
  const kolizi = z.sms?.kolize.length ?? 0;
  if (kolizi > 0) ukoly.push({ klic: "sms:kolize", ton: "pozor", druh: "SMS", skupina: "sms", castka: null, text: `${sklonuj(kolizi, "kolize telefonu", "kolize telefonů", "kolizí telefonů")} mezi servisy`, detail: "Stejný zákazník u více servisů na sdíleném čísle", stari: null, servis: null, akce: "Zobrazit", cil: { sekce: "provoz", cast: "sms" } });

  for (const sk of seskupChyby(z.chyby, ted).slice(0, 4)) {
    const nazev = sk.servisu === 1 && sk.servis ? (podleId.get(sk.servis)?.nazev ?? "1 servis") : sklonuj(sk.servisu, "servis", "servisy", "servisů");
    ukoly.push({ klic: `chyba:${sk.kod}`, ton: sk.vazna ? "problem" : "klid", druh: "Chyba", skupina: "technicke", castka: null, text: `${sk.kod} · ${sk.pocet}×`, detail: sk.servisu === 0 ? "Bez servisu" : nazev, stari: pred(sk.posledni, ted), servis: sk.servisu === 1 ? sk.servis : null, akce: "Zobrazit chyby", cil: { sekce: "provoz", cast: "chyby" } });
  }

  return ukoly.sort((a, b) => PORADI[a.ton] - PORADI[b.ton]);
}

export type Skupina = { id: SkupinaUkolu; nazev: string; popis: string; ton: Exclude<Ton, "ok">; ukoly: Ukol[]; castka: number | null; servisu: number };

/** Úkoly po skupinách; nejzávažnější skupina první, kritické (problém) nikdy nezapadnou. */
export function seskupUkoly(ukoly: readonly Ukol[]): Skupina[] {
  return SKUPINY_UKOLU.map((g) => {
    const u = ukoly.filter((x) => x.skupina === g.id);
    const castky = u.map((x) => x.castka).filter((x): x is number => x !== null);
    const ton = u.some((x) => x.ton === "problem") ? "problem" : u.some((x) => x.ton === "pozor") ? "pozor" : "klid";
    return { ...g, ton, ukoly: u, castka: castky.length ? castky.reduce((a, b) => a + b, 0) : null, servisu: new Set(u.map((x) => x.servis).filter(Boolean)).size } as Skupina;
  }).filter((g) => g.ukoly.length > 0)
    .sort((a, b) => PORADI[a.ton] - PORADI[b.ton] || SKUPINY_UKOLU.findIndex((x) => x.id === a.id) - SKUPINY_UKOLU.findIndex((x) => x.id === b.id));
}

export type SkupinaChyb = { kod: string; pocet: number; posledni: string; servisu: number; servis: string | null; vazna: boolean; verze: string[]; hlaska: string | null };

/** Stejné chyby za posledních 24 h pod jedním řádkem, nejčastější první. */
export function seskupChyby(chyby: Chyba[], ted: Date): SkupinaChyb[] {
  const od = ted.getTime() - DEN;
  const m = new Map<string, SkupinaChyb & { ids: Set<string>; v: Set<string> }>();
  for (const ch of chyby) {
    if (new Date(ch.created_at).getTime() < od) continue;
    let s = m.get(ch.code);
    if (!s) { s = { kod: ch.code, pocet: 0, posledni: ch.created_at, servisu: 0, servis: null, vazna: ch.code.startsWith("edge.") || ch.code.startsWith("zaloha."), verze: [], hlaska: ch.message ?? null, ids: new Set(), v: new Set() }; m.set(ch.code, s); }
    s.pocet += 1;
    if (ch.created_at > s.posledni) { s.posledni = ch.created_at; s.hlaska = ch.message ?? s.hlaska; }
    if (ch.service_id) s.ids.add(ch.service_id);
    if (ch.app_version) s.v.add(ch.app_version);
  }
  return [...m.values()].map(({ ids, v, ...s }) => ({ ...s, servisu: ids.size, servis: ids.size === 1 ? [...ids][0] : null, verze: [...v].sort() })).sort((a, b) => b.pocet - a.pocet);
}

// ── Čísla Přehledu ──────────────────────────────────────────────────────────

export type Cisla = {
  /** Součet měsíčních cen platících zákazníků (bez interních a testovacích). */
  mrr: number | null;
  platicich: number | null;
  zkusebnich: number;
  /** Platby zapsané jako přijaté za aktuální měsíc. */
  prijato: number | null;
  ocekavano: number | null;
  /** Příjmy − náklady. Počítá ho Ekonomika (PrehledEkonomiky); Přehled ho zatím nepřebírá → null. */
  vysledek: number | null;
};

export function cisla(z: Zdroje, souhrny: SouhrnServisu[], selhaloPlatby: boolean): Cisla {
  const obchodni = new Set(souhrny.filter((s) => s.obchodni).map((s) => s.id));
  const platici = souhrny.filter((s) => s.obchod === "platici");
  const moje = z.platby.filter((p) => obchodni.has(p.serviceId));
  const prijato = moje.filter((p) => p.zaplacenoAt).reduce((a, p) => a + (Number(p.zaplacenoCastka ?? p.cenaMesicne) || 0), 0);
  return {
    mrr: selhaloPlatby ? null : platici.reduce((a, s) => a + (s.cenaMesicne ?? 0), 0),
    platicich: selhaloPlatby ? null : platici.length,
    zkusebnich: souhrny.filter((s) => s.obchod === "zkusebni").length,
    prijato: selhaloPlatby ? null : prijato,
    ocekavano: selhaloPlatby ? null : platici.reduce((a, s) => a + (s.cenaMesicne ?? 0), 0),
    vysledek: null,
  };
}
