import { srozumitelnaChyba } from "../../lib/srozumitelnaChyba";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Button, Input, Segmented } from "../../components/ui";
import { removeToast, showPersistentToast } from "../../components/Toast";
import {
  CAS_PLATBY_MAX_HODIN,
  PLATIDLA,
  ZPUSOB_TEXT,
  ctiCasPlatby,
  ctiCastku,
  kolikVratit,
  nactiFirmuPlatby,
  poleCasu,
  soucetPlatidel,
  zaokrouhliHotovost,
  type FirmaPlatby,
  type KZaplaceni,
  type Pokladna,
  type ZpusobPlatby,
} from "../../lib/pokladna";
import { kc } from "./format";

/**
 * Okna pokladny. Všechna jdou ovládat klávesnicí: částka má fokus hned po
 * otevření, Enter potvrdí, Escape zavře.
 */
export function Okno({ titulek, podtitulek, onClose, children, sirka = 460 }: { titulek: ReactNode; podtitulek?: ReactNode; onClose: () => void; children: ReactNode; sirka?: number }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      data-escape-vlastni
      onMouseDown={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) onClose(); }}
      style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.45)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 10_000, padding: 16 }}
    >
      <div style={{ background: "var(--panel)", color: "var(--text)", borderRadius: 18, border: "1px solid var(--border)", padding: 20, width: `min(100%, ${sirka}px)`, maxHeight: "92vh", overflow: "auto", display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 16, boxSizing: "border-box", boxShadow: "0 24px 70px rgba(0,0,0,0.35)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
          <div style={{ minWidth: 0 }}>
            <h2 style={{ margin: 0, fontSize: 18, fontWeight: 850 }}>{titulek}</h2>
            {podtitulek ? <div style={{ color: "var(--muted)", fontSize: 13, marginTop: 4 }}>{podtitulek}</div> : null}
          </div>
          <button type="button" aria-label="Zavřít" onClick={onClose} style={{ border: "none", background: "transparent", color: "var(--muted)", fontSize: 22, lineHeight: 1, cursor: "pointer", padding: 4 }}>×</button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

/** Velké pole na částku – hlavní věc každého okna. */
export function PoleCastky({ value, onChange, autoFocus = true, label = "Částka", onEnter }: { value: string; onChange: (v: string) => void; autoFocus?: boolean; label?: string; onEnter?: () => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (autoFocus) window.setTimeout(() => { ref.current?.focus(); ref.current?.select(); }, 30);
  }, [autoFocus]);
  return (
    <label style={{ display: "grid", gap: 6 }}>
      <span style={{ fontSize: 12, color: "var(--muted)", fontWeight: 700 }}>{label}</span>
      <span style={{ display: "flex", alignItems: "baseline", gap: 8, padding: "10px 14px", borderRadius: 14, border: "1px solid var(--border)", background: "var(--panel-2)" }}>
        <input
          ref={ref}
          value={value}
          size={1}
          inputMode="decimal"
          aria-label={label}
          placeholder="0"
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && onEnter) { e.preventDefault(); onEnter(); } }}
          style={{ flex: 1, minWidth: 0, width: "100%", border: "none", outline: "none", background: "transparent", color: "var(--text)", fontSize: 30, fontWeight: 850, fontFamily: "inherit", fontVariantNumeric: "tabular-nums" }}
        />
        <span style={{ fontSize: 18, color: "var(--muted)", fontWeight: 700 }}>Kč</span>
      </span>
    </label>
  );
}

function VolbaZpusobu({ value, onChange, moznosti = ["cash", "card"] }: { value: ZpusobPlatby; onChange: (z: ZpusobPlatby) => void; moznosti?: ZpusobPlatby[] }) {
  return <Segmented<ZpusobPlatby> value={value} onChange={onChange} ariaLabel="Způsob platby" options={moznosti.map((z) => ({ value: z, label: ZPUSOB_TEXT[z] }))} />;
}

/**
 * EET: převod se eviduje, jen když ho zákazník zadal na provozovně (QR kód
 * u pultu, platba mobilem na místě). Dálkový převod na fakturu se neeviduje.
 */
function VolbaProvozovny({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  return (
    <label style={{ display: "flex", alignItems: "flex-start", gap: 8, fontSize: 13, cursor: "pointer", lineHeight: 1.4 }}>
      <input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} style={{ marginTop: 2 }} />
      <span>
        Zaplaceno tady na provozovně (QR kód, převod u pultu)
        <span style={{ display: "block", fontSize: 12, color: "var(--muted)" }}>Zaeviduje se v EET. Převod předem nebo na fakturu nezaškrtávejte.</span>
      </span>
    </label>
  );
}

/** Nový klíč pro jedno otevření okna: opakovaný zápis (dvojklik, výpadek) vrátí tentýž pohyb. */
export function novyKlic(): string {
  return crypto.randomUUID();
}

function Chyba({ text }: { text: string | null }) {
  if (!text) return null;
  return <div role="alert" style={{ fontSize: 13, color: "var(--danger-text, var(--danger))", background: "var(--danger-soft, transparent)", borderRadius: 10, padding: "8px 10px" }}>{text}</div>;
}

// ---------------------------------------------------------------------------
// Platba
// ---------------------------------------------------------------------------

/** `dysko`: co zákazník nechal navíc (zapíše se zvlášť jako příjem „Dýško“); 0 = nic. */
export type VysledekPlatby = {
  castka: number;
  zaokrouhleni: number;
  zpusob: ZpusobPlatby;
  zaloha: boolean;
  dysko: number;
  /** Idempotenční klíče platby a dýška (jedno otevření okna). */
  klic: string;
  klicDysko: string;
  /** EET: true = převod na provozovně (evidovat), null = podle pravidla. */
  eetEvidovat: boolean | null;
  /** Skutečný čas platby (ISO), když se zapisuje později (výpadek internetu); null = teď. */
  casPlatby: string | null;
};

/**
 * EET: platba zapsaná později (výpadek internetu, zapomenutá platba) – do
 * EET má jít čas, kdy zákazník skutečně platil, ne čas zápisu.
 */
