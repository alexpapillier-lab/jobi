/** Sdílený kontext formuláře „Zapsat platbu“ a barvy stavů povinností. */
import { createContext, useContext } from "react";
import type { Ton } from "../prehled";
import type { Mesic, StavPovinnosti } from "./model";

export const TON_POVINNOSTI: Record<StavPovinnosti, Ton> = {
  zaplaceno: "ok", castecne: "pozor", k_overeni: "pozor", po_splatnosti: "problem", ceka_splatnost: "klid", bez_povinnosti: "klid", nedostupne: "klid",
};

/** Kontext otevření formuláře: servis, případně měsíc a faktura (faktura má přednost). */
export type CilZapisu = { serviceId: string; obdobi?: Mesic; fakturaId?: string };
export const KontextZapisu = createContext<{ otevri: (c: CilZapisu) => void; zmena: number }>({ otevri: () => {}, zmena: 0 });

/** Otevření formuláře odkudkoli; `zmena` se zvýší po každém úspěšném zápisu (obnovení dat). */
export const useZapisPlatby = () => useContext(KontextZapisu);
