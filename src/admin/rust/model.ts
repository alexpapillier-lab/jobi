/**
 * Růst a produktová analytika Owneru (etapa 7, body 19–25) – čisté funkce bez
 * Reactu a sítě, testy v rust.test.ts.
 *
 * Zásady (jobi-interni:docs/owner2/proud-D.md):
 *  - Žádné skóre bez historie. Zdraví = sada vysvětlitelných signálů, každý
 *    s pravidlem a důvodem s čísly; bez signálu nikdy „rizikový“.
 *  - Aktivita se srovnává jen s vlastní historií servisu; noví zákazníci,
 *    malá data a sezónnost se hodnotí zvlášť (ne jako pokles).
 *  - Nesrovnatelné jednotky funkcí se nesčítají; jednotkou srovnání mezi
 *    funkcemi je jen počet servisů.
 *  - Historické konverze jen ze skutečných časů (rust_milniky_servisu);
 *    co nemá čas, je „neměřeno“, nikdy dopočet z dnešního stavu.
 *  - Report i porovnání používají stejné výpočty jako zbytek Owneru
 *    (prehled.ts, analytika/, ekonomika/model.ts) – žádná druhá metodika.
 */
import type { SouhrnServisu } from "../prehled";
import { sestavHash } from "../smerovani";
import { FUNKCE, type FunkceServisu } from "../analytika/funkce";
import { celkovyStav, razeni, signalySeznamu, type Signal, type Vaha } from "../analytika/signaly";
import type { Mesic, PohybMrr, Ziskovost } from "../ekonomika/model";
import { onboardingKroky } from "../../lib/onboardingKroky";
import { csvBunka } from "../csv";

const DEN = 86_400_000;
const dniMezi = (od: string | Date, doD: string | Date) => Math.floor((new Date(doD).getTime() - new Date(od).getTime()) / DEN);
const prumer = (x: readonly number[]) => (x.length ? x.reduce((a, b) => a + b, 0) / x.length : 0);
const des = (n: number) => n.toLocaleString("cs-CZ", { maximumFractionDigits: 1, minimumFractionDigits: 0 });
export const sklon = (n: number, j: string, d: string, p: string) => `${n} ${n === 1 ? j : n >= 2 && n <= 4 ? d : p}`;

// ── Vstupy ze serveru ──────────────────────────────────────────────────────

/** Týdenní řada servisu: 7 pražských dnů, poslední prvek končí dneškem. */
export type TydenniRada = { zalozene: number[]; dokoncene: number[]; aktivniDny: number[] };

export type Milniky = {
  serviceId: string;
  aktivni: boolean | null;
  zalozen: string | null;
  registrace: string | null;
  prvniZakazka: string | null;
  prvniDokoncena: string | null;
  /** YYYY-MM-DD: první den s ≥ 8 dny se zakázkou za 30 dní. */
  pravidelneOd: string | null;
  /** YYYY-MM-01 nejstarší zapsané platby. */
  prvniPlatba: string | null;
  placenyOd: string | null;
  ukoncenoK: string | null;
  /** Telemetrie První kroky (jen když je tabulka na serveru). */
  nastaveniHotovo: string | null;
  telemetrie: boolean;
};

/** Využití jedné míry (servis × míra). */
export type PouzitiMiry = { pocet: number; prvni: string | null; posledni: string | null };
/** servisId → klíč míry („sms.odeslane“) → využití. */
export type PouzitiServisu = Map<string, Map<string, PouzitiMiry>>;

/** Volitelný vstup z CRM (proud A) – dokud není, je null a obrazovky to řeknou. */
export type VstupCrm = {
  otevrenePozadavky?: Map<string, { pocet: number; nejstarsi: string | null }>;
  zdrojeZiskani?: Map<string, string>;
  prilezitosti?: { serviceId: string | null; nazev: string; hodnota: number | null; stav: string }[];
} | null;

export const klicMiry = (funkceId: string, miraId: string) => `${funkceId}.${miraId}`;

// ── 19. Customer Health ────────────────────────────────────────────────────

export const MIN_TYDNU_TRENDU = 8;
/** Obvyklý týden = průměr týdnů 3–14 zpět (12 týdnů); aktuální = poslední 2 týdny. */
const ZAKLAD = { od: -14, do: -2 } as const;

export type HodnoceniAktivity =
  | { druh: "novy"; tydnu: number }
  | { druh: "malo_dat"; obvykle: number }
  | { druh: "pokles"; obvykle: number; ted: number; sezonni: { loni: number; loniObvykle: number } | null }
  | { druh: "zastaveni"; obvykle: number; tydnu: number }
  | { druh: "ok"; obvykle: number; ted: number };

/**
 * Aktivita proti vlastní historii servisu. Nový servis (< 8 týdnů) a servis
 * s obvykle < 1 zakázkou týdně se nehodnotí trendem (malá data). Pokles =
 * poslední 2 týdny pod polovinou obvyklého týdne (servis s obvykle ≥ 3);
 * zastavení = 3 týdny bez zakázky u servisu s obvykle ≥ 1 týdně.
 * Sezónnost: s historií ≥ 66 týdnů se porovná stejné období loni; když loni
 * proběhl podobný pokles, signál je jen informace.
 */
export function hodnotAktivitu(zalozene: readonly number[], stariDni: number | null): HodnoceniAktivity {
  const tydnu = stariDni === null ? zalozene.length : Math.min(zalozene.length, Math.floor(stariDni / 7));
  if (tydnu < MIN_TYDNU_TRENDU) return { druh: "novy", tydnu: Math.max(0, tydnu) };
  const n = zalozene.length;
  // Jen týdny, kdy servis existoval (starší nuly nejsou „nečinnost“).
  const odIdx = Math.max(0, n - tydnu, n + ZAKLAD.od);
  const zaklad = zalozene.slice(odIdx, n + ZAKLAD.do);
  const obvykle = prumer(zaklad);
  const ted = prumer(zalozene.slice(-2));
  if (obvykle < 1) return { druh: "malo_dat", obvykle };
  if (zalozene.slice(-3).every((x) => x === 0)) return { druh: "zastaveni", obvykle, tydnu: 3 };
  if (obvykle >= 3 && ted < obvykle * 0.5) {
    let sezonni: { loni: number; loniObvykle: number } | null = null;
    if (tydnu >= 66 && n >= 66) {
      const loni = prumer(zalozene.slice(n - 54, n - 52));
      const loniObvykle = prumer(zalozene.slice(n - 66, n - 54));
      if (loniObvykle >= 3 && loni < loniObvykle * 0.5) sezonni = { loni, loniObvykle };
    }
    return { druh: "pokles", obvykle, ted, sezonni };
  }
  return { druh: "ok", obvykle, ted };
}

/** Aktivní dny (dny s úkonem v zakázkách): poslední 4 týdny proti týdnům 5–16 zpět. */
export function poklesAktivnichDni(dny: readonly number[], stariDni: number | null): { obvykle: number; ted: number } | null {
  const n = dny.length;
  const tydnu = stariDni === null ? n : Math.min(n, Math.floor(stariDni / 7));
  if (tydnu < 12 || n < 16) return null;
  const zaklad = dny.slice(Math.max(n - tydnu, n - 16), n - 4);
  const obvykle = prumer(zaklad), ted = prumer(dny.slice(-4));
  return obvykle >= 2 && ted < obvykle * 0.5 ? { obvykle, ted } : null;
}

export type VstupZdravi = {
  ted: Date;
  rady: Map<string, TydenniRada> | null;
  milniky: Map<string, Milniky> | null;
  /** Celá historie využití (první / poslední použití). */
  pouziti: PouzitiServisu | null;
  /** servisId → chybí povinné kroky První kroky (null = nastavení nenačteno). */
  onboardingChybi: Map<string, string[]> | null;
  /** Hlášení chyb za 7 dní po servisech. */
  chyby7: Map<string, number> | null;
  /** Placené moduly servisu (nároky) – pro váhu „přestal používat“. */
  naroky: Map<string, Set<string>>;
  /** Otevřené nahlášené chyby z Feedback Center po servisech. */
  feedbackChyby: Map<string, { nazev: string; prijato: string }[]> | null;
  crm: VstupCrm;
};

