/**
 * CRM profil zákazníka (servisu): obchodní vztah, zdroj, první kontakt, začátek
 * spolupráce, poslední a další kontakt, štítky, individuální podmínky, důvod ukončení.
 * Jen obchodní evidence – nemění tarif, nároky, platby ani oprávnění. Každá změna
 * jde přes crm_zakaznik_uloz do Owner Audit Trail.
 *
 * API: <PanelCrmServisu serviceId=… nazev=… zalozen=… />
 */
import { useState } from "react";
import { sestavHash } from "../smerovani";
import { Skelet, Stav } from "../ui";
import { NAZEV_FAZE, NAZEV_VZTAHU, NAZEV_ZDROJE, TON_VZTAHU, VZTAHY, ZDROJE, denPraha, posunDen, type Zakaznik } from "./model";
import { ulozZakaznika, useCrm, type Vysledek, type ZmenyZakaznika } from "./data";
import { Dialog, Pole, VysledekZapisu } from "./prvky";
import { datumCz, nebo, useKlic } from "./pomocne";

export function PanelCrmServisu({ serviceId, zalozen }: { serviceId: string; zalozen?: string | null }) {
  const crm = useCrm();
  const z = crm.zakaznici.find((x) => x.serviceId === serviceId) ?? null;
  const zajemce = crm.zajemci.find((x) => x.serviceId === serviceId) ?? null;
  const [uprava, setUprava] = useState(false);
  const [klic, novyKlic] = useKlic();
  const [v, setV] = useState<Vysledek | null>(null);
  const dnes = denPraha(new Date());

  const kontaktDnes = async () => {
    const r = await ulozZakaznika(serviceId, { posledni_kontakt: dnes, ...(z?.dalsiKontakt && z.dalsiKontakt <= dnes ? { dalsi_kontakt: null } : {}) }, z?.verze ?? null, klic);
    novyKlic(); setV(r);
  };
  const pozde = !!z?.dalsiKontakt && z.dalsiKontakt < dnes;

  return (
    <section className="ow-box crm-sekce" aria-label="CRM profil">
      <div className="ow-box-hlava">
        Obchodní vztah
        {z && <Stav ton={TON_VZTAHU[z.vztah]}>{NAZEV_VZTAHU[z.vztah]}</Stav>}
        <span style={{ marginLeft: "auto", display: "flex", gap: 6 }}>
          <button type="button" className="ow-btn" data-maly onClick={() => void kontaktDnes()} disabled={crm.nenasazeno || !crm.nacteno} title="Zapíše dnešní datum jako poslední kontakt (nic se neposílá)">Kontakt proběhl dnes</button>
          <button type="button" className="ow-btn" data-maly onClick={() => setUprava(true)} disabled={crm.nenasazeno || !crm.nacteno}>{z ? "Upravit" : "Vyplnit"}</button>
        </span>
      </div>
      {!crm.nacteno ? <div className="ow-row"><Skelet sirka={220} /></div> : (
        <>
          {!z && <p className="crm-menu-text" style={{ padding: "10px 14px 0" }}>CRM profil zatím nikdo nevyplnil. Údaje níže jsou jen z Jobi.</p>}
          <dl className="ow-fakta crm-fakta">
            <div><dt>Zdroj</dt><dd>{z?.zdroj ? `${NAZEV_ZDROJE[z.zdroj]}${z.zdrojDetail ? ` – ${z.zdrojDetail}` : ""}` : "–"}</dd></div>
            <div><dt>První kontakt</dt><dd>{datumCz(z?.prvniKontakt ?? null)}</dd></div>
            <div><dt>Začátek spolupráce</dt><dd>{z?.zacatekSpoluprace ? datumCz(z.zacatekSpoluprace) : zalozen ? <span title="Datum založení servisu v Jobi – CRM ho nemá vyplněné">{datumCz(zalozen.slice(0, 10))} <small className="ow-dim">(založení)</small></span> : "–"}</dd></div>
            <div><dt>Poslední kontakt</dt><dd>{datumCz(z?.posledniKontakt ?? null)}</dd></div>
            <div><dt>Další kontakt</dt><dd data-ton={pozde ? "problem" : undefined}>{z?.dalsiKontakt ? `${datumCz(z.dalsiKontakt)}${pozde ? " (po termínu)" : z.dalsiKontakt === dnes ? " (dnes)" : ""}` : "–"}</dd></div>
            <div><dt>Štítky</dt><dd>{z?.stitky.length ? <span className="crm-stitky">{z.stitky.map((s) => <span key={s} className="ow-stitek">{s}</span>)}</span> : "–"}</dd></div>
            {zajemce && <div><dt>Ze zájemce</dt><dd><a className="ow-odkaz crm-odkaz" href={sestavHash({ sekce: "obchod", cast: "zajemci", parametry: { z: zajemce.id, faze: "vse" } })}>{zajemce.nazev}</a> <small className="ow-dim">({NAZEV_FAZE[zajemce.faze]})</small></dd></div>}
            {z?.vztah === "ukonceny" && <div><dt>Důvod ukončení</dt><dd>{z.duvodUkonceni ?? "–"}</dd></div>}
          </dl>
          {z?.podminky && <div className="crm-text-blok" style={{ margin: "0 14px 12px" }}><b>Individuální podmínky</b><br />{z.podminky}</div>}
        </>
      )}
      <div style={{ padding: "0 14px" }}><VysledekZapisu v={v && !v.ok ? v : null} /></div>
      {uprava && <UpravaProfilu serviceId={serviceId} z={z} onZavrit={() => setUprava(false)} />}
    </section>
  );
}

