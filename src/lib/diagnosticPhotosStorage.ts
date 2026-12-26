/**
 * Diagnostické fotky v Supabase Storage (bucket diagnostic-photos).
 * Path: {serviceId}/{ticketId}/{uuid}.{ext}
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { addWatermarkToImageBlob, type PopisVodoznaku } from "./diagnosticPhotoWatermark";
import { cestaFotky } from "./podepsaneFotky";
import { tr } from "../i18n/preklad";

/**
 * Náhodné id souboru. `crypto.randomUUID` je až od Safari 15.4, a starší
 * iPhone by na něm při nahrávání fotky tiše spadl – build se přitom hlásí
 * k Safari 14. Stejná pojistka je i na ostatních místech v aplikaci.
 */
function nahodneId(): string {
  return typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}_${Math.random().toString(36).slice(2)}`;
}


/** Jak dlouho smí prohlížeč držet nahraný soubor. Cesty jsou neměnné, tak rok. */
const ROK_V_SEKUNDACH = 31536000;

const BUCKET = "diagnostic-photos";

function getExt(file: File): string {
  const name = file.name?.trim() || "";
  const last = name.split(".").pop()?.toLowerCase();
  if (last && /^[a-z0-9]+$/.test(last)) return last;
  const mime = file.type?.toLowerCase() || "";
  if (mime.includes("png")) return "png";
  if (mime.includes("webp")) return "webp";
  if (mime.includes("gif")) return "gif";
  return "jpg";
}

/**
 * Nahraje soubor do Storage a vrátí URL, která se uloží k zakázce.
 *
 * Tvar `…/object/public/…` zůstává schválně: v databázi to není oprávnění,
 * ale identifikátor souboru (nese cestu v bucketu). Ke zobrazení se z něj
 * pokaždé znovu podepíše krátkodobý odkaz – viz `podepsaneFotky.ts`. Díky
 * tomu nebylo nutné přepisovat odkazy uložené u zakázek ostrých servisů.
 *
 * Volat jen když má zakázka už id (po uložení).
 */
export async function uploadDiagnosticPhoto(
  supabase: SupabaseClient | null,
  serviceId: string,
  ticketId: string,
  file: File
): Promise<string> {
  if (!supabase) throw new Error(tr("Supabase není k dispozici"));
  const ext = getExt(file);
  const path = `${serviceId}/${ticketId}/${nahodneId()}.${ext}`;
  const { error } = await supabase.storage.from(BUCKET).upload(path, file, {
    contentType: file.type || `image/${ext}`,
    // Soubor má v názvu náhodné UUID, takže se jeho obsah nikdy nezmění.
    // Bez tohohle se posílá no-cache a prohlížeč tahá stejnou fotku znovu
    // při každém otevření zakázky.
    cacheControl: `${ROK_V_SEKUNDACH}`,
    upsert: false,
  });
  if (error) throw error;
  const { data } = supabase.storage.from(BUCKET).getPublicUrl(path);
  return data.publicUrl;
}

/**
 * Nahraje soubor do Storage s vodoznakem (číslo zakázky, servis, datum a čas)
 * a vrátí URL pro uložení k zakázce (viz `uploadDiagnosticPhoto`).
 */
export async function uploadDiagnosticPhotoWithWatermark(
  supabase: SupabaseClient | null,
  serviceId: string,
  ticketId: string,
  file: File,
  popis?: PopisVodoznaku
): Promise<string> {
  if (!supabase) throw new Error(tr("Supabase není k dispozici"));
  const watermarked = await addWatermarkToImageBlob(file, popis);
  const f = new File(
    [watermarked],
    (file.name || "photo.jpg").replace(/\.[^.]+$/i, ".jpg") || "photo.jpg",
    { type: "image/jpeg" }
  );
  return uploadDiagnosticPhoto(supabase, serviceId, ticketId, f);
}

/**
 * Smaže soubor ze Storage podle URL (pokud jde o náš bucket).
 * Pokud URL není z našeho Storage, nic nedělá (např. staré base64).
 */
export async function deleteDiagnosticPhotoFromStorage(
  supabase: SupabaseClient | null,
  photoUrl: string
): Promise<void> {
  if (!supabase) return;
  const path = cestaFotky(photoUrl);
  if (!path) return;
  await supabase.storage.from(BUCKET).remove([path]);
}

/**
 * Vrátí true, pokud je URL z našeho bucketu (Storage). Jinak jde o data URL (base64) nebo cizí odkaz.
 */
export function isDiagnosticPhotoStorageUrl(photoUrl: string): boolean {
  return cestaFotky(photoUrl) != null;
}
