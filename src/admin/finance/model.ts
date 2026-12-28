/**
 * Finanční centrum Owneru – jeden logický záznam „povinnost servisu za měsíc“
 * nad existujícími tabulkami. Nic se fyzicky neslučuje; pravidla jsou tady,
 * čistě a testovaně (finance.test.ts).
 *
 * Zdroje:
 *  - platby_nastaveni  – cena, den platby, režim (interní/testovací se nefakturují),
 *                        objednáno / zrušeno k
 *  - platby            – ručně zapsané zaplacené měsíce (jeden řádek na měsíc);
 *                        řádky s poznámkou „Faktura …“ jsou ZRCADLO úhrady faktury
 *                        (_jobi_faktura_po_uhrade) a jako příjem se NEpočítají
 *  - platby_nahlaseni  – servis klikl „Zaplaceno“ = k ověření, NE přijaté peníze
 *  - jobi_faktury      – faktury Jobi → servis; kryje-li faktura měsíc, povinnost
 *                        určuje faktura (částka, splatnost, uhrazeno)
 *  - jobi_platby_prijate – skutečně přijaté peníze k fakturám (ruční, banka, import)
 *  - jobi_kredity      – přeplatky a jejich použití (použití kreditu není příjem)
 *
 * Tři oddělené pohledy (nesčítají se):
 *  - povinnost za období (k čemu se platba vztahuje)  → očekáváno / uhrazeno
 *  - peněžní tok (kdy peníze přišly)                   → přijato v období
 *  - stav pohledávek k dnešku                          → po splatnosti, k ověření, stáří
 */
import { dniPoSplatnosti } from "../../lib/platbyServisu";

export type Mesic = string; // „2026-09“

export type NastaveniPlatby = {
  serviceId: string;
  nazev: string;
  aktivniServis: boolean;
  cenaMesicne: number;
  denPlatby: number;
  aktivni: boolean;
  /** standard | individualni | interni | testovaci */
  rezim: string | null;
  objednanoAt: string | null;
  /** Předplatné zrušené k datu (ISO) – od toho měsíce bez povinnosti. */
  zrusenoK: string | null;
};
export type ZapsanaPlatba = { serviceId: string; obdobi: Mesic; castka: number; zaplacenoAt: string; poznamka: string | null };
/** Otevřená část ruční platby (platby_casti, ještě neuzavřená do zaplaceného měsíce). */
export type CastPlatby = { id: string; serviceId: string; obdobi: Mesic; castka: number; prijato: string; poznamka: string | null; uzavreno: boolean };
/** Platba měsíce vzniklá z částí (owner_platba_cast) – peníze se počítají po částech podle data přijetí. */
export const jeZCasti = (p: { poznamka: string | null }) => !!p.poznamka?.startsWith("Částečné platby (");
export type Nahlaseni = { serviceId: string; obdobi: Mesic; nahlasenoAt: string; /** Částka z okna s QR (předplatné + provize). */ castka?: number | null };
export type Faktura = {
  id: string; cislo: string; serviceId: string | null; druh: string; obdobi: Mesic; mesicu: number;
  castka: number; uhrazeno: number; splatnost: string; stav: string; zaplaceno: string | null;
};
export type PrijataPlatba = { id: string; serviceId: string | null; prijato: string; castka: number; stav: string; zdroj: string };

export type Vstup = {
  nastaveni: NastaveniPlatby[];
  platby: ZapsanaPlatba[];
  nahlaseni: Nahlaseni[];
  faktury: Faktura[];
  prijate: PrijataPlatba[];
  kredity: Record<string, number>;
  /** Platné (nezrušené) části ručních plateb; chybí, dokud není nasazená migrace částečných plateb. */
  casti?: CastPlatby[];
};

export type StavPovinnosti =
  | "zaplaceno" | "castecne" | "k_overeni" | "po_splatnosti" | "ceka_splatnost" | "bez_povinnosti" | "nedostupne";

export const POPIS_POVINNOSTI: Record<StavPovinnosti, string> = {
  zaplaceno: "Zaplaceno",
  castecne: "Částečně",
  k_overeni: "Čeká na ověření",
  po_splatnosti: "Po splatnosti",
  ceka_splatnost: "Čeká na splatnost",
  bez_povinnosti: "Bez povinnosti",
  nedostupne: "Nedostupná data",
};

