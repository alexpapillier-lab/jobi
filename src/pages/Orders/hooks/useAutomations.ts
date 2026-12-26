/**
 * Napojení stavebnice automatizací (`lib/automations`) na stránku Zakázky:
 *
 * - `useStatusActionsMap` – nápověda do nabídky stavů („co se stane, když
 *   zakázku přepnu“): tisk podle nastavení dokumentů + aktivní pravidla
 *   `automation_rules` se spouštěčem status_change.
 * - `runStatusChangeAutomations` – po úspěšné změně stavu zavolá edge funkci
 *   `automations-run`.
 * - `runTicketCreatedAutomations` – totéž po založení zakázky.
 *
 * Stará tabulka `sms_automations` se už nečte (12/2026). Její řádky převedla
 * migrace 20260904150000 do `automation_rules`. Záložní cesta přes ni dělala
 * dvě chyby: nabídka stavů hlásila „Odešle se SMS“ i po smazání všech
 * pravidel v Automatizacích, a když edge funkce vrátila 404, aplikace poslala
 * SMS přímo z klienta podle starých šablon – i servisu, který si pravidlo
 * vypnul nebo smazal, a bez kontroly pozastaveného předplatného.
 *
 * Nikdy nesmí shodit UI: chyby jdou do `reportSilent`, jediný toast pro
 * uživatele je tlumené „Automatizace se nespustila“ a jen když pro daný stav
 * nějaká pravidla existují.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { ACTION_LABELS, loadRules, runAutomations, type ActionType, type AutomationRule } from "../../../lib/automations";
import { loadDocumentsConfigRawFromDB } from "../../../lib/documentSettings";
import { reportSilent } from "../../../lib/reportError";
import { showToast } from "../../../components/Toast";
import { tr, trD, trText } from "../../../i18n/preklad";

/** Interval pravidelného obnovení nápovědy stavů (5 minut). */
const REFRESH_MS = 5 * 60 * 1000;

/**
 * Věty do nabídky stavů – stejný tvar jako u tisku („Vytiskne se …“).
 * `ACTION_LABELS` jsou infinitivy pro editor pravidel; sem patří budoucí čas.
 */
const STATUS_HINT_LABELS: Record<ActionType, string> = {
  sms: trText("Odešle se SMS zákazníkovi"),
  email: trText("Odešle se e-mail zákazníkovi"),
  set_status: trText("Přepne se stav zakázky"),
  add_fee: trText("Připíše se poplatek do oprav"),
  notify: trText("Zapíše se poznámka technikovi"),
};

function hintForRule(rule: AutomationRule, statusLabel?: (key: string) => string): string {
  const a = rule.action;
  if (a.type === "set_status" && statusLabel) return tr("Přepne se stav na „{status_key}“", { status_key: statusLabel(a.status_key) });
  return (STATUS_HINT_LABELS[a.type] && trD(STATUS_HINT_LABELS[a.type])) ?? (ACTION_LABELS[a.type] && trD(ACTION_LABELS[a.type])) ?? rule.name;
}

export type StatusActionsState = {
  /** Popisky do `StatusPicker actionsByStatus` (klíč stavu → věty). */
  statusActionsMap: Record<string, string[]>;
  /** Aktivní pravidla status_change podle klíče stavu (pro rozhodnutí o toastu). */
  rulesByStatus: Record<string, AutomationRule[]>;
  /** Existuje pro stav nějaká automatizace? */
  hasRulesFor: (statusKey: string) => boolean;
  /** Ruční obnovení (např. po uložení pravidel v Nastavení). */
  refresh: () => void;
};

/**
 * Sestaví nápovědu do nabídky stavů. Obnovuje se při změně servisu, při
 * otevření detailu (`refreshKey` = id otevřené zakázky) a každých 5 minut.
 */
