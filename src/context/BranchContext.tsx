/**
 * Aktivní pobočka a seznam poboček servisu.
 *
 * `activeBranchId === null` znamená „všechny pobočky“. Volba se pamatuje
 * na zařízení zvlášť pro každý servis; při prvním otevření se vezme
 * domovská pobočka člena, jinak všechny. Servis s jedinou pobočkou
 * (`isMulti === false`) žádný přepínač neukazuje a filtry nefiltrují.
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  loadBranches,
  loadMyBranchAccess,
  setCachedBranches,
  subscribeBranches,
  type Branch,
  type MujPristupKPobockam,
} from "../lib/branches";
import { useObnovaPoVypadku } from "../hooks/useObnovaPoVypadku";

export type BranchContextValue = {
  branches: Branch[];
  loading: boolean;
  /** Tabulka poboček na serveru chybí – chovat se jako bez poboček. */
  unavailable: boolean;
  /** null = všechny pobočky. */
  activeBranchId: string | null;
  setActiveBranchId: (id: string | null) => void;
  activeBranch: Branch | null;
  defaultBranch: Branch | null;
  homeBranchId: string | null;
  /** Člen vidí jen některé pobočky (branch_ids / branch_only); hlídá i RLS. */
  omezenyNaPobocky: boolean;
  isMulti: boolean;
  branchById: (id: string | null | undefined) => Branch | null;
  /** Pobočka pro novou zakázku: aktivní, jinak domovská, jinak výchozí. */
  branchForNew: Branch | null;
  reload: () => Promise<void>;
};

const EMPTY: BranchContextValue = {
  branches: [],
  loading: false,
  unavailable: false,
  activeBranchId: null,
  setActiveBranchId: () => {},
  activeBranch: null,
  defaultBranch: null,
  homeBranchId: null,
  omezenyNaPobocky: false,
  isMulti: false,
  branchById: () => null,
  branchForNew: null,
  reload: async () => {},
};

const BranchContext = createContext<BranchContextValue>(EMPTY);

const storageKey = (serviceId: string) => `jobsheet_active_branch__${serviceId}`;

function readStored(serviceId: string): string | null | undefined {
  try {
    const v = localStorage.getItem(storageKey(serviceId));
    if (v === null) return undefined; // nic uloženo
    return v === "" ? null : v;
  } catch {
    return undefined;
  }
}

function writeStored(serviceId: string, id: string | null) {
  try {
    localStorage.setItem(storageKey(serviceId), id ?? "");
  } catch {
    /* ignore */
  }
}

/**
 * `enabled` = servis má modul Pobočky (placený, zapíná se v Owner panelu).
 * Bez modulu se pobočky chovají jako jedna: žádný přepínač, žádný filtr,
 * zakázky padají do výchozí pobočky. Data zůstávají, jen se neukazují.
 */
