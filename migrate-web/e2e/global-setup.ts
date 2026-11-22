/**
 * Starts the fork fixture (e2e/fixture.ts) and one Vite dev server per scenario, each built with that scenario's migration address
 * in its environment, as a deployment would be. Ports are free ones, printed. Teardown stops them all. The starting code is
 * e2e/servers.ts, shared with `npm run demo`.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { E2E_PINNED_TICKER, E2E_WRONG_USDC_MIGRATED } from "./pins";
import { startFixture, startVite, waitUp } from "./servers";

const here = dirname(fileURLToPath(import.meta.url));
export const STATE_DIR = join(here, ".state");
export const STATE = join(STATE_DIR, "state.json");
export const SERVERS = join(STATE_DIR, "servers.json");
/** The two modules read on the live owner Safe (M1.8 Step 3). The team view flags anything else. */
export const STATED_MODULES = "0xb4f1f596EBa7014634dE2CD2581175D46f28204b,0x09F375Ce35614bF91cA89541a3FebBDd4209d7Ca";
/** M1.9: the header's link back to the Argus site, set to a loopback placeholder so shot()'s "no external URL in the page" check stays strict. */
export const E2E_ARGUS_SITE = "http://127.0.0.1:9/argus-site";
/** The explorer links (View transaction, the contract links), on a loopback placeholder for the same reason. */
export const E2E_EXPLORER = E2E_ARGUS_SITE.replace("/argus-site", "/explorer");

export default async function globalSetup() {
  mkdirSync(STATE_DIR, { recursive: true });
  const fixture = await startFixture(STATE);
  const pids: number[] = [fixture.pid!];
  // Keep the fixture's stdin open: it stops when that pipe closes (teardown, or this process dying).
  (globalThis as { __fixture?: unknown }).__fixture = fixture;
  const state = JSON.parse(readFileSync(STATE, "utf8"));
  const servers: Record<string, string> = {};
  for (const sc of state.scenarios) {
    const env = { ...process.env, VITE_FEE_BPS: String(sc.feeBps), VITE_ARC_RPC_URL: state.rpcUrl, VITE_MIGRATION_ADDRESS: sc.migration, VITE_MIGRATION_DEPLOY_TX: sc.deployTx, VITE_SNAPSHOT_URL: "/snapshot/proofs.json", VITE_LATE_RATE_TEXT: "75% of the on-time rate (E2E FIXTURE TEXT, not a measurement)", VITE_CARRY_OVER_TEXT: "the USDC that carries over (E2E FIXTURE TEXT, not a measurement)", VITE_LATE_RATE_MEASURED_AT: "2026-11-18T00:00Z", VITE_CARRY_OVER_MEASURED_AT: "2026-11-18T00:00Z", VITE_ALLOWED_MODULES: sc.name === "open" ? "" : STATED_MODULES, VITE_ARGUS_SITE_URL: E2E_ARGUS_SITE, VITE_EXPLORER_URL: E2E_EXPLORER, ...(sc.name === "wrong-owner" ? { VITE_OLD_TOKEN_TICKER: E2E_PINNED_TICKER } : {}), ...(sc.name === "claiming-reserve-short" ? { VITE_USDC_MIGRATED: E2E_WRONG_USDC_MIGRATED } : {}) };
    const vite = await startVite(env);
    pids.push(vite.child.pid!);
    servers[sc.name] = vite.url;
    console.log(`vite for ${sc.name} on ${vite.url.replace("http://", "")}`);
  }
  for (const url of Object.values(servers)) await waitUp(url);
  writeFileSync(SERVERS, JSON.stringify({ servers, pids }, null, 2));
  return async () => {
    for (const pid of pids.slice(1)) {
      try {
        process.kill(pid, "SIGTERM");
      } catch {
        // gone
      }
    }
    fixture.stdin!.end();
    fixture.kill("SIGTERM");
    await new Promise((r) => fixture.once("exit", r));
  };
}
