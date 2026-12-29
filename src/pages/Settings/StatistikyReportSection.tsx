import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Button, Card, Input, Segmented, SettingRow, SettingRows, useSavedHint } from "../../components/ui";
import { showToast } from "../../components/Toast";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { supabase, supabaseUrl, supabaseFetch } from "../../lib/supabaseClient";
import { nactiServiceConfig, ulozZmenuCasti } from "../../lib/serviceSettingsSync";
import {
  MAX_PRIJEMCU,
  nastaveniReportuZConfigu,
  platnyEmail,
  type FrekvenceReportu,
  type NastaveniReportu,
} from "../../../supabase/functions/_shared/statistikyReport";
import { tr, trN } from "../../i18n/preklad";
import { datumCasText } from "../../i18n/format";
import { obdobiReportuText, vetaServeru } from "../../lib/vetyServeru";

/**
 * Nastavení → Doplňkové služby → Report statistik.
 *
 * Majitel si zapne, že mu jednou za měsíc (nebo týden) přijde e-mailem PDF
 * se statistikami servisu – obrat, zisk, marže, zakázky, opravy, zařízení,
 * zákazníci, technici, pobočky. Posílá to edge funkce
 * `statistics-report-send` z cronu; tady se jen ukládá nastavení do
 * `service_settings.config.statistiky_report` a dají se vyzkoušet tři věci:
 * ukázka PDF, zkušební e-mail na sebe a odeslání příjemcům hned.
 */
type Odeslani = { id: string; sent_at: string; prijemci: string[]; ok: boolean; chyba: string | null; nazev_obdobi: string; planovane: boolean };

/** Stejný nadpis karty jako v Settings.tsx (tam je jen místní funkce). */
function CardHeader({ title, description, right }: { title: ReactNode; description?: ReactNode; right?: ReactNode }) {
  return (
    <div style={{ marginBottom: "var(--space-3)" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "var(--space-2)" }}>
        <div style={{ fontWeight: 900, fontSize: "var(--text-base)", color: "var(--text)" }}>{title}</div>
        {right}
      </div>
      {description ? <div style={{ fontSize: "var(--text-sm)", color: "var(--muted)", marginTop: 2, lineHeight: 1.5 }}>{description}</div> : null}
    </div>
  );
}

const HODINY = Array.from({ length: 24 }, (_, h) => h);

async function zavolejReport(serviceId: string, mode: "test" | "now" | "preview", obdobi: "predchozi" | "aktualni") {
  if (!supabase || !supabaseUrl) throw new Error(tr("Aplikace není připojená ke cloudu."));
  const { data } = await supabase.auth.getSession();
  const token = data?.session?.access_token;
  if (!token) throw new Error(tr("Nejste přihlášeni."));
  const res = await supabaseFetch(`${supabaseUrl}/functions/v1/statistics-report-send`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ service_id: serviceId, mode, obdobi }),
  });
  const raw = await res.text();
  const odpoved = raw ? JSON.parse(raw) : {};
  if (!res.ok) throw new Error(vetaServeru(odpoved?.error) ?? tr("Chyba {status}", { status: res.status }));
  return odpoved as { ok: true; filename?: string; pdf_base64?: string; sent_to?: string[]; obdobi?: string };
}

