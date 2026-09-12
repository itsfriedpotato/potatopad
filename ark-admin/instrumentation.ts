/// Starts the alert loop when the server boots.
///
/// 🔴 A MONITOR THAT ONLY RUNS WHEN SOMEBODY OPENS IT IS NOT A MONITOR. The
/// panel renders a fresh snapshot per request, which is right for a person
/// looking at it, and useless at 3am. This is the half that runs whether or not
/// anyone is watching, and it is the half that would have noticed the launch
/// path was blocked for ten hours.
///
/// It lives in `instrumentation` rather than in a route because a route only
/// executes when called, and the thing being guarded against is nobody calling
/// anything. One interval in one process: this service runs a single instance,
/// so there is no second copy to double up the alerts.
export async function register(): Promise<void> {
  /// Only in the Node runtime. `instrumentation` also loads on edge, where
  /// there is no long-lived process to hold an interval and starting one would
  /// be a silent no-op that looks like coverage.
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  const {runChecks} = await import("./lib/snapshot");
  const {notify} = await import("./lib/alerts/telegram");

  const PANEL = process.env.ADMIN_PANEL_URL ?? "https://ark-admin-production.up.railway.app";
  /// Five minutes, which is the cadence the operator asked for on gas. It is
  /// also comfortably inside the keeper's hourly pass, so a missed crank is seen
  /// within a pass rather than after one.
  const EVERY_MS = 5 * 60 * 1000;

  let running = false;
  const tick = async () => {
    /// 🔴 NEVER TWO AT ONCE. A snapshot takes ~20s normally and much longer when
    /// the chain is unwell, which is exactly when ticks would start overlapping.
    /// Overlapping runs would both read, both diff against the same state, and
    /// send the same alert twice while doubling the load on the one endpoint
    /// still answering.
    if (running) return;
    running = true;
    try {
      const snap = await runChecks();
      await notify(snap, PANEL);
    } catch (e) {
      /// Swallowed on purpose. An alerter that throws inside a timer takes the
      /// timer with it in some runtimes, so the monitor would die silently at
      /// the first transient failure and report nothing forever after.
      console.error("alert tick failed:", (e as Error)?.message?.slice(0, 200));
    } finally {
      running = false;
    }
  };

  /// A short delay before the first run so the server is serving before it
  /// starts doing chain work, and so a crash loop cannot hammer the RPC.
  setTimeout(() => {
    void tick();
    setInterval(() => void tick(), EVERY_MS);
  }, 15_000);
}
