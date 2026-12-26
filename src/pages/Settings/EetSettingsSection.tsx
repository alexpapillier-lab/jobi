import { zeptejSe } from "../../lib/potvrzeni";
import { srozumitelnaChyba } from "../../lib/srozumitelnaChyba";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Button, Card, Input, Pill, Segmented, SettingRow, SettingRows } from "../../components/ui";
import { showToast } from "../../components/Toast";
import { useBranches } from "../../context/BranchContext";
import { jenCislice } from "../../lib/branches";
import { useFirmy } from "../../lib/firmy";
import { safeLoadCompanyData } from "../../lib/companyData";
import {
  ChybaEet,
  coChybi,
  eicProZobrazeni,
  krokyEet,
  pripravenoNaOstry,
  TEXT_PRIPRAVENO,
  TEXT_ODESILANI_NEPOVOLENO,
  VYCHOZI_DEN_OSTRE,
  casZapnuti,
  nactiOstreOdesilaniEet,
  naplanovanaOstra,
  ostraPrekazka,
  pulnocPraha,
  zapnoutOstrouEet,
  zrusitPlanOstreEet,
  nactiZkusebniPlatbyEet,
  dniDoKonceCertifikatu,
  jednotkaVypadaPlatne,
  nactiNastaveniEet,
  nahratCertifikatEet,
  nastaveniFirmy,
  smazatCertifikatEet,
  testovaciCertifikat,
  ulozJednotkuEet,
  ulozNastaveniEet,
  type EetJednotka,
  type EetNastaveni,
  type EetRezim,
  samostatnyPoplatnik,
} from "../../lib/eet";

function CardHeader({ title, description }: { title: ReactNode; description?: ReactNode }) {
  return (
    <div style={{ marginBottom: "var(--space-3)" }}>
      <div style={{ fontWeight: 900, fontSize: "var(--text-base)", color: "var(--text)" }}>{title}</div>
      {description ? <div style={{ fontSize: "var(--text-sm)", color: "var(--muted)", marginTop: 2, lineHeight: 1.5 }}>{description}</div> : null}
    </div>
  );
}

const REZIMY: Array<{ value: EetRezim; label: string }> = [
  { value: "vypnuto", label: "Neeviduje" },
  { value: "jobi", label: "Eviduje Jobi" },
  { value: "externi", label: "Jiný systém" },
];

const datum = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("cs-CZ") : "—");

/** Poplatník EET: firma (null = hlavní), nebo pobočka s vlastním IČO, které nikdo jiný v servisu nemá. */
type FirmaEet = { firmaId: string | null; branchId: string | null; nazev: string; dic: string };

const klicFirmy = (f: Pick<FirmaEet, "firmaId" | "branchId">) => (f.branchId ? `p-${f.branchId}` : f.firmaId ?? "hlavni");
const OK = "var(--success-text, #15803d)";
const CHYBI = "var(--danger-text, var(--danger))";

/**
 * Nastavení → Doplňkové služby → EET.
 *
 * Jedna karta na poplatníka (IČO): kdo tržby eviduje, nahoře pokladní
 * certifikát a EIČ (doplní se z certifikátu), pod tím čísla provozoven po
 * pobočkách. Nahoře přehled, co komu chybí. Firmy, které neevidují, jsou
 * sbalené do jednoho řádku. Výchozí stav je „Neeviduje“.
 * Ostrou evidenci zapíná majitel nebo správce tlačítkem – hned, nebo od
 * zvoleného dne (výchozí 1. 1. 2027); připravenost ověřuje server.
 */
