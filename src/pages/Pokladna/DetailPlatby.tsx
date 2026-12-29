import { useEffect, useState, type ReactNode } from "react";
import { Button } from "../../components/ui";
import { ZPUSOB_TEXT, nactiFakturyPohybu, stornovane, type FakturaPohybu, type PohybPokladny } from "../../lib/pokladna";
import { STAV_TEXT, type EetTrzba } from "../../lib/eet";
import { barvaEet, lzeStornovat, lzeVratit, textDruhu } from "./pohybDetail";
import { Okno } from "./Okna";
import { cas, kc } from "./format";

function datumCas(iso: string): string {
  return `${new Date(iso).toLocaleDateString("cs-CZ", { day: "numeric", month: "numeric", year: "numeric" })} ${cas(iso)}`;
}

function Radky({ radky }: { radky: Array<[string, ReactNode]> }) {
  return (
    <dl style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "6px 14px", margin: 0, fontSize: 14 }}>
      {radky.map(([k, v]) => (
        <div key={k} style={{ display: "contents" }}>
          <dt style={{ color: "var(--muted)" }}>{k}</dt>
          <dd style={{ margin: 0, fontWeight: 650, overflowWrap: "anywhere", fontVariantNumeric: "tabular-nums" }}>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function Nadpis({ children }: { children: ReactNode }) {
  return <div style={{ fontSize: 12, fontWeight: 800, letterSpacing: "0.04em", textTransform: "uppercase", color: "var(--muted)" }}>{children}</div>;
}

const STAV_FAKTURY: Record<string, string> = { draft: "koncept", issued: "vystavená", sent: "odeslaná", paid: "zaplacená", overdue: "po splatnosti", cancelled: "stornovaná" };

const odkaz = { border: "none", background: "none", padding: 0, color: "var(--accent-pismo, var(--accent))", fontWeight: 700, cursor: "pointer", fontFamily: "inherit", fontSize: "inherit", textAlign: "left" as const };

/**
 * Detail pohybu v pokladně po klepnutí na řádek historie: co, kdy, kdo,
 * navazující storna a vratky, stav v EET a akce (vrátit část, stornovat).
 */
export function DetailPlatby({
  serviceId,
  pohyb: p,
  pohyby,
  trzba,
  nazevPokladny,
  jmeno,
  kodZakazky,
  onOpenTicket,
  onOtevrit,
  onVratit,
  onStorno,
  onEetZnovu,
  onOpenInvoice,
  onUlozitPoznamku,
  onClose,
}: {
  serviceId: string | null;
  pohyb: PohybPokladny;
  /** Pohyby v historii – pro navazující storna a vratky. */
  pohyby: readonly PohybPokladny[];
  trzba: EetTrzba | null;
  nazevPokladny: (id: string) => string;
  jmeno: (userId: string | null) => string | null;
  kodZakazky: (ticketId: string) => string | null;
  onOpenTicket: (ticketId: string) => void;
  /** Otevře detail jiného pohybu (původní platba, storno, vratka). */
  onOtevrit: (p: PohybPokladny) => void;
  onVratit: (p: PohybPokladny, zbyva: number) => void;
  onStorno: (p: PohybPokladny) => void;
  onEetZnovu: (t: EetTrzba) => Promise<void>;
  /** Otevře fakturu (bez = faktury se ukážou bez odkazu, třeba když modul Faktury není). */
  onOpenInvoice?: (invoiceId: string) => void;
  onUlozitPoznamku: (p: PohybPokladny, poznamka: string) => Promise<void>;
  onClose: () => void;
}) {
  const [posilam, setPosilam] = useState(false);
  const [chybaEet, setChybaEet] = useState<string | null>(null);
  const [faktury, setFaktury] = useState<FakturaPohybu[]>([]);
  const [pise, setPise] = useState(false);
  const [text, setText] = useState(p.poznamka ?? "");
  const [ukladam, setUkladam] = useState(false);
  const [chybaPoznamky, setChybaPoznamky] = useState<string | null>(null);

  /* Faktura k platbě: přímo navázaná, u platby zakázky i faktura té zakázky. */
  useEffect(() => {
    if (!serviceId || (!p.invoiceId && !p.ticketId)) { setFaktury([]); return; }
    let zruseno = false;
    void nactiFakturyPohybu(serviceId, p).then((f) => { if (!zruseno) setFaktury(f); }).catch(() => {});
    return () => { zruseno = true; };
  }, [serviceId, p.id, p.invoiceId, p.ticketId]); // eslint-disable-line react-hooks/exhaustive-deps

  /* Jiný pohyb v témže okně (odkaz na storno / vratku): zavřít rozepsanou poznámku. */
  useEffect(() => { setPise(false); setText(p.poznamka ?? ""); setChybaPoznamky(null); }, [p.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const ulozit = async () => {
    setUkladam(true);
    setChybaPoznamky(null);
    try {
      await onUlozitPoznamku(p, text);
      setPise(false);
    } catch (e) {
      setChybaPoznamky(e instanceof Error ? e.message : "Poznámku se nepodařilo uložit.");
    } finally {
      setUkladam(false);
    }
  };

  const zrusen = stornovane(pohyby).has(p.id);
  const storno = pohyby.find((x) => x.stornoId === p.id) ?? null;
  const puvodni = p.stornoId ? pohyby.find((x) => x.id === p.stornoId) ?? null : p.vracenoZId ? pohyby.find((x) => x.id === p.vracenoZId) ?? null : null;
  const vratky = pohyby.filter((x) => x.druh === "vratka" && x.vracenoZId === p.id);
  const zbyva = lzeVratit(p, pohyby);
  const lze = lzeStornovat(p, pohyby);
  const kod = p.ticketId ? kodZakazky(p.ticketId) : null;
  const kdo = jmeno(p.createdBy);

  const radky: Array<[string, ReactNode]> = [["Druh", textDruhu(p)], ["Způsob", ZPUSOB_TEXT[p.zpusob]]];
  if (p.popis) radky.push(["Popis", p.popis]);
  if (p.ticketId) radky.push(["Zakázka", <button key="z" type="button" style={odkaz} onClick={() => { onClose(); onOpenTicket(p.ticketId!); }}>{kod && kod !== "—" ? kod : "Otevřít zakázku"}</button>]);
  if (faktury.length) {
    radky.push([faktury.length > 1 ? "Faktury" : "Faktura", (
      <span key="f" style={{ display: "inline-flex", gap: 10, flexWrap: "wrap" }}>
        {faktury.map((f) => {
          const popis = `${f.cislo ?? "bez čísla"}${f.stav && STAV_FAKTURY[f.stav] ? ` · ${STAV_FAKTURY[f.stav]}` : ""}`;
          return onOpenInvoice
            ? <button key={f.id} type="button" style={odkaz} onClick={() => { onClose(); onOpenInvoice(f.id); }}>{popis}</button>
            : <span key={f.id}>{popis}</span>;
        })}
      </span>
    )]);
  } else if (p.invoiceId) {
    radky.push(["Faktura", "platba je navázaná na fakturu"]);
  }
  radky.push(["Pokladna", nazevPokladny(p.pokladnaId)]);
  radky.push(["Zapsal", `${kdo ?? "—"} · ${datumCas(p.createdAt)}`]);
  if (p.casPlatby) radky.push(["Zaplaceno", `${datumCas(p.casPlatby)} (zapsáno později)`]);
  if (Math.abs(p.zaokrouhleni) >= 0.005) radky.push(["Zaokrouhlení", kc(p.zaokrouhleni)]);
  if (p.zpusob === "cash") radky.push(["Uzávěrka", p.uzaverkaId ? "zahrnuto v uzávěrce" : "zatím neuzavřeno"]);

  const navazujici: ReactNode[] = [];
  if (puvodni) {
    navazujici.push(
      <div key="puv">{p.druh === "storno" ? "Ruší" : "Vrací z"}: <button type="button" style={odkaz} onClick={() => onOtevrit(puvodni)}>{puvodni.kategorie ?? textDruhu(puvodni)} {kc(puvodni.castka)} · {datumCas(puvodni.createdAt)}</button></div>,
    );
  } else if (p.stornoId || p.vracenoZId) {
    navazujici.push(<div key="puv" style={{ color: "var(--muted)" }}>Původní platba je mimo zobrazené období.</div>);
  }
  if (storno) {
    navazujici.push(<div key="st">Stornováno: <button type="button" style={odkaz} onClick={() => onOtevrit(storno)}>{datumCas(storno.createdAt)}{jmeno(storno.createdBy) ? ` · ${jmeno(storno.createdBy)}` : ""}</button>{storno.popis ? ` – ${storno.popis}` : ""}</div>);
  }
  for (const v of vratky) {
    navazujici.push(<div key={v.id}>Vráceno <button type="button" style={odkaz} onClick={() => onOtevrit(v)}>{kc(v.castka)} · {datumCas(v.createdAt)}</button>{v.popis ? ` – ${v.popis}` : ""}</div>);
  }
  if (vratky.length && !zrusen) navazujici.push(<div key="zb" style={{ color: "var(--muted)" }}>Zbývá vrátit {kc(zbyva)}.</div>);

  const znovu = async () => {
    if (!trzba) return;
    setPosilam(true);
    setChybaEet(null);
    try {
      await onEetZnovu(trzba);
    } catch (e) {
      setChybaEet(e instanceof Error ? e.message : "Tržbu se nepodařilo odeslat.");
    } finally {
      setPosilam(false);
    }
  };

  const eetRadky: Array<[string, ReactNode]> = trzba
    ? [
        ["Stav", <span key="s" style={{ color: barvaEet(trzba) }}>{STAV_TEXT[trzba.stav]}{trzba.prostredi === "playground" ? " · Playground (zkušební)" : ""}</span>],
        ...(trzba.pok ? [["POK", trzba.pok] as [string, ReactNode]] : []),
        ["Pořadové číslo", trzba.poradCis],
        ["Provozovna", trzba.idJednotky ?? "chybí"],
        ["EIČ", trzba.eic],
        ["Částka v EET", kc(trzba.celkTrzba)],
        ["Čas tržby", datumCas(trzba.datTrzby)],
      ]
    : [];

  return (
    <Okno
      titulek={<span style={{ textDecoration: zrusen ? "line-through" : undefined }}>{p.kategorie ?? textDruhu(p)}</span>}
      podtitulek={zrusen ? "Stornováno" : datumCas(p.casPlatby ?? p.createdAt)}
      onClose={onClose}
      sirka={500}
    >
      <div style={{ fontSize: 30, fontWeight: 850, fontVariantNumeric: "tabular-nums", color: p.smer === "prijem" ? "var(--success-text, var(--text))" : "var(--text)", textDecoration: zrusen ? "line-through" : undefined }}>
        {p.smer === "prijem" ? "+" : "−"}{kc(p.castka)}
      </div>

      <Radky radky={radky} />

      <div style={{ display: "grid", gap: 6 }}>
        <Nadpis>Poznámka</Nadpis>
        {pise ? (
          <>
            <textarea
              className="ui-input"
              autoFocus
              rows={3}
              maxLength={1000}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void ulozit(); } }}
              placeholder="Třeba komu se vracelo, číslo účtenky z terminálu…"
              style={{ width: "100%", boxSizing: "border-box", resize: "vertical", fontFamily: "inherit" }}
              aria-label="Poznámka k platbě"
            />
            {chybaPoznamky && <div role="alert" style={{ fontSize: 13, color: "var(--danger-text, var(--danger))" }}>{chybaPoznamky}</div>}
            <div style={{ display: "flex", gap: 8 }}>
              <Button size="sm" variant="primary" onClick={() => void ulozit()} disabled={ukladam}>{ukladam ? "Ukládám…" : "Uložit poznámku"}</Button>
              <Button size="sm" variant="ghost" onClick={() => { setPise(false); setText(p.poznamka ?? ""); setChybaPoznamky(null); }} disabled={ukladam}>Zrušit</Button>
            </div>
          </>
        ) : p.poznamka ? (
          <div style={{ display: "grid", gap: 4 }}>
            <div style={{ fontSize: 14, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{p.poznamka}</div>
            <div style={{ fontSize: 12, color: "var(--muted)" }}>
              {[jmeno(p.poznamkaBy), p.poznamkaAt ? datumCas(p.poznamkaAt) : null].filter(Boolean).join(" · ")}
              {" · "}<button type="button" style={odkaz} onClick={() => setPise(true)}>Upravit</button>
            </div>
          </div>
        ) : (
          <div><button type="button" style={{ ...odkaz, fontSize: 14 }} onClick={() => setPise(true)}>+ Dopsat poznámku</button></div>
        )}
      </div>

      {navazujici.length > 0 && (
        <div style={{ display: "grid", gap: 6, fontSize: 14 }}>
          <Nadpis>Navazující pohyby</Nadpis>
          {navazujici}
        </div>
      )}

      {trzba && (
        <div style={{ display: "grid", gap: 8 }}>
          <Nadpis>EET</Nadpis>
          <Radky radky={eetRadky} />
          {trzba.chybaText && trzba.stav !== "potvrzeno" && <div role="alert" style={{ fontSize: 13, color: "var(--danger-text, var(--danger))" }}>{trzba.chybaText}</div>}
          {trzba.zrusenoDuvod && <div style={{ fontSize: 13, color: "var(--muted)" }}>{trzba.zrusenoDuvod}</div>}
          {trzba.varovani?.length ? <div style={{ fontSize: 13, color: "var(--warning-text, #b45309)" }}>Varování EET: {trzba.varovani.map((v) => v.text).join("; ")}</div> : null}
          {chybaEet && <div role="alert" style={{ fontSize: 13, color: "var(--danger-text, var(--danger))" }}>{chybaEet}</div>}
          {trzba.stav !== "potvrzeno" && trzba.stav !== "zruseno" && (
            <div><Button size="sm" variant="primary" onClick={() => void znovu()} disabled={posilam}>{posilam ? "Odesílám…" : "Odeslat do EET znovu"}</Button></div>
          )}
        </div>
      )}

      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", flexWrap: "wrap" }}>
        {zbyva > 0 && <Button variant="ghost" onClick={() => onVratit(p, zbyva)}>Vrátit část…</Button>}
        {lze && <Button variant="ghost" onClick={() => onStorno(p)}>Stornovat…</Button>}
        <Button variant="primary" onClick={onClose}>Zavřít</Button>
      </div>
    </Okno>
  );
}
