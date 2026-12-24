/**
 * Naposledy tištěné doklady – aby šel doklad vytisknout znovu bez hledání
 * zakázky (zaseknutý papír, zákazník chce druhý výtisk).
 *
 * Drží se jen v paměti běžící aplikace: hotové PDF obsahuje údaje zákazníka,
 * proto se nikdy nezapisuje na disk, je jich nejvýš pár a po několika
 * hodinách se zahazují. Ukončením JobiDocs seznam zmizí.
 */
export type TiskVHistorii = {
  id: string;
  at: string;
  serviceId: string;
  docType: string;
  /** Číslo dokladu (zakázky, faktury), když ho data nesou. */
  number?: string;
  printer: string;
  copies: number;
  ok: boolean;
  error?: string;
};

type Zaznam = TiskVHistorii & { pdf: Buffer };

export const MAX_TISKU_V_HISTORII = 10;
export const PLATNOST_TISKU_MS = 12 * 60 * 60 * 1000;

export class HistorieTisku {
  private zaznamy: Zaznam[] = [];
  private poradi = 0;
  constructor(private readonly ted: () => number = Date.now) {}

  private uklid() {
    const hranice = this.ted() - PLATNOST_TISKU_MS;
    this.zaznamy = this.zaznamy.filter((z) => Date.parse(z.at) >= hranice).slice(0, MAX_TISKU_V_HISTORII);
  }

  pridej(z: Omit<TiskVHistorii, "id" | "at">, pdf: Buffer): TiskVHistorii {
    this.poradi += 1;
    const zaznam: Zaznam = { ...z, id: `t${this.ted().toString(36)}${this.poradi.toString(36)}`, at: new Date(this.ted()).toISOString(), pdf };
    this.zaznamy.unshift(zaznam);
    this.uklid();
    return bezPdf(zaznam);
  }

  /** Seznam pro jeden servis, nejnovější první, bez PDF. */
  seznam(serviceId: string): TiskVHistorii[] {
    this.uklid();
    return this.zaznamy.filter((z) => z.serviceId === serviceId).map(bezPdf);
  }

  /** PDF a údaje k opakování; jen pro servis, kterému tisk patří. */
  najdi(id: string, serviceId: string): (TiskVHistorii & { pdf: Buffer }) | null {
    this.uklid();
    return this.zaznamy.find((z) => z.id === id && z.serviceId === serviceId) ?? null;
  }

  /** Výsledek opakovaného tisku se zapíše k původnímu záznamu. */
  oznac(id: string, ok: boolean, error?: string) {
    const z = this.zaznamy.find((x) => x.id === id);
    if (!z) return;
    z.ok = ok;
    z.error = ok ? undefined : error;
    z.at = new Date(this.ted()).toISOString();
  }
}

function bezPdf(z: Zaznam): TiskVHistorii {
  const { pdf: _pdf, ...zbytek } = z;
  return zbytek;
}
