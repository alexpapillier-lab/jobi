import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, Card, MenuItem, Pill, useSavedHint } from "../../../components/ui";
import { SectionHeading } from "../../../components/SectionHeading";
import { BoltIcon, EditIcon, MoreIcon, PlusIcon } from "../../../components/icons";
import { ConfirmDialog } from "../../../components/ConfirmDialog";
import { showToast } from "../../../components/Toast";
import { reportError } from "../../../lib/reportError";
import { supabase } from "../../../lib/supabaseClient";
import { useStatuses } from "../../../state/StatusesStore";
import { useIsNarrow } from "../../../hooks/useIsNarrow";
import { ACTION_LABELS, describeRule, findReviewRule, isQuickReplyRule, isReviewRule, nazevPravidla, type AutomationRule } from "../../../lib/automations";
import { RuleEditor } from "./RuleEditor";
import { ReviewRequestCard } from "./ReviewRequestCard";
import { RunsCard } from "./RunsCard";
import {
  PRESETS,
  QUICK_REPLY_PRESETS,
  draftToRulePayload,
  emptyDraft,
  emptyQuickReplyDraft,
  quickReplyPresetDraft,
  fetchRules,
  presetDraft,
  ruleToDraft,
  type PresetId,
  type QuickReplyPresetId,
  type RuleDraft,
} from "./helpers";
import { tr, trD } from "../../../i18n/preklad";

const ACTION_COLORS: Record<AutomationRule["action"]["type"], string> = {
  sms: "var(--info-text)",
  email: "var(--info-text)",
  set_status: "var(--warning-text)",
  add_fee: "var(--warning-text)",
  notify: "var(--muted)",
};

function ArrowIcon({ dir }: { dir: "up" | "down" }) {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {dir === "up" ? <path d="M12 19V5M5 12l7-7 7 7" /> : <path d="M12 5v14M19 12l-7 7-7-7" />}
    </svg>
  );
}

function rulesTable() {
  return supabase ? (supabase.from("automation_rules") as any) : null;
}

/**
 * Nastavení → Komunikace se zákazníkem → Automatizace. Seznam pravidel, editor a historie.
 * Tabulky nemusí na serveru existovat – pak se ukáže tlumená poznámka
 * a nic dalšího (žádná chyba, žádný toast).
 */
