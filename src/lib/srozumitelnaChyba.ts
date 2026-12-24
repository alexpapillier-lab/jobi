import { trD, trText } from "../i18n/preklad";
/**
 * Technické hlášky prohlížeče a databáze česky. Aplikace je na desítkách míst
 * připojuje za vlastní text („Uložení selhalo: Failed to fetch“) a člověk
 * z nich nepozná, co má udělat. Překládá se až při zobrazení – do záznamu
 * chyb jde dál původní znění.
 */
const SPOJENI = trText("nepodařilo se spojit se serverem, zkontrolujte připojení k internetu");
const PRAVA = trText("nemáte k tomu oprávnění");

const PREKLADY: [RegExp, string][] = [
  [/(?:FunctionsFetchError: )?Failed to send a request to the Edge Function/gi, SPOJENI],
  [/(?:TypeError: |AuthRetryableFetchError: )?(?:Failed to fetch|Load failed|NetworkError when attempting to fetch resource|Network request failed|fetch failed|The network connection was lost|The Internet connection appears to be offline)/gi, SPOJENI],
  [/new row violates row-level security policy(?: "[^"]*")?(?: \(USING expression\))?(?: for table "[^"]*")?/gi, PRAVA],
  [/permission denied for (?:table|function|schema|relation|view|sequence) [\w."]+/gi, PRAVA],
  [/duplicate key value violates unique constraint(?: "[^"]*")?/gi, trText("stejný záznam už existuje")],
  [/(?:update or delete|insert or update) on table "[^"]*" violates foreign key constraint(?: "[^"]*")?(?: on table "[^"]*")?/gi, trText("záznam je propojený s jinými údaji, které to nedovolují")],
  [/null value in column "[^"]*"(?: of relation "[^"]*")? violates not-null constraint/gi, trText("chybí povinný údaj")],
  [/new row for relation "[^"]*" violates check constraint(?: "[^"]*")?/gi, trText("některá hodnota není povolená")],
  [/invalid input syntax for type [\w ]+(?:: "[^"]*")?/gi, trText("některá hodnota má špatný tvar")],
  [/value too long for type character varying(?:\(\d+\))?/gi, trText("text je příliš dlouhý")],
  [/numeric field overflow/gi, trText("číslo je příliš velké")],
  [/canceling statement due to (?:statement|lock) timeout/gi, trText("server to nestihl včas, zkuste to prosím znovu")],
  [/deadlock detected|could not serialize access due to [\w ]+/gi, trText("stejný údaj právě měnil někdo jiný, zkuste to prosím znovu")],
  [/JWT expired|invalid JWT|Invalid Refresh Token(?:: [\w ]+)?|Auth session missing!?/gi, trText("přihlášení vypršelo, přihlaste se prosím znovu")],
  [/JSON object requested, multiple \(or no\) rows returned|Cannot coerce the result to a single JSON object/gi, trText("záznam se nenašel – buď ho mezitím někdo smazal, nebo k němu nemáte přístup")],
  [/Edge Function returned a non-2xx status code/gi, trText("server požadavek odmítl, zkuste to prosím znovu")],
  // Odpovědi našich serverových funkcí.
  [/\b(?:Unauthorized|Missing authorization header|Missing or invalid authorization header|Invalid authorization header format)\b/g, trText("přihlášení vypršelo, přihlaste se prosím znovu")],
  [/\b(?:(?:User|Caller) is not a member of this service|Not a member of this service)\b/g, trText("v tomhle servisu nejste členem týmu")],
  [/\b(?:(?:User|Caller) must be owner or admin to [a-z ]+|Only owner or admin can provision SMS)\b/g, trText("může to jen majitel nebo správce servisu")],
  [/\bOnly owner can (?:change another owner's role|assign owner role)/g, trText("roli majitele může měnit jen majitel servisu")],
  [/\bCannot (?:downgrade the last owner|change capabilities of owner)\b/g, trText("majiteli servisu to změnit nejde")],
  [/\bTarget user is not a member of this service\b/g, trText("tenhle člověk už v týmu není, obnovte stránku")],
  [/\bInvoice not found\b/g, trText("faktura se nenašla, obnovte stránku")],
  [/\bRESEND_API_KEY is not configured[\w ]*/g, trText("odesílání e-mailů teď není dostupné, ozvěte se podpoře jobi")],
  [/\bOnly root owner can manage services\b|\bForbidden\b/g, PRAVA],
  [/\bInvalid phone number\b/g, trText("telefonní číslo není platné")],
  [/\bMissing (?:or invalid field|required fields?)(?:: [\w, ()]+)?/g, trText("chybí povinný údaj")],
  [/\b(?:Internal (?:server )?error|Server configuration error|Method not allowed|Failed to (?:create|check) [a-z ]+)\b/gi, trText("na serveru se něco pokazilo, zkuste to prosím znovu")],
  [/(?:AbortError: )?(?:signal is aborted without reason|The (?:user|operation) (?:was )?aborted(?: a request)?|Fetch is aborted)/gi, trText("požadavek se přerušil, zkuste to prosím znovu")],
];

export function srozumitelnaChyba(zprava: string): string {
  let s = zprava;
  for (const [vzor, hlaska] of PREKLADY) {
    const cesky = trD(hlaska);
    s = s.replace(vzor, (_nalez, ...zbytek) => {
      const cely = zbytek[zbytek.length - 1] as string;
      const pred = cely.slice(0, zbytek[zbytek.length - 2] as number).trimEnd();
      // Na začátku věty velké písmeno, za dvojtečkou, čárkou a v závorce malé.
      return pred === "" || /[.!?]$/.test(pred) ? cesky[0].toUpperCase() + cesky.slice(1) : cesky;
    });
  }
  return s;
}
