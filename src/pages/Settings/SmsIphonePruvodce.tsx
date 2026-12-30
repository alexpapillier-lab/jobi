import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Button, Field, Input } from "../../components/ui";
import { odkazParovani, zalozParovani, type StavBrany } from "../../lib/smsIphone";
import {
  coZkontrolovat, dalsiDotazMs, fazeZkousky, nactiKrok, nactiZkousku, platnyKod, posliZkousku, ulozKod, ulozKrok,
  type KrokPruvodce, type Zkouska,
} from "../../lib/smsIphoneZkouska";
import { qrDataUrl } from "../../../jobidocs/src/qr";
import { telefonCitelne } from "../../lib/smsPrehled";
import { casText, datumCasText } from "../../i18n/format";
import { tr, trD } from "../../i18n/preklad";

const KROKU = 5;
const text: CSSProperties = { fontSize: "var(--text-sm)", color: "var(--text)", lineHeight: 1.6 };
const tlumeny: CSSProperties = { ...text, color: "var(--muted)" };
const ramecek: CSSProperties = { padding: "var(--space-4)", borderRadius: "var(--radius-xs)", border: "1px solid var(--border)", background: "var(--panel-2)", display: "grid", gap: "var(--space-3)" };
const tlacitka: CSSProperties = { display: "flex", flexWrap: "wrap", gap: "var(--space-2)" };
const seznam: CSSProperties = { ...text, margin: 0, paddingLeft: 20, display: "grid", gap: 6 };
const hlaska = (e: unknown) => trD(e instanceof Error ? e.message : String(e));

function Krok({ krok, nadpis, children }: { krok: number; nadpis: string; children: ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null);
  const prvni = useRef(true);
  // Po přechodu na další krok začne čtečka i klávesnice u jeho nadpisu.
  useEffect(() => { if (prvni.current) prvni.current = false; else ref.current?.focus(); }, [krok]);
  return (
    <div style={ramecek} data-testid="sms-iphone-pruvodce" data-krok={krok}>
      <div>
        <div style={{ ...tlumeny, fontWeight: 700 }}>{tr("Krok {n} z {celkem}", { n: krok, celkem: KROKU })}</div>
        <div aria-hidden style={{ display: "flex", gap: 4, margin: "6px 0 var(--space-3)" }}>
          {Array.from({ length: KROKU }, (_, i) => <span key={i} style={{ flex: 1, height: 4, borderRadius: 2, background: i < krok ? "var(--accent)" : "var(--border)" }} />)}
        </div>
        <h3 ref={ref} tabIndex={-1} style={{ margin: 0, outline: "none", fontWeight: 800, fontSize: "var(--text-base)", color: "var(--text)" }}>{nadpis}</h3>
      </div>
      {children}
    </div>
  );
}

/** Stejné doporučení dává aplikace Jobi SMS a nápověda. */
export function DoporucenyProvoz() {
  return (
    <div data-testid="sms-iphone-provoz" style={text}>
      <strong>{tr("Doporučený provoz na pobočce:")}</strong>{" "}
      {tr("nechte aplikaci Jobi SMS otevřenou a telefon na nabíječce. V aplikaci na kartě Stav zapněte Provoz na pobočce: displej nezhasne a ukáže velkým písmem, jestli je vše v pořádku. Zamčený telefon musí jobi budit a SMS se tím může zdržet.")}
    </div>
  );
}

