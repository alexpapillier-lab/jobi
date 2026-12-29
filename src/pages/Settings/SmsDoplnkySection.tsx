import { useCisloSms } from "../../lib/smsIphone";
import { useMemo, useState } from "react";
import { HlidejNeulozene } from "./hooks/useUnsavedGuard";
import { Button, Card, Field, Input, SettingRow, SettingRows, Switch } from "../../components/ui";
import { showToast } from "../../components/Toast";
import { NastaveniNenacteno } from "./components/NastaveniNenacteno";
import { mergeServiceConfig, UDALOST_ZMENY_CONFIGU } from "../../lib/serviceSettingsSync";
import {
  chybaVlastnihoDovetku,
  chybaVlastnihoPodpisu,
  DOVETEK_STOP,
  KLIC_DOPLNKU_SMS,
  MAX_DELKA_DOVETKU,
  MAX_DELKA_PODPISU,
  nazevDoPodpisu,
  normalizujDoplnek,
  rozborSms,
  useSmsNastaveni,
  type DoplnkySms,
} from "../../lib/smsNahled";
import { tr } from "../../i18n/preklad";

// bez-prekladu: vzor zprávy, zákazníkům se píše česky
const VZOROVA_ZPRAVA = "Dobrý den, zakázka Z-1042 je opravená a připravená k vyzvednutí.";

/**
 * Nastavení → SMS: podpis servisu a dovětek o odhlášení (STOP), které se
 * doplňují ke zprávám zákazníkům. Výchozí stav = obojí zapnuto s výchozím
 * textem (chování před zavedením nastavení). Skládá se stejnou funkcí
 * `rozborSms` jako na serveru, takže náhled ukazuje přesně, co odejde.
 */
