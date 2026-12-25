import { srozumitelnaChyba } from "../../lib/srozumitelnaChyba";
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "../../components/ui";
import { supabase } from "../../lib/supabaseClient";
import type { CustomerRecord } from "./CustomerList";
import { bezDiakritiky } from "./zakaznici";
import {
  druhyTelefon, jePresun, nicKPresunu, popisPresunu, prohozeneVolby, radkySlouceni, volbyProServer, vyslednaHodnota,
  type PoleSlouceni, type PresunSlouceni, type VolbaPole,
} from "./slouceni";
import { tr, trD } from "../../i18n/preklad";
import { Tr } from "../../i18n/Tr";

type Props = {
  open: boolean;
  activeServiceId: string | null;
  /** Karta, která zůstane (otevřená karta). */
  cil: CustomerRecord | null;
  /** Karta, která se do ní sloučí a zmizí; null = vybere se v okně. */
  zdroj: CustomerRecord | null;
  /** Z koho se dá vybírat, když zdroj není daný (všichni zákazníci servisu). */
  kandidati: readonly CustomerRecord[];
  /** Návrhy (možné duplicity) nahoře ve výběru. */
  navrhy: readonly CustomerRecord[];
  sFakturami: boolean;
  onZavrit: () => void;
  /** Sloučeno – id karty, která zůstala. */
  onHotovo: (cilId: string, presun: PresunSlouceni | null) => void;
};

const NAVRHU_VE_VYBERU = 30;

/**
 * Sloučení dvou karet zákazníka. Náhled ukáže, co se přesune (spočítá server)
 * a která pole zůstanou; samotné sloučení je jedna transakce na serveru
 * (zakaznik_sloucit) – buď všechno, nebo nic.
 */