function VolbaCasuPlatby({ zapnuto, onZapnuto, value, onChange }: { zapnuto: boolean; onZapnuto: (v: boolean) => void; value: string; onChange: (v: string) => void }) {
  if (!zapnuto) {
    return (
      <button type="button" onClick={() => onZapnuto(true)} style={{ justifySelf: "start", border: "none", background: "transparent", padding: 0, color: "var(--muted)", fontSize: 12, textDecoration: "underline", cursor: "pointer", fontFamily: "inherit" }}>
        Zákazník platil dřív? Zadat skutečný čas platby
      </button>
    );
  }
  const ted = new Date();
  return (
    <div style={{ display: "grid", gap: 6, padding: "10px 12px", borderRadius: 12, border: "1px solid var(--border)", background: "var(--panel-2)" }}>
      <label style={{ display: "grid", gap: 6 }}>
        <span style={{ fontSize: 12, color: "var(--muted)", fontWeight: 700 }}>Skutečný čas platby</span>
        <Input type="datetime-local" value={value} onChange={(e) => onChange(e.target.value)} aria-label="Skutečný čas platby"
          max={poleCasu(ted)} min={poleCasu(new Date(ted.getTime() - CAS_PLATBY_MAX_HODIN * 3_600_000))} />
      </label>
      <span style={{ fontSize: 12, color: "var(--muted)", lineHeight: 1.4 }}>
        Pro platbu zapisovanou později, třeba po výpadku internetu – nejvýš {CAS_PLATBY_MAX_HODIN} h zpátky. Tento čas půjde do EET; u platby zůstane i kdo a kdy ji zapsal.
      </span>
      <button type="button" onClick={() => { onZapnuto(false); onChange(""); }} style={{ justifySelf: "start", border: "none", background: "transparent", padding: 0, color: "var(--muted)", fontSize: 12, textDecoration: "underline", cursor: "pointer", fontFamily: "inherit" }}>
        Platil teď
      </button>
    </div>
  );
}

/** Firma a cílová pokladna platby podle serveru. Dokud neodpoví (nebo při chybě), je `firma` null. */
function useFirmaPlatby(pokladnaId: string, ticketId: string | null, invoiceId: string | null): { firma: FirmaPlatby | null; chyba: boolean } {
  const [stav, setStav] = useState<{ firma: FirmaPlatby | null; chyba: boolean }>({ firma: null, chyba: false });
  useEffect(() => {
    let zruseno = false;
    setStav({ firma: null, chyba: false });
    nactiFirmuPlatby({ pokladnaId, ticketId, invoiceId })
      .then((firma) => { if (!zruseno) setStav({ firma, chyba: false }); })
      .catch(() => { if (!zruseno) setStav({ firma: null, chyba: true }); });
    return () => { zruseno = true; };
  }, [pokladnaId, ticketId, invoiceId]);
  return stav;
}

/**
 * Pod kterou firmou platba půjde. U karty je to pokyn, který terminál vzít;
 * firma bez EET dostane upozornění, než se peníze přijmou na provozovně.
 */
function FirmaVPlatbe({ stav, pokladnaId, zpusob, viceFirem, rozdelenePokladny, naProvozovne }: {
  stav: { firma: FirmaPlatby | null; chyba: boolean };
  /** Vybraná pokladna; server může platbu zapsat do jiné. */
  pokladnaId: string; zpusob: ZpusobPlatby; viceFirem: boolean; rozdelenePokladny: boolean;
  /** Platba, která patří do EET (hotově, kartou, převod u pultu), a servis EET používá. */
  naProvozovne: boolean;
}) {
  const { firma } = stav;
  if (!firma && !(stav.chyba && viceFirem)) return null;
  const varovat = !firma || (naProvozovne && !firma.eet);
  const ciziPokladna = firma?.pokladnaSedi === false;
  const ukazatPokladnu = !!firma?.pokladnaNazev && (firma.pokladnaId !== pokladnaId || rozdelenePokladny || ciziPokladna);
  return (
    <div role="status" data-firma-platby style={{ display: "grid", gap: 4, padding: "12px 16px", borderRadius: 14, border: `2px solid ${varovat ? "var(--danger)" : ukazatPokladnu && ciziPokladna ? "var(--warning)" : "var(--accent)"}`, background: varovat ? "var(--panel)" : "var(--accent-soft)" }}>
      {firma ? (
        <>
          <span style={{ fontSize: 12, color: "var(--muted)", fontWeight: 700 }}>{zpusob === "card" ? "Použijte terminál firmy" : "Platba jde pod firmu"}</span>
          <span style={{ fontSize: 22, fontWeight: 900, overflowWrap: "anywhere" }}>{firma.nazev ?? "Hlavní firma"}{firma.kod ? ` (${firma.kod})` : ""}</span>
          {ukazatPokladnu && (
            <span data-cilova-pokladna style={{ fontSize: 14, fontWeight: 700, overflowWrap: "anywhere" }}>
              Zapíše se do pokladny {firma.pokladnaNazev}
              {ciziPokladna && <span style={{ display: "block", fontSize: 13, color: "var(--warning-text)" }}>{firma.nazev ?? "Hlavní firma"} nemá na této pobočce vlastní pokladnu, peníze proto půjdou sem.</span>}
            </span>
          )}
          {varovat && <span style={{ fontSize: 13, fontWeight: 700, color: "var(--danger-text, var(--danger))" }}>Tato firma nemá nastavenou EET. Než platbu přijmete, zeptejte se vedoucího.</span>}
        </>
      ) : (
        <span style={{ fontSize: 13, fontWeight: 700, color: "var(--danger-text, var(--danger))" }}>Firmu platby se nepodařilo zjistit. Než platbu přijmete, ověřte ji v detailu zakázky.</span>
      )}
    </div>
  );
}

let hlaskaVraceni: string | null = null;
/** Okno platby se po zapsání zavře; kolik vrátit musí obsluha vidět, než peníze odpočítá. */
function pripomenVraceni(vratit: number | null, zaCo: string) {
  if (hlaskaVraceni) removeToast(hlaskaVraceni);
  hlaskaVraceni = vratit ? showPersistentToast(`Vrátit zákazníkovi ${kc(vratit)}`, "info", { actionLabel: "Vráceno", onAction: () => {}, subtitle: zaCo, silent: true }) : null;
}

