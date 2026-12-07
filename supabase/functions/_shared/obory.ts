/**
 * Oborové šablony Jobi a vlastní pole zařízení (E1 + E2,
 * docs/ONBOARDING_A_OBOROVE_SABLONY.md, oddíly 7, 8 a 10).
 *
 * Jeden soubor pro edge funkce (service-create, později sablona-oboru) i pro
 * klienta (výběr oboru, příjem, detail, tisk, portál). Bez závislostí na
 * Deno nebo Reactu, testuje ho vitest (src/lib/obory.test.ts).
 *
 * Zásady:
 *  - Šablona jen PŘEDNASTAVÍ, nic neomezí a vše jde v Nastavení změnit.
 *  - Žádné ceny. Typy úkonů jsou jen našeptávač.
 *  - Obory jde kombinovat: sjednocení podle klíče/id/normalizovaného textu,
 *    první výskyt vyhrává, pořadí podle pořadí vybraných oborů.
 *  - Plán změn (`naplanujZmeny`) jen PŘIDÁVÁ. Existující stav, typ zařízení,
 *    pole, kontrolu ani položku seznamu nikdy nepřepíše ani nesmaže.
 *  - Pole se nemažou, jen archivují. Hodnota na zakázce si nese název,
 *    typ a jednotku z doby zápisu, takže přejmenování ani archivace
 *    nepoškodí historii a staré doklady.
 *  - Citlivá pole (hesla, kódy, interní poznámky) jsou ve výchozím stavu
 *    jen interní: ne do portálu, na zakázkový list, protokol ani hledání.
 */

// ── Typy ────────────────────────────────────────────────────────────────

export type OborKlic = "elektronika" | "spotrebice" | "kola" | "naradi" | "hodinky" | "ostatni" | "vlastni";

export const OBORY_PORADI: OborKlic[] = ["elektronika", "spotrebice", "kola", "naradi", "hodinky", "ostatni", "vlastni"];

export type TypPole = "text" | "cislo" | "datum" | "vyber" | "ano_ne";

export type ViditelnostPole = {
  /** Zákaznický portál (odkaz v SMS). */
  portal: boolean;
  /** Zakázkový list (příjemka). */
  zakazkovyList: boolean;
  /** Diagnostický / předávací protokol. */
  protokol: boolean;
};

export type PoleZarizeni = {
  /** Stabilní klíč hodnoty v tickets.device_fields. Nikdy se nemění. */
  id: string;
  nazev: string;
  typ: TypPole;
  /** Jednotka za hodnotou („Wh“, „g“, „mth“). */
  jednotka?: string;
  /** Možnosti pro typ „vyber“. */
  moznosti?: string[];
  /** Povinné při příjmu – vždy jde odškrtnout „zákazník neví“. */
  povinne?: boolean;
  /** Citlivé: jen interně, nikdy do portálu, dokladů ani hledání. */
  citlive?: boolean;
  viditelnost: ViditelnostPole;
  /** Jednoduché podmíněné zobrazení: pole se ukáže, když jiné pole má danou hodnotu. */
  kdyz?: { pole: string; je: string };
  /** Archivované pole se při příjmu nenabízí, hodnoty na starých zakázkách zůstávají. */
  archivovano?: boolean;
};

export type TypZarizeni = {
  id: string;
  nazev: string;
  archivovano?: boolean;
  /** Odkud typ přišel (šablona oboru) – pro podporu a pozdější doplnění. */
  zdroj?: { obor: OborKlic; verze: number };
  /** Popisek sériového čísla („Číslo rámu“, „Výrobní číslo“). */
  serioveCislo?: string;
  /** Skrýt při příjmu IMEI a kontrolu IMEI (typy mimo telefony). */
  skrytImei?: boolean;
  /** Skrýt pole Heslo / kód zařízení. */
  skrytHeslo?: boolean;
  /** Placeholder „Požadovaná oprava“ a „Stav zařízení“ pro tenhle typ. */
  napovedaOprava?: string;
  napovedaStav?: string;
  pole: PoleZarizeni[];
  stavPriPrijmu?: string[];
  prislusenstvi?: string[];
  /** Výchozí kontrola po opravě (id z config.kontrolniSeznamy). */
  kontrolaId?: string;
  /** Osnova diagnostiky – předvyplní prázdný diagnostický text. */
  diagnostikaOsnova?: string;
};

export type StavSablony = { key: string; label: string; bg: string; fg: string; isFinal: boolean };

/** Stejný tvar jako src/lib/kontrolniSeznamy.ts (config.kontrolniSeznamy). */
export type KontrolaSablony = { id: string; nazev: string; klicovaSlova: string[]; polozky: string[] };

export type SablonaOboru = {
  obor: OborKlic;
  nazev: string;
  popis: string;
  verze: number;
  stavy: StavSablony[];
  typyZarizeni: TypZarizeni[];
  typyUkonu: string[];
  kontroly: KontrolaSablony[];
  kategorieDilu: string[];
};

/** Hodnota vlastního pole na zakázce (tickets.device_fields[poleId]). */
export type HodnotaPole = {
  /** Hodnota: text, číslo, datum RRRR-MM-DD, ano/ne. */
  v: string | number | boolean | null;
  /** Název, typ a jednotka pole v době zápisu – historie nezávislá na nastavení. */
  n: string;
  t: TypPole;
  j?: string;
  /** Zákazník údaj nezná – splní povinné pole bez hodnoty. */
  neznamo?: boolean;
};

export type HodnotyPoli = Record<string, HodnotaPole>;

// ── Pomůcky ─────────────────────────────────────────────────────────────

const VIDET_VSUDE: ViditelnostPole = { portal: false, zakazkovyList: true, protokol: true };
const JEN_INTERNE: ViditelnostPole = { portal: false, zakazkovyList: false, protokol: false };

function pole(id: string, nazev: string, typ: TypPole, extra: Partial<PoleZarizeni> = {}): PoleZarizeni {
  const citlive = extra.citlive === true;
  return { id, nazev, typ, viditelnost: citlive ? { ...JEN_INTERNE } : { ...VIDET_VSUDE }, ...extra };
}

/** Text pro porovnání bez diakritiky, velikosti písmen a okrajových mezer. */
export function normalizujText(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}