export function SmsDoplnkySection({ serviceId }: { serviceId: string }) {
  const nastaveni = useSmsNastaveni(serviceId);
  const iphone = useCisloSms(serviceId)?.iphone === true;
  // Rozpracované změny; null = zobrazuje se uložené nastavení.
  const [upraveno, setDraft] = useState<DoplnkySms | null>(null);
  const [ukladam, setUkladam] = useState(false);
  const draft = upraveno ?? nastaveni?.doplnky ?? null;

  const nazev = nastaveni?.nazev ?? "";
  const nahled = useMemo(() => {
    if (!draft) return null;
    return {
      prvni: rozborSms(VZOROVA_ZPRAVA, nazev, true, { doplnky: draft, ucel: "servisni", diakritika: iphone }),
      dalsi: rozborSms(VZOROVA_ZPRAVA, nazev, false, { doplnky: draft, ucel: "servisni", diakritika: iphone }),
    };
  }, [draft, nazev, iphone]);

  if (!nastaveni || !draft || !nahled) return null;
  // Událost změny nastavení je zároveň pokyn, aby si ho useSmsNastaveni načetl znovu.
  if (nastaveni.nenacteno) return <NastaveniNenacteno co={tr("Podpis a odhlášení v SMS")} onZnovu={() => window.dispatchEvent(new CustomEvent(UDALOST_ZMENY_CONFIGU, { detail: { serviceId, patch: {} } }))} />;

  // Pravidla i české věty jsou v _shared/sms.ts (platí i na serveru), tady se jen přeloží.
  const chybaPodpisu = chybaVlastnihoPodpisu(draft.podpisText) && tr("Podpis může mít nejvýš {n} znaků.", { n: MAX_DELKA_PODPISU });
  const chybaDovetku = chybaVlastnihoDovetku(draft.stopText) && (normalizujDoplnek(draft.stopText).length > MAX_DELKA_DOVETKU
    ? tr("Dovětek může mít nejvýš {n} znaků.", { n: MAX_DELKA_DOVETKU })
    : tr("Dovětek musí obsahovat slovo STOP a pokyn k odhlášení, např. „Pro odhlášení odpovězte STOP.“"));
  const ulozene = nastaveni.doplnky;
  const zmeneno = JSON.stringify(ulozene) !== JSON.stringify(draft);
  const set = <K extends keyof DoplnkySms>(k: K, v: DoplnkySms[K]) => setDraft({ ...draft, [k]: v });

  const uloz = async () => {
    if (chybaPodpisu || chybaDovetku) return false;
    setUkladam(true);
    const hodnota: DoplnkySms = { ...draft, podpisText: draft.podpisText.trim(), stopText: draft.stopText.trim() };
    const { error } = await mergeServiceConfig(serviceId, { [KLIC_DOPLNKU_SMS]: hodnota } as Record<string, unknown>);
    setUkladam(false);
    if (error) { showToast(tr("Nastavení se nepodařilo uložit: ") + error, "error"); return false; }
    setDraft(hodnota);
    showToast(tr("Podpis a odhlášení v SMS uloženo."), "success");
    return true;
  };

  const vychoziPodpis = nazev ? `- ${nazevDoPodpisu(nazev)}` : tr("- Název servisu");

  return (
    <Card data-testid="sms-doplnky">
      <HlidejNeulozene dirty={zmeneno} save={async () => { if (!(await uloz())) throw new Error(tr("Změny se neuložily.")); }} discard={() => setDraft(null)} />
      <div style={{ marginBottom: "var(--space-3)" }}>
        <div style={{ fontWeight: 900, fontSize: "var(--text-base)", color: "var(--text)" }}>{tr("Podpis a odhlášení v SMS")}</div>
        <div style={{ fontSize: "var(--text-sm)", color: "var(--muted)", marginTop: 2, lineHeight: 1.5 }}>
          {tr("Co jobi doplní na konec SMS zákazníkovi (zprávy z chatu, automatizace, připomínky rezervací). Platí pro celý servis.")}
        </div>
      </div>
      <SettingRows>
        <SettingRow
          clickable
          label={tr("Připojit podpis servisu")}
          description={draft.podpis
            ? tr("Když text zprávy servis nepodepisuje, doplní se na nový řádek podpis.")
            : tr("Číslo jobi může sdílet víc servisů, takže bez podpisu zákazník nemusí poznat, kdo mu píše. Marketingové SMS a žádosti o recenzi podpis dostanou vždy.")}
          control={<Switch aria-label={tr("Připojit podpis servisu")} checked={draft.podpis} onChange={(e) => set("podpis", e.target.checked)} />}
        />
        {draft.podpis && (
          <div style={{ padding: "var(--space-2) 0 var(--space-3)" }}>
            <Field label={tr("Text podpisu")} optional hint={tr("Prázdné = „{vychoziPodpis}“. Diakritika se odstraní. Nejvýš {MAX_DELKA_PODPISU} znaků.", { vychoziPodpis, MAX_DELKA_PODPISU })} error={chybaPodpisu}>
              {({ id, describedBy, invalid }) => (
                <Input id={id} aria-describedby={describedBy} invalid={invalid} value={draft.podpisText} maxLength={MAX_DELKA_PODPISU + 20} placeholder={vychoziPodpis} onChange={(e) => set("podpisText", e.target.value)} />
              )}
            </Field>
          </div>
        )}
        <SettingRow
          clickable
          label={tr("Připojit dovětek o odhlášení (STOP)")}
          description={draft.stop
            ? tr("První zpráva zákazníkovi skončí pokynem, jak si SMS odhlásit.")
            : tr("Odpověď STOP funguje dál (další SMS z čísla zákazníkovi nepřijdou), jen o ní první zpráva neinformuje. Vypnout jde jen u servisních zpráv o zakázce: marketingové SMS a žádosti o recenzi dovětek dostanou vždy, protože to u obchodních sdělení vyžaduje zákon.")}
          control={<Switch aria-label={tr("Připojit dovětek o odhlášení (STOP)")} checked={draft.stop} onChange={(e) => set("stop", e.target.checked)} />}
        />
        {draft.stop && (
          <div style={{ padding: "var(--space-2) 0 var(--space-3)" }}>
            <Field label={tr("Text dovětku")} optional hint={tr("Prázdné = „{DOVETEK_STOP}“. Musí obsahovat slovo STOP a pokyn k odhlášení. Nejvýš {MAX_DELKA_DOVETKU} znaků.", { DOVETEK_STOP, MAX_DELKA_DOVETKU })} error={chybaDovetku}>
              {({ id, describedBy, invalid }) => (
                <Input id={id} aria-describedby={describedBy} invalid={invalid} value={draft.stopText} maxLength={MAX_DELKA_DOVETKU + 20} placeholder={DOVETEK_STOP} onChange={(e) => set("stopText", e.target.value)} />
              )}
            </Field>
          </div>
        )}
      </SettingRows>

      <div data-testid="sms-doplnky-nahled" style={{ marginTop: "var(--space-3)", display: "grid", gap: "var(--space-2)", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))" }}>
        {([[tr("První zpráva zákazníkovi"), nahled.prvni], [tr("Další zprávy"), nahled.dalsi]] as const).map(([titulek, r]) => (
          <div key={titulek} style={{ padding: "var(--space-2) var(--space-3)", borderRadius: "var(--radius-xs)", background: "var(--panel-2)", border: "1px dashed var(--border)", fontSize: "var(--text-sm)", color: "var(--text)", whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
            <div style={{ fontSize: "var(--text-xs)", color: "var(--muted)", fontWeight: 700, marginBottom: 2 }}>
              {tr("{titulek} · {znaku} znaků · {segmentu} SMS", { titulek, znaku: r.znaku, segmentu: r.segmentu })}
            </div>
            {r.text}
          </div>
        ))}
      </div>
      <div style={{ fontSize: "var(--text-xs)", color: "var(--muted)", marginTop: 4 }}>
        {tr("Náhled servisní zprávy se vzorovým textem. Podpis a dovětek se počítají do délky a ceny SMS.")}
      </div>

      <div style={{ display: "flex", justifyContent: "flex-end", gap: "var(--space-2)", marginTop: "var(--space-3)" }}>
        {zmeneno && <Button variant="ghost" disabled={ukladam} onClick={() => setDraft(null)}>{tr("Vrátit")}</Button>}
        <Button variant="primary" disabled={!zmeneno || ukladam || !!chybaPodpisu || !!chybaDovetku} onClick={() => void uloz()}>
          {ukladam ? tr("Ukládám…") : tr("Uložit")}
        </Button>
      </div>
    </Card>
  );
}
