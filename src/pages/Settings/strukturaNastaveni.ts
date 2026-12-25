/**
 * Struktura Nastavení: skupiny, stránky, popisy a klíčová slova pro hledání.
 *
 * Proč je to zvlášť (a bez Reactu)
 * --------------------------------
 * Dřív to byl 150řádkový `useMemo` uprostřed Settings.tsx. Skupina „Zakázky“
 * měla 18 stránek a míchala jednorázové věci (obory, typy zařízení),
 * každodenní věci (slevy, hodinová práce) i věci, které nastavení nejsou
 * (koš smazaných zakázek). Nové rozdělení je podle toho, na co se uživatel
 * ptá („kde nastavím ceny?“, „jak se zákazník dozví…?“), a dá se otestovat
 * bez vykreslení stránky (strukturaNastaveni.test.ts).
 *
 * Klíče stránek se NEMĚNÍ
 * -----------------------
 * Klíče (service_*, orders_*, appearance_*, about_*) už neodpovídají
 * skupinám, ale vedou na ně hluboké odkazy: průvodci (lib/pruvodci.ts),
 * události `jobsheet:navigate` ({ subsection }), toast aktualizace, kotvy
 * `data-tour="settings-sub-…"` a nápověda u obrazovky (podle `data-section`).
 * Proto se mění jen zařazení a popisky. Staré názvy skupin (orders, app,
 * people…) se z volajících pořád posílají; stránka se dohledá podle klíče
 * podsekce (`kategoriePodsekce`), skupina z odkazu se ignoruje.
 */

import { jazyk } from "../../i18n/jazyk";
import { trD, trText, type TextKPrekladu } from "../../i18n/preklad";
import { ANGLICKA_SLOVA } from "./hledaniAnglicky";

/** Nové skupiny v pořadí, jak jsou v navigaci. */
export type NovaKategorie =
  | "start"
  | "company"
  | "process"
  | "devices"
  | "prices"
  | "customers"
  | "extras"
  | "team"
  | "mine"
  | "advanced";

/** Staré skupiny – posílají je dosavadní odkazy (App.tsx, pruvodci.ts). Jen kvůli typům. */
export type StaraKategorie = "orders" | "documents" | "communication" | "people" | "app" | "profile";

export type SettingsCategory = NovaKategorie | StaraKategorie;

export const PODSEKCE = [
  "start_overview",
  "service_basic", "service_contact", "service_billing", "service_subscription", "service_branches", "service_firmy",
  "service_pokladna", "service_eet", "service_migrace", "service_gdpr", "service_sms", "service_team", "service_odmeny", "service_owner", "service_api",
  "communication_automations", "communication_chat", "communication_report", "communication_kontakty", "communication_portal",
  "documents_sablony",
  "orders_statuses", "orders_filters", "orders_required_fields", "orders_tisk_dokumentu", "orders_reklamace", "orders_deleted",
  "orders_device_options", "orders_typy_zarizeni", "orders_obory", "orders_pripominky", "orders_handoff_options", "orders_prace",
  "orders_kontrola", "orders_nahradni", "orders_rezervace", "orders_slevy", "orders_detail", "orders_zasilky", "orders_dni_ve_stavu", "orders_navrh_terminu",
  "appearance_theme", "appearance_ui", "appearance_shortcuts", "appearance_modules",
  "profile_me",
  "about_app", "about_updates", "about_help",
] as const;

export type SettingsSubsection = (typeof PODSEKCE)[number];

/**
 * Pro koho nastavení platí.
 * - `servis`: pro všechny v servisu (ukládá se k servisu),
 * - `osobni`: jen pro přihlášeného uživatele (jeho účet / zařízení),
 * - `smisene`: stránka má obojí – u jednotlivých karet je to napsané.
 */
export type Rozsah = "servis" | "osobni" | "smisene";

