/**
 * Životní cyklus servisu: přejmenování, export, deaktivace/aktivace a trvalé
 * smazání přes edge funkci service-manage (stejně jako původní Owner).
 * Nebezpečné akce jsou oddělené, s konkrétními důsledky; smazání vyžaduje
 * napsat přesný název servisu. Žádné přihlášení za zákazníka.
 */
import { useEffect, useRef, useState } from "react";
import { showToast } from "../../components/Toast";
import { textChyby } from "../../utils/errorNormalizer";
import { sestavHash } from "../smerovani";
import { spravaServisu, zapisAudit } from "./api";
import { dusledkyDeaktivace, dusledkySmazani, nazevExportu, nazevSouhlasi, souhrnExportu } from "./model";
import { Dialog, Hlaska } from "./prvky";
import { useHlaska } from "./hooky";

export function ZivotniCyklus({ id, nazev, aktivni, clenu, pobocek, maPredplatne, dialog, nastavDialog, poZmene, ted }: {
  id: string; nazev: string; aktivni: boolean; clenu: number | null; pobocek: number | null; maPredplatne: boolean;
  dialog: string | null; nastavDialog: (d: string | null) => void; poZmene: () => Promise<void>; ted: Date;
}) {
  const [novyNazev, setNovyNazev] = useState(nazev);
  const [prace, setPrace] = useState<string | null>(null);
  const [hlaska, nastavHlasku] = useHlaska();
  const [exportInfo, setExportInfo] = useState<string | null>(null);
  const zmenenyNazev = (novyNazev.trim() || "Servis") !== nazev;
  const sekce = useRef<HTMLElement>(null);
  // Odkaz „Přejmenovat a export“ z menu hlavičky: sjet ke správě a parametr zahodit.
  useEffect(() => {
    if (dialog !== "sprava") return;
    sekce.current?.scrollIntoView({ block: "start", behavior: "smooth" });
    nastavDialog(null);
  }, [dialog, nastavDialog]);
  useEffect(() => { setNovyNazev(nazev); }, [nazev]);

  const prejmenuj = async () => {
    if (!zmenenyNazev || prace) return;
    setPrace("rename");
    try {
      await spravaServisu("rename", id, novyNazev.trim());
      zapisAudit({ serviceId: id, typ: "servis.prejmenovani", pred: nazev, po: novyNazev.trim() });
      nastavHlasku(true, "Název změněn.");
      await poZmene();
    } catch (e) { nastavHlasku(false, textChyby(e)); } finally { setPrace(null); }
  };

  const exportuj = async () => {
    if (prace) return;
    setPrace("export"); setExportInfo(null);
    try {
      const data = await spravaServisu<{ counts?: Record<string, number> }>("export", id);
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = nazevExportu(nazev, ted); a.rel = "noopener";
      document.body.appendChild(a); a.click(); a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      zapisAudit({ serviceId: id, typ: "servis.export" });
      setExportInfo(souhrnExportu(data.counts, blob.size));
    } catch (e) { nastavHlasku(false, textChyby(e)); } finally { setPrace(null); }
  };

  return (
    <section className="ow-box ow-sprava" id="sprava" ref={sekce} style={{ marginTop: 16 }}>
      <div className="ow-box-hlava">Správa servisu</div>
      <div className="ow-sprava-radek">
        <label className="ow-pole" style={{ flex: "1 1 260px" }}><span>Název servisu</span>
          <input className="ow-input" value={novyNazev} onChange={(e) => setNovyNazev(e.target.value)} maxLength={120} disabled={!!prace}
            onKeyDown={(e) => { if (e.key === "Enter") void prejmenuj(); if (e.key === "Escape") setNovyNazev(nazev); }} />
        </label>
        <button type="button" className="ow-btn" onClick={() => void prejmenuj()} disabled={!zmenenyNazev || !!prace}>{prace === "rename" ? "Ukládám…" : "Přejmenovat"}</button>
      </div>
      {zmenenyNazev && <p className="ow-hlaska" style={{ margin: "0 14px 10px" }}>Nový název uvidí všichni členové servisu, zákaznický portál, doklady vystavené od teď a faktury Jobi. Vystavené doklady se nemění.</p>}
      <div className="ow-sprava-radek">
        <div className="ow-row-text" data-zalom><b>Export dat (JSON)</b><small>Všechna data servisu pro přenositelnost podle GDPR. Tajemství (hashe tokenů, klíče integrací, kódy pozvánek a portálu) se neexportují; fotky jsou odkazy s omezenou platností.</small></div>
        <button type="button" className="ow-btn" onClick={() => void exportuj()} disabled={!!prace}>{prace === "export" ? "Exportuji…" : "Stáhnout export"}</button>
      </div>
      {exportInfo && <p className="ow-hlaska" data-ton="ok" style={{ margin: "0 14px 10px" }}>Export stažen: {exportInfo}</p>}
      <Hlaska h={hlaska} />

      <div className="ow-nebezpecne">
        <div className="ow-nebezpecne-nazev">Nebezpečné akce</div>
        <div className="ow-sprava-radek">
          <div className="ow-row-text" data-zalom><b>{aktivni ? "Deaktivovat servis" : "Servis je deaktivovaný"}</b><small>{aktivni ? "Zastaví přístup všem členům; data zůstanou a jde to vrátit." : "Členové nemají přístup. Aktivace jim ho vrátí."}</small></div>
          <button type="button" className="ow-btn" data-nebezpecne={aktivni ? "" : undefined} onClick={() => nastavDialog(aktivni ? "deaktivovat" : "aktivovat")}>{aktivni ? "Deaktivovat…" : "Aktivovat…"}</button>
        </div>
        <div className="ow-sprava-radek">
          <div className="ow-row-text" data-zalom><b>Smazat servis natrvalo</b><small>Nevratně smaže všechna data, soubory i tým. Vyžaduje napsat název servisu.</small></div>
          <button type="button" className="ow-btn" data-nebezpecne="" onClick={() => nastavDialog("smazat")}>Smazat natrvalo…</button>
        </div>
      </div>

      {(dialog === "deaktivovat" || dialog === "aktivovat") && <DialogAktivace id={id} nazev={nazev} deaktivovat={dialog === "deaktivovat"} clenu={clenu} maPredplatne={maPredplatne} onZavrit={() => nastavDialog(null)} poZmene={poZmene} />}
      {dialog === "smazat" && <DialogSmazani id={id} nazev={nazev} clenu={clenu} pobocek={pobocek} onZavrit={() => nastavDialog(null)} poExport={() => { nastavDialog(null); void exportuj(); }} poZmene={poZmene} />}
    </section>
  );
}