/** Zapojení iPhonu od přípravy po spárování. Rozpracované počká, i když člověk Nastavení zavře. */
export function PruvodceIphonem({ serviceId, branchId, stav, obnov, onParuje }: { serviceId: string; branchId: string | null; stav: StavBrany | null; obnov: () => Promise<void>; onParuje: (ano: boolean) => void }) {
  const [rozdelany] = useState(() => nactiKrok(serviceId, branchId, !!stav));
  const [krok, setKrok] = useState<KrokPruvodce>(rozdelany ?? 1);
  const [kod, setKod] = useState(() => platnyKod(serviceId, branchId));
  const [otevreno, setOtevreno] = useState(!!kod);
  const [cislo, setCislo] = useState(stav ? telefonCitelne(stav.cislo) : "");
  const [pracuji, setPracuji] = useState(false);
  const [chyba, setChyba] = useState<string | null>(null);

  const jdi = (k: KrokPruvodce) => { ulozKrok(serviceId, branchId, k); setChyba(null); setKrok(k); };
  const ceka = otevreno && krok === 4 && !!kod;
  useEffect(() => {
    if (!ceka) return;
    onParuje(true);
    return () => onParuje(false);
  }, [ceka, onParuje]);
  useEffect(() => {
    if (!kod) return;
    // Uspaný počítač časovač zdrží, proto se hlídá skutečný čas.
    const t = window.setInterval(() => { if (!platnyKod(serviceId, branchId)) setKod(null); }, 1000);
    return () => window.clearInterval(t);
  }, [kod, serviceId, branchId]);

  const vytvorKod = async () => {
    setPracuji(true);
    setChyba(null);
    try {
      ulozKod(serviceId, branchId, await zalozParovani(serviceId, cislo, branchId));
      setKod(platnyKod(serviceId, branchId));
      jdi(4);
      void obnov();
    } catch (e) {
      setChyba(hlaska(e));
    } finally {
      setPracuji(false);
    }
  };

  if (!otevreno) {
    return (
      <div style={{ display: "grid", gap: "var(--space-3)" }}>
        {!rozdelany && <div style={text}>{tr("Průvodce vás provede zapojením krok za krokem a na konci pošle zkušební SMS. Kdykoli můžete skončit a vrátit se.")}</div>}
        <div><Button variant="primary" onClick={() => { setOtevreno(true); jdi(krok); }}>{rozdelany ? tr("Pokračovat v zapojení (krok {n} z {celkem})", { n: krok, celkem: KROKU }) : tr("Zapojit iPhone")}</Button></div>
      </div>
    );
  }

  if (krok === 1) {
    return (
      <Krok krok={1} nadpis={tr("Co budete potřebovat")}>
        <ul style={seznam}>
          <li>{tr("Samostatný iPhone jen pro SMS, se systémem iOS 26.1 nebo novějším. Verzi najdete v Nastavení → Obecné → Informace. Aplikace Jobi SMS v něm nahradí Zprávy, proto nepoužívejte svůj osobní telefon.")}</li>
          <li>{tr("SIM kartu nebo eSIM s číslem, ze kterého chcete zákazníkům psát. SMS platíte podle jejího tarifu.")}</li>
          <li>{tr("Český účet Apple přihlášený v tom iPhonu a pobyt v Evropské unii. Bez toho iPhone Jobi SMS jako aplikaci pro zprávy nenabídne.")}</li>
          <li>{tr("Nabíječku a Wi-Fi. Telefon bude v servisu ležet na nabíječce s otevřenou aplikací Jobi SMS.")}</li>
        </ul>
        <div style={tlacitka}><Button variant="primary" onClick={() => jdi(2)}>{tr("Všechno mám")}</Button></div>
      </Krok>
    );
  }
  if (krok === 2) {
    return (
      <Krok krok={2} nadpis={tr("Nainstalujte aplikaci Jobi SMS")}>
        <div style={text}>{tr("Aplikace je ve zkušebním provozu a instaluje se na pozvánku přes TestFlight, což je aplikace Applu pro zkušební verze.")}</div>
        <ol style={seznam}>
          <li>{tr("Napište podpoře jobi o pozvánku. Uveďte e-mail účtu Apple, který je v iPhonu přihlášený.")}</li>
          <li>{tr("Nainstalujte si do iPhonu aplikaci TestFlight.")}</li>
          <li>{tr("Otevřete pozvánku v iPhonu a v TestFlightu klepněte na Přijmout a Instalovat.")}</li>
          <li>{tr("Spusťte Jobi SMS a projděte v ní přípravu telefonu. Až se zeptá na QR kód, pokračujte tady.")}</li>
        </ol>
        <div style={tlumeny}>{tr("Zkušební verze platí 90 dní, potom nejde otevřít. V TestFlightu nechte zapnuté automatické aktualizace. Jobi vás na konec platnosti upozorní 14 dní předem.")}</div>
        <div style={tlacitka}>
          <Button variant="primary" onClick={() => jdi(3)}>{tr("Aplikace je nainstalovaná")}</Button>
          <Button variant="ghost" onClick={() => jdi(1)}>{tr("Zpět")}</Button>
        </div>
      </Krok>
    );
  }
  if (krok === 3) {
    return (
      <Krok krok={3} nadpis={tr("Jaké číslo má SIM karta")}>
        <form onSubmit={(e) => { e.preventDefault(); void vytvorKod(); }} style={{ display: "grid", gap: "var(--space-3)", maxWidth: 420 }}>
          <Field label={tr("Číslo SIM karty v iPhonu")} hint={tr("Z tohohle čísla budou zákazníkům chodit SMS. Pokud si nejste jistí, prozvoňte se z něj.")} error={chyba}>
            {({ id, describedBy, invalid }) => (
              <Input id={id} aria-describedby={describedBy} invalid={invalid} type="tel" value={cislo} placeholder="+420 601 000 000" onChange={(e) => { setCislo(e.target.value); setChyba(null); }} />
            )}
          </Field>
          <div style={tlacitka}>
            <Button type="submit" variant="primary" disabled={pracuji || cislo.replace(/\D/g, "").length < 9}>{tr("Zobrazit QR kód")}</Button>
            <Button variant="ghost" onClick={() => jdi(2)}>{tr("Zpět")}</Button>
          </div>
        </form>
      </Krok>
    );
  }
  return (
    <Krok krok={4} nadpis={tr("Spárujte telefon")}>
      {kod ? (
        <div data-testid="sms-iphone-kod" style={{ display: "grid", gap: "var(--space-3)" }}>
          <div style={text}>{tr("V aplikaci Jobi SMS v iPhonu klepněte na Naskenovat QR kód a namiřte fotoaparát sem.")}</div>
          {/* Bílý okraj patří ke kódu – bez něj ho foťák v tmavém vzhledu nepřečte. */}
          <img src={qrDataUrl(odkazParovani(kod.kod), 200)} alt={tr("QR kód pro spárování telefonu")} style={{ display: "block", width: 200, height: 200, padding: 16, background: "#fff", borderRadius: "var(--radius-xs)", border: "1px solid var(--border)", imageRendering: "pixelated" }} />
          <div style={tlumeny}>
            {tr("Nejde naskenovat? Opište kód:")} <strong style={{ color: "var(--text)", letterSpacing: 1, whiteSpace: "nowrap" }}>{kod.kod}</strong>
          </div>
          <div role="status" style={text}><strong>{tr("Čekáme na telefon…")}</strong> {tr("Kód platí do {cas}. Jakmile ho telefon načte, průvodce sám pokračuje.", { cas: casText(new Date(kod.do)) })}</div>
        </div>
      ) : (
        <div role="status" style={text}>{tr("QR kód pro číslo {cislo} už neplatí. Vytvořte nový, ostatní zůstává.", { cislo: telefonCitelne(cislo) })}</div>
      )}
      {chyba && <div role="alert" style={{ ...text, color: "var(--danger-text)" }}>{chyba}</div>}
      <div style={tlacitka}>
        {!kod && <Button variant="primary" disabled={pracuji} onClick={() => void vytvorKod()}>{tr("Vytvořit nový QR kód")}</Button>}
        <Button variant="ghost" onClick={() => { ulozKod(serviceId, branchId, null); setKod(null); jdi(3); }}>{tr("Změnit číslo")}</Button>
      </div>
    </Krok>
  );
}

