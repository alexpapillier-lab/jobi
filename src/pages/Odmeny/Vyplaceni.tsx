import { zeptejSe } from "../../lib/potvrzeni";
import { useCallback, useEffect, useState } from "react";
import { supabase } from "../../lib/supabaseClient";
import { Button } from "../../components/ui";
import { showToast } from "../../components/Toast";
import type { ClenServisu } from "../../hooks/useClenoveServisu";
import { mesicOdmen, nazevMesice } from "../../lib/odmeny";
import { dalsiNevyplaceneMesice, lzeVyplatit, posledniVyplata, radkyVyplaceni, zbyvaVyplatit, type RadekVyplaty } from "../../lib/odmenyVyplaty";
import { nactiPokladny, type Pokladna } from "../../lib/pokladna";
import { Sekce } from "./Casti";
import { Rozpis } from "./Rozpis";
import { VyplatitDialog } from "./VyplatitDialog";
import { border, odkaz, popisek } from "./styly";
import { datum, kc, odmen } from "./typy";
import type { StavOdmen } from "./useOdmenyData";
import type { AkceOdmen } from "./useOdmenyAkce";
import { tr } from "../../i18n/preklad";

const seZnamenkem = (n: number) => `${n > 0 ? "+" : ""}${kc(n)}`;
const mesice = (klice: string[]) => klice.map((k) => mesicOdmen(k, true)).join(", ");

/**
 * Karta správce: komu kolik za měsíc vyplatit. Vyplácí se za celý servis
 * (bez ohledu na pobočku v liště). Klik na jméno rozbalí jeho odměny.
 */