export function BranchProvider({ serviceId, userId, enabled = true, children }: { serviceId: string | null; userId: string | null; enabled?: boolean; children: React.ReactNode }) {
  const [branches, setBranches] = useState<Branch[]>([]);
  const [loading, setLoading] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [homeBranchId, setHomeBranchId] = useState<string | null>(null);
  /** Člen omezený na jedinou pobočku: přepínač se neukáže, aktivní je vždy ta jedna. */
  const [zamcena, setZamcena] = useState(false);
  /**
   * Pobočky, na které člen vidí; null = všechny. Podle toho se filtruje i po
   * změnách v pobočkách. Jen ref: kdyby na nich `reload` závisel, změnil by se
   * po každém načtení (nové pole) a efekt níž by se spustil znovu – omezený
   * člen pak stahoval pobočky a své členství pořád dokola (stovky dotazů za s).
   */
  const povoleneRef = useRef<string[] | null>(null);
  /** Jen příznak pro ostatní (Kalendář: častější pojistka); boolean, ať nevyvolá smyčku. */
  const [omezeny, setOmezeny] = useState(false);
  const [activeBranchId, setActiveState] = useState<string | null>(null);
  const initializedFor = useRef<string | null>(null);
  /** Pobočky se nenačetly: zkouší se znovu, prázdný seznam by vypadal jako servis bez poboček. */
  const [selhalo, setSelhalo] = useState(false);
  const [pokus, setPokus] = useState(0);
  useObnovaPoVypadku(`pobocky:${serviceId ?? ""}`, selhalo, () => setPokus((n) => n + 1));
  const predchoziServis = useRef<string | null>(null);

  const reload = useCallback(async () => {
    if (!serviceId) {
      setBranches([]);
      setUnavailable(false);
      return;
    }
    const res = await loadBranches(serviceId);
    if (res.error && !res.unavailable) return; // výpadek: platí, co je na obrazovce
    // Omezený člen vidí i po změně v pobočkách jen ty své.
    const povolene = povoleneRef.current;
    const viditelne = povolene ? res.branches.filter((b) => povolene.includes(b.id)) : res.branches;
    setBranches(viditelne);
    setUnavailable(res.unavailable === true);
    setCachedBranches(serviceId, viditelne);
  }, [serviceId]);

  useEffect(() => {
    let cancelled = false;
    initializedFor.current = null;
    setSelhalo(false);
    // Opakování po výpadku nemění volbu pobočky ani seznam téhož servisu.
    if (predchoziServis.current !== serviceId) {
      predchoziServis.current = serviceId;
      setBranches([]);
      setActiveState(null);
      setHomeBranchId(null);
    }
    if (!serviceId) {
      setBranches([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    (async () => {
      const [res, pristup] = await Promise.all([
        loadBranches(serviceId),
        userId ? loadMyBranchAccess(serviceId, userId) : Promise.resolve<MujPristupKPobockam>({ homeBranchId: null, branchOnly: false, allowedBranchIds: null }),
      ]);
      if (cancelled) return;
      if ((res.error && !res.unavailable) || pristup.chyba) {
        setSelhalo(true);
        setLoading(false);
        return;
      }
      const home = pristup.homeBranchId;
      const allowed = pristup.allowedBranchIds;
      // Omezený člen dostane jen své pobočky; s jedinou pak nemá co přepínat.
      const viditelne = allowed ? res.branches.filter((b) => allowed.includes(b.id)) : res.branches;
      povoleneRef.current = allowed;
      setOmezeny(allowed !== null);
      setZamcena(allowed !== null && viditelne.length <= 1);
      setBranches(viditelne);
      setUnavailable(res.unavailable === true);
      setCachedBranches(serviceId, viditelne);
      setHomeBranchId(home);
      const stored = readStored(serviceId);
      const valid = (id: string | null | undefined) => id != null && viditelne.some((b) => b.id === id);
      if (stored === null) setActiveState(null);
      else if (valid(stored)) setActiveState(stored as string);
      else if (valid(home)) setActiveState(home);
      else setActiveState(null);
      initializedFor.current = serviceId;
      setLoading(false);
    })();
    const unsubscribe = subscribeBranches(serviceId, () => { void reload(); });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [serviceId, userId, reload, pokus]);

  const setActiveBranchId = useCallback((id: string | null) => {
    if (zamcena) return;
    setActiveState(id);
    if (serviceId) writeStored(serviceId, id);
  }, [serviceId, zamcena]);

  const value = useMemo<BranchContextValue>(() => {
    // `byId` hledá i v pozastavených pobočkách – starší zakázky v nich dál
    // potřebují název. Vybrat je jako aktivní ani zakládat do nich nejde.
    const byId = (id: string | null | undefined) => (id ? branches.find((b) => b.id === id) ?? null : null);
    const aktivniById = (id: string | null | undefined) => {
      const b = byId(id);
      return b && !b.pozastavena ? b : null;
    };
    const aktivni = branches.filter((b) => !b.pozastavena);
    const defaultBranch = aktivni.find((b) => b.isDefault) ?? aktivni[0] ?? branches[0] ?? null;
    const isMulti = enabled && aktivni.length > 1;
    // U jediné pobočky se aktivní filtr neuplatní – všechno je „ta jedna“.
    const effectiveActive = isMulti && activeBranchId && aktivniById(activeBranchId) ? activeBranchId : null;
    const branchForNew = aktivniById(effectiveActive) ?? aktivniById(homeBranchId) ?? defaultBranch;
    return {
      branches,
      loading,
      unavailable,
      activeBranchId: effectiveActive,
      setActiveBranchId,
      activeBranch: byId(effectiveActive),
      defaultBranch,
      homeBranchId,
      omezenyNaPobocky: omezeny,
      isMulti,
      branchById: byId,
      branchForNew,
      reload,
    };
  }, [branches, loading, unavailable, activeBranchId, homeBranchId, omezeny, setActiveBranchId, reload, enabled]);

  return <BranchContext.Provider value={value}>{children}</BranchContext.Provider>;
}

export function useBranches(): BranchContextValue {
  return useContext(BranchContext);
}

/** Filtr seznamu podle aktivní pobočky; řádky bez pobočky zůstávají viditelné všude. */
export function filterByBranch<T extends { branchId?: string | null; locationBranchId?: string | null }>(rows: T[], activeBranchId: string | null): T[] {
  if (!activeBranchId) return rows;
  // Zakázka, která na pobočce fyzicky leží (zásilky mezi pobočkami), patří
  // do jejího výpisu stejně jako ty tam přijaté – technik ji tam opravuje.
  return rows.filter((r) => !r.branchId || r.branchId === activeBranchId || r.locationBranchId === activeBranchId);
}