export type ZdraviServisu = {
  servis: SouhrnServisu;
  signaly: Signal[];
  stav: Vaha | "ok";
  text: string;
  /** Proč se trend nehodnotí (nový zákazník, malá data), jinak null. */
  omezeni: string | null;
};

export const OBLASTI_ZDRAVI = ["platba", "aktivita", "adopce", "onboarding", "technika", "kapacita", "pozadavky"] as const;

/** Signály zdraví jednoho servisu (seznam + vlastní historie + funkce + požadavky). */
export function zdraviServisu(s: SouhrnServisu, v: VstupZdravi): ZdraviServisu {
  const detail = (zalozka?: string) => sestavHash({ sekce: "servisy", servis: s.id, zalozka });
  const out: Signal[] = signalySeznamu(s, v.ted);
  const m = v.milniky?.get(s.id) ?? null;
  const stariDni = m?.zalozen ? dniMezi(m.zalozen, v.ted) : null;
  let omezeni: string | null = null;

  const r = v.rady?.get(s.id) ?? (v.rady ? { zalozene: [], dokoncene: [], aktivniDny: [] } : null);
  if (r && s.obchodni) {
    const delka = v.rady ? Math.max(0, ...[...v.rady.values()].map((x) => x.zalozene.length)) : 0;
    const zal = r.zalozene.length ? r.zalozene : Array(delka).fill(0);
    const h = hodnotAktivitu(zal, stariDni);
    // Přesnější hodnocení proti vlastní historii nahradí hrubé srovnání 30 dní ze seznamu.
    const nahrad = (id: string) => { const i = out.findIndex((x) => x.id === id); if (i >= 0) out.splice(i, 1); };
    if (h.druh === "novy") {
      omezeni = `Nový zákazník (${sklon(h.tydnu, "týden", "týdny", "týdnů")} v Jobi) – trend se hodnotí od ${MIN_TYDNU_TRENDU} týdnů.`;
      nahrad("pokles-30");
    } else if (h.druh === "malo_dat") {
      omezeni = `Malý provoz (obvykle ${des(h.obvykle)} zakázky týdně) – pokles se z tak malých čísel nehodnotí.`;
      nahrad("pokles-30");
    } else if (h.druh === "pokles") {
      nahrad("pokles-30");
      out.push(h.sezonni
        ? { id: "pokles-sezonni", oblast: "aktivita", vaha: "info", nazev: "Pokles aktivity (loni podobně)", duvod: `Poslední 2 týdny ${des(h.ted)} zakázek týdně, obvykle ${des(h.obvykle)}. Loni ve stejných týdnech ${des(h.sezonni.loni)} proti obvyklým ${des(h.sezonni.loniObvykle)} – nejspíš sezóna.`, pravidlo: "Pokles pod polovinu obvyklého týdne, který loni ve stejném období proběhl také.", akce: { text: "Analytika aktivity", href: detail("analytika") } }
        : { id: "pokles-obvykly", oblast: "aktivita", vaha: "pozor", nazev: "Neobvyklý pokles aktivity", duvod: `Poslední 2 týdny ${des(h.ted)} zakázek týdně, obvykle ${des(h.obvykle)}.`, pravidlo: "Poslední 2 týdny pod polovinou průměru týdnů 3–14 zpět (servis s obvykle 3+ zakázkami týdně a aspoň 8 týdny historie).", akce: { text: "Analytika aktivity", href: detail("analytika") } });
    } else if (h.druh === "zastaveni") {
      nahrad("pokles-30");
      nahrad("bez-zakazek");
      out.push({ id: "zastaveni", oblast: "aktivita", vaha: s.obchod === "platici" && h.obvykle >= 3 ? "problem" : "pozor", nazev: "Přestal zakládat zakázky", duvod: `3 týdny bez nové zakázky, obvykle ${des(h.obvykle)} týdně.`, pravidlo: "Tři poslední týdny bez zakázky u servisu s obvykle aspoň 1 zakázkou týdně.", akce: { text: "Analytika aktivity", href: detail("analytika") } });
    } else {
      nahrad("pokles-30");
    }
    if (h.druh === "ok" || h.druh === "pokles") {
      const ad = r.aktivniDny.length ? poklesAktivnichDni(r.aktivniDny, stariDni) : null;
      if (ad && h.druh === "ok") out.push({ id: "aktivni-dny", oblast: "aktivita", vaha: "pozor", nazev: "Méně pracovních dní v Jobi", duvod: `Poslední 4 týdny ${des(ad.ted)} dne týdně s úkonem v zakázkách, obvykle ${des(ad.obvykle)}.`, pravidlo: "Aktivní dny (úkon v zakázkách, bez majitele Jobi) za poslední 4 týdny pod polovinou týdnů 5–16 zpět.", akce: { text: "Analytika aktivity", href: detail("analytika") } });
    }
  }

  // Funkce, kterou servis pravidelně používal a přestal (bez zakázek – ty hodnotí aktivita).
  const p = v.pouziti?.get(s.id);
  if (p && s.obchodni) {
    for (const f of FUNKCE) {
      if (f.id === "zakazky") continue;
      const x = p.get(klicMiry(f.id, f.mira.id));
      if (!x || !x.posledni || x.pocet < 5) continue;
      const pred = dniMezi(x.posledni, v.ted);
      const delka = x.prvni ? dniMezi(x.prvni, x.posledni) : 0;
      if (pred < 30 || pred > 180 || delka < 28) continue;
      const placena = !!f.narok && f.narok.some((n) => v.naroky.get(s.id)?.has(n));
      out.push({ id: `prestal-${f.id}`, oblast: "adopce", vaha: placena ? "pozor" : "info", nazev: `Přestal používat: ${f.nazev}`, duvod: `Naposledy před ${pred} dny, předtím ${sklon(x.pocet, "použití", "použití", "použití")} za ${Math.round(delka / 7)} týdnů${placena ? " – funkci má zaplacenou" : ""}.`, pravidlo: "Funkce použitá aspoň 5× během aspoň 4 týdnů a pak 30–180 dní nepoužitá.", akce: { text: "Využití funkcí", href: detail("analytika") } });
    }
  }

  const chybi = v.onboardingChybi?.get(s.id);
  if (chybi && chybi.length && s.obchodni && (stariDni ?? 0) >= 7) {
    out.push({ id: "onboarding", oblast: "onboarding", vaha: "pozor", nazev: "Nedokončené základní nastavení", duvod: `Chybí: ${chybi.join(", ")}.`, pravidlo: "Povinné kroky „První kroky“ nejsou hotové týden po založení.", akce: { text: "Životní cyklus", href: detail("analytika") } });
  }

  const ch7 = v.chyby7?.get(s.id) ?? 0;
  if (ch7 >= 15 && !out.some((x) => x.id === "chyby-24h")) {
    out.push({ id: "chyby-7d", oblast: "technika", vaha: "pozor", nazev: "Opakované chyby za týden", duvod: `${ch7} hlášení chyb za posledních 7 dní.`, pravidlo: "Aspoň 15 hlášení chyb za 7 dní.", akce: { text: "Chyby", href: sestavHash({ sekce: "provoz", cast: "chyby" }) } });
  }

  for (const f of v.feedbackChyby?.get(s.id) ?? []) {
    const dni = dniMezi(f.prijato, v.ted);
    out.push({ id: `feedback-${f.nazev}`, oblast: "technika", vaha: dni > 14 ? "pozor" : "info", nazev: "Nahlášená chyba čeká", duvod: `„${f.nazev}“ – nahlášeno před ${dni} dny, není vyřešeno.`, pravidlo: "Servis nahlásil chybu (Feedback Center) a ta není hotová ani zamítnutá; po 14 dnech pozor.", akce: { text: "Zpětná vazba", href: sestavHash({ sekce: "analytika", cast: "feedback" }) } });
  }

  const poz = v.crm?.otevrenePozadavky?.get(s.id);
  if (poz && poz.pocet > 0) {
    const dni = poz.nejstarsi ? dniMezi(poz.nejstarsi, v.ted) : 0;
    out.push({ id: "crm-pozadavky", oblast: "pozadavky", vaha: dni > 7 ? "pozor" : "info", nazev: "Otevřené požadavky zákazníka", duvod: `${sklon(poz.pocet, "otevřený požadavek", "otevřené požadavky", "otevřených požadavků")}, nejstarší ${dni} dní.`, pravidlo: "Požadavky z CRM, které nejsou vyřízené; po 7 dnech pozor." });
  }

  const sig = razeni(out);
  const c = celkovyStav(sig);
  // celkovyStav zná jen ok/pozor/problem – samotné informativní signály jsou „jen informace“.
  if (c.vaha === "ok" && sig.length) return { servis: s, signaly: sig, stav: "info", text: "Jen informace", omezeni };
  return { servis: s, signaly: sig, stav: c.vaha, text: c.text, omezeni };
}

