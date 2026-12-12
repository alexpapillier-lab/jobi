import { useState, type ReactNode } from "react";
import { Button } from "../../components/ui";
import { ZPUSOB_TEXT, stornovane, type PohybPokladny } from "../../lib/pokladna";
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

const odkaz = { border: "none", background: "none", padding: 0, color: "var(--accent)", fontWeight: 700, cursor: "pointer", fontFamily: "inherit", fontSize: "inherit", textAlign: "left" as const };

/**
 * Detail pohybu v pokladně po klepnutí na řádek historie: co, kdy, kdo,
 * navazující storna a vratky, stav v EET a akce (vrátit část, stornovat).
 */
export function DetailPlatby({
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
  onClose,
}: {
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
  onClose: () => void;
}) {
  const [posilam, setPosilam] = useState(false);
  const [chybaEet, setChybaEet] = useState<string | null>(null);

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
  if (p.invoiceId) radky.push(["Faktura", "platba je navázaná na fakturu"]);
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
