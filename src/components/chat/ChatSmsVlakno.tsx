import { useEffect } from "react";
import { SmsChat } from "../SmsChat";
import { smsDoNotNotifyRef } from "../../hooks/useSmsNotifications";
import { otevriZakazkuZeSms, popisZakazkySms } from "../../lib/chatSms";
import { jmenoRadku, telefonCitelne, type SmsPrehledRadek } from "../../lib/smsPrehled";
import { useStatuses } from "../../state/StatusesStore";
import { ChatIcon } from "../icons";
import { Znak } from "../Znak";
import { tr } from "../../i18n/preklad";
import { Tr } from "../../i18n/Tr";

/**
 * Vlákno SMS se zákazníkem v chatu týmu: hlavička se zakázkou a tlačítkem
 * „Otevřít zakázku“, upozornění, že jde o placenou SMS, a stávající SmsChat
 * (stejné odesílání, rychlé odpovědi, souhlasy a kvóty jako v zakázce).
 */

export type ChatSmsVlaknoProps = {
  radek: SmsPrehledRadek;
  serviceId: string;
  /** Úzký panel/telefon: hlavička je kratší (jméno je už nahoře v panelu). */
  kompaktni: boolean;
};

export function ChatSmsVlakno({ radek, serviceId, kompaktni }: ChatSmsVlaknoProps) {
  const { getByKey } = useStatuses();
  const stav = radek.ticket_status ? getByKey(radek.ticket_status) : null;
  const telefon = telefonCitelne(radek.customer_phone);

  // Otevřená konverzace: příchozí SMS z ní nevyskočí jako upozornění.
  useEffect(() => {
    smsDoNotNotifyRef.conversationId = radek.id;
    return () => {
      if (smsDoNotNotifyRef.conversationId === radek.id) smsDoNotNotifyRef.conversationId = null;
    };
  }, [radek.id]);

  return (
    <div data-chat-sms-vlakno style={{ flex: 1, minWidth: 0, minHeight: 0, display: "flex", flexDirection: "column" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 10px", borderBottom: "1px solid var(--border)", background: "var(--panel-2, var(--panel))" }}>
        <div style={{ minWidth: 0, flex: 1 }}>
          {!kompaktni && (
            <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
              <b style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{jmenoRadku(radek)}</b>
              {stav && (
                <span style={{ fontSize: 11, fontWeight: 700, padding: "1px 7px", borderRadius: 999, background: stav.bg ?? "var(--panel)", color: stav.fg ?? "var(--text)", flex: "0 0 auto" }}>{stav.label}</span>
              )}
            </div>
          )}
          <div style={{ fontSize: "var(--text-xs)", color: "var(--muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {popisZakazkySms(radek)} · {telefon}
          </div>
        </div>
        {radek.ticket_id && (
          <button type="button" className="ui-btn ui-btn--sm ui-btn--primary" onClick={() => otevriZakazkuZeSms(radek.ticket_id!)} style={{ flex: "0 0 auto" }}>
            {kompaktni ? tr("Zakázka") : tr("Otevřít zakázku")}
          </button>
        )}
      </div>

      <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
        <SmsChat
          key={radek.id}
          conversationId={radek.id}
          ticketId={radek.ticket_id ?? null}
          serviceId={serviceId}
          customerPhone={radek.customer_phone}
          customerName={jmenoRadku(radek)}
          placeholder={tr("Napište SMS zákazníkovi…")}
          popisekOdeslani={tr("Odeslat SMS")}
          upozorneniNadPsanim={
            <div data-chat-sms-placena role="note" style={{ display: "flex", gap: 8, alignItems: "flex-start", padding: "7px 10px", margin: "0 0 8px", borderRadius: 10, background: "var(--warning-soft)", color: "var(--warning-text)", fontSize: "var(--text-xs)", lineHeight: 1.4 }}>
              <span aria-hidden="true"><Znak emoji="💬" ikona={<ChatIcon size={15} />} /></span>
              <span>
                {kompaktni
                  ? <Tr t="<b>Placená SMS zákazníkovi</b>." b={(o) => <b>{o}</b>} />
                  : <Tr t="<b>Placená SMS zákazníkovi</b> na {telefon}. Započítá se do SMS v tarifu nebo dokoupených balíčků a odejde se jménem servisu." b={(o) => <b>{o}</b>} telefon={telefon} />}
              </span>
            </div>
          }
        />
      </div>
    </div>
  );
}
