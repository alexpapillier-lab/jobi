/**
 * Počet nepřečtených příchozích SMS k otevřené zakázce: konverzace podle
 * ticket_id nebo stejného telefonu zákazníka (sdílené vlákno).
 * Vyneseno z Orders.tsx.
 *
 * Počet se přepočítá z databáze po každém přečtení (událost ze smsPrecteni)
 * i po nové příchozí SMS (realtime), ne až po znovuotevření detailu.
 */
import { odebirejZmeny } from "../../../lib/zivyOdber";
import { useEffect, useState } from "react";
import { getTypedSupabaseClient } from "../../../lib/typedSupabase";
import { normalizePhone } from "../../../lib/phone";
import { naSmsPrecteno } from "../../../lib/smsPrecteni";

export function useSmsNeprecteneDetailu(detailId: string | null, activeServiceId: string | null) {
  const [smsUnreadCount, setSmsUnreadCount] = useState(0);
  const [prepocet, setPrepocet] = useState(0);

  useEffect(() => {
    const client = getTypedSupabaseClient();
    if (!detailId || !activeServiceId || !client) return;
    const odhlasit = odebirejZmeny(`detail_sms_unread:${activeServiceId}:${detailId}`, (kanal) => kanal
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "sms_messages" },
        (payload) => {
          if ((payload.new as { direction?: string })?.direction === "inbound") setPrepocet((n) => n + 1);
        }
      ), () => setPrepocet((n) => n + 1));
    const odhlasPrecteni = naSmsPrecteno(() => setPrepocet((n) => n + 1));
    return () => {
      odhlasPrecteni();
      odhlasit();
    };
  }, [detailId, activeServiceId]);

  // SMS unread on detail header: conv linked by ticket_id OR same customer phone (shared thread)
  useEffect(() => {
    const client = getTypedSupabaseClient();
    if (!detailId || !activeServiceId || !client) {
      setSmsUnreadCount(0);
      return;
    }
    let cancelled = false;
    (async () => {
      const convIdSet = new Set<string>();
      // Konverzace zakázky a telefon zákazníka na sobě nezávisí – oba dotazy
      // naráz, ať otevření detailu nečeká o jedno kolo se serverem déle.
      const [{ data: convsTicket, error: chybaKonverzaci }, { data: tick, error: chybaZakazky }] = await Promise.all([
        client.from("sms_conversations").select("id").eq("ticket_id", detailId),
        client
          .from("tickets")
          .select("customer_phone")
          .eq("id", detailId)
          .eq("service_id", activeServiceId)
          .maybeSingle(),
      ]);
      // Výpadek není „nic nepřečteného“ – zůstane poslední známý počet.
      if (chybaKonverzaci || chybaZakazky) return;
      convsTicket?.forEach((c) => convIdSet.add(c.id));
      const phoneNorm = tick?.customer_phone ? normalizePhone(String(tick.customer_phone)) : null;
      if (phoneNorm) {
        const { data: convPhone, error: chybaTelefonu } = await client
          .from("sms_conversations")
          .select("id")
          .eq("service_id", activeServiceId)
          .eq("customer_phone", phoneNorm)
          .maybeSingle();
        if (chybaTelefonu) return;
        if (convPhone?.id) convIdSet.add(convPhone.id);
      }
      if (convIdSet.size === 0) {
        if (!cancelled) setSmsUnreadCount(0);
        return;
      }
      const { count, error } = await client
        .from("sms_messages")
        .select("id", { count: "exact", head: true })
        .in("conversation_id", [...convIdSet])
        .eq("direction", "inbound")
        .is("read_at", null);
      if (cancelled) return;
      if (!error) setSmsUnreadCount(count ?? 0);
    })();
    return () => { cancelled = true; };
  }, [detailId, activeServiceId, prepocet]);

  return [smsUnreadCount, setSmsUnreadCount] as const;
}