export function EetSettingsSection({ activeServiceId }: { activeServiceId: string }) {
  const { firmy } = useFirmy(activeServiceId);
  const { branches, isMulti } = useBranches();
  const [nastaveni, setNastaveni] = useState<EetNastaveni[]>([]);
  const [jednotky, setJednotky] = useState<EetJednotka[]>([]);
  const [zkousky, setZkousky] = useState<Map<string, number>>(new Map());
  const [nacteno, setNacteno] = useState(false);
  const [rozbalene, setRozbalene] = useState<ReadonlySet<string>>(new Set());
  /** Je v Jobi povolené odesílání do ostré EET (null = nezjištěno). */
  const [odesilani, setOdesilani] = useState<boolean | null>(null);
  /** Otevřené potvrzení zapnutí: koho se týká. */
  const [zapinam, setZapinam] = useState<Array<{ id: string; nazev: string }> | null>(null);
  useEffect(() => {
    let zruseno = false;
    void nactiOstreOdesilaniEet(activeServiceId).then((v) => { if (!zruseno) setOdesilani(v); });
    return () => { zruseno = true; };
  }, [activeServiceId]);

  const nacti = useCallback(async () => {
    try {
      const r = await nactiNastaveniEet(activeServiceId);
      setNastaveni(r.nastaveni);
      setJednotky(r.jednotky);
      setZkousky(await nactiZkusebniPlatbyEet(r.nastaveni.filter((n) => n.rezim === "jobi").map((n) => n.id)));
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Nastavení EET se nepodařilo načíst.", "error");
    } finally {
      setNacteno(true);
    }
  }, [activeServiceId]);
  useEffect(() => { void nacti(); }, [nacti]);

  const hlavni = safeLoadCompanyData();
  // Jedna karta na IČO: pobočka se stejným IČO jako hlavní firma nebo firma
  // servisu eviduje pod její kartou (jen má vlastní číslo provozovny).
  const icaFirem = firmy.map((f) => f.ico);
  const pobockySIco = branches.filter((b) => samostatnyPoplatnik(b.ico, hlavni.ico, icaFirem));
  // Archivovaná firma kartu nemá – kromě té, pod kterou se dál eviduje: má
  // zapnuté nastavení, nebo pod ni podle IČO patří pobočka (a žádná jiná firma to IČO nemá).
  const archivovanaEviduje = (f: (typeof firmy)[number]) =>
    (nastaveniFirmy(nastaveni, f.id)?.rezim ?? "vypnuto") !== "vypnuto"
    || (jenCislice(f.ico) !== ""
      && branches.some((b) => jenCislice(b.ico) === jenCislice(f.ico))
      && !firmy.some((g) => !g.archivovana && jenCislice(g.ico) === jenCislice(f.ico)));
  const seznam: FirmaEet[] = [
    { firmaId: null, branchId: null, nazev: hlavni.name || "Hlavní firma", dic: hlavni.dic },
    ...firmy.filter((f) => !f.archivovana || archivovanaEviduje(f)).map((f) => ({ firmaId: f.id, branchId: null, nazev: f.archivovana ? `${f.nazev} (archivovaná firma)` : f.nazev, dic: f.dic })),
    ...pobockySIco.map((b) => ({ firmaId: null, branchId: b.id, nazev: `${b.companyName.trim() || b.name} (pobočka ${b.name}, IČO ${b.ico.trim()})`, dic: b.dic })),
  ];
  // Samostatná pobočka eviduje pod sebou; firmám zbývají pobočky bez IČO a pobočky se shodným IČO.
  const pobockyFirem = isMulti ? branches.filter((b) => !samostatnyPoplatnik(b.ico, hlavni.ico, icaFirem)).map((b) => ({ id: b.id, nazev: b.name })) : [];

  const sNastavenim = seznam.map((f) => ({ f, n: nastaveniFirmy(nastaveni, f.firmaId, f.branchId), klic: klicFirmy(f) }));
  const jeSbalena = (x: { n: EetNastaveni | null; klic: string }) => (x.n?.rezim ?? "vypnuto") === "vypnuto" && !rozbalene.has(x.klic);
  const karty = sNastavenim.filter((x) => !jeSbalena(x));
  const sbalene = sNastavenim.filter(jeSbalena);
  const pripraveni = sNastavenim.flatMap(({ f, n }) => (n && ostraPrekazka(n, jednotky) === null ? [{ id: n.id, nazev: f.nazev }] : []));
  const ostraTyka = nastaveni.some((n) => n.rezim === "jobi" && (n.prostredi === "produkce" || naplanovanaOstra(n)));
  const rozbal = (klic: string) => {
    setRozbalene((s) => new Set(s).add(klic));
    window.setTimeout(() => document.getElementById(`eet-${klic}`)?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  };

  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: "var(--space-4)" }}>
      <Card>
        <CardHeader
          title="Evidence tržeb (EET 2.0)"
          description={<>
            Od 1. 1. 2027 se evidují platby hotově, kartou a převodem nebo QR kódem zadaným na provozovně. Převody předem, platební brány a dobírky poukázané dopravcem na účet se neevidují.
            Každá firma (IČO) eviduje pod svým EIČ a certifikátem. Jobi tržbu odešle samo při zaplacení v Pokladně; co se nepovede, posílá znovu a Pokladna ukáže, co vyžaduje řešení.
            Podrobný postup je v Nápovědě (článek „EET 2.0 v Jobi“).
          </>}
        />
        {nacteno ? (
          <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 8 }} role="list" aria-label="Přehled EET po firmách">
            {sNastavenim.map(({ f, n, klic }) => (
              <RadekPrehledu key={klic} firma={f} nastaveni={n} jednotky={jednotky} zkusebnich={n ? zkousky.get(n.id) ?? 0 : 0} onOtevrit={() => rozbal(klic)} />
            ))}
          </div>
        ) : null}
        {nacteno && pripraveni.length > 1 ? (
          <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginTop: 12 }}>
            <Button size="sm" variant="primary" onClick={() => setZapinam(pripraveni)} style={{ whiteSpace: "normal", maxWidth: "100%", height: "auto", minHeight: 32, textAlign: "left" }}>Zapnout ostrou evidenci u všech připravených ({pripraveni.length})</Button>
            <span style={{ fontSize: 13, color: "var(--muted)", flex: "1 1 220px", minWidth: 0 }}>Hned, nebo od zvoleného dne – třeba od 1. 1. 2027. Před zapnutím se zeptáme.</span>
          </div>
        ) : null}
        {nacteno && (ostraTyka || pripraveni.length > 0) && odesilani === false ? (
          <div role="status" data-testid="eet-odesilani-nepovoleno" style={{ marginTop: 12, padding: "8px 12px", border: "1px solid var(--border)", borderRadius: "var(--radius-md, 10px)", background: "var(--panel-2)", fontSize: 13, color: "var(--muted)" }}>
            {TEXT_ODESILANI_NEPOVOLENO}
          </div>
        ) : null}
      </Card>
      {zapinam ? (
        <DialogOstra
          serviceId={activeServiceId}
          koho={zapinam}
          odesilani={odesilani}
          onZavrit={() => setZapinam(null)}
          onHotovo={async () => { setZapinam(null); await nacti(); }}
        />
      ) : null}
      {!nacteno ? null : karty.map(({ f, n, klic }) => (
        <div key={klic} id={`eet-${klic}`} style={{ scrollMarginTop: 12 }}>
          <FirmaKarta
            serviceId={activeServiceId}
            firma={f}
            nastaveni={n}
            jednotky={jednotky}
            pobocky={f.branchId ? [] : pobockyFirem}
            vychoziRezim={rozbalene.has(klic) ? "jobi" : undefined}
            onZmena={nacti}
            onZapnoutOstrou={n ? () => setZapinam([{ id: n.id, nazev: f.nazev }]) : undefined}
          />
        </div>
      ))}
      {nacteno && sbalene.length > 0 && (
        <Card>
          <CardHeader title="Neevidují" description="Firmy, které tržby neevidují. Když některá začne přijímat platby hotově nebo kartou, nastavte jí EET." />
          <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)" }}>
            {sbalene.map(({ f, klic }, i) => (
              <div key={klic} style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", padding: "8px 0", borderTop: i ? "1px solid var(--border)" : undefined }}>
                <span style={{ flex: "1 1 200px", minWidth: 0, fontSize: 14, fontWeight: 700, overflowWrap: "anywhere" }}>{f.nazev}</span>
                <span style={{ fontSize: 13, color: "var(--muted)" }}>Neeviduje</span>
                <Button size="sm" variant="ghost" onClick={() => rozbal(klic)} aria-label={`Nastavit EET – ${f.nazev}`}>Nastavit</Button>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}

/** Blok karty: zapnutí ostré evidence, naplánovaný čas a jeho zrušení. Jen u firmy s ostrým certifikátem ve zkušebním režimu. */
function OstraEvidence({ serviceId, nastaveni: n, jednotky, nazev, onZapnout, onZmena }: {
  serviceId: string;
  nastaveni: EetNastaveni;
  jednotky: EetJednotka[];
  nazev: string;
  onZapnout?: () => void;
  onZmena: () => Promise<void>;
}) {
  const [pracuji, setPracuji] = useState(false);
  const prekazka = ostraPrekazka(n, jednotky);
  const planovano = naplanovanaOstra(n);
  const zrusit = async () => {
    setPracuji(true);
    try {
      const zruseno = await zrusitPlanOstreEet(serviceId, n.id);
      await onZmena();
      showToast(zruseno ? "Naplánované zapnutí je zrušené. Do zapnutí se dál nic neposílá." : "Plán už zrušit nejde – ostrá evidence právě začala.", zruseno ? "success" : "error");
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Plán se nepodařilo zrušit.", "error");
    } finally {
      setPracuji(false);
    }
  };
  return (
    <div data-testid="eet-ostra" style={{ display: "flex", gap: "8px 12px", alignItems: "center", flexWrap: "wrap", marginTop: 14, padding: "10px 12px", border: "1px solid var(--border)", borderRadius: "var(--radius-md, 10px)", background: "var(--panel-2)" }}>
      <div style={{ flex: "1 1 240px", minWidth: 0, fontSize: 13, color: "var(--muted)", lineHeight: 1.5 }}>
        <div style={{ fontWeight: 800, fontSize: 14, color: "var(--text)" }}>Ostrá evidence</div>
        {planovano
          ? <>Zapne se sama <strong style={{ color: "var(--text)" }}>{casZapnuti(n.ostryOd as string)}</strong>. Platby před tímto časem se neevidují, platby po něm už ano.</>
          : prekazka
          ? <>Zatím nejde zapnout: <strong style={{ color: CHYBI }}>{prekazka}</strong></>
          : <>Vše je připravené. Od zapnutí jdou tržby této firmy finanční správě.</>}
      </div>
      {planovano
        ? <Button size="sm" variant="ghost" onClick={() => void zrusit()} disabled={pracuji} aria-label={`Zrušit naplánované zapnutí – ${nazev}`}>Zrušit plán</Button>
        : !prekazka && onZapnout
        ? <Button size="sm" variant="primary" onClick={onZapnout} aria-label={`Zapnout ostrou evidenci – ${nazev}`}>Zapnout ostrou evidenci</Button>
        : null}
    </div>
  );
}

/** Potvrzení zapnutí ostré evidence: od zvoleného dne (půlnoc pražského času), nebo hned. */
function DialogOstra({ serviceId, koho, odesilani, onZavrit, onHotovo }: {
  serviceId: string;
  koho: Array<{ id: string; nazev: string }>;
  odesilani: boolean | null;
  onZavrit: () => void;
  onHotovo: () => Promise<void>;
}) {
  const dnes = new Date();
  const vychoziOd = pulnocPraha(VYCHOZI_DEN_OSTRE);
  const jdePlanovat = !!vychoziOd && new Date(vychoziOd).getTime() > dnes.getTime();
  const [kdy, setKdy] = useState<"den" | "hned">(jdePlanovat ? "den" : "hned");
  const [den, setDen] = useState(jdePlanovat ? VYCHOZI_DEN_OSTRE : "");
  const [pracuji, setPracuji] = useState(false);
  const [chyba, setChyba] = useState<string | null>(null);
  const od = kdy === "den" ? pulnocPraha(den) : null;
  const denVMinulosti = kdy === "den" && !!od && new Date(od).getTime() <= Date.now();
  const lzePotvrdit = !pracuji && (kdy === "hned" || (!!od && !denVMinulosti));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !pracuji) { e.preventDefault(); onZavrit(); } };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [pracuji, onZavrit]);

  const potvrdit = async () => {
    setPracuji(true);
    setChyba(null);
    try {
      const v = await zapnoutOstrouEet(serviceId, koho.map((k) => k.id), od);
      const ne = v.filter((x) => !x.zapnuto);
      if (ne.length) {
        const jmeno = (id: string) => koho.find((k) => k.id === id)?.nazev ?? "firma";
        setChyba(ne.map((x) => `${jmeno(x.nastaveniId)}: ${x.duvod ?? "nejde zapnout"}`).join(" "));
        if (ne.length < v.length) await onHotovo().catch(() => {});
        return;
      }
      await onHotovo();
      showToast(od ? `Ostrá evidence se zapne ${casZapnuti(od)}.` : "Ostrá evidence je zapnutá – tržby od teď jdou finanční správě.", "success");
    } catch (e) {
      setChyba(e instanceof Error ? srozumitelnaChyba(e.message) : "Ostrou evidenci se nepodařilo zapnout.");
    } finally {
      setPracuji(false);
    }
  };

  const volba = (hodnota: "den" | "hned", popis: ReactNode) => (
    <label style={{ display: "flex", gap: 10, alignItems: "flex-start", padding: "10px 12px", border: `1px solid ${kdy === hodnota ? "var(--accent)" : "var(--border)"}`, borderRadius: 10, cursor: "pointer", fontSize: 14, color: "var(--text)" }}>
      <input type="radio" name="eet-ostra-kdy" checked={kdy === hodnota} onChange={() => setKdy(hodnota)} style={{ marginTop: 3 }} />
      <span style={{ minWidth: 0, flex: 1 }}>{popis}</span>
    </label>
  );

  return createPortal(
    <div data-escape-vlastni style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 10000, padding: 12 }} onClick={() => { if (!pracuji) onZavrit(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="eet-ostra-titulek" style={{ background: "var(--panel)", borderRadius: 16, padding: 20, maxWidth: 480, width: "100%", maxHeight: "calc(100vh - 24px)", overflowY: "auto", boxShadow: "0 25px 60px rgba(0,0,0,0.3)", border: "1px solid var(--border)" }} onClick={(e) => e.stopPropagation()}>
        <div id="eet-ostra-titulek" style={{ fontWeight: 900, fontSize: 18, marginBottom: 8, color: "var(--text)" }}>Zapnout ostrou evidenci tržeb?</div>
        <div style={{ fontSize: 14, color: "var(--muted)", lineHeight: 1.5, display: "grid", gap: 10 }}>
          <div>
            Od zapnutí se každá platba hotově, kartou nebo QR kódem u pultu posílá <strong style={{ color: "var(--text)" }}>finanční správě</strong> pod EIČ firmy. Platby zapsané před zapnutím se neevidují.
          </div>
          <div style={{ overflowWrap: "anywhere" }}>
            {koho.length === 1 ? "Firma: " : `Firmy (${koho.length}): `}<strong style={{ color: "var(--text)" }}>{koho.map((k) => k.nazev).join(", ")}</strong>
          </div>
          <div style={{ display: "grid", gap: 8 }}>
            {volba("den", <>
              <strong>Od půlnoci zvoleného dne</strong>
              <span style={{ display: "block", marginTop: 6 }}>
                <input type="date" value={den} onChange={(e) => { setDen(e.target.value); setKdy("den"); }} aria-label="Den, od kterého se eviduje" style={{ maxWidth: "100%", padding: "6px 8px", borderRadius: 8, border: "1px solid var(--border)", background: "var(--panel)", color: "var(--text)", fontSize: 14 }} />
              </span>
              <span style={{ display: "block", marginTop: 6, fontSize: 13, color: "var(--muted)" }}>
                {od && !denVMinulosti ? `Zapne se sama ${casZapnuti(od)}. Nikdo nemusí o půlnoci nic mačkat.` : denVMinulosti ? "Tento den už začal – vyberte pozdější, nebo zapněte hned." : "Vyberte den."}
              </span>
            </>)}
            {volba("hned", <>
              <strong>Hned</strong>
              <span style={{ display: "block", marginTop: 4, fontSize: 13, color: "var(--muted)" }}>Už další platba půjde finanční správě.</span>
            </>)}
          </div>
          <div style={{ fontSize: 13 }}>
            Zapnutí nejde v aplikaci vrátit zpět do zkušebního režimu. Naplánované zapnutí jde do jeho začátku zrušit.
            {odesilani === false ? ` ${TEXT_ODESILANI_NEPOVOLENO}` : ""}
          </div>
        </div>
        {chyba ? <div role="alert" style={{ color: CHYBI, fontSize: 13, marginTop: 12, overflowWrap: "anywhere" }}>{chyba}</div> : null}
        <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", flexWrap: "wrap", marginTop: 16 }}>
          <Button variant="ghost" onClick={onZavrit} disabled={pracuji}>Zrušit</Button>
          <Button variant="primary" onClick={() => void potvrdit()} disabled={!lzePotvrdit}>{pracuji ? "Zapínám…" : kdy === "hned" ? "Zapnout hned" : "Naplánovat zapnutí"}</Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Řádek přehledu: firma a čtyři kroky (certifikát, provozovna, zkušební platba, ostrý provoz). */
function RadekPrehledu({ firma, nastaveni: n, jednotky, zkusebnich, onOtevrit }: {
  firma: FirmaEet;
  nastaveni: EetNastaveni | null;
  jednotky: EetJednotka[];
  zkusebnich: number;
  onOtevrit: () => void;
}) {
  const rezim = n?.rezim ?? "vypnuto";
  return (
    <div role="listitem" style={{ display: "flex", gap: "6px 10px", alignItems: "center", flexWrap: "wrap", padding: "8px 10px", border: "1px solid var(--border)", borderRadius: "var(--radius-md, 10px)", background: "var(--panel-2)" }}>
      <span style={{ flex: "1 1 180px", minWidth: 0, fontWeight: 800, fontSize: 14, overflowWrap: "anywhere" }}>{firma.nazev}</span>
      {n && rezim === "jobi" ? (
        <span style={{ display: "flex", gap: 6, flexWrap: "wrap", minWidth: 0 }}>
          {krokyEet(n, jednotky, zkusebnich).map((k) => (
            <Pill key={k.klic} dot={!k.nepotrebny} style={{ whiteSpace: "normal" }} color={k.hotovo ? OK : k.nepotrebny || k.klic === "ostry" || k.klic === "zkouska" ? undefined : CHYBI}>
              {k.nazev}: {k.text}
            </Pill>
          ))}
        </span>
      ) : rezim === "externi" ? (
        <span style={{ fontSize: 13, color: "var(--muted)" }}>Eviduje jiný systém{n?.externiNazev ? ` (${n.externiNazev})` : ""}</span>
      ) : (
        <>
          <span style={{ fontSize: 13, color: "var(--muted)" }}>Neeviduje</span>
          <Button size="sm" variant="ghost" onClick={onOtevrit} aria-label={`Nastavit EET v přehledu – ${firma.nazev}`}>Nastavit</Button>
        </>
      )}
    </div>
  );
}

function FirmaKarta({ serviceId, firma, nastaveni: n, jednotky, pobocky, vychoziRezim, onZmena, onZapnoutOstrou }: {
  serviceId: string;
  firma: FirmaEet;
  nastaveni: EetNastaveni | null;
  jednotky: EetJednotka[];
  pobocky: Array<{ id: string; nazev: string }>;
  /** Karta otevřená tlačítkem „Nastavit“ začíná rovnou na „Eviduje Jobi“ (neuloženo). */
  vychoziRezim?: EetRezim;
  onZmena: () => Promise<void>;
  /** Otevře potvrzení zapnutí ostré evidence pro tuto firmu. */
  onZapnoutOstrou?: () => void;
}) {
  const eicZDic = firma.dic.toUpperCase().startsWith("CZ") ? firma.dic.replace(/\s/g, "").toUpperCase() : "";
  const ulozenyRezim: EetRezim = n?.rezim ?? "vypnuto";
  const [rezim, setRezim] = useState<EetRezim>(ulozenyRezim === "vypnuto" && vychoziRezim ? vychoziRezim : ulozenyRezim);
  const [eic, setEic] = useState(n?.eic ?? eicZDic);
  const [externi, setExterni] = useState(n?.externiNazev ?? "");
  const [dysko, setDysko] = useState(n?.dyskoEvidovat ?? true);
  const [pracuji, setPracuji] = useState(false);

  // Rozpracovaná volba se nesmí ztratit, když se mezitím jen založí řádek
  // nastavení (nahrání certifikátu před zapnutím) – proto podle uloženého režimu.
  const predchoziRezim = useRef(ulozenyRezim);
  useEffect(() => {
    if (predchoziRezim.current === ulozenyRezim) return;
    predchoziRezim.current = ulozenyRezim;
    setRezim(ulozenyRezim);
  }, [ulozenyRezim]);
  useEffect(() => {
    if (n?.eic) setEic(n.eic);
    setExterni(n?.externiNazev ?? "");
    setDysko(n?.dyskoEvidovat ?? true);
  }, [n?.id, n?.eic, n?.externiNazev, n?.dyskoEvidovat]);

  const zmeneno = rezim !== ulozenyRezim || (rezim === "jobi" && eic !== (n?.eic ?? "")) || (rezim === "externi" && externi !== (n?.externiNazev ?? "")) || (rezim === "jobi" && dysko !== (n?.dyskoEvidovat ?? true));

  const ulozit = async () => {
    setPracuji(true);
    try {
      await ulozNastaveniEet({
        serviceId, firmaId: firma.firmaId, branchId: firma.branchId, rezim,
        // Produkci zapíná provozovatel Jobi po zkoušce; tady se drží, co je.
        prostredi: n?.prostredi ?? "playground",
        eic: eic.trim() || null, externiNazev: externi.trim() || null, dyskoEvidovat: dysko,
      });
      await onZmena();
      showToast(rezim === "jobi" ? "EET zapnuto – tržby od teď eviduje Jobi." : rezim === "externi" ? "Uloženo – tržby eviduje jiný systém, Jobi je neposílá." : "EET vypnuto.", "success");
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Nastavení EET se nepodařilo uložit.", "error");
    } finally {
      setPracuji(false);
    }
  };

  // Certifikát a provozovny jdou vyplnit dřív, než se EET zapne: řádek nastavení
  // se založí vypnutý a EIČ se pak doplní z certifikátu.
  const zajistiNastaveni = async (): Promise<string> => {
    if (n) return n.id;
    const novy = await ulozNastaveniEet({ serviceId, firmaId: firma.firmaId, branchId: firma.branchId, rezim: "vypnuto", prostredi: "playground", eic: null });
    return novy.id;
  };

  const chybi = n ? coChybi(n, jednotky) : [];
  const dni = n ? dniDoKonceCertifikatu(n) : null;
  const chybiEic = rezim === "jobi" && !eic.trim();

  return (
    <Card>
      <CardHeader
        title={firma.nazev}
        description={n?.rezim === "jobi"
          ? <>
              {naplanovanaOstra(n) && pripravenoNaOstry(n)
                ? `Ostrá evidence se zapne ${casZapnuti(n.ostryOd as string)}. Do té doby se nic neposílá.`
                : pripravenoNaOstry(n)
                ? TEXT_PRIPRAVENO
                : n.prostredi === "produkce" && n.ostryOd
                ? `Ostrá evidence běží od ${casZapnuti(n.ostryOd)}.`
                : <>Eviduje Jobi od {datum(n.aktivniOd)} · {n.prostredi === "playground" ? "Playground (zkušební, nic se neeviduje)" : "ostrý provoz"}</>}
              {chybi.length ? <strong style={{ color: CHYBI }}> · chybí {chybi.join(", ")}</strong> : null}
            </>
          : n?.rezim === "externi" ? `Tržby eviduje jiný systém${n.externiNazev ? ` (${n.externiNazev})` : ""} – Jobi je neposílá.` : "EET je vypnutá."}
      />
      <SettingRows>
        <SettingRow
          label="Kdo eviduje tržby"
          description="„Jiný systém“ = platby evidujete jinou pokladnou nebo terminálem s EET; Jobi je pak neposílá, aby nebyly dvakrát."
          control={<Segmented<EetRezim> value={rezim} onChange={setRezim} ariaLabel={`Evidence EET – ${firma.nazev}`} options={REZIMY} size="sm" />}
        />
        {rezim === "externi" && (
          <SettingRow
            label="Název systému"
            description="Jen pro přehled (např. pokladna u terminálu)."
            control={<span style={{ width: 200, maxWidth: "100%", display: "inline-block" }}><Input value={externi} onChange={(e) => setExterni(e.target.value)} placeholder="nepovinné" aria-label={`Systém EET – ${firma.nazev}`} maxLength={80} /></span>}
          />
        )}
      </SettingRows>

      {n && ulozenyRezim === "jobi" && rezim === "jobi" && pripravenoNaOstry(n) ? (
        <OstraEvidence serviceId={serviceId} nastaveni={n} jednotky={jednotky} nazev={firma.nazev} onZapnout={onZapnoutOstrou} onZmena={onZmena} />
      ) : null}

      {rezim === "jobi" && (
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 16, marginTop: 14 }}>
          <Certifikat nastaveni={n} dni={dni} zajistiNastaveni={zajistiNastaveni} onZmena={onZmena} nazev={firma.nazev} />
          <SettingRows>
            <SettingRow
              label="EIČ"
              description="Číslo, pod kterým firma eviduje (obvykle DIČ). Po nahrání certifikátu se vyplní samo – nemusíte ho opisovat."
              control={<span style={{ width: 160, maxWidth: "100%", display: "inline-block" }}><Input value={eic} onChange={(e) => setEic(e.target.value)} placeholder="doplní certifikát" aria-label={`EIČ – ${firma.nazev}`} autoComplete="off" /></span>}
            />
          </SettingRows>
          <Jednotky nastaveni={n} zajistiNastaveni={zajistiNastaveni} jednotky={n ? jednotky.filter((j) => j.nastaveniId === n.id) : []} pobocky={pobocky} onZmena={onZmena} />
          <SettingRows>
            <SettingRow
              label="Dýško patří"
              description="Dýško, které si nechává firma, je její tržba a eviduje se. Dýško, které se rozdělí zaměstnancům, se neeviduje. Týká se dýška zapsaného zvlášť v okně platby."
              control={<Segmented<"firme" | "zamestnancum"> value={dysko ? "firme" : "zamestnancum"} onChange={(v) => setDysko(v === "firme")} ariaLabel={`Dýško patří – ${firma.nazev}`} options={[{ value: "firme", label: "Firmě" }, { value: "zamestnancum", label: "Zaměstnancům" }]} size="sm" />}
            />
          </SettingRows>
        </div>
      )}
      {zmeneno && (
        <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 10, flexWrap: "wrap", marginTop: 12 }}>
          {chybiEic ? <span style={{ fontSize: 13, color: "var(--muted)" }}>Nahrajte certifikát – EIČ se doplní samo.</span> : null}
          <Button variant="primary" onClick={() => void ulozit()} disabled={pracuji || chybiEic}>{pracuji ? "Ukládám…" : rezim === "jobi" && n?.rezim !== "jobi" ? "Zapnout EET" : "Uložit"}</Button>
        </div>
      )}
    </Card>
  );
}