/** Co opsat do platebního terminálu, aby šla platba spárovat s fakturou. */
function SymbolProTerminal({ faktura, bezFaktury, vystavuji, onVystavit }: {
  faktura: KZaplaceni["faktura"]; bezFaktury?: string | null; vystavuji: boolean; onVystavit?: () => void;
}) {
  if (!faktura && onVystavit) {
    return (
      <div data-vs-terminal="vystavit" style={{ display: "grid", gap: 10, padding: "12px 16px", borderRadius: 14, border: "1px solid var(--border)", background: "var(--panel-2)" }}>
        <span style={{ fontSize: 13, color: "var(--text)" }}>
          Do terminálu potřebujete variabilní symbol z faktury. Faktura dostane číslo hned, stav zakázky se nezmění. Když zákazník teď nezaplatí, zůstane faktura k úhradě a symbol tu najdete i příště.
        </span>
        <Button variant="soft" onClick={onVystavit} disabled={vystavuji} aria-busy={vystavuji}>
          {vystavuji ? "Vystavuji fakturu…" : "Vystavit fakturu a ukázat variabilní symbol"}
        </Button>
        {bezFaktury && <span role="alert" style={{ fontSize: 13, fontWeight: 700, color: "var(--danger-text, var(--danger))" }}>{bezFaktury}</span>}
      </div>
    );
  }
  if (!faktura) return bezFaktury ? <div data-vs-terminal="chybi" style={{ fontSize: 13, color: "var(--muted)" }}>{bezFaktury}</div> : null;
  return (
    <div data-vs-terminal style={{ display: "grid", gap: 4, padding: "12px 16px", borderRadius: 14, border: "1px solid var(--border)", background: "var(--panel-2)" }}>
      <span style={{ fontSize: 12, color: "var(--muted)", fontWeight: 700 }}>Variabilní symbol do terminálu</span>
      <span style={{ fontSize: 26, fontWeight: 900, fontVariantNumeric: "tabular-nums", letterSpacing: "0.04em", userSelect: "all" }}>{faktura.vs}</span>
      <span style={{ fontSize: 12, color: "var(--muted)" }}>Faktura {faktura.cislo}</span>
    </div>
  );
}

/**
 * Platba zakázky nebo faktury. Hotově: na celé koruny (podle nastavení)
 * a výpočet, kolik vrátit. Záloha jen u zakázky – zaplatí se část a zakázka
 * zůstane, kde je.
 */