function sjednotTexty(...seznamy: Array<string[] | undefined>): string[] {
  const vysledek: string[] = [];
  const videno = new Set<string>();
  for (const seznam of seznamy) {
    for (const t of seznam ?? []) {
      if (typeof t !== "string" || !t.trim()) continue;
      const k = normalizujText(t);
      if (videno.has(k)) continue;
      videno.add(k);
      vysledek.push(t.trim());
    }
  }
  return vysledek;
}

// ── Obsah šablon ────────────────────────────────────────────────────────
// Bez cen a bez značek. Povinná pole konzervativně: zákazník je často nezná.

const S = (key: string, label: string, bg: string, isFinal = false): StavSablony => ({ key, label, bg, fg: "#ffffff", isFinal });

const STAVY_ZAKLAD: StavSablony[] = [
  S("received", "Přijato", "#3b82f6"),
  S("diagnosis", "Diagnostika", "#8b5cf6"),
  S("waiting_approval", "Čeká na schválení", "#eab308"),
  S("waiting_part", "Čeká na díl", "#f97316"),
  S("repair", "V opravě", "#f59e0b"),
  S("ready", "Připraveno k vyzvednutí", "#06b6d4"),
  S("completed", "Vydáno", "#059669", true),
  S("cancelled", "Zrušeno", "#6b7280", true),
];
const STAV_TESTOVANI = S("testing", "Testování", "#10b981");
const STAV_VYROBCE = S("manufacturer", "Řeší výrobce", "#a855f7");
const STAV_VYJEZD = S("waiting_visit", "Objednán výjezd", "#0ea5e9");

/** Stavy v pořadí: základ, oborové vložené před „V opravě“. */
function stavy(...navic: StavSablony[]): StavSablony[] {
  const i = STAVY_ZAKLAD.findIndex((s) => s.key === "repair");
  return [...STAVY_ZAKLAD.slice(0, i), ...navic, ...STAVY_ZAKLAD.slice(i)];
}

/** Výchozí kontroly po opravě, které servis vidí bez vlastního nastavení (src/lib/kontrolniSeznamy.ts). */
export const VYCHOZI_KONTROLY: KontrolaSablony[] = [
  {
    id: "telefon",
    nazev: "Telefon a tablet",
    klicovaSlova: ["iphone", "ipad", "samsung", "xiaomi", "huawei", "pixel", "telefon", "mobil", "tablet", "galaxy", "redmi", "honor", "oneplus", "motorola", "nokia"],
    polozky: [
      "Displej a dotyk po celé ploše",
      "Přední i zadní kamera, blesk",
      "Mikrofon, reproduktor a sluchátko",
      "Nabíjení a přenos dat konektorem",
      "Tlačítka a vibrace",
      "Wi-Fi, Bluetooth a mobilní síť",
      "Face ID / Touch ID",
      "Šrouby, těsnění a lícování krytu",
    ],
  },
  {
    id: "pocitac",
    nazev: "Notebook a počítač",
    klicovaSlova: ["notebook", "laptop", "macbook", "lenovo", "thinkpad", "dell", "hp", "asus", "acer", "pc", "počítač", "imac", "mac mini"],
    polozky: [
      "Start systému a přihlášení",
      "Klávesnice a touchpad",
      "Displej bez vad, jas a barvy",
      "Porty USB, HDMI, čtečka",
      "Wi-Fi a Bluetooth",
      "Baterie a nabíjení",
      "Zvuk a mikrofon, kamera",
      "Teploty a ventilátor pod zátěží",
    ],
  },
  {
    id: "obecne",
    nazev: "Obecná kontrola",
    klicovaSlova: [],
    polozky: [
      "Závada z příjmu odstraněna",
      "Základní funkce zařízení",
      "Vizuální kontrola, čištění",
      "Příslušenství vráceno se zařízením",
    ],
  },
];

const KONTROLA_OBECNA = VYCHOZI_KONTROLY.find((k) => k.id === "obecne")!;

