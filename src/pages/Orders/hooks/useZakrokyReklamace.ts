/**
 * Provedené zákroky u reklamace – ukládají se samy, stejně jako provedené
 * opravy u zakázky.
 *
 * Dřív šly do databáze jen tlačítkem „Uložit zákroky“, které se ukázalo až
 * po první změně. Kdo detail zavřel (u zakázky se opravy ukládají samy),
 * o zákrok bez varování přišel – a na tisku pak chyběl. Hlášení ze servisu
 * 15. 10. 2026: „neuloží se tam ta provedená oprava“.
 *
 * Změna se zapíše po krátkém odkladu, při zavření detailu, přepnutí na jinou
 * reklamaci a před tiskem. Zápisy na stejný řádek jdou za sebou (řetěz
 * slibů) – souběžné zápisy nemají zaručené pořadí a mohl by vyhrát starší.
 * Výpadek spojení řeší updateClaim frontou neuložených změn.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type React from "react";
import { supabase } from "../../../lib/supabaseClient";
import { sloucSeznam } from "../../../lib/sloucitSnimky";
import { type ClaimResolutionItem, parseClaimResolutionItems, serializeClaimResolutionItems } from "../reklamaceZakroky";
import type { WarrantyClaimRow } from "./useWarrantyClaims";

const ODKLAD_MS = 800;

/** Hodnota sloupce resolution_summary ze zákroků; bezejmenné řádky se neukládají. */
export function zakrokyDoSloupce(items: ClaimResolutionItem[]): string | null {
  const vyplnene = items.filter((x) => (x.name || "").trim());
  return vyplnene.length > 0 ? serializeClaimResolutionItems(vyplnene) : null;
}

/** Zákroky, jak jsou teď v databázi; undefined = nepodařilo se zjistit (zápis pak jde bez slučování). */
export async function nactiZakrokyReklamace(claimId: string): Promise<string | null | undefined> {
  if (!supabase) return undefined;
  const { data, error } = await (supabase.from("warranty_claims") as any).select("resolution_summary").eq("id", claimId).maybeSingle();
  if (error || !data) return undefined;
  return (data as { resolution_summary: string | null }).resolution_summary;
}

/**
 * Moje změny zákroků přenesené na to, co je v databázi teď. `doplnit` promítne
 * totéž (kolegovy řádky přibydou, jím smazané zmizí) do seznamu na obrazovce.
 */
export function spojZakroky(videl: string | null, moje: string | null, aktualni: string | null) {
  const mojeSeznam = parseClaimResolutionItems(moje);
  const spojene = sloucSeznam(parseClaimResolutionItems(videl), mojeSeznam, parseClaimResolutionItems(aktualni));
  const cizi = spojene.filter((x) => !mojeSeznam.some((m) => m.id === x.id));
  const zmizele = new Set(mojeSeznam.filter((m) => !spojene.some((x) => x.id === m.id)).map((m) => m.id));
  return {
    hodnota: zakrokyDoSloupce(spojene),
    doplnit: (l: ClaimResolutionItem[]) => [...l.filter((x) => !zmizele.has(x.id)), ...cizi.filter((x) => !l.some((m) => m.id === x.id))],
  };
}

type UpdateClaim = (
  claimId: string,
  payload: { resolution_summary: string | null },
  popis?: string,
  volby?: { tiche?: boolean; klic?: string },
) => Promise<WarrantyClaimRow | null>;

/** zaklad: zákroky v databázi, ze kterých moje úprava vyšla – ne ty, které mezitím dorazily živě. */
type Cekajici = { claimId: string; hodnota: string | null; zaklad: string | null; popis?: string };