export function Vyplaceni({ stav, tentoMesic, clenove, akce, nacti, otevriZakazku, onMesic, pokladnaDostupna, pobockaId, pobockaNazev }: {
  stav: StavOdmen;
  tentoMesic: string;
  clenove: ClenServisu[];
  akce: AkceOdmen;
  nacti: () => Promise<void>;
  otevriZakazku: (ticketId: string) => void;
  onMesic: (mesic: string) => void;
  pokladnaDostupna: boolean;
  pobockaId: string | null;
  pobockaNazev: string | null;
}) {
  const { celek, vyplaty, mesic, serviceId } = stav;
  const [rozbaleny, setRozbaleny] = useState<string | null>(null);
  const [vyplacim, setVyplacim] = useState<RadekVyplaty[] | null>(null);
  const [ukladam, setUkladam] = useState(false);
  const [pokladny, setPokladny] = useState<Pokladna[]>([]);

  useEffect(() => {
    if (!pokladnaDostupna) return;
    let zruseno = false;
    void nactiPokladny(serviceId)
      .then((p) => { if (!zruseno) setPokladny(p.filter((x) => !x.archivovana)); })
      .catch(() => { if (!zruseno) setPokladny([]); });
    return () => { zruseno = true; };
  }, [serviceId, pokladnaDostupna]);

  const jmena = new Map(clenove.map((c) => [c.userId, c.jmeno]));
  const radky = radkyVyplaceni(mesic, celek.mesice, vyplaty, jmena);
  const kVyplaceni = radky.filter(lzeVyplatit);
  const zbyva = zbyvaVyplatit(radky);
  const jinde = dalsiNevyplaceneMesice(mesic, tentoMesic, celek.mesice, vyplaty);

  const vyplatit = useCallback(async (komu: RadekVyplaty[], pokladnaId: string | null) => {
    if (!supabase) return;
    setUkladam(true);
    // deno-lint-ignore no-explicit-any
    const { error } = await (supabase as any).rpc("odmeny_vyplatit", {
      p_service_id: serviceId,
      p_obdobi: mesic,
      p_polozky: komu.map((r) => ({ userId: r.userId, castka: r.kVyplaceni })),
      p_pokladna_id: pokladnaId,
      p_popis_obdobi: nazevMesice(mesic).toLowerCase(),
    });
    setUkladam(false);
    if (error) { showToast(tr("Vyplacení selhalo: {message}", { message: error.message }), "error"); void nacti(); return; }
    setVyplacim(null);
    showToast(komu.length === 1
      ? pokladnaId ? tr("{jmeno}: vyplaceno a zapsáno do pokladny.", { jmeno: komu[0].jmeno }) : tr("{jmeno}: vyplaceno.", { jmeno: komu[0].jmeno })
      : pokladnaId ? tr("Vyplaceno {n} lidem a zapsáno do pokladny.", { n: komu.length }) : tr("Vyplaceno {n} lidem.", { n: komu.length }), "success");
    void nacti();
  }, [serviceId, mesic, nacti]);

  const zrusit = useCallback(async (r: RadekVyplaty) => {
    if (!supabase || !r.userId || !r.vyplata) return;
    const sPokladnou = r.vyplata.pokladnaPohybId ? ` ${tr("Výdej v pokladně se stornuje.")}` : "";
    if (!await zeptejSe(`${tr("Zrušit vyplacení pro {jmeno} za {mesic} ({castka})?", { jmeno: r.jmeno, mesic: mesicOdmen(mesic, true), castka: kc(r.vyplata.castka) })}${sPokladnou} ${tr("Odměny se odemknou a spočítají podle dnešních pravidel.")}`)) return;
    // deno-lint-ignore no-explicit-any
    const { data: storno, error } = await (supabase as any).rpc("odmeny_vyplatu_zrusit", { p_service_id: serviceId, p_user_id: r.userId, p_obdobi: mesic });
    if (error) { showToast(tr("Zrušení selhalo: {message}", { message: error.message }), "error"); void nacti(); return; }
    showToast(storno ? tr("Vyplacení zrušeno, výdej v pokladně stornován.") : tr("Vyplacení zrušeno."), "success");
    void nacti();
  }, [serviceId, mesic, nacti]);

  const smazatPrevod = useCallback(async (r: RadekVyplaty) => {
    if (!supabase || !r.userId) return;
    const v = posledniVyplata(r.userId, vyplaty);
    if (!v) return;
    if (!await zeptejSe(tr("Smazat převod {prevod} pro {jmeno}? Do další výplaty se nezapočte.", { prevod: seZnamenkem(r.prevod), jmeno: r.jmeno }))) return;
    // deno-lint-ignore no-explicit-any
    const { error } = await (supabase as any).from("odmeny_vyplaty")
      .update({ odepsano: Math.round((v.odepsano + r.prevod) * 100) / 100 })
      .eq("service_id", serviceId).eq("user_id", v.userId).eq("obdobi", v.obdobi);
    if (error) { showToast(tr("Uložení selhalo: {message}", { message: error.message }), "error"); return; }
    showToast(tr("Převod smazán."), "success");
    void nacti();
  }, [serviceId, vyplaty, nacti]);

  const odkazPrevod = (r: RadekVyplaty) => (
    <button type="button" onClick={() => void smazatPrevod(r)} style={{ ...odkaz, fontWeight: 500, textDecoration: "underline", marginLeft: 8 }}>{tr("Smazat převod")}</button>
  );

  return (
    <Sekce
      dataTour="odmeny-vyplaceni"
      nadpis={tr("Vyplácení za {mesic}", { mesic: mesicOdmen(mesic, true) })}
      popis={(
        <>
          <span data-testid="vyplaceni-souhrn" style={{ fontSize: 14, fontWeight: 800, color: "var(--text)" }}>
            {zbyva > 0 ? tr("Zbývá vyplatit {castka}", { castka: kc(zbyva) }) : radky.some((r) => r.vyplata) && kVyplaceni.length === 0 ? tr("✓ Všechno vyplaceno") : tr("Není co vyplácet")}
          </span>
          {radky.some((r) => r.vyplata) && (
            <span data-testid="vyplaceni-uzavreno"> · {kVyplaceni.length === 0 ? tr("měsíc je uzavřený, změna pravidel jeho částky nezmění") : tr("vyplacené odměny jsou uzavřené, změna pravidel je nezmění")}</span>
          )}
          {mesic === tentoMesic && <span> {tr("· měsíc ještě běží")}</span>}
          {pobockaNazev && <span> {tr("· vyplácí se za celý servis, ne jen za pobočku {pobocka}", { pobocka: pobockaNazev })}</span>}
        </>
      )}
      vpravo={kVyplaceni.length > 1 ? <Button size="sm" variant="primary" onClick={() => setVyplacim(kVyplaceni)}>{tr("Vyplatit všem ({pocet})", { pocet: kVyplaceni.length })}</Button> : undefined}
    >
      {jinde.length > 0 && (
        <div data-testid="vyplaceni-jinde" style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", fontSize: 13 }}>
          <span>{tr("Nevyplaceno je i:")}</span>
          {jinde.map((m) => <Button key={m} size="sm" variant="soft" onClick={() => onMesic(m)}>{mesicOdmen(m)}</Button>)}
        </div>
      )}
      {radky.length === 0 && <div style={{ ...popisek, padding: "4px 2px" }}>{tr("Za tenhle měsíc zatím nikdo odměnu nemá.")}</div>}
      {radky.map((r) => {
        const klic = r.userId ?? "";
        const otevreno = rozbaleny === klic;
        const ceka = celek.cekajiciNaZapocteni.filter((c) => !c.vyrazeno && (c.userId ?? "") === klic);
        return (
          <div key={klic || "nikdo"} data-testid="vyplaceni-radek" data-vyplaceno={r.vyplata ? "ano" : "ne"} style={{ border, borderRadius: 12, background: "var(--panel)", minWidth: 0 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", padding: "10px 12px" }}>
              <button type="button" aria-expanded={otevreno} onClick={() => setRozbaleny(otevreno ? null : klic)} style={{ flex: "1 1 160px", minWidth: 0, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", background: "transparent", border: "none", padding: 0, cursor: "pointer", fontFamily: "inherit", color: "var(--text)", textAlign: "left" }}>
                <span aria-hidden style={{ width: 12, color: "var(--muted)", transform: otevreno ? "rotate(90deg)" : undefined }}>▸</span>
                <span style={{ fontWeight: 800, fontSize: 15 }}>{r.jmeno}</span>
                <span style={popisek}>{r.pocet} {odmen(r.pocet)}</span>
              </button>
              <span style={{ fontWeight: 900, fontSize: 17, whiteSpace: "nowrap", opacity: r.vyplata ? 0.85 : 1 }}>{kc(r.vyplata ? r.vyplata.castka : r.userId ? r.kVyplaceni : r.zaMesic)}</span>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 8, minWidth: 190, marginLeft: "auto" }}>
                {r.vyplata ? (
                  <>
                    <span style={{ fontSize: 13, fontWeight: 700 }}>{tr("✓ vyplaceno {datum}", { datum: datum(r.vyplata.vyplacenoAt) })}{r.vyplata.pokladnaPohybId ? <span style={popisek}> {tr("· z pokladny")}</span> : null}</span>
                    <Button size="sm" variant="ghost" onClick={() => void zrusit(r)}>{tr("Zpět", undefined, "zrušit vyplacení")}</Button>
                  </>
                ) : lzeVyplatit(r) ? (
                  <Button size="sm" variant="primary" onClick={() => setVyplacim([r])}>{r.kVyplaceni > 0 ? tr("Označit vyplaceno") : tr("Označit vyrovnáno")}</Button>
                ) : (
                  <span style={popisek}>{r.userId ? tr("nic k vyplacení") : tr("rozbalte a vyberte komu")}</span>
                )}
              </div>
            </div>
            {r.prevod !== 0 && (
              <div data-testid="vyplaceni-prevod" style={{ ...popisek, padding: "0 12px 10px 32px", lineHeight: 1.5 }}>
                {r.vyplata
                  ? tr("Po vyplacení se změnilo ({mesice}): {prevod} – přičte se k další výplatě.", { mesice: mesice(r.zMesicu), prevod: seZnamenkem(r.prevod) })
                  : tr("Za {mesic} {castka}, převod ({mesice}) {prevod}{preplatek}.", { mesic: mesicOdmen(mesic, true), castka: kc(r.zaMesic), mesice: mesice(r.zMesicu), prevod: seZnamenkem(r.prevod), preplatek: r.zaMesic + r.prevod < 0 ? ` – ${tr("přeplaceno, zbytek jde dál")}` : "" })}
                {odkazPrevod(r)}
              </div>
            )}
            {otevreno && (
              <div style={{ display: "grid", gap: 8, padding: 12, borderTop: border, minWidth: 0 }}>
                <Rozpis data={celek} filtr={klic} clenove={clenove} akce={akce} otevriZakazku={otevriZakazku} />
                {ceka.length > 0 && <div style={popisek}>{tr("Ještě čeká na vydání: {pocet} × celkem {castka}.", { pocet: ceka.length, castka: kc(ceka.reduce((s, c) => s + c.castka, 0)) })}</div>}
              </div>
            )}
          </div>
        );
      })}
      {vyplacim && (
        <VyplatitDialog
          mesic={mesic}
          radky={vyplacim}
          mesicBezi={mesic >= tentoMesic}
          pokladny={pokladnaDostupna ? pokladny : []}
          vychoziPokladnaId={pokladny.find((p) => p.branchId === pobockaId)?.id ?? null}
          ukladam={ukladam}
          onZavrit={() => setVyplacim(null)}
          onPotvrdit={(pokladnaId) => void vyplatit(vyplacim, pokladnaId)}
        />
      )}
    </Sekce>
  );
}