function Jednotky({ nastaveni, zajistiNastaveni, jednotky, pobocky, onZmena }: {
  nastaveni: EetNastaveni | null;
  zajistiNastaveni: () => Promise<string>;
  jednotky: EetJednotka[];
  pobocky: Array<{ id: string; nazev: string }>;
  onZmena: () => Promise<void>;
}) {
  // Samostatná pobočka: jedna jednotka (branch null = celý poplatník).
  // Bez poboček jedna jednotka pro celý servis; s pobočkami každá zvlášť (a „ostatní“ jako záloha).
  const radky: Array<{ branchId: string | null; nazev: string }> = pobocky.length
    ? [...pobocky.map((p) => ({ branchId: p.id as string | null, nazev: p.nazev })), { branchId: null, nazev: "Pokladny bez pobočky" }]
    : [{ branchId: null, nazev: "Provozovna" }];
  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 8 }}>
      <div style={{ fontWeight: 800, fontSize: 14 }}>Čísla provozoven (evidenční jednotky)</div>
      <div style={{ fontSize: 13, color: "var(--muted)" }}>
        Číslo, které finanční správa přidělila provozovně v DIS+ (končí 1–4, např. 11).
        {pobocky.length ? " Vyplňte ho u poboček, kde tato firma přijímá platby; ostatní nechte prázdné." : ""}
      </div>
      {radky.map((r) => (
        <RadekJednotky key={`${nastaveni?.id ?? "nove"}-${r.branchId ?? "bez"}`} zajistiNastaveni={zajistiNastaveni} branchId={r.branchId} nazev={r.nazev} hodnota={jednotky.find((j) => j.branchId === r.branchId)?.idJednotky ?? ""} onZmena={onZmena} />
      ))}
    </div>
  );
}

