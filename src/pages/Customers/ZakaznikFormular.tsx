import { UpozorneniIco } from "../../components/UpozorneniIco";
import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Button, Input, Label } from "../../components/ui";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { nactiFirmuZAres, normalizujIco } from "../../lib/ares";
import type { EditDraft } from "./hooks/useCustomerActions";
import type { CustomerRecord } from "./CustomerList";
import { bezNulyZaPredvolbou } from "../../../supabase/functions/_shared/telefon";
import { tr } from "../../i18n/preklad";
import { Tr } from "../../i18n/Tr";

export const PRAZDNY_FORMULAR: EditDraft = {
  name: "", phone: "", email: "", addressStreet: "", addressCity: "", addressZip: "", company: "", ico: "", dic: "", info: "",
};

export function draftFromCustomer(c: CustomerRecord): EditDraft {
  return {
    name: c.name ?? "",
    phone: c.phone ?? "",
    email: c.email ?? "",
    addressStreet: c.addressStreet ?? "",
    addressCity: c.addressCity ?? "",
    addressZip: c.addressZip ?? "",
    company: c.company ?? "",
    ico: c.ico ?? "",
    dic: c.dic ?? "",
    info: c.info ?? "",
  };
}

const cislic = (v: string) => v.replace(/[^\d]/g, "").length;

export function chybyFormulare(d: EditDraft): Record<string, string> {
  const e: Record<string, string> = {};
  if (!d.name.trim()) e.name = tr("Jméno je povinné.");
  if (d.phone.trim() && (cislic(d.phone) < 9 || cislic(d.phone) > 15)) e.phone = tr("Telefon vypadá neplatně.");
  if (d.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email.trim())) e.email = tr("E-mail vypadá neplatně.");
  if (d.addressZip.trim() && cislic(d.addressZip) !== 5) e.zip = tr("PSČ musí mít 5 číslic.");
  if (d.ico.trim() && cislic(d.ico) !== 8) e.ico = tr("IČO musí mít 8 číslic.");
  return e;
}

type Props = {
  open: boolean;
  rezim: "upravit" | "novy";
  vychozi: EditDraft;
  ukladam?: boolean;
  /** Vrací true, když se uložilo a okno se má zavřít. */
  onUlozit: (d: EditDraft) => Promise<boolean>;
  onZavrit: () => void;
  /** Telefon už má jiný zákazník (z posledního pokusu o uložení). */
  kolize: { id: string; name: string } | null;
  onOtevritKolizi: (id: string) => void;
};

/**
 * Úprava a založení zákazníka. Na počítači okno uprostřed, na telefonu list
 * přes celou výšku s Uložit dole – dřív byl formulář dlouhý sloupec devíti
 * polí a Uložit bylo vidět až po dojetí na konec.
 *
 * Přes portál do <body>: <main> má transform, uvnitř by position: fixed
 * jezdilo s obsahem a spodní navigace by okno překryla.
 */