export const SABLONY: Record<Exclude<OborKlic, "vlastni">, SablonaOboru> = {
  elektronika: {
    obor: "elektronika",
    nazev: "Elektronika a IT",
    popis: "Telefony, tablety, počítače, konzole",
    verze: 1,
    stavy: stavy(STAV_TESTOVANI),
    typyZarizeni: [
      {
        id: "telefon", nazev: "Telefon", serioveCislo: "IMEI / SN",
        napovedaOprava: "Výměna displeje, výměna baterie, diagnostika", napovedaStav: "Prasklý displej, oděrky",
        pole: [], kontrolaId: "telefon",
        stavPriPrijmu: ["Prasklý displej", "Škrábance na displeji", "Prasklé zadní sklo", "Odřený rám", "Stopy kapaliny", "Nezapíná se"],
        prislusenstvi: ["Nabíječka", "Kabel", "Pouzdro", "SIM karta", "Paměťová karta", "Krabice"],
        diagnostikaOsnova: "Napájení a baterie:\nDisplej a dotyk:\nKamery:\nAudio:\nKonektory:\nSítě (Wi-Fi, BT, mobilní):\nBiometrie:\nStopy kapaliny:",
      },
      {
        id: "tablet", nazev: "Tablet", serioveCislo: "IMEI / SN",
        napovedaOprava: "Výměna displeje, výměna baterie", napovedaStav: "Prasklý displej, oděrky",
        pole: [], kontrolaId: "telefon",
        stavPriPrijmu: ["Prasklý displej", "Ohnuté tělo", "Stopy kapaliny", "Nezapíná se"],
        prislusenstvi: ["Nabíječka", "Kabel", "Pouzdro", "Stylus"],
      },
      {
        id: "pocitac", nazev: "Notebook / PC", serioveCislo: "Sériové číslo", skrytImei: true,
        napovedaOprava: "Čištění, výměna disku, instalace systému", napovedaStav: "Oděrky víka, chybí klávesa",
        pole: [pole("zaloha_dat", "Zálohovat data", "ano_ne")],
        kontrolaId: "pocitac",
        stavPriPrijmu: ["Prasklý displej", "Oděrky víka", "Chybí klávesa", "Stopy kapaliny", "Nezapíná se"],
        prislusenstvi: ["Nabíječka", "Brašna", "Myš"],
      },
      {
        id: "konzole", nazev: "Herní konzole", serioveCislo: "Sériové číslo", skrytImei: true, skrytHeslo: true,
        pole: [], kontrolaId: "obecne", prislusenstvi: ["Ovladač", "Napájecí kabel", "HDMI kabel"],
      },
    ],
    typyUkonu: ["Diagnostika", "Výměna displeje", "Výměna baterie", "Výměna nabíjecího konektoru", "Čištění po kontaktu s kapalinou", "Záloha a přenos dat", "Instalace systému", "Čištění a výměna teplovodivé pasty"],
    kontroly: [], // dnešní výchozí Telefon a tablet, Notebook a počítač, Obecná (src/lib/kontrolniSeznamy.ts)
    kategorieDilu: ["Displeje", "Baterie", "Konektory a flexy", "Kryty a skla", "Kamery", "Ostatní"],
  },

  spotrebice: {
    obor: "spotrebice",
    nazev: "Domácí spotřebiče",
    popis: "Pračky, myčky, lednice, kávovary, malé spotřebiče",
    verze: 1,
    stavy: stavy(STAV_VYJEZD, STAV_VYROBCE),
    typyZarizeni: [
      {
        id: "velky_spotrebic", nazev: "Velký spotřebič", serioveCislo: "Výrobní číslo (SN)", skrytImei: true, skrytHeslo: true,
        napovedaOprava: "Neodčerpává vodu, netopí, hlučné odstřeďování", napovedaStav: "Promáčklý plášť, poškrábaný",
        pole: [
          pole("druh", "Druh", "vyber", { moznosti: ["Pračka", "Sušička", "Myčka", "Lednice", "Trouba / sporák", "Jiný"] }),
          pole("typove_cislo", "Typové / produktové číslo (PNC, E-Nr)", "text"),
          pole("chybovy_kod", "Chybový kód", "text"),
          pole("prodejce", "Prodejce", "text"),
          pole("adresa_instalace", "Adresa instalace", "text", { viditelnost: { portal: false, zakazkovyList: true, protokol: false } }),
        ],
        kontrolaId: "velky_spotrebic",
        stavPriPrijmu: ["Promáčklý plášť", "Poškrábaný", "Chybí díly", "Zápach", "Nekompletní"],
        prislusenstvi: ["Přívodní kabel", "Hadice", "Dálkový ovladač"],
        diagnostikaOsnova: "Chybový kód:\nNapájení:\nOhřev:\nVoda (napouštění, vypouštění, těsnost):\nMotor a mechanika:\nElektronika:",
      },
      {
        id: "kavovar", nazev: "Kávovar", serioveCislo: "Výrobní číslo (SN)", skrytImei: true, skrytHeslo: true,
        napovedaOprava: "Neteče káva, netěsní, odvápnění", napovedaStav: "Vodní kámen, poškrábaný",
        pole: [
          pole("pocet_vydeju", "Počet výdejů", "cislo"),
          pole("chybovy_kod", "Chybový kód", "text"),
        ],
        kontrolaId: "kavovar",
        stavPriPrijmu: ["Vodní kámen", "Poškrábaný", "Chybí díly", "Netěsní"],
        prislusenstvi: ["Nádržka na vodu", "Odkapávací miska", "Tryska / napěňovač", "Přívodní kabel"],
      },
      {
        id: "maly_spotrebic", nazev: "Malý spotřebič", serioveCislo: "Výrobní číslo (SN)", skrytImei: true, skrytHeslo: true,
        pole: [], kontrolaId: "obecne", prislusenstvi: ["Přívodní kabel", "Nástavce"],
      },
    ],
    typyUkonu: ["Diagnostika v dílně", "Výjezd a diagnostika", "Výměna čerpadla", "Výměna ložisek", "Výměna topného tělesa", "Výměna těsnění", "Výměna elektroniky", "Odvápnění a servis kávovaru", "Čištění"],
    kontroly: [
      { id: "velky_spotrebic", nazev: "Velký spotřebič", klicovaSlova: ["pračka", "pracka", "myčka", "mycka", "sušička", "susicka", "lednice", "trouba"], polozky: ["Těsnost", "Ohřev", "Napouštění a vypouštění", "Odstřeďování a hlučnost", "Chybový kód smazán", "Test elektrické bezpečnosti"] },
      { id: "kavovar", nazev: "Kávovar", klicovaSlova: ["kávovar", "kavovar", "espresso"], polozky: ["Tlak a průtok", "Teplota", "Mlýnek", "Napěňovač", "Těsnost"] },
    ],
    kategorieDilu: ["Čerpadla", "Ložiska a těsnění", "Topná tělesa", "Elektronika", "Filtry", "Ostatní"],
  },

  kola: {
    obor: "kola",
    nazev: "Kola a elektromobilita",
    popis: "Jízdní kola, elektrokola, koloběžky",
    verze: 1,
    stavy: stavy(),
    typyZarizeni: [
      {
        id: "kolo", nazev: "Kolo", serioveCislo: "Číslo rámu", skrytImei: true, skrytHeslo: true,
        napovedaOprava: "Servisní prohlídka, seřízení brzd a řazení", napovedaStav: "Odřený rám, natažený řetěz",
        pole: [
          pole("typ_kola", "Typ kola", "vyber", { moznosti: ["Silniční", "Horské", "Gravel", "Trekingové", "Městské", "Dětské"] }),
          pole("velikost_ramu", "Velikost rámu", "text"),
          pole("velikost_kol", "Velikost kol", "text"),
          pole("brzdy", "Brzdy", "vyber", { moznosti: ["Ráfkové", "Kotoučové mechanické", "Kotoučové hydraulické"] }),
        ],
        kontrolaId: "kolo",
        stavPriPrijmu: ["Odřený rám", "Prasklý plášť", "Ohnutá patka", "Natažený řetěz", "Poškozený lak", "Nefunkční světlo"],
        prislusenstvi: ["Světla", "Cyklocomputer", "Nosič", "Blatníky", "Stojánek", "Zámek", "Brašna"],
        diagnostikaOsnova: "Brzdy:\nŘazení:\nPohon a řetěz (natažení):\nKola a ložiska:\nVidlice a odpružení:\nRám:",
      },
      {
        id: "elektrokolo", nazev: "Elektrokolo", serioveCislo: "Číslo rámu", skrytImei: true, skrytHeslo: true,
        napovedaOprava: "Servisní prohlídka, diagnostika motoru a baterie", napovedaStav: "Odřený rám, poškozený kabel",
        pole: [
          pole("typ_kola", "Typ kola", "vyber", { moznosti: ["Horské", "Trekingové", "Městské", "Gravel", "Nákladní"] }),
          pole("velikost_ramu", "Velikost rámu", "text"),
          pole("motor", "Motor", "text"),
          pole("sn_baterie", "SN baterie", "text"),
          pole("kapacita_baterie", "Kapacita baterie", "cislo", { jednotka: "Wh" }),
          pole("najeto", "Najeto", "cislo", { jednotka: "km" }),
        ],
        kontrolaId: "elektrokolo",
        stavPriPrijmu: ["Odřený rám", "Prasklý plášť", "Poškozený kabel", "Natažený řetěz", "Nefunkční displej"],
        prislusenstvi: ["Baterie", "Nabíječka", "Klíček od baterie", "Světla", "Zámek", "Brašna"],
        diagnostikaOsnova: "Brzdy:\nŘazení:\nPohon a řetěz (natažení):\nKola a ložiska:\nMotor:\nBaterie a nabíjení:\nDisplej a ovládání:\nFirmware:",
      },
      {
        id: "kolobezka", nazev: "Koloběžka / e-koloběžka", serioveCislo: "Sériové číslo", skrytImei: true, skrytHeslo: true,
        pole: [
          pole("elektricka", "Elektrická", "ano_ne"),
          pole("sn_baterie", "SN baterie", "text", { kdyz: { pole: "elektricka", je: "ano" } }),
          pole("najeto", "Najeto", "cislo", { jednotka: "km", kdyz: { pole: "elektricka", je: "ano" } }),
        ],
        kontrolaId: "obecne",
        prislusenstvi: ["Nabíječka", "Zámek"],
      },
    ],
    typyUkonu: ["Základní servis", "Rozšířený servis", "Kompletní servis", "Seřízení řazení", "Seřízení brzd", "Odvzdušnění hydraulických brzd", "Výměna řetězu", "Výměna kazety a převodníků", "Výměna pláště nebo duše", "Centrování kola", "Servis vidlice", "Servis tlumiče", "Diagnostika elektrokola", "Aktualizace firmwaru"],
    kontroly: [
      { id: "kolo", nazev: "Kolo", klicovaSlova: ["kolo", "bike"], polozky: ["Brzdy", "Řazení", "Utažení kritických šroubů (představec, řídítka, sedlovka, osy)", "Kola a ložiska", "Tlak v pláštích", "Světla", "Zkušební jízda"] },
      { id: "elektrokolo", nazev: "Elektrokolo", klicovaSlova: ["elektrokolo", "ebike", "e-bike"], polozky: ["Brzdy", "Řazení", "Utažení kritických šroubů", "Kola a ložiska", "Tlak v pláštích", "Motor a asistence", "Baterie a nabíjení", "Displej a ovládání", "Světla", "Zkušební jízda"] },
    ],
    kategorieDilu: ["Pláště a duše", "Řetězy a pohon", "Brzdy a destičky", "Lanka a bowdeny", "Ložiska", "Elektro", "Ostatní"],
  },

  naradi: {
    obor: "naradi",
    nazev: "Nářadí a zahradní technika",
    popis: "Sekačky, pily, křovinořezy, elektrické nářadí",
    verze: 1,
    stavy: stavy(STAV_VYROBCE),
    typyZarizeni: [
      {
        id: "zahradni_technika", nazev: "Zahradní technika", serioveCislo: "Výrobní číslo (SN)", skrytImei: true, skrytHeslo: true,
        napovedaOprava: "Předsezónní servis, nestartuje, broušení nože", napovedaStav: "Chybí kryt, poškozený nůž",
        pole: [
          pole("druh", "Druh", "vyber", { moznosti: ["Sekačka", "Zahradní traktor", "Křovinořez", "Plotostřih", "Fukar", "Jiný"] }),
          pole("pohon", "Pohon", "vyber", { moznosti: ["Benzín", "Akumulátor", "Síť"] }),
          pole("motohodiny", "Motohodiny", "cislo", { jednotka: "mth", kdyz: { pole: "pohon", je: "Benzín" } }),
        ],
        kontrolaId: "stroj",
        stavPriPrijmu: ["Chybí kryt", "Poškozený nůž", "Únik oleje", "Nestartuje", "Prasklý plast"],
        prislusenstvi: ["Koš", "Akumulátor", "Nabíječka", "Klíč"],
        diagnostikaOsnova: "Start a zapalování:\nPalivo a karburátor:\nMazání:\nŘezné ústrojí:\nBezpečnostní prvky:\nElektro a akumulátor:",
      },
      {
        id: "motorova_pila", nazev: "Motorová pila", serioveCislo: "Výrobní číslo (SN)", skrytImei: true, skrytHeslo: true,
        napovedaOprava: "Broušení řetězu, nestartuje, seřízení karburátoru", napovedaStav: "Tupý řetěz, únik oleje",
        pole: [
          pole("pohon", "Pohon", "vyber", { moznosti: ["Benzín", "Akumulátor", "Síť"] }),
          pole("delka_listy", "Délka lišty", "cislo", { jednotka: "cm" }),
          pole("motohodiny", "Motohodiny", "cislo", { jednotka: "mth", kdyz: { pole: "pohon", je: "Benzín" } }),
        ],
        kontrolaId: "stroj",
        stavPriPrijmu: ["Tupý řetěz", "Únik oleje", "Nestartuje", "Prasklý kryt"],
        prislusenstvi: ["Lišta a řetěz", "Kryt lišty", "Akumulátor", "Nabíječka", "Kufr"],
        diagnostikaOsnova: "Start a zapalování:\nPalivo a karburátor:\nMazání řetězu:\nŘezné ústrojí:\nBrzda řetězu a bezpečnostní prvky:",
      },
      {
        id: "elektricke_naradi", nazev: "Elektrické nářadí", serioveCislo: "Výrobní číslo (SN)", skrytImei: true, skrytHeslo: true,
        napovedaOprava: "Nejde zapnout, výměna uhlíků, jiskří", napovedaStav: "Prasklý plast, poškozený kabel",
        pole: [
          pole("pohon", "Pohon", "vyber", { moznosti: ["Akumulátor", "Síť"] }),
          pole("platforma", "Bateriová platforma", "text", { kdyz: { pole: "pohon", je: "Akumulátor" } }),
        ],
        kontrolaId: "naradi",
        stavPriPrijmu: ["Prasklý plast", "Poškozený kabel", "Jiskří", "Nejde zapnout"],
        prislusenstvi: ["Akumulátor", "Nabíječka", "Kufr", "Nástavce"],
      },
    ],
    typyUkonu: ["Předsezónní servis", "Výměna oleje", "Výměna svíčky", "Výměna vzduchového filtru", "Seřízení a čištění karburátoru", "Broušení nože", "Broušení řetězu", "Výměna řetězu nebo lišty", "Výměna uhlíků", "Výměna spínače", "Diagnostika akumulátoru", "Zazimování"],
    kontroly: [
      { id: "stroj", nazev: "Motorový stroj", klicovaSlova: ["sekačka", "sekacka", "pila", "křovinořez", "krovinorez", "traktor", "fukar", "plotostřih"], polozky: ["Start a chod", "Volnoběh", "Bezpečnostní prvky (brzda řetězu, páka, vypínač)", "Kryty", "Únik oleje a paliva", "Nože / řetěz"] },
      { id: "naradi", nazev: "Elektrické nářadí", klicovaSlova: ["vrtačka", "vrtacka", "bruska", "šroubovák", "sroubovak", "kladivo"], polozky: ["Chod a otáčky", "Spínač a pojistka", "Kryty", "Kabel / akumulátor", "Test elektrické bezpečnosti"] },
    ],
    kategorieDilu: ["Svíčky a filtry", "Řetězy a lišty", "Nože", "Oleje a maziva", "Uhlíky a spínače", "Akumulátory", "Ostatní"],
  },

  hodinky: {
    obor: "hodinky",
    nazev: "Hodinky a šperky",
    popis: "Hodinky, šperky, hodiny",
    verze: 1,
    stavy: stavy(S("manufacturer", "Odesláno do servisu značky", "#a855f7")),
    typyZarizeni: [
      {
        id: "hodinky", nazev: "Hodinky", serioveCislo: "Reference / SN", skrytImei: true, skrytHeslo: true,
        napovedaOprava: "Výměna baterie, zkouška vodotěsnosti, revize", napovedaStav: "Škrábance na sklíčku, stojí",
        pole: [
          pole("strojek", "Strojek", "vyber", { moznosti: ["Quartz", "Automatický", "Manuální"] }),
          pole("kalibr", "Kalibr", "text"),
          pole("material_pouzdra", "Materiál pouzdra", "text"),
          pole("vodotesnost", "Vodotěsnost", "text"),
          pole("hodnota", "Deklarovaná hodnota", "cislo", { jednotka: "Kč", viditelnost: { portal: false, zakazkovyList: true, protokol: false } }),
        ],
        kontrolaId: "hodinky",
        stavPriPrijmu: ["Škrábance", "Prasklé sklíčko", "Stojí", "Zamlžené", "Poškozený řemínek"],
        prislusenstvi: ["Řemínek / náramek", "Náhradní články", "Krabička", "Záruční list"],
      },
      {
        id: "sperk", nazev: "Šperk", serioveCislo: "Označení", skrytImei: true, skrytHeslo: true,
        napovedaOprava: "Čištění, změna velikosti, zasazení kamene", napovedaStav: "Uvolněný kámen, ohnutý",
        pole: [
          pole("druh", "Druh", "vyber", { moznosti: ["Prsten", "Řetízek", "Náušnice", "Náramek", "Přívěsek", "Jiný"] }),
          pole("material", "Materiál", "text"),
          pole("ryzost", "Ryzost", "text"),
          pole("hmotnost", "Hmotnost", "cislo", { jednotka: "g" }),
          pole("kameny", "Kameny", "text"),
          pole("velikost", "Velikost", "text"),
          pole("hodnota", "Deklarovaná hodnota", "cislo", { jednotka: "Kč", viditelnost: { portal: false, zakazkovyList: true, protokol: false } }),
        ],
        kontrolaId: "sperk",
        stavPriPrijmu: ["Škrábance", "Chybí kámen", "Uvolněný kámen", "Ohnutý", "Přetržený"],
        prislusenstvi: ["Krabička", "Certifikát"],
      },
      {
        id: "hodiny", nazev: "Hodiny", serioveCislo: "Označení", skrytImei: true, skrytHeslo: true,
        pole: [pole("strojek", "Strojek", "vyber", { moznosti: ["Quartz", "Mechanický"] })],
        kontrolaId: "obecne", prislusenstvi: ["Kyvadlo", "Klíček", "Závaží"],
      },
    ],
    typyUkonu: ["Výměna baterie", "Výměna baterie a těsnění se zkouškou vodotěsnosti", "Zkouška vodotěsnosti", "Výměna řemínku", "Zkrácení náramku", "Revize strojku", "Leštění", "Výměna sklíčka", "Čištění šperku", "Změna velikosti prstenu", "Pájení řetízku", "Zasazení kamene", "Rytí", "Zakázková výroba"],
    kontroly: [
      { id: "hodinky", nazev: "Hodinky", klicovaSlova: ["hodinky"], polozky: ["Chod a přesnost", "Vodotěsnost", "Korunka a tlačítka", "Čistota"] },
      { id: "sperk", nazev: "Šperk", klicovaSlova: ["prsten", "řetízek", "retizek", "náramek", "naramek", "náušnice"], polozky: ["Pevnost kamenů", "Spoje a zapínání", "Povrch", "Hmotnost po opravě"] },
    ],
    kategorieDilu: ["Baterie", "Těsnění", "Řemínky a náramky", "Sklíčka", "Drahé kovy", "Ostatní"],
  },

  ostatni: {
    obor: "ostatni",
    nazev: "Něco jiného",
    popis: "Univerzální nastavení pro jakýkoli servis",
    verze: 1,
    stavy: stavy(),
    typyZarizeni: [
      { id: "zarizeni", nazev: "Zařízení", serioveCislo: "Sériové číslo", skrytImei: true, pole: [], kontrolaId: "obecne" },
    ],
    typyUkonu: ["Diagnostika", "Oprava", "Servis", "Čištění"],
    kontroly: [],
    kategorieDilu: ["Spotřební materiál", "Ostatní"],
  },
};

