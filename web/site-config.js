/* jobi – veřejný web: ruční nastavení.
   Jediné místo pro údaje, které nesmí vzniknout odhadem ani se samy načítat.

   POCET_SERVISU
     Počet servisů, které jobi aktuálně používají. Doplňuje ho výhradně majitel
     skutečným celým číslem (nezaokrouhlovat nahoru). Dokud je tu null, zůstává
     prvek „… servisů aktuálně používá jobi“ v pruhu faktů na úvodní stránce
     skrytý – v HTML má atribut hidden, takže se neukáže ani bez JavaScriptu.
     Po doplnění čísla ho zobrazí app.js i se správným tvarem
     (1 servis používá, 2–4 servisy používají, 5 a více servisů používá).

   POCET_SERVISU_K_DATU
     Nepovinné. Měsíc, ke kterému číslo platí, ve tvaru "12/2026".
     Zobrazí se za textem jako „· k 12/2026“. */
window.JOBI_WEB = {
  POCET_SERVISU: null,
  POCET_SERVISU_K_DATU: null
};
