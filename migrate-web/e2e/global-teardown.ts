// Playwright runs the function globalSetup returns as the teardown; this file only checks that nothing was left behind.
// The pattern is bracketed so pgrep does not list the shell that runs it.
import { execSync } from "node:child_process";

export default async function globalTeardown() {
  await new Promise((r) => setTimeout(r, 1_000));
  const left = execSync("pgrep -fl '[a]rc-anvil' || true").toString().trim();
  console.log(left ? `arc-anvil processes still running (may be other sessions'):\n${left}` : "no arc-anvil left running");
}