function stahniPdf(base64: string, nazev: string) {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = nazev;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function StatistikyReportSection({ activeServiceId }: { activeServiceId: string | null }) {
  const [nastaveni, setNastaveni] = useState<NastaveniReportu>(nastaveniReportuZConfigu(undefined));
  const ulozene = useRef<NastaveniReportu>(nastaveni);
  const [nacitam, setNacitam] = useState(true);
  const [chybaNacteni, setChybaNacteni] = useState(false);
  const [novyEmail, setNovyEmail] = useState("");
  const [odeslani, setOdeslani] = useState<Odeslani[]>([]);
  const [bezi, setBezi] = useState<"test" | "now" | "preview" | null>(null);
  const [obdobi, setObdobi] = useState<"predchozi" | "aktualni">("predchozi");
  const [potvrditOdeslani, setPotvrditOdeslani] = useState(false);
  const hint = useSavedHint();

  const nactiOdeslani = useCallback(async () => {
    if (!supabase || !activeServiceId) return;
    const { data } = await (supabase.from("statistiky_report_odeslani") as any)
      .select("id,sent_at,prijemci,ok,chyba,nazev_obdobi,planovane")
      .eq("service_id", activeServiceId)
      .order("sent_at", { ascending: false })
      .limit(5);
    setOdeslani((data as Odeslani[] | null) ?? []);
  }, [activeServiceId]);

  useEffect(() => {
    if (!activeServiceId || !supabase) {
      setNacitam(false);
      return;
    }
    let zruseno = false;
    void (async () => {
      const nactene = await nactiServiceConfig(activeServiceId);
      if (zruseno) return;
      if (nactene.stav === "chyba") {
        // Bez načteného nastavení by se přepsali příjemci prázdným seznamem.
        setChybaNacteni(true);
        setNacitam(false);
        return;
      }
      setChybaNacteni(false);
      const zDb = nastaveniReportuZConfigu(nactene.stav === "ok" ? nactene.config.statistiky_report : undefined);
      ulozene.current = zDb;
      setNastaveni(zDb);
      setNacitam(false);
      void nactiOdeslani();
    })();
    return () => { zruseno = true; };
  }, [activeServiceId, nactiOdeslani]);

  const uloz = useCallback(async (next: NastaveniReportu) => {
    setNastaveni(next);
    if (!activeServiceId) return;
    const r = await ulozZmenuCasti(activeServiceId, "statistiky_report", ulozene.current, next);
    if (r.error) {
      console.error("[StatistikyReport] uložení selhalo", r.error);
      showToast(tr("Nastavení se nepodařilo uložit"), "error");
      return;
    }
    if (r.hodnota) {
      const zapsane = nastaveniReportuZConfigu(r.hodnota);
      ulozene.current = zapsane;
      setNastaveni((ted) => (ted === next ? zapsane : ted));
    }
    hint.show();
  }, [activeServiceId, hint]);

  const pridejEmail = () => {
    const e = novyEmail.trim().toLowerCase();
    if (!platnyEmail(e)) {
      showToast(tr("Zadejte platnou e-mailovou adresu."), "error");
      return;
    }
    if (nastaveni.emaily.includes(e)) {
      setNovyEmail("");
      return;
    }
    if (nastaveni.emaily.length >= MAX_PRIJEMCU) {
      showToast(tr("Nejvýš {max} příjemců.", { max: MAX_PRIJEMCU }), "error");
      return;
    }
    void uloz({ ...nastaveni, emaily: [...nastaveni.emaily, e] });
    setNovyEmail("");
  };

  const spust = async (mode: "test" | "now" | "preview") => {
    if (!activeServiceId) return;
    setBezi(mode);
    try {
      const r = await zavolejReport(activeServiceId, mode, obdobi);
      if (mode === "preview" && r.pdf_base64) {
        stahniPdf(r.pdf_base64, r.filename ?? "jobi-report.pdf");
        showToast(tr("Ukázka za {obdobi} stažena.", { obdobi: obdobiReportuText(r.obdobi) ?? tr("období") }), "success");
      } else if (mode === "test") {
        showToast(tr("Zkušební report odeslán na {sent_to}.", { sent_to: r.sent_to?.[0] ?? tr("váš e-mail") }), "success");
      } else {
        showToast(trN(r.sent_to?.length ?? 0, "Report za {obdobi} odeslán {n} příjemci.", "Report za {obdobi} odeslán {n} příjemcům.", "Report za {obdobi} odeslán {n} příjemcům.", { obdobi: obdobiReportuText(r.obdobi) ?? tr("období") }), "success");
      }
      void nactiOdeslani();
    } catch (e) {
      showToast(e instanceof Error ? e.message : tr("Odeslání selhalo."), "error");
    } finally {
      setBezi(null);
    }
  };

  if (nacitam) return <div style={{ color: "var(--muted)" }}>{tr("Načítám…")}</div>;
  if (chybaNacteni) {
    return (
      <div style={{ color: "var(--danger-text, #dc2626)" }}>
        {tr("Nastavení reportu se nepodařilo načíst. Zkuste to za chvíli – měnit ho teď nejde, přepsali by se příjemci.")}
      </div>
    );
  }

  const bezPrijemcu = nastaveni.zapnuto && nastaveni.emaily.length === 0;

  return (
    <>
      <Card>
        <CardHeader
          title={tr("Report statistik e-mailem")}
          description={tr("Jednou za měsíc nebo týden přijde na zadané adresy PDF se statistikami servisu: obrat, zisk a marže, počty zakázek, nejčastější opravy a zařízení, hodnotní a pravidelní zákazníci, technici a pobočky – vždy se srovnáním s předchozím obdobím. Čísla jsou stejná jako na stránce Statistiky.")}
          right={hint.node}
        />
        <SettingRows>
          <SettingRow
            clickable
            dataTour="report-zapnout"
            label={tr("Posílat report e-mailem")}
            description={!nastaveni.zapnuto ? tr("Vypnuto – nic se neposílá.")
              : nastaveni.frekvence === "tydne" ? tr("Odejde každé pondělí v {hodina}:00 za právě skončené období.", { hodina: nastaveni.hodina })
              : tr("Odejde 1. den v měsíci v {hodina}:00 za právě skončené období.", { hodina: nastaveni.hodina })}
            control={<input type="checkbox" checked={nastaveni.zapnuto} onChange={(e) => void uloz({ ...nastaveni, zapnuto: e.target.checked })} />}
          />
          <SettingRow
            dataTour="report-frekvence"
            label={tr("Jak často")}
            description={nastaveni.frekvence === "tydne" ? tr("Každé pondělí za minulý týden (pondělí–neděle).") : tr("Prvního v měsíci za minulý měsíc.")}
            control={
              <Segmented<FrekvenceReportu>
                size="sm"
                ariaLabel={tr("Frekvence reportu")}
                value={nastaveni.frekvence}
                onChange={(v) => void uloz({ ...nastaveni, frekvence: v })}
                options={[{ value: "mesicne", label: tr("Měsíčně") }, { value: "tydne", label: tr("Týdně") }]}
              />
            }
          />
          <SettingRow
            label={tr("Hodina odeslání")}
            description={tr("Pražský čas. Report odejde v první celé hodině od této chvíle.")}
            control={
              <select
                aria-label={tr("Hodina odeslání")}
                value={nastaveni.hodina}
                onChange={(e) => void uloz({ ...nastaveni, hodina: Number(e.target.value) })}
                className="ui-input"
                style={{ width: "auto", minWidth: 90 }}
              >
                {HODINY.map((h) => <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>)}
              </select>
            }
          />
        </SettingRows>

        <div data-tour="report-prijemci" style={{ marginTop: "var(--space-4)" }}>
          <div style={{ fontWeight: 700, fontSize: "var(--text-sm)", marginBottom: 6 }}>{tr("Příjemci")}</div>
          {bezPrijemcu && (
            <div role="alert" style={{ fontSize: "var(--text-sm)", color: "var(--danger-text, #dc2626)", marginBottom: 8 }}>
              {tr("Report je zapnutý, ale nemá komu chodit – přidejte aspoň jednu adresu.")}
            </div>
          )}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 8 }}>
            {nastaveni.emaily.length === 0 && <span style={{ fontSize: "var(--text-sm)", color: "var(--muted)" }}>{tr("Zatím žádná adresa.")}</span>}
            {nastaveni.emaily.map((e) => (
              <span key={e} style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "4px 8px 4px 10px", borderRadius: 999, border: "1px solid var(--border)", background: "var(--panel-2)", fontSize: "var(--text-sm)" }}>
                {e}
                <button
                  type="button"
                  aria-label={tr("Odebrat {e}", { e })}
                  title={tr("Odebrat")}
                  onClick={() => void uloz({ ...nastaveni, emaily: nastaveni.emaily.filter((x) => x !== e) })}
                  style={{ border: "none", background: "none", cursor: "pointer", color: "var(--muted)", fontSize: 14, lineHeight: 1, padding: 0 }}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
          <form
            onSubmit={(e) => { e.preventDefault(); pridejEmail(); }}
            style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}
          >
            <Input
              type="email"
              aria-label={tr("Nový příjemce")}
              placeholder={tr("majitel@servis.cz")}
              value={novyEmail}
              onChange={(e) => setNovyEmail(e.target.value)}
              style={{ minWidth: 240, flex: "1 1 240px", maxWidth: 360 }}
            />
            <Button type="submit" size="sm" variant="soft" disabled={!novyEmail.trim()}>{tr("Přidat příjemce")}</Button>
          </form>
        </div>
      </Card>

      <Card style={{ marginTop: "var(--space-4)" }}>
        <CardHeader
          title={tr("Vyzkoušet")}
          description={tr("Ukázku PDF si stáhnete hned, zkušební e-mail přijde jen vám. „Poslat teď“ odešle report všem příjemcům mimo plán.")}
        />
        <div data-tour="report-vyzkouset" style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
          <Segmented<"predchozi" | "aktualni">
            size="sm"
            ariaLabel={tr("Období pro zkušební report")}
            value={obdobi}
            onChange={setObdobi}
            options={[
              { value: "predchozi", label: nastaveni.frekvence === "tydne" ? tr("Minulý týden") : tr("Minulý měsíc") },
              { value: "aktualni", label: nastaveni.frekvence === "tydne" ? tr("Tento týden") : tr("Tento měsíc") },
            ]}
          />
          <Button size="sm" variant="soft" disabled={bezi !== null} onClick={() => void spust("preview")}>
            {bezi === "preview" ? tr("Připravuji PDF…") : tr("Stáhnout ukázku PDF")}
          </Button>
          <Button size="sm" variant="soft" disabled={bezi !== null} onClick={() => void spust("test")}>
            {bezi === "test" ? tr("Odesílám…") : tr("Poslat zkušební na můj e-mail")}
          </Button>
          <Button size="sm" disabled={bezi !== null || nastaveni.emaily.length === 0} title={nastaveni.emaily.length === 0 ? tr("Nejdřív přidejte příjemce") : undefined} onClick={() => setPotvrditOdeslani(true)}>
            {bezi === "now" ? tr("Odesílám…") : tr("Poslat teď příjemcům")}
          </Button>
        </div>

        {odeslani.length > 0 && (
          <div style={{ marginTop: "var(--space-4)" }}>
            <div style={{ fontWeight: 700, fontSize: "var(--text-sm)", marginBottom: 6 }}>{tr("Poslední odeslání")}</div>
            <div style={{ display: "grid", gap: 4 }}>
              {odeslani.map((o) => (
                <div key={o.id} style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "baseline", fontSize: "var(--text-sm)", padding: "6px 0", borderTop: "1px solid var(--border)" }}>
                  <span style={{ color: o.ok ? "var(--success-text, #16a34a)" : "var(--danger-text, #dc2626)", fontWeight: 700 }}>{o.ok ? "✓" : "✕"}</span>
                  <span style={{ color: "var(--muted)", whiteSpace: "nowrap" }}>{datumCasText(new Date(o.sent_at), { day: "numeric", month: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit" })}</span>
                  <span style={{ fontWeight: 600 }}>{obdobiReportuText(o.nazev_obdobi)}</span>
                  <span style={{ color: "var(--muted)" }}>{o.planovane ? tr("plánované") : tr("ručně")} · {o.prijemci.join(", ")}</span>
                  {!o.ok && o.chyba && <span style={{ color: "var(--danger-text, #dc2626)" }}>{vetaServeru(o.chyba)}</span>}
                </div>
              ))}
            </div>
          </div>
        )}
      </Card>

      <ConfirmDialog
        open={potvrditOdeslani}
        title={tr("Poslat report teď")}
        message={tr("Report za {obdobi} odejde na: {emaily}.", {
          obdobi: obdobi === "aktualni" ? (nastaveni.frekvence === "tydne" ? tr("tento týden") : tr("tento měsíc")) : (nastaveni.frekvence === "tydne" ? tr("minulý týden") : tr("minulý měsíc")),
          emaily: nastaveni.emaily.join(", "),
        })}
        confirmLabel={tr("Odeslat")}
        cancelLabel={tr("Zrušit")}
        onConfirm={() => { setPotvrditOdeslani(false); void spust("now"); }}
        onCancel={() => setPotvrditOdeslani(false)}
      />
    </>
  );
}