function Prubeh({ z }: { z: Zkouska }) {
  const f = fazeZkousky(z);
  const hotovo = f === "odpoved" ? 3 : f === "odeslano" ? 2 : 0;
  const radky = [
    f === "ceka" ? tr("Čeká na telefon…")
      : f === "posila" ? tr("Telefon zprávu odesílá…")
      // Telefon výsledek nenahlásil: tvrdit, že neodešla, by nebyla pravda.
      : f === "chyba" ? (z.chyba_kod === "iphone_nejiste" ? tr("Nevíme, jestli zpráva odešla") : tr("Zpráva neodešla"))
      : tr("Telefon si zprávu vyzvedl"),
    // Po neúspěchu se další kroky neukazují, zbytek má smysl až s novou zprávou.
    ...(f === "chyba" ? [] : [
      hotovo >= 2 ? tr("Odesláno na {cislo}", { cislo: telefonCitelne(z.telefon) }) : tr("Odeslání na {cislo}", { cislo: telefonCitelne(z.telefon) }),
      f === "odpoved" ? tr("Odpověď dorazila") : f === "odeslano" ? tr("Čekáme na vaši odpověď…") : tr("Vaše odpověď"),
    ]),
  ];
  return (
    <ol aria-live="polite" data-testid="sms-iphone-zkouska" data-faze={f} style={{ ...text, listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 6 }}>
      {radky.map((r, i) => {
        const chyba = f === "chyba" && i === 0;
        const ted = i === hotovo && !chyba;
        return (
          <li key={i} style={{ display: "flex", gap: 8, color: chyba ? "var(--danger-text)" : i < hotovo || ted ? "var(--text)" : "var(--muted)", fontWeight: ted || chyba ? 700 : 400 }}>
            <span aria-hidden style={{ width: 18, textAlign: "center", color: i < hotovo ? "var(--success)" : undefined }}>{chyba ? "✕" : i < hotovo ? "✓" : ted ? "●" : "○"}</span>
            {r}
          </li>
        );
      })}
    </ol>
  );
}

