import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "../../components/ui";
import { showToast } from "../../components/Toast";
import { useBranches } from "../../context/BranchContext";
import { useStatuses } from "../../state/StatusesStore";
import {
  cenyJsouKonecne,
  kamSeZapsalo,
  nactiPokladny,
  nactiPolozkuZakazky,
  pokladnyPodleFirem,
  stavPoZaplaceni,
  PlatbaNeaktualni,
  zaplatit,
  zapisPohyb,
  type KZaplaceni,
  type NastaveniPokladny,
  type Pokladna,
} from "../../lib/pokladna";
import { PlatbaOkno, type VysledekPlatby } from "../Pokladna/Okna";
import { eetPoPlatbe, eetVJobiZapnuta, useEetNastaveni } from "../../lib/eet";
import { nactiNastaveni, vystavPredPlatbou, vystavZnovuPoStornu, type NastaveniAutoFaktury } from "../../lib/automatickaFaktura";
import { srozumitelnaChyba } from "../../lib/srozumitelnaChyba";
import { useFirmy } from "../../lib/firmy";
import { kc } from "../Pokladna/format";

/**
 * „Zaplatit“ přímo v detailu zakázky.
 *
 * Zaměstnanec nemusí do Pokladny: klepne na tlačítko, vybere Hotově / Kartou,
 * a platba se zapíše do pokladny pobočky (stejné okno a stejný zápis jako
 * v záložce K zaplacení, včetně zaokrouhlení, dýška a přepnutí stavu).
 * Pokladna se bere ta, kterou má člen vybranou na stránce Pokladna; bez
 * ní první pokladna pobočky zakázky. Když má servis pokladny podle firem,
 * server platbu přesměruje do pokladny firmy zakázky.
 */
const klicVybrane = (serviceId: string) => `jobi_pokladna_vybrana_${serviceId}`;

