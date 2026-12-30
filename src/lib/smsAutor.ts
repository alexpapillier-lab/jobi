/**
 * Kdo poslal SMS: jméno člena, „Automaticky“, nebo pobočka telefonu s Jobi SMS.
 * Zapisuje to databáze (migrace 20270315100000_sms_kdo_poslal.sql); starší zprávy autora nemají.
 */
import { useEffect, useRef, useState } from "react";
import { getTypedSupabaseClient } from "./typedSupabase";
import { nactiPrezdivkyClenu } from "./profilyClenu";
import { autorProOstatni, rootOwnerId } from "./rootOwner";
import { stavSmsText } from "./smsPrehled";
import { tr } from "../i18n/preklad";

export type AutorSms = { poslal?: string | null; poslal_jak?: string | null; poslal_telefon?: string | null };

/** null = neví se (zpráva z doby, kdy se to ještě nezapisovalo). */
export function popisAutoraSms(m: AutorSms, jmena: Record<string, string>, mojeId: string | null, root: string | null = rootOwnerId()): string | null {
  if (m.poslal_jak === "automaticky") return tr("Automaticky");
  if (m.poslal_jak === "telefon") return m.poslal_telefon ? tr("Z telefonu {pobocka}", { pobocka: m.poslal_telefon }) : tr("Z telefonu");
  if (m.poslal_jak !== "clovek") return null;
  if (m.poslal && jmena[m.poslal]) return autorProOstatni(m.poslal, mojeId, root) ? jmena[m.poslal] : tr("Systém");
  if (m.poslal && m.poslal === mojeId) return tr("Vy");
  // Majitel aplikace se ostatním neukazuje, stejně jako v historii zakázky.
  if (m.poslal && !autorProOstatni(m.poslal, mojeId, root)) return tr("Systém");
  return tr("Kolega bez přezdívky");
}

/** Přezdívky autorů zobrazených zpráv; každý člen se načítá jen jednou. */
export function useJmenaAutoru(serviceId: string | null, zpravy: AutorSms[]): Record<string, string> | null {
  const [jmena, setJmena] = useState<{ servis: string | null; mapa: Record<string, string> }>({ servis: null, mapa: {} });
  const zeptano = useRef<{ servis: string | null; ids: Set<string> }>({ servis: null, ids: new Set() });
  const klic = [...new Set(zpravy.map((z) => z.poslal).filter((x): x is string => !!x))].sort().join(",");
  useEffect(() => {
    if (zeptano.current.servis !== serviceId) zeptano.current = { servis: serviceId, ids: new Set() };
    const { ids } = zeptano.current;
    const nove = klic.split(",").filter((id) => id && !ids.has(id));
    if (!serviceId || nove.length === 0) return;
    nove.forEach((id) => ids.add(id));
    nactiPrezdivkyClenu(serviceId, nove)
      .catch(() => ({}) as Record<string, string>)
      .then((nactene) => {
        if (zeptano.current.servis !== serviceId) return;
        // I bez přezdívky: klíč s prázdnou hodnotou říká, že už se ví.
        const doplnek = Object.fromEntries(nove.map((id) => [id, nactene[id] ?? ""]));
        setJmena((p) => ({ servis: serviceId, mapa: { ...(p.servis === serviceId ? p.mapa : {}), ...doplnek } }));
      });
  }, [serviceId, klic]);
  return jmena.servis === serviceId ? jmena.mapa : null;
}

export type SmsVHistorii = { id: string; action: "sms"; changed_by: string | null; created_at: string; details: Record<string, unknown>; nickname: null };
type RadekSms = AutorSms & { id: string; body: string; sent_at: string; status: string | null; chyba_kod: string | null };

export function smsDoHistorie(radky: RadekSms[]): SmsVHistorii[] {
  return radky.map((r) => {
    const stav = stavSmsText(r.status, r.chyba_kod);
    const neodeslo = stav.druh === "nedoruceno" || stav.druh === "zruseno";
    return {
      id: `sms-${r.id}`, action: "sms", changed_by: r.poslal ?? null, created_at: r.sent_at, nickname: null,
      details: { titulek: neodeslo ? tr("SMS zákazníkovi · {stav}", { stav: stav.text }) : tr("SMS zákazníkovi"), popis: r.body, autor: { poslal: r.poslal, poslal_jak: r.poslal_jak, poslal_telefon: r.poslal_telefon } },
    };
  });
}

/** Odeslané SMS k zakázce. Je to doplněk: když se nenačtou, historie se ukáže i bez nich. */
export async function nactiSmsHistorie(ticketId: string): Promise<SmsVHistorii[]> {
  try {
    const client = getTypedSupabaseClient();
    if (!client) return [];
    const { data, error } = await client
      .from("sms_messages")
      .select("id, body, sent_at, status, chyba_kod, poslal, poslal_jak, poslal_telefon")
      .eq("zakazka_id", ticketId)
      .eq("direction", "outbound")
      .order("sent_at", { ascending: false })
      .limit(200);
    if (error) throw error;
    return smsDoHistorie(data ?? []);
  } catch (e) {
    console.warn("[Orders] SMS do historie se nenačetly", e);
    return [];
  }
}