/** Popisy pro výběr oboru (FirstServiceSetup). „vlastni“ nemá šablonu. */
export const VOLBY_OBORU: Array<{ obor: OborKlic; nazev: string; popis: string }> = [
  ...(["elektronika", "spotrebice", "kola", "naradi", "hodinky", "ostatni"] as const).map((o) => ({ obor: o, nazev: SABLONY[o].nazev, popis: SABLONY[o].popis })),
  { obor: "vlastni", nazev: "Vlastní nastavení", popis: "Bez přednastavení, nastavíte si sami" },
];

export function jeOborKlic(x: unknown): x is OborKlic {
  return typeof x === "string" && (OBORY_PORADI as string[]).includes(x);
}

/**
 * Platný výběr oborů: aspoň jeden, bez duplicit, v pořadí výběru.
 * „vlastni“ se nekombinuje – s jiným oborem nedává smysl a vyhrávají obory.
 */
export function normalizujVyberOboru(raw: unknown): OborKlic[] {
  const vstup = Array.isArray(raw) ? raw : typeof raw === "string" ? [raw] : [];
  const vysledek: OborKlic[] = [];
  for (const x of vstup) if (jeOborKlic(x) && !vysledek.includes(x)) vysledek.push(x);
  if (vysledek.length > 1) return vysledek.filter((o) => o !== "vlastni");
  return vysledek;
}

