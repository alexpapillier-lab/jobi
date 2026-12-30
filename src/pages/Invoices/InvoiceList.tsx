import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Button, Card, Input, PageHeader, Pill } from "../../components/ui";
import { CheckIcon, DocumentIcon, DownloadIcon, PlusIcon } from "../../components/icons";
import { formatCurrency } from "../../lib/invoiceMath";
import { zobrazCislo } from "../../lib/invoiceNumbering";
import { OverflowMenu } from "../../components/orders/OverflowMenu";
import {
  KIND_COLORS,
  KIND_LABELS,
  STATUS_COLORS,
  STATUS_LABELS,
  asKind,
  asStatus,
  daysOverdue,
  formatDate,
  pluralDny,
  pluralFaktury,
  todayIso,
  type Invoice,
  type InvoiceKind,
  type InvoiceStatus,
  type KindFilter,
  type ListFilter,
} from "./types";
import { asZpusobPlatby, ZPUSOB_PLATBY_LABELS } from "./types";
import {
  OBDOBI_LABELS,
  VYCHOZI_FILTR,
  filtruj,
  sectiPoMenach,
  serad,
  spoctiPrehled,
  type FiltrFaktur,
  type Obdobi,
  type RadiciKlic,
  type Razeni,
  type SumyMen,
  cekaNaUhradu,
} from "./prehled";
import "./faktury.css";

const STAVY: { value: ListFilter; label: string }[] = [
  { value: "all", label: "Vše" },
  { value: "unpaid", label: "K úhradě" },
  { value: "overdue", label: "Po splatnosti" },
  { value: "paid", label: "Zaplacené" },
  { value: "draft", label: "Koncepty" },
  { value: "cancelled", label: "Stornované" },
];

const DRUHY: { value: KindFilter; label: string }[] = [
  { value: "all", label: "Všechny druhy" },
  { value: "invoice", label: "Faktury" },
  { value: "proforma", label: "Zálohové" },
  { value: "credit_note", label: "Dobropisy" },
];

/** Kolik faktur se vykreslí hned a kolik přidá „Zobrazit další“. */
const FAKTUR_NAPOPRVE = 100;
const FAKTUR_DALSI = 200;

/** Úzké okno (telefon) – seznam se kreslí jako karty, ne tabulka. */
function useUzkeOkno(): boolean {
  const dotaz = "(max-width: 900px)";
  const [uzke, setUzke] = useState(() => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(dotaz).matches);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(dotaz);
    const zmena = () => setUzke(mq.matches);
    zmena();
    mq.addEventListener?.("change", zmena);
    return () => mq.removeEventListener?.("change", zmena);
  }, []);
  return uzke;
}

/** „38 420,00 Kč + 310,00 €“ – měny se nesčítají dohromady. */
function textSum(sumy: SumyMen): { hlavni: string; dalsi: string } {
  if (sumy.length === 0) return { hlavni: formatCurrency(0), dalsi: "" };
  const [prvni, ...ostatni] = sumy;
  return { hlavni: formatCurrency(prvni.castka, prvni.mena), dalsi: ostatni.map((s) => `+ ${formatCurrency(s.castka, s.mena)}`).join(" ") };
}

/**
 * Seznam faktur: přehled nahoře, filtry a tabulka (na telefonu karty).
 *
 * Data a akce drží rodič (Invoices.tsx); filtrování, součty a řazení jsou
 * v prehled.ts, aby dlaždice a filtry počítaly stejně.
 */