export function AutomationsSection({ activeServiceId }: { activeServiceId: string }) {
  const { statuses } = useStatuses();
  const narrow = useIsNarrow();
  const hint = useSavedHint();
  const [rules, setRules] = useState<AutomationRule[]>([]);
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const [editing, setEditing] = useState<RuleDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [deleteFor, setDeleteFor] = useState<AutomationRule | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const statusLabel = useCallback((key: string) => statuses.find((s) => s.key === key)?.label ?? key, [statuses]);
  const firstStatusKey = statuses[0]?.key ?? "";

  const reload = useCallback(async () => {
    setLoading(true);
    const res = await fetchRules(activeServiceId);
    setUnavailable(!!res.error);
    setRules(res.data);
    setLoading(false);
  }, [activeServiceId]);

  useEffect(() => { void reload(); }, [reload]);

  // Zavření nabídky ⋯ klikem mimo
  useEffect(() => {
    if (!menuFor) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuFor(null);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [menuFor]);

  // Žádost o recenzi a rychlé odpovědi mají vlastní karty; obecný seznam je neukazuje.
  const sorted = useMemo(() => rules.filter((r) => !isReviewRule(r) && !isQuickReplyRule(r)).sort((a, b) => a.sort_order - b.sort_order), [rules]);
  const quickReplies = useMemo(() => rules.filter(isQuickReplyRule).sort((a, b) => a.sort_order - b.sort_order), [rules]);
  const reviewRule = useMemo(() => findReviewRule(rules), [rules]);
  const nextSortOrder = rules.length ? Math.max(...rules.map((r) => r.sort_order)) + 1 : 0;
  const onReviewSaved = useCallback((saved: AutomationRule) => {
    setRules((prev) => (prev.some((r) => r.id === saved.id) ? prev.map((r) => (r.id === saved.id ? saved : r)) : [...prev, saved]));
  }, []);

  const fail = (code: string, error: unknown, userMessage: string) =>
    reportError({ code, error, userMessage, source: "Settings.Automations", serviceId: activeServiceId });

  const openNew = () => setEditing(emptyDraft(firstStatusKey));
  const openPreset = (id: PresetId) => setEditing(presetDraft(id, statuses));
  const openNewQuickReply = () => setEditing(emptyQuickReplyDraft(firstStatusKey));
  const openQuickReplyPreset = (id: QuickReplyPresetId) => setEditing(quickReplyPresetDraft(id, firstStatusKey));
  const openEdit = (rule: AutomationRule) => { setMenuFor(null); setEditing(ruleToDraft(rule, firstStatusKey)); };

  const save = async (draft: RuleDraft) => {
    const table = rulesTable();
    const payload = draftToRulePayload(draft);
    if (!table || !payload) return;
    setSaving(true);
    try {
      if (draft.id) {
        const { data, error } = await table
          .update({ name: draft.name, active: draft.active, trigger: payload.trigger, action: payload.action, conditions: payload.conditions })
          .eq("id", draft.id)
          .select("*")
          .single();
        if (error) throw error;
        setRules((prev) => prev.map((r) => (r.id === draft.id ? (data as AutomationRule) : r)));
        showToast(draft.triggerType === "manual" ? tr("Rychlá odpověď uložena") : tr("Pravidlo uloženo"), "success");
      } else {
        const sort_order = rules.length ? Math.max(...rules.map((r) => r.sort_order)) + 1 : 0;
        const { data, error } = await table
          .insert({ service_id: activeServiceId, name: draft.name, active: draft.active, trigger: payload.trigger, action: payload.action, conditions: payload.conditions, sort_order })
          .select("*")
          .single();
        if (error) throw error;
        setRules((prev) => [...prev, data as AutomationRule]);
        showToast(draft.triggerType === "manual" ? tr("Rychlá odpověď přidána") : tr("Pravidlo vytvořeno"), "success");
      }
      setEditing(null);
    } catch (e) {
      fail("automations.save_failed", e, tr("Pravidlo se nepodařilo uložit"));
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (rule: AutomationRule) => {
    const table = rulesTable();
    if (!table) return;
    const next = !rule.active;
    setRules((prev) => prev.map((r) => (r.id === rule.id ? { ...r, active: next } : r)));
    const { error } = await table.update({ active: next }).eq("id", rule.id);
    if (error) {
      setRules((prev) => prev.map((r) => (r.id === rule.id ? { ...r, active: rule.active } : r)));
      fail("automations.toggle_failed", error, tr("Změnu se nepodařilo uložit"));
      return;
    }
    hint.show();
  };

  const duplicate = async (rule: AutomationRule) => {
    setMenuFor(null);
    const table = rulesTable();
    if (!table) return;
    const sort_order = rules.length ? Math.max(...rules.map((r) => r.sort_order)) + 1 : 0;
    const { data, error } = await table
      .insert({ service_id: activeServiceId, name: `${rule.name} (kopie)` /* bez-prekladu: název se ukládá */, active: false, trigger: rule.trigger, action: rule.action, conditions: rule.conditions, sort_order })
      .select("*")
      .single();
    if (error) { fail("automations.duplicate_failed", error, tr("Pravidlo se nepodařilo zkopírovat")); return; }
    setRules((prev) => [...prev, data as AutomationRule]);
    showToast(tr("Kopie vytvořena (vypnutá)"), "success");
  };

  const remove = async (rule: AutomationRule) => {
    const table = rulesTable();
    if (!table) return;
    const { error } = await table.delete().eq("id", rule.id);
    if (error) throw error;
    setRules((prev) => prev.filter((r) => r.id !== rule.id));
    setDeleteFor(null);
    showToast(isQuickReplyRule(rule) ? tr("Rychlá odpověď smazána") : tr("Pravidlo smazáno"), "success");
  };

  const move = async (index: number, dir: -1 | 1, list: AutomationRule[] = sorted) => {
    const table = rulesTable();
    const other = index + dir;
    if (!table || other < 0 || other >= list.length) return;
    const a = list[index];
    const b = list[other];
    // Když mají shodné sort_order (např. po ručním vložení), přečíslovat celé pořadí.
    const next = [...list];
    next[index] = b; next[other] = a;
    const renumbered = next.map((r, i) => ({ ...r, sort_order: i }));
    // Pravidla mimo přeskládaný seznam (recenze, rychlé odpovědi / ostatní) nesmí ze stavu zmizet.
    const ids = new Set(list.map((r) => r.id));
    setRules([...renumbered, ...rules.filter((r) => !ids.has(r.id))]);
    const changed = renumbered.filter((r) => rules.find((x) => x.id === r.id)?.sort_order !== r.sort_order);
    const results = await Promise.all(changed.map((r) => table.update({ sort_order: r.sort_order }).eq("id", r.id)));
    const err = results.find((r: { error: unknown }) => r.error)?.error;
    if (err) { fail("automations.reorder_failed", err, tr("Pořadí se nepodařilo uložit")); void reload(); return; }
    hint.show();
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-6)" }}>
      {/* Kotvy data-tour patří průvodci „Automatizace“ (lib/pruvodci). */}
      <Card data-tour="settings-automations-pravidla">
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "var(--space-3)", flexWrap: "wrap" }}>
          <div style={{ minWidth: 0 }}>
            <SectionHeading icon={<BoltIcon size={18} />}>{tr("Pravidla")} {hint.node}</SectionHeading>
            <div style={{ fontSize: "var(--text-sm)", color: "var(--muted)", marginTop: -6, marginBottom: "var(--space-3)" }}>
              {tr("Když se něco stane se zakázkou, jobi za vás pošle zprávu, přepne stav nebo připíše poplatek.")}
            </div>
          </div>
          {!unavailable && (
            <Button variant="primary" size="sm" icon={<PlusIcon size={14} />} data-tour="settings-automations-nove" onClick={openNew}>{tr("Nové pravidlo")}</Button>
          )}
        </div>

        {unavailable ? (
          <div style={{ color: "var(--muted)", fontSize: "var(--text-base)", padding: "var(--space-3) 0" }}>{tr("Automatizace nejsou na serveru zapnuté.")}</div>
        ) : loading ? (
          <div style={{ color: "var(--muted)", fontSize: "var(--text-base)", padding: "var(--space-3) 0" }}>{tr("Načítám…")}</div>
        ) : sorted.length === 0 ? (
          <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)", paddingTop: "var(--space-2)" }}>
            <div style={{ fontSize: "var(--text-base)", color: "var(--text)" }}>{tr("Zatím nemáte žádné pravidlo. Začněte jednou z šablon – text si pak upravíte.")}</div>
            <div style={{ display: "grid", gridTemplateColumns: narrow ? "1fr" : "repeat(3, minmax(0, 1fr))", gap: "var(--space-3)" }}>
              {PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => openPreset(p.id)}
                  style={{
                    textAlign: "left",
                    padding: "var(--space-3) var(--space-4)",
                    borderRadius: "var(--radius-sm)",
                    border: "1px solid var(--border)",
                    background: "var(--panel-2)",
                    color: "var(--text)",
                    cursor: "pointer",
                    fontFamily: "inherit",
                    display: "flex",
                    flexDirection: "column",
                    gap: 4,
                  }}
                >
                  <span style={{ fontWeight: 800, fontSize: "var(--text-base)" }}>{trD(p.title)}</span>
                  <span style={{ fontSize: "var(--text-sm)", color: "var(--muted)" }}>{trD(p.description)}</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column" }}>
            {sorted.map((rule, i) => {
              const sentence = describeRule(rule, statusLabel);
              const showName = rule.name && nazevPravidla(rule, statusLabel) !== sentence;
              return (
                <div
                  key={rule.id}
                  style={{
                    display: "flex",
                    alignItems: narrow ? "stretch" : "center",
                    flexDirection: narrow ? "column" : "row",
                    gap: "var(--space-3)",
                    padding: "var(--space-3) 0",
                    borderTop: i === 0 ? "none" : "1px solid var(--border)",
                    opacity: rule.active ? 1 : 0.65,
                  }}
                >
                  <div style={{ display: "flex", flexDirection: "column", gap: 2, flexShrink: 0 }}>
                    <Button size="sm" variant="ghost" iconOnly aria-label={tr("Posunout výš")} icon={<ArrowIcon dir="up" />} disabled={i === 0} onClick={() => void move(i, -1)} />
                    <Button size="sm" variant="ghost" iconOnly aria-label={tr("Posunout níž")} icon={<ArrowIcon dir="down" />} disabled={i === sorted.length - 1} onClick={() => void move(i, 1)} />
                  </div>
                  <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 4 }}>
                    <div style={{ fontSize: "var(--text-base)", color: "var(--text)", fontWeight: 600, lineHeight: 1.4, wordBreak: "break-word" }}>{sentence}</div>
                    <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)", flexWrap: "wrap" }}>
                      <Pill color={ACTION_COLORS[rule.action.type]}>{trD(ACTION_LABELS[rule.action.type])}</Pill>
                      {showName && <span style={{ fontSize: "var(--text-sm)", color: "var(--muted)" }}>{rule.name}</span>}
                    </div>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)", flexShrink: 0, flexWrap: "wrap" }}>
                    <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: "var(--text-sm)", color: "var(--muted)", cursor: "pointer" }}>
                      <input type="checkbox" checked={rule.active} onChange={() => void toggleActive(rule)} style={{ width: 18, height: 18, accentColor: "var(--accent)" }} />
                      {tr("Zapnuto")}
                    </label>
                    <Button size="sm" icon={<EditIcon size={14} />} onClick={() => openEdit(rule)}>{tr("Upravit")}</Button>
                    <div style={{ position: "relative" }} ref={menuFor === rule.id ? menuRef : undefined}>
                      <Button size="sm" variant="ghost" iconOnly aria-label={tr("Další akce")} aria-expanded={menuFor === rule.id} icon={<MoreIcon size={16} />} onClick={() => setMenuFor((m) => (m === rule.id ? null : rule.id))} />
                      {menuFor === rule.id && (
                        <div style={{ position: "absolute", right: 0, top: "calc(100% + 4px)", minWidth: 160, background: "var(--panel)", border: "1px solid var(--border)", borderRadius: "var(--radius-sm)", boxShadow: "var(--shadow)", zIndex: 50, overflow: "hidden" }}>
                          <MenuItem onClick={() => void duplicate(rule)}>{tr("Duplikovat")}</MenuItem>
                          <MenuItem variant="danger" onClick={() => { setMenuFor(null); setDeleteFor(rule); }}>{tr("Smazat")}</MenuItem>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {!unavailable && !loading && (
        <Card data-tour="settings-automations-rychle-odpovedi">
          <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "var(--space-3)", flexWrap: "wrap" }}>
            <div style={{ minWidth: 0 }}>
              <SectionHeading icon={<BoltIcon size={18} />}>{tr("Rychlé odpovědi v SMS chatu")}</SectionHeading>
              <div style={{ fontSize: "var(--text-sm)", color: "var(--muted)", marginTop: -6, marginBottom: "var(--space-3)" }}>
                {tr("Hotové texty, které v SMS chatu vložíte tlačítkem Rychlé odpovědi. Jobi doplní číslo zakázky, zařízení, cenu, stav, název a adresu servisu. Nic se neodešle samo – text jen předvyplní pole zprávy. V nabídce jsou i texty automatických SMS z pravidel výše.")}
              </div>
            </div>
            <Button variant="primary" size="sm" icon={<PlusIcon size={14} />} data-tour="settings-automations-nova-odpoved" onClick={openNewQuickReply}>{tr("Nová rychlá odpověď")}</Button>
          </div>
          {quickReplies.length === 0 ? (
            <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
              <div style={{ fontSize: "var(--text-base)", color: "var(--text)" }}>{tr("Zatím nemáte žádnou rychlou odpověď. Začněte jednou z šablon – text si pak upravíte.")}</div>
              <div style={{ display: "grid", gridTemplateColumns: narrow ? "1fr" : "repeat(3, minmax(0, 1fr))", gap: "var(--space-3)" }}>
                {QUICK_REPLY_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => openQuickReplyPreset(p.id)}
                    style={{ textAlign: "left", padding: "var(--space-3) var(--space-4)", borderRadius: "var(--radius-sm)", border: "1px solid var(--border)", background: "var(--panel-2)", color: "var(--text)", cursor: "pointer", fontFamily: "inherit", display: "flex", flexDirection: "column", gap: 4 }}
                  >
                    <span style={{ fontWeight: 800, fontSize: "var(--text-base)" }}>{trD(p.title)}</span>
                    <span style={{ fontSize: "var(--text-sm)", color: "var(--muted)" }}>{p.text}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column" }}>
              {quickReplies.map((rule, i) => (
                <div
                  key={rule.id}
                  style={{ display: "flex", alignItems: narrow ? "stretch" : "center", flexDirection: narrow ? "column" : "row", gap: "var(--space-3)", padding: "var(--space-3) 0", borderTop: i === 0 ? "none" : "1px solid var(--border)", opacity: rule.active ? 1 : 0.65 }}
                >
                  <div style={{ display: "flex", flexDirection: "column", gap: 2, flexShrink: 0 }}>
                    <Button size="sm" variant="ghost" iconOnly aria-label={tr("Posunout výš")} icon={<ArrowIcon dir="up" />} disabled={i === 0} onClick={() => void move(i, -1, quickReplies)} />
                    <Button size="sm" variant="ghost" iconOnly aria-label={tr("Posunout níž")} icon={<ArrowIcon dir="down" />} disabled={i === quickReplies.length - 1} onClick={() => void move(i, 1, quickReplies)} />
                  </div>
                  <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 4 }}>
                    <div style={{ fontSize: "var(--text-base)", color: "var(--text)", fontWeight: 600 }}>{rule.name}</div>
                    <div style={{ fontSize: "var(--text-sm)", color: "var(--muted)", wordBreak: "break-word" }}>{rule.action.type === "sms" ? rule.action.template : ""}</div>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)", flexShrink: 0, flexWrap: "wrap" }}>
                    <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: "var(--text-sm)", color: "var(--muted)", cursor: "pointer" }}>
                      <input type="checkbox" checked={rule.active} onChange={() => void toggleActive(rule)} style={{ width: 18, height: 18, accentColor: "var(--accent)" }} />
                      {tr("V nabídce")}
                    </label>
                    <Button size="sm" icon={<EditIcon size={14} />} onClick={() => openEdit(rule)}>{tr("Upravit")}</Button>
                    <div style={{ position: "relative" }} ref={menuFor === rule.id ? menuRef : undefined}>
                      <Button size="sm" variant="ghost" iconOnly aria-label={tr("Další akce")} aria-expanded={menuFor === rule.id} icon={<MoreIcon size={16} />} onClick={() => setMenuFor((m) => (m === rule.id ? null : rule.id))} />
                      {menuFor === rule.id && (
                        <div style={{ position: "absolute", right: 0, top: "calc(100% + 4px)", minWidth: 160, background: "var(--panel)", border: "1px solid var(--border)", borderRadius: "var(--radius-sm)", boxShadow: "var(--shadow)", zIndex: 50, overflow: "hidden" }}>
                          <MenuItem onClick={() => void duplicate(rule)}>{tr("Duplikovat")}</MenuItem>
                          <MenuItem variant="danger" onClick={() => { setMenuFor(null); setDeleteFor(rule); }}>{tr("Smazat")}</MenuItem>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {!unavailable && !loading && (
        <ReviewRequestCard serviceId={activeServiceId} rule={reviewRule} statuses={statuses} nextSortOrder={nextSortOrder} onSaved={onReviewSaved} />
      )}

      {!unavailable && <RunsCard serviceId={activeServiceId} rules={rules} statusLabel={statusLabel} />}

      {editing && (
        <RuleEditor serviceId={activeServiceId} initial={editing} statuses={statuses} saving={saving} onCancel={() => setEditing(null)} onSave={(d) => void save(d)} />
      )}

      <ConfirmDialog
        open={!!deleteFor}
        title={deleteFor && isQuickReplyRule(deleteFor) ? tr("Smazat rychlou odpověď?") : tr("Smazat pravidlo?")}
        message={deleteFor ? (isQuickReplyRule(deleteFor) ? tr("„{name}“ zmizí z nabídky v SMS chatu.", { name: deleteFor.name }) : tr("„{name}“ se smaže. Historie spuštění zůstane.", { name: nazevPravidla(deleteFor, statusLabel) })) : ""}
        confirmLabel={tr("Smazat")}
        variant="danger"
        onConfirm={() => (deleteFor ? remove(deleteFor) : undefined)}
        onCancel={() => setDeleteFor(null)}
      />
    </div>
  );
}
