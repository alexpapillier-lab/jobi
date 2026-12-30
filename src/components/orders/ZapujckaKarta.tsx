import { useState } from "react";
import { Button } from "../ui";
import { ConfirmDialog } from "../ConfirmDialog";
import { PoleCastky } from "../ui/PoleCastky";
import { formatCurrency } from "../../lib/invoiceMath";
import { dnesDatum, doplnKdo, rozdelPodlePobocky, type Aktor, type NahradniZarizeni, type ZapujckaData } from "../../lib/zapujcka";
import { tr } from "../../i18n/preklad";
import { datumText } from "../../i18n/format";

/**
 * Karta „Náhradní zařízení“ v detailu zakázky.
 *
 * Bez půjčky jedno tlačítko; po vyplnění souhrn, tisk smlouvy a „Vráceno“.
 * Ukládá se hned (rodič) – smlouva se tiskne vzápětí po vyplnění.
 */
export function ZapujckaKarta({
  zapujcka,
  onChange,
  onTisk,
  priZalozeni = false,
  katalog = [],
  pujcenaJinde = {},
  branchId = null,
  nazevPobocky = () => tr("jiná pobočka"),
  aktor = null,
}: {
  zapujcka: ZapujckaData | undefined;
  onChange: (zapujcka: ZapujckaData | null) => void;
  /** Tisk smlouvy; bez něj (při zakládání zakázky) se tlačítko nezobrazí. */
  onTisk?: () => void;
  /** Formulář nové zakázky: zakázka ještě není, smlouva se vytiskne po založení, „vráceno“ nedává smysl. */
  priZalozeni?: boolean;
  /** Náhradní zařízení servisu ze Nastavení – vyplní formulář jedním výběrem. */
  katalog?: NahradniZarizeni[];
  /** id položky katalogu → kód zakázky, u které je zařízení právě půjčené. */
  pujcenaJinde?: Record<string, string>;
  /** Pobočka zakázky – zařízení z ní a společná jsou napřed, ostatní zvlášť. */
  branchId?: string | null;
  nazevPobocky?: (branchId: string) => string;
  /** Přihlášený uživatel – uloží se jako „půjčil“ / „převzal zpět“ (doplnKdo). */
  aktor?: Aktor | null;
}) {
  const zmenit = (z: ZapujckaData | null) => onChange(z ? doplnKdo(zapujcka, z, aktor) : null);
  const [upravuji, setUpravuji] = useState(false);
  const [potvrditOdebrani, setPotvrditOdebrani] = useState(false);
  const [navrh, setNavrh] = useState<ZapujckaData>(() => zapujcka ?? { nazev: "", pujceno: dnesDatum() });

  const zacitUpravu = () => {
    setNavrh(zapujcka ?? { nazev: "", pujceno: dnesDatum() });
    setUpravuji(true);
  };

  const input: React.CSSProperties = { padding: "8px 10px", borderRadius: 8, border: "1px solid var(--border)", background: "var(--panel)", color: "var(--text)", fontSize: 13, fontFamily: "inherit", width: "100%", boxSizing: "border-box" };
  const stitek: React.CSSProperties = { display: "grid", gap: 4, fontSize: 12, color: "var(--muted)" };

  if (upravuji) {
    const platne = navrh.nazev.trim() !== "" && !!navrh.pujceno && (!navrh.vraceno || navrh.vraceno >= navrh.pujceno);
    return (
      <div style={{ display: "grid", gap: 8 }}>
        {katalog.length > 0 && (
          <label style={stitek}>
            {tr("Vybrat ze seznamu servisu")}
            <select
              value={navrh.katalogId ?? ""}
              onChange={(e) => {
                const z = katalog.find((k) => k.id === e.target.value);
                if (!z) {
                  setNavrh({ ...navrh, katalogId: undefined });
                  return;
                }
                setNavrh({ ...navrh, katalogId: z.id, nazev: z.nazev, seriove: z.seriove ?? "", prislusenstvi: z.prislusenstvi ?? "", kauce: z.kauce });
              }}
              style={input}
            >
              <option value="">{tr("– vyplnit ručně –")}</option>
              {(() => {
                const { vlastni, jine } = rozdelPodlePobocky(katalog, branchId);
                const polozka = (k: NahradniZarizeni) => (
                  <option key={k.id} value={k.id}>
                    {k.nazev}{k.seriove ? ` · ${k.seriove}` : ""}{pujcenaJinde[k.id] ? " " + tr("(půjčeno – {kod})", { kod: pujcenaJinde[k.id] }) : ""}
                  </option>
                );
                if (jine.length === 0) return vlastni.map(polozka);
                return (
                  <>
                    <optgroup label={tr("Na této pobočce")}>{vlastni.map(polozka)}</optgroup>
                    <optgroup label={tr("Na jiných pobočkách")}>
                      {jine.map((k) => (
                        <option key={k.id} value={k.id}>
                          {k.nazev}{k.seriove ? ` · ${k.seriove}` : ""} – {nazevPobocky(k.branchId!)}{pujcenaJinde[k.id] ? " " + tr("(půjčeno – {kod})", { kod: pujcenaJinde[k.id] }) : ""}
                        </option>
                      ))}
                    </optgroup>
                  </>
                );
              })()}
            </select>
          </label>
        )}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 200px), 1fr))", gap: 8 }}>
          <label style={stitek}>
            {tr("Zařízení", undefined, "jedno")}
            <input type="text" value={navrh.nazev} onChange={(e) => setNavrh({ ...navrh, nazev: e.target.value })} placeholder={tr("např. iPhone SE 2020, černý")} style={input} autoFocus={katalog.length === 0} />
          </label>
          <label style={stitek}>
            {tr("Sériové číslo / IMEI")}
            <input type="text" value={navrh.seriove ?? ""} onChange={(e) => setNavrh({ ...navrh, seriove: e.target.value })} style={input} />
          </label>
          <label style={stitek}>
            {tr("Příslušenství")}
            <input type="text" value={navrh.prislusenstvi ?? ""} onChange={(e) => setNavrh({ ...navrh, prislusenstvi: e.target.value })} placeholder={tr("nabíječka, kryt…")} style={input} />
          </label>
          <label style={stitek}>
            {tr("Kauce (Kč)")}
            <PoleCastky nezaporna value={navrh.kauce ?? ""} onChange={(e) => setNavrh({ ...navrh, kauce: e.target.value === "" ? undefined : Number(e.target.value) })} placeholder={tr("0 = bez kauce")} style={input} />
          </label>
          <label style={stitek}>
            {tr("Půjčeno dne")}
            <input type="date" value={navrh.pujceno} onChange={(e) => setNavrh({ ...navrh, pujceno: e.target.value })} style={input} />
          </label>
          {!priZalozeni && (
            <label style={stitek}>
              {tr("Vráceno dne")}
              <input type="date" value={navrh.vraceno ?? ""} onChange={(e) => setNavrh({ ...navrh, vraceno: e.target.value || null })} style={input} />
            </label>
          )}
        </div>
        <label style={stitek}>
          {tr("Poznámka (stav zařízení při půjčení, dohodnuté podmínky)")}
          <input type="text" value={navrh.poznamka ?? ""} onChange={(e) => setNavrh({ ...navrh, poznamka: e.target.value })} style={input} />
        </label>
        <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
          <Button size="sm" variant="ghost" onClick={() => setUpravuji(false)}>{tr("Zrušit")}</Button>
          <Button
            size="sm"
            variant="primary"
            disabled={!platne}
            onClick={() => {
              zmenit({
                ...navrh,
                nazev: navrh.nazev.trim(),
                seriove: navrh.seriove?.trim() || undefined,
                prislusenstvi: navrh.prislusenstvi?.trim() || undefined,
                poznamka: navrh.poznamka?.trim() || undefined,
                kauce: navrh.kauce && navrh.kauce > 0 ? navrh.kauce : undefined,
              });
              setUpravuji(false);
            }}
          >
            {priZalozeni ? tr("Přidat k zakázce") : tr("Uložit půjčení")}
          </Button>
        </div>
      </div>
    );
  }

  if (!zapujcka) {
    return (
      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <Button size="sm" variant="soft" onClick={zacitUpravu}>{tr("Půjčit náhradní zařízení")}</Button>
        <span style={{ fontSize: 12, color: "var(--muted)" }}>
          {priZalozeni
            ? tr("Smlouva o zápůjčce se vytiskne po založení zakázky.")
            : katalog.length > 0
            ? tr("Vyberete ze seznamu servisu ({pocet}) nebo vyplníte ručně; vytiskne se smlouva o zápůjčce.", { pocet: katalog.length })
            : tr("Zapíše se, co si zákazník odnáší, a vytiskne se smlouva o zápůjčce. Stálý seznam zařízení jde sepsat v Nastavení → Doplňkové služby → Náhradní zařízení.")}
        </span>
      </div>
    );
  }

  const vraceno = !!zapujcka.vraceno;
  return (
    <div style={{ display: "grid", gap: 8 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8, flexWrap: "wrap" }}>
        <div style={{ display: "grid", gap: 2, fontSize: 13 }}>
          <div style={{ fontWeight: 700 }}>
            {zapujcka.nazev}
            {zapujcka.seriove ? <span style={{ color: "var(--muted)", fontWeight: 500 }}> · {zapujcka.seriove}</span> : null}
          </div>
          <div style={{ color: "var(--muted)" }}>
            {zapujcka.prislusenstvi ? `${zapujcka.prislusenstvi} · ` : ""}
            {zapujcka.kauce ? tr("kauce {castka}", { castka: formatCurrency(zapujcka.kauce) }) : tr("bez kauce")}
            {" · "}{tr("půjčeno {datum}", { datum: datumText(new Date(zapujcka.pujceno), { day: "numeric", month: "numeric", year: "numeric" }) })}
            {vraceno ? " · " + tr("vráceno {datum}", { datum: datumText(new Date(zapujcka.vraceno!), { day: "numeric", month: "numeric", year: "numeric" }) }) : ""}
          </div>
          {zapujcka.poznamka && <div style={{ color: "var(--muted)" }}>{zapujcka.poznamka}</div>}
          <div style={{ marginTop: 4 }}>
            <span style={{ display: "inline-block", padding: "2px 8px", borderRadius: 999, fontSize: 11, fontWeight: 700, background: vraceno ? "var(--panel-2)" : "var(--accent-soft)", color: vraceno ? "var(--muted)" : "var(--accent-pismo, var(--accent))" }}>
              {vraceno ? tr("Vráceno") : tr("U zákazníka")}
            </span>
          </div>
        </div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {onTisk && <Button size="sm" variant="soft" onClick={onTisk}>{tr("Smlouva o zápůjčce")}</Button>}
          {!vraceno && !priZalozeni && (
            <Button size="sm" variant="primary" onClick={() => zmenit({ ...zapujcka, vraceno: dnesDatum() })}>{tr("Vráceno")}</Button>
          )}
          <Button size="sm" variant="ghost" onClick={zacitUpravu}>{tr("Upravit")}</Button>
          <Button size="sm" variant="ghost" onClick={() => (priZalozeni ? zmenit(null) : setPotvrditOdebrani(true))} title={tr("Odebrat záznam o půjčení")}>{tr("Odebrat")}</Button>
        </div>
      </div>
      {/* Odebrání smaže celý záznam (co, kdy, kauce, kdo) a nejde vzít zpět. */}
      <ConfirmDialog
        open={potvrditOdebrani}
        title={tr("Odebrat záznam o půjčení")}
        message={tr("Záznam o půjčení „{nazev}“ se ze zakázky smaže. Pokud zákazník zařízení vrátil, použijte místo toho „Vráceno“.", { nazev: zapujcka.nazev })}
        confirmLabel={tr("Odebrat")}
        cancelLabel={tr("Zrušit")}
        variant="danger"
        onConfirm={() => { setPotvrditOdebrani(false); zmenit(null); }}
        onCancel={() => setPotvrditOdebrani(false)}
      />
    </div>
  );
}
