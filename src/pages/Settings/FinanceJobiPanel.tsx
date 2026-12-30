import { zeptejSe } from "../../lib/potvrzeni";
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../../lib/supabaseClient";
import { Card } from "../../lib/settingsUi";
import { showToast } from "../../components/Toast";
import { formatCurrency } from "../../lib/invoiceMath";
import { textChyby } from "../../utils/errorNormalizer";
import {
  exportUcetnictvi, fakturaceAutomatNasazena, nahledVarky, nactiFinancniPrehled, nastavitAutomat, novyKlic, overitUdajeDodavatele, prijmoutPlatbu,
  priraditPlatbu, vratitKredit, vystavitJednorazove, zrusitJednorazove, zrusitPlatbu,
  type FinancniPrehled, type NavrhFaktury, type PolozkaJednorazova, type RezimAutomatu,
} from "../../lib/fakturyJobi";

/**
 * Owner → Finance Jobi: přehled příjmů (MRR/ARR, přijaté platby, dluhy,
 * kredity), hlavní vypínač automatické fakturace s náhledem první dávky,
 * nespárované platby, jednorázové služby, chyby e-mailů, audit a export
 * pro účetnictví. Jen root owner – každá databázová funkce to kontroluje.
 *
 * Režimy automatu: vypnuto (nic nevzniká), náhled (vidíte, co by vzniklo),
 * ostrý (faktury, e-maily a upomínky bez schvalování). Ostrý jde zapnout až
 * po potvrzení údajů dodavatele a daňového režimu.
 */

const kc = (n: number) => formatCurrency(Number(n) || 0, "CZK");
const datum = (iso: string | null | undefined) => (iso ? new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString("cs-CZ") : "—");
/** 1 faktura / 2 faktury / 5 faktur */
const tvar = (n: number, jedna: string, dve: string, pet: string) => `${n} ${n === 1 ? jedna : n >= 2 && n <= 4 ? dve : pet}`;
const isoDnes = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const POPIS_AUTOMATU: Record<RezimAutomatu, string> = {
  vypnuto: "Vypnuto – nic nevzniká automaticky",
  nahled: "Náhled – ukáže, co by se vystavilo, nic neodešle",
  ostry: "Ostrý – faktury, e-maily a upomínky bez schvalování",
};

const POPIS_AKCE: Record<string, string> = {
  vystaveni: "Faktura vystavena",
  storno: "Storno faktury",
  dobropis: "Opravný doklad",
  platba_prijata: "Platba přijata",
  platba_nesparovana: "Nespárovaná platba",
  platba_prirazena: "Platba přiřazena",
  platba_zrusena: "Platba zrušena",
  kredit_pouzit: "Kredit použit",
  kredit_vracen: "Kredit vrácen",
  objednavka: "Objednávka",
  zmena_uplatnena: "Změna tarifu uplatněna",
  zruseni: "Zrušení předplatného",
  zruseni_odvolano: "Zrušení odvoláno",
  jednorazove_k_predplatnemu: "Jednorázová služba k předplatnému",
  jednorazove_zruseno: "Jednorázová služba odebrána",
  automat_rezim: "Režim automatu",
  automat_tik: "Běh automatu",
  automat_chyba: "Chyba automatu",
  email_selhal: "E-mail se nepodařilo odeslat",
  udaje_dodavatele: "Údaje dodavatele",
  servis_rezim: "Režim servisu",
};

type Servis = { serviceId: string; nazev: string };
type Nezaplacena = { id: string; cislo: string; castka: number; uhrazeno: number; service_id: string | null; nazev: string };
type RadekPolozky = { nazev: string; popis: string; mnozstvi: string; jednotka: string; cena: string };
const prazdnaPolozka = (): RadekPolozky => ({ nazev: "", popis: "", mnozstvi: "1", jednotka: "ks", cena: "" });
const cislo = (t: string) => Number(t.replace(/\s/g, "").replace(",", "."));

