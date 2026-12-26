/**
 * Jednorázové oznámení „Jobi má nový vzhled“.
 *
 * Nový vzhled se stal výchozím pro všechny. Kdo ho dostal, aniž si ho sám
 * zapnul, uvidí jednou nenápadnou hlášku s tím, kde se vrací starý. Že ji
 * viděl, se uloží do osobních voleb (`app.vzhledOznamen`), takže se na jeho
 * dalším zařízení neukáže znovu.
 *
 * Neukáže se:
 *   - tomu, kdo si vzhled výslovně zvolil (`app.vzhled`), ani tomu, kdo měl
 *     nový vzhled zapnutý už dřív (`app.novyVzhled: true`) – pro ně se nic
 *     nezměnilo;
 *   - účtům založeným až po změně – starý vzhled nikdy neviděli.
 */
import { STORAGE_KEYS } from "../constants/storageKeys";
import { showPersistentToast } from "../components/Toast";
import { volbaVzhledu } from "./novyVzhled";
import { tr } from "../i18n/preklad";

/** Od kdy je nový vzhled výchozí. Účty založené později oznámení nedostanou. */
export const NOVY_VZHLED_VSEM_OD = "2026-12-24T00:00:00Z";

/** Čistá podmínka kvůli testům. `app` je část `app` uložených voleb. */
export function maSeOznamitNovyVzhled(app: unknown, ucetZalozen: string | null | undefined): boolean {
  const a = app && typeof app === "object" ? (app as Record<string, unknown>) : {};
  if (volbaVzhledu(a) !== undefined) return false;
  if (a.novyVzhled === true) return false;
  if (a.vzhledOznamen === true) return false;
  const zalozen = ucetZalozen ? Date.parse(ucetZalozen) : NaN;
  if (!Number.isFinite(zalozen)) return false;
  return zalozen < Date.parse(NOVY_VZHLED_VSEM_OD);
}

function nactiVolby(): Record<string, unknown> {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.UI_SETTINGS);
    const p = raw ? JSON.parse(raw) : {};
    return p && typeof p === "object" ? (p as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Zapíše „viděl“ sloučením do uložených voleb – ostatní volby zůstávají. */
function zapisOznameno(): void {
  try {
    const volby = nactiVolby();
    const app = volby.app && typeof volby.app === "object" ? (volby.app as Record<string, unknown>) : {};
    localStorage.setItem(STORAGE_KEYS.UI_SETTINGS, JSON.stringify({ ...volby, app: { ...app, vzhledOznamen: true } }));
    window.dispatchEvent(new CustomEvent("jobsheet:ui-updated"));
  } catch {
    /* bez úložiště se hláška ukáže i příště – nic horšího */
  }
}

let ukazanoVTetoRelaci = false;

/** Volá se po stažení osobních voleb. Hlášku ukáže nejvýš jednou. */
export function oznamNovyVzhled(ucetZalozen: string | null | undefined): void {
  if (ukazanoVTetoRelaci) return;
  if (!maSeOznamitNovyVzhled(nactiVolby().app, ucetZalozen)) return;
  ukazanoVTetoRelaci = true;
  zapisOznameno();
  showPersistentToast(tr("Jobi má nový vzhled"), "info", {
    subtitle: tr("Ke starému se kdykoli vrátíte v Nastavení → Rozhraní."),
    actionLabel: tr("Otevřít nastavení"),
    onAction: () => {
      window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "settings", subsection: "appearance_ui" } }));
    },
    silent: true,
  });
}