// ── Sloučení a plán změn ────────────────────────────────────────────────

/** Části šablony, které jde aplikovat samostatně (E3: výběr částí). */
export type CastSablony = "stavy" | "typyZarizeni" | "typyUkonu" | "kontroly" | "seznamyPrijmu";
export const VSECHNY_CASTI: CastSablony[] = ["stavy", "typyZarizeni", "typyUkonu", "kontroly", "seznamyPrijmu"];

export type SlozenaSablona = {
  obory: OborKlic[];
  stavy: StavSablony[];
  typyZarizeni: TypZarizeni[];
  typyUkonu: string[];
  kontroly: KontrolaSablony[];
  stavPriPrijmu: string[];
  prislusenstvi: string[];
};

/** Sloučí šablony vybraných oborů (první výskyt klíče/id/textu vyhrává). */
export function slozSablony(obory: OborKlic[], vychoziKontroly: KontrolaSablony[] = VYCHOZI_KONTROLY): SlozenaSablona {
  const sablony = normalizujVyberOboru(obory).filter((o): o is Exclude<OborKlic, "vlastni"> => o !== "vlastni").map((o) => SABLONY[o]);
  const stavy: StavSablony[] = [];
  const typy: TypZarizeni[] = [];
  const kontroly: KontrolaSablony[] = [];
  for (const s of sablony) {
    for (const st of s.stavy) if (!stavy.some((x) => x.key === st.key)) stavy.push({ ...st });
    for (const t of s.typyZarizeni) if (!typy.some((x) => x.id === t.id)) typy.push({ ...structuredClone(t), zdroj: { obor: s.obor, verze: s.verze } });
    // Elektronika a obecné stroje používají dnešní výchozí kontroly (telefon, počítač, obecná).
    const potrebne = [...s.kontroly, ...vychoziKontroly.filter((k) => s.typyZarizeni.some((t) => t.kontrolaId === k.id)), KONTROLA_OBECNA];
    for (const k of potrebne) if (!kontroly.some((x) => x.id === k.id)) kontroly.push(structuredClone(k));
  }
  // Koncové stavy na konec, ať je pořadí přirozené i po sloučení.
  stavy.sort((a, b) => Number(a.isFinal) - Number(b.isFinal));
  return {
    obory: sablony.map((s) => s.obor),
    stavy,
    typyZarizeni: typy,
    typyUkonu: sjednotTexty(...sablony.map((s) => s.typyUkonu)),
    kontroly,
    stavPriPrijmu: sjednotTexty(...sablony.flatMap((s) => s.typyZarizeni.map((t) => t.stavPriPrijmu))),
    prislusenstvi: sjednotTexty(...sablony.flatMap((s) => s.typyZarizeni.map((t) => t.prislusenstvi))),
  };
}