function RadekJednotky({ zajistiNastaveni, branchId, nazev, hodnota, onZmena }: { zajistiNastaveni: () => Promise<string>; branchId: string | null; nazev: string; hodnota: string; onZmena: () => Promise<void> }) {
  const [text, setText] = useState(hodnota);
  useEffect(() => setText(hodnota), [hodnota]);
  const ulozit = async () => {
    if (text.trim() === hodnota) return;
    try {
      await ulozJednotkuEet(await zajistiNastaveni(), branchId, text.trim() || null);
      await onZmena();
      showToast("Číslo provozovny uloženo.", "success");
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Číslo provozovny se nepodařilo uložit.", "error");
      setText(hodnota);
    }
  };
  const podezrela = text.trim() && !jednotkaVypadaPlatne(text.trim());
  return (
    <label style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
      <span style={{ flex: "1 1 180px", minWidth: 0, fontSize: 14, overflowWrap: "anywhere" }}>{nazev}</span>
      <span style={{ width: 120, display: "inline-block" }}>
        <Input value={text} onChange={(e) => setText(e.target.value)} onBlur={() => void ulozit()} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} inputMode="numeric" placeholder="např. 11" aria-label={`Číslo provozovny – ${nazev}`} />
      </span>
      {podezrela ? <span style={{ fontSize: 12, color: "var(--warning-text, #b45309)" }}>Číslo z DIS+ obvykle končí 1–4 – zkontrolujte ho.</span> : null}
    </label>
  );
}

