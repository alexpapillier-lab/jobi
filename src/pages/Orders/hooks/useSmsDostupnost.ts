/**
 * Má servis aktivní SMS číslo (service_phone_numbers)? Vyneseno z Orders.tsx.
 */
import { useCallback, useEffect, useState } from "react";
import { useObnovaPoVypadku } from "../../../hooks/useObnovaPoVypadku";
import { supabase } from "../../../lib/supabaseClient";

export function useSmsDostupnost(activeServiceId: string | null): boolean {
  const [smsActivatedForService, setSmsActivatedForService] = useState(false);
  // Výpadek není „servis nemá SMS“ – jinak by tlačítka SMS zmizela až do obnovení stránky.
  const [selhalo, setSelhalo] = useState(false);
  const [pokus, setPokus] = useState(0);
  useObnovaPoVypadku("sms-dostupnost", selhalo, useCallback(() => setPokus((n) => n + 1), []));
  useEffect(() => {
    if (!activeServiceId || !supabase) {
      setSmsActivatedForService(false);
      setSelhalo(false);
      return;
    }
    let zruseno = false;
    void supabase
      .from("service_phone_numbers")
      .select("id")
      .eq("service_id", activeServiceId)
      .eq("active", true)
      .maybeSingle()
      .then(({ data, error }) => {
        if (zruseno) return;
        setSelhalo(!!error);
        if (!error) setSmsActivatedForService(!!data);
      });
    return () => { zruseno = true; };
  }, [activeServiceId, pokus]);

  return smsActivatedForService;
}