/** Co servis už má (jen to, co plán potřebuje vědět). */
export type StavServisu = {
  klicoveStavu: string[];
  config: Record<string, unknown> | null | undefined;
};

export type PlanZmen = {
  /** Stavy k vložení (service_statuses), s pořadím za stávajícími. */
  noveStavy: Array<StavSablony & { orderIndex: number }>;
  /** Klíče configu k zápisu – už sloučené se stávajícím obsahem (jen přidáno). */
  config: Record<string, unknown>;
  /** Kolik čeho přibude a co se přeskočilo (náhled pro E3). */
  souhrn: { stavy: number; typyZarizeni: number; pole: number; typyUkonu: number; kontroly: number; seznamy: number };
  preskoceno: string[];
};

function poleObjektu(x: unknown): Array<Record<string, unknown>> {
  return Array.isArray(x) ? (x.filter((v) => v && typeof v === "object") as Array<Record<string, unknown>>) : [];
}

/**
 * Plán přidání šablony k servisu. Jen přidává: existující stav (podle klíče),
 * typ zařízení a pole (podle id), kontrola (podle id) a položka seznamu
 * (podle normalizovaného textu) se přeskočí, i když se liší názvem.
 * `vychoziKontroly` = co servis dnes vidí bez vlastních kontrol (VYCHOZI_SABLONY).
 */