export function SloucitZakazniky({ open, activeServiceId, cil: cilVychozi, zdroj: zdrojVychozi, kandidati, navrhy, sFakturami, onZavrit, onHotovo }: Props) {
  const [prohozeno, setProhozeno] = useState(false);
  const [vybranyZdroj, setVybranyZdroj] = useState<CustomerRecord | null>(null);
  const [hledat, setHledat] = useState("");
  const [volby, setVolby] = useState<Partial<Record<PoleSlouceni, VolbaPole>>>({});
  const [nahled, setNahled] = useState<{ klic: string; presun: PresunSlouceni | null; chyba: string | null } | null>(null);
  const [slucuji, setSlucuji] = useState(false);
  const [chyba, setChyba] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setProhozeno(false);
    setVybranyZdroj(null);
    setHledat("");
    setVolby({});
    setChyba(null);
    setSlucuji(false);
  }, [open, cilVychozi?.id, zdrojVychozi?.id]);

  const druha = zdrojVychozi ?? vybranyZdroj;
  const cil = prohozeno ? druha : cilVychozi;
  const zdroj = prohozeno ? cilVychozi : druha;

  // Náhled počtů ze serveru (stejné kontroly jako sloučení – bez práva nic neukáže).
  const klic = open && cil && zdroj ? `${cil.id}|${zdroj.id}` : null;
  useEffect(() => {
    if (!klic || !cil || !zdroj || !activeServiceId || !supabase) return;
    let zruseno = false;
    setNahled({ klic, presun: null, chyba: null });
    void (supabase.rpc as any)("zakaznik_slouceni_nahled", { p_service: activeServiceId, p_cil: cil.id, p_zdroj: zdroj.id })
      .then(({ data, error }: { data: unknown; error: { message?: string } | null }) => {
        if (zruseno) return;
        const presun = (data as { zdroj?: unknown } | null)?.zdroj;
        setNahled({ klic, presun: !error && jePresun(presun) ? presun : null, chyba: error ? error.message ?? tr("Náhled se nepodařilo načíst.") : null });
      });
    return () => { zruseno = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [klic, activeServiceId]);

  const radky = useMemo(() => (cil && zdroj ? radkySlouceni(cil, zdroj) : []), [cil, zdroj]);
  const druhy = druhyTelefon(radky, volby);
  const aktualniNahled = nahled && nahled.klic === klic ? nahled : null;

  const vyber = useMemo(() => {
    if (zdrojVychozi || !cilVychozi) return [];
    const q = bezDiakritiky(hledat.trim());
    const cislice = hledat.replace(/\D/g, "");
    const ostatni = kandidati.filter((c) => c.id !== cilVychozi.id);
    if (!q) {
      const idNavrhu = new Set(navrhy.map((n) => n.id));
      return [...navrhy.filter((n) => n.id !== cilVychozi.id), ...ostatni.filter((c) => !idNavrhu.has(c.id))].slice(0, NAVRHU_VE_VYBERU);
    }
    return ostatni
      .filter((c) =>
        bezDiakritiky([c.name, c.email, c.company, c.ico].filter(Boolean).join(" ")).includes(q) ||
        (cislice.length >= 3 && (c.phone ?? "").replace(/\D/g, "").includes(cislice)))
      .slice(0, NAVRHU_VE_VYBERU);
  }, [zdrojVychozi, cilVychozi, kandidati, navrhy, hledat]);

  // Posluchač na dokumentu: po otevření je fokus ještě na tlačítku mimo okno.
  useEffect(() => {
    if (!open || slucuji) return;
    const naKlavesu = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      onZavrit();
    };
    document.addEventListener("keydown", naKlavesu);
    return () => document.removeEventListener("keydown", naKlavesu);
  }, [open, slucuji, onZavrit]);

  if (typeof document === "undefined") return null;

  const zavrit = () => { if (!slucuji) onZavrit(); };
  /** Prohodí karty; údaj, který už člověk vybral, zůstane vybraný (jen teď patří druhé kartě). */
  const prohodit = () => {
    setProhozeno((p) => !p);
    setVolby((v) => prohozeneVolby(v));
  };

  const sloucit = async () => {
    if (!cil || !zdroj || !activeServiceId || !supabase) return;
    setSlucuji(true);
    setChyba(null);
    const { data, error } = await (supabase.rpc as any)("zakaznik_sloucit", {
      p_service: activeServiceId,
      p_cil: cil.id,
      p_zdroj: zdroj.id,
      p_pole: volbyProServer(radky, volby),
    });
    setSlucuji(false);
    if (error) {
      setChyba(srozumitelnaChyba(error.message) || tr("Sloučení se nepodařilo. Nic se nezměnilo."));
      return;
    }
    const presun = (data as { presunuto?: unknown } | null)?.presunuto;
    onHotovo(cil.id, jePresun(presun) ? presun : null);
  };

  const popisKarty = (c: CustomerRecord) => [c.phone, c.email, c.company, c.addressCity].filter(Boolean).join(" · ") || tr("Bez kontaktu");

  return createPortal(
    <>
      <div
        onClick={zavrit}
        style={{
          position: "fixed", inset: 0, background: "rgba(0,0,0,0.35)", zIndex: 1200,
          opacity: open ? 1 : 0, pointerEvents: open ? "auto" : "none", transition: "opacity 180ms ease",
        }}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={tr("Sloučit zákazníky")}
        // Zavřené okno je jen průhledné; inert do něj nepustí klávesnici ani čtečku.
        // Podle aria-hidden zavřené okno poznají ostatní (Esc v PanelZaznamu, hlášky, průvodce).
        inert={!open}
        aria-hidden={!open}
        className="zk-okno"
        data-otevreno={open ? "true" : "false"}
        data-slouceni={open ? "otevreno" : "zavreno"}
      >
        <div className="zk-okno__hlava">
          <div>
            <div style={{ fontWeight: 800, fontSize: 16 }}>{tr("Sloučit zákazníky")}</div>
            <div style={{ color: "var(--muted)", fontSize: 12, marginTop: 2 }}>
              {tr("Zakázky a ostatní záznamy přejdou na jednu kartu, druhá karta zmizí. Zapíše se do historie.")}
            </div>
          </div>
          <Button variant="ghost" size="sm" onClick={zavrit}>{tr("Zavřít")}</Button>
        </div>

        {open && cilVychozi && (
          <div className="zk-okno__telo">
            {!druha ? (
              <>
                <div className="zk-formular-skupina">{tr("S kterou kartou sloučit kartu „{jmeno}“?", { jmeno: cilVychozi.name })}</div>
                <label className="zk-hledani">
                  <span className="zk-hledani__ikona" aria-hidden>⌕</span>
                  <input
                    type="search"
                    autoComplete="off"
                    placeholder={tr("Jméno, telefon, e-mail…")}
                    aria-label={tr("Najít kartu ke sloučení")}
                    value={hledat}
                    onChange={(e) => setHledat(e.target.value)}
                  />
                </label>
                <div role="list" aria-label={tr("Karty ke sloučení")} style={{ marginTop: 8 }}>
                  {vyber.map((c) => (
                    <button key={c.id} type="button" role="listitem" className="zk-slouceni-volba" data-kandidat={c.id} onClick={() => setVybranyZdroj(c)}>
                      <b>{c.name || tr("Bez jména")}</b>
                      {navrhy.some((n) => n.id === c.id) && <span className="zk-stitek zk-stitek--pozor">{tr("možná duplicita")}</span>}
                      <span>{popisKarty(c)}</span>
                    </button>
                  ))}
                  {vyber.length === 0 && <div className="zk-napoveda-pole">{tr("Nikoho takového nenacházím.")}</div>}
                </div>
              </>
            ) : cil && zdroj ? (
              <>
                <div className="zk-slouceni-karty">
                  <div className="zk-slouceni-karta zk-slouceni-karta--cil" data-cil-slouceni>
                    <small>{tr("Zůstane")}</small>
                    <b>{cil.name || tr("Bez jména")}</b>
                    <span>{popisKarty(cil)}</span>
                  </div>
                  <Button size="sm" variant="ghost" aria-label={tr("Prohodit, která karta zůstane")} title={tr("Prohodit")} onClick={prohodit}>⇄</Button>
                  <div className="zk-slouceni-karta" data-zdroj-slouceni>
                    <small>{tr("Sloučí se a zmizí")}</small>
                    <b>{zdroj.name || tr("Bez jména")}</b>
                    <span>{popisKarty(zdroj)}</span>
                  </div>
                </div>

                <div className="zk-formular-skupina">{tr("Co se přesune")}</div>
                <div className="zk-pruh zk-pruh--info" data-nahled-presunu style={{ margin: 0 }}>
                  {aktualniNahled?.chyba ? (
                    <span style={{ color: "var(--danger-text)" }}>{aktualniNahled.chyba}</span>
                  ) : aktualniNahled?.presun && nicKPresunu(aktualniNahled.presun, sFakturami) ? (
                    <span>{tr("Z druhé karty nic nepřejde – nemá zakázky ani jiné záznamy. Sloučením jen zmizí.")}</span>
                  ) : aktualniNahled?.presun ? (
                    <span><Tr t="Na kartu „{jmeno}“ přejde: <b>{co}</b>." b={(o) => <b>{o}</b>} jmeno={cil.name} co={popisPresunu(aktualniNahled.presun, sFakturami)} /></span>
                  ) : (
                    <span>{tr("Počítám…")}</span>
                  )}
                </div>

                <div className="zk-formular-skupina">{tr("Údaje na sloučené kartě")}</div>
                <div className="zk-slouceni-pole">
                  {radky.map((r) => {
                    const volba = volby[r.pole] ?? r.vychozi;
                    return (
                      <div key={r.pole} className="zk-slouceni-radek" data-pole-slouceni={r.pole}>
                        <div className="zk-slouceni-radek__nazev">{trD(r.nazev)}</div>
                        {r.volba ? (
                          <div className="zk-slouceni-radek__volby" role="radiogroup" aria-label={trD(r.nazev)}>
                            {(r.pole === "note" ? (["cil", "zdroj", "oba"] as const) : (["cil", "zdroj"] as const)).map((v) => (
                              <label key={v} className="zk-slouceni-moznost">
                                <input
                                  type="radio"
                                  name={`slouceni-${r.pole}`}
                                  checked={volba === v}
                                  onChange={() => setVolby((p) => ({ ...p, [r.pole]: v }))}
                                />
                                <span>{v === "oba" ? tr("Obě poznámky") : vyslednaHodnota(r, v)}</span>
                              </label>
                            ))}
                          </div>
                        ) : (
                          <div className="zk-slouceni-radek__hodnota">
                            {r.cil || r.zdroj}
                            {!r.cil && <small> {tr("· převezme se")}</small>}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {druhy && (
                  <div className="zk-napoveda-pole" data-druhy-telefon style={{ marginTop: 10 }}>
                    {tr("Číslo {telefon} se zapíše do poznámky karty. Jeho SMS konverzace zůstane pod tímto číslem; pokud na něm zákazník odmítl SMS (STOP), platí odmítnutí i pro ponechané číslo.", { telefon: druhy })}
                  </div>
                )}

                {chyba && <div className="zk-chyba" role="alert" style={{ margin: "12px 0 0" }}>{chyba}</div>}
              </>
            ) : null}
          </div>
        )}

        <div className="zk-okno__pata">
          {druha && !zdrojVychozi && (
            <Button variant="ghost" onClick={() => { setVybranyZdroj(null); setProhozeno(false); setVolby({}); }} disabled={slucuji}>
              {tr("Jiná karta")}
            </Button>
          )}
          <Button onClick={zavrit} disabled={slucuji}>{tr("Zrušit")}</Button>
          <Button
            variant="primary"
            data-potvrdit-slouceni
            disabled={!cil || !zdroj || slucuji || !aktualniNahled?.presun}
            onClick={() => void sloucit()}
          >
            {slucuji ? tr("Slučuji…") : tr("Sloučit")}
          </Button>
        </div>
      </div>
    </>,
    document.body,
  );
}
