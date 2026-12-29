/**
 * Automatická faktura v Zakázkách.
 *
 * - `poZmeneStavu` – po úspěšné změně stavu „šťouchne“ do edge funkce,
 *   aby faktura vznikla hned (jinak ji do minuty zpracuje plánovač).
 *   O tom, jestli fakturu vytvořit, rozhoduje server; klient jen ukáže
 *   výsledek a obnoví štítky faktur v seznamu.
 * - `poPlatbe` – zakázka se právě zaplatila v Pokladně: vystavená faktura
 *   se podle nastavení rovnou vytiskne (koncept nikdy).
 * - `vysledekDetailu` – výsledek u otevřené zakázky pro upozornění
 *   v hlavičce detailu (koncept ke kontrole, chyba se „Zkusit znovu“).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "../../../lib/supabaseClient";
import { showToast } from "../../../components/Toast";
import { reportSilent } from "../../../lib/reportError";
import { textChyby } from "../../../utils/errorNormalizer";
import {
  nactiNastaveni,
  nactiVysledekZakazky,
  popisVysledku,
  zpracujAutoFakturu,
  type NastaveniAutoFaktury,
  type VysledekAutoFaktury,
} from "../../../lib/automatickaFaktura";
import { vytiskniFakturuPoZaplaceni } from "../../../lib/tiskFaktury";
import { zajistiJobiDocs } from "../tiskZakazky";

export type AutoFakturaDetailu = {
  vysledek: VysledekAutoFaktury;
  /** Stav faktury (draft/issued/…), když vznikla. */
  stavFaktury: string | null;
};

/** Přeskočení, o kterém není třeba hned dávat vědět (zakázka už fakturu má). */
const TICHE_DUVODY = new Set(["vyfakturovano", "vypnuto", "stav_zmenen"]);

/**
 * Výsledek, který už je konečný. Frontu mohl právě rozdělat plánovač na
 * serveru (běží každou minutu), pak se na něj chvíli počká.
 */
async function pockejNaVysledek(ticketId: string, prvni: VysledekAutoFaktury | null): Promise<VysledekAutoFaktury | null> {
  let v = prvni;
  for (let i = 0; i < 8 && v && (v.stav === "ceka" || v.stav === "zpracovava"); i++) {
    await new Promise((r) => setTimeout(r, 1500));
    v = await nactiVysledekZakazky(ticketId);
  }
  return v;
}