export function PlatbaOkno({
  polozka,
  vychoziZpusob,
  zaokrouhlovat,
  stavPoPlatbe,
  pokladna,
  pokladnaId,
  viceFirem = false,
  rozdelenePokladny = false,
  eetAktivni = false,
  bezFaktury,
  zmenaCeny,
  onVystavitFakturu,
  onClose,
  onPotvrdit,
}: {
  polozka: KZaplaceni;
  vychoziZpusob: ZpusobPlatby;
  zaokrouhlovat: boolean;
  /** Název stavu, na který se zakázka po zaplacení přepne; null = nepřepne se. */
  stavPoPlatbe: string | null;
  /** Název pokladny, do které se platba zapíše – ukáže se v hlavičce okna (jen když se vybírá mimo stránku Pokladna). */
  pokladna?: string;
  /** Pokladna, do které platba půjde – podle ní a podle zakázky server určí firmu. */
  pokladnaId: string;
  /** Servis má víc firem: když se firma nezjistí, okno na to upozorní. */
  viceFirem?: boolean;
  /** Servis má pokladny přiřazené firmám: kam se platba zapíše, ví jen server. */
  rozdelenePokladny?: boolean;
  /** Servis eviduje tržby v EET přes Jobi – ukáže volbu „převod na provozovně“. */
  eetAktivni?: boolean;
  /** Rada u platby kartou, když faktura s variabilním symbolem ještě není. */
  bezFaktury?: string | null;
  /** Cena zakázky se od vystavení faktury změnila – upozornění pro obsluhu. */
  zmenaCeny?: string | null;
  /** Vystaví fakturu ještě před platbou kartou; bez ní se tlačítko neukáže. Chybu hlásí přes bezFaktury. */
  onVystavitFakturu?: () => Promise<void>;
  onClose: () => void;
  onPotvrdit: (v: VysledekPlatby) => Promise<void>;
}) {
  const [zpusob, setZpusob] = useState<ZpusobPlatby>(vychoziZpusob);
  const [klic] = useState(novyKlic);
  const [klicDysko] = useState(novyKlic);
  // Ref: dvojklik přijde dřív, než se tlačítko překreslí jako vypnuté.
  const vystavujiRef = useRef(false);
  const [vystavuji, setVystavuji] = useState(false);
  const vystavit = async () => {
    if (vystavujiRef.current || !onVystavitFakturu) return;
    vystavujiRef.current = true;
    setVystavuji(true);
    try { await onVystavitFakturu(); } finally { vystavujiRef.current = false; setVystavuji(false); }
  };
  const [naProvozovne, setNaProvozovne] = useState(false);
  const [zaloha, setZaloha] = useState(false);
  const firmaPlatby = useFirmaPlatby(pokladnaId, polozka.ticketId, zaloha ? null : polozka.invoiceId);
  const [castkaText, setCastkaText] = useState("");
  const zapisujeSe = useRef(false);
  const [dalText, setDalText] = useState("");
  const [dyskoText, setDyskoText] = useState("");
  const [pracuji, setPracuji] = useState(false);
  const [chyba, setChyba] = useState<string | null>(null);
  const [jindy, setJindy] = useState(false);
  const [casText, setCasText] = useState("");

  const zbyva = polozka.zbyva;
  const bezCeny = zbyva <= 0;
  // Částka k zaplacení: zbytek (po zálohách), u zálohy nebo zakázky bez ceny zadaná ručně.
  const zadana = ctiCastku(castkaText);
  const zaklad = zaloha || bezCeny ? zadana : zbyva;
  const zaokr = zaklad !== null && zpusob === "cash" && zaokrouhlovat ? zaokrouhliHotovost(zaklad) : zaklad !== null ? { castka: zaklad, zaokrouhleni: 0 } : null;
  const dal = dalText.trim() ? ctiCastku(dalText) : null;
  const dysko = dyskoText.trim() ? ctiCastku(dyskoText) ?? 0 : 0;
  // Zbytek po zaplacení, než se vezme dýško; „Vrátit“ je až to, co zbyde po dýšku.
  const zbytek = zaokr ? kolikVratit(zaokr.castka, dal) : null;
  const vratit = zaokr ? kolikVratit(zaokr.castka + dysko, dal) : null;

  // Rychlé volby „zákazník dal“: přesně a nejbližší vyšší částky v bankovkách.
  const navrhy: number[] = [];
  if (zaokr && zpusob === "cash") {
    const c = zaokr.castka;
    const out = new Set<number>([c]);
    for (const h of [500, 1000, 2000, 5000]) {
      const n = Math.ceil(c / h) * h;
      if (n > c) out.add(n);
      if (out.size >= 4) break;
    }
    navrhy.push(...out);
  }

  const potvrdit = async () => {
    if (pracuji || zapisujeSe.current || vystavujiRef.current) return;
    if (!zaokr || zaokr.castka <= 0) { setChyba(zaloha ? "Zadejte výši zálohy." : "Zadejte částku."); return; }
    if (dyskoText.trim() && ctiCastku(dyskoText) === null) { setChyba("Dýško není platná částka."); return; }
    if (zpusob === "cash" && dalText.trim() && dal === null) { setChyba("Částka, kterou zákazník dal, není platná."); return; }
    if (zpusob === "cash" && dal !== null && zbytek === null) { setChyba("Zákazník dal méně, než je k zaplacení. Doplaťte rozdíl, nebo platbu zapište jako zálohu."); return; }
    if (zpusob === "cash" && dal !== null && vratit === null && zbytek !== null) { setChyba("Dýško je víc než to, co zákazník dal navíc."); return; }
    if (zaloha && zaokr.castka >= zbyva && zbyva > 0) { setChyba("Záloha je stejná nebo vyšší než cena – zaplaťte celou částku."); return; }
    const cas = jindy ? ctiCasPlatby(casText) : { cas: null, chyba: null };
    if (cas.chyba) { setChyba(cas.chyba); return; }
    if (jindy && !cas.cas) { setChyba("Zadejte skutečný čas platby, nebo zvolte „Platil teď“."); return; }
    // Ref platí hned; stav až po překreslení, a rychlý dvojklik by zatím hlásil „zaplatil někdo jiný“.
    zapisujeSe.current = true;
    setPracuji(true);
    setChyba(null);
    try {
      await onPotvrdit({ castka: zaokr.castka, zaokrouhleni: zaokr.zaokrouhleni, zpusob, zaloha, dysko, klic, klicDysko, eetEvidovat: zpusob === "transfer" && eetAktivni && naProvozovne ? true : null, casPlatby: cas.cas });
      if (zpusob === "cash") pripomenVraceni(vratit, polozka.kod || polozka.nazev);
    } catch (e) {
      setChyba(e instanceof Error ? srozumitelnaChyba(e.message) : "Platbu se nepodařilo zapsat.");
      zapisujeSe.current = false;
      setPracuji(false);
    }
  };

  const zakazka = !!polozka.ticketId;
  // Podtitulek nesmí tvrdit nic jiného než server; u rozdělených pokladen bez jeho odpovědi radši mlčí.
  const doPokladny = firmaPlatby.firma?.pokladnaNazev ?? (rozdelenePokladny ? null : pokladna);
  return (
    <Okno
      titulek={zaloha ? "Záloha" : "Platba"}
      podtitulek={<>{polozka.kod ? <strong>{polozka.kod}</strong> : null}{polozka.kod ? " · " : ""}{polozka.nazev}{polozka.zakaznik ? ` · ${polozka.zakaznik}` : ""}{pokladna && doPokladny ? ` · do pokladny ${doPokladny}` : ""}</>}
      onClose={onClose}
    >
      <VolbaZpusobu value={zpusob} onChange={setZpusob} moznosti={["cash", "card", "transfer"]} />
      <FirmaVPlatbe stav={firmaPlatby} pokladnaId={pokladnaId} zpusob={zpusob} viceFirem={viceFirem} rozdelenePokladny={rozdelenePokladny}
        naProvozovne={eetAktivni && (zpusob !== "transfer" || naProvozovne)} />
      {zpusob === "card" && !zaloha && <SymbolProTerminal faktura={polozka.faktura} bezFaktury={bezFaktury} vystavuji={vystavuji} onVystavit={onVystavitFakturu ? () => void vystavit() : undefined} />}
      {zmenaCeny && !zaloha && <div role="alert" data-zmena-ceny style={{ fontSize: 13, fontWeight: 700, color: "var(--danger-text, var(--danger))" }}>{zmenaCeny}</div>}
      {zpusob === "transfer" && eetAktivni && <VolbaProvozovny value={naProvozovne} onChange={setNaProvozovne} />}

      {zaloha || bezCeny ? (
        <>
          <PoleCastky value={castkaText} onChange={setCastkaText} label={zaloha ? "Výše zálohy" : "Částka (zakázka nemá cenu)"} onEnter={() => void potvrdit()} />
          {bezCeny && polozka.zaplaceno > 0 && (
            <div style={{ fontSize: 12, color: "var(--muted)", marginTop: -8 }}>Na zakázce je už zaplaceno {kc(polozka.zaplaceno)}.</div>
          )}
        </>
      ) : (
        <div style={{ display: "grid", gap: 4, padding: "14px 16px", borderRadius: 14, background: "var(--panel-2)", border: "1px solid var(--border)" }}>
          <span style={{ fontSize: 12, color: "var(--muted)", fontWeight: 700 }}>K zaplacení</span>
          <span style={{ fontSize: 34, fontWeight: 900, fontVariantNumeric: "tabular-nums" }}>{kc(zaokr?.castka ?? zbyva)}</span>
          <span style={{ fontSize: 12, color: "var(--muted)" }}>
            {polozka.zaplaceno > 0 ? `cena ${kc(polozka.celkem)}, zálohy ${kc(polozka.zaplaceno)}` : ""}
            {zaokr && zaokr.zaokrouhleni !== 0 ? `${polozka.zaplaceno > 0 ? " · " : ""}zaokrouhleno z ${kc(zbyva)} (${zaokr.zaokrouhleni > 0 ? "+" : ""}${kc(zaokr.zaokrouhleni)})` : ""}
          </span>
        </div>
      )}

      {zpusob === "cash" && zaokr && (
        <div style={{ display: "grid", gap: 8 }}>
          <label style={{ display: "grid", gap: 6 }}>
            <span style={{ fontSize: 12, color: "var(--muted)", fontWeight: 700 }}>Zákazník dal</span>
            <Input value={dalText} onChange={(e) => setDalText(e.target.value)} inputMode="decimal" placeholder="nepovinné" aria-label="Zákazník dal" onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void potvrdit(); } }} />
          </label>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {navrhy.map((n) => (
              <button key={n} type="button" onClick={() => setDalText(String(n))} style={{ padding: "6px 12px", borderRadius: 999, border: "1px solid var(--border)", background: dal === n ? "var(--accent-soft)" : "var(--panel)", color: "var(--text)", fontWeight: 700, fontSize: 13, cursor: "pointer", fontFamily: "inherit" }}>
                {n === zaokr.castka ? "Přesně" : kc(n)}
              </button>
            ))}
          </div>
          {vratit !== null && (
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", padding: "10px 14px", borderRadius: 12, background: "var(--success-soft, var(--accent-soft))" }}>
              <span style={{ fontWeight: 700 }}>Vrátit</span>
              <span style={{ fontSize: 24, fontWeight: 900, fontVariantNumeric: "tabular-nums" }}>{kc(vratit)}</span>
            </div>
          )}
          {dal !== null && zbytek === null && <div style={{ fontSize: 13, color: "var(--danger-text, var(--danger))" }}>Zákazník dal méně, než je k zaplacení.</div>}
          {dal !== null && zbytek !== null && vratit === null && <div style={{ fontSize: 13, color: "var(--danger-text, var(--danger))" }}>Dýško je víc než to, co zákazník dal navíc.</div>}
        </div>
      )}

      {/* Dýško: zákazník nechá zbytek (nebo zaplatí kartou víc) – zapíše se zvlášť, ať sedí hotovost i tržba za zakázku. */}
      {zaokr && (
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, color: "var(--muted)", fontWeight: 700 }}>
            Dýško
            <span style={{ width: 120, display: "inline-block" }}>
              <Input value={dyskoText} onChange={(e) => setDyskoText(e.target.value)} inputMode="decimal" placeholder="0" aria-label="Dýško" onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void potvrdit(); } }} />
            </span>
            <span style={{ fontWeight: 600 }}>Kč</span>
          </label>
          {zpusob === "cash" && zbytek !== null && zbytek > 0 && dysko === 0 && (
            <button type="button" onClick={() => setDyskoText(String(zbytek))} style={{ padding: "6px 12px", borderRadius: 999, border: "1px solid var(--border)", background: "var(--panel)", color: "var(--text)", fontWeight: 700, fontSize: 13, cursor: "pointer", fontFamily: "inherit" }}>
              Zbytek {kc(zbytek)} jako dýško
            </button>
          )}
        </div>
      )}

      {zakazka && !bezCeny && (
        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, cursor: "pointer" }}>
          <input type="checkbox" checked={zaloha} onChange={(e) => { setZaloha(e.target.checked); setChyba(null); }} />
          Jen záloha (zakázka zůstane v práci)
        </label>
      )}

      {eetAktivni && (
        <VolbaCasuPlatby zapnuto={jindy} value={casText} onChange={setCasText}
          onZapnuto={(v) => { setJindy(v); setChyba(null); if (v && !casText) setCasText(poleCasu(new Date())); }} />
      )}

      <Chyba text={chyba} />

      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", flexWrap: "wrap" }}>
        <Button variant="ghost" onClick={onClose}>Zrušit</Button>
        <Button variant="primary" size="lg" onClick={() => void potvrdit()} disabled={pracuji || vystavuji}>
          {pracuji ? "Zapisuji…" : zaloha ? `Přijmout zálohu${zaokr ? ` ${kc(zaokr.castka)}` : ""}` : `Zaplaceno${zaokr ? ` ${kc(zaokr.castka)}` : ""}`}{dysko > 0 ? ` + dýško ${kc(dysko)}` : ""}
        </Button>
      </div>
      {zakazka && !zaloha && stavPoPlatbe && (
        <div style={{ fontSize: 12, color: "var(--muted)", textAlign: "right", marginTop: -8 }}>Zakázka se přepne na „{stavPoPlatbe}“.</div>
      )}
    </Okno>
  );
}

