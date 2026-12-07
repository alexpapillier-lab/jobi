/** Kontaktní osoby servisu nebo zájemce. Osobní údaje se do auditu neukládají (jen názvy změněných polí). */
import { useState } from "react";
import { Prazdno } from "../ui";
import { archivujKontakt, ulozKontakt, useCrm, type Cil, type DataKontaktu, type Vysledek } from "./data";
import type { Kontakt } from "./model";
import { Dialog, Pole, VysledekZapisu } from "./prvky";
import { nebo, useKlic } from "./pomocne";

export function Kontakty({ cil }: { cil: Cil }) {
  const crm = useCrm();
  const [uprava, setUprava] = useState<Kontakt | "novy" | null>(null);
  const seznam = crm.kontakty
    .filter((k) => (cil.serviceId && k.serviceId === cil.serviceId) || (cil.zajemceId && k.zajemceId === cil.zajemceId))
    .sort((a, b) => Number(b.hlavni) - Number(a.hlavni) || a.jmeno.localeCompare(b.jmeno, "cs"));
  return (
    <section className="ow-box crm-sekce">
      <div className="ow-box-hlava">Kontaktní osoby <span>{seznam.length || ""}</span><button type="button" className="ow-btn" data-maly onClick={() => setUprava("novy")} disabled={crm.nenasazeno}>Přidat</button></div>
      {seznam.length === 0 ? <Prazdno nadpis="Bez kontaktní osoby">Přidejte, s kým jednáte – jméno, role, telefon nebo e-mail.</Prazdno>
        : seznam.map((k) => (
          <div key={k.id} className="ow-row">
            <span className="ow-row-text" data-zalom>
              <b>{k.jmeno}{k.hlavni && <span className="ow-stitek" style={{ marginLeft: 6 }}>hlavní</span>}</b>
              <small>{[k.role, k.telefon, k.email].filter(Boolean).join(" · ") || "bez kontaktu"}</small>
            </span>
            {k.telefon && <a className="ow-btn" data-maly data-tichy href={`tel:${k.telefon.replace(/\s/g, "")}`} title="Zavolat z vlastního telefonu">Volat</a>}
            <button type="button" className="ow-btn" data-maly data-tichy onClick={() => setUprava(k)}>Upravit</button>
          </div>
        ))}
      {uprava && <FormularKontaktu cil={cil} k={uprava === "novy" ? null : uprava} onZavrit={() => setUprava(null)} />}
    </section>
  );
}

function FormularKontaktu({ cil, k, onZavrit }: { cil: Cil; k: Kontakt | null; onZavrit: () => void }) {
  const [f, setF] = useState<DataKontaktu>({ jmeno: k?.jmeno ?? "", role: k?.role ?? "", email: k?.email ?? "", telefon: k?.telefon ?? "", poznamka: k?.poznamka ?? "", hlavni: k?.hlavni ?? false });
  const [klic, novyKlic] = useKlic();
  const [klicArch] = useKlic();
  const [v, setV] = useState<Vysledek | null>(null);
  const set = (z: Partial<DataKontaktu>) => setF((x) => ({ ...x, ...z }));
  const uloz = async () => {
    const r = await ulozKontakt(k?.id ?? null, cil, { jmeno: f.jmeno.trim(), role: nebo(f.role ?? ""), email: nebo(f.email ?? ""), telefon: nebo(f.telefon ?? ""), poznamka: nebo(f.poznamka ?? ""), hlavni: f.hlavni }, klic);
    setV(r);
    if (r.ok) { novyKlic(); onZavrit(); }
  };
  return (
    <Dialog nadpis={k ? `Kontakt: ${k.jmeno}` : "Nová kontaktní osoba"} popis="Jen interní evidence. Nic se nikomu neposílá." onZavrit={onZavrit}
      pata={<>
        {k && <button type="button" className="ow-btn" data-tichy style={{ marginRight: "auto" }} onClick={async () => { const r = await archivujKontakt(k.id, klicArch); setV(r); if (r.ok) onZavrit(); }}>Archivovat</button>}
        <button type="button" className="ow-btn" onClick={onZavrit}>Zrušit</button>
        <button type="button" className="ow-btn" data-hlavni disabled={!f.jmeno.trim()} onClick={() => void uloz()}>Uložit</button>
      </>}>
      <div className="crm-form">
        <Pole nazev="Jméno *" siroke><input className="ow-input" autoFocus maxLength={120} value={f.jmeno} onChange={(e) => set({ jmeno: e.target.value })} autoComplete="off" /></Pole>
        <Pole nazev="Role"><input className="ow-input" maxLength={120} value={f.role ?? ""} onChange={(e) => set({ role: e.target.value })} placeholder="majitel, vedoucí…" /></Pole>
        <Pole nazev="Telefon"><input className="ow-input" type="tel" maxLength={40} value={f.telefon ?? ""} onChange={(e) => set({ telefon: e.target.value })} autoComplete="off" /></Pole>
        <Pole nazev="E-mail" siroke><input className="ow-input" type="email" maxLength={200} value={f.email ?? ""} onChange={(e) => set({ email: e.target.value })} autoComplete="off" /></Pole>
        <Pole nazev="Poznámka" siroke><input className="ow-input" maxLength={1000} value={f.poznamka ?? ""} onChange={(e) => set({ poznamka: e.target.value })} /></Pole>
      </div>
      <label className="crm-check"><input type="checkbox" checked={f.hlavni} onChange={(e) => set({ hlavni: e.target.checked })} /> Hlavní kontakt</label>
      <VysledekZapisu v={v && !v.ok ? v : null} />
    </Dialog>
  );
}
