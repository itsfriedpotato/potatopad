/**
 * npm run demo (M1.9, EE2). One command: an Arc fork at a recent block (arc-anvil behind the tools' read-only relay), migrations deployed
 * through the deploy script's chain-5042 path with the pinned Portal and Safe, the scenario states built (demo/scenarios.ts), and one
 * page per scenario served with the demo wallet and the DEMO banner. No key exists: every send is anvil impersonation on the local fork.
 *
 *   ARC_RPC_URL=... npm run demo        then open the first URL it prints; Ctrl-C stops everything.
 *
 * It reuses the e2e suite's own code (e2e/fork-kit.ts, e2e/fixture.ts, e2e/servers.ts), and never builds: the page is served by Vite's
 * dev server in demo mode, which a production build refuses (vite.config.ts, demoGuard).
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SAFE } from "../e2e/fork-kit";
import { STATED_MODULES } from "../e2e/global-setup";
import { freePort, startFixture, startVite, waitUp } from "../e2e/servers";

const here = dirname(fileURLToPath(import.meta.url));
const STATE_DIR = join(here, ".state");
const STATE = join(STATE_DIR, "state.json");

const NOTES: Record<string, { phase: string; note: string }> = {
  open: { phase: "Open", note: "Deposits are open. Holder 2 has deposited; holders 1, 3 and 4 can deposit." },
  withdrawn: { phase: "Withdrawn", note: "The Safe has taken the deposits; holders wait for the new token." },
  claiming: { phase: "Claiming", note: "Holders 1 and 2 claim; holder 3 late-claims." },
  "past-burn": { phase: "Past burnAt", note: "The claim window is over: anyone can burn what is left." },
};

async function main() {
  if (!process.env.ARC_RPC_URL) throw new Error("ARC_RPC_URL is not set. The demo forks Arc from it, read-only.");
  mkdirSync(STATE_DIR, { recursive: true });
  console.log("DEMO: starting a local fork of Arc and building the scenarios (this takes a few minutes)…");
  const fixture = await startFixture(STATE, ["--demo"]);
  const children = [fixture];
  // The fork's port, from the state file: the exit hook stops that arc-anvil itself, synchronously, in case the fixture's own stop
  // doesn't get to run (measured in M1.9: under tsx, Ctrl-C could leave the fork running).
  let forkPort: string | null = null;
  const stop = () => {
    // The dev servers hold nothing worth a clean shutdown, and a SIGTERM'd Vite can outlive its parent: SIGKILL them.
    for (const c of children.slice(1)) c.kill("SIGKILL");
    fixture.stdin!.end();
    fixture.kill("SIGTERM");
    if (forkPort) spawnSync("pkill", ["-f", `arc-anvil .*--port ${forkPort} `]);
  };
  // Whatever ends this process (Ctrl-C through tsx, an error, a plain exit), the dev servers and the fork go with it: an exit handler
  // runs on every path but SIGKILL, and kill() is synchronous.
  process.on("exit", stop);
  // On Ctrl-C, wait for the fixture to stop its fork (up to 15 s) before exiting: exiting first breaks its output pipes mid-stop.
  const stopAndExit = async () => {
    stop();
    if (fixture.exitCode === null && fixture.signalCode === null) await Promise.race([new Promise((r) => fixture.once("exit", r)), new Promise((r) => setTimeout(r, 15_000))]);
    process.exit(0);
  };
  process.on("SIGINT", stopAndExit);
  process.on("SIGTERM", stopAndExit);
  try {
    const state = JSON.parse(readFileSync(STATE, "utf8"));
    forkPort = /^http:\/\/127\.0\.0\.1:(\d+)$/.exec(state.rpcUrl)?.[1] ?? null;
    const h = state.holders as Record<"H1" | "H2" | "H3" | "H4", string>;
    const accounts = [
      { label: "Holder 1, a real KAIRO snapshot holder", address: h.H1 },
      { label: "Holder 2, a real KAIRO snapshot holder", address: h.H2 },
      { label: "Holder 3, a real KAIRO snapshot holder", address: h.H3 },
      { label: "Holder 4, a real KAIRO snapshot holder", address: h.H4 },
      { label: "The owner Safe (the pinned admin Safe)", address: SAFE },
      { label: "A stranger, not in the snapshot", address: state.stranger },
    ];
    const planned: Array<{ sc: { name: string; migration: string; deployTx: string; snapshot: string | null; feeBps: number; checkpoints?: string[] }; env: NodeJS.ProcessEnv }> = [];
    for (const sc of state.scenarios) {
      const snapFile = join(STATE_DIR, `${sc.name}-proofs.json`);
      if (sc.snapshot) writeFileSync(snapFile, sc.snapshot);
      // HH3: the scenario's checkpoint files, served beside proofs.json.
      const checkpointFiles = (sc.checkpoints ?? []).map((text: string, i: number) => {
        const f = join(STATE_DIR, `${sc.name}-checkpoint-${i}.json`);
        writeFileSync(f, text);
        return f;
      });
      planned.push({ sc, env: { ...process.env, VITE_FEE_BPS: String(sc.feeBps), DEMO_SNAPSHOT_FILE: sc.snapshot ? snapFile : "", DEMO_CHECKPOINT_FILES: JSON.stringify(checkpointFiles), VITE_ARC_RPC_URL: state.rpcUrl, VITE_MIGRATION_ADDRESS: sc.migration, VITE_MIGRATION_DEPLOY_TX: sc.deployTx, VITE_SNAPSHOT_URL: "/snapshot/proofs.json", VITE_LATE_RATE_TEXT: "DEMO TEXT: on launch day this shows the fixed late rate (75% of the on-time rate) rehearse:live re-measures", VITE_CARRY_OVER_TEXT: "DEMO TEXT: on launch day this shows the USDC that carries over, re-measured at the snapshot block", VITE_LATE_RATE_MEASURED_AT: "2026-11-18T00:00Z", VITE_CARRY_OVER_MEASURED_AT: "2026-11-18T00:00Z", VITE_ALLOWED_MODULES: STATED_MODULES, VITE_DEMO_ACCOUNTS: JSON.stringify(accounts), VITE_DEMO_SCENARIO: sc.name, VITE_OLD_TOKEN_TICKER: "KAIRO" } });
    }
    // Vite reads its environment at start, so every port is chosen first and each page gets the full scenario list with every URL.
    const urls: Record<string, string> = {};
    const ports: Record<string, number> = {};
    for (const p of planned) {
      ports[p.sc.name] = await freePort();
      urls[p.sc.name] = `http://127.0.0.1:${ports[p.sc.name]}`;
    }
    const scenarioList = JSON.stringify(planned.map((p) => ({ name: p.sc.name, phase: NOTES[p.sc.name]?.phase ?? p.sc.name, url: urls[p.sc.name], note: NOTES[p.sc.name]?.note ?? "" })));
    for (const p of planned) {
      const v = await startVite({ ...p.env, VITE_DEMO_SCENARIOS: scenarioList }, { mode: "demo", port: ports[p.sc.name] });
      children.push(v.child);
    }
    for (const url of Object.values(urls)) await waitUp(url);
    console.log("\nDEMO READY. A local copy of Arc, no real funds. Open:");
    for (const p of planned) console.log(`  ${(NOTES[p.sc.name]?.phase ?? p.sc.name).padEnd(12)} ${urls[p.sc.name]}   ${NOTES[p.sc.name]?.note ?? ""}`);
    console.log(`  Team view:   add /team to any of them.\nCtrl-C stops the fork and every page.`);
  } catch (e) {
    stop();
    throw e;
  }
}

main().catch((e) => {
  console.error(`DEMO FAILED: ${e instanceof Error ? e.message.replace(/https?:\/\/(?!127\.0\.0\.1)\S+/g, "<url>") : String(e)}`);
  process.exit(1);
});
