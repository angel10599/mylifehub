import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { startInstallTracking } from "./lib/install";
import { registerServiceWorker } from "./lib/serviceWorker";
import "./styles/index.css";
import { applyInitialTheme } from "./theme/runtime";

applyInitialTheme();
// Before anything renders: the browser may offer installing right away.
startInstallTracking();
registerServiceWorker();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
