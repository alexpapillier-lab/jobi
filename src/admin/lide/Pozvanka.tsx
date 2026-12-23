/**
 * Přijetí pozvánky do adminu (#/pozvanka/<kód>). Kód je za „#“, serveru se v adrese neposílá.
 * Dva kroky: 1. server pošle na pozvaný e-mail ověřovací kód, 2. člověk ho opíše.
 * Samotný odkaz (třeba přeposlaný) tak k přijetí nestačí.
 */
import { useState } from "react";
import { OdmitnutoError, posliOvereni, prijmiPozvanku } from "./api";

export function Pozvanka({ kod, email, onPrijato }: { kod: string; email: string | null; onPrijato: () => void }) {
  const [krok, setKrok] = useState<"start" | "kod">("start");
  const [pracuji, setPracuji] = useState(false);
  const [overeni, setOvereni] = useState("");
  const [minut, setMinut] = useState(15);
  const [chyba, setChyba] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const posli = async (znovu: boolean) => {
    if (pracuji) return;
    setPracuji(true); setChyba(null); setInfo(null);
    try {
      const o = await posliOvereni(kod);
      setMinut(o.platiMinut); setOvereni(""); setKrok("kod");
      if (znovu) setInfo("Poslali jsme nový kód. Starší už neplatí.");
    } catch (e) { setChyba(e instanceof Error ? e.message : "Ověřovací kód se nepodařilo odeslat."); }
    finally { setPracuji(false); }
  };

  const prijmi = async () => {
    if (pracuji || overeni.replace(/\s/g, "").length < 6) return;
    setPracuji(true); setChyba(null); setInfo(null);
    try {
      await prijmiPozvanku(kod, overeni);
      // Kód z adresy pryč (nezůstane v historii ani v záložce) a rovnou do adminu.
      window.history.replaceState(null, "", "#/prehled");
      onPrijato();
    } catch (e) {
      if (e instanceof OdmitnutoError && e.kod === "overeni_spatne") setChyba(`Kód nesedí.${e.zbyva !== null ? ` Zbývá pokusů: ${Math.max(0, e.zbyva)}.` : ""}`);
      else setChyba(e instanceof Error ? e.message : "Pozvánku se nepodařilo přijmout.");
      setPracuji(false);
    }
  };

  return (
    <div className="ow ow-stred al-pozvanka" style={{ display: "grid" }}>
      <div>
        <img src={`${import.meta.env.BASE_URL}logos/logopic.svg`} alt="" width={40} height={40} />
        <b>Pozvánka do správy jobi</b>
        <p>Jste přihlášeni jako <span className="al-email">{email ?? "neznámý účet"}</span>. Pozvánka platí jen pro e-mail, na který přišla.</p>
        {krok === "start" ? (
          <>
            <p>Pro jistotu vám na tento e-mail pošleme ještě krátký ověřovací kód.</p>
            {chyba && <p className="ow-hlaska" data-ton="problem" role="alert">{chyba}</p>}
            <div className="al-akce" style={{ justifyContent: "center" }}>
              <button type="button" className="ow-btn" data-hlavni disabled={pracuji} onClick={() => void posli(false)}>{pracuji ? "Posílám…" : "Poslat ověřovací kód"}</button>
            </div>
          </>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); void prijmi(); }}>
            <p>Poslali jsme vám e-mail se šestimístným kódem. Platí {minut} minut.</p>
            <label className="al-pole" style={{ textAlign: "left" }}>
              <span>Ověřovací kód z e-mailu</span>
              <input className="ow-input al-overeni" inputMode="numeric" autoComplete="one-time-code" maxLength={9} autoFocus value={overeni}
                onChange={(e) => setOvereni(e.target.value.replace(/[^0-9 ]/g, ""))} placeholder="000000" />
            </label>
            {info && <p className="ow-hlaska" data-ton="ok" role="status">{info}</p>}
            {chyba && <p className="ow-hlaska" data-ton="problem" role="alert">{chyba}</p>}
            <div className="al-akce" style={{ justifyContent: "center" }}>
              <button type="submit" className="ow-btn" data-hlavni disabled={pracuji || overeni.replace(/\s/g, "").length < 6}>{pracuji ? "Ověřuji…" : "Přijmout pozvánku"}</button>
              <button type="button" className="ow-btn" disabled={pracuji} onClick={() => void posli(true)}>Poslat kód znovu</button>
            </div>
          </form>
        )}
        <p className="ow-dim" style={{ fontSize: 12.5 }}>Nejste to vy? Odhlaste se v jobi a přihlaste se správným účtem, potom odkaz z e-mailu otevřete znovu. Do správy pak budete potřebovat zapnuté dvoufázové ověření.</p>
      </div>
    </div>
  );
}
