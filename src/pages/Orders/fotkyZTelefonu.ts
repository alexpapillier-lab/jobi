import { supabase, supabaseFetch, supabaseUrl } from "../../lib/supabaseClient";

/**
 * Připojí k založené zakázce fotky nafocené telefonem při příjmu.
 *
 * Při výpadku to po chvíli zkusí ještě jednou. Opakování po ztracené odpovědi
 * projde normálně (server stejnou zakázku přijme znovu), takže 404 je vždycky chyba.
 * Vrací false, když se připojit nepodařilo; volající to musí říct uživateli.
 */
export async function pripojFotkyZTelefonu(token: string, ticketId: string): Promise<boolean> {
  if (!supabase || !supabaseUrl) return false;
  for (let pokus = 0; pokus < 2; pokus++) {
    if (pokus > 0) await new Promise((r) => setTimeout(r, 1500));
    try {
      const authToken = (await supabase.auth.getSession()).data?.session?.access_token;
      if (!authToken) return false;
      const res = await supabaseFetch(`${supabaseUrl.replace(/\/$/, "")}/functions/v1/capture-claim-draft`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${authToken}` },
        body: JSON.stringify({ token, ticketId }),
      });
      if (res.ok) return true;
      console.warn("[createTicket] capture-claim-draft:", res.status);
      if (res.status < 500) return false;
    } catch (e) {
      console.warn("[createTicket] capture-claim-draft:", e);
    }
  }
  return false;
}