// ---------------------------------------------------------------------------
// Ruční příjem / výdaj
// ---------------------------------------------------------------------------

export type DruhZapisu = "prijem" | "vklad" | "vydej" | "vyber" | "odvod";

const DRUHY_PRIJMU: Array<{ value: DruhZapisu; label: string }> = [{ value: "prijem", label: "Příjem" }, { value: "vklad", label: "Vklad" }];
const DRUHY_VYDAJE: Array<{ value: DruhZapisu; label: string }> = [{ value: "vydej", label: "Výdaj" }, { value: "vyber", label: "Výběr" }, { value: "odvod", label: "Do banky" }];

const POPIS_DRUHU: Record<DruhZapisu, string> = {
  prijem: "Peníze, které nejsou za zakázku – prodej příslušenství, drobný prodej.",
  vklad: "Peníze vložené do pokladny (drobné na vracení, doplnění).",
  vydej: "Nákup z pokladny – díly, poštovné, kancelář.",
  vyber: "Peníze vybrané z pokladny (majitel, výplata).",
  odvod: "Tržba odnesená do banky.",
};

export function ZapisOkno({
  smer,
  pokladna,
  kategorie,
  eetAktivni = false,
  firmy = [],
  firmaPokladny = null,
  onClose,
  onPotvrdit,
}: {
  smer: "prijem" | "vydej";
  pokladna: Pokladna;
  kategorie: { prijem: string[]; vydej: string[] };
  eetAktivni?: boolean;
  /** Další firmy servisu: u příjmu jde vybrat, které firmě patří (EET, rozpad tržby). Prázdné = jen hlavní. */
  firmy?: Array<{ id: string; nazev: string }>;
  /** Název firmy, které pokladna patří; příjem pak jde jen na ni. */
  firmaPokladny?: string | null;
  onClose: () => void;
  onPotvrdit: (v: { druh: DruhZapisu; castka: number; zpusob: ZpusobPlatby; kategorie: string | null; popis: string | null; klic: string; eetEvidovat: boolean | null; firmaId: string | null }) => Promise<void>;
}) {
  const [vybranaFirma, setFirmaId] = useState<string>("");
  // Pokladna přiřazená firmě drží jen její peníze, jiná firma se nenabízí.
  const pevnaFirma = pokladna.firmaRezim !== "vsechny";
  const firmaId = pevnaFirma ? pokladna.firmaId ?? "" : vybranaFirma;
  const [druh, setDruh] = useState<DruhZapisu>(smer);
  const [klic] = useState(novyKlic);
  const [naProvozovne, setNaProvozovne] = useState(false);
  const [castkaText, setCastkaText] = useState("");
  const [kat, setKat] = useState<string>("");
  const [popis, setPopis] = useState("");
  const [zpusob, setZpusob] = useState<ZpusobPlatby>("cash");
  const [pracuji, setPracuji] = useState(false);
  const [chyba, setChyba] = useState<string | null>(null);
  const sKategorii = druh === "prijem" || druh === "vydej";
  const nabidka = druh === "vydej" ? kategorie.vydej : kategorie.prijem;

  const potvrdit = async () => {
    if (pracuji) return;
    const castka = ctiCastku(castkaText);
    if (castka === null) { setChyba("Zadejte částku."); return; }
    setPracuji(true);
    setChyba(null);
    try {
      const z = sKategorii ? zpusob : "cash";
      await onPotvrdit({ druh, castka, zpusob: z, kategorie: sKategorii ? kat.trim() || null : null, popis: popis.trim() || null, klic, eetEvidovat: druh === "prijem" && z === "transfer" && eetAktivni && naProvozovne ? true : null, firmaId: druh === "prijem" && firmaId ? firmaId : null });
    } catch (e) {
      setChyba(e instanceof Error ? srozumitelnaChyba(e.message) : "Pohyb se nepodařilo zapsat.");
      setPracuji(false);
    }
  };

  return (
    <Okno titulek={smer === "prijem" ? "Příjem do pokladny" : "Výdaj z pokladny"} podtitulek={pokladna.nazev} onClose={onClose}>
      <Segmented<DruhZapisu> value={druh} onChange={(d) => { setDruh(d); setChyba(null); if (d !== "prijem" && zpusob === "transfer") setZpusob("cash"); }} ariaLabel="Druh pohybu" options={smer === "prijem" ? DRUHY_PRIJMU : DRUHY_VYDAJE} />
      <div style={{ fontSize: 13, color: "var(--muted)", marginTop: -6 }}>{POPIS_DRUHU[druh]}</div>
      <PoleCastky value={castkaText} onChange={setCastkaText} onEnter={() => void potvrdit()} />
      {sKategorii && (
        <div style={{ display: "grid", gap: 8 }}>
          <span style={{ fontSize: 12, color: "var(--muted)", fontWeight: 700 }}>Kategorie</span>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {nabidka.map((k) => {
              const vybrana = kat.trim().toLowerCase() === k.toLowerCase();
              return (
                <button key={k} type="button" onClick={() => setKat(vybrana ? "" : k)} aria-pressed={vybrana} style={{ padding: "6px 12px", borderRadius: 999, border: `1px solid ${vybrana ? "var(--accent)" : "var(--border)"}`, background: vybrana ? "var(--accent-soft)" : "var(--panel)", color: "var(--text)", fontWeight: 650, fontSize: 13, cursor: "pointer", fontFamily: "inherit" }}>
                  {k}
                </button>
              );
            })}
          </div>
          <Input value={kat} onChange={(e) => setKat(e.target.value)} placeholder="nebo napište vlastní" aria-label="Vlastní kategorie" maxLength={60} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void potvrdit(); } }} />
        </div>
      )}
      <label style={{ display: "grid", gap: 6 }}>
        <span style={{ fontSize: 12, color: "var(--muted)", fontWeight: 700 }}>Poznámka</span>
        <Input value={popis} onChange={(e) => setPopis(e.target.value)} placeholder={druh === "vydej" ? "např. displej iPhone 13, Mobilparts" : "nepovinné"} aria-label="Poznámka" maxLength={500} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void potvrdit(); } }} />
      </label>
      {sKategorii && <VolbaZpusobu value={zpusob} onChange={setZpusob} moznosti={eetAktivni && druh === "prijem" ? ["cash", "card", "transfer"] : ["cash", "card"]} />}
      {druh === "prijem" && zpusob === "transfer" && eetAktivni && <VolbaProvozovny value={naProvozovne} onChange={setNaProvozovne} />}
      {druh === "prijem" && pevnaFirma && firmaPokladny && (
        <div data-firma-prijmu style={{ display: "grid", gap: 6 }}>
          <span style={{ fontSize: 12, color: "var(--muted)", fontWeight: 700 }}>Firma</span>
          <span style={{ fontSize: 14, fontWeight: 700, overflowWrap: "anywhere" }}>{firmaPokladny}</span>
        </div>
      )}
      {druh === "prijem" && !pevnaFirma && firmy.length > 0 && (
        <label style={{ display: "grid", gap: 6 }}>
          <span style={{ fontSize: 12, color: "var(--muted)", fontWeight: 700 }}>Firma</span>
          <select value={firmaId} onChange={(e) => setFirmaId(e.target.value)} aria-label="Firma příjmu" style={{ padding: "8px 10px", borderRadius: 10, border: "1px solid var(--border)", background: "var(--panel)", color: "var(--text)", fontFamily: "inherit", fontSize: 14 }}>
            <option value="">Hlavní firma (podle pobočky)</option>
            {firmy.map((f) => <option key={f.id} value={f.id}>{f.nazev}</option>)}
          </select>
        </label>
      )}
      <Chyba text={chyba} />
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
        <Button variant="ghost" onClick={onClose}>Zrušit</Button>
        <Button variant={smer === "vydej" ? "danger" : "primary"} size="lg" onClick={() => void potvrdit()} disabled={pracuji}>{pracuji ? "Zapisuji…" : "Zapsat"}</Button>
      </div>
    </Okno>
  );
}