const POVINNE_KROKY = ["firma", "zkratka", "kontakt"];
/** Chybějící povinné kroky První kroky – stejná pravidla jako karta v aplikaci (lib/onboardingKroky). */
export function chybiZakladniNastaveni(config: Record<string, unknown>, s: Pick<SouhrnServisu, "zakazky30" | "clenu">): string[] {
  const kroky = onboardingKroky({ config: config as never, zakazek: s.zakazky30 ?? 0, ukazkovych: 0, clenu: s.clenu ?? 0, jobiDocsBezi: false, desktop: false, odkazJobiDocs: "", sablonyUlozene: false });
  return kroky.filter((k) => POVINNE_KROKY.includes(k.id) && !k.hotovo).map((k) => k.label.replace(/^(Vyplňte|Nastavte|Doplňte) /, ""));
}

export const NAZEV_OBLASTI_ZDRAVI: Record<(typeof OBLASTI_ZDRAVI)[number], string> = {
  platba: "Platby", aktivita: "Aktivita", adopce: "Využití funkcí", onboarding: "Onboarding", technika: "Technika", kapacita: "Limity", pozadavky: "Požadavky",
};

export type PrehledZdravi = { pozornost: ZdraviServisu[]; sledovat: ZdraviServisu[]; bez: ZdraviServisu[]; noviNeboMaloDat: number; celkem: number };

/** Rozdělení obchodních servisů; „Vyžaduje pozornost“ = aspoň jeden signál pozor/problém. */
export function prehledZdravi(z: readonly ZdraviServisu[]): PrehledZdravi {
  const obchodni = z.filter((x) => x.servis.obchodni);
  const poradi = (x: ZdraviServisu) => (x.stav === "problem" ? 0 : 1) * 1000 - x.signaly.filter((s) => s.vaha !== "info").length;
  return {
    pozornost: obchodni.filter((x) => x.stav === "problem" || x.stav === "pozor").sort((a, b) => poradi(a) - poradi(b) || (b.servis.cenaMesicne ?? 0) - (a.servis.cenaMesicne ?? 0)),
    sledovat: obchodni.filter((x) => x.stav === "info"),
    bez: obchodni.filter((x) => x.stav === "ok"),
    noviNeboMaloDat: obchodni.filter((x) => x.omezeni).length,
    celkem: obchodni.length,
  };
}

// ── 20. Porovnání servisů ──────────────────────────────────────────────────

export type Velikost = "mala" | "stredni" | "velka";
export const NAZEV_VELIKOSTI: Record<Velikost, string> = { mala: "Malé (do 19 zakázek / 30 dní)", stredni: "Střední (20–99)", velka: "Velké (100+)" };
export function velikost(zakazky30: number | null): Velikost | null {
  if (zakazky30 === null) return null;
  return zakazky30 >= 100 ? "velka" : zakazky30 >= 20 ? "stredni" : "mala";
}

export type AktivitaObdobi = { zalozene: number; dokoncene: number; aktivniDny: number; aktivniClenove: number; ukony: number };

export type RadekPorovnani = {
  id: string;
  nazev: string;
  obchod: SouhrnServisu["obchod"];
  tarif: string | null;
  cenaMesicne: number | null;
  velikost: Velikost | null;
  aktivita: AktivitaObdobi | null;
  /** Funkce s doloženým použitím v období (bez zakázek); null = nedostupné. */
  funkce: string[] | null;
  smsSegmenty: number | null;
  ulozisteGb: number | null;
  prijmy: number | null;
  primeNaklady: number | null;
  prispevek: number | null;
  marze: number | null;
  chyb: number | null;
  omezeni: string[];
};

export type VstupPorovnani = {
  souhrny: readonly SouhrnServisu[];
  ids: readonly string[];
  obdobi: { od: string; doEx: string; nazev: string; obsahujeDnes: boolean };
  aktivita: Map<string, AktivitaObdobi> | null;
  pouziti: PouzitiServisu | null;
  spotreba: Map<string, { smsSegmenty: number; ulozisteBajtu: number }> | null;
  ziskovost: Map<string, Ziskovost> | null;
  chyby: Map<string, number> | null;
  milniky: Map<string, Milniky> | null;
  /** Upozornění Ekonomiky na neúplnost nákladů a chybějící sazby (platí pro všechny). */
  nakladyNeuplne: string[];
};

const NULA_AKTIVITY: AktivitaObdobi = { zalozene: 0, dokoncene: 0, aktivniDny: 0, aktivniClenove: 0, ukony: 0 };

/** Řádky porovnání – stejné období a stejné výpočty pro všechny vybrané servisy. */
export function sestavPorovnani(v: VstupPorovnani): RadekPorovnani[] {
  const podleId = new Map(v.souhrny.map((s) => [s.id, s]));
  return v.ids.map((id) => {
    const s = podleId.get(id);
    const omezeni: string[] = [];
    if (!s) return { id, nazev: id, obchod: "bez_tarifu", tarif: null, cenaMesicne: null, velikost: null, aktivita: null, funkce: null, smsSegmenty: null, ulozisteGb: null, prijmy: null, primeNaklady: null, prispevek: null, marze: null, chyb: null, omezeni: ["Servis se nenačetl."] };
    const m = v.milniky?.get(id);
    if (m?.zalozen && m.zalozen > v.obdobi.od) omezeni.push(`Založen ${m.zalozen.slice(0, 10)} – během období, čísla jsou za kratší dobu.`);
    if (!s.obchodni) omezeni.push(`${s.obchod === "interni" ? "Interní" : s.obchod === "testovaci" ? "Testovací" : "Vypnutý"} servis – mimo obchodní srovnání.`);
    const z = v.ziskovost?.get(id) ?? null;
    if (v.ziskovost && (!z || z.prijmy === 0)) omezeni.push("Bez příjmu v období (bez platby nebo zdarma) – nula není ztráta.");
    if (z?.primeOdhad.chybiSazby.length) omezeni.push("Chybí sazby pro odhad přímých nákladů.");
    if (z && v.nakladyNeuplne.length) omezeni.push("Evidence nákladů je neúplná – příspěvek je předběžný.");
    const p = v.pouziti?.get(id);
    const funkce = v.pouziti ? FUNKCE.filter((f) => f.id !== "zakazky" && (p?.get(klicMiry(f.id, f.mira.id))?.pocet ?? 0) > 0).map((f) => f.id) : null;
    const sp = v.spotreba ? v.spotreba.get(id) ?? { smsSegmenty: 0, ulozisteBajtu: 0 } : null;
    return {
      id, nazev: s.nazev, obchod: s.obchod, tarif: s.tarif, cenaMesicne: s.cenaMesicne, velikost: velikost(s.zakazky30),
      aktivita: v.aktivita ? v.aktivita.get(id) ?? NULA_AKTIVITY : null,
      funkce,
      smsSegmenty: sp ? sp.smsSegmenty : null,
      ulozisteGb: sp ? sp.ulozisteBajtu / 1024 ** 3 : null,
      prijmy: z ? z.prijmy : v.ziskovost ? 0 : null,
      primeNaklady: z ? z.primeDolozene + z.primeOdhad.celkem : v.ziskovost ? 0 : null,
      prispevek: z ? z.prispevek : null,
      marze: z ? z.marze : null,
      chyb: v.chyby ? v.chyby.get(id) ?? 0 : null,
      omezeni,
    };
  });
}

