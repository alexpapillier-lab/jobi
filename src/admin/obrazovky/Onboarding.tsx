/**
 * Analytika → Onboarding. Doložitelná část: dnešní stav servisů v krocích
 * (ne historická konverze – časy splnění kroků se neukládají). Kroky jsou
 * stejné jako karta První kroky v aplikaci.
 */
import { useMemo } from "react";
import type { AdminData } from "../data";
import type { SouhrnServisu } from "../prehled";
import { sestavHash } from "../smerovani";
import { cislo } from "../format";
import { Prazdno, Skelet } from "../ui";
import { onboardingKroky } from "../../lib/onboardingKroky";
import { useOnboardingVsech } from "../analytika/hooky";
import { Konverze } from "../rust/Konverze";
import { useVstupCrm } from "../crm/proAnalytiku";

const POVINNE = ["firma", "zkratka", "kontakt"];

export function Onboarding({ souhrny, data }: { souhrny: SouhrnServisu[]; data: AdminData }) {
  const o = useOnboardingVsech(!!data.nacteno);
  const crm = useVstupCrm();
  const servisy = useMemo(() => souhrny.filter((s) => s.obchodni), [souhrny]);
  const vyhodnoceni = useMemo(() => {
    if (!o.data) return null;
    return servisy.map((s) => {
      const config = o.data!.config.get(s.id) ?? null;
      const kroky = config ? onboardingKroky({ config: config as never, zakazek: s.zakazky30 ?? 0, ukazkovych: 0, clenu: s.clenu ?? 0, jobiDocsBezi: false, desktop: false, odkazJobiDocs: "", sablonyUlozene: false }) : null;
      const chybi = kroky ? kroky.filter((k) => POVINNE.includes(k.id) && !k.hotovo).map((k) => k.label) : null;
      return { s, nastaveno: chybi ? chybi.length === 0 : null, chybi };
    });
  }, [o.data, servisy]);

  const kroky = vyhodnoceni ? [
    { nazev: "Obchodní servisy", pocet: vyhodnoceni.length, pozn: "bez interních, testovacích a vypnutých" },
    { nazev: "Základní nastavení hotové", pocet: vyhodnoceni.filter((v) => v.nastaveno).length, pozn: "údaje firmy, zkratka, kontakt" },
    { nazev: "Zakázka za posledních 30 dní", pocet: vyhodnoceni.filter((v) => v.nastaveno && (v.s.zakazky30 ?? 0) > 0).length, pozn: "z těch s hotovým nastavením" },
    { nazev: "Platí", pocet: vyhodnoceni.filter((v) => v.nastaveno && (v.s.zakazky30 ?? 0) > 0 && v.s.obchod === "platici").length, pozn: "aktivní měsíční platba" },
  ] : null;
  const max = Math.max(1, kroky?.[0].pocet ?? 1);
  const nedokoncene = (vyhodnoceni ?? []).filter((v) => v.nastaveno === false);

  return (
    <>
      <div className="ow-head"><div><h1>Onboarding</h1><p>Kde jsou servisy dnes a historická konverze z doložených časů (založení, první zakázka, platba). Čas splnění kroků První kroky hlásí aplikace servisů od 8. 12. 2026 (telemetrie); u dříve hotových servisů je to čas prvního hlášení.</p></div></div>
      <section className="ow-box">
        <div className="ow-box-hlava">Dnešní stav <span>{o.data ? `stav k ${o.data.nacteno.toLocaleTimeString("cs-CZ", { hour: "2-digit", minute: "2-digit" })}` : ""}</span></div>
        {o.chyba ? <Prazdno nadpis="Nastavení servisů se nepodařilo načíst">{o.chyba}</Prazdno>
          : !kroky ? <div style={{ padding: 14 }}><Skelet sirka={360} /></div>
          : kroky[0].pocet === 0 ? <Prazdno nadpis="Zatím žádný obchodní servis" />
          : kroky.map((k, i) => (
            <div key={k.nazev} className="ow-row ow-trychtyr">
              <span className="ow-row-text"><b>{k.nazev}</b><small>{k.pozn}</small></span>
              <span className="ow-podil" style={{ width: 260 }}><i style={{ width: `${(k.pocet / max) * 100}%` }} /></span>
              <span className="ow-num" style={{ width: 48, textAlign: "right", fontWeight: 600 }}>{cislo(k.pocet)}</span>
              <span className="ow-dim ow-num" style={{ width: 56, textAlign: "right" }}>{i === 0 ? "" : `${Math.round((k.pocet / max) * 100)} %`}</span>
            </div>
          ))}
        {o.data && !o.data.uplne && <div className="ow-box-pata ow-dim">Nastavení některých servisů se nenačetlo – jejich krok je „nedostupné“.</div>}
      </section>

      <section className="ow-box" style={{ marginTop: 16 }}>
        <div className="ow-box-hlava">Nedokončené základní nastavení <span>{nedokoncene.length}</span></div>
        {!vyhodnoceni ? <div style={{ padding: 14 }}><Skelet sirka={240} /></div>
          : nedokoncene.length === 0 ? <Prazdno nadpis="Všechny servisy mají základní nastavení">Údaje firmy, zkratku i kontakt mají všechny obchodní servisy.</Prazdno>
          : nedokoncene.map((v) => (
            <a key={v.s.id} className="ow-row" href={sestavHash({ sekce: "servisy", servis: v.s.id, zalozka: "analytika" })}>
              <span className="ow-row-text"><b>{v.s.nazev}</b><small>Chybí: {v.chybi!.join(" · ")}</small></span>
            </a>
          ))}
      </section>
      <Konverze souhrny={souhrny} data={data} crm={crm} />
    </>
  );
}
