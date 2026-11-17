import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { Shell } from "./ui/Shell";
import "./styles.css";

// The production entry. It never imports src/demo/: the build refuses any module from there (vite.config.ts, demoGuard).
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Shell>
      <App />
    </Shell>
  </StrictMode>,
);