export function median(x: readonly number[]): number | null {
  if (!x.length) return null;
  const s = [...x].sort((a, b) => a - b);
  const i = Math.floor(s.length / 2);
  return s.length % 2 ? s[i] : (s[i - 1] + s[i]) / 2;
}

export type MetrikaSkupiny = "zalozene" | "dokoncene" | "aktivniDny" | "aktivniClenove" | "funkci" | "smsSegmenty" | "prijmy" | "prispevek" | "chyb";
export const METRIKY_SKUPINY: { id: MetrikaSkupiny; nazev: string; hodnota: (r: RadekPorovnani) => number | null }[] = [
  { id: "zalozene", nazev: "Založené zakázky", hodnota: (r) => r.aktivita?.zalozene ?? null },
  { id: "dokoncene", nazev: "Dokončené zakázky", hodnota: (r) => r.aktivita?.dokoncene ?? null },
  { id: "aktivniDny", nazev: "Aktivní dny", hodnota: (r) => r.aktivita?.aktivniDny ?? null },
  { id: "aktivniClenove", nazev: "Aktivní členové", hodnota: (r) => r.aktivita?.aktivniClenove ?? null },
  { id: "funkci", nazev: "Používané funkce (počet)", hodnota: (r) => r.funkce?.length ?? null },
  { id: "smsSegmenty", nazev: "SMS segmenty", hodnota: (r) => r.smsSegmenty },
  { id: "prijmy", nazev: "Příjmy (Kč, jen servisy s příjmem)", hodnota: (r) => (r.prijmy ? r.prijmy : null) },
  { id: "prispevek", nazev: "Příspěvek (Kč, jen servisy s příjmem)", hodnota: (r) => (r.prijmy ? r.prispevek : null) },
  { id: "chyb", nazev: "Hlášení chyb", hodnota: (r) => r.chyb },
];

/** Medián metrik za skupiny podobné velikosti (jen obchodní servisy). */
export function skupinyPodleVelikosti(radky: readonly RadekPorovnani[]): { velikost: Velikost; servisu: number; mediany: Record<MetrikaSkupiny, number | null> }[] {
  return (["mala", "stredni", "velka"] as const).map((vel) => {
    const r = radky.filter((x) => x.velikost === vel && (x.obchod === "platici" || x.obchod === "zkusebni" || x.obchod === "bez_tarifu"));
    const mediany = Object.fromEntries(METRIKY_SKUPINY.map((m) => [m.id, median(r.map(m.hodnota).filter((h): h is number => h !== null))])) as Record<MetrikaSkupiny, number | null>;
    return { velikost: vel, servisu: r.length, mediany };
  }).filter((g) => g.servisu > 0);
}

// ── 21. Produktová adopce ──────────────────────────────────────────────────

export type TrychtyrFunkce = {
  funkceId: string;
  nazev: string;
  /** Servisy s nárokem (u základu všechny hodnocené). */
  opravnene: number;
  /** Zapnuto (null = funkce se nezapíná). */
  aktivovane: number | null;
  /** Nastaveno (null = funkce nemá krok nastavení). */
  nakonfigurovane: number | null;
  pouzivane: number;
  /** Data některých servisů nejsou (nevíme). */
  nevime: number;
};

/** Trychtýř jedné funkce přes servisy – jednotkou je vždy počet servisů. */
export function trychtyrFunkci(servisy: Iterable<FunkceServisu[]>): TrychtyrFunkce[] {
  const radky = [...servisy];
  return FUNKCE.map((f, i) => {
    const r = radky.map((x) => x[i]).filter(Boolean);
    // Nárok musí být doložený (true); nenačtené nároky nejsou „oprávněné“, ale „nevíme“.
    const opr = f.narok ? r.filter((x) => x.narok === true) : r;
    return {
      funkceId: f.id, nazev: f.nazev,
      opravnene: opr.length,
      aktivovane: f.aktivace ? opr.filter((x) => x.aktivni === true).length : null,
      nakonfigurovane: f.konfigurace ? opr.filter((x) => x.nastaveno === true).length : null,
      pouzivane: r.filter((x) => x.stav === "pouziva").length,
      nevime: r.filter((x) => x.stav === "nevime").length,
    };
  });
}

/** Vývoj adopce: mira → měsíc → počet servisů. */
export type AdopceMesicne = Map<string, Map<Mesic, number>>;

export type Doporuceni = "nizka" | "aktivace_bez_pouziti" | "roste" | "klesa" | "stabilni" | "malo_dat";
export const POPIS_DOPORUCENI: Record<Doporuceni, { nazev: string; rada: string }> = {
  nizka: { nazev: "Nízká adopce", rada: "Málokdo ji používá, i když na ni má nárok – prověřit, jestli o ní zákazníci vědí a jestli řeší skutečný problém." },
  aktivace_bez_pouziti: { nazev: "Zapnuto, ale nepoužíváno", rada: "Servisy funkci zapnou a pak nepoužijí – investovat do nastavení a prvního použití (UX, nápověda)." },
  roste: { nazev: "Roste", rada: "Počet servisů roste – kandidát na prohloubení a lepší cenu." },
  klesa: { nazev: "Klesá", rada: "Méně servisů než před 3 měsíci – zjistit proč (chyby, změna, konkurence)." },
  stabilni: { nazev: "Stabilní", rada: "Používá se stabilně – údržba, bez zvláštní investice." },
  malo_dat: { nazev: "Málo dat", rada: "Méně než 5 oprávněných servisů – nehodnotí se." },
};

export type PolozkaInvestic = { funkceId: string; nazev: string; doporuceni: Doporuceni; duvod: string; pouzivane: number; opravnene: number; trend: { ted: number; pred3: number } | null };

/**
 * Produktový přehled „kam investovat“: pravidla nad trychtýřem a trendem,
 * každé s důvodem v číslech. Pořadí: problémy (nízká adopce, aktivace bez
 * použití, pokles) před růstem a stabilními.
 */
export function kamInvestovat(t: readonly TrychtyrFunkce[], trend: AdopceMesicne | null, mesice: readonly Mesic[]): PolozkaInvestic[] {
  const posledniCely = mesice.length >= 2 ? mesice[mesice.length - 2] : null;
  const pred3 = mesice.length >= 5 ? mesice[mesice.length - 5] : null;
  const out = t.filter((x) => x.funkceId !== "zakazky").map((x): PolozkaInvestic => {
    const f = FUNKCE.find((y) => y.id === x.funkceId)!;
    const rada = trend?.get(klicMiry(f.id, f.mira.id));
    const tr = rada && posledniCely && pred3 ? { ted: rada.get(posledniCely) ?? 0, pred3: rada.get(pred3) ?? 0 } : null;
    const zaklad = { funkceId: x.funkceId, nazev: x.nazev, pouzivane: x.pouzivane, opravnene: x.opravnene, trend: tr };
    if (x.opravnene < 5) return { ...zaklad, doporuceni: "malo_dat", duvod: `${x.opravnene} oprávněných servisů.` };
    if (x.aktivovane !== null && x.aktivovane >= 3 && x.pouzivane < x.aktivovane * 0.5) return { ...zaklad, doporuceni: "aktivace_bez_pouziti", duvod: `Zapnuto ${x.aktivovane}, používá ${x.pouzivane}.` };
    if (x.pouzivane < x.opravnene * 0.2) return { ...zaklad, doporuceni: "nizka", duvod: `Používá ${x.pouzivane} z ${x.opravnene} oprávněných (${Math.round((x.pouzivane / x.opravnene) * 100)} %).` };
    if (tr && tr.pred3 >= 3 && tr.ted < tr.pred3 * 0.8) return { ...zaklad, doporuceni: "klesa", duvod: `Poslední celý měsíc ${tr.ted} servisů, před 3 měsíci ${tr.pred3}.` };
    if (tr && tr.ted >= tr.pred3 + Math.max(2, tr.pred3 * 0.2)) return { ...zaklad, doporuceni: "roste", duvod: `Poslední celý měsíc ${tr.ted} servisů, před 3 měsíci ${tr.pred3}.` };
    return { ...zaklad, doporuceni: "stabilni", duvod: `Používá ${x.pouzivane} z ${x.opravnene} oprávněných.` };
  });
  const p: Record<Doporuceni, number> = { nizka: 0, aktivace_bez_pouziti: 1, klesa: 2, roste: 3, stabilni: 4, malo_dat: 5 };
  return out.sort((a, b) => p[a.doporuceni] - p[b.doporuceni] || b.opravnene - a.opravnene);
}

