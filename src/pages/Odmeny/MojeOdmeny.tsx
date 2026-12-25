import { useCallback, useState } from "react";
import { supabase } from "../../lib/supabaseClient";
import { formatCurrency } from "../../lib/invoiceMath";
import { Button } from "../../components/ui";
import { showPersistentToast, showToast } from "../../components/Toast";
import { mesicOdmen, posunKlicMesice, serverNeznaPobocku, sPobockou, type PravidloRucni } from "../../lib/odmeny";
import { prevodCloveka } from "../../lib/odmenyVyplaty";
import { Sekce } from "./Casti";
import { border, popisek, velke } from "./styly";
import { datum, kc, odmen } from "./typy";
import type { StavOdmen } from "./useOdmenyData";
import { tr } from "../../i18n/preklad";

/**
 * Karta člena: kolik mám, jestli je vyplaceno, a přidání odměny, která na
 * zakázce není. Částky jsou za celý servis (tak se i vyplácí).
 */
export function MojeOdmeny({ stav, tentoMesic, pobockaId, nacti, onPridat }: {
  stav: StavOdmen;
  tentoMesic: string;
  /** Pobočka z horní lišty: odměna bez zakázky patří do ní. */
  pobockaId: string | null;
  nacti: () => Promise<void>;
  /** Otevře dialog (poznámka, zakázka, procentní pravidlo). */
  onPridat: (pravidloId?: string) => void;
}) {
  const { celek, vyplaty, mesic, serviceId } = stav;
  const ja = celek.ja;
  const [ukladam, setUkladam] = useState<string | null>(null);
  const moje = celek.lide.find((l) => l.userId && l.userId === ja) ?? null;
  const ceka = celek.cekajiciNaZapocteni.filter((c) => !c.vyrazeno && !!c.userId && c.userId === ja).reduce((s, c) => s + c.castka, 0);
  const vyplata = (m: string) => vyplaty.find((v) => v.userId === ja && v.obdobi === m) ?? null;
  const prevod = ja ? prevodCloveka(ja, celek.mesice, vyplaty).castka : 0;
  const zamitnute = celek.rucni.filter((r) => r.userId === ja && r.stav === "zamitnuto").length;
  const minuly = posunKlicMesice(tentoMesic, -1);
  const minulyCastka = celek.mesice.find((m) => m.userId === ja && m.mesic === minuly)?.castka ?? 0;

  const stavVyplaty = (m: string, castka: number) => {
    const v = vyplata(m);
    if (v) return <b>{tr("✓ vyplaceno {datum} · {castka}", { datum: datum(v.vyplacenoAt), castka: kc(v.castka) })}</b>;
    if (castka > 0) return <span>{m === tentoMesic ? tr("Vyplatí se po skončení měsíce") : tr("zatím nevyplaceno")}</span>;
    return null;
  };

  /* Přidání jedním klikem: pravidlo v Kč, bez poznámky, do měsíce na stránce.
     Překlik se vezme zpět z hlášky (autor smí smazat i schválenou do 10 minut –
     politika v 20261009140000). Procentní pravidlo potřebuje cenu → dialog. */
  const rychlePridat = useCallback(async (p: PravidloRucni) => {
    if (!supabase) return;
    if (p.typ === "procento") { onPridat(p.id); return; }
    setUkladam(p.id);
    const zaklad = { p_service_id: serviceId, p_pravidlo_id: p.id, p_poznamka: null, p_obdobi: mesic, p_ticket_id: null, p_zaklad: null, p_user_id: null };
    // deno-lint-ignore no-explicit-any
    let { data: v, error } = await (supabase as any).rpc("odmeny_rucni_pridat", sPobockou(zaklad, pobockaId));
    // deno-lint-ignore no-explicit-any
    if (error && pobockaId && serverNeznaPobocku(error)) ({ data: v, error } = await (supabase as any).rpc("odmeny_rucni_pridat", zaklad));
    setUkladam(null);
    if (error) { showToast(tr("Přidání selhalo: {message}", { message: error.message }), "error"); return; }
    const id = typeof v?.id === "string" ? v.id : null;
    const text = `${p.nazev} · ${formatCurrency(Number(v?.castka ?? p.hodnota))} – ${v?.stav === "schvaleno" ? tr("přidáno") : tr("odesláno ke schválení")}.`;
    void nacti();
    if (!id) { showToast(text, "success"); return; }
    showPersistentToast(text, "success", {
      actionLabel: tr("Vzít zpět"),
      onAction: () => {
        void (async () => {
          // deno-lint-ignore no-explicit-any
          const { data: smazane, error: e2 } = await (supabase as any).from("odmeny_rucni").delete().eq("id", id).select("id");
          if (e2 || !Array.isArray(smazane) || smazane.length === 0) { showToast(tr("Odměnu už nejde vzít zpět – smažte ji v seznamu, nebo požádejte správce."), "error"); return; }
          showToast(tr("Odměna vzata zpět."), "success");
          void nacti();
        })();
      },
    });
  }, [serviceId, mesic, pobockaId, nacti, onPridat]);

  return (
    <>
      <Sekce dataTour="odmeny-moje" nadpis={tr("Moje odměny za {mesic}", { mesic: mesicOdmen(mesic, true) })}>
        <div style={{ display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
          <span data-testid="moje-castka" style={{ ...velke, fontSize: 30 }}>{kc(moje?.castka ?? 0)}</span>
          <span style={popisek}>{moje ? `${moje.pocet} ${odmen(moje.pocet)}${moje.pocetRucnich > 0 ? ` (${tr("z toho {n} ručně", { n: moje.pocetRucnich })})` : ""}` : tr("zatím žádná odměna")}</span>
        </div>
        <div style={{ display: "grid", gap: 6, fontSize: 13 }}>
          {mesic === tentoMesic || vyplata(mesic) ? stavVyplaty(mesic, moje?.castka ?? 0) : (moje?.castka ?? 0) > 0 ? <span>{tr("Zatím nevyplaceno")}</span> : null}
          {vyplata(mesic) && <div data-testid="moje-uzavreno" style={popisek}>{tr("Vyplacený měsíc je uzavřený, jeho částky se už nemění.")}</div>}
          {ceka > 0 && <div>{tr("+ {ceka} ještě čeká na vydání zakázek", { ceka: kc(ceka) })}</div>}
          {prevod !== 0 && <div>{tr("Z dřívějších výplat se do další převede")} <b>{prevod > 0 ? "+" : ""}{kc(prevod)}</b></div>}
          {mesic === tentoMesic && (minulyCastka > 0 || vyplata(minuly)) && (
            <div style={{ paddingTop: 6, borderTop: border }}>{mesicOdmen(minuly)}: {kc(minulyCastka)} · {stavVyplaty(minuly, minulyCastka)}</div>
          )}
          {zamitnute > 0 && <div style={popisek}>{tr("Zamítnuté ruční odměny: {pocet} – důvod najdete v rozpisu.", { pocet: zamitnute })}</div>}
        </div>
      </Sekce>

      {celek.pravidla.length > 0 && (
        <Sekce dataTour="odmeny-rychle" nadpis={tr("Přidat odměnu")} popis={tr("Jen za to, co na zakázce není (třeba sklo prodané u pultu). Opravy označené „Nabídnuto navíc“ se počítají samy.")}>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {celek.pravidla.map((p) => (
              <Button key={p.id} variant="soft" disabled={ukladam !== null} onClick={() => void rychlePridat(p)} title={p.typ === "procento" ? tr("Odměna v procentech – zeptá se na cenu") : tr("Přidá odměnu hned, bez poznámky")}>
                {ukladam === p.id ? tr("Přidávám…") : `+ ${p.nazev} · ${p.typ === "procento" ? tr("{n} %", { n: p.hodnota }) : formatCurrency(p.hodnota)}`}
              </Button>
            ))}
            <Button data-tour="odmeny-pridat" variant="primary" onClick={() => onPridat()}>{tr("+ S poznámkou nebo zakázkou")}</Button>
          </div>
        </Sekce>
      )}
    </>
  );
}