export function FinanceJobiPanel() {
  const [p, setP] = useState<FinancniPrehled | null>(null);
  const [chyba, setChyba] = useState<string | null>(null);
  const [servisy, setServisy] = useState<Servis[]>([]);
  const [nezaplacene, setNezaplacene] = useState<Nezaplacena[]>([]);
  const [prace, setPrace] = useState<string | null>(null);
  const [varka, setVarka] = useState<{ do: string; navrhy: NavrhFaktury[] } | null>(null);
  const [od, setOd] = useState(() => `${new Date().getFullYear()}-01-01`);
  const [doDne, setDoDne] = useState(isoDnes);
  // Ruční zápis platby (bez faktury – spáruje se podle VS, jinak do fronty).
  const [platba, setPlatba] = useState({ castka: "", prijato: isoDnes(), vs: "", klic: novyKlic() });
  // Jednorázové služby.
  const [jServis, setJServis] = useState("");
  const [jPolozky, setJPolozky] = useState<RadekPolozky[]>([prazdnaPolozka()]);
  const [jZpusob, setJZpusob] = useState<"samostatne" | "k_predplatnemu">("samostatne");
  const [jSplatnost, setJSplatnost] = useState("");
  const [jPoznamka, setJPoznamka] = useState("");
  const [jNahled, setJNahled] = useState<{ klic: string; castka: number; splatnost?: string } | null>(null);

  const [nasazeno, setNasazeno] = useState<boolean | null>(null);

  const nacti = useCallback(async () => {
    const ok = await fakturaceAutomatNasazena();
    setNasazeno(ok);
    if (!ok) return;
    try {
      setP(await nactiFinancniPrehled());
      setChyba(null);
    } catch (e) {
      setChyba(textChyby(e));
    }
    if (!supabase) return;
    // deno-lint-ignore no-explicit-any
    const sb = supabase as any;
    const [s, f] = await Promise.all([
      sb.rpc("jobi_faktury_servisy"),
      sb.from("jobi_faktury").select("id, cislo, castka, uhrazeno, service_id, stav, druh, odberatel").in("stav", ["vystavena", "odeslana"]).neq("druh", "opravna").order("cislo"),
    ]);
    if (!s.error && Array.isArray(s.data)) setServisy((s.data as Servis[]).map((x) => ({ serviceId: x.serviceId, nazev: x.nazev })).sort((a, b) => a.nazev.localeCompare(b.nazev, "cs")));
    if (!f.error) {
      setNezaplacene((f.data ?? []).map((x: { id: string; cislo: string; castka: number; uhrazeno: number; service_id: string | null; odberatel?: { nazev?: string } }) => ({
        id: x.id, cislo: x.cislo, castka: Number(x.castka), uhrazeno: Number(x.uhrazeno ?? 0), service_id: x.service_id, nazev: x.odberatel?.nazev ?? "",
      })));
    }
  }, []);

  useEffect(() => { void nacti(); }, [nacti]);

  const proved = useCallback(async (klic: string, akce: () => Promise<unknown>, hotovo?: string) => {
    setPrace(klic);
    try {
      await akce();
      if (hotovo) showToast(hotovo, "success");
      await nacti();
      return true;
    } catch (e) {
      showToast(textChyby(e), "error");
      return false;
    } finally {
      setPrace(null);
    }
  }, [nacti]);

  // ── Automat ────────────────────────────────────────────────────────────
  const nastavRezim = async (r: RezimAutomatu) => {
    if (!p || r === p.automat) return;
    if (r === "ostry") {
      const v = await nahledVarky().catch(() => null);
      const k = v?.navrhy.filter((n) => n.ok) ?? [];
      const text = k.length
        ? k.map((n) => `• ${n.nazev}: ${kc(n.castka ?? 0)} (${datum(n.od)}–${datum(n.do)}), vystaví se ${datum(n.vystavitDne)}`).join("\n")
        : "Žádná faktura v nejbližších 14 dnech.";
      if (!await zeptejSe(`Zapnout ostrou automatickou fakturaci?\n\nFaktury, e-maily zákazníkům a upomínky pak půjdou bez schvalování. Jen servisy se zapnutým „automat“ (interní a testovací nikdy).\n\nPrvní dávka (14 dní):\n${text}`)) return;
    }
    await proved("automat", () => nastavitAutomat(r), `Automat: ${POPIS_AUTOMATU[r].split(" –")[0]}.`);
  };

  const overit = async (ano: boolean) => {
    if (ano && !await zeptejSe("Potvrzujete, že údaje dodavatele (jméno, adresa, IČO, číslo účtu) a daňový režim „neplátce DPH“ jsou správné a ověřené? Bez toho nejde zapnout ostrý režim. Změna údajů potvrzení zruší.")) return;
    await proved("overit", () => overitUdajeDodavatele(ano), ano ? "Údaje dodavatele potvrzeny." : "Potvrzení zrušeno, ostrý režim vypnut.");
  };

  const ukazVarku = async () => {
    setPrace("varka");
    try {
      const v = await nahledVarky();
      setVarka({ do: v.do, navrhy: v.navrhy });
    } catch (e) {
      showToast(textChyby(e), "error");
    } finally {
      setPrace(null);
    }
  };

  // ── Platby ─────────────────────────────────────────────────────────────
  const zapsatPlatbu = async () => {
    const castka = cislo(platba.castka);
    if (!Number.isFinite(castka) || castka <= 0) { showToast("Neplatná částka.", "error"); return; }
    const ok = await proved("platba", async () => {
      const r = await prijmoutPlatbu({ castka, prijato: platba.prijato, vs: platba.vs.trim() || null, klic: platba.klic });
      showToast(r.opakovani ? "Tato platba už je zapsaná." : r.stav === "nesparovana" ? "Platba bez odpovídajícího VS – je ve frontě nespárovaných." : "Platba spárována.", r.stav === "nesparovana" ? "info" : "success");
    });
    if (ok) setPlatba({ castka: "", prijato: isoDnes(), vs: "", klic: novyKlic() });
  };

  const priradit = async (platbaId: string, cil: string) => {
    if (!cil) return;
    const [druh, id] = cil.split(":");
    await proved(`prirad:${platbaId}`, () => priraditPlatbu(platbaId, druh === "f" ? { fakturaId: id } : { serviceId: id }), "Platba přiřazena.");
  };

  const zrusit = async (platbaId: string) => {
    const duvod = window.prompt("Důvod zrušení platby (např. omylem zapsaná, vrácena odesílateli):")?.trim();
    if (!duvod) return;
    await proved(`zrus:${platbaId}`, () => zrusitPlatbu(platbaId, duvod), "Platba zrušena.");
  };

  const vratit = async (k: { serviceId: string; nazev: string; zustatek: number }) => {
    const t = window.prompt(`${k.nazev}: kolik z kreditu ${kc(k.zustatek)} jste vrátili na účet? (Převod udělejte v bance – tady se jen zapíše.)`, String(k.zustatek));
    if (t == null) return;
    const castka = cislo(t);
    if (!Number.isFinite(castka) || castka <= 0 || castka > k.zustatek) { showToast("Neplatná částka.", "error"); return; }
    const pozn = window.prompt("Poznámka (např. datum a účet vrácení):")?.trim() ?? "";
    await proved(`kredit:${k.serviceId}`, () => vratitKredit(k.serviceId, castka, pozn), "Vrácení kreditu zapsáno.");
  };

  // ── Jednorázové služby ────────────────────────────────────────────────
  const jData = useMemo(() => {
    const polozky: PolozkaJednorazova[] = jPolozky
      .filter((x) => x.nazev.trim() || x.cena.trim())
      .map((x) => ({ nazev: x.nazev.trim(), popis: x.popis.trim() || undefined, mnozstvi: cislo(x.mnozstvi), jednotka: x.jednotka.trim() || "ks", cena: cislo(x.cena) }));
    return { serviceId: jServis, polozky, zpusob: jZpusob, splatnost: jZpusob === "samostatne" ? jSplatnost || null : null, interniPoznamka: jPoznamka.trim() || null };
  }, [jServis, jPolozky, jZpusob, jSplatnost, jPoznamka]);
  const jKlic = JSON.stringify(jData);
  const jSoucet = jData.polozky.reduce((a, x) => a + (Number.isFinite(x.mnozstvi * x.cena) ? Math.round(x.mnozstvi * x.cena * 100) / 100 : 0), 0);

  const jNahledni = async () => {
    if (!jServis) { showToast("Vyberte servis.", "error"); return; }
    setPrace("jnahled");
    try {
      const r = await vystavitJednorazove({ ...jData, nanecisto: true }) as { castka: number; splatnost?: string };
      setJNahled({ klic: jKlic, castka: Number(r.castka), splatnost: r.splatnost });
    } catch (e) {
      setJNahled(null);
      showToast(textChyby(e), "error");
    } finally {
      setPrace(null);
    }
  };

  const jVystav = async () => {
    if (!jNahled || jNahled.klic !== jKlic) return;
    const nazev = servisy.find((s) => s.serviceId === jServis)?.nazev ?? "servis";
    const co = jZpusob === "samostatne" ? `Vystavit samostatnou fakturu ${kc(jNahled.castka)} pro ${nazev}? Vystavený doklad už nejde změnit.` : `Přidat ${kc(jNahled.castka)} na příští fakturu předplatného servisu ${nazev}?`;
    if (!await zeptejSe(co)) return;
    const ok = await proved("jvystav", async () => {
      const r = await vystavitJednorazove(jData) as { cislo?: string };
      showToast(r.cislo ? `Faktura ${r.cislo} vystavena. Odešlete ji v seznamu faktur (v ostrém režimu odejde sama).` : "Položky čekají na příští fakturu předplatného.", "success");
    });
    if (ok) { setJPolozky([prazdnaPolozka()]); setJPoznamka(""); setJSplatnost(""); setJNahled(null); }
  };

  // ── Vzhled ─────────────────────────────────────────────────────────────
  const border = "1px solid var(--border)";
  const pole: React.CSSProperties = { padding: "5px 8px", borderRadius: 8, border, background: "var(--panel)", color: "var(--text)", fontSize: 13, fontFamily: "inherit" };
  const tl: React.CSSProperties = { padding: "5px 9px", borderRadius: 8, border, background: "var(--panel)", color: "var(--text)", fontSize: 12, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" };
  const tlHlavni: React.CSSProperties = { ...tl, background: "var(--accent)", color: "var(--accent-fg, #fff)", borderColor: "transparent" };
  const zakazane = (styl: React.CSSProperties, ne: boolean): React.CSSProperties => (ne ? { ...styl, opacity: 0.45, cursor: "not-allowed" } : styl);
  const dlazdice: React.CSSProperties = { flex: "1 1 150px", padding: 12, borderRadius: 12, border, background: "var(--panel)" };
  const sekce: React.CSSProperties = { marginTop: 18, paddingTop: 14, borderTop: border };
  const nadpis: React.CSSProperties = { fontWeight: 800, fontSize: 13, marginBottom: 8, color: "var(--text)" };
  const male: React.CSSProperties = { fontSize: 12, color: "var(--muted)" };

  const maxPrijem = Math.max(1, ...(p?.prijmyMesice ?? []).map((m) => Number(m.predplatne) + Number(m.jednorazove)));

  if (nasazeno === false) {
    return (
      <Card>
        <div style={{ fontWeight: 950, fontSize: 14, marginBottom: 4, color: "var(--text)" }}>Finance Jobi</div>
        <div style={{ ...male, fontSize: 13 }}>Automatická fakturace čeká na nasazení databáze. Faktury zatím fungují postaru v panelu Faktury za Jobi.</div>
      </Card>
    );
  }

  return (
    <Card>
      <div style={{ fontWeight: 950, fontSize: 14, marginBottom: 4, color: "var(--text)" }}>Finance Jobi</div>
      <div style={{ ...male, fontSize: 13, maxWidth: 680, marginBottom: 12 }}>
        Příjmy z předplatného a jednorázových služeb, platby, kredity a automatická fakturace. Jednorázové služby se nepočítají do MRR/ARR. Pouze root owner.
      </div>
      {chyba && <div style={{ padding: 12, borderRadius: 10, border: "1px solid rgba(239,68,68,0.3)", background: "rgba(239,68,68,0.08)", fontSize: 13, marginBottom: 12 }}>{chyba}</div>}

      {p && (
        <>
          {/* Hlavní vypínač */}
          <div style={{ padding: 12, borderRadius: 12, border: `1px solid ${p.automat === "ostry" ? "#15803d" : "var(--border)"}`, display: "grid", gap: 8, marginBottom: 12 }}>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <b style={{ fontSize: 13 }}>Automatická fakturace</b>
              {(Object.keys(POPIS_AUTOMATU) as RezimAutomatu[]).map((r) => (
                <button key={r} type="button" aria-pressed={p.automat === r} disabled={prace !== null || (r === "ostry" && !p.udajeOvereny)}
                  style={zakazane(p.automat === r ? tlHlavni : tl, r === "ostry" && !p.udajeOvereny)} onClick={() => void nastavRezim(r)} title={r === "ostry" && !p.udajeOvereny ? "Nejdřív potvrďte údaje dodavatele" : POPIS_AUTOMATU[r]}>
                  {r === "vypnuto" ? "Vypnuto" : r === "nahled" ? "Náhled" : "Ostrý"}
                </button>
              ))}
              <span style={male}>{POPIS_AUTOMATU[p.automat]}</span>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", fontSize: 12 }}>
              {p.udajeOvereny
                ? <><span style={{ color: "var(--success-text)", fontWeight: 700 }}>Údaje dodavatele a daňový režim potvrzeny {datum(p.udajeOvereny)}</span><button type="button" style={tl} disabled={prace !== null} onClick={() => void overit(false)}>Zrušit potvrzení</button></>
                : <><span style={{ color: "var(--warning-text)", fontWeight: 700 }}>Před ostrým režimem ověřte údaje dodavatele (v panelu Faktury za Jobi) a daňový režim neplátce DPH.</span><button type="button" style={tl} disabled={prace !== null} onClick={() => void overit(true)}>Údaje jsou ověřené</button></>}
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <button type="button" style={tl} disabled={prace !== null} onClick={() => void ukazVarku()}>{prace === "varka" ? "Počítám…" : "Náhled dávky na 14 dní"}</button>
              <span style={male}>Nic nevystaví ani neodešle.</span>
            </div>
            {varka && (
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
                  <thead><tr>{["Servis", "Vystaví se", "Období", "Částka", "Položky", "Automat servisu"].map((h) => <th key={h} style={{ textAlign: "left", padding: "4px 6px", color: "var(--muted)", borderBottom: border }}>{h}</th>)}</tr></thead>
                  <tbody>
                    {varka.navrhy.length === 0 && <tr><td colSpan={6} style={{ padding: 6, color: "var(--muted)" }}>Do {datum(varka.do)} se nic nevystaví.</td></tr>}
                    {varka.navrhy.map((n) => (
                      <tr key={n.serviceId} style={{ opacity: n.ok ? 1 : 0.85 }}>
                        <td style={{ padding: "4px 6px" }}>{n.nazev}</td>
                        {n.ok ? (
                          <>
                            <td style={{ padding: "4px 6px" }}>{datum(n.vystavitDne)}</td>
                            <td style={{ padding: "4px 6px" }}>{datum(n.od)} – {datum(n.do)}{n.startPoUhrade ? " (od úhrady)" : ""}</td>
                            <td style={{ padding: "4px 6px", fontWeight: 700 }}>{kc(n.castka ?? 0)}</td>
                            <td style={{ padding: "4px 6px" }}>{(n.polozky ?? []).map((x) => x.nazev).join("; ")}</td>
                          </>
                        ) : <td colSpan={4} style={{ padding: "4px 6px", color: "var(--muted)" }}>{n.duvod}</td>}
                        <td style={{ padding: "4px 6px" }}>{n.automatServisu ? "ano" : "ne (jen ručně)"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Čísla */}
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <div style={dlazdice}><div style={male}>MRR</div><div style={{ fontSize: 20, fontWeight: 900 }}>{kc(p.mrr)}</div><div style={male}>{tvar(p.aktivniPredplatne.length, "aktivní předplatné", "aktivní předplatná", "aktivních předplatných")}</div></div>
            <div style={dlazdice}><div style={male}>ARR</div><div style={{ fontSize: 20, fontWeight: 900 }}>{kc(p.arr)}</div></div>
            <div style={dlazdice}><div style={male}>Přijato tento měsíc</div><div style={{ fontSize: 20, fontWeight: 900 }}>{kc(p.prijatoTentoMesic)}</div></div>
            <div style={dlazdice}><div style={male}>Vystaveno tento měsíc</div><div style={{ fontSize: 20, fontWeight: 900 }}>{kc(p.vystavenoTentoMesic.castka)}</div><div style={male}>{tvar(p.vystavenoTentoMesic.pocet, "doklad", "doklady", "dokladů")}</div></div>
            <div style={dlazdice}><div style={male}>Nezaplacené</div><div style={{ fontSize: 20, fontWeight: 900 }}>{kc(p.nezaplacene.castka)}</div><div style={male}>{tvar(p.nezaplacene.pocet, "faktura", "faktury", "faktur")}</div></div>
            <div style={{ ...dlazdice, borderColor: p.poSplatnosti.pocet > 0 ? "#b91c1c" : undefined }}><div style={male}>Po splatnosti</div><div style={{ fontSize: 20, fontWeight: 900, color: p.poSplatnosti.pocet > 0 ? "var(--danger-text)" : "var(--text)" }}>{kc(p.poSplatnosti.castka)}</div><div style={male}>{tvar(p.poSplatnosti.pocet, "faktura", "faktury", "faktur")}</div></div>
            <div style={dlazdice}><div style={male}>Očekávané příjmy 30 dní</div><div style={{ fontSize: 20, fontWeight: 900 }}>{kc(p.ocekavane30)}</div></div>
          </div>

          {/* Příjmy v čase */}
          <div style={sekce}>
            <div style={nadpis}>Přijaté platby po měsících</div>
            <div style={{ display: "grid", gap: 4 }}>
              {p.prijmyMesice.length === 0 && <div style={male}>Zatím žádné platby.</div>}
              {p.prijmyMesice.map((m) => {
                const pr = Number(m.predplatne), j = Number(m.jednorazove);
                return (
                  <div key={m.mesic} style={{ display: "grid", gridTemplateColumns: "70px 1fr 110px", gap: 8, alignItems: "center", fontSize: 12 }}>
                    <span style={{ color: "var(--muted)" }}>{m.mesic}</span>
                    <div style={{ display: "flex", height: 12, borderRadius: 4, overflow: "hidden", background: "var(--panel-2)" }} aria-label={`Předplatné ${kc(pr)}, jednorázové ${kc(j)}`}>
                      <div style={{ width: `${(pr / maxPrijem) * 100}%`, background: "var(--accent)" }} />
                      <div style={{ width: `${(j / maxPrijem) * 100}%`, background: "#d97706" }} />
                    </div>
                    <span style={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{kc(pr + j)}</span>
                  </div>
                );
              })}
              {p.prijmyMesice.length > 0 && <div style={male}><span style={{ color: "var(--accent)" }}>■</span> předplatné · <span style={{ color: "#d97706" }}>■</span> jednorázové služby</div>}
            </div>
          </div>

          {/* Platby */}
          <div style={sekce}>
            <div style={nadpis}>Zapsat přijatou platbu</div>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
              <input style={{ ...pole, width: 100 }} inputMode="decimal" placeholder="Částka" value={platba.castka} onChange={(e) => setPlatba((x) => ({ ...x, castka: e.target.value }))} aria-label="Částka" />
              <input style={pole} type="date" value={platba.prijato} onChange={(e) => setPlatba((x) => ({ ...x, prijato: e.target.value }))} aria-label="Datum připsání" />
              <input style={{ ...pole, width: 120 }} placeholder="VS" value={platba.vs} onChange={(e) => setPlatba((x) => ({ ...x, vs: e.target.value }))} aria-label="Variabilní symbol" />
              <button type="button" style={tlHlavni} disabled={prace !== null} onClick={() => void zapsatPlatbu()}>{prace === "platba" ? "Zapisuji…" : "Zapsat"}</button>
              <span style={male}>Spáruje se podle VS; přeplatek jde do kreditu, bez VS do nespárovaných.</span>
            </div>

            <div style={{ ...nadpis, marginTop: 14 }}>Nespárované platby ({p.nesparovane.length})</div>
            {p.nesparovane.length === 0 ? <div style={male}>Žádné.</div> : (
              <div style={{ display: "grid", gap: 6 }}>
                {p.nesparovane.map((x) => (
                  <div key={x.id} style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", fontSize: 12, padding: 8, borderRadius: 8, border }}>
                    <b>{kc(x.castka)}</b><span>{datum(x.prijato)}</span><span>VS {x.vs || "—"}</span>
                    {x.protiucet && <span style={male}>z {x.protiucet}</span>}
                    {x.zprava && <span style={male}>„{x.zprava}“</span>}
                    <select style={{ ...pole, fontSize: 12, marginLeft: "auto" }} defaultValue="" disabled={prace !== null} onChange={(e) => void priradit(x.id, e.target.value)} aria-label="Přiřadit platbu">
                      <option value="">Přiřadit…</option>
                      <optgroup label="K faktuře">
                        {nezaplacene.map((f) => <option key={f.id} value={`f:${f.id}`}>{f.cislo} · {f.nazev} · zbývá {kc(f.castka - f.uhrazeno)}</option>)}
                      </optgroup>
                      <optgroup label="Jako kredit servisu">
                        {servisy.map((s) => <option key={s.serviceId} value={`s:${s.serviceId}`}>{s.nazev}</option>)}
                      </optgroup>
                    </select>
                    <button type="button" style={tl} disabled={prace !== null} onClick={() => void zrusit(x.id)}>Zrušit</button>
                  </div>
                ))}
              </div>
            )}

            <div style={{ ...nadpis, marginTop: 14 }}>Kredity</div>
            {p.kredity.length === 0 ? <div style={male}>Žádný servis nemá kredit.</div> : (
              <div style={{ display: "grid", gap: 4 }}>
                {p.kredity.map((k) => (
                  <div key={k.serviceId} style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 12 }}>
                    <span style={{ flex: 1 }}>{k.nazev}</span><b>{kc(k.zustatek)}</b>
                    <button type="button" style={tl} disabled={prace !== null} onClick={() => void vratit(k)}>Vráceno na účet…</button>
                  </div>
                ))}
                <div style={male}>Kredit se automaticky odečte z příští faktury předplatného.</div>
              </div>
            )}
          </div>

          {/* Jednorázové služby */}
          <div style={sekce}>
            <div style={nadpis}>Jednorázová služba</div>
            <div style={{ display: "grid", gap: 8 }}>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <select style={pole} value={jServis} onChange={(e) => setJServis(e.target.value)} aria-label="Servis">
                  <option value="">Servis…</option>
                  {servisy.map((s) => <option key={s.serviceId} value={s.serviceId}>{s.nazev}</option>)}
                </select>
                <label style={{ fontSize: 12, display: "flex", gap: 4, alignItems: "center" }}>
                  <input type="radio" checked={jZpusob === "samostatne"} onChange={() => setJZpusob("samostatne")} /> samostatná faktura
                </label>
                <label style={{ fontSize: 12, display: "flex", gap: 4, alignItems: "center" }}>
                  <input type="radio" checked={jZpusob === "k_predplatnemu"} onChange={() => setJZpusob("k_predplatnemu")} /> přidat k příští faktuře předplatného
                </label>
                {jZpusob === "samostatne" && (
                  <label style={{ fontSize: 12, display: "flex", gap: 4, alignItems: "center" }}>
                    splatnost <input type="date" style={pole} value={jSplatnost} min={isoDnes()} onChange={(e) => setJSplatnost(e.target.value)} />
                  </label>
                )}
              </div>
              {jPolozky.map((x, i) => (
                <div key={i} style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                  <input style={{ ...pole, flex: "2 1 180px" }} placeholder="Název" value={x.nazev} onChange={(e) => setJPolozky((a) => a.map((y, j) => (j === i ? { ...y, nazev: e.target.value } : y)))} aria-label="Název položky" />
                  <input style={{ ...pole, flex: "3 1 220px" }} placeholder="Popis (nepovinný)" value={x.popis} onChange={(e) => setJPolozky((a) => a.map((y, j) => (j === i ? { ...y, popis: e.target.value } : y)))} aria-label="Popis položky" />
                  <input style={{ ...pole, width: 60 }} inputMode="decimal" value={x.mnozstvi} onChange={(e) => setJPolozky((a) => a.map((y, j) => (j === i ? { ...y, mnozstvi: e.target.value } : y)))} aria-label="Množství" />
                  <input style={{ ...pole, width: 50 }} value={x.jednotka} onChange={(e) => setJPolozky((a) => a.map((y, j) => (j === i ? { ...y, jednotka: e.target.value } : y)))} aria-label="Jednotka" />
                  <input style={{ ...pole, width: 90 }} inputMode="decimal" placeholder="Cena / j." value={x.cena} onChange={(e) => setJPolozky((a) => a.map((y, j) => (j === i ? { ...y, cena: e.target.value } : y)))} aria-label="Cena za jednotku" />
                  {jPolozky.length > 1 && <button type="button" style={tl} onClick={() => setJPolozky((a) => a.filter((_, j) => j !== i))} aria-label="Odebrat položku">×</button>}
                </div>
              ))}
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <button type="button" style={tl} disabled={jPolozky.length >= 50} onClick={() => setJPolozky((a) => [...a, prazdnaPolozka()])}>+ Položka</button>
                <input style={{ ...pole, flex: "1 1 240px" }} placeholder="Interní poznámka (zákazník ji neuvidí)" value={jPoznamka} onChange={(e) => setJPoznamka(e.target.value)} aria-label="Interní poznámka" />
                <span style={{ fontWeight: 700, fontSize: 13 }}>Celkem {kc(jSoucet)}</span>
                <span style={male}>Neplátce DPH · bez roční slevy · neopakuje se</span>
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <button type="button" style={tl} disabled={prace !== null} onClick={() => void jNahledni()}>{prace === "jnahled" ? "Kontroluji…" : "Náhled"}</button>
                <button type="button" style={zakazane(tlHlavni, prace !== null || !jNahled || jNahled.klic !== jKlic)} disabled={prace !== null || !jNahled || jNahled.klic !== jKlic} onClick={() => void jVystav()}>
                  {jZpusob === "samostatne" ? "Vystavit fakturu" : "Přidat k předplatnému"}
                </button>
                {jNahled && jNahled.klic === jKlic && <span style={male}>Náhled v pořádku: {kc(jNahled.castka)}{jNahled.splatnost ? `, splatnost ${datum(jNahled.splatnost)}` : ""}.</span>}
                {jNahled && jNahled.klic !== jKlic && <span style={{ ...male, color: "var(--warning-text)" }}>Po úpravě znovu klikněte na Náhled.</span>}
              </div>
            </div>
            {p.jednorazoveCekaji.length > 0 && (
              <div style={{ marginTop: 10, display: "grid", gap: 4 }}>
                <div style={{ ...male, fontWeight: 700 }}>Čeká na příští fakturu předplatného</div>
                {p.jednorazoveCekaji.map((j) => (
                  <div key={j.id} style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 12 }}>
                    <span style={{ flex: 1 }}>{j.nazev}: {j.polozka}{j.interniPoznamka ? <span style={male}> · {j.interniPoznamka}</span> : null}</span>
                    <b>{kc(j.castka)}</b>
                    <button type="button" style={tl} disabled={prace !== null} onClick={async () => { if (await zeptejSe(`Odebrat „${j.polozka}“ z fronty?`)) void proved(`jzrus:${j.id}`, () => zrusitJednorazove(j.id), "Položka odebrána."); }}>Odebrat</button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Chyby e-mailů */}
          {p.emailyChyby.length > 0 && (
            <div style={sekce}>
              <div style={{ ...nadpis, color: "var(--danger-text)" }}>E-maily, které se nepodařilo odeslat</div>
              {p.emailyChyby.map((e) => (
                <div key={`${e.fakturaId}:${e.druh}`} style={{ fontSize: 12 }}>
                  {e.cislo} · {e.druh} · {e.pokusy}× · <span style={male}>{e.chyba}</span>
                </div>
              ))}
              <div style={male}>Po 5 pokusech se automat vzdá – fakturu pošlete ručně tlačítkem Odeslat.</div>
            </div>
          )}

          {/* Export */}
          <div style={sekce}>
            <div style={nadpis}>Export pro účetnictví</div>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
              <input type="date" style={pole} value={od} onChange={(e) => setOd(e.target.value)} aria-label="Od" />
              <span>–</span>
              <input type="date" style={pole} value={doDne} onChange={(e) => setDoDne(e.target.value)} aria-label="Do" />
              <button type="button" style={tl} disabled={prace !== null || !od || !doDne || od > doDne}
                onClick={() => void proved("export", () => exportUcetnictvi(od, doDne))}>
                {prace === "export" ? "Připravuji…" : "Stáhnout CSV (faktury a platby)"}
              </button>
            </div>
          </div>

          {/* Audit */}
          <div style={sekce}>
            <div style={nadpis}>Historie a audit</div>
            <div style={{ display: "grid", gap: 2, maxHeight: 260, overflowY: "auto", fontSize: 12 }}>
              {p.audit.length === 0 && <div style={male}>Zatím nic.</div>}
              {p.audit.map((a, i) => (
                <div key={i} style={{ display: "grid", gridTemplateColumns: "130px 160px 1fr", gap: 8 }}>
                  <span style={male}>{new Date(a.at).toLocaleString("cs-CZ")}</span>
                  <span>{POPIS_AKCE[a.akce] ?? a.akce}</span>
                  <span style={male}>{[a.servis, a.kdo, shrnuti(a.data)].filter(Boolean).join(" · ")}</span>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </Card>
  );
}

/** Krátké shrnutí dat auditu (částka, číslo, režim…) bez syrového JSON. */
function shrnuti(d: Record<string, unknown> | null): string {
  if (!d) return "";
  const c: string[] = [];
  for (const k of ["cislo", "faktura", "castka", "vs", "zdroj", "plan", "z", "na", "rezim", "duvod", "chyba"]) {
    const v = d[k];
    if (v == null || typeof v === "object") continue;
    c.push(k === "castka" ? kc(Number(v)) : k === "z" ? `z ${v}` : k === "na" ? `na ${v}` : String(v));
  }
  return c.join(", ");
}
