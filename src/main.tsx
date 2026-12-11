import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { startInstallTracking } from "./lib/install";
import { openOnHome } from "./lib/landing";
import { registerServiceWorker } from "./lib/serviceWorker";
import "./styles/index.css";
import { applyInitialTheme } from "./theme/runtime";

// Before the router reads the address: opening or refreshing always starts on Home.
openOnHome();
applyInitialTheme();
// Before anything renders: the browser may offer installing right away.
startInstallTracking();
registerServiceWorker();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