function DialogAktivace({ id, nazev, deaktivovat, clenu, maPredplatne, onZavrit, poZmene }: { id: string; nazev: string; deaktivovat: boolean; clenu: number | null; maPredplatne: boolean; onZavrit: () => void; poZmene: () => Promise<void> }) {
  const [ukladam, setUkladam] = useState(false);
  const [hlaska, nastavHlasku] = useHlaska();
  const proved = async () => {
    setUkladam(true);
    try {
      await spravaServisu(deaktivovat ? "deactivate" : "activate", id);
      zapisAudit({ serviceId: id, typ: deaktivovat ? "servis.deaktivace" : "servis.aktivace" });
      await poZmene();
      onZavrit();
    } catch (e) { nastavHlasku(false, textChyby(e)); } finally { setUkladam(false); }
  };
  const dusledky = deaktivovat ? dusledkyDeaktivace({ clenu, maPredplatne })
    : ["Členové znovu získají přístup (pokud má servis platné předplatné nebo nárok na přístup).", "Data se nemění."];
  return (
    <Dialog id="aktivace" nadpis={`${deaktivovat ? "Deaktivovat" : "Aktivovat"} servis ${nazev}?`} onZavrit={onZavrit} zaneprazdneno={ukladam} pata={<>
      <button type="button" className="ow-btn" onClick={onZavrit} disabled={ukladam}>Zpět</button>
      <button type="button" className="ow-btn" data-hlavni data-nebezpecne={deaktivovat ? "" : undefined} onClick={() => void proved()} disabled={ukladam}>{ukladam ? "Provádím…" : deaktivovat ? "Deaktivovat" : "Aktivovat"}</button>
    </>}>
      <ul className="ow-dusledky">{dusledky.map((d) => <li key={d}>{d}</li>)}</ul>
      <Hlaska h={hlaska} />
    </Dialog>
  );
}

function DialogSmazani({ id, nazev, clenu, pobocek, onZavrit, poExport, poZmene }: { id: string; nazev: string; clenu: number | null; pobocek: number | null; onZavrit: () => void; poExport: () => void; poZmene: () => Promise<void> }) {
  const [potvrzeni, setPotvrzeni] = useState("");
  const [ukladam, setUkladam] = useState(false);
  const [hlaska, nastavHlasku] = useHlaska();
  const bezi = useRef(false);
  const souhlasi = nazevSouhlasi(potvrzeni, nazev);
  const smaz = async () => {
    if (!souhlasi || bezi.current) return;
    bezi.current = true; setUkladam(true);
    try {
      const r = await spravaServisu<{ files_deleted?: number }>("hardDelete", id);
      zapisAudit({ serviceId: id, typ: "servis.smazani", pred: { nazev } });
      await poZmene();
      showToast(`Servis „${nazev}“ je smazaný${r.files_deleted ? ` včetně ${r.files_deleted} souborů` : ""}.`, "success");
      window.location.hash = sestavHash({ sekce: "servisy" });
    } catch (e) { nastavHlasku(false, textChyby(e)); bezi.current = false; setUkladam(false); }
  };
  return (
    <Dialog id="smazat" nadpis="Smazat servis natrvalo" onZavrit={onZavrit} zaneprazdneno={ukladam} pata={<>
      <button type="button" className="ow-btn" onClick={poExport} disabled={ukladam}>Nejdřív stáhnout export</button>
      <button type="button" className="ow-btn" data-hlavni data-nebezpecne="" onClick={() => void smaz()} disabled={!souhlasi || ukladam}>{ukladam ? "Mažu…" : "Smazat natrvalo"}</button>
    </>}>
      <ul className="ow-dusledky" data-ton="problem">{dusledkySmazani({ clenu, pobocek }).map((d) => <li key={d}>{d}</li>)}</ul>
      <label className="ow-pole"><span>Pro potvrzení napište přesný název: <b style={{ color: "var(--text)", userSelect: "all" }}>{nazev}</b></span>
        <input className="ow-input" value={potvrzeni} onChange={(e) => setPotvrzeni(e.target.value)} autoComplete="off" spellCheck={false} disabled={ukladam} aria-invalid={potvrzeni !== "" && !souhlasi}
          onPaste={(e) => e.preventDefault()} />
      </label>
      <Hlaska h={hlaska} />
    </Dialog>
  );
}
