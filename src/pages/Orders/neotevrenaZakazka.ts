/**
 * Proč se zakázka z odkazu (faktura, zákazník, kalendář) neotevřela.
 *
 * Dřív se vždycky hlásilo „nejspíš byla smazána“ – i při výpadku spojení
 * nebo když zakázka jen patří jiné pobočce, než která je zvolená v liště.
 */
import { tr } from "../../i18n/preklad";
export function procNejdeOtevrit(p: { vypadek: boolean; nalezena: boolean; pobocka: string | null }): { text: string; druh: "error" | "info" } {
  if (p.nalezena) {
    return {
      text: p.pobocka ? tr("Zakázka patří pobočce {pobocka}. Přepněte pobočku a otevřete ji znovu.", { pobocka: p.pobocka }) : tr("Zakázka nepatří zvolené pobočce. Přepněte na všechny pobočky a otevřete ji znovu."),
      druh: "info",
    };
  }
  if (p.vypadek) return { text: tr("Zakázku se nepodařilo načíst. Zkontrolujte připojení a zkuste to znovu."), druh: "error" };
  return { text: tr("Zakázka nebyla nalezena – nejspíš byla smazána."), druh: "info" };
}
