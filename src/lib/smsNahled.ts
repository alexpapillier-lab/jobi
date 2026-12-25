/**
 * Náhled SMS tak, jak skutečně odejde: stejná funkce jako na serveru
 * (`rozborSms` z `_shared/sms.ts`) – podpis servisu, STOP v první zprávě
 * (obojí podle Nastavení → SMS), GSM-7 / rozšířené znaky / Unicode a počet segmentů.
 */
import { useEffect, useState } from "react";
import { supabase } from "./supabaseClient";
import { nactiServiceConfig, UDALOST_ZMENY_CONFIGU } from "./serviceSettingsSync";
import { doplnkySmsZConfigu, SMS_MAX_BODY_LENGTH, type DoplnkySms, type RozborSms } from "../../supabase/functions/_shared/sms";
import { tr } from "../i18n/preklad";
export {
  rozborSms,
  DOVETEK_STOP,
  KLIC_DOPLNKU_SMS,
  VYCHOZI_DOPLNKY_SMS,
  MAX_DELKA_PODPISU,
  MAX_DELKA_DOVETKU,
  doplnkySmsZConfigu,
  doplnkyPovinne,
  chybaVlastnihoPodpisu,
  chybaVlastnihoDovetku,
  normalizujDoplnek,
  nazevDoPodpisu,
  type RozborSms,
  type DoplnkySms,
  type UcelSms,
} from "../../supabase/functions/_shared/sms";

/** Hláška serveru (`hlaskaPrilisDlouha` v `_shared/sms.ts`) v jazyce rozhraní; shodu hlídá test. */
export function hlaskaPrilisDlouha(r: Pick<RozborSms, "znaku">): string {
  return tr("Zpráva je po doplnění podpisu servisu a odhlášení příliš dlouhá ({znaku} znaků, max. {max}). Zkraťte ji prosím.", { znaku: r.znaku, max: SMS_MAX_BODY_LENGTH });
}

export type SmsNastaveni = {
  nazev: string;
  doplnky: DoplnkySms;
  /** Nastavení servisu se nenačetlo: `doplnky` jsou výchozí, stačí na náhled, ale nesmí se uložit. */
  nenacteno: boolean;
};

/**
 * Název servisu do SMS (obchodní název z údajů firmy, jinak název servisu)
 * a nastavení podpisu a dovětku STOP – totéž, co čte server
 * (`smsNastaveniServisu`). Po uložení nastavení v této záložce se obnoví.
 */
export function useSmsNastaveni(serviceId: string | null | undefined): SmsNastaveni | null {
  const [stav, setStav] = useState<SmsNastaveni | null>(null);
  const [verze, setVerze] = useState(0);
  useEffect(() => {
    if (!serviceId || typeof window === "undefined") return;
    const h = (e: Event) => {
      if ((e as CustomEvent<{ serviceId?: string }>).detail?.serviceId === serviceId) setVerze((v) => v + 1);
    };
    window.addEventListener(UDALOST_ZMENY_CONFIGU, h);
    return () => window.removeEventListener(UDALOST_ZMENY_CONFIGU, h);
  }, [serviceId]);
  useEffect(() => {
    if (!serviceId || !supabase) return;
    let zruseno = false;
    const client = supabase;
    void (async () => {
      const [nactene, servis] = await Promise.all([
        nactiServiceConfig(serviceId),
        client.from("services").select("name").eq("id", serviceId).maybeSingle(),
      ]);
      const config = nactene.stav === "ok" ? nactene.config : null;
      const zFirmy = typeof config?.companyData?.name === "string" ? config.companyData.name.trim() : "";
      const jmeno = (servis.data as { name?: unknown } | null)?.name;
      const zeServisu = typeof jmeno === "string" ? jmeno.trim() : "";
      if (!zruseno) setStav({ nazev: zFirmy || zeServisu, doplnky: doplnkySmsZConfigu(config as Record<string, unknown> | null), nenacteno: nactene.stav === "chyba" });
    })();
    return () => { zruseno = true; };
  }, [serviceId, verze]);
  return stav;
}

/** Název servisu do SMS: obchodní název z údajů firmy, jinak název servisu (jako server). */
export function useNazevServisuProSms(serviceId: string | null | undefined): string | null {
  return useSmsNastaveni(serviceId)?.nazev ?? null;
}
