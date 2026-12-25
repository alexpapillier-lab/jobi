import { useEffect, useState } from "react";
import { supabase } from "../../lib/supabaseClient";
import { Button } from "../../components/ui";
import { jeStornoStav } from "../../lib/stornoStav";
import { mesicOdmen, oznaceneOpravySPravidlem } from "../../lib/odmeny";
import { Sekce } from "./Casti";
import { border, odkaz, pole, popisek, upozorneni } from "./styly";
import { datum, kc, type Prehled } from "./typy";
import type { AkceOdmen } from "./useOdmenyAkce";
import { tr } from "../../i18n/preklad";
import { nactiPodleId } from "../../lib/fetchAllPages";

/** Ruční odměny čekající na schválení. Zobrazuje se, jen když je co ukázat. */
export function KeSchvaleni({ data, akce, cekajiciJinde, otevriZakazku }: {
  data: Prehled;
  akce: AkceOdmen;
  /** Věta o čekajících odměnách v jiné pobočce. */
  cekajiciJinde: string | null;
  otevriZakazku: (ticketId: string) => void;
}) {
  /** Odměna, u které správce právě píše důvod zamítnutí. */
  const [zamitam, setZamitam] = useState<{ id: string; duvod: string } | null>(null);
  /* Ruční odměna k zakázce, na které je oprava se stejným pravidlem označená
     „Nabídnuto navíc“, by byla dvojí (počítá se sama). Výsledek patří k jedné
     odpovědi serveru (`pro`), po obnovení se počítá znovu. */
  const [dvojiU, setDvojiU] = useState<{ pro: Prehled | null; mapa: Map<string, string[]> }>({ pro: null, mapa: new Map() });
  useEffect(() => {
    if (!supabase) return;
    const sZakazkou = data.cekajici.filter((r) => r.ticketId);
    if (sZakazkou.length === 0) return;
    let zruseno = false;
    const ids = [...new Set(sZakazkou.map((r) => r.ticketId!))];
    void (async () => {
      // deno-lint-ignore no-explicit-any
      const sb = supabase as any;
      const [{ data: t }, { data: u }] = await Promise.all([
        nactiPodleId<Record<string, unknown>>(ids, (d) => sb.from("tickets").select("id, status, performed_repairs").in("id", d)),
        nactiPodleId<Record<string, unknown>>(ids, (d) => sb.from("odmeny_upravy").select("ticket_id, polozka_id, nabidnuto, vyrazeno").in("ticket_id", d)),
      ]);
      if (zruseno) return;
      const zakazky = new Map(((t ?? []) as Record<string, unknown>[]).map((z) => [String(z.id), z]));
      const upravy = ((u ?? []) as Record<string, unknown>[]).map((x) => ({
        ticketId: String(x.ticket_id ?? ""),
        polozkaId: String(x.polozka_id ?? ""),
        nabidnuto: typeof x.nabidnuto === "boolean" ? x.nabidnuto : null,
        vyrazeno: x.vyrazeno === true,
      }));
      const mapa = new Map<string, string[]>();
      for (const r of sZakazkou) {
        const z = zakazky.get(r.ticketId!);
        if (!z || jeStornoStav(typeof z.status === "string" ? z.status : null)) continue;
        const nazvy = oznaceneOpravySPravidlem(z.performed_repairs, data.pravidla, r.pravidloId, upravy.filter((x) => x.ticketId === r.ticketId));
        if (nazvy && nazvy.length > 0) mapa.set(r.id, nazvy);
      }
      setDvojiU({ pro: data, mapa });
    })();
    return () => { zruseno = true; };
  }, [data]);

  const cekaji = data.cekajici;
  if (cekaji.length === 0 && !cekajiciJinde) return null;
  const autoSchvaleni = new Set(data.autoSchvaleni);

  return (
    <Sekce
      dataTour="odmeny-ke-schvaleni"
      nadpis={data.admin ? tr("Ke schválení") : tr("Čeká na schválení")}
      pocet={cekaji.length}
      zvyraznit={cekaji.length > 0}
      popis={data.admin ? tr("Ruční odměny od zaměstnanců. Započtou se až po schválení.") : tr("Započtou se, až je majitel nebo správce schválí.")}
    >
      {cekajiciJinde && <div data-testid="odmeny-cekajici-jinde" style={{ ...popisek, padding: "0 2px" }}>{cekajiciJinde}</div>}
      {cekaji.map((r) => {
        const dvoji = dvojiU.pro === data ? dvojiU.mapa.get(r.id) : undefined;
        return (
          <div key={r.id} style={{ display: "flex", gap: 10, alignItems: "flex-start", flexWrap: "wrap", padding: "10px 12px", borderRadius: 10, background: "var(--panel)", border }}>
            <div style={{ flex: "1 1 260px", minWidth: 0, fontSize: 13, display: "grid", gap: 3 }}>
              <div>
                <b>{r.jmeno}</b> · {r.pravidlo} · <b>{kc(r.castka)}</b>
                {r.zaklad !== null && <span style={popisek}> ({tr("z {castka}", { castka: kc(r.zaklad) })})</span>}
                <span style={popisek}> {tr("· za {obdobi}", { obdobi: mesicOdmen(r.obdobi, true) })}</span>
              </div>
              <div style={popisek}>
                {tr("Zadal(a) {jmeno}", { jmeno: r.vytvorilJmeno ?? r.jmeno })}{r.createdAt ? ` ${datum(r.createdAt)}` : ""}
                {r.ticketId && (
                  <>
                    {` · ${tr("zakázka")} `}
                    <button type="button" onClick={() => otevriZakazku(r.ticketId!)} style={odkaz}>{r.kod ?? tr("otevřít")}</button>
                    {[r.zakaznik, r.zarizeni].some(Boolean) && ` ${[r.zakaznik, r.zarizeni].filter(Boolean).join(" · ")}`}
                  </>
                )}
              </div>
              {r.poznamka && <div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{tr("„{text}“", { text: r.poznamka })}</div>}
              {dvoji && dvoji.length > 0 && (
                <div role="alert" data-testid="schvaleni-dvoji" style={{ ...upozorneni, marginTop: 4 }}>
                  {tr("Pozor, dvojí odměna: na zakázce je {dvoji} s „Nabídnuto navíc“ – za to se odměna počítá sama. Nejspíš zamítnout.", { dvoji: dvoji.map((n) => tr("„{text}“", { text: n })).join(", ") })}
                </div>
              )}
              {data.admin && !autoSchvaleni.has(r.userId) && (
                <button type="button" onClick={() => void akce.zapniAutoSchvalovani(r.userId, r.jmeno)} style={{ ...odkaz, justifySelf: "start", fontWeight: 500, textDecoration: "underline" }}>
                  {tr("Tomuto člověku schvalovat automaticky")}
                </button>
              )}
            </div>
            <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
              {data.admin ? (
                zamitam?.id === r.id ? (
                  <>
                    <input value={zamitam.duvod} onChange={(e) => setZamitam({ id: r.id, duvod: e.target.value })} placeholder={tr("Důvod (nepovinné)")} aria-label={tr("Důvod zamítnutí")} style={{ ...pole, width: 180 }} autoFocus />
                    <Button size="sm" variant="danger" onClick={() => void akce.rozhodni(r, "zamitnuto", zamitam.duvod).then((ok) => { if (ok) setZamitam(null); })}>{tr("Zamítnout")}</Button>
                    <Button size="sm" variant="ghost" onClick={() => setZamitam(null)}>{tr("Zpět")}</Button>
                  </>
                ) : (
                  <>
                    <Button size="sm" variant="primary" onClick={() => void akce.rozhodni(r, "schvaleno")}>{tr("Schválit")}</Button>
                    <Button size="sm" variant="soft" onClick={() => setZamitam({ id: r.id, duvod: dvoji?.length ? tr("Dvojí odměna – oprava je na zakázce označená Nabídnuto navíc") : "" })}>{tr("Zamítnout")}</Button>
                  </>
                )
              ) : (
                r.vytvoril === data.ja && <Button size="sm" variant="ghost" onClick={() => void akce.smazRucni(r)}>{tr("Smazat")}</Button>
              )}
            </div>
          </div>
        );
      })}
    </Sekce>
  );
}
