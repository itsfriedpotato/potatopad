/**
 * AF-113 (R3): runs INSIDE a built keeper image (deploy/image-test.sh mounts it read-only; the working directory is the
 * image's /app). Every file in scripts/ is imported, and every operator command is started with --help, so a script
 * whose import the Dockerfile leaves out (rpc-env.ts before AF-113) fails here instead of on Railway. No network, no
 * store, no config: an import evaluates the module only (each command runs main only when it is argv[1]), and --help
 * returns before any of that. Prints one line per script; exit 1 on any failure.
 */
import { readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/** The commands the HANDOFF checklist and the runbooks run in the image (test/handoff-fixes.test.ts SCRIPTS). */
const COMMANDS = ["handoff-check", "lane-resume", "registry-quarantine", "reorg-alert-clear", "store-backup", "store-restore", "probe", "finality-probe", "cutover-compare"];

const dir = join(process.cwd(), "scripts");
const shipped = readdirSync(dir).filter(f => f.endsWith(".ts")).sort();
const failures: string[] = [];
for (const name of COMMANDS) if (!shipped.includes(`${name}.ts`)) failures.push(`scripts/${name}.ts: not in the image`);
for (const file of shipped) {
  try {
    await import(pathToFileURL(join(dir, file)).href);
    console.log(`import ok: scripts/${file}`);
  } catch (e) {
    failures.push(`scripts/${file}: import failed: ${(e as Error).message}`);
  }
}
for (const name of COMMANDS) {
  if (!shipped.includes(`${name}.ts`)) continue;
  const r = spawnSync(process.execPath, [join("scripts", `${name}.ts`), "--help"], { encoding: "utf8", timeout: 30_000, env: { PATH: process.env.PATH ?? "", NODE_NO_WARNINGS: "1" } });
  if (r.status !== 0 || !r.stdout.startsWith("Usage:")) failures.push(`scripts/${name}.ts --help: exit ${r.status}: ${(r.stderr || r.stdout).trim().split("\n")[0] ?? ""}`);
  else console.log(`--help ok: scripts/${name}.ts`);
}
if (failures.length) {
  for (const f of failures) console.error(`FAIL ${f}`);
  process.exit(1);
}
console.log(`image check passed: ${shipped.length} scripts imported, ${COMMANDS.length} commands started (node ${process.version})`);
process.exit(0);
