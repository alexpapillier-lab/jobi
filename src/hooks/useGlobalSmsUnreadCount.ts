import { useEffect, useRef, useState } from "react";
import { showIncomingSmsToast } from "../components/Toast";
import { getTypedSupabaseClient } from "../lib/typedSupabase";
import { normalizePhone } from "../lib/phone";
import { jeKonverzaceVidet, naSmsPrecteno } from "../lib/smsPrecteni";
import { jeHovor, nactiNeprecteneCelkem, type KlientPrehledu } from "../lib/smsPrehled";
import { odebirejZmeny } from "../lib/zivyOdber";
import { tr } from "../i18n/preklad";
import { casText, denMesic } from "../i18n/format";

export type InboundSmsNavigatePayload = {
  phone: string;
  displayName?: string;
  conversationId: string;
};

function formatPhoneShort(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.length >= 9) return digits.slice(-9).replace(/(\d{3})(\d{3})(\d{3})/, "$1 $2 $3");
  return phone;
}

/**
 * Returns total count of unread inbound SMS and missed calls for the current service.
 * Subscribes to Realtime INSERT/UPDATE on sms_messages.
 * Toast u příchozí SMS je ve stejném kanálu (stejná událost jako refresh badge).
 */
export function useGlobalSmsUnreadCount(
  activeServiceId: string | null,
  options?: { onInboundSmsNavigate?: (p: InboundSmsNavigatePayload) => void }
): number {
  const [count, setCount] = useState(0);
  const navigateRef = useRef(options?.onInboundSmsNavigate);
  const serviceRef = useRef(activeServiceId);

  // Refy se aktualizují v efektu, ne během renderu – realtime handler níž pak
  // vždy sáhne na aktuální hodnotu, aniž by se odběr musel znovu vytvářet.
  useEffect(() => {
    navigateRef.current = options?.onInboundSmsNavigate;
    serviceRef.current = activeServiceId;
  });

  useEffect(() => {
    const client = getTypedSupabaseClient();
    if (!activeServiceId || !client) {
      setCount(0);
      return;
    }
    let cancelled = false;
    setCount(0);

    // Jeden dotaz (RPC sms_neprectene_celkem). Dřív se posílala id všech
    // konverzací v adrese – u stovek konverzací přerostla limit a odznak ukázal 0.
    const load = async () => {
      try {
        const n = await nactiNeprecteneCelkem(client as unknown as KlientPrehledu, activeServiceId);
        if (!cancelled) setCount(n);
      } catch {
        // Výpadek není „nic nepřečteného“: zůstane poslední známý počet.
      }
    };

    load();

    const onInsert = async (payload: { new?: Record<string, unknown> }) => {
      void load();
      const nav = navigateRef.current;
      if (!nav) return;
      try {
        const row = (payload.new ?? {}) as {
          direction?: string;
          conversation_id?: string;
          body?: string | null;
          druh?: string | null;
          sent_at?: string | null;
        };
        if (row.direction !== "inbound") return;
        const convId = row.conversation_id;
        if (!convId) return;

        const { data: conv, error: convErr } = await client
          .from("sms_conversations")
          .select("service_id, customer_phone, customer_name")
          .eq("id", convId)
          .maybeSingle();
        if (convErr || !conv || conv.service_id !== serviceRef.current) return;

        const phoneNorm = normalizePhone(conv.customer_phone);
        if (jeKonverzaceVidet(convId, phoneNorm ?? null)) return;

        const hovor = jeHovor(row);
        const kdy = new Date(row.sent_at ?? Date.now());
        // Telefon může hovor předat i později, proto kdy volal.
        let preview = hovor ? `${denMesic(kdy)} ${casText(kdy)}` : String(row.body ?? "").trim().replace(/\s+/g, " ");
        if (preview.length > 120) preview = preview.slice(0, 117) + "…";
        if (!preview) preview = tr("(prázdná zpráva)");

        const name = conv.customer_name?.trim();
        const kdo = name || formatPhoneShort(conv.customer_phone);
        const title = hovor ? tr("Zmeškaný hovor · {kdo}", { kdo }) : tr("Nová SMS · {kdo}", { kdo });

        showIncomingSmsToast(title, preview, () => {
          navigateRef.current?.({
            phone: conv.customer_phone,
            displayName: name || undefined,
            conversationId: convId,
          });
        });
      } catch (e) {
        console.warn("[sms toast]", e);
      }
    };

    const odhlasit = odebirejZmeny(`sms_global_unread:${activeServiceId}`, (kanal) => kanal
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "sms_messages" },
        (payload) => {
          void onInsert(payload);
        }
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "sms_messages" },
        () => {
          void load();
        }
      ), () => void load());

    // Přečtení v této aplikaci se nepřepočítává jen přes realtime UPDATE:
    // ten při výpadku spojení nepřijde a odznak by zůstal svítit.
    const odhlasPrecteni = naSmsPrecteno(() => { void load(); });

    return () => {
      cancelled = true;
      odhlasPrecteni();
      odhlasit();
    };
  }, [activeServiceId]);

  return count;
}
