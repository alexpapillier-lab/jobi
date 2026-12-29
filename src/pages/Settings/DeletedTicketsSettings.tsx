import { srozumitelnaChyba } from "../../lib/srozumitelnaChyba";
import { useState, useEffect } from "react";
import { useAuth } from "../../auth/AuthProvider";
import { showToast } from "../../components/Toast";
import { supabase } from "../../lib/supabaseClient";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { Card } from "../../lib/settingsUi";
import { JMENO_SYSTEM, skrytyRootOwner } from "../../lib/rootOwner";
import { datumCasText } from "../../i18n/format";
import { tr } from "../../i18n/preklad";
import { fetchAllPages, nactiPodleId } from "../../lib/fetchAllPages";

type DeletedTicketsSettingsProps = {
  activeServiceId: string | null;
};

export function DeletedTicketsSettings({ activeServiceId }: DeletedTicketsSettingsProps) {
  const { session } = useAuth();
  const [deletedTickets, setDeletedTickets] = useState<any[]>([]);
  const [deletedByMap, setDeletedByMap] = useState<Record<string, string | null>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Restore dialog states
  const [restoreDialogOpen, setRestoreDialogOpen] = useState(false);
  const [restoreTicketId, setRestoreTicketId] = useState<string | null>(null);

  // Load deleted tickets and who deleted them (from ticket_history)
  useEffect(() => {
    if (!activeServiceId || !session || !supabase) {
      setDeletedTickets([]);
      setDeletedByMap({});
      setError(null);
      return;
    }

    const loadDeletedTickets = async () => {
      if (!supabase) return;
      setLoading(true);
      setError(null);

      try {
        const klient = supabase;
        const { data, error: chybaNacteni } = await fetchAllPages<any>((from, to) => (klient.from("tickets") as any)
          .select("id, code, title, status, customer_name, customer_phone, created_at, deleted_at")
          .eq("service_id", activeServiceId)
          .not("deleted_at", "is", null)
          .order("deleted_at", { ascending: false })
          .order("id")
          .range(from, to));
        const fetchError = chybaNacteni as { message: string } | null;

        if (fetchError) {
          setError(tr("Chyba při načítání smazaných zakázek: {message}", { message: srozumitelnaChyba(fetchError.message) }));
          setDeletedTickets([]);
          setDeletedByMap({});
          setLoading(false);
          return;
        }

        const tickets = data || [];
        setDeletedTickets(tickets);

        if (tickets.length === 0) {
          setDeletedByMap({});
          setLoading(false);
          return;
        }

        const ticketIds = tickets.map((t: any) => t.id);
        const { data: historyRows } = await nactiPodleId<any>(ticketIds, (davka) => (klient as any)
          .from("ticket_history")
          .select("ticket_id, changed_by")
          .in("ticket_id", davka)
          .eq("action", "deleted"));

        const userIds = [...new Set((historyRows || []).map((r: any) => r.changed_by).filter(Boolean))];
        const nicknames: Record<string, string> = {};
        if (userIds.length > 0) {
          const { data: profiles } = await (supabase as any).from("profiles").select("id, nickname").in("id", userIds);
          if (profiles) {
            for (const p of profiles) {
              if (p.nickname) nicknames[p.id] = p.nickname;
            }
          }
        }

        const map: Record<string, string | null> = {};
        for (const r of historyRows || []) {
          // Dřív tu přednost operátorů vracela vždycky začátek id místo
          // přezdívky. Smazání od majitele aplikace je pro ostatní „Systém“.
          const kdo = r.changed_by ? String(r.changed_by) : null;
          map[r.ticket_id] = !kdo
            ? null
            : skrytyRootOwner(kdo, session?.user?.id) ? JMENO_SYSTEM : nicknames[kdo] ?? `${kdo.slice(0, 8)}…`;
        }
        setDeletedByMap(map);
      } catch (err) {
        const errorMessage = err instanceof Error ? err.message : tr("Neznámá chyba");
        setError(tr("Chyba při načítání smazaných zakázek: {errorMessage}", { errorMessage }));
        setDeletedTickets([]);
        setDeletedByMap({});
      } finally {
        setLoading(false);
      }
    };

    loadDeletedTickets();
  }, [activeServiceId, session]);

  const handleRestoreTicket = async () => {
    if (!restoreTicketId || !supabase) return;

    try {
      const { error } = await (supabase.rpc as any)("restore_ticket", {
        p_ticket_id: restoreTicketId,
      });

      if (error) {
        throw error;
      }

      // Remove ticket from local list
      setDeletedTickets((prev) => prev.filter((t) => t.id !== restoreTicketId));

      showToast(tr("Zakázka byla obnovena"), "success");
      setRestoreDialogOpen(false);
      setRestoreTicketId(null);
    } catch (err: any) {
      const errorMessage = err?.message || tr("Neznámá chyba");
      if (errorMessage.includes("Not authorized") || errorMessage.includes("permission")) {
        showToast(tr("Nemáte oprávnění obnovit zakázku"), "error");
      } else {
        showToast(tr("Chyba při obnovování zakázky: {errorMessage}", { errorMessage }), "error");
      }
    }
  };

  const border = "1px solid var(--border)";

  return (
    <>
      <Card>
        <div style={{ fontWeight: 950, fontSize: 14, marginBottom: 12, color: "var(--text)" }}>{tr("Smazané zakázky")}</div>
        <div style={{ fontSize: 13, color: "var(--muted)", marginBottom: 16 }}>
          {tr("Zobrazují se zakázky, které byly přesunuty do smazaných")}
        </div>

        {loading ? (
          <div style={{ color: "var(--muted)", fontSize: 13 }}>{tr("Načítání...")}</div>
        ) : error ? (
          <div style={{ color: "rgba(239,68,68,0.9)", fontSize: 13 }}>{error}</div>
        ) : deletedTickets.length === 0 ? (
          <div style={{ color: "var(--muted)", fontSize: 13 }}>{tr("Žádné smazané zakázky")}</div>
        ) : (
          <div style={{ display: "grid", gap: 12 }}>
            {deletedTickets.map((ticket) => (
              <div
                key={ticket.id}
                style={{
                  padding: 16,
                  borderRadius: 12,
                  border,
                  background: "var(--panel)",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                }}
              >
                <div>
                  {/* Číslo zakázky je jediné, podle čeho se v koši dá poznat,
                      která to je – dvě opravy stejného telefonu vypadají jinak
                      úplně stejně. */}
                  <div style={{ fontWeight: 800, fontSize: 14, color: "var(--text)" }}>
                    {ticket.code ? <span style={{ fontFamily: "var(--font-mono, monospace)" }}>{ticket.code}</span> : null}
                    {ticket.code ? " · " : ""}
                    {ticket.title || tr("Neznámá zakázka")}
                  </div>
                  {ticket.customer_name && (
                    <div style={{ fontSize: 13, color: "var(--muted)", marginTop: 4 }}>
                      {ticket.customer_name}
                      {ticket.customer_phone && ` · ${ticket.customer_phone}`}
                    </div>
                  )}
                  {ticket.deleted_at && (
                    <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4 }}>
                      {tr("Smazáno: {kdy}", { kdy: datumCasText(new Date(ticket.deleted_at), { day: "numeric", month: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit" }) })}
                      {deletedByMap[ticket.id] && ` · ${deletedByMap[ticket.id]}`}
                    </div>
                  )}
                </div>
                <button
                  onClick={() => {
                    setRestoreTicketId(ticket.id);
                    setRestoreDialogOpen(true);
                          }}
                          style={{
                    padding: "8px 16px",
                    borderRadius: 10,
                    border,
                    background: "var(--accent)",
                    color: "var(--accent-fg)",
                    fontSize: 13,
                    fontWeight: 700,
                            cursor: "pointer",
                          }}
                        >
                  {tr("Obnovit")}
                        </button>
                      </div>
            ))}
                    </div>
        )}
      </Card>

      {/* Restore ticket confirmation dialog */}
      <ConfirmDialog
        open={restoreDialogOpen}
        title={tr("Obnovit zakázku")}
        message={tr("Opravdu chcete tuto zakázku obnovit?")}
        confirmLabel={tr("Obnovit")}
        cancelLabel={tr("Zrušit")}
        variant="default"
        onConfirm={handleRestoreTicket}
        onCancel={() => {
          setRestoreDialogOpen(false);
          setRestoreTicketId(null);
        }}
      />
    </>
  );
}
