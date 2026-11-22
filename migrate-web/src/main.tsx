import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles/app.css";
import "./styles.css";

// The production entry. App draws the Argus frame itself (ui/Shell.tsx), inside the wallet's providers.
// It never imports src/demo/: the build refuses any module from there (vite.config.ts, demoGuard).
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
