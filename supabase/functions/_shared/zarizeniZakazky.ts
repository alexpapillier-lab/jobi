/**
 * Název zařízení na zakázce – jedno místo pro portál, automatizace, faktury,
 * připomínky i aplikaci.
 *
 * Aplikace název ukládá do `title` (viz src/pages/Orders/mapovani.ts) a stejně
 * ho i ukazuje. `device_label` mají vyplněný jen starší zakázky; kdo četl jen
 * ten, dostal u nových zakázek prázdno.
 */

type Radek = {
  title?: string | null;
  device_label?: string | null;
  device_brand?: string | null;
  device_model?: string | null;
};

/** Náhradní názvy, které zakázka dostane, když zařízení nikdo nevyplnil. */
const NAHRADNI = new Set(["nová zakázka", "importovaná zakázka", "zakázka"]);

/** Sloupce, které `nazevZarizeniZakazky` potřebuje v selectu. */
export const SLOUPCE_ZARIZENI = "title, device_label, device_brand, device_model";

export function nazevZarizeniZakazky(z: Radek): string {
  const t = (v: string | null | undefined) => (v ?? "").trim();
  const title = t(z.title);
  if (title && !NAHRADNI.has(title.toLowerCase())) return title;
  return t(z.device_label) || [t(z.device_brand), t(z.device_model)].filter(Boolean).join(" ");
}
