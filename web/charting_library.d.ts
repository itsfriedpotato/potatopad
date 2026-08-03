/**
 * Root type shim for the vendored TradingView Advanced Charting Library.
 *
 * The 1.1 MB bundled declaration file under `public/charting_library/` is
 * excluded from the tsc program (see tsconfig `exclude`) so it is never
 * compiled as a root file — doing so blows up type-checking time. This shim
 * re-exports its named types so the app can consume them via
 * `@/charting_library`, and declares the runtime global that the standalone
 * script attaches to `window`.
 *
 * TYPES ONLY: there is no runtime counterpart to this module. Consumers MUST
 * `import type { … } from "@/charting_library"` — a value import would compile
 * but fail at bundle/runtime.
 */
export * from "./public/charting_library/charting_library";

import type { ChartingLibraryWidgetConstructor } from "./public/charting_library/charting_library";

declare global {
  interface Window {
    /** Attached by charting_library.standalone.js once it finishes loading. */
    TradingView?: {
      widget: ChartingLibraryWidgetConstructor;
    };
  }
}