export function ZaplatitZakazku({
  ticketId,
  serviceId,
  branchId,
  stav,
  verze,
  nastaveni,
  dopisCenu,
}: {
  ticketId: string;
  serviceId: string;
  branchId: string | null;
  /** Aktuální stav zakázky (klíč) – po zaplacení se může přepnout. */
  stav: string | null;
  /** Otisk ceny zakázky (opravy, sleva, verze) – po změně se částka načte znovu. */
  verze: string;
  nastaveni: NastaveniPokladny;
  /** Doručí odložené zápisy oprav a slevy, ať se nečte stará cena. */
  dopisCenu: (ticketId: string) => Promise<void>;
}) {
  const { activeBranchId } = useBranches();
  const { statuses, getByKey } = useStatuses();
  const [pokladny, setPokladny] = useState<Pokladna[]>([]);
  const [polozka, setPolozka] = useState<KZaplaceni | null>(null);
  /**
   * Položka, se kterou se okno platby otevřelo. Zakázka se na pozadí načítá
   * dál, okno ale musí poslat „zaplaceno dosud“ z otevření – jinak by server
   * nepoznal, že mezitím zaplatilo jiné zařízení, a zapsal platbu podruhé.
   */
  const [vOkne, setVOkne] = useState<KZaplaceni | null>(null);
  const { nastaveni: eetNastaveni } = useEetNastaveni(serviceId);
  const eetAktivni = eetVJobiZapnuta(eetNastaveni);
  const { firmy } = useFirmy(serviceId);

  const [oteviram, setOteviram] = useState(false);
  const [autoFaktura, setAutoFaktura] = useState<NastaveniAutoFaktury | null>(null);
  const [chybaFaktury, setChybaFaktury] = useState<string | null>(null);
  const [konecneCeny, setKonecneCeny] = useState(false);
  /** Server bez migrace: tlačítko se schová a zůstane rada přepnout stav ručně. */
  const [vystaveniNejde, setVystaveniNejde] = useState(false);
  const oknoOtevrene = vOkne !== null;
  useEffect(() => {
    if (!oknoOtevrene) return;
    let zruseno = false;
    setChybaFaktury(null);
    // Bez nastavení se vystavení faktury ani rada u platby kartou neukážou.
    nactiNastaveni(serviceId).then((n) => { if (!zruseno) setAutoFaktura(n); }, () => {});
    cenyJsouKonecne(serviceId).then((k) => { if (!zruseno) setKonecneCeny(k); }, () => {});
    return () => { zruseno = true; };
  }, [oknoOtevrene, serviceId]);
  /** Okno platby je pořád otevřené (obsluha ho mohla během vystavování zavřít). */
  const jeOtevrene = useRef(false);
  useEffect(() => { jeOtevrene.current = oknoOtevrene; return () => { jeOtevrene.current = false; }; }, [oknoOtevrene]);

  const nacti = useCallback(async (): Promise<KZaplaceni | null> => {
    try {
      const [p, z] = await Promise.all([nactiPokladny(serviceId), nactiPolozkuZakazky(serviceId, ticketId)]);
      setPokladny(p);
      setPolozka(z);
      return z;
    } catch {
      // Bez pokladny nebo spojení se tlačítko prostě neukáže; Pokladna samotná chybu ohlásí.
      setPolozka(null);
      return null;
    }
  }, [serviceId, ticketId]);

  useEffect(() => {
    setPolozka(null);
    void nacti();
  }, [nacti, stav]);

  // Změna opravy nebo slevy se ukládá na pozadí: částku načíst, až je zapsaná.
  const prvniVerze = useRef(true);
  useEffect(() => {
    if (prvniVerze.current) { prvniVerze.current = false; return; }
    const t = setTimeout(() => void nacti(), 1200);
    return () => clearTimeout(t);
  }, [nacti, verze]);

  /** Do okna platby jde vždy čerstvá cena, ne ta z otevření detailu. */
  const otevri = async () => {
    setOteviram(true);
    await dopisCenu(ticketId);
    const cerstva = await nacti();
    setOteviram(false);
    if (cerstva) setVOkne(cerstva);
    else showToast("Částku k zaplacení se nepodařilo načíst. Zkontrolujte připojení a zkuste to znovu.", "error");
  };

  /* Pokladny pobočky zakázky; zakázka bez pobočky (nebo servis bez poboček) → všechny. */
  const pobocka = branchId ?? activeBranchId;
  const kandidati = pokladny.filter((p) => !p.archivovana && (!pobocka || !p.branchId || p.branchId === pobocka));
  let vybranaId: string | null = null;
  try { vybranaId = localStorage.getItem(klicVybrane(serviceId)); } catch { /* bez uložení se bere první */ }
  const pokladna = kandidati.find((p) => p.id === vybranaId) ?? kandidati[0] ?? null;

  if (!polozka || !pokladna) return null;
  if (polozka.zaplacenaFakturou) {
    return <span style={{ fontSize: 13, fontWeight: 700, color: "var(--muted)" }}>Zaplaceno fakturou</span>;
  }
  const zaplaceno = polozka.celkem > 0 && polozka.zbyva <= 0;
  const cilovyStav = stavPoZaplaceni(nastaveni, statuses);

  /* Faktura vzniká změnou stavu, nebo tady na klepnutí (lzeVystavit). Rada zbývá pro chvíli, kdy vystavit nejde. */
  const dnes = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Prague" });
  const vystavujeSe = !!autoFaktura?.zapnuto && autoFaktura.rezim === "vystavit" && !!autoFaktura.stavKey && (!autoFaktura.platneOd || autoFaktura.platneOd <= dnes);
  const bezFaktury = !vystavujeSe || !vOkne || vOkne.invoiceId || vOkne.zbyva <= 0 || (stav && stav !== autoFaktura.stavKey && getByKey(stav)?.isFinal) ? null
    : stav === autoFaktura.stavKey
      ? "Faktura se možná ještě připravuje. Pokud potřebujete její číslo do terminálu, okno zavřete a za chvíli ho otevřete znovu."
      : `Faktura ještě není vystavená. Pokud potřebujete její číslo do terminálu, okno zavřete a zakázku nejdřív přepněte na „${getByKey(autoFaktura.stavKey!)?.label ?? autoFaktura.stavKey}“.`;

  /* Jen na výslovné klepnutí: faktura spotřebuje číslo z řady, samotná volba Kartou ji vystavit nesmí. */
  const vystavit = async (otevrena: KZaplaceni) => {
    setChybaFaktury(null);
    try {
      const v = await vystavPredPlatbou(ticketId);
      if (!v) { setVystaveniNejde(true); return; }
      window.dispatchEvent(new CustomEvent("jobsheet:faktura-pred-platbou", { detail: { ticketId } }));
      if (v.stav === "ceka" || v.stav === "zpracovava") {
        setChybaFaktury("Faktura se ještě připravuje. Za chvíli klepněte znovu, druhá nevznikne.");
        return;
      }
      if (v.stav !== "hotovo") { setChybaFaktury(v.zprava ?? "Faktura se nevystavila."); return; }
      const nezaplacena = `Faktura ${v.cislo ?? ""} je vystavená, zakázka zatím není zaplacená.`;
      if (!jeOtevrene.current) { showToast(nezaplacena, "info"); void nacti(); return; }
      const cerstva = await nacti();
      if (!cerstva) { setVOkne(null); showToast(`${nezaplacena} Nepodařilo se ji načíst, otevřete platbu znovu.`, "error"); return; }
      if (cerstva.zaplaceno !== otevrena.zaplaceno || cerstva.zaplacenaFakturou) {
        setVOkne(null);
        showToast("Zakázku mezitím zaplatil někdo jiný. Zkontrolujte částku.", "error");
        return;
      }
      if (!cerstva.faktura) setChybaFaktury(`Zakázka už fakturu ${v.cislo ?? ""} měla, ale nejde podle ní zaplatit (je stornovaná, smazaná nebo jen koncept). Zkontrolujte ji na stránce Faktury.`);
      // Mezitím zavřené okno se samo neotevře.
      if (jeOtevrene.current) setVOkne(cerstva);
      else showToast(nezaplacena, "info");
    } catch (e) {
      setChybaFaktury(`Fakturu se nepodařilo vystavit: ${e instanceof Error ? srozumitelnaChyba(e.message) : "zkuste to znovu."}`);
    }
  };
  const lzeVystavit = !!bezFaktury && stav !== autoFaktura?.stavKey && !vystaveniNejde;
  const zmenaCeny = konecneCeny && vOkne?.faktura && vOkne.cenaZakazky !== undefined && Math.abs(vOkne.cenaZakazky - vOkne.celkem) >= 1
    ? `Cena zakázky je teď ${kc(vOkne.cenaZakazky)}, faktura ${vOkne.faktura.cislo} je ale na ${kc(vOkne.celkem)}. Než platbu přijmete, fakturu na stránce Faktury stornujte a vystavte novou.`
    : null;

  const potvrdit = async (placena: KZaplaceni, v: VysledekPlatby) => {
    const platba = await zaplatit({
      pokladnaId: pokladna.id,
      druh: v.zaloha ? "zaloha" : placena.invoiceId ? "faktura" : "zakazka",
      castka: v.castka,
      zpusob: v.zpusob,
      ticketId,
      invoiceId: v.zaloha ? null : placena.invoiceId,
      zaokrouhleni: v.zaokrouhleni,
      klic: v.klic,
      eetEvidovat: v.eetEvidovat,
      // Souběh: platba projde, jen když na zakázce mezitím nikdo jiný neplatil.
      zaplacenoDosud: placena.zaplaceno,
      casPlatby: v.casPlatby,
    }).catch((e: unknown) => {
      if (e instanceof PlatbaNeaktualni) {
        setVOkne(null);
        void nacti();
        showToast(e.message, "error");
      }
      throw e;
    });
    const noveIds = [platba.id];
    const kam = kamSeZapsalo(platba, pokladna.id, pokladny);
    const co = placena.kod || placena.nazev;
    if (v.dysko > 0) {
      try {
        const d = await zapisPohyb({ pokladnaId: pokladna.id, druh: "prijem", castka: v.dysko, zpusob: v.zpusob, kategorie: "Dýško", popis: co, klic: v.klicDysko, eetEvidovat: v.eetEvidovat, kPlatbe: platba.id });
        noveIds.push(d.id);
      } catch (e) {
        showToast(`Platba zapsána, ale dýško ${kc(v.dysko)} ne: ${e instanceof Error ? e.message : "chyba"}. Zapište ho ručně v Pokladně jako příjem${kam}.`, "error");
      }
    }
    setVOkne(null);
    // EET: tržba odejde hned; co se nepovede, dopošle server a ukáže Pokladna.
    if (eetAktivni) {
      void eetPoPlatbe(noveIds).then((problemy) => {
        if (problemy.length) showToast(`EET: ${problemy[0].chyba ?? "tržbu se nepodařilo zaevidovat"} – detail v Pokladně.`, "error");
      });
    }
    // Před změnou stavu a tiskem, ať se vytiskne už nová faktura.
    if (!v.zaloha && !placena.invoiceId) {
      const potiz = await vystavZnovuPoStornu(serviceId, ticketId);
      if (potiz) showToast(`Platba je zapsaná, ale nová faktura po stornu se nevystavila: ${potiz}`, "error");
    }
    const meni = !v.zaloha && cilovyStav && stav !== cilovyStav && !(stav && getByKey(stav)?.isFinal);
    if (!meni) {
      showToast(`${v.zaloha ? "Záloha" : "Zaplaceno"} ${kc(v.castka)}${v.dysko > 0 ? ` + dýško ${kc(v.dysko)}` : ""}${kam} · ${co}`, "success");
      if (!v.zaloha) window.dispatchEvent(new CustomEvent("jobsheet:zakazka-zaplacena", { detail: { ticketId } }));
      void nacti();
      return;
    }
    const nazevStavu = getByKey(cilovyStav!)?.label ?? cilovyStav!;
    window.dispatchEvent(new CustomEvent("jobsheet:zmen-stav-zakazky", {
      detail: {
        ticketId,
        statusKey: cilovyStav,
        hotovo: (ok: boolean) => {
          if (ok) showToast(`Zaplaceno ${kc(v.castka)}${kam} · ${co} → ${nazevStavu}`, "success");
          else showToast(`Zaplaceno ${kc(v.castka)}${kam}, ale stav zakázky ${co} se nezměnil – přepněte ho ručně.`, "error");
          void nacti();
        },
      },
    }));
  };

  return (
    <>
      {zaplaceno ? (
        <Button variant="soft" disabled={oteviram} onClick={() => void otevri()} title="Zakázka je zaplacená v pokladně – klepnutím přijmete další platbu (např. doplatek)">
          ✓ Zaplaceno {kc(polozka.zaplaceno)}
        </Button>
      ) : (
        <Button variant="primary" disabled={oteviram} onClick={() => void otevri()} title="Zapíše platbu do pokladny">
          {polozka.zbyva > 0 ? `Zaplatit ${kc(polozka.zbyva)}` : "Zaplatit"}
        </Button>
      )}
      {vOkne && (
        <PlatbaOkno
          polozka={vOkne}
          vychoziZpusob="cash"
          zaokrouhlovat={nastaveni.zaokrouhlovat}
          stavPoPlatbe={cilovyStav && !(stav && getByKey(stav)?.isFinal) && stav !== cilovyStav ? getByKey(cilovyStav)?.label ?? null : null}
          pokladna={kandidati.length > 1 ? pokladna.nazev : undefined}
          pokladnaId={pokladna.id}
          viceFirem={firmy.length > 0}
          rozdelenePokladny={pokladnyPodleFirem(pokladny)}
          eetAktivni={eetAktivni}
          bezFaktury={lzeVystavit ? chybaFaktury : chybaFaktury ?? bezFaktury}
          onVystavitFakturu={lzeVystavit ? () => vystavit(vOkne) : undefined}
          zmenaCeny={zmenaCeny}
          onClose={() => setVOkne(null)}
          onPotvrdit={(v) => potvrdit(vOkne, v)}
        />
      )}
    </>
  );
}
