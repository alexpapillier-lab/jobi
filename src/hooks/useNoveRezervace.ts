import { useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";
import { showToast } from "../components/Toast";
import { tr } from "../i18n/preklad";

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
    // Ohlášené změny zákazníka (čas záznamu) – další úprava řádku je neopakuje.
    const ohlasene = new Set<string>();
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
        const radek = (p.new ?? {}) as { customer_name?: unknown; historie?: unknown };
        const jmeno = typeof radek.customer_name === "string" && radek.customer_name.trim() ? radek.customer_name.trim().slice(0, 60) : null;
        if (p.eventType === "INSERT") {
          showToast(jmeno ? tr("Nová rezervace z webu: {jmeno}", { jmeno }) : tr("Nová rezervace z webu"), "info");
        } else if (p.eventType === "UPDATE" && Array.isArray(radek.historie) && radek.historie.length > 0) {
          // Zákazník sám změnil rezervaci přes odkaz z e-mailu (právě teď, ne stará změna).
          const z = radek.historie[radek.historie.length - 1] as { at?: string; akce?: string };
          if (z?.at && !ohlasene.has(z.at) && Date.now() - new Date(z.at).getTime() < 2 * 60_000) {
            ohlasene.add(z.at);
            showToast(z.akce === "zrusil" ? tr("{kdo} zrušil rezervaci", { kdo: jmeno ?? tr("Zákazník") }) : tr("{kdo} změnil termín rezervace – potvrďte ho v Kalendáři", { kdo: jmeno ?? tr("Zákazník") }), "info");
          }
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
