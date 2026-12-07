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
import { AdminApp } from "./AdminApp";

import "../styles/theme.css";
import "../styles/ui.css";
import "./admin.css";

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
