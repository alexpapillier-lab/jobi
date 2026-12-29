import { obnovBezDotazu } from "../lib/rozdelano";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { Button } from "./ui";
import { showToast } from "./Toast";
import { useIsNarrow } from "../hooks/useIsNarrow";
import {
  KLIC_ZAMCENO, UDALOST_OTEVRIT_PREPINAC, UDALOST_PIN_ZMENEN, UDALOST_ZAMCENI, UDALOST_ZAMEK_ZMENEN, UDALOST_ZAMKNOUT, UDALOST_ZAPARKOVANE,
  cekaNaPin, dokonciPrepnuti, hlaskaPinu, jePlatnyPin, jinyClovekVUlozisti, maPin, nactiZaparkovane, nastavPin, odeberZaparkovanyUcet, odemkniAktualni,
  prepniNaUcet, pridejUcetHeslem, zahodCekaniNaPin, zamcenaObrazovka, posledniAktivita, zapisAktivitu, zbyvaDoZamku, zamekPoMinutach, zamkniObrazovku, type ZaparkovanyUcet,
} from "../lib/prepinaniUctu";
import { clearOnSignOut } from "../lib/storageInvalidation";

import { textChyby } from "../utils/errorNormalizer";
import { klicRelace, supabase } from "../lib/supabaseClient";
import { textChybyFunkce } from "../lib/edgeFunctionError";
import { MIN_DELKA_HESLA, chybaHesla, PLACEHOLDER_HESLA } from "../lib/pravidlaHesla";
import { odhlasitTotoZarizeni } from "../lib/odhlaseni";
import { tr, trD, trText } from "../i18n/preklad";
import { Tr } from "../i18n/Tr";
/**
 * Přepínač účtů a zámek obrazovky na sdíleném počítači.
 *
 * Jedna komponenta pro obě situace, protože vypadají stejně: seznam lidí
 * (přihlášený + zaparkovaní), klepnutí na člověka, PIN na číselné
 * klávesnici. Liší se jen tím, že zámek nejde zavřít – odemkne ho jen PIN
 * přihlášeného nebo přepnutí na kolegu.
 *
 * Kdo PIN nemá (nebo ho zapomněl), přihlásí se heslem a PIN si při tom
 * povinně nastaví – heslo se na sdíleném počítači zadává jen jednou.
 *
 * Zámek po nečinnosti se hlídá tady, ne v App: potřebuje vědět, jestli má
 * přihlášený PIN. Bez PINu se nezamyká – zamčená obrazovka bez cesty ven
 * by byla horší než žádný zámek.
 *
 * Zamčení se drží v localStorage (`zamcenaObrazovka`, pro každého
 * přihlášeného zvlášť), ne ve stavu: F5, zavření okna ani nová záložka
 * zámek nezruší a záložky téhož člověka se zamykají a odemykají spolu
 * (událost `storage`). Ven vede jen PIN, přihlášení heslem (i pro
 * přihlášeného, který PIN nemá nebo zapomněl), přepnutí na kolegu, nebo
 * odhlášení – a po něm zámek padne až s přihlášením heslem.
 */
type Rezim = "dialog" | "zamek";
type Heslem = { email: string; userId?: string; duvod?: string; vzdyNovyPin?: boolean };

const BEZ_PINU = trText("Tento účet ještě nemá PIN. Přihlaste se heslem a PIN si rovnou nastavte – příště už stačí ten.");

