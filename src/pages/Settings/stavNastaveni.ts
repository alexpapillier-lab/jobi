/**
 * Co je v Nastavení hotové a co chybí – bez Reactu a bez databáze.
 *
 * Z toho žije stránka Začínáme (kontrolní seznam) i tečky v navigaci.
 * Modul neví, odkud data jsou: dostane hotový stav a vrátí položky, takže
 * se dá otestovat (stavNastaveni.test.ts). Pravidla jsou stejná jako
 * u karty První kroky (lib/onboardingKroky) a u ukládání firemních údajů
 * (povinnaPoleFirmy) – seznam nesmí hlásit „chybí“ u něčeho, co aplikace
 * při ukládání považuje za vyplněné, a naopak.
 */
import { POLE_SEKCE, type PolePovinna } from "./povinnaPoleFirmy";
import { smiVidet, type SettingsSubsection, type Viditelnost } from "./strukturaNastaveni";

export type Dulezitost = "nutne" | "doporucene";

export type PolozkaZaciname = {
  id: string;
  nazev: string;
  /** Proč na tom záleží – jedna věta. */
  popis: string;
  cil: SettingsSubsection;
  hotovo: boolean;
  dulezitost: Dulezitost;
  /** Text tlačítka. */
  akce: string;
};

export type StavVstup = {
  firma: PolePovinna & { bankAccount?: string; iban?: string };
  /** Text z pole hodinové sazby (prázdný = nenastaveno). */
  hodinovaSazba: string;
  /** Kolik lidí je v servisu; `null`, dokud se nenačte. */
  clenu: number | null;
  /** Má servis vlastní číslo pro SMS? */
  smsCislo: boolean;
  desktop: boolean;
  /** Desktop: běží JobiDocs? */
  jobiDocsBezi: boolean;
  /** Web: má servis uložené vlastní šablony dokumentů? */
  sablonyUlozene: boolean;
  viditelnost: Viditelnost;
};

const vyplneno = (v: unknown) => typeof v === "string" && v.trim().length > 0;

export function polozkyZaciname(v: StavVstup): PolozkaZaciname[] {
  const f = v.firma;
  const sazba = parseFloat(v.hodinovaSazba.replace(",", "."));
  const vse: PolozkaZaciname[] = [
    {
      id: "firma",
      nazev: "Údaje firmy",
      popis: "Název, IČO, adresa a zkratka – tisknou se na doklady a ze zkratky je číslo zakázky.",
      cil: "service_basic",
      hotovo: POLE_SEKCE.service_basic.every(([k]) => vyplneno(f[k])),
      dulezitost: "nutne",
      akce: "Doplnit údaje",
    },
    {
      id: "kontakt",
      nazev: "Telefon a e-mail servisu",
      popis: "Zákazník je uvidí na dokladech i v odkazu na stav zakázky.",
      cil: "service_contact",
      hotovo: POLE_SEKCE.service_contact.every(([k]) => vyplneno(f[k])),
      dulezitost: "nutne",
      akce: "Doplnit kontakt",
    },
    v.desktop
      ? {
          id: "dokumenty",
          nazev: "Tisk dokumentů (JobiDocs)",
          popis: "Zakázkový a záruční list se tisknou jedním kliknutím, bez dialogu prohlížeče.",
          cil: "orders_tisk_dokumentu",
          hotovo: v.jobiDocsBezi,
          dulezitost: "nutne",
          akce: "Nastavit tisk",
        }
      : {
          id: "dokumenty",
          nazev: "Vzhled dokumentů",
          popis: "Logo a texty na zakázkovém listu a faktuře. Výchozí šablony fungují i bez úprav.",
          cil: "documents_sablony",
          hotovo: v.sablonyUlozene,
          dulezitost: "doporucene",
          akce: "Upravit dokumenty",
        },
    {
      id: "banka",
      nazev: "Bankovní účet",
      popis: "Na faktuře se pak objeví číslo účtu a QR kód pro platbu.",
      cil: "service_contact",
      hotovo: vyplneno(f.bankAccount) || vyplneno(f.iban),
      dulezitost: "doporucene",
      akce: "Doplnit účet",
    },
    {
      id: "sazba",
      nazev: "Hodinová sazba",
      popis: "Předvyplní se u práce účtované po hodinách, technik ji nemusí psát.",
      cil: "orders_prace",
      hotovo: Number.isFinite(sazba) && sazba > 0,
      dulezitost: "doporucene",
      akce: "Nastavit sazbu",
    },
    {
      id: "tym",
      nazev: "Kolegové v týmu",
      popis: "Každý uvidí stejné zakázky a v historii je poznat, kdo co udělal.",
      cil: "service_team",
      hotovo: (v.clenu ?? 1) > 1,
      dulezitost: "doporucene",
      akce: "Pozvat kolegu",
    },
    {
      id: "sms",
      nazev: "Číslo pro SMS",
      popis: "Zákazník dostane SMS, že má zařízení hotové – z čísla vašeho servisu.",
      cil: "service_sms",
      hotovo: v.smsCislo,
      dulezitost: "doporucene",
      akce: "Nastavit SMS",
    },
  ];
  // Jen to, co uživatel smí otevřít – technik nemá co dělat s pozváním kolegů.
  return vse.filter((p) => smiVidet(p.cil, v.viditelnost));
}

export type StavStranky = "hotovo" | "chybi" | "doporuceno";
export type StavPodsekci = Partial<Record<SettingsSubsection, StavStranky>>;

/**
 * Stav stránky pro tečku v navigaci: chybí-li něco nutného → „chybi“,
 * chybí-li jen doporučené → „doporuceno“, jinak „hotovo“.
 */
export function stavPodsekci(polozky: PolozkaZaciname[]): StavPodsekci {
  const out: StavPodsekci = {};
  for (const p of polozky) {
    const ted = p.hotovo ? "hotovo" : p.dulezitost === "nutne" ? "chybi" : "doporuceno";
    const pred = out[p.cil];
    const poradi: Record<StavStranky, number> = { hotovo: 0, doporuceno: 1, chybi: 2 };
    out[p.cil] = !pred || poradi[ted] > poradi[pred] ? ted : pred;
  }
  return out;
}
