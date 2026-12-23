/** Přijetí pozvánky do adminu (#/pozvanka/<kód>). Kód je za „#“, serveru se v adrese neposílá. */
import { useState } from "react";
import { prijmiPozvanku } from "./api";

export function Pozvanka({ kod, email, onPrijato }: { kod: string; email: string | null; onPrijato: () => void }) {
  const [stav, setStav] = useState<"ceka" | "posilam" | "hotovo">("ceka");
  const [chyba, setChyba] = useState<string | null>(null);

  const prijmi = async () => {
    setStav("posilam"); setChyba(null);
    try {
      await prijmiPozvanku(kod);
      setStav("hotovo");
      // Kód z adresy pryč (nezůstane v historii ani v záložce) a rovnou do adminu.
      window.history.replaceState(null, "", "#/prehled");
      onPrijato();
    } catch (e) { setChyba(e instanceof Error ? e.message : "Pozvánku se nepodařilo přijmout."); setStav("ceka"); }
  };

  return (
    <div className="ow ow-stred al-pozvanka" style={{ display: "grid" }}>
      <div>
        <img src={`${import.meta.env.BASE_URL}logos/logopic.svg`} alt="" width={40} height={40} />
        <b>Pozvánka do správy jobi</b>
        <p>Jste přihlášeni jako <span className="al-email">{email ?? "neznámý účet"}</span>. Pozvánka platí jen pro e-mail, na který přišla.</p>
        {chyba && <p className="ow-hlaska" data-ton="problem" role="alert">{chyba}</p>}
        <div className="al-akce" style={{ justifyContent: "center" }}>
          <button type="button" className="ow-btn" data-hlavni disabled={stav !== "ceka"} onClick={() => void prijmi()}>{stav === "posilam" ? "Ověřuji…" : "Přijmout pozvánku"}</button>
        </div>
        <p className="ow-dim" style={{ fontSize: 12.5 }}>Nejste to vy? Odhlaste se v jobi a přihlaste se správným účtem, potom odkaz z e-mailu otevřete znovu.</p>
      </div>
    </div>
  );
}
