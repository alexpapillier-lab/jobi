/**
 * Co má nový servis „První kroky“ odškrtnuté – bez Reactu a bez databáze.
 *
 * Odškrtávání je jediná věc, kterou na kartě První kroky nový zákazník
 * skutečně sleduje: když se krok neodškrtne, ačkoli ho splnil, přestane
 * seznamu věřit a proklikává Nastavení znovu. Do teď se to rozhodovalo
 * uvnitř komponenty v `useMemo`, takže se to nedalo otestovat jinak než
 * proklikáním celé aplikace.
 *
 * Modul úmyslně neví, odkud data jsou – dostane hotový stav a vrátí kroky.
 */
import { zkratkaZConfigu, type ConfigSeZkratkou } from "./servisy";
import { tr } from "../i18n/preklad";

export type OnboardingKrok = {
  id: string;
  label: string;
  popis: string;
  hotovo: boolean;
  /** Kam odskočit; podsekce Nastavení. */
  cil?: string;
  /** Externí odkaz místo odskoku do Nastavení. */
  odkaz?: string;
  akce?: string;
  /** Nepovinný krok nedrží seznam otevřený – bez něj se dá dojít do konce. */
  volitelny?: boolean;
  /**
   * „Ukázat, jak“: průvodce z katalogu (lib/pruvodci) a krok, na kterém
   * začít. Spouští se událostí jobsheet:pruvodce, kterou poslouchá App.
   */
  pruvodce: { id: string; krok?: number };
  /**
   * Článek nápovědy k tomuto kroku (cesta na appjobi.com, i s kotvou).
   * Test hlídá, že článek i nadpis v docs/napoveda/clanky existují.
   */
  napoveda?: string;
};

/** Kam vedou odkazy „Návod“ – veřejná nápověda na webu. */
export const NAPOVEDA_WEB = "https://appjobi.com";

export type OnboardingStav = {
  /** Nastavení servisu; `null`, dokud se nenačte nebo když se načíst nepodařilo. */
  config: (ConfigSeZkratkou & { companyData?: Record<string, unknown> | null }) | null;
  /** Kolik zakázek servis má – včetně ukázkových. */
  zakazek: number;
  /**
   * Kolik z nich jsou ukázkové (id z `config.demo_data.ticketIds`). Ukázka
   * se založí sama při prvním otevření, takže by krok „první zakázka“ byl
   * hotový dřív, než zákazník cokoli udělal. Nepovinné kvůli starším volajícím.
   */
  ukazkovych?: number;
  /** Kolik lidí je na servisu, mimo skryté členství majitele aplikace. */
  clenu: number;
  /** Běží na tomhle počítači JobiDocs? Ve webové verzi vždy `false`. */
  jobiDocsBezi: boolean;
  /** Desktopová aplikace (Tauri), ne prohlížeč. */
  desktop: boolean;
  /** Odkaz na stažení JobiDocs – webová verze ho už nepoužívá, nechává se kvůli volajícím. */
  odkazJobiDocs: string;
  /**
   * Má servis uložené vlastní šablony dokumentů (řádek v service_document_settings)?
   * Podle toho se ve webové verzi odškrtne krok o dokumentech. Nepovinné kvůli starším volajícím.
   */
  sablonyUlozene?: boolean;
};

function jeVyplneno(v: unknown): boolean {
  return typeof v === "string" && v.trim().length > 0;
}

/**
 * Kroky v pořadí, ve kterém se ukazují.
 *
 * Zkratka se čte přes `zkratkaZConfigu`, tedy z obou míst configu i z názvu
 * firmy – stejně jako ji čte generátor čísel zakázek. Kdyby se ptala jen na
 * `config.abbreviation`, seznam by hlásil „nastavte zkratku“ servisu, který
 * ji dávno má a čísluje podle ní.
 *
 * Nouzové „SRV“ se za nastavenou zkratku nepovažuje: to je právě ten stav,
 * na který má krok upozornit.
 */
