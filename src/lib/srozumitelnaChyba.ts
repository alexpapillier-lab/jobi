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
  // Odpovědi našich serverových funkcí.
  [/\b(?:Unauthorized|Missing authorization header|Missing or invalid authorization header|Invalid authorization header format)\b/g, "přihlášení vypršelo, přihlaste se prosím znovu"],
  [/\b(?:(?:User|Caller) is not a member of this service|Not a member of this service)\b/g, "v tomhle servisu nejste členem týmu"],
  [/\b(?:(?:User|Caller) must be owner or admin to [a-z ]+|Only owner or admin can provision SMS)\b/g, "může to jen majitel nebo správce servisu"],
  [/\bOnly owner can (?:change another owner's role|assign owner role)/g, "roli majitele může měnit jen majitel servisu"],
  [/\bCannot (?:downgrade the last owner|change capabilities of owner)\b/g, "majiteli servisu to změnit nejde"],
  [/\bTarget user is not a member of this service\b/g, "tenhle člověk už v týmu není, obnovte stránku"],
  [/\bInvoice not found\b/g, "faktura se nenašla, obnovte stránku"],
  [/\bRESEND_API_KEY is not configured[\w ]*/g, "odesílání e-mailů teď není dostupné, ozvěte se podpoře jobi"],
  [/\bOnly root owner can manage services\b|\bForbidden\b/g, PRAVA],
  [/\bInvalid phone number\b/g, "telefonní číslo není platné"],
  [/\bMissing (?:or invalid field|required fields?)(?:: [\w, ()]+)?/g, "chybí povinný údaj"],
  [/\b(?:Internal (?:server )?error|Server configuration error|Method not allowed|Failed to (?:create|check) [a-z ]+)\b/gi, `na serveru se něco pokazilo, ${ZNOVU}`],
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
