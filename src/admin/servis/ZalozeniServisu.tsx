/**
 * Založení servisu a pozvánka majitele (#/servisy/novy). Stejná serverová
 * cesta jako původní Owner: edge invite_create v režimu „stock“ (jen majitel
 * Jobi). Servis vznikne bez tarifu a bez nároků – předplatné, zkušební období
 * a moduly se nastaví v jeho detailu.
 */
import { useRef, useState } from "react";
import { formatInviteEmailReason, textChyby } from "../../utils/errorNormalizer";
import { sestavHash } from "../smerovani";
import { zalozServis, zapisAudit } from "./api";
import { NAZEV_ROLE, overEmail } from "./model";
import { Dialog, Hlaska } from "./prvky";
import { useHlaska } from "./hooky";

export function ZalozeniServisu({ onZavrit, poZalozeni }: { onZavrit: () => void; poZalozeni: () => Promise<void> }) {
  const [nazev, setNazev] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"admin" | "owner" | "member">("admin");
  const [ukladam, setUkladam] = useState(false);
  const [hlaska, nastavHlasku] = useHlaska();
  const [noveId, setNoveId] = useState<string | null>(null);
  const bezi = useRef(false);
  const emailChyba = email.trim() !== "" && !overEmail(email) ? "Neplatný e-mail." : null;
  const ok = nazev.trim().length > 0 && !emailChyba;

  const zaloz = async () => {
    if (!ok || bezi.current) return;
    bezi.current = true; setUkladam(true);
    try {
      const o = await zalozServis(nazev, email, role);
      if (o.service_id) zapisAudit({ serviceId: o.service_id, typ: "servis.zalozeni", po: { pozvanka: !!email.trim(), role: email.trim() ? role : null } });
      await poZalozeni();
      setNoveId(o.service_id ?? null);
      if (email.trim() && o.email_sent === false) nastavHlasku(false, `Servis „${nazev.trim()}“ je založený, pozvánka ale e-mailem neodešla: ${formatInviteEmailReason(o.email_skipped_reason || o.email_error || "") || "neznámý důvod"}. Kód pozvánky zkopírujete v detailu → Tým.`);
      else nastavHlasku(true, email.trim() ? `Servis „${nazev.trim()}“ je založený a pozvánka odeslaná.` : `Servis „${nazev.trim()}“ je založený.`);
    } catch (e) { nastavHlasku(false, textChyby(e)); bezi.current = false; } finally { setUkladam(false); }
  };

  return (
    <Dialog id="zalozeni" nadpis="Nový servis" onZavrit={onZavrit} zaneprazdneno={ukladam} pata={noveId ? <>
      <button type="button" className="ow-btn" onClick={onZavrit}>Zavřít</button>
      <a className="ow-btn" data-hlavni href={sestavHash({ sekce: "servisy", servis: noveId, zalozka: "moduly" })}>Nastavit předplatné</a>
    </> : <>
      <button type="button" className="ow-btn" onClick={onZavrit} disabled={ukladam}>Zrušit</button>
      <button type="button" className="ow-btn" data-hlavni onClick={() => void zaloz()} disabled={!ok || ukladam}>{ukladam ? "Zakládám…" : "Založit servis"}</button>
    </>}>
      <label className="ow-pole"><span>Název servisu</span>
        <input className="ow-input" value={nazev} onChange={(e) => setNazev(e.target.value)} maxLength={120} autoFocus disabled={ukladam || !!noveId} />
      </label>
      <label className="ow-pole"><span>E-mail majitele <i className="ow-dim">(nepovinné – pozvánka)</i></span>
        <input className="ow-input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" disabled={ukladam || !!noveId} aria-invalid={!!emailChyba} />
      </label>
      {email.trim() && (
        <label className="ow-pole"><span>Role pozvaného</span>
          <select className="ow-input" value={role} onChange={(e) => setRole(e.target.value as typeof role)} disabled={ukladam || !!noveId}>
            {(["admin", "owner", "member"] as const).map((r) => <option key={r} value={r}>{NAZEV_ROLE[r]}</option>)}
          </select>
        </label>
      )}
      <ul className="ow-dusledky">
        <li>Vznikne prázdný servis bez tarifu a bez nároků – přístup do aplikace mu dáte v Předplatném a modulech (nebo zkušebním obdobím).</li>
        {email.trim() ? <li>Na {email.trim()} odejde pozvánka (platí 14 dní).</li> : <li>Bez e-mailu se nikomu nic neposílá; pozvat jde později v detailu → Tým.</li>}
        <li>Majitel Jobi je v servisu členem kvůli podpoře (stejně jako dosud).</li>
      </ul>
      {emailChyba && <p className="ow-hlaska" data-ton="problem">{emailChyba}</p>}
      <Hlaska h={hlaska} />
    </Dialog>
  );
}
