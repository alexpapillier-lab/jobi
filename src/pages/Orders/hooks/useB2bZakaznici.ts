import { useEffect, useState } from "react";
import { supabase } from "../../../lib/supabaseClient";
import { fetchAllPages } from "../../../lib/fetchAllPages";
import { zakaznikJeB2b } from "../../../../supabase/functions/_shared/kategorieZarizeni";

const PRAZDNA: ReadonlySet<string> = new Set();

/**
 * Id karet zákazníků, které platí za B2B (zakaznikJeB2b – příznak na kartě,
 * nebo „B2B“ ve jméně či firmě), pro filtr „B2B zákazník“ v seznamu zakázek.
 * Načte se jen se zapnutým filtrem a jen kandidáti (příznak nebo „b2b“
 * v textu), ne celý adresář; přesné pravidlo pak rozhodne v prohlížeči.
 */
export function useB2bZakaznici(serviceId: string | null, zapnuto: boolean): ReadonlySet<string> {
  const [ids, setIds] = useState<ReadonlySet<string>>(PRAZDNA);
  useEffect(() => {
    if (!serviceId || !zapnuto || !supabase) {
      setIds(PRAZDNA);
      return;
    }
    let zruseno = false;
    const klient = supabase;
    void fetchAllPages<{ id: string; b2b: boolean | null; name: string | null; company: string | null }>((od, do_) =>
      (klient as any)
        .from("customers")
        .select("id,b2b,name,company")
        .eq("service_id", serviceId)
        .or("b2b.eq.true,name.ilike.*b2b*,company.ilike.*b2b*")
        .order("id")
        .range(od, do_),
    ).then(({ data, error }) => {
      if (zruseno || error) return;
      setIds(new Set(data.filter((c) => zakaznikJeB2b(c.b2b, c.name, c.company)).map((c) => c.id)));
    });
    return () => {
      zruseno = true;
    };
  }, [serviceId, zapnuto]);
  return ids;
}
