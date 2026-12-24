import { odebirejZmeny } from "../lib/zivyOdber";
import { useCallback, useEffect, useRef, useState } from "react";
import { getTypedSupabaseClient } from "../lib/typedSupabase";
import { reportSilent } from "../lib/reportError";
import { naSmsPrecteno } from "../lib/smsPrecteni";
import { nactiSmsPrehled, type KlientPrehledu, type SmsPrehledRadek } from "../lib/smsPrehled";

/**
 * Seznam SMS konverzací pro sekci „Zákazníci – SMS“ v chatu. Jen aktivní
 * (nearchivované) z `sms_prehled` – žádný vlastní dotaz na SMS tabulky.
 * Načítá se, jen když je sekce vidět; po nové SMS a po přečtení znovu
 * (s prodlevou, ať série doručenek nespustí řadu dotazů).
 */
export function useSmsVChatu(serviceId: string | null, aktivni: boolean) {
  const [radky, setRadky] = useState<SmsPrehledRadek[]>([]);
  const [nacitam, setNacitam] = useState(false);
  const [chyba, setChyba] = useState(false);

  const nacist = useCallback(async () => {
    const c = getTypedSupabaseClient() as unknown as KlientPrehledu | null;
    if (!serviceId || !c) return;
    try {
      const r = await nactiSmsPrehled(c, serviceId, false);
      setRadky(r);
      setChyba(false);
    } catch (error) {
      setChyba(true);
      reportSilent({ code: "sms.prehled_failed", error, source: "useSmsVChatu" });
    } finally {
      setNacitam(false);
    }
  }, [serviceId]);

  // Jiný servis = prázdný seznam, ne cizí řádky z minula.
  const minulyServis = useRef(serviceId);
  useEffect(() => {
    if (minulyServis.current !== serviceId) {
      minulyServis.current = serviceId;
      setRadky([]);
    }
  }, [serviceId]);

  useEffect(() => {
    if (!aktivni || !serviceId) return;
    setNacitam(true);
    void nacist();
    const c = getTypedSupabaseClient();
    if (!c) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const znovu = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void nacist(), 400);
    };
    const odhlasPrecteni = naSmsPrecteno(({ conversationId }) => {
      setRadky((prev) => prev.map((r) => (r.id === conversationId && r.neprectene ? { ...r, neprectene: 0 } : r)));
      znovu();
    });
    const odhlasit = odebirejZmeny(`chat_sms:${serviceId}`, (kanal) => kanal
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "sms_messages" }, znovu)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "sms_messages" }, (p) => {
        if ((p.new as { status?: string | null })?.status) znovu();
      }), znovu);
    return () => {
      if (timer) clearTimeout(timer);
      odhlasPrecteni();
      odhlasit();
    };
  }, [aktivni, serviceId, nacist]);

  return { radky, nacitam, chyba, nacist };
}
