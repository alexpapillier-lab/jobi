/**
 * Zápis přijaté platby – jedna cesta pro celý Owner.
 *
 *  - Povinnost z faktury  → RPC jobi_platba_prijmi (idempotentní klíč, částečná
 *    úhrada i přeplatek do kreditu, audit na serveru).
 *  - Ruční evidence       → INSERT do `platby` (unikát servis + měsíc). Žádný upsert:
 *    existující záznam se nikdy nepřepíše, druhý pokus skončí „už zapsáno“.
 *
 * Nic se nemaže. Oprava zapsané platby je v původní evidenci (Platby → Původní
 * evidence) nebo stornem úhrady faktury; návrh auditované opravy je v docs/OWNER_2.md.
 */
import { supabase } from "../../lib/supabaseClient";
import { prijmoutPlatbu } from "../../lib/fakturyJobi";
import { jeDemo } from "../demoRezim";
import type { Povinnost } from "./model";

export type VysledekZapisu =
  | { ok: true; zprava: string; opakovani: boolean }
  | { ok: false; zprava: string; trvale: boolean };

export type Zapis = { povinnost: Povinnost; castka: number; prijato: string; poznamka: string; klic: string };

/** Kontroly před odesláním – vrací text chyby nebo null. */
export function zkontroluj(z: Pick<Zapis, "castka" | "prijato">, dnes: Date): string | null {
  if (!Number.isFinite(z.castka) || z.castka <= 0) return "Zadejte kladnou částku.";
  if (z.castka > 1_000_000) return "Částka je nepravděpodobně vysoká – zkontrolujte ji.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(z.prijato)) return "Zadejte datum přijetí.";
  const zitra = new Date(dnes.getFullYear(), dnes.getMonth(), dnes.getDate() + 1);
  if (new Date(`${z.prijato}T00:00:00`) >= zitra) return "Datum přijetí nemůže být v budoucnosti.";
  return null;
}

const kc = (n: number) => `${n.toLocaleString("cs-CZ")} Kč`;

export async function zapsatPlatbu(z: Zapis): Promise<VysledekZapisu> {
  const p = z.povinnost;
  if (jeDemo()) {
    await new Promise((r) => setTimeout(r, 400));
    return { ok: true, opakovani: false, zprava: `Ukázka: platba ${kc(z.castka)} za ${p.nazev} (${p.obdobi}) by se zapsala. Nic se neuložilo.` };
  }
  try {
    if (p.faktura) {
      const r = await prijmoutPlatbu({ castka: z.castka, prijato: z.prijato, fakturaId: p.faktura.id, klic: z.klic, poznamka: z.poznamka || null });
      if (r?.opakovani) return { ok: true, opakovani: true, zprava: `Platba už byla zapsaná dřív (stejný požadavek) – nic se nezdvojilo.` };
      const casti = [`Přijato ${kc(z.castka)} k faktuře ${p.faktura.cislo}.`];
      if (r?.zbyva && r.zbyva > 0) casti.push(`Zbývá doplatit ${kc(r.zbyva)}.`);
      if (r?.kredit && r.kredit > 0) casti.push(`Přeplatek ${kc(r.kredit)} je v kreditu servisu.`);
      return { ok: true, opakovani: false, zprava: casti.join(" ") };
    }
    if (p.uhrazeno > 0) {
      return { ok: false, trvale: true, zprava: "Za tento měsíc už je v evidenci platba. Ruční evidence má jeden záznam na měsíc – doplatek zapište opravou v Původní evidenci nebo vystavte fakturu." };
    }
    if (!supabase) return { ok: false, trvale: true, zprava: "Supabase není nastavený." };
    const kdo = (await supabase.auth.getSession()).data.session?.user.id ?? null;
    const sb = supabase as unknown as { from: (t: string) => { insert: (r: Record<string, unknown>) => PromiseLike<{ error: { code?: string; message: string } | null }> } };
    const { error } = await sb.from("platby").insert({
      service_id: p.serviceId, obdobi: p.obdobi, castka: z.castka,
      // Datum přijetí peněz (poledne místního času, ať se den neposune přes UTC).
      zaplaceno_at: new Date(`${z.prijato}T12:00:00`).toISOString(),
      poznamka: z.poznamka || null,
      created_by: kdo,
    });
    if (error?.code === "23505") return { ok: true, opakovani: true, zprava: "Platba za tento měsíc už je zapsaná – nic se nezdvojilo. Obnovte data." };
    if (error && /fetch|network|Load failed|timeout/i.test(error.message)) return { ok: false, trvale: false, zprava: "Spojení se serverem selhalo. Zkuste to znovu – platba se nezapíše dvakrát." };
    if (error) return { ok: false, trvale: error.code === "42501", zprava: error.code === "42501" ? "Zápis odmítnut – nejste přihlášený jako majitel Jobi." : `Zápis se nepodařil: ${error.message}` };
    const castecne = p.ocekavano !== null && z.castka < p.ocekavano;
    return { ok: true, opakovani: false, zprava: `Zapsáno ${kc(z.castka)} za ${p.obdobi} (${p.nazev}).${castecne ? ` Částečně – chybí ${kc((p.ocekavano ?? 0) - z.castka)}.` : ""}` };
  } catch (e) {
    // Síť: klíč zůstává, opakování je bezpečné (faktura: idempotentní klíč; evidence: unikát).
    const m = e instanceof Error ? e.message : String(e);
    const sit = /fetch|network|síť|timeout|Load failed/i.test(m);
    return { ok: false, trvale: !sit, zprava: sit ? `Spojení selhalo (${m}). Zkuste to znovu – platba se nezapíše dvakrát.` : `Zápis se nepodařil: ${m}` };
  }
}
