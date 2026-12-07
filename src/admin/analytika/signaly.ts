/**
 * Customer Health jako sada objektivních signálů – každý má pravidlo,
 * důvod s čísly a případně doporučený krok. Záměrně bez skóre 0–100:
 * s dnešní historií (jednotky servisů, data od 2025) by číslo předstíralo
 * přesnost, kterou nemáme. Celkový stav = nejhorší signál, takže je vždy
 * vidět, proč je servis „k pozornosti“.
 *
 * Aktivita se porovnává jen se servisem samotným (jeho obvyklý týden),
 * nikdy s jinými servisy – malá opravna s 5 zakázkami týdně je zdravá.
 */
import type { SouhrnServisu } from "../prehled";
import { sestavHash } from "../smerovani";
import { MODULE_LABELS } from "../../pages/Settings/EntitlementsPanel";
import type { AnalytikaServisu } from "./zdroj";
import { poTydnech, radaZeDnu, type Dny } from "./rady";

export type Oblast = "platba" | "aktivita" | "onboarding" | "adopce" | "technika" | "kapacita" | "pozadavky";
export const NAZEV_OBLASTI: Record<Oblast, string> = {
  platba: "Platby", aktivita: "Aktivita", onboarding: "Onboarding", adopce: "Využití funkcí", technika: "Technika", kapacita: "Limity", pozadavky: "Požadavky",
};

export type Vaha = "problem" | "pozor" | "info";

export type Signal = {
  id: string;
  oblast: Oblast;
  vaha: Vaha;
  nazev: string;
  /** Proč – s konkrétními čísly. */
  duvod: string;
  /** Pravidlo, podle kterého signál vznikl (pro vysvětlení). */
  pravidlo: string;
  akce?: { text: string; href: string };
};

const DEN = 86_400_000;
const PORADI: Record<Vaha, number> = { problem: 0, pozor: 1, info: 2 };

export type DoplnkoveUdaje = {
  sms?: { segmenty: number; limit: number | null } | null;
  clenu?: number | null;
  limitClenu?: number | null;
  /** Nepovinné kroky onboardingu, které chybí (z cyklus.ts). */
  onboardingChybi?: string[] | null;
  stariDni?: number | null;
};