export function naplanujZmeny(
  servis: StavServisu,
  obory: OborKlic[],
  casti: CastSablony[] = VSECHNY_CASTI,
  vychoziKontroly: KontrolaSablony[] = VYCHOZI_KONTROLY,
  ted: string = new Date().toISOString(),
): PlanZmen {
  const sablona = slozSablony(obory, vychoziKontroly);
  const config = servis.config ?? {};
  const souhrn = { stavy: 0, typyZarizeni: 0, pole: 0, typyUkonu: 0, kontroly: 0, seznamy: 0 };
  const preskoceno: string[] = [];
  const patch: Record<string, unknown> = {};

  // Stavy
  const noveStavy: PlanZmen["noveStavy"] = [];
  if (casti.includes("stavy")) {
    const ma = new Set(servis.klicoveStavu);
    let poradi = servis.klicoveStavu.length;
    for (const s of sablona.stavy) {
      if (ma.has(s.key)) { preskoceno.push(`stav ${s.label}`); continue; }
      noveStavy.push({ ...s, orderIndex: poradi++ });
      souhrn.stavy++;
    }
  }

  // Typy zařízení a pole
  if (casti.includes("typyZarizeni")) {
    const stavajici = poleObjektu(config.typyZarizeni) as unknown as TypZarizeni[];
    const vysledek: TypZarizeni[] = stavajici.map((t) => ({ ...t, pole: Array.isArray(t.pole) ? [...t.pole] : [] }));
    for (const t of sablona.typyZarizeni) {
      const ex = vysledek.find((x) => x.id === t.id);
      if (!ex) { vysledek.push(t); souhrn.typyZarizeni++; souhrn.pole += t.pole.length; continue; }
      preskoceno.push(`typ ${t.nazev}`);
      for (const p of t.pole) {
        if (ex.pole.some((x) => x.id === p.id)) continue;
        ex.pole.push(p);
        souhrn.pole++;
      }
      // Seznamy typu jen doplnit.
      const st = sjednotTexty(ex.stavPriPrijmu, t.stavPriPrijmu);
      const pr = sjednotTexty(ex.prislusenstvi, t.prislusenstvi);
      if (st.length !== (ex.stavPriPrijmu ?? []).length) ex.stavPriPrijmu = st;
      if (pr.length !== (ex.prislusenstvi ?? []).length) ex.prislusenstvi = pr;
    }
    if (souhrn.typyZarizeni > 0 || souhrn.pole > 0) patch.typyZarizeni = vysledek;
  }

  // Typy úkonů (našeptávač bez cen)
  if (casti.includes("typyUkonu")) {
    const ma = Array.isArray(config.typyUkonu) ? (config.typyUkonu as string[]) : [];
    const nove = sjednotTexty(ma, sablona.typyUkonu);
    souhrn.typyUkonu = nove.length - sjednotTexty(ma).length;
    if (souhrn.typyUkonu > 0) patch.typyUkonu = nove;
  }

  // Kontroly po opravě
  if (casti.includes("kontroly")) {
    const surove = poleObjektu(config.kontrolniSeznamy) as unknown as KontrolaSablony[];
    // Bez vlastních kontrol servis vidí výchozí – ty se zachovají, ať po
    // doplnění nezmizí telefon a počítač.
    const ma: KontrolaSablony[] = surove.length > 0 ? surove.map((k) => ({ ...k })) : vychoziKontroly.map((k) => structuredClone(k));
    let pridano = 0;
    for (const k of sablona.kontroly) {
      if (ma.some((x) => x.id === k.id)) continue;
      ma.push(k);
      pridano++;
    }
    souhrn.kontroly = pridano;
    if (pridano > 0) patch.kontrolniSeznamy = ma;
  }

  // Seznamy při příjmu (stav zařízení, příslušenství) – synchronizované v configu
  if (casti.includes("seznamyPrijmu")) {
    const dop = (config.deviceOptions && typeof config.deviceOptions === "object" ? config.deviceOptions : {}) as { deviceConditions?: string[]; deviceAccessories?: string[] };
    const st = sjednotTexty(dop.deviceConditions, sablona.stavPriPrijmu);
    const pr = sjednotTexty(dop.deviceAccessories, sablona.prislusenstvi);
    const pridano = st.length - sjednotTexty(dop.deviceConditions).length + pr.length - sjednotTexty(dop.deviceAccessories).length;
    souhrn.seznamy = pridano;
    if (pridano > 0) patch.deviceOptions = { ...dop, deviceConditions: st, deviceAccessories: pr };
  }

  // Záznam, co a v jaké verzi se použilo (i když nic nepřibylo – jen jednou na obor).
  const zaznamy = poleObjektu(config.obory) as Array<{ obor: string; verze: number; pouzito: string; casti: string[] }>;
  const noveZaznamy = [...zaznamy];
  for (const o of sablona.obory) {
    if (noveZaznamy.some((z) => z.obor === o && z.verze === SABLONY[o as Exclude<OborKlic, "vlastni">].verze)) continue;
    noveZaznamy.push({ obor: o, verze: SABLONY[o as Exclude<OborKlic, "vlastni">].verze, pouzito: ted, casti: [...casti] });
  }
  if (noveZaznamy.length !== zaznamy.length) patch.obory = noveZaznamy;

  return { noveStavy, config: patch, souhrn, preskoceno };
}

// ── Hodnoty polí ────────────────────────────────────────────────────────

/** Aktivní (nearchivované) typy zařízení z configu, s ošetřeným tvarem. */
export function typyZarizeniZConfigu(config: Record<string, unknown> | null | undefined, vcetneArchivovanych = false): TypZarizeni[] {
  const surove = poleObjektu(config?.typyZarizeni);
  const vysledek: TypZarizeni[] = [];
  for (const t of surove) {
    if (typeof t.id !== "string" || typeof t.nazev !== "string" || !t.id || !t.nazev.trim()) continue;
    const typ = { ...(t as unknown as TypZarizeni), pole: poleObjektu(t.pole).filter((p) => typeof p.id === "string" && typeof p.nazev === "string") as unknown as PoleZarizeni[] };
    typ.pole = typ.pole.map((p) => ({ ...p, viditelnost: normalizujViditelnost(p) }));
    if (!vcetneArchivovanych && typ.archivovano) continue;
    vysledek.push(typ);
  }
  return vysledek;
}