export type Povinnost = {
  klic: string;
  serviceId: string;
  nazev: string;
  obdobi: Mesic;
  /** Co má servis zaplatit; null = nevíme / bez povinnosti. */
  ocekavano: number | null;
  /** Uhrazeno na tuto povinnost (faktura: přijaté platby + kredit; jinak zapsaná platba). */
  uhrazeno: number;
  zbyva: number;
  /** ISO datum splatnosti (YYYY-MM-DD). */
  splatnost: string | null;
  /** Kdy přišly peníze / kdy byla platba zapsána. */
  zaplacenoAt: string | null;
  nahlasenoAt: string | null;
  nahlasenoCastka?: number | null;
  stav: StavPovinnosti;
  /** Dny po splatnosti (>0) – jen u otevřených. */
  dniPo: number | null;
  zdroj: "faktura" | "evidence" | "zadny";
  faktura: { id: string; cislo: string; stav: string } | null;
  /** Vysvětlení pro tooltip (proč tenhle stav). */
  duvod: string;
  /** Ruční záznam v `platby` (jde opravit s důvodem); null u faktur a nezapsaných měsíců. */
  evidence?: { castka: number; poznamka: string | null } | null;
  /** Otevřené části platby měsíce (měsíc ještě není zaplacený). */
  casti?: CastPlatby[];
};

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const mesicZData = (d: Date | string): Mesic => {
  const x = typeof d === "string" ? new Date(d) : d;
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}`;
};
export function posunMesic(m: Mesic, o: number): Mesic {
  const [r, mm] = m.split("-").map(Number);
  const d = new Date(r, mm - 1 + o, 1);
  return mesicZData(d);
}
export function mesiceRoku(rok: number): Mesic[] {
  return Array.from({ length: 12 }, (_, i) => `${rok}-${String(i + 1).padStart(2, "0")}`);
}
const jeZrcadloFaktury = (p: ZapsanaPlatba) => /^Faktura\s/i.test(p.poznamka ?? "");
const neplatnaPrijata = (p: PrijataPlatba) => p.stav === "zrusena" || p.stav === "vracena";
const zrusenaFaktura = (f: Faktura) => f.stav === "stornovana";
/** Faktura za předplatné/doplatek kryje měsíce [obdobi, obdobi + mesicu). */
const kryje = (f: Faktura, m: Mesic) => (f.druh === "predplatne" || f.druh === "doplatek") && f.obdobi <= m && m < posunMesic(f.obdobi, Math.max(1, f.mesicu));

/** Servisy, u kterých se platby nesledují (interní, testovací). */
export const jeMimoFinance = (n: Pick<NastaveniPlatby, "rezim">) => n.rezim === "interni" || n.rezim === "testovaci";

/**
 * Povinnosti všech servisů za zadané měsíce k datu `dnes`.
 * Měsíce v budoucnu dostanou „Čeká na splatnost“, ale do KPI se nepočítají.
 */
export function sestavPovinnosti(v: Vstup, mesice: readonly Mesic[], dnes: Date): Povinnost[] {
  const out: Povinnost[] = [];
  const platby = new Map(v.platby.map((p) => [`${p.serviceId}|${p.obdobi}`, p]));
  const nahl = new Map(v.nahlaseni.map((p) => [`${p.serviceId}|${p.obdobi}`, p]));
  const casti = new Map<string, CastPlatby[]>();
  for (const c of v.casti ?? []) if (!c.uzavreno) casti.set(`${c.serviceId}|${c.obdobi}`, [...(casti.get(`${c.serviceId}|${c.obdobi}`) ?? []), c]);
  const fakturyServisu = new Map<string, Faktura[]>();
  for (const f of v.faktury) if (f.serviceId && !zrusenaFaktura(f)) fakturyServisu.set(f.serviceId, [...(fakturyServisu.get(f.serviceId) ?? []), f]);
  const prvniZapsana = new Map<string, Mesic>();
  for (const p of v.platby) if (!prvniZapsana.has(p.serviceId) || p.obdobi < prvniZapsana.get(p.serviceId)!) prvniZapsana.set(p.serviceId, p.obdobi);
  const dnesIso = iso(dnes);
  const tento = mesicZData(dnes);

  for (const n of v.nastaveni) {
    const fs = fakturyServisu.get(n.serviceId) ?? [];
    // Začátek sledování: objednávka nebo první zapsaná platba / faktura (co je dřív).
    const zacatky = [n.objednanoAt ? mesicZData(n.objednanoAt) : null, prvniZapsana.get(n.serviceId) ?? null, ...fs.map((f) => f.obdobi)].filter(Boolean) as Mesic[];
    const zacatek = zacatky.length ? zacatky.sort()[0] : null;
    const konec = n.zrusenoK ? mesicZData(n.zrusenoK) : null;

    for (const m of mesice) {
      const zaklad = { serviceId: n.serviceId, nazev: n.nazev, obdobi: m, nahlasenoAt: nahl.get(`${n.serviceId}|${m}`)?.nahlasenoAt ?? null, nahlasenoCastka: nahl.get(`${n.serviceId}|${m}`)?.castka ?? null };
      const bez = (duvod: string, stav: StavPovinnosti = "bez_povinnosti"): Povinnost => ({ ...zaklad, klic: `${n.serviceId}|${m}`, ocekavano: null, uhrazeno: 0, zbyva: 0, splatnost: null, zaplacenoAt: null, stav, dniPo: null, zdroj: "zadny", faktura: null, duvod });

      if (jeMimoFinance(n)) { out.push(bez(n.rezim === "interni" ? "Interní servis – platby se nesledují." : "Testovací servis – platby se nesledují.")); continue; }

      // 1) Faktura kryje měsíc → povinnost podle faktury (jen v prvním měsíci, další měsíce jsou kryté).
      const f = fs.find((x) => kryje(x, m));
      if (f) {
        if (f.obdobi !== m) { out.push(bez(`Kryto fakturou ${f.cislo} (${f.mesicu} měs. od ${f.obdobi}).`)); continue; }
        out.push(zFaktury(f, zaklad, dnesIso));
        continue;
      }

      // 2) Ruční evidence (platby_nastaveni + platby).
      const p = platby.get(`${n.serviceId}|${m}`);
      if (p && jeZrcadloFaktury(p)) { out.push(bez(`Zrcadlo úhrady faktury (${p.poznamka}); faktura v datech není.`, "nedostupne")); continue; }
      const plati = n.aktivni && n.aktivniServis && n.cenaMesicne > 0;
      if (!plati && !p) { out.push(bez(!n.aktivniServis ? "Servis je vypnutý." : "Servis nemá nastavenou měsíční platbu.")); continue; }
      if (konec && m >= konec && !p) { out.push(bez(`Předplatné zrušeno k ${n.zrusenoK}.`)); continue; }
      if (!p && zacatek && m < zacatek) { out.push(bez("Před začátkem placení (první objednávka nebo platba).")); continue; }
      if (!p && !zacatek && m < tento) { out.push(bez("Není známo, odkdy servis platí – žádná objednávka ani zapsaná platba.", "nedostupne")); continue; }

      const ocekavano = plati ? n.cenaMesicne : p!.castka;
      const [r, mm] = m.split("-").map(Number);
      const splatnost = iso(new Date(r, mm - 1, Math.min(Math.max(n.denPlatby, 1), 28)));
      const uhrazeno = p ? Number(p.castka) || 0 : 0;
      const zaklad2 = { ...zaklad, klic: `${n.serviceId}|${m}`, ocekavano, splatnost, zdroj: "evidence" as const, faktura: null };
      if (p) {
        // Záznam v evidenci = majitel potvrdil platbu. Menší částka = částečně.
        const castecne = uhrazeno > 0 && uhrazeno < ocekavano;
        out.push({ ...zaklad2, uhrazeno, zbyva: castecne ? ocekavano - uhrazeno : 0, zaplacenoAt: p.zaplacenoAt, stav: castecne ? "castecne" : "zaplaceno", dniPo: null,
          duvod: castecne ? `Zapsáno ${uhrazeno} Kč z ${ocekavano} Kč.` : "Platba zapsaná v evidenci.", evidence: { castka: uhrazeno, poznamka: p.poznamka } });
        continue;
      }
      // Otevřené části platby: měsíc je částečně zaplacený, dokud součet nedosáhne ceny.
      const cm = casti.get(`${n.serviceId}|${m}`) ?? [];
      if (cm.length) {
        const soucet = Math.round(cm.reduce((a, c) => a + c.castka, 0) * 100) / 100;
        const posledni = cm.reduce((a, c) => (c.prijato > a ? c.prijato : a), cm[0].prijato);
        out.push({ ...zaklad2, uhrazeno: soucet, zbyva: Math.max(0, ocekavano - soucet), zaplacenoAt: posledni, stav: "castecne", dniPo: null, casti: cm, evidence: null,
          duvod: `Přijato ${soucet} Kč z ${ocekavano} Kč ve ${cm.length} ${cm.length === 1 ? "části" : "částech"}. Měsíc bude zaplacený po doplacení.` });
        continue;
      }
      const dni = dniPoSplatnosti(n.denPlatby, m, dnes);
      const nahlaseno = zaklad.nahlasenoAt;
      const stav: StavPovinnosti = nahlaseno ? "k_overeni" : dni > 3 ? "po_splatnosti" : "ceka_splatnost";
      out.push({ ...zaklad2, uhrazeno: 0, zbyva: ocekavano, zaplacenoAt: null, stav, dniPo: dni > 0 ? dni : null,
        duvod: nahlaseno ? "Servis nahlásil „Zaplaceno“ – ověřte příchozí platbu v bance. Nahlášení není přijatá platba."
          : dni > 3 ? `${dni} dní po splatnosti (tolerance 3 dny).`
          : dni >= 0 ? "Splatné, v toleranci 3 dnů." : "Splatnost ještě nenastala." });
    }
  }

  // Jednorázové faktury: vlastní povinnost v měsíci své splatnosti.
  for (const f of v.faktury) {
    if (zrusenaFaktura(f) || !f.serviceId || f.druh === "predplatne" || f.druh === "doplatek" || f.druh === "opravna") continue;
    const m = mesicZData(f.splatnost);
    if (!mesice.includes(m)) continue;
    const n = v.nastaveni.find((x) => x.serviceId === f.serviceId);
    if (n && jeMimoFinance(n)) continue;
    out.push(zFaktury(f, { serviceId: f.serviceId, nazev: n?.nazev ?? "Servis", obdobi: m, nahlasenoAt: null }, dnesIso));
  }
  return out;
}

function zFaktury(f: Faktura, z: { serviceId: string; nazev: string; obdobi: Mesic; nahlasenoAt: string | null }, dnesIso: string): Povinnost {
  const uhrazeno = Math.min(Number(f.uhrazeno) || 0, f.castka);
  const zbyva = Math.max(0, f.castka - uhrazeno);
  const dniPo = Math.round((new Date(dnesIso).getTime() - new Date(f.splatnost).getTime()) / 86_400_000);
  const stav: StavPovinnosti = zbyva <= 0 ? "zaplaceno" : uhrazeno > 0 ? "castecne" : z.nahlasenoAt ? "k_overeni" : dniPo > 0 ? "po_splatnosti" : "ceka_splatnost";
  return {
    ...z, klic: `${z.serviceId}|${z.obdobi}|${f.id}`, ocekavano: f.castka, uhrazeno, zbyva, splatnost: f.splatnost, zaplacenoAt: f.zaplaceno,
    stav, dniPo: zbyva > 0 && dniPo > 0 ? dniPo : null, zdroj: "faktura", faktura: { id: f.id, cislo: f.cislo, stav: f.stav },
    duvod: stav === "zaplaceno" ? `Faktura ${f.cislo} uhrazena.` : stav === "castecne" ? `Faktura ${f.cislo}: uhrazeno ${uhrazeno} z ${f.castka} Kč.` : `Faktura ${f.cislo}, splatnost ${f.splatnost}.`,
  };
}

/** Peníze, které skutečně přišly v intervalu [od, do) – bez zrcadel faktur, bez použití kreditu. */
export function prijatoVObdobi(v: Pick<Vstup, "platby" | "prijate" | "casti">, od: Date, doDate: Date): { celkem: number; evidence: number; faktury: number; pocet: number } {
  const v_ = (s: string) => { const t = new Date(s).getTime(); return t >= od.getTime() && t < doDate.getTime(); };
  // Platba složená z částí se počítá po částech (každá v den, kdy přišla), ne celá k datu poslední části.
  const poCastech = !!v.casti;
  const ev = v.platby.filter((p) => !jeZrcadloFaktury(p) && !(poCastech && jeZCasti(p)) && v_(p.zaplacenoAt));
  const ca = (v.casti ?? []).filter((c) => v_(`${c.prijato}T12:00:00`));
  const fa = v.prijate.filter((p) => !neplatnaPrijata(p) && p.zdroj !== "kredit" && v_(p.prijato));
  const evidence = ev.reduce((s, p) => s + (Number(p.castka) || 0), 0) + ca.reduce((s, c) => s + c.castka, 0);
  const faktury = fa.reduce((s, p) => s + (Number(p.castka) || 0), 0);
  return { celkem: evidence + faktury, evidence, faktury, pocet: ev.length + ca.length + fa.length };
}

export type Souhrn = {
  ocekavano: number; uhrazeno: number; zbyva: number;
  poSplatnosti: { castka: number; pocet: number };
  kOvereni: { castka: number; pocet: number };
  brzy: { castka: number; pocet: number };
  /** Uhrazeno / očekáváno u povinností, které už jsou splatné nebo už (i předem) uhrazené; null = nic takového. */
  miraInkasa: number | null;
  /** Základ míry inkasa (jen splatné nebo předem uhrazené povinnosti) – kvůli vysvětlení v UI. */
  inkaso: { ocekavano: number; uhrazeno: number; nesplatnych: number };
};

/**
 * Jediná definice „po splatnosti“ pro Platby, Pohledávky (KPI) i Ekonomiku: nezaplacená
 * povinnost po splatnosti (u ruční evidence po 3denní toleranci), nebo částečně zaplacená
 * po splatnosti. Nahlášené „Zaplaceno“ (k ověření) sem nepatří – čeká na ověření v bance.
 */
export const jePoSplatnosti = (x: Povinnost) => x.zbyva > 0 && (x.stav === "po_splatnosti" || (x.stav === "castecne" && (x.dniPo ?? 0) > 0));

/** KPI z povinností období. Očekáváno zahrnuje i budoucí měsíce období (výhled); míra inkasa jen splatné. */
export function souhrnPovinnosti(p: readonly Povinnost[], dnes: Date): Souhrn {
  const dnesIso = iso(dnes);
  const zaTyden = iso(new Date(dnes.getFullYear(), dnes.getMonth(), dnes.getDate() + 7));
  const platne = p.filter((x) => x.ocekavano !== null && x.stav !== "bez_povinnosti" && x.stav !== "nedostupne");
  const sum = (a: readonly Povinnost[], f: (x: Povinnost) => number) => a.reduce((s, x) => s + f(x), 0);
  // Míra inkasa: splatné povinnosti + ty, které už někdo zaplatil předem (jinak by placení předem snižovalo míru).
  const splatne = platne.filter((x) => (x.splatnost !== null && x.splatnost <= dnesIso) || x.uhrazeno > 0);
  const po = platne.filter(jePoSplatnosti);
  const ov = platne.filter((x) => x.stav === "k_overeni");
  const brzy = platne.filter((x) => x.stav === "ceka_splatnost" && x.splatnost !== null && x.splatnost >= dnesIso && x.splatnost <= zaTyden);
  const ocSplatne = sum(splatne, (x) => x.ocekavano ?? 0);
  return {
    ocekavano: sum(platne, (x) => x.ocekavano ?? 0),
    uhrazeno: sum(platne, (x) => x.uhrazeno),
    zbyva: sum(platne, (x) => x.zbyva),
    poSplatnosti: { castka: sum(po, (x) => x.zbyva), pocet: po.length },
    kOvereni: { castka: sum(ov, (x) => x.zbyva), pocet: ov.length },
    brzy: { castka: sum(brzy, (x) => x.zbyva), pocet: brzy.length },
    miraInkasa: ocSplatne > 0 ? sum(splatne, (x) => x.uhrazeno) / ocSplatne : null,
    inkaso: { ocekavano: ocSplatne, uhrazeno: sum(splatne, (x) => x.uhrazeno), nesplatnych: platne.length - splatne.length },
  };
}

export type Kos = "do_splatnosti" | "1_7" | "8_30" | "nad_30";
export const POPIS_KOSE: Record<Kos, string> = { do_splatnosti: "Do splatnosti", "1_7": "1–7 dní", "8_30": "8–30 dní", nad_30: "Více než 30 dní" };

/** Stáří otevřených pohledávek (zbývá > 0) k dnešku. „K ověření“ se počítá podle splatnosti jako ostatní. */
export function stariPohledavek(p: readonly Povinnost[], dnes: Date): Record<Kos, { castka: number; pocet: number; polozky: Povinnost[] }> {
  const dnesIso = iso(dnes);
  const out: Record<Kos, { castka: number; pocet: number; polozky: Povinnost[] }> = {
    do_splatnosti: { castka: 0, pocet: 0, polozky: [] }, "1_7": { castka: 0, pocet: 0, polozky: [] }, "8_30": { castka: 0, pocet: 0, polozky: [] }, nad_30: { castka: 0, pocet: 0, polozky: [] },
  };
  for (const x of p) {
    if (x.zbyva <= 0 || !x.splatnost || x.stav === "bez_povinnosti" || x.stav === "nedostupne") continue;
    const dni = Math.round((new Date(dnesIso).getTime() - new Date(x.splatnost).getTime()) / 86_400_000);
    const k: Kos = dni <= 0 ? "do_splatnosti" : dni <= 7 ? "1_7" : dni <= 30 ? "8_30" : "nad_30";
    out[k].castka += x.zbyva; out[k].pocet += 1; out[k].polozky.push(x);
  }
  return out;
}

/**
 * Platební morálka servisu: zaplaceno včas / pozdě (zápis po splatnosti + 3 dny tolerance).
 * U ruční evidence je datum „zaplaceno“ datem zápisu, pokud ho majitel nezadal – proto
 * `podleZapisu`, ať se z toho nedělá víc, než data říkají.
 */
export function moralka(p: readonly Povinnost[]): { vcas: number; pozde: number; otevrenePo: number; podleZapisu: boolean } {
  let vcas = 0, pozde = 0, otevrenePo = 0, podleZapisu = false;
  for (const x of p) {
    if (x.stav === "po_splatnosti") { otevrenePo++; continue; }
    if (x.stav !== "zaplaceno" || !x.zaplacenoAt || !x.splatnost) continue;
    if (x.zdroj === "evidence") podleZapisu = true;
    const dni = Math.round((new Date(iso(new Date(x.zaplacenoAt))).getTime() - new Date(x.splatnost).getTime()) / 86_400_000);
    if (dni > 3) pozde++; else vcas++;
  }
  return { vcas, pozde, otevrenePo, podleZapisu };
}

/** Rychlé pohledy na seznam povinností. */
export const POHLEDY = [
  { id: "vse", nazev: "Všechny" },
  { id: "k_overeni", nazev: "K ověření" },
  { id: "po_splatnosti", nazev: "Po splatnosti" },
  { id: "brzy", nazev: "Brzy splatné" },
  { id: "zaplaceno", nazev: "Zaplacené" },
  { id: "castecne", nazev: "Částečně zaplacené" },
  { id: "kredity", nazev: "Kredity a přeplatky" },
] as const;
export type Pohled = (typeof POHLEDY)[number]["id"];

export function odpovidaPohledu(x: Povinnost, pohled: Pohled, dnes: Date, kredity: Record<string, number>): boolean {
  if (pohled === "vse") return x.stav !== "bez_povinnosti";
  if (pohled === "brzy") {
    const d = iso(dnes), t = iso(new Date(dnes.getFullYear(), dnes.getMonth(), dnes.getDate() + 7));
    return x.stav === "ceka_splatnost" && !!x.splatnost && x.splatnost >= d && x.splatnost <= t;
  }
  if (pohled === "kredity") return (kredity[x.serviceId] ?? 0) > 0;
  return x.stav === pohled;
}

/**
 * Kterou povinnost předvybrat ve formuláři „Zapsat platbu“. Faktura má přednost (kontext
 * z faktury, roční historie, pohledávky); pak zadaný měsíc. Když byl kontext zadaný, ale
 * mezi povinnostmi není, NEpředvybere se nic jiného – formulář to řekne a nechá výběr na
 * majiteli (jinak by se platba mohla tiše zapsat k jiné faktuře nebo měsíci).
 */
export function vyberPovinnost(p: readonly Povinnost[], cil: { obdobi?: Mesic; fakturaId?: string }, tento: Mesic): { klic: string | null; nenalezeno: boolean } {
  if (cil.fakturaId) {
    const f = p.find((x) => x.faktura?.id === cil.fakturaId);
    return f ? { klic: f.klic, nenalezeno: false } : { klic: null, nenalezeno: true };
  }
  if (cil.obdobi) {
    const v = p.filter((x) => x.obdobi === cil.obdobi);
    const z = v.find((x) => x.zbyva > 0) ?? v[0];
    return z ? { klic: z.klic, nenalezeno: false } : { klic: null, nenalezeno: true };
  }
  const otevrena = p.filter((x) => x.zbyva > 0).sort((a, b) => (a.obdobi < b.obdobi ? -1 : 1))[0];
  return { klic: (otevrena ?? p.find((x) => x.obdobi === tento) ?? null)?.klic ?? null, nenalezeno: false };
}