export function InvoiceList({
  invoices,
  loading,
  nenacteno = false,
  onZnovu,
  filtr,
  onFiltr,
  razeni,
  onRazeni,
  firmy = [],
  nazevHlavniFirmy,
  vybranaId,
  onNew,
  jenCteni = false,
  onUzaverka,
  onSouhrnna,
  onExport,
  onExportDalsi,
  onOpen,
  onPoradi,
  onZaplacene,
  upozorneni,
}: {
  invoices: Invoice[];
  loading: boolean;
  /** Poslední načtení selhalo – prázdný seznam pak neznamená „žádné faktury“. */
  nenacteno?: boolean;
  onZnovu?: () => void;
  filtr: FiltrFaktur;
  onFiltr: (f: FiltrFaktur) => void;
  razeni: Razeni;
  onRazeni: (r: Razeni) => void;
  /** Další firmy (IČO) servisu – výběr firmy se ukáže, jen když nějaké jsou. */
  firmy?: { id: string; nazev: string }[];
  nazevHlavniFirmy?: string;
  /** Doklad otevřený v detailu – řádek se zvýrazní. */
  vybranaId?: string | null;
  onNew: () => void;
  /** Člen bez práva fakturovat: bez tlačítek pro založení dokladu. */
  jenCteni?: boolean;
  /** Denní uzávěrka – zaplacené doklady podle způsobu platby. */
  onUzaverka?: () => void;
  /** Souhrnná faktura za víc zakázek jednoho zákazníka. */
  onSouhrnna?: () => void;
  /** Export pro účetní – dostane doklady podle aktuálního filtru. */
  onExport?: (doklady: Invoice[]) => void;
  /** Další exporty podle aktuálního filtru: položky, rozpis DPH, Pohoda XML. */
  onExportDalsi?: (druh: "polozky" | "dph" | "pohoda", doklady: Invoice[]) => void;
  onOpen: (inv: Invoice) => void;
  /** Doklady v pořadí, v jakém jsou právě vidět – pro šipky „předchozí / další“ v detailu. */
  onPoradi?: (doklady: Invoice[]) => void;
  /** Označit víc faktur naráz jako zaplacené; `hotovo` po úspěchu ukončí výběr. */
  onZaplacene?: (doklady: Invoice[], hotovo: () => void) => void;
  /** Lišta pod hlavičkou (automatické koncepty a chyby). */
  upozorneni?: ReactNode;
}) {
  const today = todayIso();
  const uzke = useUzkeOkno();
  const prehled = useMemo(() => spoctiPrehled(invoices, today, (d) => daysOverdue(d, today)), [invoices, today]);
  const { vysledek, pocty } = useMemo(() => filtruj(invoices, filtr, today), [invoices, filtr, today]);
  const serazene = useMemo(() => serad(vysledek, razeni), [vysledek, razeni]);
  useEffect(() => { onPoradi?.(serazene); }, [serazene, onPoradi]);

  // Vykresluje se jen začátek výsledku: tisíce řádků najednou blokovaly
  // obrazovku na sekundy. Filtry a hledání dál běží nad všemi fakturami.
  const [limit, setLimit] = useState(FAKTUR_NAPOPRVE);
  const [limitPro, setLimitPro] = useState({ filtr, razeni });
  if (limitPro.filtr !== filtr || limitPro.razeni !== razeni) {
    setLimitPro({ filtr, razeni });
    setLimit(FAKTUR_NAPOPRVE);
  }
  const videt = serazene.length > limit ? serazene.slice(0, limit) : serazene;

  // Výběr víc faktur k označení jako zaplacené; null = běžný seznam.
  const [vyber, setVyber] = useState<ReadonlySet<string> | null>(null);
  const keKliknuti = useMemo(() => serazene.filter(cekaNaUhradu), [serazene]);
  // Co filtr mezitím schoval, se neoznačí – platí jen to, co je vidět v seznamu.
  const vybrane = vyber ? keKliknuti.filter((i) => vyber.has(i.id)) : [];
  const prepni = (id: string) => setVyber((v) => { const n = new Set(v); if (!n.delete(id)) n.add(id); return n; });

  const hasAny = invoices.length > 0;
  const maDruhy = invoices.some((i) => asKind(i) !== "invoice");
  const zmen = (patch: Partial<FiltrFaktur>) => onFiltr({ ...filtr, ...patch });
  const filtrZapnuty = filtr.stav !== "all" || filtr.druh !== "all" || filtr.obdobi !== "vse" || filtr.firma !== "all" || filtr.hledat.trim() !== "";
  const soucetVyberu = useMemo(() => textSum(sectiPoMenach(vysledek.filter((i) => i.status !== "draft" && i.status !== "cancelled"))), [vysledek]);

  const soucetVybranych = textSum(sectiPoMenach(vybrane));
  const stavVyberu = (inv: Invoice): StavVyberu => (!vyber ? null : !cekaNaUhradu(inv) ? "nejde" : vyber.has(inv.id) ? "ano" : "ne");

  const kUhrade = textSum(prehled.kUhrade.sumy);
  const poSpl = textSum(prehled.poSplatnosti.sumy);
  const zaplaceno = textSum(prehled.zaplacenoMesic.sumy);
  const vystaveno = textSum(prehled.vystavenoMesic.sumy);
  const mesic = new Date().toLocaleDateString("cs-CZ", { month: "long" });

  return (
    <div className="fa-stranka">
      <PageHeader
        title="Faktury"
        subtitle={hasAny ? pluralFaktury(invoices.length) : undefined}
        actions={
          <>
            {onUzaverka && (
              <Button data-tour="invoices-uzaverka" variant="soft" size={uzke ? "sm" : "md"} onClick={onUzaverka} title="Zaplacené doklady za den podle způsobu platby">
                Uzávěrka
              </Button>
            )}
            {onSouhrnna && (
              <Button variant="soft" size={uzke ? "sm" : "md"} data-tour="invoices-souhrnna" onClick={onSouhrnna} title="Jedna faktura za vydané zakázky zákazníka v období">
                Souhrnná faktura
              </Button>
            )}
            {onExport && hasAny && (
              <Button
                variant="soft"
                size={uzke ? "sm" : "md"}
                icon={<DownloadIcon size={16} />}
                onClick={() => onExport(serazene)}
                data-testid="faktury-export"
                title="CSV pro účetní: doklady podle aktuálního filtru (bez konceptů)"
              >
                Export pro účetní
              </Button>
            )}
            {onExportDalsi && hasAny && (
              <OverflowMenu
                ariaLabel="Další exporty pro účetní"
                size={uzke ? "sm" : "md"}
                items={[
                  { label: "CSV s položkami", title: "Jeden řádek na položku dokladu", onSelect: () => onExportDalsi("polozky", serazene) },
                  { label: "CSV s rozpisem DPH", title: "Základ a daň po sazbách, jeden řádek na doklad", onSelect: () => onExportDalsi("dph", serazene) },
                  { label: "Pohoda XML", title: "Vydané doklady k importu do účetního programu Pohoda", onSelect: () => onExportDalsi("pohoda", serazene) },
                ]}
              />
            )}
            {!jenCteni && (
              <Button data-tour="invoices-nova" variant="primary" size={uzke ? "sm" : "md"} icon={<PlusIcon size={16} />} onClick={onNew}>
                Nová faktura
              </Button>
            )}
          </>
        }
      />

      {upozorneni}

      {hasAny && (
        <div className="fa-dlazdice" data-tour="invoices-dlazdice">
          <StatTile
            label="K úhradě"
            value={kUhrade.hlavni}
            extra={kUhrade.dalsi}
            meta={prehled.kUhrade.poSplatnostiPocet > 0 ? `${pluralFaktury(prehled.kUhrade.pocet)} · ${prehled.kUhrade.poSplatnostiPocet} po splatnosti` : pluralFaktury(prehled.kUhrade.pocet)}
            active={filtr.stav === "unpaid" && filtr.obdobi === "vse"}
            onClick={() => onFiltr({ ...VYCHOZI_FILTR, stav: "unpaid" })}
            testId="dlazdice-k-uhrade"
          />
          <StatTile
            label="Po splatnosti"
            value={poSpl.hlavni}
            extra={poSpl.dalsi}
            meta={prehled.poSplatnosti.pocet > 0 ? `${pluralFaktury(prehled.poSplatnosti.pocet)} · nejstarší ${pluralDny(prehled.poSplatnosti.nejstarsiDni)}` : "nic po splatnosti"}
            tone={prehled.poSplatnosti.pocet > 0 ? "danger" : undefined}
            active={filtr.stav === "overdue" && filtr.obdobi === "vse"}
            onClick={() => onFiltr({ ...VYCHOZI_FILTR, stav: "overdue" })}
            testId="dlazdice-po-splatnosti"
          />
          <StatTile
            label={`Zaplaceno v ${mesicVLokalu(mesic)}`}
            value={zaplaceno.hlavni}
            extra={zaplaceno.dalsi}
            meta={pluralDokladu(prehled.zaplacenoMesic.pocet)}
            tone="success"
            active={filtr.stav === "paid" && filtr.obdobi === "tento-mesic"}
            onClick={() => onFiltr({ ...VYCHOZI_FILTR, stav: "paid", obdobi: "tento-mesic" })}
            testId="dlazdice-zaplaceno"
          />
          <StatTile
            label={`Vystaveno v ${mesicVLokalu(mesic)}`}
            value={vystaveno.hlavni}
            extra={vystaveno.dalsi}
            meta={`${pluralDokladu(prehled.vystavenoMesic.pocet)}${prehled.vystavenoMesic.konceptu > 0 ? ` · ${prehled.vystavenoMesic.konceptu} ${prehled.vystavenoMesic.konceptu === 1 ? "koncept" : prehled.vystavenoMesic.konceptu < 5 ? "koncepty" : "konceptů"}` : ""}`}
            testId="dlazdice-vystaveno"
          />
        </div>
      )}

      {loading && !hasAny ? (
        <div style={{ textAlign: "center", padding: "var(--space-8)", color: "var(--muted)", fontSize: "var(--text-base)" }}>Načítám…</div>
      ) : !hasAny && nenacteno ? (
        <div role="alert" style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "var(--space-3)", textAlign: "center", padding: "var(--space-8) var(--space-4)", color: "var(--muted)", fontSize: "var(--text-base)" }}>
          <div style={{ fontSize: "var(--text-lg)", fontWeight: 800, color: "var(--text)" }}>Faktury se nepodařilo načíst</div>
          <div>Doklady nezmizely, jen se k nim teď aplikace nedostala. Zkontrolujte připojení.</div>
          {onZnovu && <Button variant="soft" onClick={onZnovu}>Zkusit znovu</Button>}
        </div>
      ) : !hasAny ? (
        <EmptyState onNew={jenCteni ? undefined : onNew} />
      ) : (
        <div style={{ background: "var(--panel)", border: "1px solid var(--border)", borderRadius: "var(--radius-md)", overflow: "clip" }}>
          <div className="fa-filtry">
            <div style={{ flex: "1 1 220px", minWidth: 0 }}>
              <Input
                type="search"
                placeholder="Číslo, odběratel, IČO, VS nebo částka"
                aria-label="Hledat faktury"
                value={filtr.hledat}
                onChange={(e) => zmen({ hledat: e.target.value })}
              />
            </div>
            <div className="fa-stavy" role="group" aria-label="Filtr podle stavu">
              {STAVY.map((s) => (
                <button
                  key={s.value}
                  type="button"
                  className={`fa-stav${s.value === "overdue" && pocty.overdue > 0 ? " fa-stav--cervena" : ""}`}
                  aria-pressed={filtr.stav === s.value}
                  onClick={() => zmen({ stav: s.value })}
                >
                  {s.label}
                  <span className="fa-stav__pocet">{pocty[s.value]}</span>
                </button>
              ))}
            </div>
            <select className="fa-vyber" aria-label="Období" value={filtr.obdobi} onChange={(e) => zmen({ obdobi: e.target.value as Obdobi })} title={filtr.stav === "paid" ? "U zaplacených podle data úhrady" : "Podle data vystavení"}>
              {(Object.keys(OBDOBI_LABELS) as Obdobi[]).map((o) => (
                <option key={o} value={o}>
                  {OBDOBI_LABELS[o]}
                </option>
              ))}
            </select>
            {(maDruhy || filtr.druh !== "all") && (
              <select className="fa-vyber" aria-label="Druh dokladu" value={filtr.druh} onChange={(e) => zmen({ druh: e.target.value as KindFilter })}>
                {DRUHY.map((d) => (
                  <option key={d.value} value={d.value}>
                    {d.label}
                  </option>
                ))}
              </select>
            )}
            {firmy.length > 0 && (
              <select className="fa-vyber" aria-label="Firma (IČO)" value={filtr.firma} onChange={(e) => zmen({ firma: e.target.value })}>
                <option value="all">Všechny firmy</option>
                <option value="hlavni">{nazevHlavniFirmy || "Hlavní firma"}</option>
                {firmy.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.nazev}
                  </option>
                ))}
              </select>
            )}
            {onZaplacene && !vyber && keKliknuti.length > 1 && (
              <Button variant="soft" size="sm" data-testid="faktury-vybrat" onClick={() => setVyber(new Set())} style={{ marginLeft: "auto" }}>
                Označit víc zaplacených
              </Button>
            )}
          </div>

          {vyber && (
            <div className="fa-vyber-lista" role="region" aria-label="Výběr faktur">
              <span role="status">
                <b>{vybrane.length === 0 ? "Vyberte zaplacené faktury" : `Vybráno ${vybrane.length}`}</b>
                {vybrane.length > 0 && <> · {[soucetVybranych.hlavni, soucetVybranych.dalsi].filter(Boolean).join(" ")}</>}
              </span>
              <span style={{ display: "flex", gap: "var(--space-2)", flexWrap: "wrap", marginLeft: "auto" }}>
                <Button variant="soft" size="sm" onClick={() => setVyber(vybrane.length === keKliknuti.length ? new Set() : new Set(keKliknuti.map((i) => i.id)))}>
                  {vybrane.length === keKliknuti.length ? "Zrušit výběr" : `${uzke ? "Vše" : "Vybrat všechny"} (${keKliknuti.length})`}
                </Button>
                <Button variant="primary" size="sm" disabled={vybrane.length === 0} onClick={() => onZaplacene?.(vybrane, () => setVyber(null))}>
                  Označit zaplacené
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setVyber(null)}>Zpět</Button>
              </span>
            </div>
          )}

          {serazene.length === 0 ? (
            <div style={{ textAlign: "center", padding: "var(--space-8) var(--space-4)", color: "var(--muted)", display: "flex", flexDirection: "column", alignItems: "center", gap: "var(--space-3)" }}>
              <div style={{ fontSize: "var(--text-base)" }}>{popisPrazdnehoFiltru(filtr)}</div>
              {filtrZapnuty && (
                <Button variant="soft" size="sm" onClick={() => onFiltr(VYCHOZI_FILTR)}>
                  Zrušit filtr
                </Button>
              )}
            </div>
          ) : uzke ? (
            <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)", padding: "var(--space-2)" }}>
              {videt.map((inv, i) => (
                <InvoiceCard key={inv.id} invoice={inv} today={today} vyber={stavVyberu(inv)} onOpen={() => (vyber ? cekaNaUhradu(inv) && prepni(inv.id) : onOpen(inv))} dataTour={i === 0 ? "invoices-prvni" : undefined} />
              ))}
            </div>
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table className="fa-tabulka">
                <thead>
                  <tr>
                    {vyber && <th style={{ width: 36 }}><span className="fa-jen-ctecka">Vybrat</span></th>}
                    <th>Doklad</th>
                    <SortTh klic="odberatel" razeni={razeni} onRazeni={onRazeni}>Odběratel</SortTh>
                    <SortTh klic="vystaveno" razeni={razeni} onRazeni={onRazeni}>Vystaveno</SortTh>
                    <SortTh klic="splatnost" razeni={razeni} onRazeni={onRazeni}>Splatnost</SortTh>
                    <SortTh klic="castka" razeni={razeni} onRazeni={onRazeni} vpravo>Částka</SortTh>
                    <th>Stav</th>
                  </tr>
                </thead>
                <tbody>
                  {videt.map((inv, i) => (
                    <InvoiceRow key={inv.id} invoice={inv} today={today} vybrana={vyber ? vyber.has(inv.id) : inv.id === vybranaId} vyber={stavVyberu(inv)} onOpen={() => (vyber ? cekaNaUhradu(inv) && prepni(inv.id) : onOpen(inv))} dataTour={i === 0 ? "invoices-prvni" : undefined} />
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {serazene.length > 0 && (
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "var(--space-3)",
                flexWrap: "wrap",
                padding: "var(--space-2) var(--space-3)",
                borderTop: "1px solid var(--border)",
                fontSize: "var(--text-sm)",
                color: "var(--muted)",
              }}
            >
              <span>
                {serazene.length > videt.length ? `Zobrazeno ${videt.length} z ${serazene.length}` : pluralDokladu(serazene.length)}
                {serazene.length > videt.length && (
                  <Button variant="soft" size="sm" data-testid="faktury-dalsi" onClick={() => setLimit((l) => l + FAKTUR_DALSI)} style={{ marginLeft: "var(--space-2)" }}>
                    Zobrazit další ({Math.min(FAKTUR_DALSI, serazene.length - videt.length)})
                  </Button>
                )}
              </span>
              <span data-testid="faktury-soucet-vyberu">
                Součet výběru: <strong style={{ color: "var(--text)", fontVariantNumeric: "tabular-nums" }}>{soucetVyberu.hlavni}</strong>
                {soucetVyberu.dalsi && <strong style={{ color: "var(--text)", fontVariantNumeric: "tabular-nums" }}> {soucetVyberu.dalsi}</strong>}
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** „prosinec“ → „prosinci“ (6. pád pro „Zaplaceno v …“). */
function mesicVLokalu(m: string): string {
  const tvary: Record<string, string> = {
    leden: "lednu",
    únor: "únoru",
    březen: "březnu",
    duben: "dubnu",
    květen: "květnu",
    červen: "červnu",
    červenec: "červenci",
    srpen: "srpnu",
    září: "září",
    říjen: "říjnu",
    listopad: "listopadu",
    prosinec: "prosinci",
  };
  return tvary[m] ?? "tomto měsíci";
}

function pluralDokladu(n: number): string {
  if (n === 1) return "1 doklad";
  if (n >= 2 && n <= 4) return `${n} doklady`;
  return `${n} dokladů`;
}

function popisPrazdnehoFiltru(f: FiltrFaktur): string {
  const casti: string[] = [];
  if (f.stav !== "all") casti.push(`stav „${STAVY.find((s) => s.value === f.stav)?.label}“`);
  if (f.obdobi !== "vse") casti.push(`období „${OBDOBI_LABELS[f.obdobi].toLowerCase()}“`);
  if (f.druh !== "all") casti.push(`druh „${DRUHY.find((d) => d.value === f.druh)?.label.toLowerCase()}“`);
  if (f.firma !== "all") casti.push("vybraná firma");
  if (f.hledat.trim()) casti.push(`hledání „${f.hledat.trim()}“`);
  return casti.length ? `Žádný doklad neodpovídá: ${casti.join(", ")}.` : "Žádné doklady.";
}

// ─── Dlaždice ────────────────────────────────────────────────

function StatTile({
  label,
  value,
  extra,
  meta,
  tone,
  active,
  onClick,
  testId,
}: {
  label: string;
  value: string;
  extra?: string;
  meta?: string;
  tone?: "danger" | "success";
  active?: boolean;
  onClick?: () => void;
  testId?: string;
}) {
  const color = tone === "danger" ? "var(--danger-text)" : tone === "success" ? "var(--success-text)" : "var(--text)";
  const obsah = (
    <>
      <span style={{ fontSize: "var(--text-xs)", fontWeight: 700, color: tone === "danger" ? "var(--danger-text)" : "var(--muted)", textTransform: "uppercase", letterSpacing: "0.05em" }}>{label}</span>
      <span className="fa-dlazdice__hodnota" style={{ fontWeight: 800, color, fontVariantNumeric: "tabular-nums", lineHeight: 1.2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{value}</span>
      {extra && <span style={{ fontSize: "var(--text-sm)", fontWeight: 600, color: "var(--muted)", fontVariantNumeric: "tabular-nums" }}>{extra}</span>}
      {meta && <span style={{ fontSize: "var(--text-sm)", color: tone === "danger" ? "var(--danger-text)" : "var(--muted)", overflow: "hidden", textOverflow: "ellipsis" }}>{meta}</span>}
    </>
  );
  const styl = {
    textAlign: "left" as const,
    fontFamily: "inherit",
    background: tone === "danger" ? "var(--danger-soft)" : "var(--panel)",
    border: `1px solid ${active ? "var(--accent)" : "var(--border)"}`,
    boxShadow: active ? "0 0 0 3px var(--accent-soft)" : "none",
    borderRadius: "var(--radius-md)",
    padding: "var(--space-3) var(--space-4)",
    display: "flex",
    flexDirection: "column" as const,
    gap: 2,
    minWidth: 0,
  };
  if (!onClick) {
    return (
      <div data-testid={testId} style={styl}>
        {obsah}
      </div>
    );
  }
  return (
    <button type="button" data-testid={testId} onClick={onClick} aria-pressed={active} style={{ ...styl, cursor: "pointer" }}>
      {obsah}
    </button>
  );
}

function SortTh({ klic, razeni, onRazeni, vpravo, children }: { klic: RadiciKlic; razeni: Razeni; onRazeni: (r: Razeni) => void; vpravo?: boolean; children: ReactNode }) {
  const aktivni = razeni.klic === klic;
  // Částka a data začínají od největšího/nejnovějšího, odběratel abecedně.
  const vychozi = klic === "odberatel" ? "asc" : "desc";
  return (
    <th className={vpravo ? "fa-cislo" : undefined} aria-sort={aktivni ? (razeni.smer === "asc" ? "ascending" : "descending") : "none"}>
      <button
        type="button"
        className="fa-razeni"
        data-aktivni={aktivni}
        onClick={() => onRazeni({ klic, smer: aktivni ? (razeni.smer === "asc" ? "desc" : "asc") : vychozi })}
      >
        {children}
        {aktivni ? (razeni.smer === "asc" ? " ↑" : " ↓") : ""}
      </button>
    </th>
  );
}

// ─── Prázdný stav ────────────────────────────────────────────

function EmptyState({ onNew }: { onNew?: () => void }) {
  return (
    <div style={{ display: "flex", justifyContent: "center", paddingTop: "var(--space-8)" }}>
      <Card style={{ maxWidth: 440, width: "100%", textAlign: "center", padding: "var(--space-8) var(--space-6)" }}>
        <div style={{ display: "inline-flex", padding: "var(--space-3)", borderRadius: "var(--radius-pill)", background: "var(--accent-soft)", color: "var(--accent-citelny, var(--accent))", marginBottom: "var(--space-3)" }}>
          <DocumentIcon size={28} />
        </div>
        <div style={{ fontSize: "var(--text-lg)", fontWeight: 800, color: "var(--text)", marginBottom: "var(--space-2)" }}>Zatím žádné faktury</div>
        <p style={{ margin: "0 0 var(--space-5)", fontSize: "var(--text-base)", color: "var(--muted)", lineHeight: 1.5 }}>
          Fakturu vystavíte tlačítkem Nová faktura, nebo přímo z dokončené zakázky tlačítkem Vystavit fakturu.
        </p>
        <Button variant="primary" icon={<PlusIcon size={16} />} onClick={onNew} style={onNew ? undefined : { display: "none" }}>
          Nová faktura
        </Button>
      </Card>
    </div>
  );
}

// ─── Štítky ──────────────────────────────────────────────────

export function StatusPill({ status }: { status: string }) {
  const s = asStatus(status);
  const c = STATUS_COLORS[s];
  return (
    <Pill color={c.fg} style={{ background: c.bg, borderColor: "transparent" }}>
      {STATUS_LABELS[s]}
    </Pill>
  );
}

/** Štítek druhu dokladu – u běžné faktury se nezobrazuje, ta je výchozí. */
export function KindPill({ kind }: { kind: InvoiceKind }) {
  const c = KIND_COLORS[kind];
  return (
    <Pill color={c.fg} style={{ background: c.bg, borderColor: "transparent" }}>
      {KIND_LABELS[kind]}
    </Pill>
  );
}

// ─── Řádek a karta ───────────────────────────────────────────

/** Text do sloupce Splatnost: „za 5 dní“, „9 dní po“, u zaplacené datum úhrady. */
function splatnostText(inv: Invoice, status: InvoiceStatus, today: string): { text: string; tone?: "danger" | "success" } | null {
  if (status === "draft") return null;
  if (status === "paid") {
    const z = asZpusobPlatby(inv.payment_method);
    return inv.paid_at ? { text: `zaplaceno ${formatDate(inv.paid_at)}${z ? ` · ${ZPUSOB_PLATBY_LABELS[z].toLowerCase()}` : ""}`, tone: "success" } : null;
  }
  if (status === "overdue") return { text: `${pluralDny(daysOverdue(inv.due_date, today))} po splatnosti`, tone: "danger" };
  if (status === "cancelled") return null;
  if (inv.due_date === today) return { text: "splatná dnes" };
  // daysOverdue s prohozenými argumenty = kolik dní zbývá do splatnosti.
  const zbyva = daysOverdue(today, inv.due_date);
  return zbyva > 0 ? { text: `za ${pluralDny(zbyva)}` } : null;
}

/** null = běžný seznam; „nejde“ = doklad, který označit zaplacený nelze (koncept, dobropis, už zaplacený). */
type StavVyberu = null | "ano" | "ne" | "nejde";

function InvoiceRow({ invoice: inv, today, vybrana, vyber, onOpen, dataTour }: { invoice: Invoice; today: string; vybrana: boolean; vyber: StavVyberu; onOpen: () => void; /** Kotva průvodce (první řádek). */ dataTour?: string }) {
  const status = asStatus(inv.status);
  const kind = asKind(inv);
  const spl = splatnostText(inv, status, today);
  const muted = { color: "var(--muted)", fontSize: "var(--text-sm)" };
  return (
    <tr
      data-tour={dataTour}
      data-po-splatnosti={status === "overdue"}
      data-storno={status === "cancelled"}
      aria-selected={vybrana}
      data-nejde={vyber === "nejde" || undefined}
      onClick={onOpen}
    >
      {vyber && (
        <td style={{ width: 36 }}>
          {vyber !== "nejde" && (
            <input type="checkbox" className="fa-zaskrtnout" checked={vyber === "ano"} aria-label={`Vybrat ${zobrazCislo(inv.number)}`} onClick={(e) => e.stopPropagation()} onChange={onOpen} />
          )}
        </td>
      )}
      <td style={{ whiteSpace: "nowrap" }}>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onOpen();
          }}
          aria-label={`${KIND_LABELS[kind]} ${zobrazCislo(inv.number) || "koncept"}`}
          style={{ font: "inherit", fontWeight: 700, color: "var(--text)", background: "none", border: 0, padding: 0, cursor: "pointer" }}
        >
          <span>{zobrazCislo(inv.number) || "Bez čísla"}</span>
        </button>
        {kind !== "invoice" && (
          <span style={{ marginLeft: "var(--space-2)" }}>
            <KindPill kind={kind} />
          </span>
        )}
      </td>
      <td style={{ maxWidth: 280 }}>
        <div style={{ fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{inv.customer_name || "Bez odběratele"}</div>
        {inv.customer_ico && <div style={muted}>IČO {inv.customer_ico}</div>}
      </td>
      <td style={{ ...muted, whiteSpace: "nowrap" }}>{status === "draft" ? `koncept ${formatDate(inv.created_at ?? inv.issue_date)}` : formatDate(inv.issue_date)}</td>
      <td style={{ whiteSpace: "nowrap", fontSize: "var(--text-sm)" }}>
        {status === "draft" ? (
          <span style={{ color: "var(--muted)" }}>—</span>
        ) : (
          <>
            <span style={{ color: status === "overdue" ? "var(--danger-text)" : "var(--text)", fontWeight: status === "overdue" ? 700 : 400 }}>{formatDate(inv.due_date)}</span>
            {spl && (
              <div style={{ color: spl.tone === "danger" ? "var(--danger-text)" : spl.tone === "success" ? "var(--success-text)" : "var(--muted)", fontWeight: spl.tone === "danger" ? 700 : 400 }}>{spl.text}</div>
            )}
          </>
        )}
      </td>
      <td className="fa-cislo" style={{ fontWeight: 800, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap", textDecoration: status === "cancelled" ? "line-through" : undefined }}>
        {formatCurrency(inv.total, inv.currency)}
      </td>
      <td>
        <StatusPill status={status} />
      </td>
    </tr>
  );
}

function InvoiceCard({ invoice: inv, today, vyber, onOpen, dataTour }: { invoice: Invoice; today: string; vyber: StavVyberu; onOpen: () => void; dataTour?: string }) {
  const status = asStatus(inv.status);
  const kind = asKind(inv);
  // Na kartě je málo místa – u zaplacené stačí datum úhrady.
  const spl = status === "paid" && inv.paid_at ? { text: `zaplaceno ${formatDate(inv.paid_at)}`, tone: "success" as const } : splatnostText(inv, status, today);
  return (
    <button type="button" className="fa-karta" data-tour={dataTour} data-po-splatnosti={status === "overdue"} onClick={onOpen} aria-pressed={vyber && vyber !== "nejde" ? vyber === "ano" : undefined} disabled={vyber === "nejde"} aria-label={`${KIND_LABELS[kind]} ${zobrazCislo(inv.number) || "koncept"}`} style={{ opacity: vyber === "nejde" ? 0.45 : status === "cancelled" ? 0.7 : 1 }}>
      <span style={{ display: "flex", alignItems: "center", gap: "var(--space-2)", flexWrap: "wrap", minWidth: 0 }}>
        {vyber && vyber !== "nejde" && <span className="fa-fajfka" data-ano={vyber === "ano"} aria-hidden="true">{vyber === "ano" && <CheckIcon size={12} color="#fff" />}</span>}
        <span style={{ fontWeight: 700, whiteSpace: "nowrap" }}>{zobrazCislo(inv.number) || "Bez čísla"}</span>
        {kind !== "invoice" && <KindPill kind={kind} />}
      </span>
      <span style={{ fontWeight: 800, textAlign: "right", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap", textDecoration: status === "cancelled" ? "line-through" : undefined }}>
        {formatCurrency(inv.total, inv.currency)}
      </span>
      <span style={{ fontSize: "var(--text-sm)", color: "var(--muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{inv.customer_name || "Bez odběratele"}</span>
      <span style={{ fontSize: "var(--text-sm)", textAlign: "right", whiteSpace: "nowrap", color: spl?.tone === "danger" ? "var(--danger-text)" : spl?.tone === "success" ? "var(--success-text)" : "var(--muted)", fontWeight: spl?.tone === "danger" ? 700 : 400 }}>
        {spl ? spl.text : <StatusPill status={status} />}
      </span>
    </button>
  );
}
