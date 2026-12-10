/** Měsíc řady: počet podle měsíce přijetí, tržby a marže podle měsíce vydání. */
export type MonthStat = {
  year: number;
  monthIndex: number;
  count: number;
  revenue: number;
  /** Marže podle definice v `margin.ts` (příjem − náklady − sleva). Může být záporná. */
  margin: number;
};
