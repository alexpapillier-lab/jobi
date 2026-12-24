import { useEffect, useRef } from "react";

/**
 * Rozepsané formuláře, které ještě nejsou uložené.
 *
 * Ptá se tichá aktualizace webu (nesmí záložku obnovit nad rozdělanou prací)
 * a zavření nebo obnovení karty (prohlížeč se zeptá). Dotaz jde přes funkce,
 * ne přes stav, aby každé písmeno ve formuláři nepřekreslovalo aplikaci.
 */
const zdroje = new Set<() => boolean>();

export function jeRozdelano(): boolean {
  for (const f of zdroje) if (f()) return true;
  return false;
}

export function prihlasRozdelano(zdroj: () => boolean): () => void {
  zdroje.add(zdroj);
  return () => { zdroje.delete(zdroj); };
}

/** Přihlásí formulář; `jeZmeneno` se volá, až když se někdo ptá. */
export function useRozdelano(jeZmeneno: () => boolean): void {
  const ref = useRef(jeZmeneno);
  useEffect(() => { ref.current = jeZmeneno; });
  useEffect(() => prihlasRozdelano(() => ref.current()), []);
}

/** Formulář, který se otevírá předvyplněný: rozdělaný je, až když se liší od stavu při otevření. */
export function useRozdelanyFormular(otevreny: boolean, hodnota: unknown): void {
  const pocatek = useRef<string | null>(null);
  useEffect(() => {
    if (!otevreny) pocatek.current = null;
    else if (pocatek.current === null) pocatek.current = JSON.stringify(hodnota);
  }, [otevreny, hodnota]);
  useRozdelano(() => otevreny && pocatek.current !== null && JSON.stringify(hodnota) !== pocatek.current);
}

let bezDotazu = false;

/**
 * Obnovení, které se nesmí dát odmítnout: v prohlížeči je přihlášený někdo
 * jiný. „Zůstat na stránce“ by nechalo na obrazovce data předchozího člověka.
 */
export function obnovBezDotazu(): void {
  bezDotazu = true;
  window.location.reload();
}

/** Zavření nebo obnovení karty s rozdělaným formulářem: prohlížeč se zeptá. */
export function hlidejZavreniKarty(okno: Window = window): () => void {
  const na = (e: BeforeUnloadEvent) => {
    if (bezDotazu || !jeRozdelano()) return;
    e.preventDefault();
    e.returnValue = "";
  };
  okno.addEventListener("beforeunload", na);
  return () => okno.removeEventListener("beforeunload", na);
}