/** Kolik servisů začalo funkci používat (první doložené použití) v posledních `dni` dnech. */
export function noviUzivatele(pouziti: PouzitiServisu, ids: ReadonlySet<string>, klic: string, ted: Date, dni: number): number {
  let n = 0;
  for (const [id, m] of pouziti) {
    if (!ids.has(id)) continue;
    const x = m.get(klic);
    if (x?.prvni && dniMezi(x.prvni, ted) <= dni) n++;
  }
  return n;
}

// ── 22. Onboarding a konverze ──────────────────────────────────────────────

export const FAZE = ["registrace", "servis", "konfigurace", "prvni_zakazka", "prvni_dokoncena", "pravidelne", "placeny", "ukonceni"] as const;
export type Faze = (typeof FAZE)[number];
export const NAZEV_FAZE: Record<Faze, string> = {
  registrace: "Registrace", servis: "Založení servisu", konfigurace: "Základní konfigurace", prvni_zakazka: "První zakázka",
  prvni_dokoncena: "První dokončená zakázka", pravidelne: "Pravidelné používání", placeny: "Placený tarif", ukonceni: "Ukončení spolupráce",
};

/** Doložený čas fáze; null = nenastalo; „nemereno“ = data pro tuto fázi neexistují. */
export function casFaze(m: Milniky, f: Faze, ted: Date): string | null | "nemereno" {
  switch (f) {
    case "registrace": return m.registrace;
    case "servis": return m.zalozen;
    case "konfigurace": return m.telemetrie ? m.nastaveniHotovo : "nemereno";
    case "prvni_zakazka": return m.prvniZakazka;
    case "prvni_dokoncena": return m.prvniDokoncena;
    case "pravidelne": return m.pravidelneOd;
    case "placeny": return [m.prvniPlatba, m.placenyOd].filter((x): x is string => !!x).sort()[0] ?? null;
    case "ukonceni": return m.ukoncenoK && m.ukoncenoK <= ted.toISOString().slice(0, 10) ? m.ukoncenoK : null;
  }
}

/** Aktuální fáze: poslední dosažená v pořadí (ukončení má přednost). */
export function aktualniFaze(m: Milniky, ted: Date): Faze | null {
  if (casFaze(m, "ukonceni", ted)) return "ukonceni";
  let posl: Faze | null = null;
  for (const f of FAZE) {
    if (f === "ukonceni") continue;
    const c = casFaze(m, f, ted);
    if (c && c !== "nemereno") posl = f;
  }
  return posl;
}

export type Kohorta = {
  mesic: Mesic;
  servisu: number;
  /** Faze → kolik servisů ji dosáhlo kdykoli / do 30 dní od založení; null = neměřeno. */
  dosazeno: Record<Faze, { kdykoli: number; do30: number } | null>;
  /** Medián dní od založení k první zakázce. */
  dniKPrvniZakazce: number | null;
  /** Kohorta je mladší než 30 dní – „do 30 dní“ ještě není konečné. */
  nedozrala: boolean;
};

/** Kohorty podle měsíce založení servisu – jen ze skutečných časů milníků. */
export function kohorty(milniky: readonly Milniky[], ted: Date, mesicu = 12): Kohorta[] {
  const out = new Map<Mesic, Milniky[]>();
  for (const m of milniky) {
    if (!m.zalozen) continue;
    const k = m.zalozen.slice(0, 7);
    const s = out.get(k); if (s) s.push(m); else out.set(k, [m]);
  }
  const klice = [...out.keys()].sort().slice(-mesicu);
  return klice.map((k) => {
    const sk = out.get(k)!;
    const dosazeno = Object.fromEntries(FAZE.map((f) => {
      if (f === "konfigurace" && !sk.some((m) => m.telemetrie)) return [f, null];
      let kdykoli = 0, do30 = 0;
      for (const m of sk) {
        const c = casFaze(m, f, ted);
        if (!c || c === "nemereno") continue;
        kdykoli++;
        if (m.zalozen && dniMezi(m.zalozen, c.length === 10 ? `${c}T23:59:59Z` : c) <= 30) do30++;
      }
      return [f, { kdykoli, do30 }];
    })) as Kohorta["dosazeno"];
    const dny = sk.filter((m) => m.zalozen && m.prvniZakazka).map((m) => Math.max(0, dniMezi(m.zalozen!, m.prvniZakazka!)));
    const posledniZalozeni = sk.reduce((a, m) => (m.zalozen! > a ? m.zalozen! : a), "");
    return { mesic: k, servisu: sk.length, dosazeno, dniKPrvniZakazce: median(dny), nedozrala: dniMezi(posledniZalozeni, ted) < 30 };
  });
}

/** Dnešní rozložení servisů podle fáze (aktuální stav, ne historie). */
export function rozlozeniFazi(milniky: readonly Milniky[], ted: Date): Record<Faze | "nevime", number> {
  const out = Object.fromEntries([...FAZE, "nevime"].map((f) => [f, 0])) as Record<Faze | "nevime", number>;
  for (const m of milniky) out[aktualniFaze(m, ted) ?? "nevime"]++;
  return out;
}

export type CacLtv = { dostupne: false; duvody: string[] } | { dostupne: true; cac: number; ltv: number; pomer: number; metodika: string };

/**
 * CAC a LTV jen s dostatečnými daty:
 *  CAC = náklady kategorie Marketing za posledních 6 ukončených měsíců / noví platící za stejné období,
 *  LTV = ARPA × (1 − podíl přímých nákladů) / měsíční churn (průměr 6 měsíců).
 * Podmínky: ≥ 6 celých měsíců historie MRR, ≥ 3 noví platící, ≥ 1 odchod
 * (jinak churn 0 a LTV nekonečné), evidované marketingové náklady.
 */
