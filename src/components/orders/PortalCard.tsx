import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, Card, Input, Label, Pill } from "../ui";
import { SectionHeading } from "../SectionHeading";
import { SbalitelnaHlavicka } from "./SbalitelnaSekce";
import { CheckIcon, ClockIcon, CoinsIcon, EditIcon, HistoryIcon, LinkIcon, XIcon } from "../icons";
import { showToast } from "../Toast";
import { reportError, reportSilent } from "../../lib/reportError";
import { ulozNaPozdeji, jeTrvalaChyba } from "../../lib/frontaZapisu";
import { supabase } from "../../lib/supabaseClient";
import { usePodepsanaFotka } from "../../hooks/usePodepsaneFotky";
import { normalizePhone } from "../../lib/phone";
import {
  cancelQuote,
  ensurePortalToken,
  formatPortalDateTime,
  loadPortalEvents,
  loadPortalTicketFields,
  logPortalEvent,
  mapPortalEventRow,
  NabidkaSeZmenila,
  NabidkaUzRozhodnuta,
  odkazPortaluVyprsel,
  portalEventLabel,
  portalUrl,
  revokePortalToken,
  sendPortalSms,
  sendQuote,
  type PortalEvent,
  type QuoteItem,
  type PortalTicketFields,
} from "../../lib/portal";
import type { PerformedRepair } from "./types";
import type { DeviceRepair } from "../../lib/catalogStorage";
import { QuoteBuilder, RadekSlevy, soucetPolozek } from "./QuoteBuilder";
import { konecnaCena, korunami } from "../../lib/slevaZakazky";
import { zkopirovat } from "../../lib/schranka";
import { ConfirmDialog } from "../ConfirmDialog";
import { tr } from "../../i18n/preklad";

/**
 * Karta „Zákaznický portál“ v detailu zakázky.
 *
 * Portálová pole zakázky se načítají zvlášť (sloupce nemusí na serveru
 * ještě existovat) a drží se v lokálním stavu. Z props se přebírají jen
 * tehdy, když v nich skutečně jsou – hlavní selecty zakázek je nevracejí,
 * takže po uložení detailu by jinak zmizely.
 */
export type PortalCardTicket = PortalTicketFields & {
  id: string;
  code: string | null;
  customerPhone?: string;
  estimatedPrice?: number;
  performedRepairs?: PerformedRepair[];
  discountType?: "percentage" | "amount" | null;
  discountValue?: number;
};

const POLL_MS = 60_000;

/** Rozpis odeslané nabídky. Bez položek ukáže aspoň částku – starší nabídky rozpis nemají. */
function QuoteSummary({ items, amount }: { items?: QuoteItem[]; amount?: number }) {
  const celkem = amount ?? soucetPolozek(items ?? []);
  const sleva = soucetPolozek(items ?? []) - celkem;
  if ((items ?? []).length === 0) {
    return amount === undefined ? null : <span style={{ fontWeight: 700 }}>{korunami(celkem)}</span>;
  }
  return (
    <div style={{ display: "grid", gap: 3, fontSize: "var(--text-sm)" }}>
      {(items ?? []).map((i) => (
        <div key={i.id} style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
          <span style={{ color: "var(--text)" }}>{i.name}</span>
          <span style={{ color: "var(--muted)", whiteSpace: "nowrap" }}>{korunami(Number(i.price) || 0)}</span>
        </div>
      ))}
      {sleva >= 0.01 && <RadekSlevy sleva={sleva} />}
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, borderTop: "1px solid var(--border)", paddingTop: 3, fontWeight: 800 }}>
        <span>{tr("Celkem")}</span>
        <span style={{ whiteSpace: "nowrap" }}>{korunami(celkem)}</span>
      </div>
    </div>
  );
}

function hasAnyPortalField(t: PortalTicketFields): boolean {
  return (
    t.portalToken !== undefined ||
    t.quoteStatus !== undefined ||
    t.quoteSentAt !== undefined ||
    t.quoteDecidedAt !== undefined ||
    t.intakeSignatureUrl !== undefined ||
    t.portalLastOpenedAt !== undefined
  );
}

