/**
 * The sample-data preview's entry. Built only by `vite build --mode preview` (vite.config.ts, previewEntry, swaps index.html's entry to
 * this file) and never part of the production build, which refuses every module under src/demo/.
 *
 * It mounts the state gallery under the preview strip and nothing else: not the App, not the engine, not a wallet connector, not the
 * demo wallet. No request leaves the page; the preview's server also forbids it (preview/server.mjs, connect-src 'none').
 */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../../styles/app.css";
import "../../styles.css";
import "./preview.css";
import { Preview } from "./Preview";
import { route } from "./routes";

const at = route(location.pathname, location.search);
document.title = at.kind === "state" || at.kind === "phone" ? `PREVIEW · ${at.id} · Argus Migrate` : "PREVIEW · Argus Migrate";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Preview at={at} />
  </StrictMode>,
);