/** Co rozhoduje o tom, jestli se stránka ukáže. Vyplňuje Settings.tsx z rolí a nároků. */
export type Viditelnost = {
  isAdmin: boolean;
  isRootOwner: boolean;
  canManageDocuments: boolean;
  /** Má servis modul (nárok)? */
  maModul(klic: string): boolean;
  /** Má servis aspoň jeden z modulů Jobi Web a API? */
  maApi: boolean;
  desktop: boolean;
};

export type StrankaDef = {
  key: SettingsSubsection;
  label: string;
  /** Jedna věta „k čemu to je“ – ukazuje se v hlavičce stránky. */
  popis: string;
  rozsah: Rozsah;
  keywords: string[];
  /** Kdy se stránka ukazuje. Bez podmínky vždy. */
  vidi?: (v: Viditelnost) => boolean;
  /** Číslo v navigaci (např. dostupná aktualizace). */
  badge?: number;
};

export type SkupinaDef = {
  category: NovaKategorie;
  label: string;
  /** Krátké vysvětlení skupiny (na stránce Začínáme a jako title v navigaci). */
  popis: string;
  /** Klíč ikony – SVG kreslí Settings.tsx (tady je čistý TS). */
  ikona: NovaKategorie;
  stranky: StrankaDef[];
};

const admin = (v: Viditelnost) => v.isAdmin;

/**
 * Celá struktura. Pořadí skupin i stránek je pořadí v navigaci.
 *
 * Pravidla, podle kterých se řadilo:
 *  1. Začínáme je první – co je potřeba nastavit a co chybí.
 *  2. Věci, které se nastaví jednou (firma, průběh zakázky, zařízení),
 *     jsou nahoře; doplňky a osobní volby níž.
 *  3. Co spolu souvisí, je vedle sebe: SMS, automatizace a připomínky
 *     (všechno zprávy zákazníkovi); obory, typy zařízení a stavy zařízení;
 *     online rezervace a Jobi Web a API.
 *  4. „Moje aplikace“ platí jen pro přihlášeného – je to vidět už na názvu.
 *  5. Pokročilé = věci na jedno použití nebo pro opatrné ruce (migrace,
 *     anonymizace, koš, údaje pro podporu).
 */
