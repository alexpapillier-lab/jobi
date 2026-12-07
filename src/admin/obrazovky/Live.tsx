/**
 * Analytika → Jobi Live: významná aktivita napříč servisy. Jen servis, typ
 * a čas – žádná jména zákazníků, telefony ani obsah zakázek či zpráv.
 * Obnovuje se každou minutu, a jen když je obrazovka otevřená a karta vidět.
 */
import { useMemo } from "react";
import type { SouhrnServisu } from "../prehled";
import { nastavParametry, sestavHash, type Cesta } from "../smerovani";
import { MODULE_LABELS } from "../../pages/Settings/EntitlementsPanel";
import { cislo } from "../format";
import { Prazdno, Skelet } from "../ui";
import { useLive } from "../analytika/hooky";
import { NAZEV_UDALOSTI, type TypUdalosti } from "../analytika/zdroj";

const OKNA = [{ h: 1, nazev: "Hodina" }, { h: 24, nazev: "24 hodin" }, { h: 168, nazev: "7 dní" }] as const;
const TYPY = Object.keys(NAZEV_UDALOSTI) as TypUdalosti[];
const TON: Partial<Record<TypUdalosti, string>> = { chyba: "problem", servis: "ok", clen: "ok", modul: "ok" };

export function Live({ cesta, souhrny }: { cesta: Cesta; souhrny: SouhrnServisu[] }) {
  const p = cesta.parametry ?? {};
  const hodin = OKNA.some((o) => String(o.h) === p.okno) ? Number(p.okno) : 24;
  const typ = TYPY.includes(p.typ as TypUdalosti) ? (p.typ as TypUdalosti) : null;
  const servis = p.servis ?? null;
  const vcetneInternich = p.interni === "1";
  const live = useLive(hodin);
  const souhrnPodleId = useMemo(() => new Map(souhrny.map((s) => [s.id, s])), [souhrny]);

  const viditelne = useMemo(() => (live.data?.udalosti ?? []).filter((u) => {
    const s = souhrnPodleId.get(u.servisId);
    if (!vcetneInternich && s && !s.obchodni) return false;
    return (!servis || u.servisId === servis);
  }), [live.data, souhrnPodleId, vcetneInternich, servis]);
  const pocty = useMemo(() => { const m = new Map<TypUdalosti, number>(); for (const u of viditelne) m.set(u.typ, (m.get(u.typ) ?? 0) + 1); return m; }, [viditelne]);
  const radky = typ ? viditelne.filter((u) => u.typ === typ) : viditelne;
  const dny = useMemo(() => {
    const out: { den: string; udalosti: typeof radky }[] = [];
    for (const u of radky.slice(0, 500)) {
      const den = new Date(u.cas).toLocaleDateString("cs-CZ", { weekday: "long", day: "numeric", month: "long" });
      if (out[out.length - 1]?.den !== den) out.push({ den, udalosti: [] });
      out[out.length - 1].udalosti.push(u);
    }
    return out;
  }, [radky]);

  return (
    <>
      <div className="ow-head"><div><h1>Jobi Live</h1><p>Co se děje napříč servisy. Bez osobních údajů a obsahu – jen servis, událost a čas.</p></div></div>
      <div className="ow-lista" style={{ marginBottom: 12 }}>
        <div className="ow-segment" role="group" aria-label="Období">
          {OKNA.map((o) => <button key={o.h} type="button" aria-pressed={hodin === o.h} onClick={() => nastavParametry(cesta, { okno: o.h === 24 ? null : String(o.h) })}>{o.nazev}</button>)}
        </div>
        <select className="ow-input" value={servis ?? ""} onChange={(e) => nastavParametry(cesta, { servis: e.target.value || null })} aria-label="Servis" style={{ maxWidth: 240 }}>
          <option value="">Všechny servisy</option>
          {souhrny.filter((s) => vcetneInternich || s.obchodni).sort((a, b) => a.nazev.localeCompare(b.nazev, "cs")).map((s) => <option key={s.id} value={s.id}>{s.nazev}</option>)}
        </select>
        <label className="ow-dim" style={{ display: "inline-flex", gap: 6, alignItems: "center" }}><input type="checkbox" checked={vcetneInternich} onChange={(e) => nastavParametry(cesta, { interni: e.target.checked ? "1" : null })} />včetně interních</label>
        <span className="ow-lista-pocet" title="Načítá se při otevření a pak každou minutu, jen když je karta vidět.">
          {live.data ? <>Aktualizováno {live.data.nacteno.toLocaleTimeString("cs-CZ")} · každou minutu</> : ""}
        </span>
        <button type="button" className="ow-btn" onClick={live.obnov} disabled={live.nacitam}>{live.nacitam ? "Načítám…" : "Obnovit"}</button>
      </div>

      <div className="ow-tabs" data-zalom role="group" aria-label="Typ události" style={{ marginBottom: 12 }}>
        <button type="button" className="ow-tab" aria-pressed={!typ} onClick={() => nastavParametry(cesta, { typ: null })}>Vše <span className="ow-tab-pocet">{cislo(viditelne.length)}</span></button>
        {TYPY.filter((t) => pocty.get(t)).map((t) => (
          <button key={t} type="button" className="ow-tab" aria-pressed={typ === t} onClick={() => nastavParametry(cesta, { typ: t })}>{NAZEV_UDALOSTI[t]} <span className="ow-tab-pocet">{cislo(pocty.get(t) ?? 0)}</span></button>
        ))}
      </div>

      {live.data && live.data.neuplne.length > 0 && (
        <div className="ow-alert" role="status" style={{ marginBottom: 12 }}>Neúplné: {live.data.neuplne.join(", ")} – v okně je víc událostí, než se načítá najednou. Zkraťte období.</div>
      )}

      <div className="ow-box">
        {live.chyba ? <Prazdno nadpis="Aktivitu se nepodařilo načíst">{live.chyba}</Prazdno>
          : !live.data ? Array.from({ length: 8 }, (_, i) => <div key={i} className="ow-row"><Skelet sirka={60} /><Skelet sirka={200} /></div>)
          : radky.length === 0 ? <Prazdno nadpis="Žádná událost">V tomhle okně a filtru se nic nestalo.</Prazdno>
          : dny.map((d) => (
            <div key={d.den}>
              <div className="ow-skupina">{d.den}</div>
              {d.udalosti.map((u) => {
                const s = souhrnPodleId.get(u.servisId);
                return (
                  <a key={u.id} className="ow-row" data-husty href={sestavHash({ sekce: "servisy", servis: u.servisId, zalozka: "analytika" })}>
                    <span className="ow-dim ow-num" style={{ width: 44 }}>{new Date(u.cas).toLocaleTimeString("cs-CZ", { hour: "2-digit", minute: "2-digit" })}</span>
                    <span className="ow-tecka" data-ton={TON[u.typ] ?? "klid"} />
                    <span className="ow-row-text" data-radek><b>{NAZEV_UDALOSTI[u.typ]}{u.typ === "modul" && u.detail ? `: ${MODULE_LABELS[u.detail] ?? u.detail}` : ""}</b><small>{s?.nazev ?? "Neznámý servis"}{u.typ === "chyba" && u.detail ? ` · ${u.detail}` : ""}</small></span>
                  </a>
                );
              })}
            </div>
          ))}
        {radky.length > 500 && <div className="ow-box-pata ow-dim">Zobrazeno 500 nejnovějších z {cislo(radky.length)}.</div>}
      </div>
      <p className="ow-dim" style={{ fontSize: 12, margin: "8px 2px 0" }}>Zdroje: zakázky (založení, dokončení), faktury, odchozí SMS, členství, moduly, nové servisy, objednávky z webu, schválení nabídky v portálu a opakované chyby (3+ stejného kódu). Dokončení onboardingu nemá v datech čas – zatím se neukazuje.</p>
    </>
  );
}