// ---------------------------------------------------------------------------
// Převod
// ---------------------------------------------------------------------------

export function PrevodOkno({ z, pokladny, nazevPobocky, onClose, onPotvrdit }: {
  z: Pokladna;
  pokladny: Pokladna[];
  nazevPobocky: (id: string | null) => string | null;
  onClose: () => void;
  onPotvrdit: (v: { doId: string; castka: number; popis: string | null }) => Promise<void>;
}) {
  const cile = pokladny.filter((p) => p.id !== z.id && !p.archivovana);
  const [doId, setDoId] = useState(cile[0]?.id ?? "");
  const [castkaText, setCastkaText] = useState("");
  const [popis, setPopis] = useState("");
  const [pracuji, setPracuji] = useState(false);
  const [chyba, setChyba] = useState<string | null>(null);
  const potvrdit = async () => {
    const castka = ctiCastku(castkaText);
    if (!doId) { setChyba("Vyberte cílovou pokladnu."); return; }
    if (castka === null) { setChyba("Zadejte částku."); return; }
    setPracuji(true);
    setChyba(null);
    try {
      await onPotvrdit({ doId, castka, popis: popis.trim() || null });
    } catch (e) {
      setChyba(e instanceof Error ? srozumitelnaChyba(e.message) : "Převod se nepodařilo zapsat.");
      setPracuji(false);
    }
  };
  const popisek = (p: Pokladna) => {
    const pobocka = nazevPobocky(p.branchId);
    return pobocka && pobocka !== p.nazev ? `${p.nazev} · ${pobocka}` : p.nazev;
  };
  return (
    <Okno titulek="Převod mezi pokladnami" podtitulek={`Z pokladny ${popisek(z)}`} onClose={onClose}>
      {cile.length === 0 ? (
        <div style={{ color: "var(--muted)", fontSize: 14 }}>Jiná pokladna není. Další přidáte v Nastavení → Doplňkové služby → Pokladna.</div>
      ) : (
        <>
          <label style={{ display: "grid", gap: 6 }}>
            <span style={{ fontSize: 12, color: "var(--muted)", fontWeight: 700 }}>Do pokladny</span>
            <select className="ui-input" value={doId} onChange={(e) => setDoId(e.target.value)} aria-label="Cílová pokladna" style={{ width: "100%", minWidth: 0, boxSizing: "border-box" }}>
              {cile.map((p) => <option key={p.id} value={p.id}>{popisek(p)}</option>)}
            </select>
          </label>
          <PoleCastky value={castkaText} onChange={setCastkaText} onEnter={() => void potvrdit()} />
          <Input value={popis} onChange={(e) => setPopis(e.target.value)} placeholder="Poznámka (nepovinné)" aria-label="Poznámka" maxLength={500} />
        </>
      )}
      <Chyba text={chyba} />
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
        <Button variant="ghost" onClick={onClose}>Zrušit</Button>
        {cile.length > 0 && <Button variant="primary" size="lg" onClick={() => void potvrdit()} disabled={pracuji}>{pracuji ? "Zapisuji…" : "Převést"}</Button>}
      </div>
    </Okno>
  );
}

