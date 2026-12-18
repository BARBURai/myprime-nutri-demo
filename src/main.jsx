import React from "react";
import { createRoot } from "react-dom/client";
import App, { VERSION } from "./App.jsx";
import { CrashBoundary, installCrashListeners } from "./features/CrashGuard.jsx";

// v9.32: קריסה מקבלת מסך עם כפתור במקום מסך לבן, ודיווח אלינו. ראה CrashGuard.jsx.
installCrashListeners(VERSION);

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <CrashBoundary version={VERSION}>
      <App />
    </CrashBoundary>
  </React.StrictMode>
);
