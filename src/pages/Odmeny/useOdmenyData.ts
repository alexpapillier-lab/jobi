import { srozumitelnaChyba } from "../../lib/srozumitelnaChyba";
import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "../../lib/supabaseClient";
import { hraniceMesice, klicMesice, serverNeznaPobocku, sPobockou } from "../../lib/odmeny";
import { zacatekRady, type VyplataZaznam } from "../../lib/odmenyVyplaty";
import { prevedPrehled, type Prehled } from "./typy";

export type StavOdmen = {
  /** Za kterou službu, měsíc a pobočku čísla jsou – tlačítka nesmí zapisovat do jiného. */
  serviceId: string;
  mesic: string;
  pobockaDotazu: string | null;
  /** Za vybranou pobočku (seznamy, žebříček). */
  data: Prehled;
  /** Za celý servis (vyplácení a moje peníze – vyplácí se za celý servis). */
  celek: Prehled;
  vyplaty: VyplataZaznam[];
};

export function useOdmenyData(activeServiceId: string | null, mesic: string, activeBranchId: string | null) {
  const [stav, setStav] = useState<StavOdmen | null>(null);
  const [chyba, setChyba] = useState<string | null>(null);
  const [nacitam, setNacitam] = useState(false);
  /** Při rychlém přepínání pobočky / měsíce platí jen poslední odpověď. */
  const posledniDotaz = useRef(0);

  const nacti = useCallback(async () => {
    if (!supabase || !activeServiceId) return;
    const poradi = ++posledniDotaz.current;
    setNacitam(true);
    setChyba(null);
    const h = hraniceMesice(mesic);
    const zaklad = {
      p_service_id: activeServiceId,
      p_od: h.od.toISOString(),
      p_do: h.do.toISOString(),
      p_tz: Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/Prague",
    };
    // deno-lint-ignore no-explicit-any
    const sb = supabase as any;
    const rpc = (parametry: Record<string, unknown>) => sb.rpc("odmeny_prehled", parametry);
    const [pobocka, vse, vyp] = await Promise.all([
      activeBranchId ? rpc(sPobockou(zaklad, activeBranchId)) : Promise.resolve(null),
      rpc(zaklad),
      sb.from("odmeny_vyplaty")
        .select("user_id, obdobi, castka, vyplaceno_at, odepsano, pokladna_pohyb_id")
        .eq("service_id", activeServiceId)
        .gte("obdobi", zacatekRady(klicMesice(new Date()))),
    ]);
    if (poradi !== posledniDotaz.current) return;
    setNacitam(false);
    // Databáze bez migrace 20261023190000 pobočku nezná: čísla za všechny, a stránka to řekne.
    const pobockaNeumi = !!pobocka?.error && serverNeznaPobocku(pobocka.error);
    const chybaDotazu = vse.error ?? (pobockaNeumi ? null : pobocka?.error);
    if (chybaDotazu) {
      setChyba(srozumitelnaChyba(chybaDotazu.message));
      setStav(null);
      return;
    }
    const celek = prevedPrehled(vse.data, pobockaNeumi);
    const data = pobocka && !pobockaNeumi ? prevedPrehled(pobocka.data) : celek;
    // Bez migrace 20261202100000 nové sloupce nejsou – výplaty dá aspoň přehled.
    const vyplaty: VyplataZaznam[] = vyp.error
      ? celek.vyplaty.map((v) => ({ ...v, odepsano: 0, pokladnaPohybId: null }))
      : ((vyp.data ?? []) as Record<string, unknown>[]).map((v) => ({
        userId: String(v.user_id ?? ""),
        obdobi: String(v.obdobi ?? ""),
        castka: Number(v.castka) || 0,
        vyplacenoAt: String(v.vyplaceno_at ?? ""),
        odepsano: Number(v.odepsano) || 0,
        pokladnaPohybId: typeof v.pokladna_pohyb_id === "string" ? v.pokladna_pohyb_id : null,
      }));
    setStav({ serviceId: activeServiceId, mesic, pobockaDotazu: activeBranchId, data, celek, vyplaty });
  }, [activeServiceId, mesic, activeBranchId]);

  useEffect(() => {
    setStav(null);
    void nacti();
  }, [nacti]);

  const platny = stav && stav.serviceId === activeServiceId && stav.mesic === mesic && stav.pobockaDotazu === activeBranchId ? stav : null;
  return { stav: platny, chyba, nacitam, nacti };
}
