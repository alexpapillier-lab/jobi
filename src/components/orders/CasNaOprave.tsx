import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "../ui";
import { ConfirmDialog } from "../ConfirmDialog";
import { showToast } from "../../components/Toast";
import { delkaSekund, formatDelka, nactiPrezdivky, nactiUseky, sledujUseky, smazUsek, spustPraci, zastavPraci, type UsekPrace } from "../../lib/casNaOprave";
import { MAX_OTEVRENY_USEK_HODIN, VYCHOZI_ZAOKROUHLENI_PRACE, ZAOKROUHLENI_PRACE, castkaZaCas, hodinyKUctovani, jeZapomenuty, nejvytizenejsi, sekundyCelkem } from "../../lib/usekyPrace";
import { formatCurrency } from "../../lib/invoiceMath";
import { JMENO_SYSTEM, jeRootOwnerId, skrytyRootOwner } from "../../lib/rootOwner";

import { textChyby } from "../../utils/errorNormalizer";
import { tr, trD, trText } from "../../i18n/preklad";
import { casText, datumCasText, cisloText } from "../../i18n/format";
/**
 * Karta „Čas na opravě“ v detailu zakázky (jen když to servis zapnul).
 *
 * Technik spustí a zastaví práci; vidí se, kdo právě pracuje a kolik času
 * zakázka celkem stála. Úseky jsou po lidech, každý mění jen své.
 *
 * Když má servis hodinovou sazbu, ukáže se vedle času i odhad ceny a
 * tlačítko, které naměřený čas přidá do provedených oprav jako hodinovou
 * práci – dřív technik hodiny opisoval ručně. Částku vidí každý, kdo vidí
 * kartu (rozhodnutí majitele 8. 9. 2026).
 */
