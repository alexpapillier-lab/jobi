import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Button, Card, Input, Segmented, SettingRow, SettingRows } from "../../components/ui";
import { showToast } from "../../components/Toast";
import { useBranches } from "../../context/BranchContext";
import { jenCislice } from "../../lib/branches";
import { useFirmy } from "../../lib/firmy";
import { safeLoadCompanyData } from "../../lib/companyData";
import {
  coChybi,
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

/** Poplatník EET: firma (null = hlavní), nebo pobočka s vlastním IČO (jako na dokladech). */
type FirmaEet = { firmaId: string | null; branchId: string | null; nazev: string; dic: string };

/**
 * Nastavení → Doplňkové služby → EET.
 *
 * Každá fakturující firma (hlavní + Firmy) má vlastní nastavení: kdo tržby
 * eviduje (Jobi / jiný systém / nikdo), EIČ, čísla evidenčních jednotek
 * (provozoven) a pokladní certifikát. Výchozí stav je „Neeviduje“.
 * Ostrou evidenci zatím nejde zapnout – nejdřív zkouška na Playgroundu.
 */
export function EetSettingsSection({ activeServiceId }: { activeServiceId: string }) {
  const { firmy } = useFirmy(activeServiceId);
  const { branches, isMulti } = useBranches();
  const [nastaveni, setNastaveni] = useState<EetNastaveni[]>([]);
  const [jednotky, setJednotky] = useState<EetJednotka[]>([]);
  const [nacteno, setNacteno] = useState(false);

  const nacti = useCallback(async () => {
    try {
      const r = await nactiNastaveniEet(activeServiceId);
      setNastaveni(r.nastaveni);
      setJednotky(r.jednotky);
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

  return (
    <div style={{ display: "grid", gap: "var(--space-4)" }}>
      <Card>
        <CardHeader
          title="Evidence tržeb (EET 2.0)"
          description={<>
            Od 1. 1. 2027 se evidují platby hotově, kartou a převodem nebo QR kódem zadaným na provozovně. Převody předem, platební brány a dobírky poukázané dopravcem na účet se neevidují.
            Každá firma (IČO) eviduje pod svým EIČ a certifikátem. Jobi tržbu odešle samo při zaplacení v Pokladně; co se nepovede, posílá znovu a Pokladna ukáže, co vyžaduje řešení.
            Podrobný postup je v Nápovědě (článek „EET 2.0 v Jobi“).
          </>}
        />
      </Card>
      {!nacteno ? null : seznam.map((f) => (
        <FirmaKarta
          key={f.branchId ? `p-${f.branchId}` : f.firmaId ?? "hlavni"}
          serviceId={activeServiceId}
          firma={f}
          nastaveni={nastaveniFirmy(nastaveni, f.firmaId, f.branchId)}
          jednotky={jednotky}
          pobocky={f.branchId ? [] : pobockyFirem}
          onZmena={nacti}
        />
      ))}
    </div>
  );
}

function FirmaKarta({ serviceId, firma, nastaveni: n, jednotky, pobocky, onZmena }: {
  serviceId: string;
  firma: FirmaEet;
  nastaveni: EetNastaveni | null;
  jednotky: EetJednotka[];
  pobocky: Array<{ id: string; nazev: string }>;
  onZmena: () => Promise<void>;
}) {
  const [rezim, setRezim] = useState<EetRezim>(n?.rezim ?? "vypnuto");
  const [eic, setEic] = useState(n?.eic ?? (firma.dic.toUpperCase().startsWith("CZ") ? firma.dic.replace(/\s/g, "").toUpperCase() : ""));
  const [externi, setExterni] = useState(n?.externiNazev ?? "");
  const [dysko, setDysko] = useState(n?.dyskoEvidovat ?? true);
  const [pracuji, setPracuji] = useState(false);

  useEffect(() => {
    setRezim(n?.rezim ?? "vypnuto");
    if (n?.eic) setEic(n.eic);
    setExterni(n?.externiNazev ?? "");
    setDysko(n?.dyskoEvidovat ?? true);
  }, [n?.id, n?.rezim, n?.eic, n?.externiNazev, n?.dyskoEvidovat]);

  const zmeneno = rezim !== (n?.rezim ?? "vypnuto") || (rezim === "jobi" && eic !== (n?.eic ?? "")) || (rezim === "externi" && externi !== (n?.externiNazev ?? "")) || (rezim === "jobi" && dysko !== (n?.dyskoEvidovat ?? true));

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

  const chybi = n ? coChybi(n, jednotky) : [];
  const dni = n ? dniDoKonceCertifikatu(n) : null;

  return (
    <Card>
      <CardHeader
        title={firma.nazev}
        description={n?.rezim === "jobi"
          ? <>
              Eviduje Jobi od {datum(n.aktivniOd)} · {n.prostredi === "playground" ? "Playground (zkušební, nic se neeviduje)" : "ostrý provoz"}
              {chybi.length ? <strong style={{ color: "var(--danger-text, var(--danger))" }}> · chybí {chybi.join(", ")}</strong> : null}
            </>
          : n?.rezim === "externi" ? `Tržby eviduje jiný systém${n.externiNazev ? ` (${n.externiNazev})` : ""} – Jobi je neposílá.` : "EET je vypnutá."}
      />
      <SettingRows>
        <SettingRow
          label="Kdo eviduje tržby"
          description="„Jiný systém“ = platby evidujete jinou pokladnou nebo terminálem s EET; Jobi je pak neposílá, aby nebyly dvakrát."
          control={<Segmented<EetRezim> value={rezim} onChange={setRezim} ariaLabel={`Evidence EET – ${firma.nazev}`} options={REZIMY} size="sm" />}
        />
        {rezim === "jobi" && (
          <SettingRow
            label="EIČ"
            description="Daňové identifikační číslo, pod kterým firma eviduje (obvykle DIČ, CZ…)."
            control={<span style={{ width: 160, display: "inline-block" }}><Input value={eic} onChange={(e) => setEic(e.target.value)} placeholder="CZ12345678" aria-label={`EIČ – ${firma.nazev}`} /></span>}
          />
        )}
        {rezim === "externi" && (
          <SettingRow
            label="Název systému"
            description="Jen pro přehled (např. pokladna u terminálu)."
            control={<span style={{ width: 200, display: "inline-block" }}><Input value={externi} onChange={(e) => setExterni(e.target.value)} placeholder="nepovinné" aria-label={`Systém EET – ${firma.nazev}`} maxLength={80} /></span>}
          />
        )}
        {rezim === "jobi" && (
          <SettingRow
            label="Dýško patří"
            description="Dýško, které si nechává firma, je její tržba a eviduje se. Dýško, které se rozdělí zaměstnancům, se neeviduje. Týká se dýška zapsaného zvlášť v okně platby."
            control={<Segmented<"firme" | "zamestnancum"> value={dysko ? "firme" : "zamestnancum"} onChange={(v) => setDysko(v === "firme")} ariaLabel={`Dýško patří – ${firma.nazev}`} options={[{ value: "firme", label: "Firmě" }, { value: "zamestnancum", label: "Zaměstnancům" }]} size="sm" />}
          />
        )}
      </SettingRows>
      {zmeneno && (
        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 10 }}>
          <Button variant="primary" onClick={() => void ulozit()} disabled={pracuji}>{pracuji ? "Ukládám…" : "Uložit"}</Button>
        </div>
      )}

      {n?.rezim === "jobi" && (
        <div style={{ display: "grid", gap: 14, marginTop: 16 }}>
          <Jednotky nastaveni={n} jednotky={jednotky.filter((j) => j.nastaveniId === n.id)} pobocky={pobocky} onZmena={onZmena} />
          <Certifikat nastaveni={n} dni={dni} onZmena={onZmena} />
        </div>
      )}
    </Card>
  );
}

function Jednotky({ nastaveni, jednotky, pobocky, onZmena }: {
  nastaveni: EetNastaveni;
  jednotky: EetJednotka[];
  pobocky: Array<{ id: string; nazev: string }>;
  onZmena: () => Promise<void>;
}) {
  // Pobočka s vlastním IČO: jedna jednotka (branch null = celý poplatník).
  // Bez poboček jedna jednotka pro celý servis; s pobočkami každá zvlášť (a „ostatní“ jako záloha).
  const radky: Array<{ branchId: string | null; nazev: string }> = pobocky.length
    ? [...pobocky.map((p) => ({ branchId: p.id as string | null, nazev: p.nazev })), { branchId: null, nazev: "Pokladny bez pobočky" }]
    : [{ branchId: null, nazev: "Provozovna" }];
  return (
    <div style={{ display: "grid", gap: 8 }}>
      <div style={{ fontWeight: 800, fontSize: 14 }}>Evidenční jednotky (provozovny)</div>
      <div style={{ fontSize: 13, color: "var(--muted)" }}>Číslo, které finanční správa přidělila provozovně v DIS+ (končí 1–4, např. 11).</div>
      {radky.map((r) => (
        <RadekJednotky key={r.branchId ?? "bez"} nastaveniId={nastaveni.id} branchId={r.branchId} nazev={r.nazev} hodnota={jednotky.find((j) => j.branchId === r.branchId)?.idJednotky ?? ""} onZmena={onZmena} />
      ))}
    </div>
  );
}

function RadekJednotky({ nastaveniId, branchId, nazev, hodnota, onZmena }: { nastaveniId: string; branchId: string | null; nazev: string; hodnota: string; onZmena: () => Promise<void> }) {
  const [text, setText] = useState(hodnota);
  useEffect(() => setText(hodnota), [hodnota]);
  const ulozit = async () => {
    if (text.trim() === hodnota) return;
    try {
      await ulozJednotkuEet(nastaveniId, branchId, text.trim() || null);
      await onZmena();
      showToast("Evidenční jednotka uložena.", "success");
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Jednotku se nepodařilo uložit.", "error");
      setText(hodnota);
    }
  };
  const podezrela = text.trim() && !jednotkaVypadaPlatne(text.trim());
  return (
    <label style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
      <span style={{ flex: "1 1 180px", fontSize: 14 }}>{nazev}</span>
      <span style={{ width: 120, display: "inline-block" }}>
        <Input value={text} onChange={(e) => setText(e.target.value)} onBlur={() => void ulozit()} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} inputMode="numeric" placeholder="např. 11" aria-label={`Evidenční jednotka – ${nazev}`} />
      </span>
      {podezrela ? <span style={{ fontSize: 12, color: "var(--warning-text, #b45309)" }}>Číslo z DIS+ obvykle končí 1–4 – zkontrolujte ho.</span> : null}
    </label>
  );
}

function Certifikat({ nastaveni: n, dni, onZmena }: { nastaveni: EetNastaveni; dni: number | null; onZmena: () => Promise<void> }) {
  const [soubor, setSoubor] = useState<File | null>(null);
  const [heslo, setHeslo] = useState("");
  const [pracuji, setPracuji] = useState(false);
  const [vstup, setVstup] = useState(0);

  const nahrat = async () => {
    if (!soubor) return;
    setPracuji(true);
    try {
      const r = await nahratCertifikatEet(n.id, soubor, heslo);
      setSoubor(null);
      setHeslo("");
      setVstup((x) => x + 1);
      await onZmena();
      showToast(`Certifikát pro ${r.cn} uložen (platí do ${datum(r.platnyDo)}).`, "success");
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Certifikát se nepodařilo nahrát.", "error");
    } finally {
      setPracuji(false);
    }
  };
  const smazat = async () => {
    if (!window.confirm("Smazat certifikát EET? Tržby této firmy se pak nebudou odesílat, dokud nenahrajete nový.")) return;
    try {
      await smazatCertifikatEet(n.id);
      await onZmena();
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Certifikát se nepodařilo smazat.", "error");
    }
  };

  return (
    <div style={{ display: "grid", gap: 8 }}>
      <div style={{ fontWeight: 800, fontSize: 14 }}>Pokladní certifikát</div>
      {n.certCn ? (
        <div style={{ fontSize: 14, display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <span>
            {n.certCn} · platí do <strong style={{ color: dni !== null && dni < 30 ? "var(--danger-text, var(--danger))" : undefined }}>{datum(n.certPlatnyDo)}</strong>
            {dni !== null && dni < 0 ? " – vypršel" : dni !== null && dni < 30 ? ` – vyprší za ${dni} dní, požádejte v DIS+ o nový` : ""}
            {testovaciCertifikat(n) && n.certCn !== n.eic ? <span style={{ display: "block", fontSize: 12, color: "var(--muted)" }}>Testovací certifikát Playgroundu: zkušební tržby se posílají pod {n.certCn}, ne pod EIČ firmy. Před ostrým provozem nahrajte certifikát firmy z DIS+.</span> : null}
          </span>
          <Button size="sm" variant="ghost" onClick={() => void smazat()}>Smazat</Button>
        </div>
      ) : (
        <div style={{ fontSize: 13, color: "var(--danger-text, var(--danger))" }}>Certifikát není nahraný – tržby čekají a neodešlou se.</div>
      )}
      <div style={{ fontSize: 13, color: "var(--muted)" }}>
        Soubor .p12 z DIS+ (certifikát pro EIČ {n.eic ?? "firmy"}). {n.prostredi === "playground" ? "Pro zkušební provoz na Playgroundu jde i veřejný testovací certifikát finanční správy. " : ""} Ukládá se jen zašifrovaný, heslo se neukládá. Nahrát ho může majitel nebo správce.
      </div>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <input key={vstup} type="file" accept=".p12,.pfx,application/x-pkcs12" onChange={(e) => setSoubor(e.target.files?.[0] ?? null)} aria-label="Soubor certifikátu" />
        <span style={{ width: 180, display: "inline-block" }}>
          <Input type="password" value={heslo} onChange={(e) => setHeslo(e.target.value)} placeholder="heslo k certifikátu" aria-label="Heslo k certifikátu" autoComplete="off" />
        </span>
        <Button size="sm" variant="primary" onClick={() => void nahrat()} disabled={!soubor || pracuji}>{pracuji ? "Nahrávám…" : n.certCn ? "Vyměnit" : "Nahrát"}</Button>
      </div>
    </div>
  );
}