/** Signály, které jdou spočítat jen z dat seznamu (pro rychlý pohled „K pozornosti“). */
export function signalySeznamu(s: SouhrnServisu, ted: Date): Signal[] {
  const out: Signal[] = [];
  const detail = (zalozka?: string) => sestavHash({ sekce: "servisy", servis: s.id, zalozka });
  if (!s.obchodni) return out;

  if (s.platba === "po_splatnosti") out.push({ id: "platba-po-splatnosti", oblast: "platba", vaha: "problem", nazev: "Platba po splatnosti", duvod: `${s.dniPoSplatnosti} ${s.dniPoSplatnosti === 1 ? "den" : s.dniPoSplatnosti < 5 ? "dny" : "dní"} po dni platby, za tento měsíc není zapsaná platba.`, pravidlo: "Aktivní měsíční platba a po dni splatnosti chybí zápis.", akce: { text: "Otevřít platby", href: sestavHash({ sekce: "penize", cast: "platby" }) } });
  if (s.platbaOverit) out.push({ id: "platba-overit", oblast: "platba", vaha: "pozor", nazev: "Nahlášená platba k ověření", duvod: "Servis v aplikaci označil měsíc jako zaplacený.", pravidlo: "Servis nahlásil zaplacení a platba ještě není zapsaná.", akce: { text: "Ověřit platbu", href: sestavHash({ sekce: "penize", cast: "platby" }) } });

  if (s.zkusebniDo) {
    const dni = Math.ceil((new Date(s.zkusebniDo).getTime() - ted.getTime()) / DEN);
    if (dni <= 7) out.push({ id: "zkusebni-konci", oblast: "platba", vaha: dni < 0 ? "problem" : "pozor", nazev: dni < 0 ? "Zkušební období skončilo" : "Brzy končí zkušební období", duvod: dni < 0 ? `Skončilo před ${-dni} dny a servis nemá placený tarif.` : `Končí za ${dni} ${dni === 1 ? "den" : dni < 5 ? "dny" : "dní"} a servis zatím nemá placený tarif.`, pravidlo: "Zkušební přístup končí do 7 dní a chybí aktivní platba.", akce: { text: "Tarif a moduly", href: detail("moduly") } });
  }

  if (s.zakazky30 !== null && s.zakazkyPred30 !== null && s.zakazkyPred30 >= 4 && s.zakazky30 < s.zakazkyPred30 / 2) {
    out.push({ id: "pokles-30", oblast: "aktivita", vaha: "pozor", nazev: "Pokles aktivity", duvod: `Za posledních 30 dní ${s.zakazky30} zakázek, předtím ${s.zakazkyPred30}.`, pravidlo: "Méně než polovina zakázek proti předchozím 30 dnům servisu (aspoň 4 předtím).", akce: { text: "Analytika aktivity", href: detail("analytika") } });
  } else if (s.platba !== "neaktivni" && s.zakazky30 === 0 && s.obchod === "platici") {
    out.push({ id: "bez-zakazek", oblast: "aktivita", vaha: "pozor", nazev: "Platí, ale nezakládá zakázky", duvod: s.posledniZakazka ? "Za 30 dní žádná nová zakázka." : "Za 60 dní žádná nová zakázka.", pravidlo: "Platící servis bez založené zakázky za 30 dní.", akce: { text: "Analytika aktivity", href: detail("analytika") } });
  }

  if (s.chyb24h >= 5) out.push({ id: "chyby-24h", oblast: "technika", vaha: s.chyb24h >= 20 ? "problem" : "pozor", nazev: "Hodně chyb za 24 hodin", duvod: `${s.chyb24h} hlášení chyb za posledních 24 hodin.`, pravidlo: "Aspoň 5 chyb za 24 hodin.", akce: { text: "Chyby", href: sestavHash({ sekce: "provoz", cast: "chyby" }) } });
  if (s.chybiFakturacni.length) out.push({ id: "fakturacni-udaje", oblast: "platba", vaha: "info", nazev: "Chybí fakturační údaje", duvod: `Chybí ${s.chybiFakturacni.join(", ")}.`, pravidlo: "Platící servis bez kompletních fakturačních údajů.", akce: { text: "Faktury", href: sestavHash({ sekce: "penize", cast: "faktury" }) } });
  return out;
}

/**
 * Pokles proti obvyklému týdnu servisu. Obvyklý týden = průměr týdnů 3–13
 * zpět; aktuální = poslední 2 týdny (jeden týden dovolené signál nespustí).
 * Potřebuje aspoň 8 týdnů historie a obvykle 3+ zakázky týdně.
 */
export function poklesProtiObvyklemu(dny: Dny, ted: Date, stariDni: number | null): { obvykle: number; ted: number } | "kratka_historie" | null {
  if (stariDni !== null && stariDni < 56) return "kratka_historie";
  const tydny = poTydnech(radaZeDnu(dny, ted, 91).hodnoty);
  const zaklad = tydny.slice(0, -2);
  const obvykle = zaklad.reduce((a, b) => a + b, 0) / Math.max(1, zaklad.length);
  const posledni = (tydny[tydny.length - 1] + tydny[tydny.length - 2]) / 2;
  if (obvykle < 3) return null;
  return posledni < obvykle * 0.5 ? { obvykle, ted: posledni } : null;
}