export function cacLtv(a: { pohyby: readonly (PohybMrr | { mesic: Mesic; nedostupne: true })[]; marketing6: number | null; arpa: number | null; podilPrimych: number | null }): CacLtv {
  const platne = a.pohyby.filter((p): p is PohybMrr => !("nedostupne" in p)).slice(-6);
  const duvody: string[] = [];
  if (platne.length < 6) duvody.push(`Historie MRR má ${platne.length} celých měsíců, potřeba 6 (historie cen začíná nasazením platby_ceny).`);
  const novych = platne.reduce((s, p) => s + p.novychServisu, 0);
  const odchodu = platne.reduce((s, p) => s + p.ukoncenych, 0);
  if (novych < 3) duvody.push(`Za 6 měsíců ${novych} nových platících, potřeba aspoň 3.`);
  if (odchodu < 1) duvody.push("Zatím žádný odchod platícího zákazníka – churn nejde odhadnout (LTV by vyšlo nekonečné).");
  if (a.marketing6 === null || a.marketing6 <= 0) duvody.push("V Nákladech nejsou evidované marketingové náklady (kategorie Marketing).");
  if (a.arpa === null || a.podilPrimych === null) duvody.push("Chybí ARPA nebo podíl přímých nákladů.");
  if (duvody.length) return { dostupne: false, duvody };
  const churn = odchodu / platne.reduce((s, p) => s + Math.max(1, p.platicich), 0);
  const cac = a.marketing6! / novych;
  const ltv = (a.arpa! * (1 - a.podilPrimych!)) / churn;
  return { dostupne: true, cac, ltv, pomer: ltv / cac, metodika: `CAC = marketing 6 měsíců / ${novych} nových platících; LTV = ARPA × (1 − přímé náklady) / churn ${(churn * 100).toFixed(1).replace(".", ",")} % měsíčně.` };
}

// ── 23. Feedback Center ────────────────────────────────────────────────────

export const TYPY_FEEDBACKU = [
  { id: "funkce", nazev: "Nová funkce" }, { id: "chyba", nazev: "Chyba" }, { id: "ux", nazev: "UX problém" },
  { id: "obchod", nazev: "Obchodní požadavek" }, { id: "integrace", nazev: "Individuální integrace" }, { id: "cena", nazev: "Podnět k cenám" },
] as const;
export type TypFeedbacku = (typeof TYPY_FEEDBACKU)[number]["id"];
export const PRIORITY = [{ id: "kriticka", nazev: "Kritická" }, { id: "vysoka", nazev: "Vysoká" }, { id: "stredni", nazev: "Střední" }, { id: "nizka", nazev: "Nízká" }] as const;
export type Priorita = (typeof PRIORITY)[number]["id"];
export const STAVY_FEEDBACKU = [
  { id: "novy", nazev: "Nový" }, { id: "posuzuje_se", nazev: "Posuzuje se" }, { id: "planovano", nazev: "Plánováno" },
  { id: "ve_vyvoji", nazev: "Ve vývoji" }, { id: "hotovo", nazev: "Hotovo" }, { id: "zamitnuto", nazev: "Zamítnuto" },
] as const;
export type StavFeedbacku = (typeof STAVY_FEEDBACKU)[number]["id"];
export const ROADMAPA = [{ id: "ted", nazev: "Teď" }, { id: "dalsi", nazev: "Další" }, { id: "pozdeji", nazev: "Později" }] as const;
export type Roadmapa = (typeof ROADMAPA)[number]["id"];
export const KANALY = [{ id: "email", nazev: "E-mail" }, { id: "telefon", nazev: "Telefon" }, { id: "chat", nazev: "Chat" }, { id: "osobne", nazev: "Osobně" }, { id: "aplikace", nazev: "Z aplikace" }, { id: "jine", nazev: "Jiné" }] as const;

export type Pozadavek = {
  id: string; typ: TypFeedbacku; nazev: string; popis: string | null; priorita: Priorita; stav: StavFeedbacku; prijato: string;
  poznamka: string | null; githubUrl: string | null; roadmapa: Roadmapa | null; sloucenDo: string | null; sloucenDuvod: string | null; createdAt: string;
};
export type ZdrojFeedbacku = { id: string; pozadavekId: string; serviceId: string | null; zakaznik: string | null; kanal: string; prijato: string; poznamka: string | null; zruseno: boolean };

export const GITHUB_ODKAZ = /^https:\/\/github\.com\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\/(issues|pull)\/[0-9]+$/;

/** Požadavek + všechny do něj (i nepřímo) sloučené. */
export function stromPozadavku(id: string, vse: readonly Pozadavek[]): Pozadavek[] {
  const out: Pozadavek[] = [];
  const fronta = [id];
  const videno = new Set<string>();
  while (fronta.length) {
    const x = fronta.shift()!;
    if (videno.has(x)) continue;
    videno.add(x);
    const p = vse.find((y) => y.id === x);
    if (p) out.push(p);
    for (const d of vse) if (d.sloucenDo === x) fronta.push(d.id);
  }
  return out;
}

/** Nezávislí zákazníci = různé servisy a různá jména zájemců napříč požadavkem a sloučenými (bez zrušených zdrojů). */
export function nezavisliZakaznici(id: string, vse: readonly Pozadavek[], zdroje: readonly ZdrojFeedbacku[]): { pocet: number; servisy: string[]; jmena: string[] } {
  const ids = new Set(stromPozadavku(id, vse).map((p) => p.id));
  const servisy = new Set<string>(), jmena = new Map<string, string>();
  for (const z of zdroje) {
    if (z.zruseno || !ids.has(z.pozadavekId)) continue;
    if (z.serviceId) servisy.add(z.serviceId);
    else if (z.zakaznik) jmena.set(z.zakaznik.trim().toLocaleLowerCase("cs"), z.zakaznik.trim());
  }
  return { pocet: servisy.size + jmena.size, servisy: [...servisy], jmena: [...jmena.values()] };
}

const PORADI_PRIORITY: Record<Priorita, number> = { kriticka: 0, vysoka: 1, stredni: 2, nizka: 3 };
const UZAVRENE = new Set<StavFeedbacku>(["hotovo", "zamitnuto"]);
export const jeOtevreny = (p: Pick<Pozadavek, "stav" | "sloucenDo">) => !p.sloucenDo && !UZAVRENE.has(p.stav);

/** Hlavní požadavky (nesloučené) seřazené: priorita, počet zákazníků, stáří. */
export function seznamPozadavku(vse: readonly Pozadavek[], zdroje: readonly ZdrojFeedbacku[]): (Pozadavek & { zakazniku: number; sloucenych: number })[] {
  return vse.filter((p) => !p.sloucenDo).map((p) => ({ ...p, zakazniku: nezavisliZakaznici(p.id, vse, zdroje).pocet, sloucenych: stromPozadavku(p.id, vse).length - 1 }))
    .sort((a, b) => Number(UZAVRENE.has(a.stav)) - Number(UZAVRENE.has(b.stav)) || PORADI_PRIORITY[a.priorita] - PORADI_PRIORITY[b.priorita] || b.zakazniku - a.zakazniku || a.prijato.localeCompare(b.prijato));
}

/** Jednoduchá roadmapa: sloupce Teď / Další / Později z otevřených hlavních požadavků; hotové zvlášť. */
export function roadmapa(vse: readonly Pozadavek[], zdroje: readonly ZdrojFeedbacku[]): Record<Roadmapa | "hotovo", ReturnType<typeof seznamPozadavku>> {
  const s = seznamPozadavku(vse, zdroje);
  return {
    ted: s.filter((p) => p.roadmapa === "ted" && jeOtevreny(p)),
    dalsi: s.filter((p) => p.roadmapa === "dalsi" && jeOtevreny(p)),
    pozdeji: s.filter((p) => p.roadmapa === "pozdeji" && jeOtevreny(p)),
    hotovo: s.filter((p) => p.stav === "hotovo" && !!p.roadmapa),
  };
}

/** Otevřené nahlášené chyby po servisech – vstup pro zdraví. */
export function otevreneChybyPoServisech(vse: readonly Pozadavek[], zdroje: readonly ZdrojFeedbacku[]): Map<string, { nazev: string; prijato: string }[]> {
  const out = new Map<string, { nazev: string; prijato: string }[]>();
  for (const p of vse) {
    if (p.typ !== "chyba" || UZAVRENE.has(p.stav)) continue;
    // Sloučená chyba se počítá pod hlavním požadavkem (stav hlavního).
    const hlavni = p.sloucenDo ? vse.find((x) => x.id === p.sloucenDo) : p;
    if (!hlavni || UZAVRENE.has(hlavni.stav)) continue;
    for (const z of zdroje) {
      if (z.zruseno || z.pozadavekId !== p.id || !z.serviceId) continue;
      const s = out.get(z.serviceId) ?? [];
      if (!s.some((x) => x.nazev === hlavni.nazev)) s.push({ nazev: hlavni.nazev, prijato: z.prijato });
      out.set(z.serviceId, s);
    }
  }
  return out;
}

