import { useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";
import { showToast } from "../components/Toast";

/**
 * Nové (nepotvrzené) rezervace z webu: počet pro odznak u Kalendáře
 * a upozornění, když přijde nová – ať je obsluha uvidí, i když Kalendář
 * nemá otevřený. Dřív toast hlásil jen panel v Kalendáři.
 */
export function useNoveRezervace(serviceId: string | null): number {
  const [pocet, setPocet] = useState(0);
  useEffect(() => {
    if (!serviceId || !supabase) { setPocet(0); return; }
    const sb = supabase;
    let zruseno = false;
    const nacti = async () => {
      // Tabulky mimo vygenerované typy se dotazují jako jinde v aplikaci.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { count, error } = await (sb.from("bookings") as any).select("id", { count: "exact", head: true }).eq("service_id", serviceId).eq("status", "new");
      if (!zruseno && !error) setPocet(count ?? 0);
    };
    void nacti();
    const kanal = sb
      .channel(`bookings-odznak:${serviceId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "bookings", filter: `service_id=eq.${serviceId}` }, (p) => {
        if (p.eventType === "INSERT") {
          const jmeno = (p.new as { customer_name?: unknown })?.customer_name;
          showToast(typeof jmeno === "string" && jmeno.trim() ? `Nová rezervace z webu: ${jmeno.trim().slice(0, 60)}` : "Nová rezervace z webu", "info");
        }
        void nacti();
      })
      .subscribe();
    const onZmena = () => void nacti();
    window.addEventListener("jobsheet:rezervace-zmena", onZmena);
    const interval = window.setInterval(() => void nacti(), 5 * 60_000);
    return () => {
      zruseno = true;
      void sb.removeChannel(kanal);
      window.removeEventListener("jobsheet:rezervace-zmena", onZmena);
      window.clearInterval(interval);
    };
  }, [serviceId]);
  return pocet;
}