/** Signály detailu: seznam + analytika (adopce, chyby, limity, onboarding). */
export function signalyDetailu(s: SouhrnServisu, a: AnalytikaServisu | null, dopl: DoplnkoveUdaje, ted: Date): Signal[] {
  const out = signalySeznamu(s, ted);
  const detail = (zalozka?: string) => sestavHash({ sekce: "servisy", servis: s.id, zalozka });

  if (a?.zalozene?.uplne && s.obchodni) {
    const p = poklesProtiObvyklemu(a.zalozene.dny, ted, dopl.stariDni ?? null);
    // Přesnější pokles proti obvyklému týdnu nahradí hrubé srovnání 30 dní; když nevznikne,
    // srovnání 30 dní ze seznamu zůstává, aby detail neříkal něco jiného než seznam.
    if (p && p !== "kratka_historie") out.splice(0, out.length, ...out.filter((x) => x.id !== "pokles-30"));
    if (p && p !== "kratka_historie") out.push({ id: "pokles-obvykly", oblast: "aktivita", vaha: "pozor", nazev: "Neobvyklý pokles aktivity", duvod: `Poslední 2 týdny průměrně ${p.ted.toFixed(1).replace(".", ",")} zakázek týdně, obvykle ${p.obvykle.toFixed(1).replace(".", ",")}.`, pravidlo: "Poslední 2 týdny pod polovinou průměru týdnů 3–13 zpět (servis má aspoň 8 týdnů historie a obvykle 3+ zakázky týdně).", akce: { text: "Analytika aktivity", href: detail("analytika") } });
    if (p === "kratka_historie") out.push({ id: "kratka-historie", oblast: "aktivita", vaha: "info", nazev: "Krátká historie", duvod: `Servis je v Jobi ${dopl.stariDni} dní; trend aktivity se hodnotí od 8 týdnů.`, pravidlo: "Méně než 56 dní od založení servisu." });
  }

  if (dopl.onboardingChybi && dopl.onboardingChybi.length && (dopl.stariDni ?? 0) >= 7) {
    out.push({ id: "onboarding", oblast: "onboarding", vaha: "pozor", nazev: "Nedokončené základní nastavení", duvod: `Chybí: ${dopl.onboardingChybi.join(", ")}.`, pravidlo: "Povinné kroky „První kroky“ nejsou hotové týden po založení.", akce: { text: "Životní cyklus", href: detail("analytika") } });
  }

  for (const f of a?.funkce ?? []) {
    if (f.stav === "nenastaveno" && f.narok !== false) {
      const naz = f.funkce.narok ? (MODULE_LABELS[f.funkce.narok[0]] ?? f.funkce.nazev) : f.funkce.nazev;
      out.push({ id: `nenastaveno-${f.funkce.id}`, oblast: "adopce", vaha: "info", nazev: `${naz}: nedokončené nastavení`, duvod: f.funkce.konfigurace?.popis.replace(/\.$/, "") + " – nesplněno.", pravidlo: "Funkce je zapnutá nebo zaplacená, ale chybí její nastavení.", akce: { text: "Tarif a moduly", href: detail("moduly") } });
    }
    if (f.funkce.id === "ucetnictvi" && a?.fakta.ucetni?.chyba) out.push({ id: "ucetni-chyba", oblast: "technika", vaha: "pozor", nazev: "Chyba napojení na účetnictví", duvod: "Poslední přenos skončil chybou.", pravidlo: "Účetní integrace hlásí chybu posledního přenosu.", akce: { text: "Integrace", href: detail("integrace") } });
  }

  if (dopl.sms && dopl.sms.limit && dopl.sms.segmenty >= dopl.sms.limit * 0.8) {
    const procent = Math.round((dopl.sms.segmenty / dopl.sms.limit) * 100);
    out.push({ id: "sms-limit", oblast: "kapacita", vaha: procent >= 100 ? "problem" : "pozor", nazev: "Blíží se limit SMS", duvod: `${dopl.sms.segmenty} z ${dopl.sms.limit} SMS tento měsíc (${procent} %).`, pravidlo: "Spotřeba SMS v měsíci aspoň 80 % limitu.", akce: { text: "Tarif a moduly", href: detail("moduly") } });
  }
  if (dopl.limitClenu && dopl.clenu !== null && dopl.clenu !== undefined && dopl.clenu >= dopl.limitClenu) {
    out.push({ id: "clenove-limit", oblast: "kapacita", vaha: "info", nazev: "Plný limit členů", duvod: `${dopl.clenu} z ${dopl.limitClenu} členů.`, pravidlo: "Počet členů dosáhl limitu tarifu.", akce: { text: "Tým a správa", href: detail("sprava") } });
  }
  return razeni(out);
}

export function razeni(sig: Signal[]): Signal[] {
  return [...sig].sort((a, b) => PORADI[a.vaha] - PORADI[b.vaha]);
}

export function celkovyStav(sig: readonly Signal[]): { vaha: Vaha | "ok"; text: string } {
  if (sig.some((s) => s.vaha === "problem")) return { vaha: "problem", text: "Vyžaduje pozornost" };
  if (sig.some((s) => s.vaha === "pozor")) return { vaha: "pozor", text: "Sledovat" };
  return { vaha: "ok", text: "Bez varovných signálů" };
}