export function useStatusActionsMap(
  activeServiceId: string | null,
  refreshKey: unknown,
  statusLabel?: (key: string) => string
): StatusActionsState {
  const [statusActionsMap, setStatusActionsMap] = useState<Record<string, string[]>>({});
  const [rulesByStatus, setRulesByStatus] = useState<Record<string, AutomationRule[]>>({});
  /** Klíče stavů, které mají alespoň jednu automatizaci. */
  const keysWithRulesRef = useRef<Set<string>>(new Set());
  const [tick, setTick] = useState(0);
  const statusLabelRef = useRef(statusLabel);
  statusLabelRef.current = statusLabel;

  const refresh = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    if (!activeServiceId) {
      setStatusActionsMap({});
      setRulesByStatus({});
      keysWithRulesRef.current = new Set();
      return;
    }
    let cancelled = false;

    const load = async () => {
      const map: Record<string, Set<string>> = {};
      const rules: Record<string, AutomationRule[]> = {};
      const keysWithRules = new Set<string>();
      const add = (key: string | null | undefined, label: string) => {
        if (!key) return;
        (map[key] ||= new Set()).add(label);
      };

      // 1) Tisk podle nastavení dokumentů.
      try {
        const raw = await loadDocumentsConfigRawFromDB(activeServiceId);
        const ap = raw?.config?.autoPrint ?? {};
        add(ap.ticketListOnStatusKey, tr("Vytiskne se zakázkový list"));
        add(ap.warrantyOnStatusKey, tr("Vytiskne se záruční list"));
        add(ap.prijetiReklamaceOnStatusKey, tr("Vytiskne se přijetí reklamace"));
        add(ap.vydaniReklamaceOnStatusKey, tr("Vytiskne se vydání reklamace"));
      } catch {
        // bez nastavení dokumentů se nic netiskne
      }

      // 2) Pravidla stavebnice (loadRules při chybě/neexistující tabulce vrací []).
      try {
        const all = await loadRules(activeServiceId);
        for (const r of all) {
          if (!r.active || r.trigger?.type !== "status_change" || !r.trigger.status_key) continue;
          const key = r.trigger.status_key;
          (rules[key] ||= []).push(r);
          keysWithRules.add(key);
          add(key, hintForRule(r, statusLabelRef.current));
        }
      } catch (error) {
        reportSilent({ code: "automations.rules_load_failed", error, source: "Orders.useStatusActionsMap", serviceId: activeServiceId });
      }

      if (cancelled) return;
      const out: Record<string, string[]> = {};
      for (const [k, set] of Object.entries(map)) out[k] = Array.from(set);
      keysWithRulesRef.current = keysWithRules;
      setStatusActionsMap(out);
      setRulesByStatus(rules);
    };

    void load();
    const timer = window.setInterval(() => { void load(); }, REFRESH_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
    // refreshKey/tick jen vynucují nové načtení
  }, [activeServiceId, refreshKey, tick]);

  const hasRulesFor = useCallback((statusKey: string) => keysWithRulesRef.current.has(statusKey), []);

  return { statusActionsMap, rulesByStatus, hasRulesFor, refresh };
}

/** Edge funkce ještě není nasazená (nebo route neexistuje). */
function isNotDeployed(error: string | undefined): boolean {
  return typeof error === "string" && error.startsWith("HTTP 404");
}

/**
 * Po úspěšné změně stavu: spustí pravidla na serveru. Chyba → `reportSilent`
 * a jeden tlumený toast, ale jen když pro stav nějaké automatizace existují.
 * Z klienta se nikdy nic neposílá.
 */
export async function runStatusChangeAutomations(input: { serviceId: string; ticketId: string; statusKey: string; hasRules: boolean }): Promise<void> {
  try {
    const res = await runAutomations({ serviceId: input.serviceId, ticketId: input.ticketId, event: "status_change", statusKey: input.statusKey });
    if (res.ok) return;
    const message = res.error || tr("Neznámá chyba");
    reportSilent({ code: "automations.status_change_failed", error: new Error(message), source: "Orders.setTicketStatus", serviceId: input.serviceId, context: { ticketId: input.ticketId, statusKey: input.statusKey } });
    if (input.hasRules) showToast(tr("Automatizace se nespustila: {message}", { message }), "info");
  } catch (error) {
    reportSilent({ code: "automations.status_change_failed", error, source: "Orders.setTicketStatus", serviceId: input.serviceId, context: { ticketId: input.ticketId, statusKey: input.statusKey } });
  }
}

/** Po založení zakázky: spustí pravidla „Založí se nová zakázka“. Bez toastu – uživatel nic nečeká. */
export async function runTicketCreatedAutomations(serviceId: string, ticketId: string): Promise<void> {
  try {
    const res = await runAutomations({ serviceId, ticketId, event: "ticket_created" });
    if (res.ok || isNotDeployed(res.error)) return;
    reportSilent({ code: "automations.ticket_created_failed", error: new Error(res.error || tr("Neznámá chyba")), source: "Orders.createTicket", serviceId, context: { ticketId } });
  } catch (error) {
    reportSilent({ code: "automations.ticket_created_failed", error, source: "Orders.createTicket", serviceId, context: { ticketId } });
  }
}
