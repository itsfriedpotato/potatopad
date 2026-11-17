/**
 * The demo entry (M1.9, EE2). Served only by `npm run demo` (vite --mode demo swaps index.html's entry to this file); a production build
 * refuses any module from src/demo/ (vite.config.ts, demoGuard). It installs the demo wallet, then renders the production page, unchanged,
 * under the DEMO banner.
 */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "../App";
import { Shell } from "../ui/Shell";
import "../styles.css";
import "./demo.css";
import { DemoBanner } from "./DemoBanner";
import { installDemoWallet } from "./wallet";

const env = import.meta.env as unknown as Record<string, string | undefined>;
const status = installDemoWallet(env);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <DemoBanner status={status} env={env} />
    <Shell>{status.ok ? <App /> : <main />}</Shell>
  </StrictMode>,
);