function normalizujViditelnost(p: Partial<PoleZarizeni>): ViditelnostPole {
  if (p.citlive) return { ...JEN_INTERNE };
  const v = (p.viditelnost ?? {}) as Partial<ViditelnostPole>;
  return { portal: v.portal === true, zakazkovyList: v.zakazkovyList !== false, protokol: v.protokol !== false };
}

/** Pole se při příjmu ukáže (archivace a podmínka „když“). */
export function poleViditelnePriPrijmu(p: PoleZarizeni, hodnoty: HodnotyPoli): boolean {
  if (p.archivovano) return false;
  if (!p.kdyz) return true;
  const h = hodnoty[p.kdyz.pole];
  if (!h || h.v === null || h.v === undefined) return false;
  const text = typeof h.v === "boolean" ? (h.v ? "ano" : "ne") : String(h.v);
  return normalizujText(text) === normalizujText(p.kdyz.je);
}

/** Vstup z formuláře → uložená hodnota (nebo null = smazat). */
export function hodnotaZVstupu(p: PoleZarizeni, vstup: string | boolean | null | undefined, neznamo = false): HodnotaPole | null {
  const zaklad = { n: p.nazev, t: p.typ, ...(p.jednotka ? { j: p.jednotka } : {}) };
  if (neznamo) return { v: null, ...zaklad, neznamo: true };
  if (vstup === null || vstup === undefined) return null;
  if (p.typ === "ano_ne") return typeof vstup === "boolean" ? { v: vstup, ...zaklad } : null;
  const text = String(vstup).trim();
  if (!text) return null;
  if (p.typ === "cislo") {
    const n = Number(text.replace(/\s/g, "").replace(",", "."));
    return Number.isFinite(n) ? { v: n, ...zaklad } : null;
  }
  return { v: text.slice(0, 500), ...zaklad };
}

/** Chyby hodnot proti definici typu (stejná pravidla hlídá databáze). */
export function chybyHodnot(typ: TypZarizeni | undefined, hodnoty: HodnotyPoli, kontrolovatPovinne = true): Record<string, string> {
  const chyby: Record<string, string> = {};
  if (!typ) return chyby;
  for (const p of typ.pole) {
    const h = hodnoty[p.id];
    if (!h || h.neznamo) {
      if (kontrolovatPovinne && p.povinne && !h?.neznamo && poleViditelnePriPrijmu(p, hodnoty)) chyby[p.id] = "Vyplňte, nebo zaškrtněte „zákazník neví“.";
      continue;
    }
    if (p.typ === "cislo" && typeof h.v !== "number") chyby[p.id] = "Zadejte číslo.";
    if (p.typ === "datum" && !(typeof h.v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(h.v))) chyby[p.id] = "Zadejte datum.";
    if (p.typ === "ano_ne" && typeof h.v !== "boolean") chyby[p.id] = "Vyberte ano, nebo ne.";
    if (p.typ === "vyber" && typeof h.v === "string" && p.moznosti?.length && !p.moznosti.includes(h.v)) chyby[p.id] = "Vyberte z nabídky.";
    if (typeof h.v === "string" && h.v.length > 500) chyby[p.id] = "Nejvýš 500 znaků.";
  }
  return chyby;
}

/** Hodnota pro zobrazení a tisk („3 200 Wh“, „ano“, „12. 3. 2026“, „neuvedeno“). */
export function textHodnoty(h: HodnotaPole | undefined): string {
  if (!h) return "";
  if (h.neznamo) return "zákazník neví";
  if (h.v === null || h.v === undefined || h.v === "") return "";
  let text: string;
  if (typeof h.v === "boolean") text = h.v ? "ano" : "ne";
  else if (h.t === "cislo" && typeof h.v === "number") text = h.v.toLocaleString("cs-CZ");
  else if (h.t === "datum" && typeof h.v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(h.v)) {
    const [r, m, d] = h.v.split("-").map(Number);
    text = `${d}. ${m}. ${r}`;
  } else text = String(h.v);
  return h.j ? `${text} ${h.j}` : text;
}

export type MistoZobrazeni = "portal" | "zakazkovyList" | "protokol" | "hledani";

/**
 * Řádky „název: hodnota“ pro dané místo. Viditelnost se bere z AKTUÁLNÍ
 * definice pole (i archivovaného), protože pole se nikdy nemažou: když
 * majitel pole později označí jako citlivé, zmizí i ze starých dokladů a
 * portálu. Hodnota bez definice (typ smazaný ručně z configu) se ukáže
 * jen interně. Název a jednotka jsou z doby zápisu.
 */
export function radkyPoli(
  typy: TypZarizeni[],
  typId: string | null | undefined,
  hodnoty: HodnotyPoli | null | undefined,
  misto: MistoZobrazeni | "interne",
): Array<{ id: string; nazev: string; hodnota: string }> {
  if (!hodnoty || typeof hodnoty !== "object") return [];
  const typ = typy.find((t) => t.id === typId);
  const poradi = typ ? typ.pole.map((p) => p.id) : [];
  const klice = [...poradi.filter((k) => k in hodnoty), ...Object.keys(hodnoty).filter((k) => !poradi.includes(k))];
  const vysledek: Array<{ id: string; nazev: string; hodnota: string }> = [];
  for (const k of klice) {
    const h = hodnoty[k];
    if (!h || typeof h !== "object") continue;
    const def = typ?.pole.find((p) => p.id === k);
    if (misto !== "interne") {
      if (!def || def.citlive) continue;
      const vid = normalizujViditelnost(def);
      if (misto === "hledani") { /* vše necitlivé */ }
      else if (!vid[misto]) continue;
    }
    const hodnota = textHodnoty(h);
    if (!hodnota) continue;
    vysledek.push({ id: k, nazev: h.n || def?.nazev || k, hodnota });
  }
  return vysledek;
}

/** Krátký text pro tisk a portál: „Typ kola: Horské · Kapacita baterie: 500 Wh“. */
export function textPoli(radky: Array<{ nazev: string; hodnota: string }>, oddelovac = " · "): string {
  return radky.map((r) => `${r.nazev}: ${r.hodnota}`).join(oddelovac);
}
