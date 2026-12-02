import { nazevMesice, zamestnanecMesice, type ClovekOdmeny } from "../../lib/odmeny";
import { dlazdice, pole, popisek, tabulka, td, th, velke } from "./styly";
import { kc, odmen, type Prehled } from "./typy";

/** Vítěz každého měsíce z posledních 12 (podle dat, která volající smí vidět). */
function sinSlavy(data: Prehled) {
  const podleMesice = new Map<string, ClovekOdmeny[]>();
  for (const m of data.mesice) {
    const l = podleMesice.get(m.mesic) ?? [];
    l.push({ userId: m.userId, jmeno: m.jmeno, pocet: m.pocet, castka: m.castka });
    podleMesice.set(m.mesic, l);
  }
  return [...podleMesice.entries()]
    .sort(([a], [b]) => (a < b ? 1 : -1))
    .map(([klic, lide]) => ({ klic, vitezove: zamestnanecMesice(lide), celkem: lide.reduce((s, l) => s + l.castka, 0) }));
}

export function Zebricek({ data, mesic, zaPobocku, onVybratCloveka, onMesic }: {
  data: Prehled;
  mesic: string;
  zaPobocku: string;
  /** Klik na člověka v žebříčku otevře rozpis jen s jeho odměnami. */
  onVybratCloveka: (userId: string) => void;
  onMesic: (mesic: string) => void;
}) {
  const vitezove = zamestnanecMesice(data.lide);
  const celkem = data.lide.reduce((s, l) => s + l.castka, 0);
  const moje = data.lide.find((l) => l.userId && l.userId === data.ja) ?? null;
  const sin = sinSlavy(data);
  return (
    <>
      <div data-tour="odmeny-dlazdice" style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
        <div style={{ ...dlazdice, borderColor: vitezove.length > 0 ? "var(--accent)" : undefined, background: vitezove.length > 0 ? "var(--accent-soft)" : "var(--panel)" }}>
          <div style={popisek}>{vitezove.length > 1 ? "Zaměstnanci měsíce" : "Zaměstnanec měsíce"}{zaPobocku}</div>
          <div style={{ ...velke, whiteSpace: "normal" }}>{vitezove.length > 0 ? `🏆 ${vitezove.map((v) => v.jmeno).join(" a ")}` : "—"}</div>
          <div style={popisek}>{vitezove.length > 0 ? `${kc(vitezove[0].castka)} · ${vitezove[0].pocet} ${odmen(vitezove[0].pocet)}` : "zatím nikdo nemá odměnu"}</div>
        </div>
        <div style={dlazdice}>
          <div style={popisek}>Celkem odměn za měsíc</div>
          <div style={velke}>{kc(celkem)}</div>
          <div style={popisek}>
            {data.lide.filter((l) => l.userId).length} lidí · {data.radky.filter((r) => !r.vyrazeno && r.nabidnuto).length} oprav
            {data.rucni.some((r) => r.stav === "schvaleno") ? ` · ${data.rucni.filter((r) => r.stav === "schvaleno").length} ručních` : ""}
          </div>
        </div>
        <div style={dlazdice}>
          <div style={popisek}>Moje odměny</div>
          <div style={velke}>{kc(moje?.castka ?? 0)}</div>
          <div style={popisek}>{moje ? `${moje.pocet} ${odmen(moje.pocet)}` : "zatím žádná odměna"}</div>
        </div>
      </div>

      <div data-tour="odmeny-zebricek" style={tabulka}>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead>
            <tr>{["#", "Kdo", "Počet", "Odměna"].map((h) => <th key={h} style={th}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {data.lide.map((l, i) => {
              const vitez = vitezove.some((x) => x.userId === l.userId && !!l.userId);
              return (
                <tr key={l.userId ?? "nikdo"} style={{ cursor: "pointer" }} title="Ukázat jeho odměny v rozpisu" onClick={() => onVybratCloveka(l.userId ?? "")}>
                  <td style={{ ...td, color: "var(--muted)" }}>{i + 1}.</td>
                  <td style={{ ...td, fontWeight: 700 }}>{vitez ? "🏆 " : ""}{l.jmeno}{!l.userId && <span style={{ ...popisek, marginLeft: 6 }}>– nejde určit, komu</span>}</td>
                  <td style={td}>{l.pocet}{l.pocetRucnich > 0 && <span style={{ ...popisek, marginLeft: 6 }} title="Z toho ručně přidaných odměn">({l.pocetRucnich} ručně)</span>}</td>
                  <td style={{ ...td, fontWeight: 700 }}>{kc(l.castka)}</td>
                </tr>
              );
            })}
            {data.lide.length === 0 && (
              <tr><td colSpan={4} style={{ padding: 16, textAlign: "center", color: "var(--muted)" }}>V tomto měsíci zatím žádná odměna.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {sin.length > 0 && (
        <div>
          <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 8 }}>Síň slávy</div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {sin.map((m) => (
              <button key={m.klic} type="button" onClick={() => onMesic(m.klic)} style={{ ...pole, cursor: "pointer", textAlign: "left", minWidth: 150, borderColor: m.klic === mesic ? "var(--accent)" : "var(--border)" }}>
                <div style={popisek}>{nazevMesice(m.klic)}</div>
                <div style={{ fontWeight: 800 }}>{m.vitezove.length > 0 ? `🏆 ${m.vitezove.map((v) => v.jmeno).join(", ")}` : "—"}</div>
                <div style={popisek}>{m.vitezove.length > 0 ? kc(m.vitezove[0].castka) : "bez odměn"} · celkem {kc(m.celkem)}</div>
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
