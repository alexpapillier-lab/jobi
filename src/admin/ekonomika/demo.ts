/**
 * Ukázková data Ekonomiky (bez sítě, bez Supabase – testovatelná).
 * Scénáře: ztrátový servis, vysoká spotřeba SMS, roční licence v USD a – kvůli ověření, že se
 * peněžní a manažerský pohled liší – roční licence zaplacená minulý měsíc a nezaplacený náklad
 * (k úhradě) téhož měsíce.
 */
import type { AdminData } from "../data";
import { posunMesic } from "../finance/model";
import type { SlozeniPredplatneho, EkonomikaData } from "./data";
import type { CenaSnimek, JednorazovaPolozka, Naklad, Obdobi, PolozkaProvize, Pravidelny, ProvizePrijem, Sazba, Spotreba, StavNakladu, Vyuctovani } from "./model";

// ── Ukázková data ──────────────────────────────────────────────────────────

const DEMO_KAT: [string, string][] = [["infrastruktura", "Infrastruktura"], ["databaze", "Databáze a úložiště"], ["sms", "SMS a komunikace"], ["software", "Software a licence"], ["domeny", "Domény a hosting"], ["marketing", "Marketing"], ["vyvoj", "Vývoj"], ["administrativa", "Administrativa a účetnictví"], ["platebni_poplatky", "Platební poplatky"], ["ostatni", "Ostatní"]];

/**
 * Ukázka obsahuje scénáře ze zadání: ztrátový servis (individuální integrace přiřazená
 * jako přímý náklad), servis s vysokou spotřebou SMS a roční licenci v USD.
 */