export const SKUPINY: SkupinaDef[] = [
  {
    category: "start",
    label: trText("Začínáme"),
    popis: trText("Co je potřeba nastavit a co ještě chybí."),
    ikona: "start",
    stranky: [
      { key: "start_overview", label: trText("Přehled nastavení"), rozsah: "servis",
        popis: trText("Kontrolní seznam toho podstatného: co máte hotové, co chybí a kam to doplnit."),
        keywords: ["začínáme", "přehled", "první kroky", "co chybí", "kontrolní seznam", "checklist", "nastaveno", "hotovo", "průvodce"] },
    ],
  },
  {
    category: "company",
    label: trText("Firma"),
    popis: trText("Kdo jste: údaje na dokladech, kontakty, pobočky a předplatné."),
    ikona: "company",
    stranky: [
      { key: "service_basic", label: trText("Údaje firmy"), rozsah: "servis",
        popis: trText("Název, IČO a adresa se tisknou v hlavičce dokladů a ze zkratky se skládá číslo zakázky."),
        keywords: ["firma", "servis", "název", "ičo", "dič", "adresa", "zkratka", "jazyk", "předvolba", "základní údaje", "město", "psč"] },
      { key: "service_contact", label: trText("Kontakty"), rozsah: "servis",
        popis: trText("Telefon, e-mail a bankovní účet, které zákazník uvidí na dokladech a v odkazu na stav zakázky."),
        keywords: ["kontakt", "telefon", "e-mail", "email", "web", "banka", "bankovní účet", "číslo účtu", "iban", "swift"],
        vidi: (v) => v.canManageDocuments },
      { key: "service_firmy", label: trText("Firmy (více IČO)"), rozsah: "servis",
        popis: trText("Další firmy (IČO), na které můžete vystavovat doklady zakázek."),
        keywords: ["firma", "firmy", "ičo", "více firem", "subjekt", "plátce dph", "limit", "dph", "faktura"], vidi: admin },
      { key: "service_branches", label: trText("Pobočky"), rozsah: "servis",
        popis: trText("Provozovny servisu: adresa na doklady, zkratka do čísla zakázky a filtr v přehledech."),
        keywords: ["pobočka", "pobočky", "provozovna", "adresa", "sklad", "zkratka", "více míst"],
        vidi: (v) => v.isAdmin && v.maModul("branches") },
      { key: "orders_zasilky", label: trText("Přesuny mezi pobočkami"), rozsah: "servis",
        popis: trText("Jak se zakázky a díly posílají mezi pobočkami a kdo je přebírá."),
        keywords: ["zásilka", "zásilky", "přesun", "pobočka", "poslat", "odeslat", "převzít", "svoz", "sledovací číslo", "dopravce", "domů", "jet domů", "vrátit", "stav", "k otestování"],
        vidi: (v) => v.isAdmin && v.maModul("branches") },
      { key: "service_subscription", label: trText("Předplatné"), rozsah: "servis",
        popis: trText("Jaký máte tarif a moduly, do kdy běží zkušební období a kdy je další platba."),
        keywords: ["předplatné", "platba", "tarif", "plán", "faktura za jobi", "zkušební období", "stripe", "karta"], vidi: admin },
    ],
  },
  {
    category: "process",
    label: trText("Průběh zakázky"),
    popis: trText("Jak zakázka prochází servisem: příjem, stavy, kontrola, předání a doklady."),
    ikona: "process",
    stranky: [
      { key: "orders_statuses", label: trText("Statusy zakázek"), rozsah: "servis",
        popis: trText("Stavy, kterými zakázka prochází (Přijato, V opravě, Hotovo…), jejich barvy a pořadí."),
        keywords: ["status", "stav", "statusy", "stavy", "barvy", "finální", "pořadí", "hotovo", "přijato"] },
      { key: "orders_required_fields", label: trText("Povinná pole a souhlasy"), rozsah: "smisene",
        popis: trText("Bez čeho nejde zakázku uložit a které souhlasy zákazníka se při příjmu nabídnou."),
        keywords: ["telefon", "povinné", "povinný", "povinná pole", "pole", "validace", "telefon zákazníka", "souhlas", "souhlasy", "souhlas se SMS", "předvyplnit souhlasy", "předem zaškrtnout", "servisní SMS", "GDPR"] },
      { key: "orders_handoff_options", label: trText("Převzetí a předání"), rozsah: "servis",
        popis: trText("Způsoby, jak zařízení přijímáte a vracíte (osobně, poštou, kurýrem)."),
        keywords: ["převzetí", "předání", "osobně", "pošta", "kurýr", "způsob"] },
      { key: "orders_detail", label: trText("Detail zakázky"), rozsah: "servis",
        popis: trText("Které části detailu zakázky se ukazují – co nepoužíváte, schováte všem."),
        keywords: ["detail", "sekce", "karty", "skrýt", "portál", "náhradní", "technik", "kontrola", "zobrazit"] },
      { key: "orders_kontrola", label: trText("Kontrola po opravě"), rozsah: "servis",
        popis: trText("Co technik ověří před předáním; výsledek jde do protokolu."),
        keywords: ["kontrola", "checklist", "kontrolní seznam", "test", "po opravě", "šablona", "protokol"] },
      { key: "orders_dni_ve_stavu", label: trText("Dlouho ve stavu"), rozsah: "servis",
        popis: trText("Po kolika dnech dostane zapomenutá zakázka v seznamu červený štítek."),
        keywords: ["dlouho", "dní ve stavu", "počet dní", "zapomenutá", "upozornění", "štítek", "dokončeno", "připraveno k vyzvednutí", "leží", "čeká"] },
      { key: "orders_navrh_terminu", label: trText("Návrh termínu"), rozsah: "servis",
        popis: trText("Při příjmu zakázky navrhne termín dokončení podle toho, jak dlouho vám podobné opravy trvají."),
        keywords: ["termín", "návrh", "hotovo do", "odhad", "doba opravy", "medián", "předpokládaný termín", "dokončení"] },
      { key: "orders_reklamace", label: trText("Reklamace a záruka"), rozsah: "servis",
        popis: trText("Výchozí záruka na opravu a jak se reklamace ukazují v seznamu zakázek."),
        keywords: ["reklamace", "seznam", "aktivní", "vše", "záruka", "záruka na opravu", "záruční doba", "měsíců"] },
      { key: "documents_sablony", label: trText("Šablony dokumentů"), rozsah: "servis",
        popis: trText("Vzhled zakázkového a záručního listu, faktury a protokolů – logo, texty, barvy."),
        keywords: ["šablony", "šablona", "dokumenty", "editor", "logo", "razítko", "podpis", "značka", "barva", "písmo", "zakázkový list", "záruční list", "faktura", "protokol", "vzhled dokumentů", "jobidocs", "hlavičkový papír", "tisk"],
        // Editor šablon ve webu; desktop má na šablony JobiDocs.
        vidi: (v) => !v.desktop },
      { key: "orders_tisk_dokumentu", label: trText("JobiDocs a automatický tisk"), rozsah: "servis",
        popis: trText("Kdy se doklady vytisknou samy (při příjmu, při změně stavu) a napojení na JobiDocs."),
        keywords: ["tisk", "tiskárna", "jobidocs", "automaticky", "automatický tisk", "záruční list", "zakázkový list", "šablony", "dokumenty", "reklamační protokol", "přijetí reklamace", "vydání reklamace"] },
    ],
  },
  {
    category: "devices",
    label: trText("Zařízení a obory"),
    popis: trText("Co opravujete: obory, typy zařízení s vlastními poli a jejich stav při příjmu."),
    ikona: "devices",
    stranky: [
      { key: "orders_obory", label: trText("Obory a šablony"), rozsah: "servis",
        popis: trText("Obory, ve kterých servis pracuje; podle nich se nabídnou typy zařízení a výchozí pole."),
        keywords: ["obor", "šablona", "přidat obor", "kola", "spotřebiče", "hodinky", "nářadí", "elektronika", "rozšířit služby"], vidi: admin },
      { key: "orders_typy_zarizeni", label: trText("Typy zařízení a pole"), rozsah: "servis",
        popis: trText("Typy zařízení a vlastní pole, která se u nich vyplňují (číslo rámu, IMEI…)."),
        keywords: ["typ zařízení", "pole", "vlastní pole", "číslo rámu", "obor", "kolo", "spotřebič", "hodinky", "nářadí", "parametry"] },
      { key: "orders_device_options", label: trText("Stav a příslušenství"), rozsah: "servis",
        popis: trText("Rychlé volby pro popis stavu zařízení a přineseného příslušenství při příjmu."),
        keywords: ["zařízení", "příslušenství", "stav zařízení", "stavy zařízení", "kryt", "nabíječka", "poškození"] },
    ],
  },
  {
    category: "prices",
    label: trText("Ceny"),
    popis: trText("DPH, hodinová sazba a slevy, které se v zakázce dají jedním klepnutím."),
    ikona: "prices",
    stranky: [
      { key: "service_billing", label: trText("Fakturace a DPH"), rozsah: "servis",
        popis: trText("Jestli jste plátce DPH, výchozí sazba, zda ceny zadáváte s DPH a automatická faktura."),
        keywords: ["dph", "faktura", "fakturace", "sazba", "plátce", "ceny s dph", "účetnictví", "automatická faktura", "souhrnná faktura"] },
      { key: "orders_prace", label: trText("Hodinová práce"), rozsah: "servis",
        popis: trText("Výchozí sazba za hodinu a stopky, které měří čas technika na zakázce."),
        keywords: ["hodinová", "sazba", "práce", "technik", "hodina", "kč/h", "hodinovka", "stopky", "čas"] },
      { key: "orders_slevy", label: trText("Slevy"), rozsah: "servis",
        popis: trText("Slevy, které dáváte často – v zakázce se pak přidají jedním klepnutím."),
        keywords: ["sleva", "slevy", "procenta", "%", "přednastavené", "rychlá sleva", "kč"] },
    ],
  },
  {
    category: "customers",
    label: trText("Komunikace se zákazníkem"),
    popis: trText("Jak se zákazník dozví, co se se zakázkou děje: SMS, automatické zprávy, připomínky a rezervace."),
    ikona: "customers",
    stranky: [
      { key: "service_sms", label: trText("SMS"), rozsah: "servis",
        popis: trText("Vlastní telefonní číslo servisu pro SMS a hovory se zákazníky, podpis a odhlášení STOP v SMS."),
        keywords: ["sms", "telefonní číslo", "zprávy", "přesměrování", "hovory", "šablona zprávy", "podpis", "podpis servisu", "STOP", "odhlášení", "dovětek"], vidi: admin },
      { key: "communication_automations", label: trText("Automatizace"), rozsah: "servis",
        popis: trText("Pravidla, která za vás pošlou SMS nebo e-mail, přepnou stav nebo připíšou poplatek, a rychlé odpovědi do SMS chatu."),
        keywords: ["automatizace", "pravidla", "připomínka", "sms", "e-mail", "skladné", "recenze", "vyzvednutí", "automatická zpráva", "rychlé odpovědi", "šablona zprávy"], vidi: admin },
      { key: "communication_portal", label: trText("Zákaznický portál"), rozsah: "servis",
        popis: trText("Co zákazník uvidí v odkazu na stav zakázky a jak vás upozorníme, když rozhodne o nabídce."),
        keywords: ["portál", "zákaznický portál", "odkaz", "stav zakázky", "průběh opravy", "kroky", "sledování", "zákazník vidí", "upozornění", "schválení nabídky", "e-mail o schválení"] },
      { key: "orders_pripominky", label: trText("Připomínky servisu"), rozsah: "servis",
        popis: trText("Pozvánka na pravidelný servis nebo prohlídku po nastaveném počtu měsíců."),
        keywords: ["připomínka", "pravidelný servis", "příští servis", "prohlídka", "předsezónní", "odvápnění", "interval"] },
      { key: "orders_rezervace", label: trText("Online rezervace"), rozsah: "servis",
        popis: trText("Formulář na váš web, kde si zákazník vybere termín; rezervace přistane v Kalendáři."),
        keywords: ["rezervace", "objednání", "termín", "web", "formulář", "online", "objednávka termínu"] },
    ],
  },
  {
    category: "extras",
    label: trText("Doplňkové služby"),
    popis: trText("Moduly navíc: pokladna, zápůjčky, web a API, reporty."),
    ikona: "extras",
    stranky: [
      { key: "service_pokladna", label: trText("Pokladna"), rozsah: "servis",
        popis: trText("Platby hotově a kartou, pokladny poboček a denní uzávěrka."),
        keywords: ["pokladna", "hotovost", "hotově", "platba", "kartou", "uzávěrka", "tržba", "výdaj", "příjem", "zaokrouhlení", "šuplík"], vidi: admin },
      { key: "service_eet", label: trText("EET"), rozsah: "servis",
        popis: trText("Evidence tržeb EET 2.0 po firmách: EIČ, provozovny, certifikát."),
        keywords: ["eet", "evidence tržeb", "tržby", "certifikát", "eič", "dič", "provozovna", "evidenční jednotka", "pok", "finanční správa", "dis+"], vidi: admin },
      { key: "orders_nahradni", label: trText("Náhradní zařízení"), rozsah: "servis",
        popis: trText("Telefony a zařízení, které půjčujete zákazníkům na dobu opravy."),
        keywords: ["náhradní", "zápůjčka", "půjčení", "zařízení", "kauce", "smlouva"] },
      { key: "service_api", label: trText("Jobi Web a API"), rozsah: "servis",
        popis: trText("Ceník, sklad a formulář na váš web a napojení jiných systémů na data servisu."),
        keywords: ["api", "jobi web", "formulář", "rezervace", "token", "klíč", "webhook", "upozornění", "ceník", "sklad", "veřejné", "dokumentace", "openapi", "adresa servisu", "slug", "faktury přes api"],
        vidi: (v) => v.maApi },
      { key: "communication_report", label: trText("Report statistik"), rozsah: "servis",
        popis: trText("PDF se statistikami servisu, které jednou za týden nebo měsíc přijde e-mailem."),
        keywords: ["report", "statistiky", "e-mail", "email", "pdf", "měsíční", "týdenní", "obrat", "zisk", "přehled", "zpráva", "souhrn"], vidi: admin },
    ],
  },
  {
    category: "team",
    label: trText("Tým"),
    popis: trText("Kolegové, jejich oprávnění, odměny a chat."),
    ikona: "team",
    stranky: [
      { key: "service_team", label: trText("Tým a oprávnění"), rozsah: "servis",
        popis: trText("Kdo v servisu pracuje, co smí a jak pozvat dalšího kolegu."),
        keywords: ["tým", "přístupy", "oprávnění", "povolení", "pozvánka", "pozvat", "člen", "admin", "role", "odebrat", "kolega"], vidi: admin },
      { key: "service_odmeny", label: trText("Odměny za opravy"), rozsah: "servis",
        popis: trText("Kolik tým dostane za opravy nabídnuté zákazníkovi navíc."),
        keywords: ["odměny", "odměna", "prémie", "bonus", "provize", "zaměstnanec měsíce", "čištění", "sklo", "těsnění", "motivace", "žebříček"], vidi: admin },
      { key: "communication_chat", label: trText("Chat týmu"), rozsah: "servis",
        popis: trText("Zprávy mezi lidmi v servisu bez opuštění aplikace."),
        keywords: ["chat", "zprávy", "tým", "pobočka", "soukromá zpráva", "upozornění", "zvuk"], vidi: admin },
    ],
  },
  {
    category: "mine",
    label: trText("Moje aplikace"),
    popis: trText("Jen pro vás: účet, vzhled a ovládání. Kolegů se to netýká."),
    ikona: "mine",
    stranky: [
      { key: "profile_me", label: trText("Můj účet"), rozsah: "osobni",
        popis: trText("Jak vás vidí kolegové, přihlášení a zabezpečení a přidání dalšího servisu."),
        keywords: ["účet", "profil", "přezdívka", "avatar", "fotka", "nick", "pozvánka", "kód", "přidat servis", "nový servis", "založit servis", "další provozovna", "pin", "přepnout účet", "zámek", "sdílený počítač", "dvoufázové ověření", "2fa", "mfa", "ověřovací aplikace", "authenticator", "zabezpečení", "heslo", "apple"] },
      { key: "appearance_theme", label: trText("Vzhled"), rozsah: "osobni",
        popis: trText("Světlý nebo tmavý režim, barva a logo aplikace."),
        keywords: ["tmavý", "světlý", "barva", "motiv", "téma", "akcent", "vzhled", "logo", "ikona", "podle systému", "dark mode", "předvolby", "zl", "zakázkový list"] },
      { key: "appearance_ui", label: trText("Rozhraní"), rozsah: "osobni",
        popis: trText("Jak se vám aplikace ovládá: původní nebo nový vzhled, velikost, zobrazení zakázek, navigace a úvodní stránka."),
        keywords: ["rozhraní", "nový vzhled", "starý vzhled", "původní vzhled", "vrátit vzhled", "měřítko", "velikost", "zvuky", "plovoucí tlačítko", "zobrazení zakázek", "seznam", "mřížka", "kompaktní", "sidebar", "postranní panel", "navigace", "efekty", "výkon", "rozostření", "zvýraznění stavu", "asistent postupu", "postup zakázky", "kroky", "dnes", "po přihlášení", "úvodní stránka", "domovská stránka", "start", "přehled dne", "moje zakázky"] },
      { key: "orders_filters", label: trText("Filtry a stránkování"), rozsah: "osobni",
        popis: trText("Rychlé a další filtry nad seznamem zakázek (převzetí, odevzdání, stáří, čeká na díl…) a počet zakázek na stránce."),
        keywords: ["filtry", "rychlé filtry", "stránkování", "počet zakázek", "stránka", "na stránce", "další filtry", "převzetí", "odevzdání", "poštou", "osobně", "kurýr", "technik", "typ zařízení", "firma", "b2b", "stáří zakázky", "čeká na díl", "záruka", "faktura"] },
      { key: "appearance_modules", label: trText("Moduly"), rozsah: "osobni",
        popis: trText("Části aplikace, které můžete u sebe vypnout, když je nepoužíváte."),
        keywords: ["moduly", "faktury", "fakturační systém", "vypnout faktury", "modul"] },
      { key: "appearance_shortcuts", label: trText("Klávesové zkratky"), rozsah: "osobni",
        popis: trText("Zkratky pro nejčastější akce a jejich úprava."),
        keywords: ["klávesové zkratky", "zkratky", "klávesnice", "hotkey"] },
      { key: "communication_kontakty", label: trText("Kontakty v telefonu"), rozsah: "osobni",
        popis: trText("Zákazníci servisu v adresáři vašeho telefonu, aby bylo vidět, kdo volá."),
        keywords: ["kontakty", "telefon", "iphone", "android", "carddav", "adresář", "zákazníci", "synchronizace", "mobil"] },
      // Aktualizace jsou jen pro desktop – web je vždy aktuální.
      { key: "about_updates", label: trText("Aktualizace"), rozsah: "osobni",
        popis: trText("Nová verze aplikace a její instalace."),
        keywords: ["aktualizace", "verze", "update", "nová verze", "nainstalovat"], vidi: (v) => v.desktop },
      { key: "about_help", label: trText("Nápověda a podpora"), rozsah: "osobni",
        popis: trText("Návody, průvodci, ukázková data a kontakt na podporu."),
        keywords: ["nápověda", "napoveda", "help", "podpora", "nahlásit chybu", "chyba", "nefunguje", "návod", "manuál", "kontakt", "ukázková data", "ukázka", "demo", "smazat ukázku"] },
    ],
  },
  {
    category: "advanced",
    label: trText("Pokročilé"),
    popis: trText("Věci na jedno použití a pro opatrné ruce: migrace, ochrana údajů, koš."),
    ikona: "advanced",
    stranky: [
      { key: "service_migrace", label: trText("Migrace z jiného systému"), rozsah: "servis",
        popis: trText("Jednorázový převod zákazníků, zakázek a ceníku z Excelu, CSV nebo jiného programu."),
        keywords: ["migrace", "import", "csv", "přechod", "zakázkový list", "myrepair", "zákazníci", "zakázky", "ceník", "excel", "export"], vidi: admin },
      { key: "service_gdpr", label: trText("Ochrana údajů"), rozsah: "servis",
        popis: trText("Anonymizace zákazníků, kteří u vás dlouho nebyli (GDPR)."),
        keywords: ["gdpr", "ochrana údajů", "osobní údaje", "anonymizace", "anonymizovat", "výmaz", "smazat zákazníky", "staří zákazníci", "archivace"], vidi: admin },
      { key: "orders_deleted", label: trText("Koš smazaných zakázek"), rozsah: "servis",
        popis: trText("Smazané zakázky – odsud je obnovíte."),
        keywords: ["koš", "smazané", "smazaná zakázka", "obnovit", "obnova"] },
      { key: "about_app", label: trText("O aplikaci"), rozsah: "osobni",
        popis: trText("Verze aplikace a údaje, které se hodí podpoře."),
        keywords: ["o aplikaci", "verze", "podpora", "průvodce", "id relace", "tour", "userid", "serviceid"] },
      { key: "service_owner", label: trText("Owner"), rozsah: "servis",
        popis: trText("Správa všech servisů – jen pro majitele aplikace."),
        keywords: ["owner", "majitel", "servisy", "moduly", "licence", "vytvořit servis", "smazat servis"],
        vidi: (v) => v.isRootOwner },
    ],
  },
];