export function zkontrolujPozadavek(p: { nazev: string; githubUrl: string | null; popis?: string | null }): string | null {
  if (!p.nazev.trim()) return "Vyplňte název.";
  if (p.nazev.trim().length > 200) return "Název může mít nejvýš 200 znaků.";
  if ((p.popis ?? "").length > 5000) return "Popis může mít nejvýš 5 000 znaků.";
  if (p.githubUrl && !GITHUB_ODKAZ.test(p.githubUrl.trim())) return "Odkaz musí vést na GitHub issue nebo pull request (https://github.com/…/issues/123).";
  return null;
}

// ── 24. Oznámení zákazníkům (správa v Owneru) ──────────────────────────────

export const TYPY_OZNAMENI = [{ id: "novinka", nazev: "Novinka" }, { id: "udrzba", nazev: "Plánovaná údržba" }, { id: "zmena", nazev: "Významná změna" }] as const;
export const CILE_OZNAMENI = [
  { id: "vsichni", nazev: "Všichni zákazníci", popis: "Aktivní servisy kromě testovacích." },
  { id: "vybrane", nazev: "Vybrané servisy", popis: "Jen servisy, které vyberete." },
  { id: "interni", nazev: "Interní servisy", popis: "Servisy v režimu Interní." },
  { id: "modul", nazev: "Uživatelé modulu", popis: "Aktivní servisy s platným aktivním nárokem na modul." },
] as const;
export type CilOznameni = (typeof CILE_OZNAMENI)[number]["id"];
/** Cílení, které zatím nejde bezpečně – proč. */
export const NEPODPOROVANE_CILE = [
  { nazev: "Beta testeři", proc: "Skupina Beta existuje jen ve Feature flags (Provoz) a oznámení ji jako cíl neumí. Beta servisy vyberte ručně přes „Vybrané servisy“." },
  { nazev: "Platforma (web, macOS, Windows…)", proc: "Telemetrie zná jen platformu, na které člen aplikaci naposledy otevřel (a desktop ji hlásí až od verze vydané po 0.8.0). Cílení podle ní by bylo odhadem, proto oznámení tenhle cíl nemají." },
] as const;

export type NavrhOznameni = { typ: string; nazev: string; text: string; odkaz: string; zobrazitOd: string; zobrazitDo: string; cil: CilOznameni; cilServisy: string[]; cilModul: string };

export function zkontrolujOznameni(n: NavrhOznameni): string | null {
  if (!n.nazev.trim()) return "Vyplňte nadpis.";
  if (n.nazev.trim().length > 140) return "Nadpis může mít nejvýš 140 znaků.";
  if (!n.text.trim()) return "Vyplňte text oznámení.";
  if (n.text.length > 4000) return "Text může mít nejvýš 4 000 znaků.";
  if (n.odkaz && !/^https:\/\/\S+$/.test(n.odkaz.trim())) return "Odkaz musí začínat https://.";
  const od = new Date(n.zobrazitOd), doD = new Date(n.zobrazitDo);
  if (Number.isNaN(od.getTime()) || Number.isNaN(doD.getTime())) return "Vyplňte období zobrazení.";
  if (doD <= od) return "Konec zobrazení musí být po začátku.";
  if (doD.getTime() - od.getTime() > 180 * DEN) return "Oznámení se může zobrazovat nejvýš 180 dní.";
  if (n.cil === "vybrane" && n.cilServisy.length === 0) return "Vyberte aspoň jeden servis.";
  if (n.cil === "modul" && !n.cilModul) return "Vyberte modul.";
  return null;
}

// ── 25. Měsíční report ─────────────────────────────────────────────────────

export type PolozkaReportu = { nazev: string; hodnota: string; pozn?: string; neuplne?: boolean; href?: string };
export type SekceReportu = { id: string; nazev: string; polozky: PolozkaReportu[]; poznamka?: string };
export type Report = { obdobi: string; vytvoreno: string; sekce: SekceReportu[]; upozorneni: string[] };

export type VstupReportu = {
  obdobi: { nazev: string; mesic: Mesic; obsahujeDnes: boolean };
  ted: Date;
  kc: (n: number) => string;
  zakaznici: { obchodnich: number; platicich: number; zkusebnich: number; noveZalozenych: number | null } | null;
  mrr: (PohybMrr | { mesic: Mesic; nedostupne: true }) | null;
  /** Peněžní a manažerský pohled Ekonomiky za měsíc (sestavPrehled přes spocitejObdobi). */
  finance: {
    prijato: number; predplatne: number; provizePrijato: number; nakladyZaplaceno: number; vysledekPenezni: number | null;
    predepsano: number; nakladyEvidovano: number; vysledekManazersky: number | null; pohledavky: { castka: number; pocet: number };
    provizeVypocteno: number; provizeCeka: number; neuplnost: string[];
  } | null;
  aktivita: { zalozene: number; dokoncene: number; aktivnichServisu: number; predtim: { zalozene: number; dokoncene: number; aktivnichServisu: number } | null } | null;
  adopce: { nazev: string; servisu: number; predtim: number | null }[] | null;
  chyby: { celkem: number; servisu: number; top: { kod: string; pocet: number; servisu: number }[] } | null;
  pozornost: { nazev: string; duvod: string; id: string }[] | null;
  prilezitosti: { nazev: string; pozn: string }[] | null;
  crmPripojeno: boolean;
};

const zmenaText = (ted: number, pred: number | null) => (pred === null ? undefined : pred === 0 ? (ted === 0 ? "beze změny" : `předtím 0`) : `${ted >= pred ? "+" : "−"}${Math.abs(Math.round(((ted - pred) / pred) * 100))} % proti předchozímu měsíci (${pred.toLocaleString("cs-CZ")})`);

