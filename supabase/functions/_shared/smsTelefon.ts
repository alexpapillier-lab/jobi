/**
 * Kdo a komu píše z aplikace Jobi SMS. Telefon se prokazuje klíčem z párování
 * a pošle jen id konverzace nebo zakázky; servis, příjemce a zakázku určí
 * databáze (sms_app_prijemce), která zároveň hlídá přepínač a pobočku telefonu.
 *
 * Bez Deno API, aby to šlo testovat z vitest (src/lib/smsTelefon.test.ts).
 */
import { HLASKA_CIZI_POBOCKA } from "./smsPristupZakazky.ts";

export type KlientPrijemce = {
  rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { code?: string } | null }>;
};
export type PrijemceTelefonu =
  | { ok: true; serviceId: string; to: string; ticketId: string | null; customerName: string | null; pobocka: string | null }
  | { ok: false; status: number; telo: { error: string; code: string } };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ne = (status: number, code: string, error: string): PrijemceTelefonu => ({ ok: false, status, telo: { error, code } });

export async function prijemceTelefonu(svc: KlientPrijemce, telo: Record<string, unknown>): Promise<PrijemceTelefonu> {
  const { klic_brany: klic, konverzace, zakazka, idempotency_key: opakovani } = telo;
  const id = konverzace ?? zakazka;
  // Klíč opakování je u telefonu povinný: na slabém signálu žádost opakuje sám.
  if (typeof klic !== "string" || !klic || klic.length > 200 || (konverzace != null && zakazka != null)
    || typeof id !== "string" || !UUID.test(id) || typeof opakovani !== "string" || !UUID.test(opakovani)) {
    return ne(400, "vstup", "Zprávu nejde odeslat. Aktualizujte aplikaci Jobi SMS.");
  }
  const { data, error } = await svc.rpc("sms_app_prijemce", { p_klic: klic, p_konverzace: konverzace ?? null, p_zakazka: zakazka ?? null });
  if (error?.code === "28000") return ne(401, "nesparovano", "Telefon není spárovaný se servisem.");
  const p = data as { stav?: string; service_id?: string; telefon?: string; ticket_id?: string | null; jmeno?: string | null; pobocka?: string | null } | null;
  if (error || !p) return ne(503, "pozdeji", "Zprávu teď nejde odeslat. Zkuste to prosím za chvíli.");
  if (p.stav === "ok" && p.service_id && p.telefon) {
    return { ok: true, serviceId: p.service_id, to: p.telefon, ticketId: p.ticket_id ?? null, customerName: p.jmeno?.slice(0, 200) || null, pobocka: p.pobocka || null };
  }
  if (p.stav === "vypnuto") return ne(403, "vypnuto", "Chaty v telefonu jsou vypnuté. Zapíná je majitel nebo správce v Jobi v Nastavení → SMS.");
  if (p.stav === "zamceno") return ne(403, "zamceno", "Servis teď nemá aktivní SMS, zprávy z něj neodcházejí.");
  if (p.stav === "cizi") return ne(403, "pobocka", HLASKA_CIZI_POBOCKA);
  return ne(404, "nenalezeno", "Konverzace nebo zakázka už není dostupná.");
}
