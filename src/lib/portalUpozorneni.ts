/**
 * Upozornění v aplikaci, když zákazník v portálu schválí nebo zamítne
 * nabídku nebo podepíše převzetí.
 *
 * Realtime na `ticket_portal_events` (INSERT, jen otevřený servis). Událost
 * zapisuje jen edge funkce portal-ticket, aplikace tyhle typy zapsat nesmí
 * (politika z migrace 20270106090000), takže upozornění nejde podvrhnout
 * kolegou. Kód zakázky se dočte přes RLS: zakázku z pobočky, kam člen
 * nesmí, nedostane – a pak se neukáže ani upozornění.
 *
 * E-mail servisu je zvlášť a volitelný (supabase/functions/_shared/portalUpozorneni.ts).
 */
import { supabase } from "./supabaseClient";
import { jeUdalostUpozorneni, textUpozorneni, type UdalostUpozorneni } from "../../supabase/functions/_shared/portalUpozorneni";

export type PortalUpozorneni = {
  eventId: string;
  ticketId: string;
  udalost: UdalostUpozorneni;
};

/** Z řádku realtime vybere jen události, na které se upozorňuje. */
export function udalostZRadku(row: unknown, serviceId: string): PortalUpozorneni | null {
  if (!row || typeof row !== "object") return null;
  const r = row as Record<string, unknown>;
  if (r.service_id !== serviceId) return null;
  if (typeof r.id !== "string" || typeof r.ticket_id !== "string") return null;
  if (!jeUdalostUpozorneni(r.type)) return null;
  return { eventId: r.id, ticketId: r.ticket_id, udalost: r.type };
}

export function textProUpozorneni(u: Pick<PortalUpozorneni, "udalost">, kod: string | null): string {
  return textUpozorneni({ udalost: u.udalost, kod });
}

/** Typ bubliny: zamítnutí je informace, ne úspěch. */
export function typBubliny(u: UdalostUpozorneni): "success" | "info" {
  return u === "quote_rejected" ? "info" : "success";
}

/** Kód zakázky, kterou člen smí vidět; null = nesmí (jiná pobočka) nebo není. */
export async function kodZakazky(ticketId: string): Promise<{ kod: string | null } | null> {
  if (!supabase) return null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).from("tickets").select("code").eq("id", ticketId).is("deleted_at", null).maybeSingle();
  if (error || !data) return null;
  return { kod: typeof data.code === "string" && data.code ? data.code : null };
}

/** Odběr událostí portálu pro servis. Vrací odhlášení. */
export function sledujPortalUpozorneni(serviceId: string, onUdalost: (u: PortalUpozorneni) => void): () => void {
  if (!supabase) return () => {};
  const videne = new Set<string>();
  const channel = supabase
    .channel(`portal-upozorneni:${serviceId}`)
    .on(
      "postgres_changes",
      { event: "INSERT", schema: "public", table: "ticket_portal_events", filter: `service_id=eq.${serviceId}` },
      (p: { new?: unknown }) => {
        const u = udalostZRadku(p?.new, serviceId);
        if (!u || videne.has(u.eventId)) return;
        videne.add(u.eventId);
        onUdalost(u);
      },
    )
    .subscribe();
  return () => {
    void supabase?.removeChannel(channel);
  };
}
