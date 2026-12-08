/**
 * Zdraví všech servisů: načte vstupy (každý zvlášť – když jeden chybí, signály
 * z ostatních zůstanou a obrazovka řekne, co chybí) a spočítá signály.
 * Používá obrazovka Zdraví zákazníků i Měsíční report (stejný výpočet).
 */
import { useMemo } from "react";
import type { AdminData } from "../data";
import type { SouhrnServisu } from "../prehled";
import type { Kontext } from "../analytika/zdroj";
import { useOnboardingVsech } from "../analytika/hooky";
import { chybiZakladniNastaveni, otevreneChybyPoServisech, zdraviServisu, type VstupCrm, type ZdraviServisu } from "./model";
import { chybyPoServisech, nactiChyby, nactiFeedback, nactiMilniky, nactiPouziti, nactiTydenniRady, useNacteni } from "./data";

/** 70 týdnů: 12 týdnů základu + rok zpět na sezónnost. */
export const TYDNU_ZDRAVI = 70;

export function useZdravi(souhrny: readonly SouhrnServisu[], data: AdminData, kontext: Kontext, crm: VstupCrm = null) {
  const pripraveno = !!data.nacteno;
  const den = data.nacteno ? data.nacteno.toISOString().slice(0, 13) : null;
  const rady = useNacteni(pripraveno ? `rust:rady:${TYDNU_ZDRAVI}:${den}` : null, () => nactiTydenniRady(TYDNU_ZDRAVI));
  const milniky = useNacteni(pripraveno ? `rust:milniky:${den}` : null, () => nactiMilniky());
  const pouziti = useNacteni(pripraveno ? `rust:pouziti:vse:${den}` : null, () => nactiPouziti(null, null));
  const chyby = useNacteni(pripraveno ? `rust:chyby7:${den}` : null, () => { const ted = data.nacteno ?? new Date(); return nactiChyby(new Date(ted.getTime() - 7 * 86_400_000), ted); });
  const feedback = useNacteni(pripraveno ? `rust:feedback:${den}` : null, () => nactiFeedback());
  const onboarding = useOnboardingVsech(pripraveno);

  const casti = [
    { nazev: "týdenní aktivita", n: rady }, { nazev: "milníky servisů", n: milniky }, { nazev: "využití funkcí", n: pouziti },
    { nazev: "chyby za 7 dní", n: chyby }, { nazev: "Feedback Center", n: feedback },
  ];
  const nacitam = casti.some((c) => c.n.nacitam) || onboarding.nacitam;
  const neuplne = [
    ...casti.filter((c) => c.n.chyba).map((c) => `${c.nazev}: ${c.n.nenasazeno ? "na serveru chybí migrace" : c.n.chyba}`),
    ...(onboarding.chyba ? [`nastavení servisů: ${onboarding.chyba}`] : onboarding.data && !onboarding.data.uplne ? ["nastavení některých servisů se nenačetlo"] : []),
    ...(crm ? [] : ["otevřené požadavky z CRM (proud A zatím nepropojen)"]),
  ];

  const vysledek = useMemo<ZdraviServisu[] | null>(() => {
    if (nacitam || !data.nacteno) return null;
    const onb = onboarding.data ? new Map(souhrny.map((s) => { const c = onboarding.data!.config.get(s.id); return [s.id, c ? chybiZakladniNastaveni(c, s) : []]; })) : null;
    return souhrny.map((s) => zdraviServisu(s, {
      ted: data.nacteno!, rady: rady.data, milniky: milniky.data, pouziti: pouziti.data, onboardingChybi: onb,
      chyby7: chyby.data ? chybyPoServisech(chyby.data) : null, naroky: kontext.naroky,
      feedbackChyby: feedback.data ? otevreneChybyPoServisech(feedback.data.pozadavky, feedback.data.zdroje) : null, crm,
    }));
  }, [nacitam, data.nacteno, souhrny, rady.data, milniky.data, pouziti.data, chyby.data, feedback.data, onboarding.data, kontext.naroky, crm]);

  const obnov = () => { rady.obnov(); milniky.obnov(); pouziti.obnov(); chyby.obnov(); feedback.obnov(); onboarding.obnov(); };
  return { vysledek, neuplne, nacitam, obnov, milniky: milniky.data, pouziti: pouziti.data, feedback: feedback.data };
}
