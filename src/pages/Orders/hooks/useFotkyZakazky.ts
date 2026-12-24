import { useCallback, useState, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import { supabase } from "../../../lib/supabaseClient";
import { deleteDiagnosticPhotoFromStorage, isDiagnosticPhotoStorageUrl, uploadDiagnosticPhotoWithWatermark } from "../../../lib/diagnosticPhotosStorage";
import { nahratFotky } from "../../../lib/nahratFotky";
import { reportSilent } from "../../../lib/reportError";
import { normalizeError } from "../../../utils/errorNormalizer";
import { showToast } from "../../../components/Toast";
import { tr, trN } from "../../../i18n/preklad";
import type { TicketEx } from "../typy";

export type PoleFotek = "diagnosticPhotos" | "diagnosticPhotosBefore";
const SLOUPEC = { diagnosticPhotos: "diagnostic_photos", diagnosticPhotosBefore: "diagnostic_photos_before" } as const;

type Vstup = {
  activeServiceId: string | null;
  serviceName: string | null;
  cloudTicketsRef: MutableRefObject<TicketEx[]>;
  setCloudTickets: Dispatch<SetStateAction<TicketEx[]>>;
  setNahravam: Dispatch<SetStateAction<boolean>>;
  ulozDiagnostikuZakazky: (ticketId: string, patch: { diagnostic_photos?: string[]; diagnostic_photos_before?: string[] }, hned: boolean) => Promise<boolean>;
};

export type FotkaKeSmazani = { zakazka: { id: string }; pole: PoleFotek; url: string };
export type NahrajFotkyZakazky = (zakazka: { id: string; code?: string }, pole: PoleFotek, soubory: File[]) => Promise<void>;

/**
 * Nahrání fotek k existující zakázce a jejich zápis hned po nahrání.
 *
 * Dřív se odkazy jen přidaly na obrazovku a uložily se s detailem. Kdo zakázku
 * během nahrávání zavřel nebo přešel na jinou, o fotky přišel: soubory
 * v úložišti byly, ale zakázka o nich nevěděla.
 */
export function useFotkyZakazky({ activeServiceId, serviceName, cloudTicketsRef, setCloudTickets, setNahravam, ulozDiagnostikuZakazky }: Vstup) {
  const [keSmazani, setKeSmazani] = useState<FotkaKeSmazani | null>(null);

  /** Fotky zakázky teď: mezitím mohla přibýt z telefonu nebo od kolegy. */
  const dosavadniFotky = useCallback(async (id: string, pole: PoleFotek): Promise<string[]> => {
    const znama = cloudTicketsRef.current.find((t) => t.id === id);
    if (znama || !supabase) return znama?.[pole] ?? [];
    const { data, error } = await (supabase.from("tickets") as any).select(SLOUPEC[pole]).eq("id", id).single();
    if (error) throw error;
    return data?.[SLOUPEC[pole]] ?? [];
  }, [cloudTicketsRef]);

  /** Potvrzené smazání. Nejdřív zakázka, soubor až potom: po výpadku nesmí zůstat odkaz na smazanou fotku. */
  const smazFotku = useCallback(async () => {
    if (!keSmazani) return;
    const { zakazka, pole, url } = keSmazani;
    const zbyva = (await dosavadniFotky(zakazka.id, pole)).filter((u) => u !== url);
    const zapis = ulozDiagnostikuZakazky(zakazka.id, { [SLOUPEC[pole]]: zbyva }, true);
    setCloudTickets((prev) => prev.map((t) => (t.id === zakazka.id ? { ...t, [pole]: (t[pole] ?? []).filter((u) => u !== url) } : t)));
    setKeSmazani(null);
    if (!isDiagnosticPhotoStorageUrl(url) || !(await zapis)) return;
    // Nesmazaný soubor zůstane v úložišti bez zakázky – člověku to nevadí, ale ať se o tom ví.
    await deleteDiagnosticPhotoFromStorage(supabase, url).catch((error) =>
      reportSilent({ code: "orders.photo_delete_failed", error, source: "useFotkyZakazky.smazFotku" }));
  }, [keSmazani, dosavadniFotky, setCloudTickets, ulozDiagnostikuZakazky]);

  const nahrajFotky = useCallback<NahrajFotkyZakazky>(async (zakazka, pole, soubory) => {
    const klient = supabase;
    if (!klient || !activeServiceId || soubory.length === 0) return;
    setNahravam(true);
    try {
      const { urls, chyb, chyba } = await nahratFotky(soubory, (f) =>
        uploadDiagnosticPhotoWithWatermark(klient, activeServiceId, zakazka.id, f, { cislo: zakazka.code, servis: serviceName }));
      if (urls.length > 0) {
        const dosavadni = await dosavadniFotky(zakazka.id, pole);
        void ulozDiagnostikuZakazky(zakazka.id, { [SLOUPEC[pole]]: [...dosavadni, ...urls] }, true);
        setCloudTickets((prev) => prev.map((t) => (t.id === zakazka.id ? { ...t, [pole]: [...(t[pole] ?? []), ...urls] } : t)));
      }
      if (chyb > 0 && urls.length === 0) {
        showToast(tr("Nahrání fotky se nezdařilo: {err}", { err: normalizeError(chyba) || tr("neznámá chyba") }), "error");
      } else if (chyb > 0) {
        showToast(trN(chyb, "{n} fotka se nenahrála, ostatní jsou uložené. Přidejte ji znovu.", "{n} fotky se nenahrály, ostatní jsou uložené. Přidejte je znovu.", "{n} fotek se nenahrálo, ostatní jsou uložené. Přidejte je znovu."), "error");
      }
    } catch (err) {
      showToast(tr("Nahrání fotky se nezdařilo: {err}", { err: normalizeError(err) || tr("neznámá chyba") }), "error");
    } finally {
      setNahravam(false);
    }
  }, [activeServiceId, serviceName, dosavadniFotky, setCloudTickets, setNahravam, ulozDiagnostikuZakazky]);

  return { nahrajFotky, keSmazani, setKeSmazani, smazFotku };
}
