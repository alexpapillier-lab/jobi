import { useEffect, useState } from "react";
import { supabase } from "../../lib/supabaseClient";
import { showToast } from "../../components/Toast";
import { textChyby } from "../../utils/errorNormalizer";
import { rezimZRadku, type RezimStrankovani } from "../Orders/serverovySeznam";

/**
 * Owner panel → vybraný servis: režim seznamu zakázek (serverové stránkování,
 * docs/SERVEROVE_STRANKOVANI.md). Jen pro majitele aplikace – databáze zápis
 * nikomu jinému nepustí (nastav_serverove_strankovani kontroluje je_root_owner),
 * servis ani jeho admin přepínač nevidí.
 */
const VOLBY: { rezim: RezimStrankovani; nazev: string; popis: string }[] = [
  { rezim: "vypnuto", nazev: "Vypnuto", popis: "Seznam jako dřív – celý v prohlížeči." },
  { rezim: "stin", nazev: "Stín", popis: "Seznam jako dřív, server se ptá stejně a rozdíly zapíše do logu chyb (bez osobních údajů)." },
  { rezim: "zapnuto", nazev: "Zapnuto", popis: "Stránka a počty ze serveru, celý seznam se nestahuje." },
];

export function StrankovaniPanel({ serviceId }: { serviceId: string }) {
  const [rezim, setRezim] = useState<RezimStrankovani | null>(null);
  const [uklada, setUklada] = useState(false);

  useEffect(() => {
    setRezim(null);
    if (!supabase) return;
    let zruseno = false;
    void (supabase.from("serverove_strankovani") as any)
      .select("rezim")
      .eq("service_id", serviceId)
      .maybeSingle()
      .then(({ data, error }: { data: unknown; error: unknown }) => {
        if (zruseno) return;
        if (error) showToast(`Režim seznamu se nepodařilo načíst: ${textChyby(error)}`, "error");
        setRezim(rezimZRadku(data));
      });
    return () => { zruseno = true; };
  }, [serviceId]);

  const nastav = async (novy: RezimStrankovani) => {
    if (!supabase || novy === rezim) return;
    setUklada(true);
    try {
      const { error } = await (supabase.rpc as any)("nastav_serverove_strankovani", { p_service: serviceId, p_rezim: novy });
      if (error) throw error;
      setRezim(novy);
      showToast(`Seznam zakázek: ${VOLBY.find((v) => v.rezim === novy)?.nazev ?? novy}`, "success");
    } catch (e) {
      showToast(`Režim seznamu se nepodařilo změnit: ${textChyby(e)}`, "error");
    } finally {
      setUklada(false);
    }
  };

  return (
    <div data-testid="strankovani-panel" style={{ marginTop: 14, padding: 12, border: "1px solid var(--border)", borderRadius: 10 }}>
      <div style={{ fontWeight: 700, fontSize: 13 }}>Serverové stránkování seznamu zakázek</div>
      <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4 }}>
        Jen pro tento servis. Servis ani jeho admin přepínač nevidí. Změna platí hned v otevřených aplikacích a nic se neztratí.
      </div>
      <div role="radiogroup" aria-label="Režim seznamu zakázek" style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 10 }}>
        {VOLBY.map((v) => (
          <label key={v.rezim} style={{ display: "flex", gap: 8, alignItems: "flex-start", fontSize: 13, cursor: uklada || rezim === null ? "wait" : "pointer" }}>
            <input
              type="radio"
              name={`strankovani-${serviceId}`}
              checked={rezim === v.rezim}
              disabled={uklada || rezim === null}
              onChange={() => void nastav(v.rezim)}
            />
            <span>
              <strong>{v.nazev}</strong>
              <span style={{ color: "var(--muted)" }}> – {v.popis}</span>
            </span>
          </label>
        ))}
      </div>
    </div>
  );
}