/** Report za měsíc – jen ze vstupů, které počítají ostatní obrazovky Owneru. */
export function sestavReport(v: VstupReportu): Report {
  const { kc } = v;
  const nedostupne = (nazev: string, pozn: string): PolozkaReportu => ({ nazev, hodnota: "–", pozn, neuplne: true });
  const upozorneni: string[] = [];
  if (v.obdobi.obsahujeDnes) upozorneni.push("Měsíc ještě běží – čísla nejsou konečná.");
  if (v.finance?.neuplnost.length) upozorneni.push(...v.finance.neuplnost);
  upozorneni.push("Provozní výsledek je předběžný manažerský údaj, ne účetní ani daňový zisk.");

  const sekce: SekceReportu[] = [];
  sekce.push({ id: "zakaznici", nazev: "Zákazníci", polozky: v.zakaznici ? [
    { nazev: "Obchodní servisy (dnes)", hodnota: v.zakaznici.obchodnich.toLocaleString("cs-CZ"), pozn: "bez interních, testovacích a vypnutých" },
    { nazev: "Platící (dnes)", hodnota: v.zakaznici.platicich.toLocaleString("cs-CZ") },
    { nazev: "Zkušební (dnes)", hodnota: v.zakaznici.zkusebnich.toLocaleString("cs-CZ") },
    v.zakaznici.noveZalozenych === null ? nedostupne("Nově založené servisy v měsíci", "milníky se nenačetly") : { nazev: "Nově založené servisy v měsíci", hodnota: v.zakaznici.noveZalozenych.toLocaleString("cs-CZ") },
    ...(v.mrr && !("nedostupne" in v.mrr)
      ? [{ nazev: "Noví platící / ukončení", hodnota: `+${v.mrr.novychServisu} / −${v.mrr.ukoncenych}`, pozn: "podle historie cen (konec měsíce proti předchozímu)" }]
      : [nedostupne("Noví platící / ukončení", "historie cen pro tento měsíc není")]),
  ] : [nedostupne("Zákazníci", "seznam servisů se nenačetl")] });

  sekce.push({ id: "mrr", nazev: "MRR", polozky: v.mrr && !("nedostupne" in v.mrr) ? [
    { nazev: "MRR ke konci měsíce", hodnota: kc(v.mrr.mrr), pozn: `${v.mrr.platicich} platících` },
    { nazev: "Čistá změna MRR", hodnota: `${v.mrr.cisty >= 0 ? "+" : "−"}${kc(Math.abs(v.mrr.cisty))}`, pozn: `nové ${kc(v.mrr.nove)} · rozšíření ${kc(v.mrr.rozsireni)} · snížení ${kc(v.mrr.snizeni)} · odchod ${kc(v.mrr.odchod)}` },
  ] : [nedostupne("MRR", "měsíc je před začátkem historie cen (platby_ceny) – nedopočítává se z dnešních cen")] });

  const f = v.finance;
  sekce.push({ id: "finance", nazev: "Peníze", polozky: f ? [
    { nazev: "Skutečně přijaté příjmy", hodnota: kc(f.prijato), pozn: `předplatné ${kc(f.predplatne)} · provize ${kc(f.provizePrijato)} (peněžní pohled)` },
    { nazev: "Uhrazené náklady", hodnota: kc(f.nakladyZaplaceno), pozn: "podle data úhrady", neuplne: f.neuplnost.length > 0 },
    { nazev: "Provozní výsledek (peněžní)", hodnota: f.vysledekPenezni === null ? "–" : kc(f.vysledekPenezni), pozn: f.vysledekPenezni === null ? "bez evidovaných nákladů se nepočítá" : "předběžný, ne účetní zisk", neuplne: f.vysledekPenezni === null || f.neuplnost.length > 0 },
    { nazev: "Předepsané předplatné", hodnota: kc(f.predepsano), pozn: "manažerský pohled" },
    { nazev: "Evidované náklady", hodnota: kc(f.nakladyEvidovano), pozn: "manažerský pohled, roční licence po 1/12", neuplne: f.neuplnost.length > 0 },
    { nazev: "Provozní výsledek (manažerský)", hodnota: f.vysledekManazersky === null ? "–" : kc(f.vysledekManazersky), pozn: "předběžný, ne účetní zisk", neuplne: f.vysledekManazersky === null || f.neuplnost.length > 0 },
    { nazev: "Neuhrazené pohledávky (k dnešku)", hodnota: kc(f.pohledavky.castka), pozn: sklon(f.pohledavky.pocet, "položka po splatnosti", "položky po splatnosti", "položek po splatnosti") },
    { nazev: "Provize spočtené v měsíci", hodnota: kc(f.provizeVypocteno), pozn: `čeká na zaplacení ${kc(f.provizeCeka)} (k dnešku)` },
  ] : [nedostupne("Peníze", "Ekonomika se nenačetla")] });

  const a = v.aktivita;
  sekce.push({ id: "aktivita", nazev: "Aktivita servisů", polozky: a ? [
    { nazev: "Založené zakázky", hodnota: a.zalozene.toLocaleString("cs-CZ"), pozn: zmenaText(a.zalozene, a.predtim?.zalozene ?? null) },
    { nazev: "Dokončené zakázky", hodnota: a.dokoncene.toLocaleString("cs-CZ"), pozn: zmenaText(a.dokoncene, a.predtim?.dokoncene ?? null) },
    { nazev: "Aktivní servisy (aspoň 1 zakázka)", hodnota: a.aktivnichServisu.toLocaleString("cs-CZ"), pozn: zmenaText(a.aktivnichServisu, a.predtim?.aktivnichServisu ?? null) },
  ] : [nedostupne("Aktivita", "na serveru chybí agregace rust_aktivita_obdobi")] });

  sekce.push({ id: "adopce", nazev: "Adopce funkcí (počet servisů s použitím)", polozky: v.adopce
    ? v.adopce.map((x) => ({ nazev: x.nazev, hodnota: x.servisu.toLocaleString("cs-CZ"), pozn: x.predtim === null ? undefined : x.servisu === x.predtim ? "beze změny" : `${x.servisu > x.predtim ? "+" : "−"}${Math.abs(x.servisu - x.predtim)} proti předchozímu měsíci` }))
    : [nedostupne("Adopce", "na serveru chybí agregace rust_adopce_mesicne")], poznamka: "Funkce mají různé jednotky, proto se porovnává jen počet servisů." });

  sekce.push({ id: "technika", nazev: "Významné technické problémy", polozky: v.chyby
    ? [{ nazev: "Hlášení chyb", hodnota: v.chyby.celkem.toLocaleString("cs-CZ"), pozn: `${sklon(v.chyby.servisu, "servis", "servisy", "servisů")}` }, ...v.chyby.top.map((t) => ({ nazev: t.kod, hodnota: `${t.pocet}×`, pozn: sklon(t.servisu, "servis", "servisy", "servisů") }))]
    : [nedostupne("Chyby", "na serveru chybí agregace rust_chyby_obdobi")] });

  sekce.push({ id: "pozornost", nazev: "Zákazníci vyžadující pozornost (stav k dnešku)", polozky: v.pozornost
    ? (v.pozornost.length ? v.pozornost.map((x) => ({ nazev: x.nazev, hodnota: "", pozn: x.duvod, href: sestavHash({ sekce: "servisy", servis: x.id }) })) : [{ nazev: "Žádný zákazník nemá varovný signál", hodnota: "" }])
    : [nedostupne("Pozornost", "signály zdraví se nenačetly")] });

  sekce.push({ id: "prilezitosti", nazev: "Obchodní příležitosti", polozky: [
    ...(v.prilezitosti ?? []).map((x) => ({ nazev: x.nazev, hodnota: "", pozn: x.pozn })),
    ...(v.crmPripojeno ? [] : [{ nazev: "Příležitosti z CRM", hodnota: "–", pozn: "data CRM se nenačetla; níže jen signály z dat", neuplne: true }]),
  ], poznamka: "Signály z dat (konec zkušebního období, limit SMS či členů) nejsou evidované příležitosti – ty spravuje CRM." });

  return { obdobi: v.obdobi.nazev, vytvoreno: v.ted.toISOString(), sekce, upozorneni };
}


/** CSV (středník, UTF-8 s BOM pro Excel): sekce; ukazatel; hodnota; poznámka; neúplné. */
export function reportCsv(r: Report): string {
  const radky = [["Sekce", "Ukazatel", "Hodnota", "Poznámka", "Neúplné"].join(";")];
  for (const s of r.sekce) for (const p of s.polozky) radky.push([s.nazev, p.nazev, p.hodnota, p.pozn ?? "", p.neuplne ? "ano" : ""].map((x) => csvBunka(x)).join(";"));
  for (const u of r.upozorneni) radky.push(["Upozornění", u, "", "", ""].map((x) => csvBunka(x)).join(";"));
  return `\ufeff${radky.join("\r\n")}`;
}

const md = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");

/** Markdown pro e-mail nebo poznámky (žádné odesílání – jen soubor ke stažení). */
export function reportMarkdown(r: Report): string {
  const out = [`# Měsíční report Jobi – ${r.obdobi}`, "", `Vytvořeno ${new Date(r.vytvoreno).toLocaleString("cs-CZ")}.`, ""];
  if (r.upozorneni.length) { out.push("> **Upozornění**"); for (const u of r.upozorneni) out.push(`> - ${u}`); out.push(""); }
  for (const s of r.sekce) {
    out.push(`## ${s.nazev}`, "", "| Ukazatel | Hodnota | Poznámka |", "|---|---:|---|");
    for (const p of s.polozky) out.push(`| ${md(p.nazev)}${p.neuplne ? " *(neúplné)*" : ""} | ${md(p.hodnota)} | ${md(p.pozn ?? "")} |`);
    if (s.poznamka) out.push("", `_${s.poznamka}_`);
    out.push("");
  }
  return out.join("\n");
}