export function useAutomatickaFaktura(activeServiceId: string | null, zapnuto: boolean, detailId: string | null) {
  const [nastaveni, setNastaveni] = useState<NastaveniAutoFaktury | null>(null);
  const [obnova, setObnova] = useState(0);
  const [detail, setDetail] = useState<{ id: string; data: AutoFakturaDetailu | null } | null>(null);
  const nastaveniRef = useRef<NastaveniAutoFaktury | null>(null);

  useEffect(() => {
    setNastaveni(null);
    nastaveniRef.current = null;
    if (!activeServiceId || !zapnuto) return;
    let zruseno = false;
    const nacti = () => void nactiNastaveni(activeServiceId).then((n) => {
      if (zruseno) return;
      nastaveniRef.current = n;
      setNastaveni(n);
    });
    nacti();
    // Nastavení mohl změnit kolega – při návratu do okna se načte znovu.
    const priNavratu = () => { if (document.visibilityState === "visible") nacti(); };
    document.addEventListener("visibilitychange", priNavratu);
    return () => { zruseno = true; document.removeEventListener("visibilitychange", priNavratu); };
  }, [activeServiceId, zapnuto]);

  const nactiDetail = useCallback(async (ticketId: string) => {
    const v = await nactiVysledekZakazky(ticketId);
    let stavFaktury: string | null = null;
    if (v?.invoice_id && supabase) {
      const { data } = await (supabase.from("invoices") as any).select("status").eq("id", v.invoice_id).maybeSingle();
      stavFaktury = (data as { status?: string } | null)?.status ?? null;
    }
    setDetail({ id: ticketId, data: v ? { vysledek: v, stavFaktury } : null });
  }, []);

  useEffect(() => {
    if (!detailId || !zapnuto) return;
    void nactiDetail(detailId);
  }, [detailId, zapnuto, obnova, nactiDetail]);

  /** Vystavenou fakturu pošle na tiskárnu; neúspěch vždy ohlásí, zákazník čeká u pultu. */
  const vytiskni = useCallback(async (ticketId: string, prvni: VysledekAutoFaktury | null) => {
    if (!activeServiceId) return;
    const selhalo = (duvod: string) => showToast(`Faktura se nevytiskla: ${duvod}. Vytiskněte ji na stránce Faktury.`, "error");
    try {
      const v = await pockejNaVysledek(ticketId, prvni);
      // Přeskočení a chybu vytvoření ohlásí zpracuj(); bez řádku se nefakturuje.
      if (!v || v.stav === "preskoceno" || v.stav === "chyba") return;
      if (v.stav !== "hotovo") { selhalo("ještě se připravuje"); return; }
      if (!v.invoice_id) return;
      const r = await vytiskniFakturuPoZaplaceni(activeServiceId, v.invoice_id, zajistiJobiDocs);
      if (r.stav === "koncept") showToast("Faktura je zatím koncept, proto se nevytiskla. Zkontrolujte ji a vystavte.", "info");
      else if (r.stav === "chyba") selhalo(r.duvod);
    } catch (e) {
      reportSilent({ code: "invoices.auto_print_failed", error: e, source: "Orders.automatickaFaktura", serviceId: activeServiceId, context: { ticketId } });
      selhalo(textChyby(e));
    }
  }, [activeServiceId]);

  const zpracuj = useCallback(async (ticketId: string, znovu: boolean, tisknout = false) => {
    const res = await zpracujAutoFakturu(ticketId, znovu);
    if (!res.ok) {
      // Výpadek nebo nenasazená funkce: frontu zpracuje plánovač na serveru.
      reportSilent({ code: "invoices.auto_nudge_failed", error: new Error(res.error), source: "Orders.automatickaFaktura", serviceId: activeServiceId, context: { ticketId } });
      if (znovu) showToast(`Fakturu se nepodařilo vytvořit: ${res.error}`, "error");
      if (tisknout) await vytiskni(ticketId, await nactiVysledekZakazky(ticketId));
      return;
    }
    const v = res.vysledek;
    const popis = popisVysledku(v);
    if (v && popis && !(v.stav === "preskoceno" && TICHE_DUVODY.has(v.duvod ?? "") && !znovu)) {
      showToast(popis.text, popis.ton === "chyba" ? "error" : popis.ton === "ok" ? "success" : "info");
    }
    setObnova((x) => x + 1);
    if (tisknout) await vytiskni(ticketId, v);
  }, [activeServiceId, vytiskni]);

  /** Po úspěšné změně stavu – jen když je automatická faktura pro ten stav zapnutá. */
  const poZmeneStavu = useCallback((ticketId: string, statusKey: string, poPlatbe = false) => {
    const n = nastaveniRef.current;
    if (!n?.zapnuto || n.stavKey !== statusKey) return;
    void zpracuj(ticketId, false, poPlatbe && n.tiskPoZaplaceni);
  }, [zpracuj]);

  /** Zaplaceno bez změny stavu (zakázka už vydaná byla): faktura existuje, jen se vytiskne. */
  const poPlatbe = useCallback((ticketId: string) => {
    const n = nastaveniRef.current;
    if (!n?.zapnuto || !n.tiskPoZaplaceni) return;
    void nactiVysledekZakazky(ticketId).then((v) => vytiskni(ticketId, v));
  }, [vytiskni]);

  const zkusitZnovu = useCallback((ticketId: string) => zpracuj(ticketId, true), [zpracuj]);

  return {
    nastaveni,
    /** Změna čísla = znovu načíst faktury zakázek. */
    obnova,
    poZmeneStavu,
    poPlatbe,
    zkusitZnovu,
    vysledekDetailu: detail && detail.id === detailId ? detail.data : null,
  };
}