function UpravaProfilu({ serviceId, z, onZavrit }: { serviceId: string; z: Zakaznik | null; onZavrit: () => void }) {
  const [f, setF] = useState({
    vztah: z?.vztah ?? "aktivni", zdroj: z?.zdroj ?? "", zdrojDetail: z?.zdrojDetail ?? "", prvni: z?.prvniKontakt ?? "", zacatek: z?.zacatekSpoluprace ?? "",
    posledni: z?.posledniKontakt ?? "", dalsi: z?.dalsiKontakt ?? "", stitky: (z?.stitky ?? []).join(", "), podminky: z?.podminky ?? "", duvod: z?.duvodUkonceni ?? "",
  });
  const [duvodZmeny, setDuvodZmeny] = useState("");
  const [klic, novyKlic] = useKlic();
  const [v, setV] = useState<Vysledek | null>(null);
  const set = (x: Partial<typeof f>) => setF((p) => ({ ...p, ...x }));
  const dnes = denPraha(new Date());
  const uloz = async () => {
    const zmeny: ZmenyZakaznika = {
      vztah: f.vztah, zdroj: nebo(f.zdroj), zdroj_detail: nebo(f.zdrojDetail), prvni_kontakt: nebo(f.prvni), zacatek_spoluprace: nebo(f.zacatek),
      posledni_kontakt: nebo(f.posledni), dalsi_kontakt: nebo(f.dalsi), podminky: nebo(f.podminky), duvod_ukonceni: f.vztah === "ukonceny" ? nebo(f.duvod) : null,
      stitky: [...new Set(f.stitky.split(",").map((s) => s.trim()).filter(Boolean))].slice(0, 20),
    };
    const r = await ulozZakaznika(serviceId, zmeny, z?.verze ?? null, klic, nebo(duvodZmeny));
    setV(r);
    if (r.ok) { novyKlic(); onZavrit(); }
  };
  return (
    <Dialog siroky nadpis={z ? "Upravit CRM profil" : "Vyplnit CRM profil"} popis="Obchodní evidence. Tarif, nároky, platby ani oprávnění se tím nemění." onZavrit={onZavrit}
      pata={<><button type="button" className="ow-btn" onClick={onZavrit}>Zrušit</button><button type="button" className="ow-btn" data-hlavni disabled={f.vztah === "ukonceny" && !f.duvod.trim()} onClick={() => void uloz()}>Uložit</button></>}>
      <form className="crm-form" onSubmit={(e) => { e.preventDefault(); void uloz(); }}>
        <Pole nazev="Obchodní vztah"><select className="ow-input" value={f.vztah} onChange={(e) => set({ vztah: e.target.value as Zakaznik["vztah"] })}>{VZTAHY.map((x) => <option key={x.id} value={x.id}>{x.nazev}</option>)}</select></Pole>
        <Pole nazev="Zdroj"><select className="ow-input" value={f.zdroj} onChange={(e) => set({ zdroj: e.target.value })}><option value="">Neuvedeno</option>{ZDROJE.map((x) => <option key={x.id} value={x.id}>{x.nazev}</option>)}</select></Pole>
        <Pole nazev="Zdroj – upřesnění" siroke><input className="ow-input" maxLength={300} value={f.zdrojDetail} onChange={(e) => set({ zdrojDetail: e.target.value })} placeholder="např. doporučil servis XY" /></Pole>
        <Pole nazev="První kontakt"><input className="ow-input" type="date" value={f.prvni} onChange={(e) => set({ prvni: e.target.value })} /></Pole>
        <Pole nazev="Začátek spolupráce"><input className="ow-input" type="date" value={f.zacatek} onChange={(e) => set({ zacatek: e.target.value })} /></Pole>
        <Pole nazev="Poslední kontakt"><input className="ow-input" type="date" value={f.posledni} max={dnes} onChange={(e) => set({ posledni: e.target.value })} /></Pole>
        <Pole nazev="Další kontakt" napoveda={<span className="crm-rychle">{[7, 30, 90].map((d) => <button key={d} type="button" className="ow-odkaz crm-odkaz" onClick={() => set({ dalsi: posunDen(dnes, d) })}>+{d} dní</button>)}</span>}>
          <input className="ow-input" type="date" value={f.dalsi} onChange={(e) => set({ dalsi: e.target.value })} />
        </Pole>
        <Pole nazev="Štítky" siroke napoveda="Oddělte čárkou, nejvýš 20."><input className="ow-input" maxLength={600} value={f.stitky} onChange={(e) => set({ stitky: e.target.value })} placeholder="např. VIP, více poboček" /></Pole>
        <Pole nazev="Individuální podmínky" siroke><textarea className="ow-input crm-textarea" maxLength={4000} value={f.podminky} onChange={(e) => set({ podminky: e.target.value })} placeholder="Domluvené slevy, platební podmínky… (jen evidence, cenu nemění)" /></Pole>
        {f.vztah === "ukonceny" && <Pole nazev="Důvod ukončení *" siroke><input className="ow-input" maxLength={1000} value={f.duvod} onChange={(e) => set({ duvod: e.target.value })} /></Pole>}
        <Pole nazev="Důvod změny (do auditu)" siroke><input className="ow-input" maxLength={500} value={duvodZmeny} onChange={(e) => setDuvodZmeny(e.target.value)} placeholder="nepovinné" /></Pole>
      </form>
      <VysledekZapisu v={v && !v.ok ? v : null} />
    </Dialog>
  );
}
