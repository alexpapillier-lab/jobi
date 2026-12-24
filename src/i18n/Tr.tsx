import { Fragment, type ReactNode } from "react";
import { najdiPreklad } from "./preklad";

type Hodnota = ReactNode | ((obsah: ReactNode) => ReactNode);

const ZNACKA = /<(\w+)\s*\/>|<(\w+)>([\s\S]*?)<\/\2>|\{(\w+)\}/;

function sloz(text: string, hodnoty: Record<string, Hodnota>): ReactNode[] {
  const out: ReactNode[] = [];
  let zbytek = text;
  for (let i = 0; zbytek; i++) {
    const m = ZNACKA.exec(zbytek);
    if (!m) { out.push(zbytek); break; }
    if (m.index) out.push(zbytek.slice(0, m.index));
    const h = hodnoty[m[1] ?? m[2] ?? m[4]];
    // Neznámá značka zůstane jako text, ať je v překladu vidět.
    if (h === undefined) out.push(m[0]);
    else if (typeof h === "function") out.push(<Fragment key={i}>{h(m[3] !== undefined ? <>{sloz(m[3], hodnoty)}</> : null)}</Fragment>);
    else out.push(<Fragment key={i}>{h}</Fragment>);
    zbytek = zbytek.slice(m.index + m[0].length);
  }
  return out;
}

/**
 * Věta se značkami uvnitř. Překladatel dostane celou větu a značku si dá, kam
 * v jeho jazyce patří:
 *
 *   <Tr t="Klikněte na <b>Uložit</b>." b={(o) => <strong>{o}</strong>} />
 */
export function Tr({ t, vyznam, ...hodnoty }: { t: string; vyznam?: string; [jmeno: string]: Hodnota }) {
  return <>{sloz(najdiPreklad(t, vyznam) ?? t, hodnoty)}</>;
}
