/**
 * Zápis přijaté platby – jedna cesta pro celý Owner.
 *
 *  - Povinnost z faktury  → RPC jobi_platba_prijmi (idempotentní klíč, částečná
 *    úhrada i přeplatek do kreditu, audit na serveru).
 *  - Ruční evidence, celá částka → INSERT do `platby` (unikát servis + měsíc). Žádný upsert:
 *    existující záznam se nikdy nepřepíše, druhý pokus skončí „už zapsáno“.
 *  - Ruční evidence, menší částka → RPC owner_platba_cast (část; měsíc je zaplacený až
 *    po doplacení). Doplatek ke staršímu částečnému záznamu → owner_oprav_platbu
 *    s automatickým důvodem „Doplatek …“ (audit). Bez nasazené migrace se chová postaru.
 *
 * Nic se nemaže bez důvodu: oprava a zrušení zapsané platby jdou přes opravitPlatbu
 * (owner_oprav_platbu, povinný důvod, audit v platby_audit) nebo stornem úhrady faktury.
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
type Rpc = { rpc: (f: string, a: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { code?: string; message: string } | null }> };
const nenasazeno = (e: { code?: string; message: string }) => e.code === "PGRST202" || /Could not find the function|schema cache/i.test(e.message);
const chybaSite = (m: string) => /fetch|network|Load failed|timeout/i.test(m);
function prelozRpc(e: { code?: string; message: string }): VysledekZapisu {
  if (chybaSite(e.message)) return { ok: false, trvale: false, zprava: "Spojení se serverem selhalo. Zkuste to znovu – platba se nezapíše dvakrát." };
  if (e.code === "42501") return { ok: false, trvale: true, zprava: "Zápis odmítnut – nejste přihlášený jako majitel Jobi." };
  return { ok: false, trvale: true, zprava: e.message };
}

/** Oprava nebo zrušení ruční platby měsíce s povinným důvodem (audit). castka null = zrušit. */
export async function opravitPlatbu(a: { serviceId: string; obdobi: string; castka: number | null; zaplaceno: string | null; duvod: string; klic: string }): Promise<VysledekZapisu> {
  if (jeDemo()) {
    await new Promise((r) => setTimeout(r, 300));
    return { ok: true, opakovani: false, zprava: `Ukázka: platba by se ${a.castka === null ? "zrušila" : `opravila na ${kc(a.castka)}`} s důvodem v auditu. Nic se neuložilo.` };
  }
  if (!supabase) return { ok: false, trvale: true, zprava: "Supabase není nastavený." };
  const { data, error } = await (supabase as unknown as Rpc).rpc("owner_oprav_platbu", { p_service_id: a.serviceId, p_obdobi: a.obdobi, p_castka: a.castka, p_zaplaceno: a.zaplaceno, p_duvod: a.duvod, p_klic: a.klic });
  if (error) return nenasazeno(error) ? { ok: false, trvale: true, zprava: "Auditovaná oprava ještě není na serveru (čeká na migraci). Opravu zatím proveďte v Platby → Původní evidence." } : prelozRpc(error);
  const r = data as { opakovani?: boolean; zruseno?: boolean } | null;
  if (r?.opakovani) return { ok: true, opakovani: true, zprava: "Oprava už byla zapsaná (stejný požadavek)." };
  return { ok: true, opakovani: false, zprava: r?.zruseno ? `Platba za ${a.obdobi} zrušena. Původní hodnoty i důvod zůstávají v historii.` : `Platba za ${a.obdobi} opravena na ${kc(a.castka ?? 0)}. Původní hodnota i důvod jsou v historii.` };
}

/** Zrušit chybně zapsanou část platby (jen dokud měsíc není zaplacený). */
export async function zrusitCastPlatby(id: string, duvod: string): Promise<VysledekZapisu> {
  if (jeDemo()) return { ok: true, opakovani: false, zprava: "Ukázka: část platby by se zrušila. Nic se neuložilo." };
  if (!supabase) return { ok: false, trvale: true, zprava: "Supabase není nastavený." };
  const { error } = await (supabase as unknown as Rpc).rpc("owner_platba_cast_zrus", { p_id: id, p_duvod: duvod });
  return error ? prelozRpc(error) : { ok: true, opakovani: false, zprava: "Část platby zrušena (zůstává v historii s důvodem)." };
}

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
    if (!supabase) return { ok: false, trvale: true, zprava: "Supabase není nastavený." };
    const rpc = supabase as unknown as Rpc;
    // Doplatek ke staršímu částečnému záznamu: auditovaná oprava částky měsíce.
    if (p.evidence) {
      if (p.zbyva <= 0) return { ok: false, trvale: true, zprava: "Měsíc je zaplacený. Změnu zapište jako opravu platby s důvodem." };
      const nova = Math.round((p.evidence.castka + z.castka) * 100) / 100;
      const r = await opravitPlatbu({ serviceId: p.serviceId, obdobi: p.obdobi, castka: nova, zaplaceno: z.prijato, duvod: `Doplatek ${kc(z.castka)} přijatý ${z.prijato}${z.poznamka ? ` (${z.poznamka})` : ""}`, klic: z.klic });
      if (!r.ok || r.opakovani) return r;
      return { ok: true, opakovani: false, zprava: `Doplatek ${kc(z.castka)} zapsán – za ${p.obdobi} je teď ${kc(nova)}${p.ocekavano !== null && nova < p.ocekavano ? `, chybí ${kc(p.ocekavano - nova)}` : ""}.` };
    }
    // Menší částka nebo další část: část platby – měsíc se označí jako zaplacený až po doplacení.
    if ((p.casti?.length ?? 0) > 0 || (p.ocekavano !== null && z.castka < p.ocekavano)) {
      const { data, error } = await rpc.rpc("owner_platba_cast", { p_service_id: p.serviceId, p_obdobi: p.obdobi, p_castka: z.castka, p_prijato: z.prijato, p_poznamka: z.poznamka || null, p_klic: z.klic });
      if (error && !nenasazeno(error)) return prelozRpc(error);
      if (!error) {
        const r = data as { opakovani?: boolean; zbyva?: number; zaplaceno?: boolean } | null;
        if (r?.opakovani) return { ok: true, opakovani: true, zprava: "Tato část už byla zapsaná (stejný požadavek) – nic se nezdvojilo." };
        return { ok: true, opakovani: false, zprava: r?.zaplaceno ? `Zapsáno ${kc(z.castka)} – ${p.obdobi} je zaplacený (${p.nazev}).` : `Zapsána část ${kc(z.castka)} za ${p.obdobi}. Zbývá ${kc(r?.zbyva ?? 0)} – měsíc bude zaplacený po doplacení.` };
      }
      // Migrace částečných plateb není nasazená → postaru (jeden záznam s menší částkou).
    }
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