export function CasNaOprave({
  serviceId,
  ticketId,
  userId,
  jmena,
  sazba,
  zaokrouhleniMinut = VYCHOZI_ZAOKROUHLENI_PRACE,
  uzPridano = false,
  onPridatHodinovouPraci,
}: {
  serviceId: string;
  ticketId: string;
  userId: string | null;
  /** user_id → přezdívka; kdo chybí, ukáže se jako „Kolega“. */
  jmena: Record<string, string>;
  /** Hodinová sazba servisu (Kč/h). Bez ní se částka ani tlačítko neukážou. */
  sazba?: number | null;
  /** Krok zaokrouhlení naměřeného času v minutách, 0 = nezaokrouhlovat (nastavení servisu). */
  zaokrouhleniMinut?: number;
  /** Hodinová práce z měření už v zakázce je – tlačítko se jen ukáže jako hotové. */
  uzPridano?: boolean;
  /** Přidá naměřený čas do provedených oprav jako položku „Hodinová práce“. */
  onPridatHodinovouPraci?: (prace: { hodiny: number; sazba: number; technik?: string; technikUserId?: string }) => void;
}) {
  const [useky, setUseky] = useState<UsekPrace[]>([]);
  const [keSmazani, setKeSmazani] = useState<UsekPrace | null>(null);
  const [prezdivky, setPrezdivky] = useState<Record<string, string>>({});
  const [ted, setTed] = useState(() => Date.now());
  const [ceka, setCeka] = useState(false);
  // Odpověď pro předchozí zakázku nesmí přepsat úseky té současné.
  const aktualniTicket = useRef(ticketId);
  aktualniTicket.current = ticketId;

  const nacti = useCallback(async () => {
    const pro = ticketId;
    try {
      const radky = await nactiUseky(pro);
      if (aktualniTicket.current !== pro) return;
      setUseky(radky);
      const ids = [...new Set(radky.map((u) => u.user_id))];
      const chybi = ids.filter((id) => !(id in prezdivkyRef.current));
      if (chybi.length > 0) {
        const nove = await nactiPrezdivky(chybi, serviceId);
        if (aktualniTicket.current !== pro) return;
        setPrezdivky((prev) => ({ ...prev, ...nove }));
      }
    } catch (e) {
      console.warn("[cas] načtení selhalo", e);
    }
  }, [ticketId]);
  const prezdivkyRef = useRef(prezdivky);
  prezdivkyRef.current = prezdivky;

  useEffect(() => {
    setUseky([]);
    void nacti();
    const odhlasit = sledujUseky(ticketId, () => void nacti());
    return odhlasit;
  }, [ticketId, nacti]);

  const bezi = useky.some((u) => !u.ended_at);
  useEffect(() => {
    if (!bezi) return;
    const id = window.setInterval(() => setTed(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [bezi]);

  const mujBezici = userId ? useky.find((u) => !u.ended_at && u.user_id === userId) ?? null : null;
  // Součet za zakázku počítá zapomenuté stopky nejvýš jednu směnu – stejně
  // jako KPI techniků ve Statistikách. Bez toho tu po víkendu svítí „61 h“
  // za práci, která trvala hodinu. Odpočet u tlačítka Zastavit tiká dál.
  const celkem = sekundyCelkem(useky, null, null, ted);
  const zapomenute = useky.filter((u) => jeZapomenuty(u, ted));
  // Úsek majitele aplikace je pro ostatní práce „systému“ (majitel je neviditelný).
  const jmeno = (id: string) => (skrytyRootOwner(id, userId) ? trD(JMENO_SYSTEM) : jmena[id] ?? prezdivky[id] ?? (id === userId ? tr("Já") : tr("Kolega")));
  const maSazbu = typeof sazba === "number" && sazba > 0;
  const castka = maSazbu && celkem > 0 ? castkaZaCas(celkem, sazba) : null;
  const hodiny = hodinyKUctovani(celkem, zaokrouhleniMinut);
  const popisZaokrouhleni = trD(ZAOKROUHLENI_PRACE.find((z) => z.minut === zaokrouhleniMinut)?.label ?? trText("Každá započatá čtvrthodina")).toLowerCase();

  const pridatHodinovouPraci = () => {
    if (!onPridatHodinovouPraci || !maSazbu || hodiny <= 0) return;
    // Majitel aplikace se jako technik do provedených oprav (a tím na doklad
    // pro zákazníka) nezapisuje – práce zůstane bez jména.
    const nejvic = nejvytizenejsi(useky, ted);
    const technikUserId = nejvic && !jeRootOwnerId(nejvic) ? nejvic : undefined;
    // bez-prekladu: jméno se ukládá k opravě a tiskne na doklady
    const technik = technikUserId ? jmena[technikUserId] ?? prezdivky[technikUserId] ?? (technikUserId === userId ? "Já" : "Kolega") : undefined;
    onPridatHodinovouPraci({ hodiny, sazba, technik, technikUserId });
    showToast(tr("Přidána hodinová práce {hodiny} h × {sazba}.", { hodiny: cisloText(hodiny), sazba: formatCurrency(sazba) }), "success");
  };

  const start = async () => {
    if (!userId) return;
    setCeka(true);
    try {
      await spustPraci(serviceId, ticketId);
      await nacti();
    } catch (e) {
      showToast(tr("Práci se nepodařilo spustit: {chyba}", { chyba: textChyby(e) }), "error");
    } finally {
      setCeka(false);
    }
  };
  const stop = async () => {
    if (!mujBezici) return;
    setCeka(true);
    try {
      await zastavPraci();
      await nacti();
    } catch {
      showToast(tr("Práci se nepodařilo zastavit"), "error");
    } finally {
      setCeka(false);
    }
  };

  return (
    <div style={{ display: "grid", gap: 10 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <div style={{ fontSize: 13, color: "var(--muted)" }}>
          {tr("Celkem na zakázce")} <b style={{ color: "var(--text)" }}>{formatDelka(celkem)}</b>
          {castka !== null && (
            <span title={tr("Odhad podle sazby servisu {sazba}/h. Účtuje se: {popisZaokrouhleni}.", { sazba: formatCurrency(sazba as number), popisZaokrouhleni })}>
              {" "}· ≈ <b style={{ color: "var(--text)" }}>{formatCurrency(castka)}</b>
            </span>
          )}
          {bezi && <span> {tr("· právě běží")}</span>}
          {zapomenute.length > 0 && (
            <span title={tr("Úsek, který běží déle než {hodin} h, se do součtu započítá jen {hodin} h.", { hodin: MAX_OTEVRENY_USEK_HODIN })}>
              {" "}· {zapomenute.length === 1 ? tr("jeden úsek se zapomněl zastavit") : tr("{pocet} úseky se zapomněly zastavit", { pocet: zapomenute.length })}
            </span>
          )}
        </div>
        {mujBezici ? (
          <Button variant="danger" size="sm" onClick={() => void stop()} disabled={ceka}>
            {tr("Zastavit · {delka}", { delka: formatDelka(delkaSekund(mujBezici, ted)) })}
          </Button>
        ) : (
          <Button variant="primary" size="sm" onClick={() => void start()} disabled={ceka || !userId}>
            {tr("Spustit práci")}
          </Button>
        )}
      </div>
      {useky.length > 0 && (
        <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 4 }}>
          {useky.slice(0, 8).map((u) => (
            <li key={u.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, fontSize: 12, padding: "6px 8px", borderRadius: 8, background: u.ended_at ? "var(--panel-2)" : "var(--accent-soft)" }}>
              <span>
                <b>{jmeno(u.user_id)}</b> · {datumCasText(new Date(u.started_at), { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" })}
                {u.ended_at ? ` – ${casText(new Date(u.ended_at))}` : tr(" – běží")}
              </span>
              <span style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <b>{formatDelka(delkaSekund(u, ted))}</b>
                {u.user_id === userId && u.ended_at && (
                  <button type="button" onClick={() => setKeSmazani(u)} aria-label={tr("Smazat úsek")} title={tr("Smazat úsek")} style={{ background: "transparent", border: "none", color: "var(--muted)", cursor: "pointer", fontSize: 14 }}>×</button>
                )}
              </span>
            </li>
          ))}
          {useky.length > 8 && <li style={{ fontSize: 12, color: "var(--muted)" }}>{tr("… a dalších {pocet}", { pocet: useky.length - 8 })}</li>}
        </ul>
      )}
      {maSazbu && celkem > 0 && onPridatHodinovouPraci && (
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <Button
            variant="soft"
            size="sm"
            onClick={pridatHodinovouPraci}
            disabled={uzPridano || bezi}
            title={uzPridano ? tr("Hodinová práce z měření už v provedených opravách je.") : bezi ? tr("Nejdřív zastavte běžící práci, ať se započítá celý čas.") : undefined}
          >
            {uzPridano ? tr("Hodinová práce už je v opravách") : tr("Přidat jako hodinovou práci · {hodiny} h × {sazba}", { hodiny: cisloText(hodiny), sazba: formatCurrency(sazba as number) })}
          </Button>
        </div>
      )}
      <ConfirmDialog
        open={keSmazani !== null}
        title={tr("Smazat úsek práce?")}
        message={keSmazani ? tr("Naměřený čas {delka} se ze zakázky odečte a nepůjde obnovit.", { delka: formatDelka(delkaSekund(keSmazani, ted)) }) : ""}
        confirmLabel={tr("Smazat úsek")}
        variant="danger"
        onConfirm={async () => {
          const usek = keSmazani;
          setKeSmazani(null);
          if (usek) await smazUsek(usek.id).then(nacti).catch(() => showToast(tr("Úsek se nepodařilo smazat"), "error"));
        }}
        onCancel={() => setKeSmazani(null)}
      />
    </div>
  );
}
