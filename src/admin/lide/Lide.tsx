/**
 * Lidé a pravomoci (jen vlastník): kdo má do adminu přístup, co smí, pozvání,
 * okamžité odebrání a záznam všeho, co se s přístupy stalo.
 * Skrytí obrazovky není ochrana – každou akci znovu ověřuje databáze.
 */
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { showToast } from "../../components/Toast";
import { datum, predCasem } from "../format";
import { Prazdno, Skelet, Stav } from "../ui";
import type { SouhrnServisu } from "../prehled";
import { NenasazenoError, nactiLidi, nactiZaznam, nastavCloveka, odeberCloveka, pozviCloveka, pozviZnovu, type Clovek, type VysledekPozvani, type Zaznam } from "./api";
import { NAZEV_SABLONY, POPIS_PRAVOMOCI, PRAVOMOCI, SABLONY, normalizujPravomoci, prepniPravomoc, sablonaPodle, type Pravomoc, type Sablona } from "./pravomoci";
import { popisZaznamu } from "./zaznam";

const NAZEV_STAVU: Record<Clovek["stav"], { text: string; ton: "ok" | "pozor" | "klid" }> = {
  aktivni: { text: "Má přístup", ton: "ok" },
  pozvan: { text: "Čeká na přijetí", ton: "pozor" },
  vyprsela: { text: "Pozvánka vypršela", ton: "pozor" },
  odebran: { text: "Odebrán", ton: "klid" },
};
const text = (e: unknown) => (e instanceof Error ? e.message : "Nepodařilo se. Zkuste to znovu.");

