/* bez-prekladu: měna servisu */
const CELE = new Intl.NumberFormat("cs-CZ", { style: "currency", currency: "CZK", maximumFractionDigits: 0 });
const HALERE = new Intl.NumberFormat("cs-CZ", { style: "currency", currency: "CZK", minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Částky ve Skladu: „2 000 Kč“, ale „2 000,50 Kč“ – dřív se haléře zaokrouhlily a cena neseděla s kartou dílu. */
export const formatKc = {
  format(castka: number): string {
    const zaokrouhlena = Math.round(castka * 100) / 100;
    return (Number.isInteger(zaokrouhlena) ? CELE : HALERE).format(zaokrouhlena);
  },
};
