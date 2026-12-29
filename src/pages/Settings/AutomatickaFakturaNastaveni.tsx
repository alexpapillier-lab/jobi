import { useEffect, useMemo, useState } from "react";
import { Card } from "../../lib/settingsUi";
import { Button, Input, Select, SettingRow, SettingRows, Switch } from "../../components/ui";
import { showToast } from "../../components/Toast";
import { useStatuses } from "../../state/StatusesStore";
import { jeStornoStav } from "../../lib/stornoStav";
import {
  nactiNastaveni,
  pripravSouhrnneFaktury,
  textVysledkuSouhrnu,
  ulozNastaveni,
  type NastaveniAutoFaktury,
} from "../../lib/automatickaFaktura";

/**
 * Nastavení → Ceny → Fakturace a DPH → Automatická faktura.
 *
 * Výchozí stav je vypnuto. Měnit smí jen majitel a správce (RLS
 * faktury_auto_nastaveni); ostatní vidí nastavení jen pro čtení.
 * Fakturu pak zakládá server – viz src/lib/automatickaFaktura.ts.
 *
 * Ukládá se hned při změně (jako přepínače u zákazníka): na stránce je
 * i formulář DPH s lištou „Neuložené změny“ a hlídání neuložených změn
 * v Nastavení drží jen jeden formulář.
 */