export function demoEkonomika(d: AdminData): EkonomikaData {
  const dnes = d.nacteno ?? new Date();
  const tento = `${dnes.getFullYear()}-${String(dnes.getMonth() + 1).padStart(2, "0")}`;
  const kat = DEMO_KAT.map(([kod, nazev], i) => ({ id: `kat-${kod}`, kod, nazev, poradi: (i + 1) * 10, rozpocet: kod === "sms" ? 2500 : kod === "marketing" ? 3000 : null, aktivni: true }));
  const dod = ["Supabase", "Twilio", "Cloudflare", "Apple", "Google Workspace", "Účetní Nováková", "Wedos", "Meta Ads"].map((nazev, i) => ({ id: `dod-${i}`, nazev, aktivni: true }));
  const platici = d.platby.filter((p) => p.aktivni && p.cenaMesicne > 0);
  const interni = new Set((d.fakturace ?? []).filter((f) => f.rezim === "interni" || f.rezim === "testovaci").map((f) => f.serviceId));
  const ztratovy = platici.find((p) => !interni.has(p.serviceId) && p.cenaMesicne <= 990) ?? platici[0];
  const vysokeSms = platici.find((p) => !interni.has(p.serviceId) && p !== ztratovy && p.cenaMesicne >= 1490) ?? platici[1];
  const sab = (id: string, nazev: string, k: string, dodI: number, perioda: Pravidelny["perioda"], druh: Pravidelny["druhCastky"], castka: number | null, mena: string, den: string, extra: Partial<Pravidelny> = {}): Pravidelny =>
    ({ id, nazev, dodavatelId: `dod-${dodI}`, kategorieId: `kat-${k}`, perioda, druhCastky: druh, castka, mena, dalsiPlatba: den, rozpocitat: perioda !== "mesic", serviceId: null, aktivni: true, dphRezim: mena === "CZK" ? "vcetne_dph" : "reverse_charge", dphSazba: mena === "CZK" ? 21 : null, poznamka: null, ...extra });
  const prav: Pravidelny[] = [
    sab("p-supabase", "Supabase Pro", "databaze", 0, "mesic", "pevna", 25, "USD", `${posunMesic(tento, 1)}-03`),
    sab("p-twilio", "Twilio – SMS a čísla", "sms", 1, "mesic", "variabilni", null, "USD", `${posunMesic(tento, 1)}-02`),
    sab("p-cloudflare", "Cloudflare Pages + Access", "infrastruktura", 2, "mesic", "pevna", 20, "USD", `${posunMesic(tento, 1)}-12`),
    sab("p-apple", "Apple Developer Program", "software", 3, "rok", "pevna", 99, "USD", `${posunMesic(tento, 4)}-18`),
    sab("p-google", "Google Workspace", "software", 4, "mesic", "pevna", 290, "CZK", `${posunMesic(tento, 1)}-01`),
    sab("p-ucetni", "Vedení účetnictví", "administrativa", 5, "ctvrtleti", "pevna", 4500, "CZK", `${posunMesic(tento, 1)}-15`, { rozpocitat: true }),
    sab("p-domena", "Domény appjobi.com/.cz", "domeny", 6, "rok", "pevna", 890, "CZK", `${posunMesic(tento, 7)}-09`),
  ];
  const nakl: Naklad[] = [];
  let i = 0;
  const kurz = (m: string) => (m === "USD" ? 22.9 + ((i * 37) % 17) / 20 : m === "EUR" ? 24.9 + ((i * 13) % 7) / 20 : 1);
  const pridej = (p: Partial<Naklad> & { nazev: string; kategorieId: string; castka: number | null; mena: string; mesic: string }) => {
    i++;
    const { mesic, ...z } = p;
    const stav: StavNakladu = z.stav ?? "uhrazeny";
    const k = kurz(z.mena);
    const castkaCzk = z.castkaCzk !== undefined ? z.castkaCzk : stav === "ocekavany" || z.castka === null ? null : Math.round(z.castka * k * 100) / 100;
    nakl.push({
      id: `demo-n-${i}`, pravidelnyId: null, dodavatelId: null, popis: null, druh: "jednorazovy", stav, castkaCzk,
      kurz: z.mena === "CZK" || castkaCzk === null ? null : Math.round(k * 1000) / 1000, kurzZdroj: z.mena === "CZK" ? "czk" : castkaCzk === null ? null : i % 3 ? "cnb" : "banka", kurzDatum: z.mena === "CZK" ? null : `${mesic}-05`,
      dokladPrijat: stav === "ocekavany" ? null : `${mesic}-04`, uhrazeno: stav === "uhrazeny" ? `${mesic}-05` : null, obdobiOd: `${mesic}-01`, obdobiDo: lastDay(mesic),
      rozpocitat: false, serviceId: null, dphRezim: "bez_dph", dphSazba: null, poznamka: null, dokladCesta: null, opravaDuvod: null, createdAt: `${mesic}-05T10:00:00Z`, ...z,
    });
  };
  for (let o = -12; o <= 0; o++) {
    const mesic = posunMesic(tento, o);
    const ted = o === 0;
    const stav = ted ? "ocekavany" as const : "uhrazeny" as const;
    pridej({ nazev: "Supabase Pro", kategorieId: "kat-databaze", dodavatelId: "dod-0", castka: o > -5 ? 25 : 25, mena: "USD", mesic, stav, druh: "pravidelny", pravidelnyId: "p-supabase" });
    pridej({ nazev: "Twilio – SMS a čísla", kategorieId: "kat-sms", dodavatelId: "dod-1", castka: ted ? null : Math.round(150 + (o + 12) * 5 + (o === -1 ? 38 : 0)), mena: "USD", mesic, stav, druh: "pravidelny", pravidelnyId: "p-twilio", poznamka: ted ? "Variabilní částka – doplňte skutečnost." : null });
    pridej({ nazev: "Cloudflare Pages + Access", kategorieId: "kat-infrastruktura", dodavatelId: "dod-2", castka: 20, mena: "USD", mesic, stav, druh: "pravidelny", pravidelnyId: "p-cloudflare" });
    pridej({ nazev: "Google Workspace", kategorieId: "kat-software", dodavatelId: "dod-4", castka: 290, mena: "CZK", mesic, stav, druh: "pravidelny", pravidelnyId: "p-google", dphRezim: "vcetne_dph", dphSazba: 21 });
    if (ztratovy) pridej({ nazev: "Individuální integrace – provoz", popis: "Napojení na skladový systém zákazníka", kategorieId: "kat-vyvoj", castka: 2400, mena: "CZK", mesic, stav: ted ? "k_uhrade" : "uhrazeny", serviceId: ztratovy.serviceId });
    if ((o + 12) % 3 === 0 && !ted) pridej({ nazev: "Vedení účetnictví (čtvrtletí)", kategorieId: "kat-administrativa", dodavatelId: "dod-5", castka: 4500, mena: "CZK", mesic, druh: "pravidelny", pravidelnyId: "p-ucetni", rozpocitat: true, obdobiDo: lastDay(posunMesic(mesic, 2)) });
    if (o === -6 || o === -2) pridej({ nazev: "Kampaň Meta – servisy", kategorieId: "kat-marketing", dodavatelId: "dod-7", castka: o === -2 ? 3800 : 2200, mena: "CZK", mesic });
    if (o === -4) pridej({ nazev: "Licence nástroje pro tisk PDF", kategorieId: "kat-software", castka: 180, mena: "EUR", mesic });
    pridej({ nazev: "Poplatky za platby", kategorieId: "kat-platebni_poplatky", castka: 60 + ((o + 12) % 4) * 15, mena: "CZK", mesic, stav });
  }
  // Roční licence placená v USD: peněžně celá v měsíci úhrady, manažersky rozpočítaná po 1/12.
  const mLic = posunMesic(tento, -8);
  pridej({ nazev: "Apple Developer Program (rok)", kategorieId: "kat-software", dodavatelId: "dod-3", castka: 99, mena: "USD", mesic: mLic, druh: "pravidelny", pravidelnyId: "p-apple", rozpocitat: true, obdobiDo: lastDay(posunMesic(mLic, 11)) });
  const mDom = posunMesic(tento, -5);
  pridej({ nazev: "Domény appjobi.com/.cz (rok)", kategorieId: "kat-domeny", dodavatelId: "dod-6", castka: 890, mena: "CZK", mesic: mDom, druh: "pravidelny", pravidelnyId: "p-domena", rozpocitat: true, obdobiDo: lastDay(posunMesic(mDom, 11)) });

  // Peněžní × manažerský pohled musí dát minulý měsíc prokazatelně jiný výsledek:
  //  - roční licence zaplacená minulý měsíc: peněžně celá (≈ 7 300 Kč), manažersky 1/12;
  //  - doklad k úhradě za minulý měsíc: manažersky náklad, peněžně zatím nic (peníze neodešly).
  const mMin = posunMesic(tento, -1);
  pridej({ nazev: "Sentry Team (roční předplatné)", kategorieId: "kat-software", castka: 312, mena: "USD", mesic: mMin, rozpocitat: true, obdobiDo: lastDay(posunMesic(mMin, 11)), poznamka: "Ukázka: roční platba – peněžně celá v měsíci úhrady" });
  pridej({ nazev: "Mimořádná konzultace účetní", kategorieId: "kat-administrativa", dodavatelId: "dod-5", castka: 1800, mena: "CZK", mesic: mMin, stav: "k_uhrade", poznamka: "Ukázka: doklad přijatý, zatím nezaplacený" });

  // Provize: externí servis s částečně doloženým příjmem, interní servis zvlášť.
  const ext = platici.find((p) => !interni.has(p.serviceId) && p !== ztratovy && p !== vysokeSms);
  const intS = d.platby.find((p) => interni.has(p.serviceId));
  const vyu: Vyuctovani[] = [], pri: ProvizePrijem[] = [], pol: PolozkaProvize[] = [];
  let vid = 1;
  for (let o = -6; o <= -1; o++) {
    const m = posunMesic(tento, o);
    if (ext) { const c = 380 + (o + 6) * 55; vyu.push({ id: vid, serviceId: ext.serviceId, oznaceni: nazevM(m), soucetProvize: c, createdAt: `${lastDay(m)}T18:00:00Z`, vyplacenoAt: o < -1 ? `${posunMesic(m, 1)}-08T10:00:00Z` : null }); pol.push({ serviceId: ext.serviceId, provize: c, vyuctovaniId: vid, vyrazeno: false, zapsanoAt: `${m}-15T10:00:00Z` }); if (o < -2) pri.push({ id: `pp-${vid}`, vyuctovaniId: vid, prijato: `${posunMesic(m, 1)}-08`, castka: c, zdroj: o === -4 ? "faktura" : "ucet", fakturaId: o === -4 ? "demo-f" : null, zruseno: false, poznamka: null }); else if (o === -2) pri.push({ id: `pp-${vid}`, vyuctovaniId: vid, prijato: `${posunMesic(m, 1)}-08`, castka: Math.round(c / 2), zdroj: "ucet", fakturaId: null, zruseno: false, poznamka: "Část" }); vid++; }
    if (intS) { const c = 5200 + (o + 6) * 310; vyu.push({ id: vid, serviceId: intS.serviceId, oznaceni: nazevM(m), soucetProvize: c, createdAt: `${lastDay(m)}T18:00:00Z`, vyplacenoAt: `${posunMesic(m, 1)}-02T10:00:00Z` }); pol.push({ serviceId: intS.serviceId, provize: c, vyuctovaniId: vid, vyrazeno: false, zapsanoAt: `${m}-15T10:00:00Z` }); vid++; }
  }
  if (ext) pol.push({ serviceId: ext.serviceId, provize: 210, vyuctovaniId: null, vyrazeno: false, zapsanoAt: dnes.toISOString() });

  // Historie cen: začátek před 10 měsíci, mezitím noví zákazníci, upgrade, snížení a odchody.
  const zac = `${posunMesic(tento, -10)}-01T09:00:00Z`;
  const ceny: CenaSnimek[] = [];
  platici.forEach((p, k) => {
    const rez = interni.has(p.serviceId) ? "interni" : "standard";
    const novy = k % 5 === 2 ? posunMesic(tento, -(1 + (k % 9))) : null;
    const zmena = k % 7 === 1 ? posunMesic(tento, -(1 + (k % 6))) : null;
    if (!novy) ceny.push({ serviceId: p.serviceId, platneOd: zac, zdroj: "zavedeni", cenaMesicne: zmena ? Math.max(590, p.cenaMesicne - 900) : p.cenaMesicne, aktivni: true, rezim: rez, zrusenoK: null });
    else ceny.push({ serviceId: p.serviceId, platneOd: `${novy}-11T10:00:00Z`, zdroj: "novy", cenaMesicne: p.cenaMesicne, aktivni: true, rezim: rez, zrusenoK: null });
    if (zmena && !novy) ceny.push({ serviceId: p.serviceId, platneOd: `${zmena}-14T10:00:00Z`, zdroj: "zmena", cenaMesicne: p.cenaMesicne, aktivni: true, rezim: rez, zrusenoK: null });
  });
  for (let k = 0; k < 4; k++) {
    const m = posunMesic(tento, -(2 + k * 2));
    const sid = `demo-odesly-${k}`;
    ceny.push({ serviceId: sid, platneOd: zac, zdroj: "zavedeni", cenaMesicne: [590, 1490, 990, 590][k], aktivni: true, rezim: "standard", zrusenoK: null });
    ceny.push({ serviceId: sid, platneOd: `${m}-20T10:00:00Z`, zdroj: "zmena", cenaMesicne: [590, 1490, 990, 590][k], aktivni: true, rezim: "standard", zrusenoK: lastDay(m) });
  }
  const slozeni: SlozeniPredplatneho[] = d.platby.map((p, k) => {
    // Tarif podle ceny (ukázkové ceny 490/990 = Starter se slevou / s doplňkem, 1490 Business, 2490 Enterprise).
    const tarif = p.cenaMesicne >= 2490 ? "enterprise" : p.cenaMesicne >= 1490 ? "business" : "starter";
    return { serviceId: p.serviceId, cenaMesicne: p.cenaMesicne, tarif, rocne: k % 6 === 0, pobocky: tarif !== "starter" && k % 4 === 0 ? 1 : 0, sms: 0, doplnky: [], zdarma: [], rezim: interni.has(p.serviceId) ? "interni" : "standard", aktivni: p.aktivni };
  });
  const jed: JednorazovaPolozka[] = platici.filter((_, k) => k % 9 === 4).map((p, k) => ({ serviceId: p.serviceId, castka: [1500, 2900, 800][k % 3], vystaveno: `${posunMesic(tento, -(k % 5))}-10`, druh: "jednorazova" }));
  const sazby: Sazba[] = [
    { klic: "sms_odchozi_segment", platnostOd: "2026-01-01", cena: 0.0712, mena: "USD", kurzCzk: 23.4, zdroj: "Twilio ceník CZ (ukázka)" },
    { klic: "sms_prichozi_segment", platnostOd: "2026-01-01", cena: 0.0079, mena: "USD", kurzCzk: 23.4, zdroj: "Twilio ceník (ukázka)" },
    { klic: "telefonni_cislo_mesic", platnostOd: "2026-01-01", cena: 1.15, mena: "USD", kurzCzk: 23.4, zdroj: "Twilio (ukázka)" },
    { klic: "uloziste_gb_mesic", platnostOd: "2026-01-01", cena: 0.021, mena: "USD", kurzCzk: 23.4, zdroj: "Supabase Storage (ukázka)" },
  ];
  return { kategorie: kat, dodavatele: dod, pravidelne: prav, naklady: nakl, sazby, vyuctovani: vyu, prijmyProvizi: pri, polozkyProvizi: pol, ceny, slozeni, jednorazove: jed, nenasazeno: [] };
}