export function onboardingKroky(stav: OnboardingStav): OnboardingKrok[] {
  const cd = (stav.config?.companyData ?? {}) as Record<string, unknown>;
  const zkratka = jeVyplneno(stav.config?.abbreviation) || jeVyplneno(cd.abbreviation)
    ? zkratkaZConfigu(stav.config) !== "SRV"
    : false;

  const ostrychZakazek = Math.max(0, stav.zakazek - (stav.ukazkovych ?? 0));

  return [
    {
      id: "firma",
      label: tr("Vyplňte údaje firmy"),
      popis: tr("Název, IČO a adresa se tisknou v hlavičce příjemky a faktury."),
      hotovo: jeVyplneno(cd.name) && jeVyplneno(cd.ico) && jeVyplneno(cd.addressStreet) && jeVyplneno(cd.addressCity),
      cil: "service_basic",
      akce: tr("Doplnit údaje"),
      pruvodce: { id: "nastaveni-firma", krok: 0 },
      napoveda: "/napoveda/prvni-kroky#co-nastavit-jako-prvni",
    },
    {
      id: "zkratka",
      label: tr("Nastavte zkratku servisu"),
      popis: tr("Je z ní číslo zakázky, například SRV26000001."),
      hotovo: zkratka,
      cil: "service_basic",
      akce: tr("Nastavit zkratku"),
      pruvodce: { id: "nastaveni-firma", krok: 1 },
      napoveda: "/napoveda/prvni-kroky#co-nastavit-jako-prvni",
    },
    {
      id: "kontakt",
      label: tr("Doplňte telefon a e-mail"),
      popis: tr("Zákazník je uvidí na dokumentech i v odkazu na stav zakázky."),
      hotovo: jeVyplneno(cd.phone) || jeVyplneno(cd.email),
      cil: "service_contact",
      akce: tr("Doplnit kontakt"),
      pruvodce: { id: "nastaveni-firma", krok: 6 },
      napoveda: "/napoveda/prvni-kroky#co-nastavit-jako-prvni",
    },
    /*
     * Dokumenty. Na desktopu je tiskne JobiDocs a bez něj se doklad
     * nevytiskne, proto je krok povinný. Ve webové verzi jsou šablony
     * i tisk přímo v prohlížeči (Nastavení → Šablony dokumentů), takže krok
     * nevede na stažení aplikace, ale do editoru – dřív tu stálo „v prohlížeči
     * dokumenty nevytisknete“, což už dávno neplatí.
     */
    stav.desktop
      ? {
          id: "jobidocs",
          label: tr("Nainstalujte JobiDocs pro tisk dokumentů"),
          popis: tr("Zakázkový a záruční list se tisknou jedním kliknutím, bez dialogu. Webová verze na appjobi.com je pak doplněk, třeba na tabletu u příjmu."),
          hotovo: stav.jobiDocsBezi,
          cil: "orders_tisk_dokumentu",
          akce: tr("Nastavit tisk"),
          pruvodce: { id: "nastaveni-tisk", krok: 1 },
          napoveda: "/napoveda/tisk-dokumentu",
        }
      : {
          id: "jobidocs",
          label: tr("Upravte si vzhled dokumentů"),
          popis: tr("Zakázkový list, záruční list i faktura s vaším logem a texty. Upravíte je přímo tady a tisknete z detailu zakázky."),
          hotovo: stav.sablonyUlozene === true,
          cil: "documents_sablony",
          akce: tr("Upravit dokumenty"),
          // Výchozí šablony fungují i bez úprav; krok nesmí držet seznam otevřený.
          volitelny: true,
          pruvodce: { id: "nastaveni-sablony", krok: 1 },
          napoveda: "/napoveda/tisk-dokumentu",
        },
    {
      id: "zakazka",
      label: tr("Založte první zakázku"),
      popis: tr("Vyzkoušejte si příjem i tisk, než přijde první zákazník."),
      // Ukázková zakázka se nepočítá – tu nezaložil zákazník, ale aplikace.
      hotovo: ostrychZakazek > 0,
      // Průvodce příjmem zakázky, krok „Klikněte na + Nová zakázka“.
      pruvodce: { id: "nova-zakazka", krok: 1 },
      napoveda: "/napoveda/prijem-zakazky#nova-zakazka",
    },
    {
      id: "tym",
      label: tr("Pozvěte kolegu"),
      popis: tr("Každý uvidí stejné zakázky a je poznat, kdo co udělal."),
      hotovo: stav.clenu > 1,
      cil: "service_team",
      akce: tr("Pozvat"),
      volitelny: true,
      pruvodce: { id: "nastaveni-tym", krok: 2 },
      napoveda: "/napoveda/tym-a-pobocky",
    },
  ];
}

/** Kolik kroků je hotových – číslo v hlavičce „hotových z celkem“. */
export function pocetHotovych(kroky: OnboardingKrok[]): number {
  return kroky.filter((k) => k.hotovo).length;
}

/**
 * Je hotovo všechno, co seznam drží otevřený?
 *
 * Nepovinné kroky se nepočítají – výchozí šablony dokumentů ani práce
 * v jednom člověku nejsou důvod držet kartu otevřenou.
 */
export function vsePovinneHotovo(kroky: OnboardingKrok[]): boolean {
  return kroky.every((k) => k.hotovo || k.volitelny);
}
