/**
 * Detail servisu → Tým a integrace. Tým, role, oprávnění a pozvánky přes
 * existující edge funkce (team-*, invite_*), pobočky s limitem, integrace
 * s posledním DOLOŽENÝM úspěchem (jinak „neevidováno“). Tajemství se nikde
 * nezobrazují: klíč DPD jen „uložen“, kód pozvánky jde rovnou do schránky.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { CAPABILITY_INFO, CAPABILITY_KEYS } from "../../pages/Settings/TeamSettings";
import { OwnerSettings } from "../../pages/Settings/OwnerSettings";
import { PrepravaDpdPanel } from "../../pages/Settings/PrepravaDpdPanel";
import { PrepravaPplPanel } from "../../pages/Settings/PrepravaPplPanel";
import { ulozNastaveniDpd } from "../../lib/prepravaDpd";
import { formatInviteEmailReason, textChyby } from "../../utils/errorNormalizer";
import { sestavHash } from "../smerovani";
import { datum, predCasem } from "../format";
import { Prazdno, Skelet, Stav } from "../ui";
import { kodPozvanky, nastavOpravneni, odeberClena, povolenaOpravneni, pozvat, smazPozvanku, zapisAudit, zmenRoli } from "./api";
import { useHlaska, useTym, type SpravaServisu } from "./hooky";
import { NAZEV_ROLE, akceClena, overEmail, stavIntegraci, stavNaroku, stavPozvanky, type Clen, type NarokRadek, type Pozvanka, type ProfilServisu } from "./model";
import { Dialog, Hlaska, Neevidovano, PuvodniZaloha } from "./prvky";
import { zkopirovat } from "../../lib/schranka";

const POPIS_ROLE: Record<string, string> = {
  owner: "Vlastník: plná správa servisu včetně týmu, vlastníků a předplatného.",
  admin: "Správce: spravuje tým, pozvánky a nastavení servisu; vlastníky měnit nemůže.",
  member: "Člen: pracuje se zakázkami podle nastavených oprávnění.",
};

type ServisProPanel = { service_id: string; service_name: string; role: string; active?: boolean; member_count?: number };

export function TymIntegrace({ id, nazev, sprava, servisy, obnovVse, dialog, nastavDialog, ted }: {
  id: string; nazev: string; sprava: SpravaServisu; servisy: ServisProPanel[]; obnovVse: () => Promise<void>;
  dialog: string | null; nastavDialog: (d: string | null) => void; ted: Date;
}) {
  const tym = useTym(id, !sprava.demo);
  const profil = sprava.profil.data ?? null;
  const naroky = sprava.naroky.data?.naroky ?? [];
  const limitClenu = (() => { const r = naroky.find((n) => n.module === "members"); return r && stavNaroku(r, ted).platny ? (r.quota ?? null) : null; })();
  const limitPobocek = (() => { const r = naroky.find((n) => n.module === "branches"); return r && stavNaroku(r, ted).platny ? (r.quota ?? null) : null; })();
  const [dpdOtevreno, setDpdOtevreno] = useState(false);

  if (sprava.demo) return <div className="ow-box"><Prazdno nadpis="V ukázkovém režimu nedostupné">Tým a integrace se čtou jen z ostrých dat.</Prazdno></div>;

  const poZmeneTymu = async () => { await tym.obnov(); await sprava.obnov(); };

  return (
    <>
      <Tym id={id} tym={tym} limitClenu={limitClenu} profil={profil} dialog={dialog} nastavDialog={nastavDialog} poZmene={poZmeneTymu} ted={ted} />

      <div className="ow-grid" style={{ marginTop: 16 }}>
        <section className="ow-box" style={{ gridColumn: "span 12" }}>
          <div className="ow-box-hlava">Pobočky <span>{profil ? `${profil.pobocky.length}${limitPobocek !== null ? ` z ${limitPobocek}` : ""}` : ""}</span>
            <a className="ow-odkaz" href={sestavHash({ sekce: "servisy", servis: id, zalozka: "moduly" })}>Limit poboček</a></div>
          {sprava.profil.chybiFunkce ? <Prazdno nadpis="Nedostupné">Na serveru chybí funkce owner_servis_profil (migrace 20261222100000).</Prazdno>
            : sprava.profil.chyba ? <p className="ow-hlaska" data-ton="problem" style={{ margin: 14 }}>{sprava.profil.chyba}</p>
            : !profil ? <div style={{ padding: 14 }}><Skelet sirka={200} /></div>
            : profil.pobocky.length === 0 ? <Prazdno nadpis="Bez poboček" />
            : profil.pobocky.map((b) => (
              <div key={b.id} className="ow-row">
                <span className="ow-row-text"><b>{b.nazev}</b><small>{[b.mesto, b.vychozi ? "výchozí" : null, b.jinaFirma ? "vlastní IČO" : null].filter(Boolean).join(" · ") || "bez adresy"}</small></span>
                {b.pozastavena && <Stav ton="pozor">pozastavená</Stav>}
              </div>
            ))}
          <div className="ow-box-pata ow-dim" style={{ fontSize: 12 }}>Pobočky zakládá a upravuje servis sám (Nastavení → Firma → Pobočky). Owner mění jen limit.</div>
        </section>

        <section className="ow-box" style={{ gridColumn: "span 12" }}>
          <div className="ow-box-hlava">Integrace <span>poslední doložený úspěch</span></div>
          {sprava.profil.chybiFunkce ? <Prazdno nadpis="Nedostupné">Na serveru chybí funkce owner_servis_profil (migrace 20261222100000).</Prazdno>
            : !profil ? <div style={{ padding: 14 }}><Skelet sirka={240} /></div>
            : <SeznamIntegraci id={id} profil={profil} naroky={naroky} ted={ted} onDpd={() => setDpdOtevreno(true)} />}
        </section>
      </div>

      <PuvodniZaloha nazev="Tým a správa servisu">{() => <OwnerSettings jen="sprava" vybranyServisId={id} services={servisy} refreshServices={obnovVse} />}</PuvodniZaloha>
      <PuvodniZaloha nazev="Přeprava DPD">{() => <PrepravaDpdPanel services={[{ service_id: id, service_name: nazev }]} />}</PuvodniZaloha>
      <PuvodniZaloha nazev="Přeprava PPL">{() => <PrepravaPplPanel services={[{ service_id: id, service_name: nazev }]} />}</PuvodniZaloha>

      {dpdOtevreno && <DialogDpd id={id} dpd={profil?.dpd ?? null} onZavrit={() => setDpdOtevreno(false)} poUlozeni={sprava.obnov} />}
    </>
  );
}

// ── Tým ──────────────────────────────────────────────────────────────────

function Tym({ id, tym, limitClenu, profil, dialog, nastavDialog, poZmene, ted }: {
  id: string; tym: ReturnType<typeof useTym>; limitClenu: number | null; profil: ProfilServisu | null;
  dialog: string | null; nastavDialog: (d: string | null) => void; poZmene: () => Promise<void>; ted: Date;
}) {
  const [akce, setAkce] = useState<{ druh: "role" | "odebrat" | "opravneni" | "zrusit"; clen?: Clen; pozvanka?: Pozvanka; role?: string } | null>(null);
  const [hlaska, nastavHlasku] = useHlaska();
  const clenove = (tym.data?.members ?? []) as Clen[];
  const pozvanky = (tym.data?.invites ?? []) as Pozvanka[];
  const vlastniku = clenove.filter((c) => c.role === "owner").length;
  const cekajicich = pozvanky.filter((p) => stavPozvanky(p, ted) === "plati").length;
  const obsazeno = (profil?.aktivita.clenu ?? clenove.length) + cekajicich;

  const kopiruj = async (p: Pozvanka) => {
    try { if (!(await zkopirovat(await kodPozvanky(id, p.id)))) throw new Error("Zápis do schránky se nepovedl"); nastavHlasku(true, `Kód pozvánky pro ${p.email} je ve schránce.`); }
    catch (e) { nastavHlasku(false, textChyby(e)); }
  };

  return (
    <section className="ow-box">
      <div className="ow-box-hlava">Tým
        <span>{tym.data ? `${clenove.length} ${clenove.length === 1 ? "člen" : clenove.length < 5 ? "členové" : "členů"}` : ""}{profil?.aktivita.pozastavenych ? ` · ${profil.aktivita.pozastavenych} pozastavených` : ""}</span>
        <span style={{ marginLeft: "auto" }} className="ow-dim ow-num" title="Aktivní členové + čekající pozvánky (stejně počítá server u limitu)">{limitClenu !== null ? `${obsazeno} z ${limitClenu} míst` : "bez limitu členů"}</span>
        <button type="button" className="ow-btn" data-maly data-hlavni onClick={() => nastavDialog("pozvat")}>Pozvat člena</button>
      </div>
      <Hlaska h={hlaska} />
      {tym.chyba ? <p className="ow-hlaska" data-ton="problem" style={{ margin: 14 }}>Tým se nenačetl: {tym.chyba}</p>
        : tym.nacitam && !tym.data ? <div style={{ padding: 14 }}><Skelet sirka={260} /></div>
        : clenove.length === 0 ? <Prazdno nadpis="Bez viditelných členů">Servis zatím nemá žádného člena (majitel Jobi se nepočítá).</Prazdno>
        : clenove.map((c) => {
          const a = akceClena(c, vlastniku);
          const vyjimky = c.capabilities ? Object.entries(c.capabilities).filter(([, v]) => v === false).length : 0;
          return (
            <div key={c.user_id} className="ow-row ow-clen">
              <span className="ow-row-text"><b>{c.email ?? "bez e-mailu"}</b><small>{NAZEV_ROLE[c.role] ?? c.role} · od {datum(c.created_at)}{c.role === "member" && vyjimky ? ` · ${vyjimky} odebraných oprávnění` : ""}</small></span>
              <select className="ow-input" aria-label={`Role ${c.email ?? ""}`} value={c.role} disabled={!a.role} title={a.proc ?? ""} onChange={(e) => setAkce({ druh: "role", clen: c, role: e.target.value })}>
                {["owner", "admin", "member"].map((r) => <option key={r} value={r}>{NAZEV_ROLE[r]}</option>)}
              </select>
              {a.opravneni && <button type="button" className="ow-btn" data-maly onClick={() => setAkce({ druh: "opravneni", clen: c })}>Oprávnění</button>}
              <button type="button" className="ow-btn" data-maly data-tichy disabled={!a.odebrat} title={a.proc ?? "Odebrat ze servisu"} onClick={() => setAkce({ druh: "odebrat", clen: c })}>Odebrat</button>
            </div>
          );
        })}
      {pozvanky.length > 0 && <>
        <div className="ow-oblast-nazev" style={{ padding: "10px 14px 4px" }}>Pozvánky</div>
        {pozvanky.map((p) => {
          const s = stavPozvanky(p, ted);
          return (
            <div key={p.id} className="ow-row ow-clen">
              <span className="ow-row-text"><b>{p.email}</b><small>{NAZEV_ROLE[p.role] ?? p.role} · odesláno {predCasem(p.created_at, ted)}{p.expires_at ? ` · ${s === "prosla" ? "prošla" : "platí do"} ${datum(p.expires_at)}` : ""}</small></span>
              {s === "prosla" ? <Stav ton="klid">prošlá</Stav> : <Stav ton="pozor">čeká</Stav>}
              {s === "plati" && <button type="button" className="ow-btn" data-maly onClick={() => void kopiruj(p)} title="Zkopíruje kód pozvánky do schránky (nezobrazí ho)">Kopírovat kód</button>}
              <button type="button" className="ow-btn" data-maly data-tichy onClick={() => setAkce({ druh: "zrusit", pozvanka: p })}>Zrušit</button>
            </div>
          );
        })}
      </>}
      {dialog === "pozvat" && <DialogPozvat id={id} plno={limitClenu !== null && obsazeno >= limitClenu} limit={limitClenu} onZavrit={() => nastavDialog(null)} poZmene={poZmene} />}
      {akce?.druh === "opravneni" && akce.clen && <DialogOpravneni id={id} clen={akce.clen} onZavrit={() => setAkce(null)} poZmene={poZmene} />}
      {akce && akce.druh !== "opravneni" && <DialogPotvrzeniTymu id={id} akce={akce} onZavrit={() => setAkce(null)} poZmene={poZmene} />}
    </section>
  );
}

function DialogPotvrzeniTymu({ id, akce, onZavrit, poZmene }: { id: string; akce: { druh: "role" | "odebrat" | "opravneni" | "zrusit"; clen?: Clen; pozvanka?: Pozvanka; role?: string }; onZavrit: () => void; poZmene: () => Promise<void> }) {
  const [ukladam, setUkladam] = useState(false);
  const [hlaska, nastavHlasku] = useHlaska();
  const kdo = akce.clen?.email ?? akce.pozvanka?.email ?? "";
  const nadpis = akce.druh === "role" ? `Změnit roli: ${kdo}` : akce.druh === "odebrat" ? `Odebrat ze servisu: ${kdo}` : `Zrušit pozvánku: ${kdo}`;
  const dusledky = akce.druh === "role" ? [`${NAZEV_ROLE[akce.clen!.role]} → ${NAZEV_ROLE[akce.role!]}.`, POPIS_ROLE[akce.role!], "Platí okamžitě, při příštím načtení aplikace."]
    : akce.druh === "odebrat" ? ["Člen okamžitě ztratí přístup do servisu.", "Jeho účet, zakázky a historie zůstanou; uvolní se místo v limitu členů.", "Vrátit jde jen novou pozvánkou."]
    : ["Kód pozvánky přestane platit; uvolní se místo v limitu členů.", "Pozvat znovu jde kdykoli."];
  const proved = async () => {
    setUkladam(true);
    try {
      if (akce.druh === "role") { await zmenRoli(id, akce.clen!.user_id, akce.role!); zapisAudit({ serviceId: id, typ: "tym.role", pred: akce.clen!.role, po: akce.role }); }
      else if (akce.druh === "odebrat") { await odeberClena(id, akce.clen!.user_id); zapisAudit({ serviceId: id, typ: "tym.odebrat", pred: akce.clen!.role }); }
      else { await smazPozvanku(id, akce.pozvanka!.id); zapisAudit({ serviceId: id, typ: "tym.pozvanka_zrusit" }); }
      await poZmene();
      onZavrit();
    } catch (e) { nastavHlasku(false, textChyby(e)); } finally { setUkladam(false); }
  };
  return (
    <Dialog id="tym-akce" nadpis={nadpis} onZavrit={onZavrit} zaneprazdneno={ukladam} pata={<>
      <button type="button" className="ow-btn" onClick={onZavrit} disabled={ukladam}>Zpět</button>
      <button type="button" className="ow-btn" data-hlavni data-nebezpecne={akce.druh === "odebrat" ? "" : undefined} onClick={() => void proved()} disabled={ukladam}>{ukladam ? "Provádím…" : akce.druh === "role" ? "Změnit roli" : akce.druh === "odebrat" ? "Odebrat" : "Zrušit pozvánku"}</button>
    </>}>
      <ul className="ow-dusledky">{dusledky.map((d) => <li key={d}>{d}</li>)}</ul>
      <Hlaska h={hlaska} />
    </Dialog>
  );
}

function DialogPozvat({ id, plno, limit, onZavrit, poZmene }: { id: string; plno: boolean; limit: number | null; onZavrit: () => void; poZmene: () => Promise<void> }) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("member");
  const [ukladam, setUkladam] = useState(false);
  const [hlaska, nastavHlasku] = useHlaska();
  const bezi = useRef(false);
  const ok = overEmail(email);
  const odesli = async () => {
    if (!ok || bezi.current) return;
    bezi.current = true; setUkladam(true);
    try {
      const o = await pozvat(id, email, role);
      zapisAudit({ serviceId: id, typ: "tym.pozvat", po: { role } });
      await poZmene();
      if (o.email_sent === false) nastavHlasku(true, `Pozvánka vytvořena, e-mail ale neodešel: ${formatInviteEmailReason(o.email_skipped_reason || o.email_error || "") || "neznámý důvod"}. Kód zkopírujete u pozvánky.`);
      else onZavrit();
    } catch (e) { nastavHlasku(false, textChyby(e)); } finally { bezi.current = false; setUkladam(false); }
  };
  return (
    <Dialog id="pozvat" nadpis="Pozvat člena" onZavrit={onZavrit} zaneprazdneno={ukladam} pata={<>
      <button type="button" className="ow-btn" onClick={onZavrit} disabled={ukladam}>{hlaska?.ok ? "Hotovo" : "Zrušit"}</button>
      {!hlaska?.ok && <button type="button" className="ow-btn" data-hlavni onClick={() => void odesli()} disabled={!ok || ukladam}>{ukladam ? "Odesílám…" : "Poslat pozvánku"}</button>}
    </>}>
      <label className="ow-pole"><span>E-mail</span><input className="ow-input" type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} disabled={ukladam} /></label>
      <label className="ow-pole"><span>Role</span>
        <select className="ow-input" value={role} onChange={(e) => setRole(e.target.value)} disabled={ukladam}>
          {["member", "admin", "owner"].map((r) => <option key={r} value={r}>{NAZEV_ROLE[r]}</option>)}
        </select>
      </label>
      <p className="ow-hlaska">{POPIS_ROLE[role]} Pozvánka platí 14 dní a odejde e-mailem.</p>
      {plno && <p className="ow-hlaska" data-ton="pozor">Servis má obsazená všechna místa ({limit}). Server pozvánku odmítne, dokud se limit nezvýší (Předplatné a moduly → Limit uživatelů).</p>}
      <Hlaska h={hlaska} />
    </Dialog>
  );
}

function DialogOpravneni({ id, clen, onZavrit, poZmene }: { id: string; clen: Clen; onZavrit: () => void; poZmene: () => Promise<void> }) {
  const [hodnoty, setHodnoty] = useState<Record<string, boolean>>(() => Object.fromEntries(CAPABILITY_KEYS.filter((k) => k !== "branch_only").map((k) => [k, clen.capabilities?.[k] !== false])));
  const [serverZna, setServerZna] = useState<string[] | null>(null);
  useEffect(() => { let zije = true; void povolenaOpravneni().then((x) => { if (zije) setServerZna(Array.isArray(x) ? x : null); }); return () => { zije = false; }; }, []);
  const [ukladam, setUkladam] = useState(false);
  const [hlaska, nastavHlasku] = useHlaska();
  const skupiny = [...new Set(Object.keys(hodnoty).map((k) => CAPABILITY_INFO[k]?.group ?? "Ostatní"))];
  const zmeneno = Object.entries(hodnoty).filter(([k, v]) => v !== (clen.capabilities?.[k] !== false));
  const uloz = async () => {
    setUkladam(true);
    try {
      const posli = Object.fromEntries(Object.entries(hodnoty).filter(([k]) => !serverZna || serverZna.includes(k)));
      await nastavOpravneni(id, clen.user_id, posli);
      zapisAudit({ serviceId: id, typ: "tym.opravneni", po: Object.fromEntries(zmeneno) });
      await poZmene();
      onZavrit();
    } catch (e) { nastavHlasku(false, textChyby(e)); } finally { setUkladam(false); }
  };
  return (
    <Dialog id="opravneni" siroky nadpis={`Oprávnění: ${clen.email ?? "člen"}`} onZavrit={onZavrit} zaneprazdneno={ukladam} pata={<>
      <button type="button" className="ow-btn" onClick={onZavrit} disabled={ukladam}>Zrušit</button>
      <button type="button" className="ow-btn" data-hlavni onClick={() => void uloz()} disabled={ukladam || zmeneno.length === 0}>{ukladam ? "Ukládám…" : `Uložit${zmeneno.length ? ` (${zmeneno.length})` : ""}`}</button>
    </>}>
      {skupiny.map((g) => (
        <fieldset key={g} className="ow-pole" style={{ border: 0, padding: 0, margin: 0 }}>
          <span>{g}</span>
          {Object.keys(hodnoty).filter((k) => (CAPABILITY_INFO[k]?.group ?? "Ostatní") === g).map((k) => (
            <label key={k} className="ow-check" style={{ color: "var(--text)", alignItems: "flex-start" }} title={CAPABILITY_INFO[k]?.description}>
              <input type="checkbox" checked={hodnoty[k]} disabled={ukladam || (!!serverZna && !serverZna.includes(k))} onChange={(e) => setHodnoty((h) => ({ ...h, [k]: e.target.checked }))} />
              <span>{CAPABILITY_INFO[k]?.label ?? k}<small className="ow-dim" style={{ display: "block", fontSize: 12 }}>{CAPABILITY_INFO[k]?.description}</small></span>
            </label>
          ))}
        </fieldset>
      ))}
      {zmeneno.length > 0 && <p className="ow-hlaska" data-ton="pozor">Změní se {zmeneno.length} {zmeneno.length === 1 ? "oprávnění" : "oprávnění"} – platí hned, člen je uvidí po načtení aplikace.</p>}
      <Hlaska h={hlaska} />
    </Dialog>
  );
}

// ── Integrace ────────────────────────────────────────────────────────────

function SeznamIntegraci({ id, profil, naroky, ted, onDpd }: { id: string; profil: ProfilServisu; naroky: NarokRadek[]; ted: Date; onDpd: () => void }) {
  const seznam = useMemo(() => stavIntegraci(profil, naroky, ted), [profil, naroky, ted]);
  const odkazModuly = sestavHash({ sekce: "servisy", servis: id, zalozka: "moduly" });
  return (
    <>
      {seznam.map((i) => (
        <div key={i.id} className="ow-integrace">
          <div className="ow-integrace-nazev">
            <b>{i.nazev}</b>
            <small>{i.narok === null ? "bez nároku (zapíná Owner)" : i.narok ? "nárok platí" : "bez nároku"} · {i.aktivni ? "aktivní" : "neaktivní"}</small>
          </div>
          <div className="ow-integrace-konf" title={i.konfigurace}>{i.konfigurace}</div>
          <div className="ow-integrace-uspech">
            {i.posledniUspech ? <span title={`${i.popisUspechu}: ${new Date(i.posledniUspech).toLocaleString("cs-CZ")}`}>{predCasem(i.posledniUspech, ted)}<small>{i.popisUspechu}</small></span> : <span><Neevidovano proc={`Data nedokládají ${i.popisUspechu}`} /><small>{i.popisUspechu}</small></span>}
          </div>
          <div className="ow-integrace-stav"><Stav ton={i.ton}>{i.chyba ?? (i.ton === "ok" ? "v pořádku" : i.aktivni ? "bez chyb" : "nepoužívá")}</Stav></div>
          <div className="ow-integrace-akce">
            {i.id === "dpd" ? <button type="button" className="ow-btn" data-maly onClick={onDpd}>Nastavit</button>
              : i.id === "sms" ? <a className="ow-btn" data-maly href={sestavHash({ sekce: "provoz", cast: "sms" })}>SMS čísla</a>
              : (i.id === "ucetnictvi" || i.id === "api") && i.narok === false ? <a className="ow-btn" data-maly href={odkazModuly}>Nárok</a>
              : null}
          </div>
        </div>
      ))}
      {profil.webhooky.length > 0 && (
        <details className="ow-box-pata ow-historie">
          <summary>Webhooky API ({profil.webhooky.length})</summary>
          <ul>{profil.webhooky.map((w) => <li key={w.id}><b>{w.host ?? "neplatná adresa"}</b> {w.aktivni ? "" : "· vypnutý "}· {w.udalosti.join(", ") || "bez událostí"} · úspěch {w.posledniUspech ? predCasem(w.posledniUspech, ted) : "neevidován"}{w.chyba ? ` · chyba ${w.chybaAt ? predCasem(w.chybaAt, ted) : ""}: ${w.chyba}` : ""}{w.nedorucenych7 ? ` · ${w.nedorucenych7} nedoručených za 7 dní` : ""}</li>)}</ul>
        </details>
      )}
      {profil.api.tokeny.length > 0 && (
        <details className="ow-box-pata ow-historie">
          <summary>API tokeny ({profil.api.tokeny.length})</summary>
          <ul>{profil.api.tokeny.map((t) => <li key={t.id}><b>{t.nazev}</b> · {t.rozsah.join(", ") || "bez rozsahu"} · {t.zrusen ? `zrušen ${datum(t.zrusen)}` : t.posledniPouziti ? `použit ${predCasem(t.posledniPouziti, ted)}` : "nepoužit"}</li>)}</ul>
        </details>
      )}
      <div className="ow-box-pata ow-dim" style={{ fontSize: 12 }}>Tokeny a webhooky spravuje servis sám (Nastavení → API). Tajemství se v Owneru nezobrazují.</div>
    </>
  );
}

function DialogDpd({ id, dpd, onZavrit, poUlozeni }: { id: string; dpd: ProfilServisu["dpd"]; onZavrit: () => void; poUlozeni: () => Promise<void> }) {
  const [zapnuto, setZapnuto] = useState(dpd?.zapnuto ?? false);
  const [dsw, setDsw] = useState(dpd?.dsw ?? "");
  const [testovaci, setTestovaci] = useState(dpd?.testovaci ?? false);
  const [klic, setKlic] = useState("");
  const [ukladam, setUkladam] = useState(false);
  const [hlaska, nastavHlasku] = useHlaska();
  const chyba = zapnuto && !dsw.trim() ? "Vyplňte číslo zákazníka DPD (DSW)." : zapnuto && !klic.trim() && !dpd?.maKlic ? "Zadejte klíč DPD API." : null;
  const dusledky = [
    zapnuto !== (dpd?.zapnuto ?? false) ? (zapnuto ? "Servis uvidí v Zásilkách objednání DPD (štítek nebo kurýr)." : "Servis přestane vidět objednání DPD; vytvořené zásilky zůstanou.") : null,
    klic.trim() ? "Klíč API se uloží do trezoru (Vault) a zpátky se už nezobrazí." : null,
    testovaci !== (dpd?.testovaci ?? false) ? (testovaci ? "Objednávky půjdou do testovacího prostředí DPD." : "Objednávky půjdou do OSTRÉHO prostředí DPD (skutečné zásilky a poplatky).") : null,
  ].filter((x): x is string => !!x);
  const uloz = async () => {
    if (chyba) return;
    setUkladam(true);
    try {
      await ulozNastaveniDpd({ serviceId: id, zapnuto, dsw: dsw.trim(), testovaci, klic });
      // Do auditu nikdy klíč – jen to, že se měnil.
      zapisAudit({ serviceId: id, typ: "integrace.dpd", po: { zapnuto, testovaci, klicZmenen: !!klic.trim() } });
      setKlic("");
      await poUlozeni();
      onZavrit();
    } catch (e) { nastavHlasku(false, textChyby(e)); } finally { setUkladam(false); }
  };
  return (
    <Dialog id="dpd" nadpis="Přeprava DPD" onZavrit={onZavrit} zaneprazdneno={ukladam} pata={<>
      <button type="button" className="ow-btn" onClick={onZavrit} disabled={ukladam}>Zrušit</button>
      <button type="button" className="ow-btn" data-hlavni onClick={() => void uloz()} disabled={!!chyba || ukladam}>{ukladam ? "Ukládám…" : "Uložit"}</button>
    </>}>
      <label className="ow-check" style={{ color: "var(--text)" }}><input type="checkbox" checked={zapnuto} onChange={(e) => setZapnuto(e.target.checked)} disabled={ukladam} /> Zapnout přepravu DPD pro servis</label>
      <label className="ow-pole"><span>Číslo zákazníka DPD (DSW)</span><input className="ow-input" value={dsw} onChange={(e) => setDsw(e.target.value.replace(/\s/g, ""))} disabled={ukladam} /></label>
      <label className="ow-pole"><span>Klíč DPD API {dpd?.maKlic ? "– uložen, vyplňte jen při výměně" : ""}</span>
        <input className="ow-input" type="password" autoComplete="off" value={klic} placeholder={dpd?.maKlic ? "••••••••" : "x-api-key z MojeDPD"} onChange={(e) => setKlic(e.target.value)} disabled={ukladam} /></label>
      <label className="ow-check"><input type="checkbox" checked={testovaci} onChange={(e) => setTestovaci(e.target.checked)} disabled={ukladam} /> Testovací prostředí DPD</label>
      <p className="ow-dim" style={{ margin: 0, fontSize: 12 }}>Adresy odesílatele a příjemce se berou z poboček servisu.</p>
      {dusledky.length > 0 && <ul className="ow-dusledky">{dusledky.map((d) => <li key={d}>{d}</li>)}</ul>}
      {chyba && <p className="ow-hlaska" data-ton="problem" role="alert">{chyba}</p>}
      <Hlaska h={hlaska} />
    </Dialog>
  );
}

