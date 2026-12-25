import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { AuthProvider } from "./auth/AuthProvider";
import { AppUpdateProvider } from "./context/AppUpdateContext";

// Styly stránek, jejichž kód se stahuje zvlášť (App.tsx, linaStranka), zůstávají
// v hlavním souboru stylů a ve stejném pořadí jako dřív: před theme.css,
// ui.css a mobile.css, které je při stejné váze selektoru přebíjejí. Kdyby
// se stahovaly až se stránkou, přišly by po nich a pořadí by se obrátilo.
import "./pages/Settings/tym/tym.css";
import "./pages/Settings/nastaveni.css";
import "./pages/Customers/zakaznici.css";
import "./pages/Inventory/sklad.css";
import "./pages/Statistics/statistiky.css";
import "./pages/Calendar/kalendar.css";
import "./pages/Invoices/faktury.css";
import "./pages/SmsChats/smsChaty.css";
import "./pages/Zasilky/zasilky.css";
import "./styles/theme.css";
import "./styles/ui.css";
import "./styles/kalibr.css";
import "./styles/kalibr-zakazky.css";
import "./styles/kalibr-detail.css";
import "./styles/kalibr-kostra.css";
import "./styles/kalibr-stranky.css";
// Osa Kalendáře po dnech – společná pro oba vzhledy; stojí na místě dřívějšího kalibr-kalendar.css.
import "./pages/Calendar/osa.css";
import "./styles/mobile.css";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { zapniObnovuPoChybeModulu } from "./lib/aktualizaceWebu";
import { zapniZapisNeosetrenychChyb } from "./lib/neosetreneChyby";
import { zapniHlaseniCsp } from "./lib/cspHlaseni";
import { oznacProstredi } from "./lib/prostredi";
import { zapniOchranuCiselnychPoli } from "./lib/ciselnaPole";
import { hlidejDvojklik } from "./lib/dvojklik";
import { hlidejPsani, hlidejZavreniKarty } from "./lib/rozdelano";
import { isWeb } from "./lib/platform";
import { jazyk } from "./i18n/jazyk";
import { nactiSlovnik } from "./i18n/preklad";

// Stará záložka po vydání nové verze webu: chybějící modul = jedno obnovení.
zapniObnovuPoChybeModulu();
// Výjimky a odmítnuté sliby, které nikdo nezachytil, do přehledu chyb.
zapniZapisNeosetrenychChyb();
zapniHlaseniCsp();
// Proti stagingu (npm run dev:staging…) štítek STAGING, ať se nesplete s produkcí.
oznacProstredi();
// Kolečko myši nesmí měnit hodnotu číselných polí (cena, sleva, počet kusů).
zapniOchranuCiselnychPoli(document);
// Druhá půlka dvojkliku nesmí zavřít okno, které první otevřela.
hlidejDvojklik();
// Zavření karty s rozepsaným formulářem: prohlížeč se zeptá (v desktopu okno řídí aplikace).
if (isWeb()) {
  hlidejZavreniKarty();
  hlidejPsani();
}

const vykresli = () => ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <AuthProvider>
        <AppUpdateProvider>
          <App />
        </AppUpdateProvider>
      </AuthProvider>
    </ErrorBoundary>
  </React.StrictMode>
);

// Česky se nic nenačítá a vykreslí se hned jako dřív. V jiném jazyce se napřed
// stáhne slovník; když se to nepovede, zůstane čeština.
if (jazyk() === "cs") vykresli();
else {
  document.documentElement.lang = jazyk();
  void nactiSlovnik().finally(vykresli);
}
