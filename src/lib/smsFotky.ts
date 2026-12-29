/**
 * Fotky zákazníků v SMS chatu (MMS přijaté přes iPhone servisu).
 *
 * Bucket `sms-fotky` je neveřejný. Podepsat odkaz smí jen ten, kdo vidí
 * zprávu, ke které fotka patří (migrace 20270304140000_sms_fotky.sql).
 */
import { devWarn } from "./devLog";
import { getTypedSupabaseClient } from "./typedSupabase";

export const BUCKET_SMS_FOTEK = "sms-fotky";
/** Text zprávy, ve které byla jen fotka (píše ho databáze, sms_fotka_dokonci). */
export const JEN_FOTKA = "[Fotka]"; // bez-prekladu: hodnota z databáze
export const PLATNOST_S = 3600;
const REZERVA_MS = 5 * 60_000;

export type SmsFotka = { id: string; sirka: number; vyska: number; url: string | null };
type Radek = { id: string; message_id: string; cesta: string; sirka: number; vyska: number };

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- tabulka není v generovaných typech
export type KlientFotek = { from: (tabulka: string) => any; storage: { from: (bucket: string) => any } };

/** Podepsané odkazy: stejná adresa = prohlížeč fotku nestahuje znovu. */
const podpisy = new Map<string, { url: string; platiDo: number }>();

/** Fotky konverzace podle zprávy. `null` = nepovedlo se načíst (dosavadní fotky se nemají zahodit). */
export async function nactiSmsFotky(
  conversationId: string,
  klient = getTypedSupabaseClient() as unknown as KlientFotek | null,
): Promise<Map<string, SmsFotka[]> | null> {
  if (!klient) return null;
  try {
    const { data, error } = await klient
      .from("sms_fotky")
      .select("id, message_id, cesta, sirka, vyska, sms_messages!inner(conversation_id)")
      .eq("sms_messages.conversation_id", conversationId)
      .order("created_at", { ascending: false })
      .order("poradi", { ascending: false })
      .limit(500);
    if (error) throw error;
    const radky = ((data ?? []) as Radek[]).reverse();
    const ted = Date.now();
    const chybi = radky.map((r) => r.cesta).filter((c) => (podpisy.get(c)?.platiDo ?? 0) - REZERVA_MS < ted);
    if (chybi.length) {
      const { data: odkazy, error: chyba } = await klient.storage.from(BUCKET_SMS_FOTEK).createSignedUrls(chybi, PLATNOST_S);
      if (chyba) devWarn("[smsFotky] podpis", chyba); // bez-prekladu: konzole
      for (const o of (odkazy ?? []) as { path?: string | null; signedUrl?: string | null }[]) {
        if (o?.path && o.signedUrl) podpisy.set(o.path, { url: o.signedUrl, platiDo: ted + PLATNOST_S * 1000 });
      }
    }
    const podleZpravy = new Map<string, SmsFotka[]>();
    for (const r of radky) {
      const f = { id: r.id, sirka: r.sirka, vyska: r.vyska, url: podpisy.get(r.cesta)?.url ?? null };
      podleZpravy.set(r.message_id, [...(podleZpravy.get(r.message_id) ?? []), f]);
    }
    return podleZpravy;
  } catch (e) {
    devWarn("[smsFotky] načtení", e); // bez-prekladu: konzole
    return null;
  }
}

/** Velikost náhledu v bublině: známá předem, ať vlákno po načtení fotky neposkočí. */
export function velikostNahledu(sirka: number, vyska: number, max = 240): { width: number; height: number } {
  const pomer = Math.min(1, max / Math.max(sirka, vyska, 1));
  return { width: Math.max(48, Math.round(sirka * pomer)), height: Math.max(48, Math.round(vyska * pomer)) };
}
