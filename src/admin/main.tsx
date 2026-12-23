// Musí být první: v ukázkovém režimu zablokuje požadavky na ostrý backend dřív,
// než se vytvoří klient Supabase (vývojový server, v produkci prázdné).
import "./demoRezim";
import "./vyvojMereni";
import React from "react";
import ReactDOM from "react-dom/client";
import { AuthProvider } from "../auth/AuthProvider";
import { ThemeProvider } from "../theme/ThemeProvider";
import { ErrorBoundary } from "../components/ErrorBoundary";
import { ToastContainer } from "../components/Toast";
import { zapniOchranuCiselnychPoli } from "../lib/ciselnaPole";
// Styly obrazovek, které se načítají líně (AdminApp: lazy) – zůstávají v hlavním
// CSS ve stejném pořadí jako dřív, protože obsahují i sdílená pravidla (.ow-tabs,
// .ow-dialog…). Bez toho by se vzhled ostatních obrazovek měnil podle toho, zda
// už byl otevřen detail servisu. Ověřeno: hlavní CSS je bajtově stejné jako před lazy-loadem.
import "./ekonomika/ekonomika.css";
import "./provoz/provoz.css";
import "./servis/servis.css";
import "./provize/provize.css";
import { AdminApp } from "./AdminApp";
import { vzdyNovyVzhled } from "../theme/novyVzhled";

import "../styles/theme.css";
import "../styles/ui.css";
import "../styles/kalibr.css";
import "./admin.css";
import "./lide/lide.css";

// Admin má nový vzhled („Kalibr“) napořád – nezávisle na volbě v aplikaci.
vzdyNovyVzhled();

// Kolečko myši nesmí měnit ceny a limity v číselných polích.
zapniOchranuCiselnychPoli(document);

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <AuthProvider>
        <ThemeProvider>
          <AdminApp />
          <ToastContainer />
        </ThemeProvider>
      </AuthProvider>
    </ErrorBoundary>
  </React.StrictMode>,
);