export function Lide({ souhrny, vlastnikEmail }: { souhrny: readonly SouhrnServisu[]; vlastnikEmail: string | null }) {
  const [lide, setLide] = useState<Clovek[] | null>(null);
  const [zaznam, setZaznam] = useState<Zaznam[] | null>(null);
  const [chyba, setChyba] = useState<{ text: string; nenasazeno: boolean } | null>(null);
  const [pozvani, setPozvani] = useState(false);
  const [vysledek, setVysledek] = useState<VysledekPozvani | null>(null);
  const [upravuji, setUpravuji] = useState<string | null>(null);
  const [odebrani, setOdebrani] = useState<boolean>(false);

  const nacti = useCallback(async () => {
    try {
      const [l, z] = await Promise.all([nactiLidi(), nactiZaznam().catch(() => [] as Zaznam[])]);
      setLide(l); setZaznam(z); setChyba(null);
    } catch (e) { setChyba({ text: text(e), nenasazeno: e instanceof NenasazenoError }); }
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- stav se nastaví až po načtení
  useEffect(() => { void nacti(); }, [nacti]);

  const nazevServisu = useMemo(() => { const m = new Map(souhrny.map((s) => [s.id, s.nazev])); return (id: string) => m.get(id); }, [souhrny]);
  const soucasni = (lide ?? []).filter((l) => l.stav !== "odebran");
  const odebrani_ = (lide ?? []).filter((l) => l.stav === "odebran");

  if (chyba) {
    return (
      <>
        <div className="ow-head"><div><h1>Lidé a pravomoci</h1></div></div>
        <div className="ow-box">
          <Prazdno nadpis={chyba.nenasazeno ? "Ještě není zapnuto" : "Nepodařilo se načíst"}>
            {chyba.nenasazeno ? "Pozvání dalších lidí bude fungovat po nasazení serverové části. Do té doby má do adminu přístup jen vlastník." : chyba.text}
            <div style={{ marginTop: 12 }}><button type="button" className="ow-btn" onClick={() => void nacti()}>Zkusit znovu</button></div>
          </Prazdno>
        </div>
      </>
    );
  }

  return (
    <>
      <div className="ow-head">
        <div>
          <h1>Lidé a pravomoci</h1>
          <p>Kdo se dostane do adminu a co v něm smí. Změny platí okamžitě.</p>
        </div>
        <div className="ow-head-akce">
          {!pozvani && <button type="button" className="ow-btn" data-hlavni onClick={() => { setPozvani(true); setVysledek(null); }}>Pozvat člověka</button>}
        </div>
      </div>

      {vysledek && <PoPozvani v={vysledek} onZavrit={() => setVysledek(null)} />}
      {pozvani && <Pozvani onZavrit={() => setPozvani(false)} onHotovo={(v) => { setPozvani(false); setVysledek(v); void nacti(); }} />}

      <div className="ow-box al-lide">
        <div className="al-clovek" data-vlastnik>
          <div className="al-kdo">
            <b>{vlastnikEmail ?? "Vy"} <span className="ow-stitek al-stitek-vlastnik">Vlastník</span></b>
            <small>Smí všechno. Jako jediný zve lidi, mění pravomoci a čte záznam.</small>
          </div>
        </div>
        {lide === null ? [0, 1].map((i) => <div className="al-clovek" key={i}><div className="al-kdo"><Skelet sirka={180 + i * 40} /><Skelet sirka={260} /></div></div>)
          : soucasni.length === 0 ? <Prazdno nadpis="Zatím jste tu sami">Tlačítkem „Pozvat člověka“ přidáte třeba obchodníka a vyberete, co uvidí.</Prazdno>
          : soucasni.map((c) => (
            <RadekCloveka key={c.id} c={c} otevreny={upravuji === c.id} onPrepni={() => setUpravuji(upravuji === c.id ? null : c.id)}
              onZmena={() => { setUpravuji(null); void nacti(); }} onZnovu={(v) => { setVysledek(v); void nacti(); }} />
          ))}
      </div>

      {odebrani_.length > 0 && (
        <>
          <div className="ow-sec"><h2>Odebraní</h2><span>{odebrani_.length}</span>
            <button type="button" className="ow-odkaz al-odkaz" onClick={() => setOdebrani((o) => !o)}>{odebrani ? "Skrýt" : "Zobrazit"}</button>
          </div>
          {odebrani && (
            <div className="ow-box al-lide">
              {odebrani_.map((c) => (
                <div className="al-clovek" key={c.id} data-odebran>
                  <div className="al-kdo"><b>{c.jmeno ?? c.email}</b><small>{c.jmeno ? `${c.email} · ` : ""}přístup odebrán {c.odebranoAt ? datum(c.odebranoAt) : ""}. Znovu jen novým pozváním.</small></div>
                  <Stav ton="klid">Odebrán</Stav>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      <Cloudflare />

      <div className="ow-sec"><h2>Záznam</h2><span>pozvání, změny pravomocí, odebrání a citlivé akce pozvaných</span></div>
      <div className="ow-box">
        {zaznam === null ? <div className="ow-row"><Skelet sirka={300} /></div>
          : zaznam.length === 0 ? <Prazdno nadpis="Zatím prázdný">Jakmile někoho pozvete, objeví se to tady. Záznam nejde upravit ani smazat.</Prazdno>
          : zaznam.map((z) => (
            <div className="ow-row al-zaznam" key={z.id}>
              <span className="al-zaznam-kdy" title={new Date(z.at).toLocaleString("cs-CZ")}>{predCasem(z.at)}</span>
              <span className="ow-row-text" data-zalom><b>{popisZaznamu(z, nazevServisu)}</b><small>{z.kdoEmail ?? "neznámý účet"}{z.duvod ? ` · důvod: ${z.duvod}` : ""}</small></span>
            </div>
          ))}
      </div>
      <p className="ow-poznamka ow-dim">Záznam čte jen vlastník. Nikdo ho nemůže upravit ani smazat – ani vlastník.</p>
    </>
  );
}

function Zaskrtavani({ vyber, onZmena, zakazano }: { vyber: readonly Pravomoc[]; onZmena: (p: Pravomoc[]) => void; zakazano?: boolean }) {
  return (
    <div className="al-pravomoci">
      {PRAVOMOCI.map((p) => {
        const d = POPIS_PRAVOMOCI[p];
        return (
          <label key={p} className="al-pravomoc" data-vzdy={d.vzdy ? "" : undefined}>
            <input type="checkbox" checked={vyber.includes(p)} disabled={zakazano || d.vzdy} onChange={() => onZmena(prepniPravomoc(vyber, p))} />
            <span><b>{d.nazev}{d.citliva && <i className="al-citlive">citlivé</i>}</b><small>{d.vzdy ? `${d.popis} Základ – má ji každý pozvaný.` : d.popis}</small></span>
          </label>
        );
      })}
      <div className="al-pravomoc" data-pripravujeme>
        <input type="checkbox" disabled aria-label="Vstoupit do servisu jako podpora (připravujeme)" />
        <span><b>Vstoupit do servisu jako podpora<i className="al-citlive" data-klid>připravujeme</i></b><small>Otevřít aplikaci servisu a vidět jeho zakázky. Zatím to smí jen vlastník.</small></span>
      </div>
    </div>
  );
}

function Sablony({ vyber, onVyber }: { vyber: readonly Pravomoc[]; onVyber: (p: Pravomoc[]) => void }) {
  const aktivni = sablonaPodle(vyber);
  return (
    <div className="al-sablony" role="group" aria-label="Šablona pravomocí">
      {(Object.keys(SABLONY) as (keyof typeof SABLONY)[]).map((id) => (
        <button key={id} type="button" className="al-sablona" aria-pressed={aktivni === id} onClick={() => onVyber(normalizujPravomoci(SABLONY[id].pravomoci))}>
          <b>{SABLONY[id].nazev}</b><small>{SABLONY[id].popis}</small>
        </button>
      ))}
      <div className="al-sablona" data-pasivni aria-current={aktivni === "vlastni" ? "true" : undefined}><b>Vlastní výběr</b><small>Zaškrtněte níže, co potřebujete.</small></div>
    </div>
  );
}

function Pozvani({ onZavrit, onHotovo }: { onZavrit: () => void; onHotovo: (v: VysledekPozvani) => void }) {
  const [email, setEmail] = useState("");
  const [jmeno, setJmeno] = useState("");
  const [vyber, setVyber] = useState<Pravomoc[]>(() => normalizujPravomoci(SABLONY.obchodnik.pravomoci));
  const [odesilam, setOdesilam] = useState(false);
  const [chyba, setChyba] = useState<string | null>(null);

  const odesli = async (e: FormEvent) => {
    e.preventDefault();
    if (odesilam) return;
    setOdesilam(true); setChyba(null);
    try { onHotovo(await pozviCloveka({ email, jmeno, pravomoci: vyber, sablona: sablonaPodle(vyber) })); }
    catch (err) { setChyba(text(err)); setOdesilam(false); }
  };

  return (
    <form className="ow-box al-pozvani" onSubmit={odesli}>
      <div className="ow-box-hlava">Pozvat člověka <span>Dostane e-mail s odkazem, který platí 7 dní.</span></div>
      <div className="al-pozvani-telo">
        <div className="ow-pole-radek">
          <label className="ow-pole"><span>E-mail</span><input className="ow-input" type="email" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} placeholder="jmeno@firma.cz" autoComplete="off" /></label>
          <label className="ow-pole"><span>Jméno (nepovinné)</span><input className="ow-input" value={jmeno} onChange={(e) => setJmeno(e.target.value)} maxLength={80} placeholder="Jak mu říkáte" autoComplete="off" /></label>
        </div>
        <div className="ow-pole"><span>Začít ze šablony</span><Sablony vyber={vyber} onVyber={setVyber} /></div>
        <div className="ow-pole"><span>Co bude smět</span><Zaskrtavani vyber={vyber} onZmena={setVyber} zakazano={odesilam} /></div>
        <p className="ow-hlaska">Pozvánku přijme jen ten, kdo se přihlásí účtem jobi se stejným e-mailem a opíše ověřovací kód, který mu při přijetí pošleme na tu samou adresu. Přeposlaný odkaz nikomu jinému nepomůže. Do správy se pak dostane jen se zapnutým dvoufázovým ověřením. Vše ostatní (peníze firmy, provoz, nastavení, lidé) zůstává jen vám.</p>
        {chyba && <p className="ow-hlaska" data-ton="problem" role="alert">{chyba}</p>}
      </div>
      <div className="al-pozvani-pata">
        <button type="button" className="ow-btn" onClick={onZavrit} disabled={odesilam}>Zrušit</button>
        <button type="submit" className="ow-btn" data-hlavni disabled={odesilam || !email.trim()}>{odesilam ? "Odesílám…" : "Poslat pozvánku"}</button>
      </div>
    </form>
  );
}

function PoPozvani({ v, onZavrit }: { v: VysledekPozvani; onZavrit: () => void }) {
  return (
    <div className="ow-box al-vysledek" role="status">
      <div className="al-vysledek-telo">
        <b>{v.odeslano ? `Pozvánka odešla na ${v.email}` : `Pozvánka je založená, ale e-mail na ${v.email} neodešel`}</b>
        {!v.odeslano && <p className="ow-hlaska" data-ton="pozor">{v.duvod ?? "E-mail se nepodařilo odeslat."} U člověka v seznamu zkuste „Poslat znovu“.</p>}
        <p><b>Ještě jeden krok u vás:</b> přidejte <span className="al-email">{v.email}</span> do Cloudflare Access (postup je níže). Bez toho se mu stránka adminu vůbec neotevře.</p>
      </div>
      <button type="button" className="ow-btn" data-tichy onClick={onZavrit}>Rozumím</button>
    </div>
  );
}

function RadekCloveka({ c, otevreny, onPrepni, onZmena, onZnovu }: { c: Clovek; otevreny: boolean; onPrepni: () => void; onZmena: () => void; onZnovu: (v: VysledekPozvani) => void }) {
  const [vyber, setVyber] = useState<Pravomoc[]>(c.pravomoci);
  const [jmeno, setJmeno] = useState(c.jmeno ?? "");
  const [pracuji, setPracuji] = useState<string | null>(null);
  const [odebrat, setOdebrat] = useState(false);
  const [duvod, setDuvod] = useState("");
  const [chyba, setChyba] = useState<string | null>(null);
  const stav = NAZEV_STAVU[c.stav];
  const zmeneno = vyber.join() !== c.pravomoci.join() || jmeno.trim() !== (c.jmeno ?? "");
  const sablona: Sablona = sablonaPodle(c.pravomoci);

  const proved = async (co: string, f: () => Promise<void>) => {
    if (pracuji) return;
    setPracuji(co); setChyba(null);
    try { await f(); } catch (e) { setChyba(text(e)); } finally { setPracuji(null); }
  };

  return (
    <div className="al-clovek" data-otevreny={otevreny ? "" : undefined}>
      <button type="button" className="al-kdo al-kdo-btn" aria-expanded={otevreny} onClick={onPrepni}>
        <b>{c.jmeno ?? c.email} <span className="ow-stitek">{NAZEV_SABLONY[sablona]}</span></b>
        <small>
          {c.jmeno ? `${c.email} · ` : ""}
          {c.stav === "aktivni" ? (c.naposledyAt ? `naposledy v adminu ${predCasem(c.naposledyAt)}` : "v adminu zatím nebyl(a)")
            : c.stav === "vyprsela" ? "pozvánka vypršela – pošlete novou"
            : `pozvánka platí do ${c.pozvankaDo ? datum(c.pozvankaDo) : "?"}${c.emailStav === "chyba" ? " · e-mail neodešel" : ""}`}
        </small>
        <span className="al-souhrn">{c.pravomoci.map((p) => <i key={p} data-citliva={POPIS_PRAVOMOCI[p].citliva ? "" : undefined}>{POPIS_PRAVOMOCI[p].nazev.replace(/ \(.*\)$/, "")}</i>)}</span>
      </button>
      <Stav ton={stav.ton}>{stav.text}</Stav>
      <button type="button" className="ow-btn" data-maly onClick={onPrepni}>{otevreny ? "Zavřít" : "Upravit"}</button>
      {otevreny && (
        <div className="al-uprava">
          <label className="ow-pole" style={{ maxWidth: 320 }}><span>Jméno</span><input className="ow-input" value={jmeno} onChange={(e) => setJmeno(e.target.value)} maxLength={80} /></label>
          <div className="ow-pole"><span>Šablona</span><Sablony vyber={vyber} onVyber={setVyber} /></div>
          <div className="ow-pole"><span>Co smí</span><Zaskrtavani vyber={vyber} onZmena={setVyber} zakazano={!!pracuji} /></div>
          {chyba && <p className="ow-hlaska" data-ton="problem" role="alert">{chyba}</p>}
          {odebrat ? (
            <div className="al-odebrat">
              <b>{c.stav === "aktivni" ? `Odebrat přístup: ${c.email}?` : `Zrušit pozvánku: ${c.email}?`}</b>
              <small>Platí okamžitě. Vrátit jde jen novým pozváním. Nezapomeňte e-mail smazat i v Cloudflare Access.</small>
              <input className="ow-input" value={duvod} onChange={(e) => setDuvod(e.target.value)} maxLength={300} placeholder="Důvod (nepovinné, uloží se do záznamu)" />
              <div className="al-akce">
                <button type="button" className="ow-btn" onClick={() => setOdebrat(false)} disabled={!!pracuji}>Ponechat</button>
                <button type="button" className="ow-btn al-btn-nebezpecne" disabled={!!pracuji}
                  onClick={() => void proved("odebrat", async () => { await odeberCloveka(c, duvod); showToast(c.stav === "aktivni" ? "Přístup odebrán." : "Pozvánka zrušena."); onZmena(); })}>
                  {pracuji === "odebrat" ? "Odebírám…" : c.stav === "aktivni" ? "Ano, odebrat přístup" : "Ano, zrušit pozvánku"}
                </button>
              </div>
            </div>
          ) : (
            <div className="al-akce">
              <button type="button" className="ow-btn" data-tichy onClick={() => setOdebrat(true)} disabled={!!pracuji}>{c.stav === "aktivni" ? "Odebrat přístup…" : "Zrušit pozvánku…"}</button>
              {c.stav !== "aktivni" && (
                <button type="button" className="ow-btn" disabled={!!pracuji}
                  onClick={() => void proved("znovu", async () => { const v = await pozviZnovu(c); showToast(v.odeslano ? "Pozvánka odeslána znovu." : "Pozvánka obnovena, ale e-mail neodešel.", v.odeslano ? "success" : "error"); onZnovu(v); })}>
                  {pracuji === "znovu" ? "Odesílám…" : "Poslat pozvánku znovu"}
                </button>
              )}
              <button type="button" className="ow-btn" data-hlavni disabled={!zmeneno || !!pracuji}
                onClick={() => void proved("ulozit", async () => { await nastavCloveka(c, vyber, jmeno, sablonaPodle(vyber)); showToast("Uloženo. Platí hned."); onZmena(); })}>
                {pracuji === "ulozit" ? "Ukládám…" : "Uložit změny"}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Krok mimo Jobi: stránku adminu chrání Cloudflare Access, kam se e-mail přidává ručně. */
export function Cloudflare() {
  return (
    <details className="ow-box al-cloudflare">
      <summary><b>Krok navíc při pozvání a odebrání: Cloudflare Access</b><small>Stránku adminu hlídá ještě jedna brána. Pozvaného do ní musíte přidat vy.</small></summary>
      <ol>
        <li>Otevřete <b>Cloudflare</b> → <b>Zero Trust</b> → <b>Access</b> → <b>Applications</b>.</li>
        <li>U aplikace adminu (adresa <span className="al-email">appjobi.com/servisadmin</span>) zvolte <b>Edit</b> → záložka <b>Policies</b> → otevřete pravidlo, které pouští vás.</li>
        <li>V části <b>Include</b> → <b>Emails</b> připište e-mail pozvaného a uložte.</li>
        <li>Při <b>odebrání</b> člověka jeho e-mail ze stejného místa smažte.</li>
      </ol>
      <p className="ow-dim">Proč dvakrát: Cloudflare rozhoduje, komu se stránka vůbec načte. Co kdo v adminu uvidí a smí, rozhoduje Jobi podle pravomocí výše – a to i kdyby se v Cloudflare na odebrání zapomnělo.</p>
    </details>
  );
}