/** Poslední krok: ověří, že telefon opravdu posílá i přijímá. */
export function ZkusebniSms({ serviceId, branchId, stav, onParuje }: { serviceId: string; branchId: string | null; stav: StavBrany; onParuje: (ano: boolean) => void }) {
  /** undefined = ještě se nenačetlo. */
  const [zkouska, setZkouska] = useState<Zkouska | null | undefined>(undefined);
  const [znovu, setZnovu] = useState(false);
  const [mobil, setMobil] = useState("");
  const [souhlas, setSouhlas] = useState(false);
  const [pracuji, setPracuji] = useState(false);
  const [chyba, setChyba] = useState<string | null>(null);

  // Spárováno: rozpracovaný průvodce už není potřeba.
  useEffect(() => { ulozKrok(serviceId, branchId, null); ulozKod(serviceId, branchId, null); }, [serviceId, branchId]);
  const nacti = useCallback(async () => {
    try { setZkouska(await nactiZkousku(serviceId, branchId)); } catch { /* výpadek: nechá se poslední známý stav, zkusí se znovu */ }
  }, [serviceId, branchId]);
  useEffect(() => { void nacti(); }, [nacti]);
  const interval = zkouska === undefined ? 15_000 : dalsiDotazMs(zkouska);
  useEffect(() => {
    if (!interval) return;
    const t = window.setInterval(() => { if (!document.hidden) void nacti(); }, interval);
    return () => window.clearInterval(t);
  }, [interval, nacti]);
  // Dokud zkouška běží (nebo se telefon po spárování teprve hlásí), ptá se častěji i na stav telefonu.
  const sleduj = interval === 3000 || (zkouska === null && !(stav.online && stav.pripraveno));
  useEffect(() => {
    if (!sleduj) return;
    onParuje(true);
    return () => onParuje(false);
  }, [sleduj, onParuje]);

  const posli = async () => {
    setPracuji(true);
    setChyba(null);
    try {
      await posliZkousku(serviceId, branchId, mobil, souhlas);
      setZnovu(false);
      await nacti();
    } catch (e) {
      setChyba(hlaska(e));
    } finally {
      setPracuji(false);
    }
  };

  if (zkouska === undefined) return null;
  const faze = zkouska ? fazeZkousky(zkouska) : null;
  if (zkouska && faze === "odpoved" && !znovu) {
    return (
      <div data-testid="sms-iphone-hotovo" style={{ display: "grid", gap: "var(--space-2)" }}>
        <div role="status" style={text}>
          <strong style={{ color: "var(--success-text)" }}>✓ {tr("Vyzkoušeno: telefon SMS posílá i přijímá.")}</strong>{" "}
          {tr("Naposledy {kdy}. Zkušební zprávu i odpověď najdete v SMS chatech.", { kdy: datumCasText(new Date(zkouska.kdy), { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" }) })}
        </div>
        <div><Button variant="ghost" onClick={() => setZnovu(true)}>{tr("Poslat další zkušební SMS")}</Button></div>
      </div>
    );
  }
  if (zkouska && !znovu) {
    const rady = coZkontrolovat(zkouska, stav);
    return (
      <Krok krok={5} nadpis={tr("Zkušební SMS")}>
        <Prubeh z={zkouska} />
        {faze === "odeslano" && <div style={text}>{tr("Přišla vám na mobil? Odpovězte na ni teď slovem ANO. Tím ověříte, že do jobi chodí i odpovědi zákazníků.")}</div>}
        {rady.length > 0 && (
          <div data-testid="sms-iphone-rady">
            <div style={{ ...text, fontWeight: 700, marginBottom: 6 }}>{tr("Co zkontrolovat")}</div>
            <ul style={seznam}>{rady.map((r) => <li key={r}>{trD(r)}</li>)}</ul>
          </div>
        )}
        {(faze === "chyba" || rady.length > 0) && <div style={tlacitka}><Button variant={faze === "chyba" ? "primary" : "ghost"} onClick={() => { setMobil(telefonCitelne(zkouska.telefon)); setZnovu(true); }}>{tr("Poslat zkušební SMS znovu")}</Button></div>}
      </Krok>
    );
  }
  const pripraven = stav.online && stav.pripraveno;
  return (
    <Krok krok={5} nadpis={tr("Zkušební SMS")}>
      <div style={text}>{tr("Telefon je spárovaný. Ještě ověřte, že opravdu posílá i přijímá: pošleme krátkou zprávu na váš mobil.")}</div>
      <form onSubmit={(e) => { e.preventDefault(); void posli(); }} style={{ display: "grid", gap: "var(--space-3)", maxWidth: 420 }}>
        <Field label={tr("Váš vlastní mobil")} hint={tr("Jiný telefon než ten, který zapojujete. Za den jde poslat nejvýš 5 zkušebních SMS.")} error={chyba}>
          {({ id, describedBy, invalid }) => (
            <Input id={id} aria-describedby={describedBy} invalid={invalid} type="tel" value={mobil} placeholder="+420 601 000 000" onChange={(e) => { setMobil(e.target.value); setChyba(null); }} />
          )}
        </Field>
        <label style={{ ...text, display: "flex", gap: 8, alignItems: "flex-start" }}>
          <input type="checkbox" checked={souhlas} onChange={(e) => setSouhlas(e.target.checked)} style={{ marginTop: 4 }} />
          {tr("Je to můj mobil a souhlasím, aby na něj servis posílal SMS.")}
        </label>
        {!pripraven && <div role="status" style={{ ...text, color: "var(--danger-text)" }}>{tr("Nejdřív musí být telefon připravený, viz jeho stav výše.")}</div>}
        <div style={tlacitka}>
          <Button type="submit" variant="primary" disabled={pracuji || !souhlas || !pripraven || mobil.replace(/\D/g, "").length < 9}>{tr("Poslat zkušební SMS")}</Button>
          {zkouska && <Button variant="ghost" onClick={() => { setZnovu(false); setChyba(null); }}>{tr("Zpět")}</Button>}
        </div>
      </form>
    </Krok>
  );
}
