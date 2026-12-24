import { useEffect, useRef } from "react";

/**
 * Úklid stránky při přepnutí na jiný servis. Stránky zůstávají připojené, takže
 * výběry, filtry a rozepsané formuláře by jinak dál ukazovaly na záznamy
 * předchozího servisu (cizí sklad, dodavatel, model).
 *
 * První načtení (servis ještě není známý) se nepočítá – co člověk stihl napsat
 * před ním, patří servisu, který se právě načítá.
 */
export function usePriPrepnutiServisu(serviceId: string | null, uklid: () => void): void {
  const predchozi = useRef(serviceId);
  const uklidRef = useRef(uklid);
  useEffect(() => { uklidRef.current = uklid; });
  useEffect(() => {
    if (!serviceId || predchozi.current === serviceId) return;
    const bylJiny = predchozi.current !== null;
    predchozi.current = serviceId;
    if (bylJiny) uklidRef.current();
  }, [serviceId]);
}