// ---------------------------------------------------------------------------
// Uzávěrka
// ---------------------------------------------------------------------------

export function UzaverkaOkno({ pokladna, ocekavano, posledni, onClose, onPotvrdit }: {
  pokladna: Pokladna;
  ocekavano: number;
  posledni: string | null;
  onClose: () => void;
  onPotvrdit: (v: { napocitano: number; platidla: Record<string, number> | null; poznamka: string | null }) => Promise<void>;
}) {
  const [poBankovkach, setPoBankovkach] = useState(true);
  const [pocty, setPocty] = useState<Record<string, string>>({});
  const [celkemText, setCelkemText] = useState("");
  const [poznamka, setPoznamka] = useState("");
  const [pracuji, setPracuji] = useState(false);
  const [chyba, setChyba] = useState<string | null>(null);

  const napocitano = poBankovkach ? soucetPlatidel(pocty) : celkemText.trim() === "0" ? 0 : ctiCastku(celkemText);
  const rozdil = napocitano === null ? null : Math.round((napocitano - ocekavano) * 100) / 100;

  const potvrdit = async () => {
    if (napocitano === null) { setChyba("Zadejte napočítanou částku."); return; }
    if (rozdil !== 0 && !poznamka.trim() && rozdil !== null && Math.abs(rozdil) >= 1) {
      setChyba("Při rozdílu napište krátce proč (poznámka).");
      return;
    }
    setPracuji(true);
    setChyba(null);
    try {
      const platidla = poBankovkach
        ? Object.fromEntries(Object.entries(pocty).map(([k, v]) => [k, Math.floor(Number(v) || 0)]).filter(([, v]) => (v as number) > 0))
        : null;
      await onPotvrdit({ napocitano, platidla, poznamka: poznamka.trim() || null });
    } catch (e) {
      setChyba(e instanceof Error ? srozumitelnaChyba(e.message) : "Uzávěrku se nepodařilo uložit.");
      setPracuji(false);
    }
  };

  return (
    <Okno
      titulek="Uzávěrka pokladny"
      podtitulek={`${pokladna.nazev}${posledni ? ` · minulá ${new Date(posledni).toLocaleString("cs-CZ", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" })}` : " · první uzávěrka"}`}
      onClose={onClose}
      sirka={520}
    >
      <Segmented<"bankovky" | "celkem"> value={poBankovkach ? "bankovky" : "celkem"} onChange={(v) => setPoBankovkach(v === "bankovky")} ariaLabel="Způsob počítání" options={[{ value: "bankovky", label: "Spočítat bankovky" }, { value: "celkem", label: "Zadat celkem" }]} />
      {poBankovkach ? (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(140px, 1fr))", gap: 8 }}>
          {PLATIDLA.map((h) => {
            const n = Math.floor(Number(pocty[String(h)]) || 0);
            return (
              <label key={h} style={{ display: "grid", gridTemplateColumns: "64px 1fr", alignItems: "center", gap: 8, padding: "6px 8px", borderRadius: 10, border: "1px solid var(--border)", background: n > 0 ? "var(--accent-soft)" : "var(--panel-2)" }}>
                <span style={{ fontWeight: 800, fontSize: 13, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{h.toLocaleString("cs-CZ")} Kč</span>
                <input
                  value={pocty[String(h)] ?? ""}
                  onChange={(e) => setPocty((p) => ({ ...p, [String(h)]: e.target.value.replace(/\D/g, "") }))}
                  inputMode="numeric"
                  placeholder="0"
                  aria-label={`Počet ${h} Kč`}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void potvrdit(); } }}
                  style={{ width: "100%", minWidth: 0, border: "none", background: "transparent", color: "var(--text)", fontSize: 16, fontWeight: 700, fontFamily: "inherit", outline: "none" }}
                />
              </label>
            );
          })}
        </div>
      ) : (
        <PoleCastky value={celkemText} onChange={setCelkemText} label="Napočítáno celkem" onEnter={() => void potvrdit()} />
      )}

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
        {[
          { t: "Má být", v: kc(ocekavano), barva: "var(--text)" },
          { t: "Napočítáno", v: napocitano === null ? "—" : kc(napocitano), barva: "var(--text)" },
          { t: rozdil !== null && rozdil < 0 ? "Manko" : rozdil !== null && rozdil > 0 ? "Přebytek" : "Rozdíl", v: rozdil === null ? "—" : kc(rozdil), barva: rozdil === null || rozdil === 0 ? "var(--success-text, var(--text))" : "var(--danger-text, var(--danger))" },
        ].map((x) => (
          <div key={x.t} style={{ padding: "10px 12px", borderRadius: 12, background: "var(--panel-2)", border: "1px solid var(--border)", minWidth: 0 }}>
            <div style={{ fontSize: 12, color: "var(--muted)", fontWeight: 700 }}>{x.t}</div>
            <div style={{ fontSize: 18, fontWeight: 900, color: x.barva, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{x.v}</div>
          </div>
        ))}
      </div>
      <Input value={poznamka} onChange={(e) => setPoznamka(e.target.value)} placeholder={rozdil !== null && Math.abs(rozdil) >= 1 ? "Proč je rozdíl (povinné)" : "Poznámka (nepovinné)"} aria-label="Poznámka k uzávěrce" maxLength={500} />
      {rozdil !== null && rozdil !== 0 && <div style={{ fontSize: 12, color: "var(--muted)" }}>Rozdíl se zapíše do pokladny, stav pak bude odpovídat napočítané hotovosti.</div>}
      <Chyba text={chyba} />
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
        <Button variant="ghost" onClick={onClose}>Zrušit</Button>
        <Button variant="primary" size="lg" onClick={() => void potvrdit()} disabled={pracuji}>{pracuji ? "Ukládám…" : "Uzavřít"}</Button>
      </div>
    </Okno>
  );
}

// ---------------------------------------------------------------------------
// Storno
// ---------------------------------------------------------------------------

export function StornoOkno({ popis, onClose, onPotvrdit }: { popis: ReactNode; onClose: () => void; onPotvrdit: (duvod: string | null) => Promise<void> }) {
  const [duvod, setDuvod] = useState("");
  const [pracuji, setPracuji] = useState(false);
  const [chyba, setChyba] = useState<string | null>(null);
  const potvrdit = async () => {
    setPracuji(true);
    setChyba(null);
    try {
      await onPotvrdit(duvod.trim() || null);
    } catch (e) {
      setChyba(e instanceof Error ? srozumitelnaChyba(e.message) : "Storno se nepodařilo zapsat.");
      setPracuji(false);
    }
  };
  return (
    <Okno titulek="Stornovat pohyb?" podtitulek={popis} onClose={onClose}>
      <div style={{ fontSize: 13, color: "var(--muted)" }}>Pohyb zůstane v historii a vedle něj se zapíše opačný. Platba faktury vrátí fakturu mezi nezaplacené; stav zakázky se nemění.</div>
      <Input value={duvod} onChange={(e) => setDuvod(e.target.value)} placeholder="Důvod (např. překlep v částce)" aria-label="Důvod storna" maxLength={500} autoFocus onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void potvrdit(); } }} />
      <Chyba text={chyba} />
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
        <Button variant="ghost" onClick={onClose}>Zpět</Button>
        <Button variant="danger" onClick={() => void potvrdit()} disabled={pracuji}>{pracuji ? "Stornuji…" : "Stornovat"}</Button>
      </div>
    </Okno>
  );
}

