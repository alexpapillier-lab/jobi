/**
 * Technické hlášky prohlížeče a databáze česky. Aplikace je na desítkách míst
 * připojuje za vlastní text („Uložení selhalo: Failed to fetch“) a člověk
 * z nich nepozná, co má udělat. Překládá se až při zobrazení – do záznamu
 * chyb jde dál původní znění.
 */
const SPOJENI = "nepodařilo se spojit se serverem, zkontrolujte připojení k internetu";
const PRAVA = "nemáte k tomu oprávnění";
const ZNOVU = "zkuste to prosím znovu";

const PREKLADY: [RegExp, string][] = [
  [/(?:FunctionsFetchError: )?Failed to send a request to the Edge Function/gi, SPOJENI],
  [/(?:TypeError: |AuthRetryableFetchError: )?(?:Failed to fetch|Load failed|NetworkError when attempting to fetch resource|Network request failed|fetch failed|The network connection was lost|The Internet connection appears to be offline)/gi, SPOJENI],
  [/new row violates row-level security policy(?: "[^"]*")?(?: \(USING expression\))?(?: for table "[^"]*")?/gi, PRAVA],
  [/permission denied for (?:table|function|schema|relation|view|sequence) [\w."]+/gi, PRAVA],
  [/duplicate key value violates unique constraint(?: "[^"]*")?/gi, "stejný záznam už existuje"],
  [/(?:update or delete|insert or update) on table "[^"]*" violates foreign key constraint(?: "[^"]*")?(?: on table "[^"]*")?/gi, "záznam je propojený s jinými údaji, které to nedovolují"],
  [/null value in column "[^"]*"(?: of relation "[^"]*")? violates not-null constraint/gi, "chybí povinný údaj"],
  [/new row for relation "[^"]*" violates check constraint(?: "[^"]*")?/gi, "některá hodnota není povolená"],
  [/invalid input syntax for type [\w ]+(?:: "[^"]*")?/gi, "některá hodnota má špatný tvar"],
  [/value too long for type character varying(?:\(\d+\))?/gi, "text je příliš dlouhý"],
  [/numeric field overflow/gi, "číslo je příliš velké"],
  [/canceling statement due to (?:statement|lock) timeout/gi, `server to nestihl včas, ${ZNOVU}`],
  [/deadlock detected|could not serialize access due to [\w ]+/gi, `stejný údaj právě měnil někdo jiný, ${ZNOVU}`],
  [/JWT expired|invalid JWT|Invalid Refresh Token(?:: [\w ]+)?|Auth session missing!?/gi, "přihlášení vypršelo, přihlaste se prosím znovu"],
  [/JSON object requested, multiple \(or no\) rows returned|Cannot coerce the result to a single JSON object/gi, "záznam se nenašel – buď ho mezitím někdo smazal, nebo k němu nemáte přístup"],
  [/Edge Function returned a non-2xx status code/gi, `server požadavek odmítl, ${ZNOVU}`],
  [/(?:AbortError: )?(?:signal is aborted without reason|The (?:user|operation) (?:was )?aborted(?: a request)?|Fetch is aborted)/gi, `požadavek se přerušil, ${ZNOVU}`],
];

export function srozumitelnaChyba(zprava: string): string {
  let s = zprava;
  for (const [vzor, cesky] of PREKLADY) {
    s = s.replace(vzor, (_nalez, ...zbytek) => {
      const cely = zbytek[zbytek.length - 1] as string;
      const pred = cely.slice(0, zbytek[zbytek.length - 2] as number).trimEnd();
      // Na začátku věty velké písmeno, za dvojtečkou, čárkou a v závorce malé.
      return pred === "" || /[.!?]$/.test(pred) ? cesky[0].toUpperCase() + cesky.slice(1) : cesky;
    });
  }
  return s;
}