export function AutomatickaFakturaNastaveni({ activeServiceId, smiUpravit }: { activeServiceId: string | null; smiUpravit: boolean }) {
  const { statuses } = useStatuses();
  const [ulozene, setUlozene] = useState<NastaveniAutoFaktury | null>(null);
  const [nedostupne, setNedostupne] = useState(false);
  const [uklada, setUklada] = useState(false);
  const [pripravuje, setPripravuje] = useState(false);

  useEffect(() => {
    if (!activeServiceId) return;
    let zruseno = false;
    void nactiNastaveni(activeServiceId).then((n) => {
      if (zruseno) return;
      if (!n) { setNedostupne(true); return; }
      setNedostupne(false);
      setUlozene(n);
    });
    return () => { zruseno = true; };
  }, [activeServiceId]);

  // Storno stavy nedávají smysl – stornovaná zakázka se nefakturuje.
  const moznosti = useMemo(() => statuses.filter((s) => !jeStornoStav(s.key, s.label)), [statuses]);
  const uloz = async (dalsi: NastaveniAutoFaktury) => {
    if (!activeServiceId || !ulozene) return;
    if (dalsi.zapnuto && !dalsi.stavKey) { showToast("Nejdřív vyberte stav, při kterém má faktura vzniknout.", "error"); return; }
    const predtim = ulozene;
    setUlozene(dalsi);
    setUklada(true);
    const res = await ulozNastaveni(activeServiceId, dalsi);
    setUklada(false);
    if (!res.ok) {
      setUlozene(predtim);
      showToast(`Uložení selhalo: ${res.error}`, "error");
      return;
    }
    showToast(dalsi.zapnuto ? "Automatická faktura uložena" : "Automatická faktura vypnuta", "success");
  };

  const pripravSouhrny = async () => {
    if (!activeServiceId) return;
    setPripravuje(true);
    const r = await pripravSouhrnneFaktury(activeServiceId);
    setPripravuje(false);
    if (!r.ok) { showToast(`Souhrnné faktury se nepřipravily: ${r.error}`, "error"); return; }
    showToast(textVysledkuSouhrnu(r.vysledky, r.preskoceno), r.vysledky.some((v) => v.stav === "chyba") ? "error" : "success");
  };

  if (!activeServiceId || nedostupne || !ulozene) return null;
  const zamceno = !smiUpravit || uklada;
  const draft = ulozene;

  return (
    <>
      <Card>
        <div id="automaticka-faktura" style={{ fontWeight: 900, fontSize: "var(--text-base)", marginBottom: "var(--space-1)", color: "var(--text)" }}>Automatická faktura</div>
        <div style={{ fontSize: "var(--text-sm)", color: "var(--muted)", marginBottom: "var(--space-3)" }}>
          Když zakázka přejde do zvoleného stavu, jobi z ní samo vytvoří fakturu – se stejnými položkami, cenami a slevou jako tlačítko „Vystavit fakturu“.
          Zakázka, která už fakturu má, druhou nedostane. Reklamace, storno a zakázky za 0 Kč se přeskočí.
          {zamceno && <> Měnit to může jen majitel nebo správce servisu.</>}
        </div>

        <SettingRows>
          <SettingRow
            clickable={!zamceno}
            label="Vytvářet fakturu automaticky"
            control={<Switch aria-label="Vytvářet fakturu automaticky" checked={draft.zapnuto} disabled={zamceno}
              onChange={(e) => void uloz({ ...draft, zapnuto: e.target.checked, stavKey: draft.stavKey ?? moznosti.find((s) => s.isFinal)?.key ?? null })} />}
          />
          {draft.zapnuto && (
            <>
              <SettingRow
                label="Při změně stavu na"
                description="Typicky Vydáno. Faktura vznikne jen při přepnutí do tohoto stavu."
                control={
                  <Select aria-label="Stav, při kterém vznikne faktura" value={draft.stavKey ?? ""} disabled={zamceno}
                    onChange={(e) => { if (e.target.value) void uloz({ ...draft, stavKey: e.target.value }); }}>
                    {!draft.stavKey && <option value="">Vyberte stav…</option>}
                    {moznosti.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                  </Select>
                }
              />
              <SettingRow
                label="Platí od"
                description="Dřív vydané zakázky fakturu nedostanou, ani zpětně. Prázdné pole znamená hned."
                control={
                  <Input type="date" aria-label="Automatická faktura platí od" defaultValue={draft.platneOd ?? ""} key={draft.platneOd ?? ""} disabled={zamceno}
                    onBlur={(e) => { const den = e.target.value || null; if (den !== draft.platneOd) void uloz({ ...draft, platneOd: den }); }} />
                }
              />
              <SettingRow
                label="Co s fakturou udělat"
                description={draft.rezim === "koncept"
                  ? "Připraví se koncept. Zkontrolujete ho a vystavíte sami (odkaz je v detailu zakázky a na stránce Faktury)."
                  : "Faktura se rovnou vystaví s číslem z řady firmy zakázky. Když chybí údaje odběratele nebo firmy, připraví se jen koncept."}
                control={
                  <Select aria-label="Režim automatické faktury" value={draft.rezim} disabled={zamceno}
                    onChange={(e) => void uloz({ ...draft, rezim: e.target.value === "vystavit" ? "vystavit" : "koncept" })}>
                    <option value="koncept">Připravit koncept</option>
                    <option value="vystavit">Rovnou vystavit</option>
                  </Select>
                }
              />
              {draft.rezim === "vystavit" && (
                <SettingRow
                  clickable={!zamceno}
                  label="Po zaplacení fakturu vytisknout"
                  description="Když zakázku zaplatíte v Pokladně, faktura se hned vytiskne. Ve webové verzi se otevře tiskový dialog prohlížeče."
                  control={<Switch aria-label="Po zaplacení fakturu vytisknout" checked={draft.tiskPoZaplaceni} disabled={zamceno}
                    onChange={(e) => void uloz({ ...draft, tiskPoZaplaceni: e.target.checked })} />}
                />
              )}
            </>
          )}
          <SettingRow
            label="Souhrnná faktura za měsíc"
            description="Zákazníci se zapnutou volbou „Souhrnná faktura za měsíc“ (na kartě zákazníka) nedostávají fakturu za každou zakázku. Prvního dne v měsíci se jim připraví koncept za minulý měsíc; tady ho připravíte hned."
            control={
              <Button variant="soft" size="sm" disabled={!smiUpravit || pripravuje} onClick={() => void pripravSouhrny()}>
                {pripravuje ? "Připravuji…" : "Připravit za minulý měsíc"}
              </Button>
            }
          />
        </SettingRows>
      </Card>
    </>
  );
}