// ---------------------------------------------------------------------------
// Vratka (část platby zpět zákazníkovi)
// ---------------------------------------------------------------------------

export function VratkaOkno({ popis, zbyva, zpusob, onClose, onPotvrdit }: {
  popis: ReactNode;
  /** Kolik z platby ještě jde vrátit. */
  zbyva: number;
  zpusob: ZpusobPlatby;
  onClose: () => void;
  onPotvrdit: (v: { castka: number; duvod: string | null; klic: string }) => Promise<void>;
}) {
  const [klic] = useState(novyKlic);
  const [castkaText, setCastkaText] = useState("");
  const [duvod, setDuvod] = useState("");
  const [pracuji, setPracuji] = useState(false);
  const [chyba, setChyba] = useState<string | null>(null);
  const potvrdit = async () => {
    if (pracuji) return;
    const castka = ctiCastku(castkaText);
    if (castka === null || castka <= 0) { setChyba("Zadejte vracenou částku."); return; }
    if (castka > zbyva) { setChyba(`Vrátit jde nejvýš ${kc(zbyva)}.`); return; }
    setPracuji(true);
    setChyba(null);
    try {
      await onPotvrdit({ castka, duvod: duvod.trim() || null, klic });
    } catch (e) {
      setChyba(e instanceof Error ? srozumitelnaChyba(e.message) : "Vratku se nepodařilo zapsat.");
      setPracuji(false);
    }
  };
  return (
    <Okno titulek="Vrátit část platby" podtitulek={popis} onClose={onClose}>
      <div style={{ fontSize: 13, color: "var(--muted)" }}>
        Vrací se stejným způsobem ({ZPUSOB_TEXT[zpusob].toLowerCase()}), nejvýš {kc(zbyva)}. Platba zůstane, vratka se zapíše vedle ní (v EET jako záporná tržba).
      </div>
      <PoleCastky value={castkaText} onChange={setCastkaText} label="Vrátit" onEnter={() => void potvrdit()} />
      <Input value={duvod} onChange={(e) => setDuvod(e.target.value)} placeholder="Důvod (např. reklamace, sleva po opravě)" aria-label="Důvod vratky" maxLength={500} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void potvrdit(); } }} />
      <Chyba text={chyba} />
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
        <Button variant="ghost" onClick={onClose}>Zpět</Button>
        <Button variant="danger" onClick={() => void potvrdit()} disabled={pracuji}>{pracuji ? "Zapisuji…" : "Vrátit"}</Button>
      </div>
    </Okno>
  );
}
