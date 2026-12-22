import { createContext, useContext } from "react";

/**
 * Je stránka, ve které komponenta žije, právě ta zobrazená?
 *
 * Navštívené stránky zůstávají v App.tsx namontované a jen se schovají přes
 * `display: none`. To ale neschová nic, co stránka vykresluje portálem do
 * `document.body` (lepivá lišta akcí, detail přes celou obrazovku) – portál
 * leží mimo skrytý kontejner. Takové prvky se proto musí řídit tímhle
 * příznakem, jinak zůstanou viset i nad ostatními stránkami.
 *
 * Mimo poskytovatele (testy, samostatné vykreslení) je výchozí hodnota true.
 */
export const StrankaAktivniContext = createContext(true);

export function useStrankaAktivni(): boolean {
  return useContext(StrankaAktivniContext);
}