/** Skupina podle klíče stránky – pro hluboké odkazy bez znalosti skupiny. */
export const KATEGORIE_PODSEKCE: Record<SettingsSubsection, NovaKategorie> = Object.fromEntries(
  SKUPINY.flatMap((s) => s.stranky.map((p) => [p.key, s.category])),
) as Record<SettingsSubsection, NovaKategorie>;

export function kategoriePodsekce(sub: SettingsSubsection): NovaKategorie {
  return KATEGORIE_PODSEKCE[sub];
}

export function isSubsection(v: unknown): v is SettingsSubsection {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(KATEGORIE_PODSEKCE, v);
}

/** Definice stránky podle klíče (i té, kterou uživatel právě nevidí). */
export function strankaDef(sub: SettingsSubsection): StrankaDef | undefined {
  for (const s of SKUPINY) {
    const p = s.stranky.find((x) => x.key === sub);
    if (p) return prelozena(p);
  }
  return undefined;
}

/** Název a popis v jazyce uživatele; `SKUPINY` samy zůstávají česky. */
const prelozena = <T extends { label: string; popis: string }>(x: T): T => ({ ...x, label: trD(x.label), popis: trD(x.popis) });

/** Skupiny se stránkami, které uživatel smí vidět; prázdné skupiny pryč. */
export function viditelneSkupiny(v: Viditelnost): SkupinaDef[] {
  return SKUPINY
    .map((s) => ({ ...prelozena(s), stranky: s.stranky.filter((p) => !p.vidi || p.vidi(v)).map(prelozena) }))
    .filter((s) => s.stranky.length > 0);
}