export function PrepinacUctu({ userId, email, profil }: {
  userId: string;
  email: string | null;
  profil: { nickname: string | null; avatarUrl: string | null } | null;
}) {
  /* Kdo se přihlásil heslem a před nastavením PINu obnovil stránku, dostane krok znovu. */
  const [cekaNaPinPoNacteni] = useState(() => !zamcenaObrazovka(userId) && cekaNaPin() === userId);
  /* Jen dialog; zamčení se čte z úložiště (viz `aktivniRezim`). */
  const [rezim, setRezim] = useState<Rezim | null>(() => (cekaNaPinPoNacteni ? "dialog" : null));
  /* Překreslení, když se zámek změní (tady nebo v jiné záložce). */
  const [, setVerzeZamku] = useState(0);
  const [zaparkovane, setZaparkovane] = useState<ZaparkovanyUcet[]>(() => nactiZaparkovane());
  const [mamPin, setMamPin] = useState<boolean | null>(null);
  const [vybrany, setVybrany] = useState<ZaparkovanyUcet | "ja" | null>(null);
  const [pin, setPin] = useState("");
  const [chyba, setChyba] = useState<string | null>(null);
  const [pracuje, setPracuje] = useState(false);
  /* Přihlášení heslem: nový účet (email prázdný) nebo odložený účet bez
     PINu / se zapomenutým PINem (email daný, po přihlášení se z trezoru vyhodí). */
  const [heslem, setHeslem] = useState<Heslem | null>(null);
  const [novyEmail, setNovyEmail] = useState("");
  const [noveHeslo, setNoveHeslo] = useState("");
  /* Zapomenuté heslo přímo v přepínači: kód z e-mailu a nové heslo (stejné funkce jako přihlašovací obrazovka). */
  const [obnova, setObnova] = useState<null | "kod">(null);
  const [kodObnovy, setKodObnovy] = useState("");
  const [hesloObnovy, setHesloObnovy] = useState("");
  /* Krok po přihlášení heslem, když účet PIN ještě nemá (nebo ho člověk zapomněl). */
  const [pinKrok, setPinKrok] = useState<{ jmeno: string } | null>(() =>
    cekaNaPinPoNacteni ? { jmeno: profil?.nickname?.trim() || email?.split("@")[0] || tr("účet") } : null);
  const [novyPin, setNovyPin] = useState("");
  const [novyPinZnovu, setNovyPinZnovu] = useState("");
  const pinRef = useRef<HTMLInputElement>(null);
  /* Telefon se po nečinnosti nezamyká – je osobní a zamyká ho systém. */
  const telefon = useIsNarrow();

  const nactiPin = useCallback(() => {
    maPin(userId).then(setMamPin).catch(() => setMamPin(null));
  }, [userId]);

  const vynuluj = () => { setVybrany(null); setPin(""); setChyba(null); setHeslem(null); setPinKrok(null); setObnova(null); };

  /* Zamčení je jen v úložišti, ne ve stavu: dokud tam záznam pro tohoto
     člověka leží, obrazovka je zamčená – po F5, v nové záložce i kdyby
     cokoli ve stavu spadlo na „nic“. */
  const aktivniRezim: Rezim | null = zamcenaObrazovka(userId) ? "zamek" : rezim;

  /* Krok „Nastavte si PIN“ čekající na jiného člověka už neplatí. */
  useEffect(() => {
    const ceka = cekaNaPin();
    if (ceka && ceka !== userId) zahodCekaniNaPin();
  }, [userId]);

  /* Přihlášený se změnil pod rukama (druhá záložka přepnula účet nebo se
     v ní přihlásil někdo jiný): záložka se musí znovu načíst, jinak by
     ukazovala jednoho člověka a zapisovala pod druhým. */
  const puvodniUzivatel = useRef(userId);
  useEffect(() => {
    if (puvodniUzivatel.current !== userId) obnovBezDotazu();
  }, [userId]);

  useEffect(() => {
    const naUloziste = (e: StorageEvent) => {
      if (e.key === KLIC_ZAMCENO) {
        // Zamčeno / odemčeno v jiné záložce (stejný člověk, sdílené úložiště).
        if (zamcenaObrazovka(userId)) { vynuluj(); setRezim(null); }
        setVerzeZamku((v) => v + 1);
        return;
      }
      if (e.key != null && e.key === klicRelace() && jinyClovekVUlozisti(e.newValue, userId)) obnovBezDotazu();
    };
    const naZamceni = () => setVerzeZamku((v) => v + 1);
    window.addEventListener("storage", naUloziste);
    window.addEventListener(UDALOST_ZAMCENI, naZamceni);
    return () => {
      window.removeEventListener("storage", naUloziste);
      window.removeEventListener(UDALOST_ZAMCENI, naZamceni);
    };
  }, [userId]);

  /* Pod zámkem nesmí jít nic ovládat klávesnicí (Tab do aplikace pod ním)
     ani číst čtečkou – zámek je v portálu mimo #root. */
  useEffect(() => {
    if (aktivniRezim !== "zamek") return;
    const root = document.getElementById("root");
    if (!root) return;
    root.setAttribute("inert", "");
    root.setAttribute("aria-hidden", "true");
    return () => { root.removeAttribute("inert"); root.removeAttribute("aria-hidden"); };
  }, [aktivniRezim]);

  useEffect(() => {
    nactiPin();
    const naZaparkovane = () => setZaparkovane(nactiZaparkovane());
    // Přepínač přes zámek neotevře nic – zámek by tím zmizel.
    const otevri = () => { if (zamcenaObrazovka(userId)) return; setRezim("dialog"); vynuluj(); };
    const zamkni = () => {
      // Už zamčeno (časovač nečinnosti běží i nad zámkem) – nerozbíjet rozepsaný PIN/heslo.
      if (zamcenaObrazovka(userId)) return;
      // Stav PINu se po jeho uložení teprve dotahuje ze serveru; kdo klepne
      // na „Zamknout“ hned po nastavení, nesmí dostat „nejdřív nastavte PIN“.
      const rozhodni = (ma: boolean) => {
        setMamPin(ma);
        if (!ma) {
          showToast(tr("Nejdřív si v Nastavení → Můj účet nastavte PIN, jinak by obrazovka nešla odemknout."), "info");
          return;
        }
        vynuluj();
        setRezim(null);
        zamkniObrazovku(userId);
      };
      if (mamPin === true) rozhodni(true);
      else maPin(userId).then(rozhodni).catch(() => showToast(tr("Stav PINu se nepodařilo ověřit – zkuste to znovu."), "error"));
    };
    window.addEventListener(UDALOST_ZAPARKOVANE, naZaparkovane);
    window.addEventListener("storage", naZaparkovane);
    window.addEventListener(UDALOST_PIN_ZMENEN, nactiPin);
    window.addEventListener(UDALOST_OTEVRIT_PREPINAC, otevri);
    window.addEventListener(UDALOST_ZAMKNOUT, zamkni);
    return () => {
      window.removeEventListener(UDALOST_ZAPARKOVANE, naZaparkovane);
      window.removeEventListener("storage", naZaparkovane);
      window.removeEventListener(UDALOST_PIN_ZMENEN, nactiPin);
      window.removeEventListener(UDALOST_OTEVRIT_PREPINAC, otevri);
      window.removeEventListener(UDALOST_ZAMKNOUT, zamkni);
    };
  }, [nactiPin, mamPin, userId]);

  /* Zámek po nečinnosti. Časovač se natahuje při každé aktivitě; pohyb myši
     se bere nejvýš jednou za sekundu, ať se neobnovuje stokrát za vteřinu. */
  useEffect(() => {
    let minut = zamekPoMinutach();
    let casovac: number | null = null;
    let posledni = 0;
    const hlida = () => minut > 0 && mamPin === true && !telefon;
    /* Čas poslední aktivity je společný všem kartám a přežije zavření okna i
       uspání. Dřív měla každá karta svůj odpočet: nečinná zamkla i tu, ve které
       se pracovalo, a po probuzení počítače se začínalo od nuly bez PINu. */
    const zkontroluj = () => {
      if (casovac) window.clearTimeout(casovac);
      casovac = null;
      if (!hlida()) return;
      const zbyva = zbyvaDoZamku(minut, Date.now(), posledniAktivita());
      if (zbyva <= 0) { window.dispatchEvent(new CustomEvent(UDALOST_ZAMKNOUT)); return; }
      casovac = window.setTimeout(zkontroluj, zbyva);
    };
    const aktivita = () => {
      const ted = Date.now();
      if (ted - posledni < 1000) return;
      posledni = ted;
      if (hlida() && zbyvaDoZamku(minut, ted, posledniAktivita()) <= 0) { zkontroluj(); return; }
      zapisAktivitu(ted);
      zkontroluj();
    };
    const naOciich = () => { if (document.visibilityState === "visible") zkontroluj(); };
    const zmenaNastaveni = () => { minut = zamekPoMinutach(); zapisAktivitu(Date.now()); zkontroluj(); };
    if (posledniAktivita() === 0) zapisAktivitu(Date.now());
    zkontroluj();
    document.addEventListener("visibilitychange", naOciich);
    for (const u of ["pointerdown", "keydown", "mousemove", "touchstart", "wheel"]) window.addEventListener(u, aktivita, { passive: true });
    window.addEventListener(UDALOST_ZAMEK_ZMENEN, zmenaNastaveni);
    return () => {
      if (casovac) window.clearTimeout(casovac);
      for (const u of ["pointerdown", "keydown", "mousemove", "touchstart", "wheel"]) window.removeEventListener(u, aktivita);
      window.removeEventListener(UDALOST_ZAMEK_ZMENEN, zmenaNastaveni);
      document.removeEventListener("visibilitychange", naOciich);
    };
  }, [mamPin, telefon]);

  useEffect(() => {
    if (vybrany) window.setTimeout(() => pinRef.current?.focus(), 0);
  }, [vybrany]);

  const zavri = useCallback(() => {
    // Zámek nejde zavřít; a po přihlášení heslem už je relace přepnutá –
    // zavření by nechalo aplikaci v půli cesty, tak se místo toho dokončí.
    if (aktivniRezim === "zamek") return;
    if (pinKrok) { dokonciPrepnuti(); return; }
    setRezim(null);
  }, [aktivniRezim, pinKrok]);

  useEffect(() => {
    if (!aktivniRezim) return;
    const naKlavesu = (e: KeyboardEvent) => { if (e.key === "Escape") zavri(); };
    window.addEventListener("keydown", naKlavesu);
    return () => window.removeEventListener("keydown", naKlavesu);
  }, [aktivniRezim, zavri]);

  const otevriHeslem = (cil: Heslem) => {
    setHeslem(cil);
    setNovyEmail(cil.email);
    setNoveHeslo("");
    setNovyPin("");
    setNovyPinZnovu("");
    setVybrany(null);
    setPin("");
    setChyba(null);
  };

  const potvrdPin = useCallback(async (hodnota: string) => {
    if (!vybrany || !jePlatnyPin(hodnota) || pracuje) return;
    setPracuje(true);
    setChyba(null);
    try {
      if (vybrany === "ja") {
        await odemkniAktualni(userId, hodnota);
        setRezim(null);
      } else {
        await prepniNaUcet(vybrany, hodnota, profil, userId);
        // Stránka se znovu načítá – nic dalšího.
      }
    } catch (e) {
      const zprava = textChyby(e);
      if (zprava.includes(hlaskaPinu({ ok: false, duvod: "bez_pinu" }))) {
        // I přihlášený bez PINu (třeba si ho mezitím zrušil) se ze zámku dostane heslem.
        otevriHeslem(vybrany === "ja" ? { email: email ?? "", userId, duvod: trD(BEZ_PINU) } : { email: vybrany.email ?? "", userId: vybrany.userId, duvod: trD(BEZ_PINU) });
        return;
      }
      setChyba(zprava);
      setPin("");
      window.setTimeout(() => pinRef.current?.focus(), 0);
    } finally {
      setPracuje(false);
    }
  }, [vybrany, pracuje, userId, profil, email]);

  const naZmenuPinu = (hodnota: string) => {
    const cisla = hodnota.replace(/\D/g, "").slice(0, 4);
    setPin(cisla);
    setChyba(null);
    if (cisla.length === 4) void potvrdPin(cisla);
  };

  /* Zaparkovaný účet bez PINu nemá na co čekat – rovnou heslo. Když se stav
     nepodaří zjistit, zkusí se PIN a server řekne „bez_pinu“ sám. */
  const vyberZaparkovaneho = async (u: ZaparkovanyUcet) => {
    const ma = await maPin(u.userId).catch(() => true);
    if (ma) { setVybrany(u); setPin(""); setChyba(null); return; }
    otevriHeslem({ email: u.email ?? "", userId: u.userId, duvod: trD(BEZ_PINU) });
  };

  const pridej = async (e: FormEvent) => {
    e.preventDefault();
    if (pracuje || !heslem) return;
    setPracuje(true);
    setChyba(null);
    try {
      /* Po úspěchu se stránka vždy znovu načítá; krok „Nastavte si PIN“
         (účet bez PINu) otevře až načtená stránka – viz pridejUcetHeslem.
         Do té doby zůstává formulář „pracuje“, ať se nedá odeslat znovu. */
      await pridejUcetHeslem(novyEmail, noveHeslo, profil, heslem.userId, heslem.vzdyNovyPin);
    } catch (err) {
      setChyba(textChyby(err));
      setPracuje(false);
    }
  };

  const posliKodObnovy = async () => {
    if (pracuje || !supabase) return;
    if (!novyEmail.trim()) { setChyba(tr("Vyplňte e-mail.")); return; }
    setPracuje(true);
    setChyba(null);
    try {
      const { data, error } = await supabase.functions.invoke("password-reset-request", { body: { email: novyEmail.trim() } });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      setKodObnovy("");
      setHesloObnovy("");
      setObnova("kod");
    } catch (err) {
      setChyba(await textChybyFunkce(err, tr("Nepodařilo se odeslat kód.")));
    } finally {
      setPracuje(false);
    }
  };

  const zmenHeslo = async (e: FormEvent) => {
    e.preventDefault();
    if (pracuje || !supabase) return;
    if (!kodObnovy.trim()) { setChyba("Zadejte kód z e-mailu."); return; }
    const spatne = chybaHesla(hesloObnovy);
    if (spatne) { setChyba(spatne); return; }
    setPracuje(true);
    setChyba(null);
    try {
      const { data, error } = await supabase.functions.invoke("password-reset-confirm", {
        body: { email: novyEmail.trim(), token: kodObnovy.trim(), newPassword: hesloObnovy },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      setObnova(null);
      setNoveHeslo("");
      showToast(tr("Heslo je změněné. Přihlaste se novým heslem."), "success");
    } catch (err) {
      setChyba(await textChybyFunkce(err, tr("Nepodařilo se změnit heslo.")));
    } finally {
      setPracuje(false);
    }
  };

  const ulozNovyPin = async (e: FormEvent) => {
    e.preventDefault();
    if (pracuje) return;
    if (!jePlatnyPin(novyPin)) { setChyba(tr("PIN musí mít přesně čtyři číslice.")); return; }
    if (novyPin !== novyPinZnovu) { setChyba(tr("PIN se v obou polích neshoduje.")); return; }
    setPracuje(true);
    setChyba(null);
    try {
      await nastavPin(novyPin);
      dokonciPrepnuti();
    } catch (err) {
      setChyba(textChyby(err));
      setPracuje(false);
    }
  };

  /* Ven ze zámku i bez PINu a hesla: odhlásit (jen na tomhle počítači).
     Zámek tím nepadá – zruší ho až přihlášení heslem. */
  const odhlasit = async () => {
    if (pracuje) return;
    setPracuje(true);
    try {
      clearOnSignOut();
      await odhlasitTotoZarizeni();
    } catch (err) {
      setChyba(textChyby(err));
    } finally {
      setPracuje(false);
    }
  };

  if (!aktivniRezim) return null;

  const jmeno = profil?.nickname?.trim() || email?.split("@")[0] || tr("Já");
  const zamek = aktivniRezim === "zamek";
  // width + box-sizing: bez nich vstupy v Safari přetečou kartu (výchozí šířka inputu je „size“, ne rodič).
  const poleStyl = { width: "100%", minWidth: 0, boxSizing: "border-box", padding: "10px 12px", borderRadius: 10, border: "1px solid var(--border)", background: "var(--panel-2)", color: "var(--text)", font: "inherit" } as const;

  const avatar = (nick: string | null, url: string | null, mail: string | null) => {
    const text = (nick?.trim() || mail?.split("@")[0] || "?").trim();
    return url ? (
      <img src={url} alt="" style={{ width: 40, height: 40, borderRadius: "50%", objectFit: "cover" }} />
    ) : (
      <span style={{ width: 40, height: 40, borderRadius: "50%", background: "var(--accent-soft)", color: "var(--accent-citelny, var(--accent))", display: "grid", placeItems: "center", fontWeight: 800 }}>
        {text.slice(0, 2).toUpperCase()}
      </span>
    );
  };

  const radek = (klic: string, nick: string | null, url: string | null, mail: string | null, popis: string, aktivni: boolean, onClick: (() => void) | null, onOdebrat: (() => void) | null) => (
    <div key={klic} style={{ display: "flex", alignItems: "center", gap: 10 }}>
      <button
        type="button"
        onClick={onClick ?? undefined}
        disabled={!onClick}
        style={{
          flex: 1, display: "flex", alignItems: "center", gap: 12, padding: "10px 12px", borderRadius: 12,
          border: aktivni ? "2px solid var(--accent)" : "1px solid var(--border)", background: "var(--panel)",
          color: "var(--text)", cursor: onClick ? "pointer" : "default", textAlign: "left", font: "inherit",
        }}
      >
        {avatar(nick, url, mail)}
        <span style={{ display: "grid", gap: 2, minWidth: 0 }}>
          <b style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{nick?.trim() || mail?.split("@")[0] || tr("Účet")}</b>
          <span style={{ fontSize: 12, color: "var(--muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{popis}</span>
        </span>
      </button>
      {onOdebrat && (
        <button type="button" onClick={onOdebrat} aria-label={tr("Odebrat z tohoto počítače")} title={tr("Odebrat z tohoto počítače")} style={{ background: "transparent", border: "none", color: "var(--muted)", cursor: "pointer", fontSize: 18 }}>×</button>
      )}
    </div>
  );

  /* Číselná klávesnice jako na zamčeném telefonu: kulatá tlačítka, čtyři
     tečky nahoře. Skryté textové pole pod ní zůstává kvůli fyzické
     klávesnici (a čtečkám) – obojí píše do stejného PINu. */
  const klavesa = (popisek: string, onClick: () => void, aria?: string, ghost = false) => (
    <button
      key={popisek}
      type="button"
      onClick={onClick}
      disabled={pracuje}
      aria-label={aria ?? popisek}
      style={{
        width: 64, height: 64, borderRadius: "50%", border: ghost ? "none" : "1px solid var(--border)",
        background: ghost ? "transparent" : "var(--panel-2)", color: "var(--text)", fontSize: ghost ? 16 : 24, fontWeight: 600,
        cursor: "pointer", display: "grid", placeItems: "center", font: "inherit", touchAction: "manipulation",
      }}
    >
      {popisek}
    </button>
  );
  const klavesnice = (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 64px)", gap: 12, justifyContent: "center" }}>
      {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((c) => klavesa(c, () => naZmenuPinu(pin + c)))}
      <span />
      {klavesa("0", () => naZmenuPinu(pin + "0"))}
      {klavesa("⌫", () => naZmenuPinu(pin.slice(0, -1)), tr("Smazat poslední číslici"), true)}
    </div>
  );
  const tecky = (
    <div aria-hidden="true" style={{ display: "flex", gap: 14, justifyContent: "center", padding: "4px 0" }}>
      {[0, 1, 2, 3].map((i) => (
        <span key={i} style={{ width: 14, height: 14, borderRadius: "50%", border: "2px solid var(--text)", background: i < pin.length ? "var(--text)" : "transparent", transition: "background 80ms" }} />
      ))}
    </div>
  );

  const obsah = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={zamek ? tr("Obrazovka je zamčená") : tr("Přepnout účet")}
      data-prepinac-uctu={aktivniRezim}
      onClick={(e) => { if (e.target === e.currentTarget) zavri(); }}
      style={{
        position: "fixed", inset: 0, zIndex: 5000, display: "grid", placeItems: "center", padding: 16,
        background: zamek ? "var(--bg)" : "rgba(0,0,0,0.45)", backdropFilter: zamek ? undefined : "blur(4px)",
      }}
    >
      <div style={{ width: "min(420px, 100%)", minWidth: 0, boxSizing: "border-box", background: "var(--panel)", border: "1px solid var(--border)", borderRadius: 16, boxShadow: "var(--shadow-soft)", padding: 20, display: "grid", gap: 14 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <div style={{ fontWeight: 900, fontSize: 18 }}>{zamek ? tr("Kdo pokračuje?") : tr("Přepnout účet")}</div>
          {!zamek && <Button size="sm" variant="ghost" onClick={zavri} aria-label={tr("Zavřít")}>✕</Button>}
        </div>

        {!vybrany && !heslem && !pinKrok && (
          <div style={{ display: "grid", gap: 8 }}>
            {radek("ja", profil?.nickname ?? null, profil?.avatarUrl ?? null, email, zamek ? (email ?? tr("přihlášen")) : tr("přihlášen"), true, zamek ? () => setVybrany("ja") : null, null)}
            {zaparkovane.filter((u) => u.userId !== userId).map((u) =>
              radek(u.userId, u.nickname, u.avatarUrl, u.email, u.email ?? tr("přihlášený účet"), false, () => { void vyberZaparkovaneho(u); }, zamek ? null : () => odeberZaparkovanyUcet(u.userId))
            )}
            <Button variant="soft" onClick={() => otevriHeslem({ email: "" })}>{tr("Přidat účet…")}</Button>
            {mamPin === false && !zamek && (
              <div style={{ fontSize: 12, color: "var(--muted)" }}>{tr("Bez PINu se k vašemu účtu na tomto počítači vrátíte jen heslem – nastavte si ho v Nastavení → Můj účet.")}</div>
            )}
            {zamek && (
              <Button variant="ghost" size="sm" onClick={() => { void odhlasit(); }} disabled={pracuje}>{tr("Odhlásit se")}</Button>
            )}
          </div>
        )}

        {vybrany && (
          <div style={{ display: "grid", gap: 12 }}>
            <div style={{ fontSize: 14, textAlign: "center" }}>
              <Tr t="PIN pro <b>{jmeno}</b>" b={(o) => <b>{o}</b>} jmeno={vybrany === "ja" ? jmeno : vybrany.nickname?.trim() || vybrany.email || tr("účet")} />
            </div>
            {tecky}
            <input
              ref={pinRef}
              type="password"
              inputMode="numeric"
              pattern="[0-9]*"
              autoComplete="one-time-code"
              maxLength={4}
              value={pin}
              disabled={pracuje}
              onChange={(e) => naZmenuPinu(e.target.value)}
              aria-label={tr("PIN")}
              style={{ position: "absolute", width: 1, height: 1, opacity: 0, overflow: "hidden", pointerEvents: "none" }}
            />
            {klavesnice}
            <div role="status" aria-live="polite" style={{ minHeight: 18, textAlign: "center", fontSize: 13, color: chyba ? "var(--danger-text, #c0392b)" : "var(--muted)" }}>
              {chyba ? <span role="alert">{chyba}</span> : pracuje ? tr("Ověřuji…") : ""}
            </div>
            <div style={{ display: "flex", gap: 8, justifyContent: "space-between", alignItems: "center" }}>
              <Button variant="ghost" size="sm" onClick={() => { setVybrany(null); setPin(""); setChyba(null); }} disabled={pracuje}>{tr("Zpět")}</Button>
              {(vybrany !== "ja" || zamek) && (
                <button type="button" disabled={pracuje} onClick={() => otevriHeslem(vybrany === "ja"
                  ? { email: email ?? "", userId, duvod: tr("Přihlaste se heslem a nastavte si nový PIN."), vzdyNovyPin: true }
                  : { email: vybrany.email ?? "", userId: vybrany.userId, duvod: tr("Přihlaste se heslem a nastavte si nový PIN."), vzdyNovyPin: true })} style={{ background: "transparent", border: "none", color: "var(--muted)", cursor: "pointer", fontSize: 12, textDecoration: "underline", font: "inherit" }}>
                  {tr("Nevíte PIN? Přihlásit heslem")}
                </button>
              )}
            </div>
          </div>
        )}

        {heslem && obnova === "kod" && (
          <form onSubmit={zmenHeslo} style={{ display: "grid", gap: 10, minWidth: 0 }}>
            <div style={{ fontSize: 13, color: "var(--muted)" }}>
              <Tr t="Pokud účet <b>{novyEmail}</b> existuje, přišel na něj e-mail s kódem. Zadejte ho a nové heslo." b={(o) => <b>{o}</b>} novyEmail={novyEmail} />
            </div>
            <input inputMode="numeric" autoComplete="one-time-code" required autoFocus placeholder={tr("Kód z e-mailu")} value={kodObnovy} onChange={(e) => setKodObnovy(e.target.value)} disabled={pracuje} aria-label={tr("Kód z e-mailu")} style={poleStyl} />
            <input type="password" required autoComplete="new-password" placeholder={trD(PLACEHOLDER_HESLA, { MIN_DELKA_HESLA })} value={hesloObnovy} onChange={(e) => setHesloObnovy(e.target.value)} disabled={pracuje} aria-label={tr("Nové heslo")} style={poleStyl} />
            {chyba && <div role="alert" style={{ color: "var(--danger-text, #c0392b)", fontSize: 13 }}>{chyba}</div>}
            <div style={{ display: "flex", gap: 8, justifyContent: "space-between" }}>
              <Button variant="ghost" size="sm" type="button" onClick={() => { setObnova(null); setChyba(null); }} disabled={pracuje}>{tr("Zpět")}</Button>
              <Button variant="primary" size="sm" type="submit" disabled={pracuje || !kodObnovy || !hesloObnovy}>{pracuje ? tr("Ukládám…") : tr("Změnit heslo")}</Button>
            </div>
          </form>
        )}

        {heslem && !obnova && (
          <form onSubmit={pridej} style={{ display: "grid", gap: 10, minWidth: 0 }}>
            <div style={{ fontSize: 13, color: "var(--muted)" }}>
              {heslem.duvod ?? <Tr t="Přihlásí dalšího člověka heslem; <b>{jmeno}</b> zůstane přihlášený a vrátí se PINem." b={(o) => <b>{o}</b>} jmeno={jmeno} />}
            </div>
            <input type="email" required autoComplete="username" placeholder={tr("E-mail")} value={novyEmail} onChange={(e) => setNovyEmail(e.target.value)} readOnly={!!heslem.userId} disabled={pracuje} aria-label={tr("E-mail")} style={{ ...poleStyl, opacity: heslem.userId ? 0.7 : 1 }} />
            <input type="password" required autoComplete="current-password" placeholder={tr("Heslo")} value={noveHeslo} onChange={(e) => setNoveHeslo(e.target.value)} disabled={pracuje} aria-label={tr("Heslo")} autoFocus={!!heslem.userId} style={poleStyl} />
            <button type="button" onClick={posliKodObnovy} disabled={pracuje || !novyEmail} style={{ justifySelf: "start", background: "none", border: "none", padding: 0, color: "var(--accent-pismo, var(--accent))", fontSize: 13, cursor: "pointer" }}>{tr("Zapomněl jsem heslo")}</button>
            {chyba && <div role="alert" style={{ color: "var(--danger-text, #c0392b)", fontSize: 13 }}>{chyba}</div>}
            <div style={{ display: "flex", gap: 8, justifyContent: "space-between" }}>
              <Button variant="ghost" size="sm" type="button" onClick={() => { setHeslem(null); setChyba(null); }} disabled={pracuje}>{tr("Zpět")}</Button>
              <Button variant="primary" size="sm" type="submit" disabled={pracuje || !novyEmail || !noveHeslo}>{pracuje ? tr("Přihlašuji…") : tr("Přihlásit a přepnout")}</Button>
            </div>
          </form>
        )}

        {pinKrok && (
          <form onSubmit={ulozNovyPin} style={{ display: "grid", gap: 10, minWidth: 0 }}>
            <div style={{ fontSize: 13, color: "var(--muted)" }}>
              <Tr t="Přihlášeno jako <b>{jmeno}</b>. Nastavte si PIN pro přepínání na tomto počítači – čtyři číslice, dvakrát. Příště už stačí ten." b={(o) => <b>{o}</b>} jmeno={pinKrok.jmeno} />
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              <input type="password" inputMode="numeric" pattern="[0-9]*" maxLength={4} required autoFocus placeholder={tr("PIN")} value={novyPin} onChange={(e) => setNovyPin(e.target.value.replace(/\D/g, ""))} disabled={pracuje} aria-label={tr("Nový PIN")} autoComplete="new-password" style={{ ...poleStyl, textAlign: "center", letterSpacing: 8 }} />
              <input type="password" inputMode="numeric" pattern="[0-9]*" maxLength={4} required placeholder={tr("PIN znovu")} value={novyPinZnovu} onChange={(e) => setNovyPinZnovu(e.target.value.replace(/\D/g, ""))} disabled={pracuje} aria-label={tr("Nový PIN znovu")} autoComplete="new-password" style={{ ...poleStyl, textAlign: "center", letterSpacing: 8 }} />
            </div>
            {chyba && <div role="alert" style={{ color: "var(--danger-text, #c0392b)", fontSize: 13 }}>{chyba}</div>}
            <div style={{ display: "flex", justifyContent: "flex-end" }}>
              <Button variant="primary" size="sm" type="submit" disabled={pracuje || novyPin.length !== 4 || novyPinZnovu.length !== 4}>{pracuje ? tr("Ukládám…") : tr("Uložit PIN a pokračovat")}</Button>
            </div>
          </form>
        )}
      </div>
    </div>
  );

  return createPortal(obsah, document.body);
}