function pickPortalFields(t: PortalCardTicket): PortalTicketFields {
  const {
    portalToken,
    quoteAmount,
    quoteNote,
    quoteStatus,
    quoteSentAt,
    quoteDecidedAt,
    quoteDecisionMeta,
    intakeSignatureUrl,
    intakeSignedAt,
    portalLastOpenedAt,
  } = t;
  return {
    portalToken,
    quoteAmount,
    quoteNote,
    quoteStatus,
    quoteSentAt,
    quoteDecidedAt,
    quoteDecisionMeta,
    intakeSignatureUrl,
    intakeSignedAt,
    portalLastOpenedAt,
  };
}

export function PortalCard({
  ticket,
  serviceId,
  smsAvailable,
  availableRepairs,
  onQuoteApprovedRepairs,
  onFieldsChange,
  style,
  otevreno = true,
  onToggle,
  barva,
}: {
  ticket: PortalCardTicket;
  serviceId: string;
  /** SMS brána je pro servis aktivní – jinak jsou tlačítka na SMS vypnutá. */
  smsAvailable: boolean;
  /** Ceník oprav pro zařízení zakázky – z něj se skládá rozpis nabídky. */
  availableRepairs?: DeviceRepair[];
  /** Přenese schválené položky do provedených oprav zakázky. */
  onQuoteApprovedRepairs?: (ticketId: string, repairs: PerformedRepair[]) => void | Promise<void>;
  /** Promítne načtená/změněná portálová pole do stavu zakázek nadřazené stránky. */
  onFieldsChange?: (ticketId: string, fields: PortalTicketFields) => void;
  style?: React.CSSProperties;
  /** Sbalitelná karta: bez `onToggle` je vždy rozbalená. Stav drží rodič, ať ho může rozbalit skok z Postupu zakázky. */
  otevreno?: boolean;
  onToggle?: () => void;
  /** Barva sekce – viz SectionHeading. */
  barva?: string;
}) {
  const ticketId = ticket.id;
  const [fields, setFields] = useState<PortalTicketFields>(() => pickPortalFields(ticket));
  /* Podpis převzetí je osobní údaj zákazníka a leží v neveřejném úložišti.
     URL uložená u zakázky ho sama o sobě nevydá – musí se podepsat. */
  const podpisUrl = usePodepsanaFotka(supabase, fields.intakeSignatureUrl);
  const [token, setToken] = useState<string | null>(ticket.portalToken ?? null);
  const [serverOff, setServerOff] = useState(false);
  const [tokenLoading, setTokenLoading] = useState(false);
  const [tokenAttempt, setTokenAttempt] = useState(0);
  const [events, setEvents] = useState<PortalEvent[]>([]);
  const [busy, setBusy] = useState<null | "sms" | "quote" | "cancel" | "prenest">(null);
  const [itemy, setItemy] = useState<QuoteItem[]>([]);
  const [composing, setComposing] = useState(false);
  const [zneplatnitOtevreno, setZneplatnitOtevreno] = useState(false);
  const [noteInput, setNoteInput] = useState("");
  const onFieldsChangeRef = useRef(onFieldsChange);
  onFieldsChangeRef.current = onFieldsChange;

  const applyFields = useCallback(
    (next: PortalTicketFields, propagate = true) => {
      setFields((prev) => ({ ...prev, ...next }));
      if (next.portalToken) setToken(next.portalToken);
      if (propagate) onFieldsChangeRef.current?.(ticketId, next);
    },
    [ticketId]
  );

  // Změna zakázky → reset lokálního stavu.
  useEffect(() => {
    setFields(pickPortalFields(ticket));
    setToken(ticket.portalToken ?? null);
    setServerOff(false);
    setEvents([]);
    setComposing(false);
    setBusy(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ticketId]);

  // Realtime na `tickets` posílá celý řádek včetně portálových sloupců – převzít, když v props něco je.
  const propFields = pickPortalFields(ticket);
  const propKey = JSON.stringify(propFields);
  useEffect(() => {
    if (hasAnyPortalField(propFields)) {
      setFields((prev) => ({ ...prev, ...propFields }));
      if (propFields.portalToken) setToken(propFields.portalToken);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [propKey]);

  const refreshFields = useCallback(async () => {
    const loaded = await loadPortalTicketFields(ticketId);
    if (loaded) applyFields(loaded);
  }, [ticketId, applyFields]);

  const refreshEvents = useCallback(async () => {
    const list = await loadPortalEvents(ticketId);
    setEvents(list);
  }, [ticketId]);

  // Token (líně, jednou na zakázku) + portálová pole + události.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!token) {
        setTokenLoading(true);
        try {
          const t = await ensurePortalToken(ticketId);
          if (cancelled) return;
          setToken(t);
          setServerOff(false);
          applyFields({ portalToken: t });
        } catch (error) {
          if (cancelled) return;
          setServerOff(true);
          reportSilent({ code: "portal.ensure_token_failed", error, source: "PortalCard", serviceId, context: { ticketId } });
        } finally {
          if (!cancelled) setTokenLoading(false);
        }
      }
      if (cancelled) return;
      const [loaded] = await Promise.all([loadPortalTicketFields(ticketId), refreshEvents()]);
      if (cancelled || !loaded) return;
      applyFields(loaded);
      /* Odkaz uzavřené zakázky po 90 dnech vyprší. Servis by pak zákazníkovi
         kopíroval odkaz, který ukáže jen „Platnost vypršela“ – RPC místo něj
         vytvoří nový (s novou platností). */
      if (odkazPortaluVyprsel(loaded.portalTokenExpiresAt)) {
        try {
          const t = await ensurePortalToken(ticketId);
          if (cancelled) return;
          applyFields({ portalToken: t });
          void refreshFields();
        } catch (error) {
          reportSilent({ code: "portal.renew_token_failed", error, source: "PortalCard", serviceId, context: { ticketId } });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ticketId, tokenAttempt]);

  // Realtime na události portálu + záložní dotaz jednou za minutu (kdyby tabulka nebyla v publikaci realtime).
  useEffect(() => {
    if (!supabase || serverOff) return;
    const channel = supabase
      .channel(`portal-events:${ticketId}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "ticket_portal_events", filter: `ticket_id=eq.${ticketId}` },
        (payload) => {
          const ev = mapPortalEventRow(payload.new as Record<string, unknown>);
          setEvents((prev) => (prev.some((e) => e.id === ev.id) ? prev : [ev, ...prev].slice(0, 20)));
          // Událost od zákazníka mění i pole zakázky (otevření, rozhodnutí, podpis).
          void refreshFields();
        }
      )
      .subscribe();
    const timer = window.setInterval(() => {
      void refreshEvents();
      void refreshFields();
    }, POLL_MS);
    return () => {
      window.clearInterval(timer);
      supabase?.removeChannel(channel);
    };
  }, [ticketId, serverOff, refreshEvents, refreshFields]);

  const url = token ? portalUrl(token) : "";
  const code = ticket.code ?? "";
  const phoneNorm = normalizePhone(ticket.customerPhone);
  const smsDisabledReason = !phoneNorm
    ? tr("Zákazník nemá telefonní číslo")
    : !smsAvailable
      ? tr("SMS nejsou pro tento servis aktivované")
      : null;

  const quoteStatus = fields.quoteStatus ?? "none";
  const decisionNote = fields.quoteDecisionMeta?.note?.trim() || "";

  /**
   * Čím se formulář předvyplní: dřív poslaný rozpis, jinak opravy už zapsané
   * na zakázce. Technik tak většinou jen zkontroluje a odešle.
   */
  const navrhItemu = useMemo<QuoteItem[]>(() => {
    if ((fields.quoteItems ?? []).length > 0) return fields.quoteItems ?? [];
    const zOprav = (ticket.performedRepairs ?? []).map((r) => ({
      id: r.id,
      name: r.name,
      price: Number(r.price) || 0,
      costs: r.costs,
      estimatedTime: r.estimatedTime,
      productIds: r.productIds,
      repairId: r.repairId,
      type: r.type,
      // Hodinová práce si hodiny a sazbu nese i přes nabídku, aby se po
      // schválení vrátila do oprav jako hodinová, ne jako pevná cena.
      hodiny: r.hodiny,
      sazba: r.sazba,
      technik: r.technik,
    }));
    if (zOprav.length > 0) return zOprav;
    const odhad = ticket.estimatedPrice ?? 0;
    if (odhad > 0) return [{ id: "odhad", name: "Oprava", price: odhad, type: "manual" as const }]; // bez-prekladu: položka nabídky pro zákazníka
    return [];
  }, [fields.quoteItems, ticket.performedRepairs, ticket.estimatedPrice]);

  const predvyplneno = useRef<QuoteItem[]>(navrhItemu);
  const showQuoteForm = quoteStatus === "none" || ((quoteStatus === "rejected" || quoteStatus === "approved") && composing);

  useEffect(() => {
    if (!showQuoteForm) return;
    setItemy(navrhItemu);
    predvyplneno.current = navrhItemu;
    setNoteInput(fields.quoteNote ?? "");
    // Předvyplnit jen při otevření formuláře; další změny opravují text ručně.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showQuoteForm, ticketId]);

  // Opravy přidané do zakázky při otevřeném detailu doplnit do rozpisu,
  // dokud na něj technik nesáhl.
  useEffect(() => {
    const drive = predvyplneno.current;
    if (!showQuoteForm || drive === navrhItemu) return;
    predvyplneno.current = navrhItemu;
    setItemy((ted) => (JSON.stringify(ted) === JSON.stringify(drive) ? navrhItemu : ted));
  }, [navrhItemu, showQuoteForm]);

  const copyLink = async () => {
    if (!url) return;
    try {
      if (!(await zkopirovat(url))) throw new Error(tr("Zápis do schránky se nepovedl"));
      showToast(tr("Odkaz zkopírován"), "success");
    } catch (error) {
      reportError({ code: "portal.copy_failed", error, userMessage: tr("Odkaz se nepodařilo zkopírovat"), source: "PortalCard", serviceId });
    }
  };

  const sendLinkSms = async () => {
    if (!url || !phoneNorm || busy) return;
    setBusy("sms");
    try {
      await sendPortalSms({ serviceId, to: phoneNorm, /* bez-prekladu: zpráva zákazníkovi */ body: `Stav zakázky ${code} sledujete zde: ${url}`, ticketId });
      await logPortalEvent(ticketId, serviceId, "link_sent", { to: phoneNorm });
      showToast(tr("SMS s odkazem odeslána"), "success");
      void refreshEvents();
    } catch (error) {
      reportError({ code: "portal.link_sms_failed", error, source: "PortalCard", serviceId, context: { ticketId } });
    } finally {
      setBusy(null);
    }
  };

  /**
   * Po schválení přepíše rozpis do provedených oprav. Bez toho by technik
   * přepisoval ručně to, co zákazník právě odsouhlasil.
   */
  const prenestDoOprav = async () => {
    const polozky = fields.quoteItems ?? [];
    if (polozky.length === 0 || !onQuoteApprovedRepairs) return;
    setBusy("prenest");
    try {
      await onQuoteApprovedRepairs(
        ticketId,
        polozky.map((i) => ({
          id: i.id,
          name: i.name,
          type: i.type ?? "manual",
          hodiny: i.hodiny,
          sazba: i.sazba,
          technik: i.technik,
          repairId: i.repairId,
          price: i.price,
          costs: i.costs,
          estimatedTime: i.estimatedTime,
          productIds: i.productIds,
        })),
      );
      showToast(tr("Položky přeneseny do provedených oprav"), "success");
    } catch (error) {
      reportError({
        code: "portal.quote_transfer_failed",
        error,
        userMessage: tr("Položky se nepodařilo uložit. Zkuste to znovu."),
        source: "PortalCard",
        serviceId,
        context: { ticketId },
      });
    } finally {
      setBusy(null);
    }
  };

  const submitQuote = async () => {
    if (busy) return;
    const polozky = itemy.filter((i) => i.name.trim() !== "");
    const amount = konecnaCena(soucetPolozek(polozky), ticket.discountType, ticket.discountValue);
    if (polozky.length === 0) {
      showToast(tr("Přidejte do nabídky aspoň jednu položku"), "error");
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      showToast(tr("Nabídka musí mít cenu větší než nula"), "error");
      return;
    }
    setBusy("quote");
    try {
      const next = await sendQuote({ ticketId, amount, note: noteInput, items: polozky, videnyStav: quoteStatus });
      applyFields(next);
      setComposing(false);
      await logPortalEvent(ticketId, serviceId, "quote_sent", { amount, items: polozky.length, note: noteInput.trim() || undefined });
      if (phoneNorm && smsAvailable && url) {
        try {
          await sendPortalSms({
            serviceId,
            to: phoneNorm,
            // bez-prekladu: zpráva zákazníkovi
            body: `Cenová nabídka k zakázce ${code}: ${amount} Kč. Schválit nebo zamítnout můžete zde: ${url}`,
            ticketId,
          });
          showToast(tr("Nabídka odeslána"), "success");
        } catch (error) {
          reportError({
            code: "portal.quote_sms_failed",
            error,
            userMessage: tr("Nabídka je uložena, ale SMS se nepodařilo odeslat. Pošlete zákazníkovi odkaz ručně."),
            source: "PortalCard",
            serviceId,
            context: { ticketId },
          });
        }
      } else {
        showToast(tr("Nabídka uložena. Odkaz na portál pošlete zákazníkovi ručně."), "info");
      }
      void refreshEvents();
    } catch (error) {
      if (error instanceof NabidkaSeZmenila) {
        await refreshFields();
        showToast(error.message, "info");
        return;
      }
      /*
       * Do fronty jde jen rozpis, ne odeslání: nabídka dopsaná až po obnovení
       * spojení by se tvářila jako odeslaná, ale zákazník by o ní nevěděl
       * (SMS jde až po uložení). Rozpis se tím neztratí ani po zavření detailu.
       * U zamítnuté nebo schválené nabídky databáze rozpis bez nového odeslání
       * měnit nedovolí – tam zůstává jen ve formuláři.
       */
      if (!jeTrvalaChyba(error)) {
        if (quoteStatus === "none") {
          ulozNaPozdeji({
            klic: `tickets:${ticketId}:nabidka`,
            tabulka: "tickets",
            id: ticketId,
            data: { quote_items: polozky, quote_note: noteInput.trim() || null },
            popis: tr("Cenová nabídka · {code}", { code }),
            serviceId,
            chyba: error,
          });
        }
        showToast(tr("Spojení vypadlo – nabídka se zákazníkovi neodeslala. Položky zůstaly ve formuláři, pošlete ji znovu, až bude připojení."), "error");
        return;
      }
      reportError({ code: "portal.quote_send_failed", error, userMessage: tr("Nabídku se nepodařilo odeslat"), source: "PortalCard", serviceId, context: { ticketId } });
    } finally {
      setBusy(null);
    }
  };

  /** Zneplatnit odkaz a vytvořit nový. Chyba (např. chybějící oprávnění) se ukáže v dialogu. */
  const zneplatnitOdkaz = async () => {
    const t = await revokePortalToken(ticketId);
    applyFields({ portalToken: t });
    setZneplatnitOtevreno(false);
    showToast(tr("Starý odkaz už nefunguje. Nový odkaz pošlete zákazníkovi."), "success");
    void refreshFields();
    void refreshEvents();
  };

  const withdrawQuote = async () => {
    if (busy) return;
    setBusy("cancel");
    try {
      const next = await cancelQuote(ticketId);
      applyFields(next);
      showToast(tr("Nabídka zrušena"), "success");
    } catch (error) {
      if (error instanceof NabidkaUzRozhodnuta) {
        showToast(tr("Zákazník mezitím o nabídce rozhodl – nabídka zůstává, jak ji odsouhlasil."), "info");
        void refreshFields();
        void refreshEvents();
        return;
      }
      reportError({ code: "portal.quote_cancel_failed", error, userMessage: tr("Nabídku se nepodařilo zrušit"), source: "PortalCard", serviceId, context: { ticketId } });
    } finally {
      setBusy(null);
    }
  };

  const muted: React.CSSProperties = { color: "var(--muted)", fontSize: "var(--text-sm)" };
  const block: React.CSSProperties = { paddingTop: "var(--space-3)", marginTop: "var(--space-3)", borderTop: "1px solid var(--border)" };

  const rozbaleno = !onToggle || otevreno;
  const naposledy = !serverOff && (
    <div style={{ ...muted, marginBottom: "var(--space-3)" }}>
      {fields.portalLastOpenedAt ? tr("Naposledy otevřeno {kdy}", { kdy: formatPortalDateTime(fields.portalLastOpenedAt) }) : tr("Zákazník odkaz zatím neotevřel")}
    </div>
  );
  /* Sbalená karta řekne aspoň to podstatné: v jakém stavu je nabídka. */
  const souhrnNabidky =
    quoteStatus === "sent" ? tr("nabídka čeká na schválení")
    : quoteStatus === "approved" ? tr("nabídka schválena")
    : quoteStatus === "rejected" ? tr("nabídka zamítnuta")
    : tr("odkaz, nabídka, podpis");

  return (
    <Card style={style}>
      {onToggle ? (
        <SbalitelnaHlavicka
          icon={<LinkIcon size={16} />}
          barva={barva}
          title={tr("Zákaznický portál")}
          otevreno={otevreno}
          onToggle={onToggle}
          ovlada={`portal-obsah-${ticketId}`}
          souhrn={souhrnNabidky}
          vpravo={naposledy}
        />
      ) : (
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: "var(--space-3)", flexWrap: "wrap" }}>
          <SectionHeading icon={<LinkIcon size={16} />} barva={barva}>{tr("Zákaznický portál")}</SectionHeading>
          {naposledy}
        </div>
      )}

      {!rozbaleno ? null : serverOff ? (
        <div style={{ display: "flex", alignItems: "center", gap: "var(--space-3)", flexWrap: "wrap" }}>
          <span style={muted}>{tr("Portál není na serveru zapnutý.")}</span>
          <Button size="sm" variant="ghost" onClick={() => setTokenAttempt((n) => n + 1)} disabled={tokenLoading}>
            {tr("Zkusit znovu")}
          </Button>
        </div>
      ) : (
        <div id={`portal-obsah-${ticketId}`}>
          <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)", flexWrap: "wrap" }}>
            <a
              href={url || undefined}
              target="_blank"
              rel="noreferrer"
              title={url}
              style={{
                flex: "1 1 200px",
                minWidth: 0,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
                fontSize: "var(--text-sm)",
                color: url ? "var(--accent)" : "var(--muted)",
                textDecoration: "none",
              }}
            >
              {url || (tokenLoading ? tr("Vytvářím odkaz…") : tr("Odkaz není k dispozici"))}
            </a>
            <Button size="sm" icon={<LinkIcon size={14} />} onClick={copyLink} disabled={!url}>
              {tr("Kopírovat")}
            </Button>
            <Button
              size="sm"
              onClick={sendLinkSms}
              disabled={!url || !!smsDisabledReason || busy !== null}
              title={smsDisabledReason ?? tr("Odešle zákazníkovi SMS s odkazem na portál")}
            >
              {busy === "sms" ? tr("Odesílám…") : tr("Poslat SMS")}
            </Button>
          </div>
          <div style={{ ...muted, display: "flex", alignItems: "center", gap: "var(--space-2)", flexWrap: "wrap", marginTop: "var(--space-2)" }}>
            <span>
              {fields.portalTokenExpiresAt
                ? tr("Odkaz platí do {kdy}.", { kdy: formatPortalDateTime(fields.portalTokenExpiresAt) })
                : tr("Odkaz platí, dokud je zakázka otevřená, a 90 dní po uzavření.")}
            </span>
            <Button size="sm" variant="ghost" onClick={() => setZneplatnitOtevreno(true)} disabled={!url || busy !== null}>
              {tr("Zneplatnit a vytvořit nový odkaz")}
            </Button>
          </div>
          <ConfirmDialog
            open={zneplatnitOtevreno}
            title={tr("Zneplatnit odkaz pro zákazníka?")}
            message={tr("Současný odkaz přestane fungovat a vytvoří se nový. Hodí se, když se odkaz dostal k někomu, komu nepatří. Nový odkaz pak zákazníkovi pošlete znovu.")}
            confirmLabel={tr("Zneplatnit a vytvořit nový")}
            variant="danger"
            onConfirm={zneplatnitOdkaz}
            onCancel={() => setZneplatnitOtevreno(false)}
          />

          <div style={block}>
            <SectionHeading size="sm" icon={<CoinsIcon size={14} />}>{tr("Cenová nabídka")}</SectionHeading>
            {quoteStatus === "sent" && (
              <div style={{ display: "grid", gap: "var(--space-2)" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)", flexWrap: "wrap" }}>
                  <Pill color="var(--warning-text)" icon={<ClockIcon size={12} />}>
                    {fields.quoteSentAt ? tr("Čeká na schválení · odesláno {kdy}", { kdy: formatPortalDateTime(fields.quoteSentAt) }) : tr("Čeká na schválení")}
                  </Pill>
                  {fields.quoteNote && <span style={muted}>{fields.quoteNote}</span>}
                  <Button size="sm" variant="ghost" onClick={withdrawQuote} disabled={busy !== null}>
                    {busy === "cancel" ? tr("Ruším…") : tr("Zrušit nabídku")}
                  </Button>
                </div>
                <QuoteSummary items={fields.quoteItems} amount={fields.quoteAmount} />
              </div>
            )}
            {quoteStatus === "approved" && !composing && (
              <div style={{ display: "grid", gap: "var(--space-2)" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)", flexWrap: "wrap" }}>
                  <Pill color="var(--success-text)" icon={<CheckIcon size={12} />}>
                    {tr("Schváleno")}{fields.quoteDecidedAt ? ` ${formatPortalDateTime(fields.quoteDecidedAt)}` : ""}
                  </Pill>
                  {decisionNote && <span style={muted}>{tr("„{text}“", { text: decisionNote })}</span>}
                  {(fields.quoteItems ?? []).length > 0 && onQuoteApprovedRepairs && (
                    <Button size="sm" variant="soft" onClick={prenestDoOprav} disabled={busy !== null}>
                      {busy === "prenest" ? tr("Přenáším…") : tr("Přenést do provedených oprav")}
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" onClick={() => setComposing(true)} disabled={busy !== null} title={tr("Když se rozsah opravy změnil: nová nabídka nahradí schválenou a zákazník rozhodne znovu.")}>
                    {tr("Poslat novou nabídku")}
                  </Button>
                </div>
                <QuoteSummary items={fields.quoteItems} amount={fields.quoteAmount} />
              </div>
            )}
            {quoteStatus === "rejected" && !composing && (
              <div style={{ display: "grid", gap: "var(--space-2)" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)", flexWrap: "wrap" }}>
                  <Pill color="var(--danger-text)" icon={<XIcon size={12} />}>
                    {tr("Zamítnuto")}{fields.quoteDecidedAt ? ` ${formatPortalDateTime(fields.quoteDecidedAt)}` : ""}
                  </Pill>
                  {fields.quoteAmount !== undefined && <span style={{ fontWeight: 700, textDecoration: "line-through", color: "var(--muted)" }}>{`${fields.quoteAmount} Kč` /* bez-prekladu: měna servisu */}</span>}
                  {decisionNote && <span style={muted}>{tr("„{text}“", { text: decisionNote })}</span>}
                  <Button size="sm" variant="primary" onClick={() => setComposing(true)}>
                    {tr("Poslat novou nabídku")}
                  </Button>
                </div>
              </div>
            )}
            {showQuoteForm && (
              <div style={{ display: "grid", gap: "var(--space-3)" }}>
                <div>
                  <Label>{tr("Rozpis")}</Label>
                  <QuoteBuilder items={itemy} onChange={setItemy} availableRepairs={availableRepairs} slevaTyp={ticket.discountType} slevaHodnota={ticket.discountValue} />
                </div>
                <div>
                  <Label>{tr("Poznámka pro zákazníka")}</Label>
                  <Input value={noteInput} onChange={(e) => setNoteInput(e.target.value)} placeholder={tr("Např. displej je originální, oprava do dvou dnů")} />
                </div>
                <div style={{ display: "flex", gap: "var(--space-2)", justifyContent: "flex-end" }}>
                  {quoteStatus !== "none" && (
                    <Button size="sm" variant="ghost" onClick={() => setComposing(false)} disabled={busy !== null}>
                      {tr("Zpět")}
                    </Button>
                  )}
                  <Button variant="primary" onClick={submitQuote} disabled={busy !== null || !url}>
                    {busy === "quote" ? tr("Odesílám…") : tr("Poslat ke schválení")}
                  </Button>
                </div>
              </div>
            )}
          </div>

          <div style={block}>
            <SectionHeading size="sm" icon={<EditIcon size={14} />}>{tr("Podpis")}</SectionHeading>
            {fields.intakeSignatureUrl ? (
              <div style={{ display: "flex", alignItems: "center", gap: "var(--space-3)", flexWrap: "wrap" }}>
                <a href={podpisUrl ?? fields.intakeSignatureUrl} target="_blank" rel="noreferrer" title={tr("Otevřít podpis v novém okně")}>
                  <img
                    src={podpisUrl ?? fields.intakeSignatureUrl}
                    alt={tr("Podpis zákazníka")}
                    style={{ height: 48, maxWidth: 200, objectFit: "contain", background: "var(--panel-2)", borderRadius: "var(--radius-sm)", border: "1px solid var(--border)", display: "block" }}
                  />
                </a>
                <span style={muted}>{tr("Podepsáno {kdy}", { kdy: formatPortalDateTime(fields.intakeSignedAt) })}</span>
              </div>
            ) : (
              <span style={muted}>{tr("Zatím nepodepsáno")}</span>
            )}
          </div>

          <div style={block}>
            <SectionHeading size="sm" icon={<HistoryIcon size={14} />}>{tr("Události")}</SectionHeading>
            {events.length === 0 ? (
              <span style={muted}>{tr("Zatím žádné události")}</span>
            ) : (
              <div style={{ display: "grid", gap: "var(--space-1)" }}>
                {events.map((ev) => {
                  const note = typeof ev.meta?.note === "string" ? ev.meta.note.trim() : "";
                  return (
                    <div key={ev.id} style={{ display: "flex", gap: "var(--space-2)", alignItems: "baseline", fontSize: "var(--text-sm)" }}>
                      <span style={{ ...muted, flexShrink: 0, minWidth: 92 }}>{formatPortalDateTime(ev.createdAt)}</span>
                      <span>
                        {portalEventLabel(ev.type)}
                        {note && <span style={muted}> – {tr("„{text}“", { text: note })}</span>}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}