function Certifikat({ nastaveni: n, dni, zajistiNastaveni, onZmena, nazev }: { nastaveni: EetNastaveni | null; dni: number | null; zajistiNastaveni: () => Promise<string>; onZmena: () => Promise<void>; nazev: string }) {
  const [soubor, setSoubor] = useState<File | null>(null);
  const [heslo, setHeslo] = useState("");
  const [pracuji, setPracuji] = useState(false);
  const [vstup, setVstup] = useState(0);
  // Certifikát je vydaný pro jiné EIČ, než je vyplněné: text hlášky + nabídka přepsání.
  // Totéž okno slouží i potvrzení, když EIČ chybí a certifikát neodpovídá IČO firmy.
  const [nesedi, setNesedi] = useState<{ text: string; potvrdit: boolean } | null>(null);

  const nahrat = async (prepsatEic = false) => {
    if (!soubor) return;
    setPracuji(true);
    try {
      const r = await nahratCertifikatEet(await zajistiNastaveni(), soubor, heslo, prepsatEic);
      setSoubor(null);
      setHeslo("");
      setNesedi(null);
      setVstup((x) => x + 1);
      await onZmena();
      showToast(`Certifikát uložen (platí do ${datum(r.platnyDo)}).${r.eicDoplneno ? " EIČ se doplnilo z certifikátu." : ""}`, "success");
    } catch (e) {
      if (e instanceof ChybaEet && (e.kod === "eic_nesedi" || e.kod === "eic_potvrdit")) {
        setNesedi({ text: e.message, potvrdit: e.kod === "eic_potvrdit" });
        await onZmena().catch(() => undefined);
      } else {
        showToast(e instanceof Error ? e.message : "Certifikát se nepodařilo nahrát.", "error");
      }
    } finally {
      setPracuji(false);
    }
  };
  const smazat = async () => {
    if (!n) return;
    if (!await zeptejSe("Smazat certifikát EET? Tržby této firmy se pak nebudou odesílat, dokud nenahrajete nový.")) return;
    try {
      await smazatCertifikatEet(n.id);
      await onZmena();
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Certifikát se nepodařilo smazat.", "error");
    }
  };

  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 8 }}>
      <div style={{ fontWeight: 800, fontSize: 14 }}>Pokladní certifikát</div>
      {n?.certCn ? (
        <div style={{ fontSize: 14, display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <span>
            {eicProZobrazeni(n.certCn)} · platí do <strong style={{ color: dni !== null && dni < 30 ? CHYBI : undefined }}>{datum(n.certPlatnyDo)}</strong>
            {dni !== null && dni < 0 ? " – vypršel" : dni !== null && dni < 30 ? ` – vyprší za ${dni} dní, požádejte v DIS+ o nový` : ""}
            {testovaciCertifikat(n) && n.certCn !== n.eic ? <span style={{ display: "block", fontSize: 12, color: "var(--muted)" }}>Testovací certifikát Playgroundu: zkušební tržby se posílají pod testovacím EIČ, ne pod EIČ firmy. Před ostrým provozem nahrajte certifikát firmy z DIS+.</span> : null}
          </span>
          <Button size="sm" variant="ghost" onClick={() => void smazat()}>Smazat</Button>
        </div>
      ) : (
        <div style={{ fontSize: 13, color: CHYBI }}>Certifikát není nahraný{n?.rezim === "jobi" ? " – tržby čekají a neodešlou se" : ""}.</div>
      )}
      <div style={{ fontSize: 13, color: "var(--muted)" }}>
        Soubor .p12 z DIS+. EIČ si Jobi přečte z certifikátu. {(n?.prostredi ?? "playground") === "playground" ? "Pro zkušební provoz na Playgroundu jde i veřejný testovací certifikát finanční správy. " : ""}Ukládá se jen zašifrovaný, heslo se neukládá. Nahrát ho může majitel nebo správce.
      </div>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <input key={vstup} type="file" accept=".p12,.pfx,application/x-pkcs12" onChange={(e) => { setSoubor(e.target.files?.[0] ?? null); setNesedi(null); }} aria-label={`Soubor certifikátu – ${nazev}`} style={{ maxWidth: "100%", minWidth: 0 }} />
        <span style={{ width: 180, maxWidth: "100%", display: "inline-block" }}>
          <Input type="password" value={heslo} onChange={(e) => setHeslo(e.target.value)} placeholder="heslo k certifikátu" aria-label={`Heslo k certifikátu – ${nazev}`} autoComplete="off" />
        </span>
        <Button size="sm" variant="primary" onClick={() => void nahrat()} disabled={!soubor || pracuji}>{pracuji ? "Nahrávám…" : n?.certCn ? "Vyměnit" : "Nahrát"}</Button>
      </div>
      {nesedi ? (
        <div role="alert" style={{ display: "grid", gap: 8, padding: "10px 12px", border: "1px solid var(--warning, #d97706)", borderRadius: "var(--radius-md, 10px)", background: "var(--warning-soft, transparent)", fontSize: 13 }}>
          <span>{nesedi.text} Certifikát se zatím neuložil. {nesedi.potvrdit ? "Patří-li certifikát této firmě, potvrďte to. Jinak vyberte certifikát správné firmy." : "Je-li správně certifikát, použijte jeho EIČ. Je-li správně vyplněné EIČ, nahrajte certifikát té firmy."}</span>
          <span style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <Button size="sm" variant="primary" onClick={() => void nahrat(true)} disabled={!soubor || pracuji}>{nesedi.potvrdit ? "Ano, použít EIČ z certifikátu" : "Použít EIČ z certifikátu"}</Button>
            <Button size="sm" variant="ghost" onClick={() => setNesedi(null)}>Zrušit</Button>
          </span>
        </div>
      ) : null}
    </div>
  );
}