export function ZakaznikFormular({ open, rezim, vychozi, ukladam, onUlozit, onZavrit, kolize, onOtevritKolizi }: Props) {
  const [draft, setDraft] = useState<EditDraft>(vychozi);
  const [pokus, setPokus] = useState(false);
  const [potvrditZavreni, setPotvrditZavreni] = useState(false);
  const [ares, setAres] = useState<{ stav: "nic" | "nacitam" | "ok" | "chyba"; zprava?: string }>({ stav: "nic" });

  // Při každém otevření začíná okno od údajů karty (nebo prázdné).
  useEffect(() => {
    if (!open) return;
    setDraft(vychozi);
    setPokus(false);
    setAres({ stav: "nic" });
    // vychozi schválně jen při otevření – přepsat rozepsané údaje by bylo horší než zastaralé
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const chyby = useMemo(() => chybyFormulare(draft), [draft]);
  const canSave = Object.keys(chyby).length === 0;
  const zmeneno = useMemo(() => JSON.stringify(draft) !== JSON.stringify(vychozi), [draft, vychozi]);

  const zavrit = useCallback(() => {
    if (zmeneno) setPotvrditZavreni(true);
    else onZavrit();
  }, [zmeneno, onZavrit]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !potvrditZavreni) {
        e.preventDefault();
        zavrit();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [open, zavrit, potvrditZavreni]);

  const nastav = (k: keyof EditDraft) => (e: { target: { value: string } }) => setDraft((p) => ({ ...p, [k]: e.target.value }));

  const nactiAres = async () => {
    const ico = normalizujIco(draft.ico);
    if (!ico) {
      setAres({ stav: "chyba", zprava: tr("IČO musí mít 8 číslic a platnou kontrolní číslici.") });
      return;
    }
    setAres({ stav: "nacitam" });
    try {
      const f = await nactiFirmuZAres(ico);
      setDraft((p) => ({
        ...p,
        ico: f.ico || p.ico,
        company: f.nazev || p.company,
        dic: f.dic || p.dic,
        addressStreet: f.addressStreet || p.addressStreet,
        addressCity: f.addressCity || p.addressCity,
        addressZip: f.addressZip || p.addressZip,
      }));
      setAres({ stav: "ok", zprava: tr("Doplněno z ARES: název, DIČ a sídlo. Zkontrolujte a uložte.") });
    } catch (err) {
      setAres({ stav: "chyba", zprava: err instanceof Error ? err.message : tr("ARES teď neodpovídá.") });
    }
  };

  const ulozit = async () => {
    setPokus(true);
    if (!canSave) return;
    if (await onUlozit(draft)) setPokus(false);
  };

  const chyba = (k: string) => (pokus && chyby[k] ? <div className="zk-chyba-pole">{chyby[k]}</div> : null);
  const nadpis = rezim === "novy" ? tr("Nový zákazník") : tr("Upravit zákazníka");

  return createPortal(
    <>
      <div
        onClick={zavrit}
        style={{
          position: "fixed", inset: 0, background: "rgba(0,0,0,0.35)", zIndex: 1200,
          opacity: open ? 1 : 0, pointerEvents: open ? "auto" : "none", transition: "opacity 180ms ease",
        }}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={nadpis}
        // Zavřené okno je jen průhledné; inert do něj nepustí klávesnici ani čtečku.
        // Podle aria-hidden zavřené okno poznají ostatní (Esc v PanelZaznamu, hlášky, průvodce).
        inert={!open}
        aria-hidden={!open}
        className="zk-okno"
        data-otevreno={open ? "true" : "false"}
        data-upravy-zakaznika={open ? "otevreno" : "zavreno"}
      >
        <div className="zk-okno__hlava">
          <div>
            <div style={{ fontWeight: 800, fontSize: 16 }}>{nadpis}</div>
            <div style={{ color: "var(--muted)", fontSize: 12, marginTop: 2 }}>
              {rezim === "novy" ? tr("Stačí jméno; telefon pak spojí zákazníka se zakázkami.") : tr("Změna se zapíše do historie zákazníka.")}
            </div>
          </div>
          <Button variant="ghost" size="sm" onClick={zavrit}>{tr("Zavřít")}</Button>
        </div>

        {open && (
          <div className="zk-okno__telo">
            {kolize && (
              <div className="zk-pruh zk-pruh--duplicita" role="alert" style={{ margin: "12px 0 0" }}>
                <span><Tr t="Tento telefon už má <b>{jmeno}</b>. Dva zákazníci nemůžou mít stejné číslo." b={(o) => <b>{o}</b>} jmeno={kolize.name || tr("jiný zákazník")} /></span>
                <Button size="sm" onClick={() => onOtevritKolizi(kolize.id)}>{tr("Otevřít kartu")}</Button>
              </div>
            )}

            <div className="zk-formular-skupina">{tr("Kontakt")}</div>
            <div className="zk-formular-mrizka">
              <div className="zk-pole zk-pole--cela">
                <Label>{tr("Jméno a příjmení *")}</Label>
                <Input aria-label={tr("Jméno a příjmení")} autoComplete="off" value={draft.name} onChange={nastav("name")} invalid={pokus && !!chyby.name} />
                {chyba("name")}
              </div>
              <div className="zk-pole">
                <Label>{tr("Telefon")}</Label>
                <Input aria-label={tr("Telefon")} type="tel" inputMode="tel" autoComplete="off" value={draft.phone} onChange={(e) => nastav("phone")({ target: { value: bezNulyZaPredvolbou(e.target.value) } })} invalid={pokus && !!chyby.phone} />
                {chyba("phone")}
              </div>
              <div className="zk-pole">
                <Label>{tr("E-mail")}</Label>
                <Input aria-label={tr("E-mail")} type="email" inputMode="email" autoComplete="off" value={draft.email} onChange={nastav("email")} invalid={pokus && !!chyby.email} />
                {chyba("email")}
              </div>
            </div>

            <div className="zk-formular-skupina">{tr("Firma")}</div>
            <div className="zk-formular-mrizka">
              <div className="zk-pole">
                <Label>{tr("IČO")}</Label>
                <div className="zk-ico-radek">
                  <Input aria-label={tr("IČO")} inputMode="numeric" autoComplete="off" value={draft.ico} onChange={nastav("ico")} invalid={pokus && !!chyby.ico} />
                  <Button size="sm" onClick={() => void nactiAres()} disabled={ares.stav === "nacitam"}>
                    {ares.stav === "nacitam" ? tr("Načítám…") : tr("Načíst z ARES")}
                  </Button>
                </div>
                {chyba("ico")}
                <UpozorneniIco ico={draft.ico} />
                {ares.zprava && (
                  <div className={`zk-napoveda-pole${ares.stav === "ok" ? " zk-napoveda-pole--ok" : ""}`} role="status">{ares.zprava}</div>
                )}
              </div>
              <div className="zk-pole">
                <Label>{tr("DIČ")}</Label>
                <Input aria-label={tr("DIČ")} autoComplete="off" value={draft.dic} onChange={nastav("dic")} />
              </div>
              <div className="zk-pole zk-pole--cela">
                <Label>{tr("Firma")}</Label>
                <Input aria-label={tr("Firma")} autoComplete="off" value={draft.company} onChange={nastav("company")} />
              </div>
            </div>

            <div className="zk-formular-skupina">{tr("Adresa")}</div>
            <div className="zk-formular-mrizka">
              <div className="zk-pole zk-pole--cela">
                <Label>{tr("Ulice")}</Label>
                <Input aria-label={tr("Adresa – ulice")} autoComplete="off" value={draft.addressStreet} onChange={nastav("addressStreet")} />
              </div>
            </div>
            <div className="zk-formular-mrizka zk-formular-mrizka--3" style={{ marginTop: 10 }}>
              <div className="zk-pole">
                <Label>{tr("Město")}</Label>
                <Input aria-label={tr("Město")} autoComplete="off" value={draft.addressCity} onChange={nastav("addressCity")} />
              </div>
              <div className="zk-pole">
                <Label>{tr("PSČ")}</Label>
                <Input aria-label={tr("PSČ")} inputMode="numeric" autoComplete="off" value={draft.addressZip} onChange={nastav("addressZip")} invalid={pokus && !!chyby.zip} />
                {chyba("zip")}
              </div>
            </div>

            <div className="zk-formular-skupina">{tr("Poznámka")}</div>
            <textarea
              aria-label={tr("Informace")}
              className="zk-poznamka-pole"
              placeholder={tr("Např. volat až po 16. hodině, platí převodem…")}
              value={draft.info}
              onChange={nastav("info")}
              rows={3}
            />
            <div className="zk-napoveda-pole">{tr("Poznámka se ukáže nahoře na kartě zákazníka.")}</div>
          </div>
        )}

        <div className="zk-okno__pata">
          <Button onClick={zavrit}>{tr("Zrušit")}</Button>
          <Button variant="primary" aria-disabled={!canSave} disabled={ukladam} onClick={() => void ulozit()}>
            {rezim === "novy" ? tr("Založit zákazníka") : tr("Uložit")}
          </Button>
        </div>
      </div>

      <ConfirmDialog
        open={potvrditZavreni}
        title={tr("Zahodit rozepsané změny?")}
        message={rezim === "novy" ? tr("Zákazník ještě není založený. Když okno zavřete, přijdete o vyplněné údaje.") : tr("Úpravy zákazníka nejsou uložené. Když okno zavřete, přijdete o ně.")}
        confirmLabel={tr("Zahodit")}
        cancelLabel={tr("Zpět k úpravám")}
        variant="danger"
        onConfirm={() => {
          setPotvrditZavreni(false);
          onZavrit();
        }}
        onCancel={() => setPotvrditZavreni(false)}
      />
    </>,
    document.body,
  );
}
