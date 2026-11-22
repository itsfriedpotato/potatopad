/**
 * The demo entry (M1.9, EE2). Served only by `npm run demo` (vite --mode demo swaps index.html's entry to this file); a production build
 * refuses any module from src/demo/ (vite.config.ts, demoGuard). It installs the demo wallet, then renders the production page, unchanged,
 * under the DEMO banner.
 */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "../App";
import { Shell } from "../ui/Shell";
import "../styles/app.css";
import "../styles.css";
import "./demo.css";
import { DemoBanner } from "./DemoBanner";
import { installDemoWallet } from "./wallet";

const env = import.meta.env as unknown as Record<string, string | undefined>;
// The state gallery (src/demo/gallery/): fixtures only, so it is mounted before any demo wallet exists and nothing below runs.
const gallery = location.pathname === "/gallery" || location.pathname.startsWith("/gallery/");
if (gallery) void import("./gallery/Gallery").then((g) => g.mountGallery(document.getElementById("root")!, location.pathname));
const status = gallery ? { ok: false as const, reason: "" } : installDemoWallet(env);

// R10-04: the demo's fork runs days ahead of real time (its scenarios warp the clock), and the late claim refuses a head more than 60 s
// off this device's clock either way. The demo only, never the production entry: Date.now follows the fork's head, read once at start.
if (!gallery && env.VITE_ARC_RPC_URL) {
  void fetch(env.VITE_ARC_RPC_URL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_getBlockByNumber", params: ["latest", false] }) })
    .then((r) => r.json())
    .then((j: { result?: { timestamp?: string } }) => {
      if (!j.result?.timestamp) return;
      const off = Number(BigInt(j.result.timestamp)) * 1000 - Date.now();
      const real = Date.now.bind(Date);
      Date.now = () => real() + off;
    })
    .catch(() => undefined);
}

if (!gallery) createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <DemoBanner status={status} env={env} />
    {status.ok ? (
      <App />
    ) : (
      <Shell>
        <main />
      </Shell>
    )}
  </StrictMode>,
);