export function useZakrokyReklamace({
  detailClaimId,
  cloudClaims,
  setCloudClaims,
  updateClaim,
  nactiZakroky,
}: {
  detailClaimId: string | null;
  cloudClaims: WarrantyClaimRow[];
  setCloudClaims: React.Dispatch<React.SetStateAction<WarrantyClaimRow[]>>;
  updateClaim: UpdateClaim;
  /** Zákroky, jak jsou teď v databázi; undefined = nepodařilo se zjistit. */
  nactiZakroky?: (claimId: string) => Promise<string | null | undefined>;
}) {
  /** Zákroky na obrazovce; null = beze změny, platí to, co je v databázi. */
  const [koncept, setKoncept] = useState<ClaimResolutionItem[] | null>(null);
  const [neulozeno, setNeulozeno] = useState(false);

  const cekajiciRef = useRef<Cekajici | null>(null);
  const casovacRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retezRef = useRef<Promise<boolean>>(Promise.resolve(true));
  /** Co je po posledním vlastním zápisu v databázi (cloudClaims se dorovná až po vykreslení). */
  const zapsanoRef = useRef(new Map<string, string | null>());
  const claimsRef = useRef(cloudClaims);
  const detailRef = useRef(detailClaimId);
  const updateRef = useRef(updateClaim);
  const nactiRef = useRef(nactiZakroky);
  useLayoutEffect(() => {
    claimsRef.current = cloudClaims;
    detailRef.current = detailClaimId;
    updateRef.current = updateClaim;
    nactiRef.current = nactiZakroky;
  }, [detailClaimId, cloudClaims, updateClaim, nactiZakroky]);

  /** Zapíše čekající změnu hned. Vrací false, když zápis trvale selhal (hlášku ukázal updateClaim). */
  const ulozHned = useCallback((): Promise<boolean> => {
    if (casovacRef.current) {
      clearTimeout(casovacRef.current);
      casovacRef.current = null;
    }
    const c = cekajiciRef.current;
    cekajiciRef.current = null;
    if (!c) return retezRef.current;
    const krok = retezRef.current.then(async () => {
      let vDb = zapsanoRef.current.has(c.claimId)
        ? zapsanoRef.current.get(c.claimId) ?? null
        : c.zaklad;
      if (vDb === c.hodnota) return true;
      /* Zapisuje se celý seznam. Co mezitím přidal kolega, se nejdřív vezme
         z databáze a spojí s mými změnami – jinak by jeho zákrok i s cenou zmizel. */
      const aktualni = await nactiRef.current?.(c.claimId);
      if (aktualni !== undefined && (aktualni || null) !== vDb) {
        const { hodnota, doplnit } = spojZakroky(vDb, c.hodnota, aktualni);
        c.hodnota = hodnota;
        vDb = aktualni || null;
        if (detailRef.current === c.claimId) setKoncept((k) => (k ? doplnit(k) : k));
        // Mezitím napsaná další změna vychází ze seznamu bez kolegových řádků.
        const dalsi = cekajiciRef.current as Cekajici | null;
        if (dalsi?.claimId === c.claimId) dalsi.hodnota = zakrokyDoSloupce(doplnit(parseClaimResolutionItems(dalsi.hodnota)));
        zapsanoRef.current.set(c.claimId, vDb);
        if (vDb === c.hodnota) return true;
      }
      const updated = await updateRef.current(c.claimId, { resolution_summary: c.hodnota }, c.popis, { tiche: true, klic: "zakroky" });
      if (!updated) {
        // Zůstává na obrazovce i ve frontě tohoto hooku; zkusí se znovu při další změně nebo zavření.
        if (!cekajiciRef.current) cekajiciRef.current = c;
        return false;
      }
      zapsanoRef.current.set(c.claimId, c.hodnota);
      setCloudClaims((prev) => prev.map((cl) => (cl.id === c.claimId ? { ...cl, ...updated, resolution_summary: c.hodnota } : cl)));
      return true;
    });
    retezRef.current = krok.catch(() => false);
    void retezRef.current.then(() => setNeulozeno(cekajiciRef.current !== null));
    return krok;
  }, [setCloudClaims]);

  const zmenZakroky = useCallback(
    (items: ClaimResolutionItem[]) => {
      setKoncept(items);
      if (!detailClaimId) return;
      const reklamace = claimsRef.current.find((x) => x.id === detailClaimId);
      if (!zapsanoRef.current.has(detailClaimId)) zapsanoRef.current.set(detailClaimId, reklamace?.resolution_summary || null);
      cekajiciRef.current = {
        claimId: detailClaimId,
        zaklad: zapsanoRef.current.get(detailClaimId) ?? null,
        hodnota: zakrokyDoSloupce(items),
        popis: reklamace?.code ?? undefined,
      };
      setNeulozeno(true);
      if (casovacRef.current) clearTimeout(casovacRef.current);
      casovacRef.current = setTimeout(() => void ulozHned(), ODKLAD_MS);
    },
    [detailClaimId, ulozHned],
  );

  // Jiná reklamace nebo odchod ze stránky: rozepsané zákroky té předchozí se
  // dopíšou (čekající změna si nese vlastní id reklamace).
  useEffect(() => {
    setKoncept(null);
    zapsanoRef.current.clear();
    return () => {
      void ulozHned();
    };
  }, [detailClaimId, ulozHned]);

  return { koncept, zmenZakroky, ulozHned, neulozeno };
}
