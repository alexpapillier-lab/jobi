import { zeptejSe } from "../../lib/potvrzeni";
import { useCallback } from "react";
import { supabase } from "../../lib/supabaseClient";
import { showToast } from "../../components/Toast";
import type { CekajiciOdmena, RucniOdmena } from "../../lib/odmeny";
import { kc, type Prehled, type Radek } from "./typy";
import { tr } from "../../i18n/preklad";

/** Zápisy nad jednotlivými odměnami: schvalování, úpravy řádků, zamítnutí. */
export function useOdmenyAkce(activeServiceId: string | null, data: Prehled | null, nacti: () => Promise<void>) {
  const rozhodni = useCallback(async (r: RucniOdmena, stav: "schvaleno" | "zamitnuto", duvod?: string) => {
    if (!supabase || !data?.admin) return false;
    // deno-lint-ignore no-explicit-any
    const { data: zmenene, error } = await (supabase as any).from("odmeny_rucni")
      .update({ stav, duvod_zamitnuti: stav === "zamitnuto" ? (duvod?.trim() || null) : null })
      .eq("id", r.id).select("id");
    if (error) { showToast(tr("Uložení selhalo: {message}", { message: error.message }), "error"); return false; }
    if (!zmenene?.length) { showToast(tr("Odměna se nezměnila – nemáte k tomu oprávnění, nebo ji mezitím někdo smazal."), "error"); void nacti(); return false; }
    showToast(stav === "schvaleno" ? tr("Odměna pro {jmeno} schválena.", { jmeno: r.jmeno }) : tr("Odměna zamítnuta."), "success");
    void nacti();
    return true;
  }, [data, nacti]);

  const smazRucni = useCallback(async (r: RucniOdmena) => {
    if (!supabase) return;
    if (!await zeptejSe(tr("Smazat ruční odměnu „{pravidlo}“ ({castka})?", { pravidlo: r.pravidlo, castka: kc(r.castka) }))) return;
    // deno-lint-ignore no-explicit-any
    const { data: smazane, error } = await (supabase as any).from("odmeny_rucni").delete().eq("id", r.id).select("id");
    if (error) { showToast(tr("Smazání selhalo: {message}", { message: error.message }), "error"); return; }
    if (!Array.isArray(smazane) || smazane.length === 0) showToast(tr("Odměnu už nejde smazat – mezitím ji někdo schválil."), "error");
    void nacti();
  }, [nacti]);

  const zapniAutoSchvalovani = useCallback(async (userId: string, jmeno: string) => {
    if (!supabase || !activeServiceId || !data?.admin) return;
    // deno-lint-ignore no-explicit-any
    const { error } = await (supabase as any).from("odmeny_auto_schvaleni")
      .upsert({ service_id: activeServiceId, user_id: userId, nastavil: data.ja }, { onConflict: "service_id,user_id", ignoreDuplicates: true });
    if (error) { showToast(tr("Uložení selhalo: {message}", { message: error.message }), "error"); return; }
    showToast(tr("Další ruční odměny – {jmeno} se budou schvalovat automaticky. Vypnout jde v Nastavení → Odměny za opravy.", { jmeno }), "success");
    void nacti();
  }, [activeServiceId, data, nacti]);

  const ulozUpravu = useCallback(async (r: Radek, zmena: { userId?: string | null; vyrazeno?: boolean; nabidnuto?: boolean | null }) => {
    if (!supabase || !activeServiceId || !data?.admin) return;
    const userId = zmena.userId === undefined ? (r.prepsano ? r.userId : null) : zmena.userId;
    const vyrazeno = zmena.vyrazeno ?? r.vyrazeno;
    const nabidnuto = zmena.nabidnuto === undefined ? (r.nabidnutoPrepsano ? r.nabidnuto : null) : zmena.nabidnuto;
    // deno-lint-ignore no-explicit-any
    const tab = (supabase as any).from("odmeny_upravy");
    const { error } = userId === null && !vyrazeno && nabidnuto === null
      ? await tab.delete().eq("ticket_id", r.ticketId).eq("polozka_id", r.polozkaId)
      : await tab.upsert({ service_id: activeServiceId, ticket_id: r.ticketId, polozka_id: r.polozkaId, user_id: userId, vyrazeno, nabidnuto, updated_by: data.ja, updated_at: new Date().toISOString() }, { onConflict: "ticket_id,polozka_id" });
    if (error) { showToast(tr("Uložení selhalo: {message}", { message: error.message }), "error"); return; }
    void nacti();
  }, [activeServiceId, data, nacti]);

  /* Čeká na vydání: zamítnutí = odmeny_upravy.vyrazeno (jako Vyřadit u
     započtených řádků), po vydání se odměna nezapočte. Posílá se jen vyrazeno
     a poznámka – upsert mění jen poslané sloupce, takže přepsaný příjemce
     a příznak nabídnuto zůstanou. */
  const zamitniCekajici = useCallback(async (c: CekajiciOdmena, vyrazeno: boolean, duvod?: string) => {
    if (!supabase || !activeServiceId || !data?.admin) return false;
    // deno-lint-ignore no-explicit-any
    const tab = (supabase as any).from("odmeny_upravy");
    const { error } = !vyrazeno && !c.prepsano && !c.nabidnutoPrepsano
      ? await tab.delete().eq("ticket_id", c.ticketId).eq("polozka_id", c.polozkaId)
      : await tab.upsert({ service_id: activeServiceId, ticket_id: c.ticketId, polozka_id: c.polozkaId, vyrazeno, poznamka: vyrazeno ? (duvod?.trim() || null) : null, updated_by: data.ja, updated_at: new Date().toISOString() }, { onConflict: "ticket_id,polozka_id" });
    if (error) { showToast(tr("Uložení selhalo: {message}", { message: error.message }), "error"); return false; }
    showToast(vyrazeno ? tr("Odměna zamítnuta – po vydání se nezapočte.") : tr("Odměna vrácena – po vydání se připíše."), "success");
    void nacti();
    return true;
  }, [activeServiceId, data, nacti]);

  return { rozhodni, smazRucni, zapniAutoSchvalovani, ulozUpravu, zamitniCekajici };
}

export type AkceOdmen = ReturnType<typeof useOdmenyAkce>;
