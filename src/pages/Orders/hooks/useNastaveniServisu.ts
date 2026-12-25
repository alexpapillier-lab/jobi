/**
 * Nastavení servisu (service_settings.config) do stavu stránky Zakázky:
 * první načtení, ruční událost jobsheet:ui-updated i realtime.
 * Vyneseno z Orders.tsx beze změny obsahu; názvy stavů zůstávají.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { nastavTypyZarizeni } from "../../../lib/typyZarizeniCache";
import { supabase } from "../../../lib/supabaseClient";
import { mergeServiceConfig, nactiServiceConfig, subscribeServiceConfig } from "../../../lib/serviceSettingsSync";
import { prevezmiZpusobyServisu } from "../../../lib/handoffOptions";
import { presunMistniMoznosti, setDeviceOptions, sjednotMoznosti, type DeviceOptions } from "../../../lib/deviceOptions";
import { typyZarizeniZConfigu, type TypZarizeni } from "../../../../supabase/functions/_shared/obory";
import { VYCHOZI_ZAOKROUHLENI_PRACE, normalizujZaokrouhleni } from "../../../lib/usekyPrace";
import { type SablonaKontroly, normalizujSablony } from "../../../lib/kontrolniSeznamy";
import { type NahradniZarizeni, normalizujNahradni } from "../../../lib/zapujcka";
import { normalizujSlevy, type PrednastavenaSleva } from "../../../lib/prednastaveneSlevy";
import { VYCHOZI_KDY_ODMENY, normalizujOdmeny, type KdyOdmeny, type PravidloOdmeny } from "../../../lib/odmeny";
import { normalizujSkryteSekce, type SkrytelnaSekce } from "../../../lib/sekceDetailu";
import { normalizujNastaveniZasilek, type NastaveniZasilek } from "../../../lib/zasilky";
import { KLIC_DNI_VE_STAVU, VYPNUTO_DNI_VE_STAVU, normalizujDniVeStavu, type NastaveniDniVeStavu } from "../../../lib/dniVeStavu";

export function useNastaveniServisu(activeServiceId: string | null) {
  const serviceIdRef = useRef(activeServiceId);
  useEffect(() => {
    serviceIdRef.current = activeServiceId;
  }, [activeServiceId]);
  const [ordersShowClaimsInList, setOrdersShowClaimsInList] = useState(false);
  /** Hodinová sazba servisu (Kč/h) pro položku „Hodinová práce“; null = nenastavena. */
  const [hodinovaSazba, setHodinovaSazba] = useState<number | null>(null);
  /** Krok zaokrouhlení naměřeného času na hodinovou práci (service_settings.config.zaokrouhleni_prace). */
  const [zaokrouhleniPrace, setZaokrouhleniPrace] = useState<number>(VYCHOZI_ZAOKROUHLENI_PRACE);
  /** Šablony kontroly po opravě (service_settings.config.kontrolniSeznamy, jinak výchozí). */
  const [kontrolniSeznamy, setKontrolniSeznamy] = useState<SablonaKontroly[]>(() => normalizujSablony(undefined));
  /** Stálý seznam náhradních zařízení servisu (service_settings.config.nahradniZarizeni). */
  const [nahradniZarizeni, setNahradniZarizeni] = useState<NahradniZarizeni[]>([]);
  /** Stopky na zakázce – volitelné (service_settings.config.cas_na_oprave). */
  const [casNaOpraveZapnuto, setCasNaOpraveZapnuto] = useState(false);
  /** Přidělování technika (config.pridelovani_technika, výchozí zapnuto). Servis s jedním technikem si ho vypne. */
  const [pridelovaniTechnika, setPridelovaniTechnika] = useState(true);
  /** Přednastavené slevy (config.prednastavene_slevy) – tlačítka u ceny oprav v detailu. */
  const [prednastaveneSlevy, setPrednastaveneSlevy] = useState<PrednastavenaSleva[]>([]);
  /** Aktivní pravidla odměn (config.odmeny) – u opravy, na kterou sedí, se nabízí příznak „nabídnuto navíc“. */
  const [pravidlaOdmen, setPravidlaOdmen] = useState<PravidloOdmeny[]>([]);
  /** Kdy se odměna připíše (config.odmeny.kdy) – věta u „Nabídnuto navíc“ v příjmu. */
  const [kdyOdmen, setKdyOdmen] = useState<KdyOdmeny>(VYCHOZI_KDY_ODMENY);
  /** Sekce detailu, které si servis vypnul (config.skryte_sekce_detailu). */
  const [skryteSekce, setSkryteSekce] = useState<Set<SkrytelnaSekce>>(() => new Set());
  /** Modul Přesuny mezi pobočkami (config.zasilky): karta „Kde je zakázka“ a štítek místa v seznamu. */
  const [zasilkyZapnuty, setZasilkyZapnuty] = useState(false);
  const [nastaveniZasilek, setNastaveniZasilek] = useState<NastaveniZasilek>(() => normalizujNastaveniZasilek(undefined));
  /** Dlouho ve stavu (config.dni_ve_stavu): štítek „V tomto stavu N dní“ v seznamu a detailu. */
  const [nastaveniDniVeStavu, setNastaveniDniVeStavu] = useState<NastaveniDniVeStavu>(VYPNUTO_DNI_VE_STAVU);
  /** Chat týmu (config.chat) – kvůli položce „Sdílet do chatu“ v detailu. */
  const [chatZapnuty, setChatZapnuty] = useState(true);
  /** Typy zařízení a jejich pole (config.typyZarizeni), včetně archivovaných – kvůli starým zakázkám. */
  const [typyZarizeni, setTypyZarizeni] = useState<TypZarizeni[]>([]);
  /** Nabídka stavu zařízení a příslušenství (config.deviceOptions), společná pro celý servis. */
  const [moznostiZarizeni, setMoznostiZarizeni] = useState<DeviceOptions>({ deviceConditions: [], deviceAccessories: [] });
  /* Nastavení servisu do stavu stránky. Jedno místo pro první načtení,
     ruční událost i realtime – dřív to byly dvě skoro stejné kopie a na
     realtime se zapomnělo. Kvůli tomu se nově přidané náhradní zařízení
     v otevřené aplikaci v detailu zakázky vůbec neobjevilo: stránka
     Zakázky zůstává připojená a config si nikdy znovu nenačetla. */
  const pouzijConfigServisu = useCallback((config: any) => {
    setOrdersShowClaimsInList(!!config?.orders_show_claims_in_list);
    setHodinovaSazba(typeof config?.hodinova_sazba === "number" ? config.hodinova_sazba : null);
    setZaokrouhleniPrace(normalizujZaokrouhleni(config?.zaokrouhleni_prace));
    setKontrolniSeznamy(normalizujSablony(config?.kontrolniSeznamy));
    setNahradniZarizeni(normalizujNahradni(config?.nahradniZarizeni));
    setCasNaOpraveZapnuto(config?.cas_na_oprave === true);
    setPridelovaniTechnika(config?.pridelovani_technika !== false);
    setChatZapnuty(config?.chat !== false);
    setPrednastaveneSlevy(normalizujSlevy(config?.prednastavene_slevy));
    const odmeny = normalizujOdmeny(config?.odmeny);
    setPravidlaOdmen(odmeny.pravidla.filter((p) => p.aktivni));
    setKdyOdmen(odmeny.kdy);
    setSkryteSekce(normalizujSkryteSekce(config?.skryte_sekce_detailu));
    setZasilkyZapnuty(config?.zasilky === true);
    setNastaveniZasilek(normalizujNastaveniZasilek(config ?? undefined));
    setNastaveniDniVeStavu(normalizujDniVeStavu(config?.[KLIC_DNI_VE_STAVU]));
    const typy = typyZarizeniZConfigu(config, true);
    setTypyZarizeni(typy);
    nastavTypyZarizeni(serviceIdRef.current, typy);
    if (config && typeof config === "object") {
      const moznosti = sjednotMoznosti(config.deviceOptions, null);
      // Místní cache (localStorage) se tu nepřepisuje: dokud se seznamy
      // z tohoto počítače nepřenesou do servisu, byly by ztracené.
      setMoznostiZarizeni(moznosti);
    }
  }, []);

  const nactiConfigServisu = useCallback(() => {
    if (!activeServiceId || !supabase) return;
    nactiServiceConfig(activeServiceId)
      .then(async (r) => {
        const config = r.stav === "ok" ? r.config : undefined;
        pouzijConfigServisu(config);
        if (r.stav === "chyba") return;
        prevezmiZpusobyServisu(activeServiceId, config);
        // Seznamy z tohoto počítače jednou přenést do servisu (nic se neztratí).
        const spojene = await presunMistniMoznosti(activeServiceId, config, (patch) => mergeServiceConfig(activeServiceId, patch));
        setMoznostiZarizeni(spojene);
        setDeviceOptions(spojene);
      })
      .catch(() => {});
  }, [activeServiceId, pouzijConfigServisu]);

  useEffect(() => {
    if (!activeServiceId || !supabase) {
      setOrdersShowClaimsInList(false);
      return;
    }
    nactiConfigServisu();
  }, [activeServiceId, nactiConfigServisu]);

  useEffect(() => {
    window.addEventListener("jobsheet:ui-updated" as any, nactiConfigServisu);
    return () => window.removeEventListener("jobsheet:ui-updated" as any, nactiConfigServisu);
  }, [nactiConfigServisu]);

  // Změna nastavení odjinud (jiný počítač, druhá záložka, kolega) se projeví hned.
  useEffect(() => {
    if (!activeServiceId) return;
    return subscribeServiceConfig(activeServiceId, (config) => {
      prevezmiZpusobyServisu(activeServiceId, config);
      pouzijConfigServisu(config);
    }, "orders");
  }, [activeServiceId, pouzijConfigServisu]);

  return {
    ordersShowClaimsInList,
    hodinovaSazba,
    zaokrouhleniPrace,
    kontrolniSeznamy,
    nahradniZarizeni,
    casNaOpraveZapnuto,
    pridelovaniTechnika,
    prednastaveneSlevy,
    pravidlaOdmen,
    kdyOdmen,
    skryteSekce,
    zasilkyZapnuty,
    nastaveniZasilek,
    nastaveniDniVeStavu,
    chatZapnuty,
    typyZarizeni,
    moznostiZarizeni,
  };
}