/** Smí uživatel stránku vidět? (Hluboký odkaz na skrytou stránku se přesměruje.) */
export function smiVidet(sub: SettingsSubsection, v: Viditelnost): boolean {
  const p = strankaDef(sub);
  return !!p && (!p.vidi || p.vidi(v));
}

/** Hledání bez ohledu na diakritiku a velikost písmen. */
export function normalizeText(v: string): string {
  return v.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/**
 * Hledá se po slovech, ne celý řetězec najednou. „hodinová sazba“ je
 * přirozený dotaz, ale žádné klíčové slovo tuhle dvojici neobsahuje – dřív
 * proto nenašel nic. Každé slovo musí sedět někde v názvu stránky, v názvu
 * skupiny, v popisu nebo v klíčových slovech.
 */
export function hledatStranky(skupiny: SkupinaDef[], dotaz: string): Array<{ skupina: SkupinaDef; stranka: StrankaDef }> {
  const slova = normalizeText(dotaz.trim()).split(/\s+/).filter(Boolean);
  if (!slova.length) return [];
  return skupiny.flatMap((skupina) =>
    skupina.stranky
      .filter((p) => {
        const kde = [normalizeText(p.label), normalizeText(skupina.label), ...p.keywords.map(normalizeText), ...(jazyk() === "cs" ? [] : ANGLICKA_SLOVA[p.key].map(normalizeText))];
        return slova.every((slovo) => kde.some((text) => text.includes(slovo)));
      })
      .map((stranka) => ({ skupina, stranka })),
  );
}

export const ROZSAH_POPISEK: Record<Rozsah, { kratce: TextKPrekladu; dlouze: TextKPrekladu }> = {
  servis: { kratce: trText("Pro celý servis"), dlouze: trText("Změna platí pro všechny v servisu.") },
  osobni: { kratce: trText("Jen pro vás"), dlouze: trText("Platí jen pro váš účet, kolegů se to netýká.") },
  smisene: { kratce: trText("Servis i vy"), dlouze: trText("Část platí pro celý servis, část jen pro vás – je to napsané u každé karty.") },
};
