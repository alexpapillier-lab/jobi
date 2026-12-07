/**
 * Registrace CRM komponent do slotů profilu servisu (proud B, servis/crmSloty.ts).
 * Stačí jednou importovat (AdminApp: `import "./crm/sloty";`).
 */
import { zaregistrujCrmSlot } from "../servis/crmSloty";
import { CrmAkce, CrmHistorieSlot, CrmPoznamkySlot, CrmPrilezitostiSlot, CrmStavSlot, CrmUkolySlot } from "./SlotyCrm";

zaregistrujCrmSlot("akce", CrmAkce);
zaregistrujCrmSlot("stav", CrmStavSlot);
zaregistrujCrmSlot("poznamky", CrmPoznamkySlot);
zaregistrujCrmSlot("ukoly", CrmUkolySlot);
zaregistrujCrmSlot("prilezitosti", CrmPrilezitostiSlot);
zaregistrujCrmSlot("historie", CrmHistorieSlot);
