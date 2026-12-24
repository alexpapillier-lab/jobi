import { useCallback, useState, type ReactNode } from "react";
import { useIsNarrow } from "../../hooks/useIsNarrow";
import { seradit, type Polozka, type PoradiServisu } from "../../lib/poradiZakazek";
import { tr } from "../../i18n/preklad";

/**
 * Ruční pořadí v zobrazení „Podle statusu“: na počítači se řádek přetáhne
 * (úchyt ⋮⋮ vlevo, jako opravy v Zařízení), na telefonu šipky vlevo –
 * HTML přetahování na dotyku nefunguje. Přesouvá se jen uvnitř jednoho stavu.
 */
export type RucniPoradiSkupin = {
  poradi: PoradiServisu;
  presun: (stav: string, zobrazene: string[], id: string, cilId: string, za: boolean) => void;
};

export function seraditSkupinu<T extends Polozka>(rucni: RucniPoradiSkupin | undefined, stav: string, polozky: T[]): T[] {
  return rucni ? seradit(polozky, rucni.poradi[stav]) : polozky;
}

type Tah = { id: string; stav: string } | null;
type Cil = { id: string; za: boolean } | null;

/** Stav přetahování pro celý seznam skupin. */
export function useTahRadku(rucni: RucniPoradiSkupin | undefined) {
  const [tazena, setTazena] = useState<Tah>(null);
  const [cil, setCil] = useState<Cil>(null);
  const uzke = useIsNarrow();

  const obal = useCallback((stav: string, ids: string[], index: number, obsah: ReactNode) => {
    if (!rucni || stav === "__unassigned__") return obsah;
    const id = ids[index];
    if (uzke) {
      const sipka = (smer: "nahoru" | "dolu") => {
        const soused = ids[smer === "nahoru" ? index - 1 : index + 1];
        return (
          <button
            type="button"
            aria-label={smer === "nahoru" ? tr("Posunout nahoru") : tr("Posunout dolů")}
            disabled={!soused}
            onClick={(e) => { e.stopPropagation(); if (soused) rucni.presun(stav, ids, id, soused, smer === "dolu"); }}
            style={{ width: 30, flex: 1, minHeight: 24, border: "1px solid var(--border)", borderRadius: 6, background: "var(--panel)", color: soused ? "var(--text)" : "var(--muted)", opacity: soused ? 1 : 0.4, fontSize: 12, padding: 0, cursor: soused ? "pointer" : "default" }}
          >
            {smer === "nahoru" ? "▲" : "▼"}
          </button>
        );
      };
      return (
        <div key={id} data-testid="rucni-poradi-radek" style={{ display: "flex", gap: 6, alignItems: "stretch", minWidth: 0 }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 4, flexShrink: 0 }}>{sipka("nahoru")}{sipka("dolu")}</div>
          <div style={{ flex: 1, minWidth: 0 }}>{obsah}</div>
        </div>
      );
    }
    const jeTazena = tazena?.id === id;
    const caraNad = cil?.id === id && !cil.za && !jeTazena;
    const caraPod = cil?.id === id && cil.za && !jeTazena;
    return (
      <div
        key={id}
        data-testid="rucni-poradi-radek"
        draggable
        onDragStart={(e) => {
          setTazena({ id, stav });
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", id);
        }}
        onDragOver={(e) => {
          if (!tazena || tazena.stav !== stav) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
          const box = e.currentTarget.getBoundingClientRect();
          const za = e.clientY > box.top + box.height / 2;
          if (cil?.id !== id || cil.za !== za) setCil({ id, za });
        }}
        onDrop={(e) => {
          e.preventDefault();
          if (tazena && tazena.stav === stav && cil) rucni.presun(stav, ids, tazena.id, cil.id, cil.za);
          setTazena(null);
          setCil(null);
        }}
        onDragEnd={() => { setTazena(null); setCil(null); }}
        style={{
          display: "flex", alignItems: "center", gap: 6, minWidth: 0,
          opacity: jeTazena ? 0.45 : 1,
          boxShadow: caraNad ? "0 -3px 0 0 var(--accent)" : caraPod ? "0 3px 0 0 var(--accent)" : undefined,
          borderRadius: 8,
        }}
      >
        <span aria-hidden="true" title={tr("Přetáhněte pro změnu pořadí")} style={{ cursor: "grab", color: "var(--muted)", fontSize: 14, lineHeight: 1, letterSpacing: -2, userSelect: "none", flexShrink: 0, padding: "0 2px" }}>⋮⋮</span>
        <div style={{ flex: 1, minWidth: 0 }}>{obsah}</div>
      </div>
    );
  }, [rucni, uzke, tazena, cil]);

  return obal;
}