export function demoSpotreba(d: AdminData, o: Obdobi): Spotreba[] {
  const mesicu = Math.max(1, (Number(o.do.slice(0, 4)) - Number(o.od.slice(0, 4))) * 12 + Number(o.do.slice(5)) - Number(o.od.slice(5)) + 1);
  const platici = d.platby.filter((p) => p.aktivni && p.cenaMesicne > 0);
  const interni = new Set((d.fakturace ?? []).filter((f) => f.rezim === "interni" || f.rezim === "testovaci").map((f) => f.serviceId));
  const ztratovy = platici.find((p) => !interni.has(p.serviceId) && p.cenaMesicne <= 990) ?? platici[0];
  const vysoke = platici.find((p) => !interni.has(p.serviceId) && p !== ztratovy && p.cenaMesicne >= 1490) ?? platici[1];
  return d.platby.map((p, k) => {
    const zaklad = p === vysoke ? 1150 : p.aktivni ? 8 + ((k * 53) % 60) : (k * 7) % 6;
    return { serviceId: p.serviceId, smsOdchoziSegmenty: zaklad * mesicu, smsOdchoziBezRezervace: p === vysoke ? 40 * mesicu : 0, smsPrichoziZprav: Math.round(zaklad * 0.3) * mesicu, smsPrichoziSegmenty: Math.round(zaklad * 0.32) * mesicu, telefonnichCisel: p.aktivni && k % 3 === 0 ? 1 : 0, ulozisteBajtu: (0.2 + ((k * 31) % 40) / 10) * 1024 ** 3, zakazek: (p.aktivni ? 30 + ((k * 17) % 140) : 3) * mesicu };
  });
}

function lastDay(m: string): string { const [r, mm] = m.split("-").map(Number); return `${m}-${String(new Date(r, mm, 0).getDate()).padStart(2, "0")}`; }
function nazevM(m: string): string { const [r, mm] = m.split("-"); return `${Number(mm)}/${r}`; }
