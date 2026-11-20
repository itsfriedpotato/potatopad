#!/usr/bin/env node
/**
 * M1.10, R9-15: refuse a build whose lockfile holds any package published less than 7 days ago. A freshly published version is the
 * one most likely to be a hijacked release nobody has noticed yet, and the build tools run with this machine's full rights.
 *
 * For every entry in package-lock.json's `packages` installed from the npm registry, it reads that version's publish time from the
 * registry's public metadata (https://registry.npmjs.org/<name>, the `time` field `npm view <name> time` prints) and fails, exit 1,
 * if any is younger than MIN_AGE_DAYS, or if a time can't be read. It never installs or runs anything.
 *
 *   npm run check:ages                  # run it before npm ci and npm run build
 *   node scripts/check-ages.mjs --days 7 --now 2026-11-18T00:00:00Z --json ages.json
 */
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const here = dirname(fileURLToPath(import.meta.url));
const { values } = parseArgs({ options: { days: { type: "string", default: "7" }, now: { type: "string" }, lock: { type: "string", default: join(here, "..", "package-lock.json") }, json: { type: "string" }, registry: { type: "string", default: "https://registry.npmjs.org" } } });
const MIN_AGE_DAYS = Number(values.days);
if (!Number.isFinite(MIN_AGE_DAYS) || MIN_AGE_DAYS < 0) throw new Error("--days must be a number of days");
const now = values.now ? Date.parse(values.now) : Date.now();
if (!Number.isFinite(now)) throw new Error("--now must be an ISO time");
const cutoff = now - MIN_AGE_DAYS * 86_400_000;

/** Every registry package in the lockfile: [name, version], one per distinct pair. Exported for the unit test. */
export function lockPackages(lock) {
  const seen = new Map();
  for (const [path, entry] of Object.entries(lock.packages ?? {})) {
    if (path === "" || entry.link) continue;
    if (!entry.resolved?.startsWith("https://registry.npmjs.org/")) throw new Error(`${path} isn't from the npm registry (${entry.resolved ?? "no resolved URL"}): check it by hand`);
    const name = entry.name ?? path.slice(path.lastIndexOf("node_modules/") + "node_modules/".length);
    seen.set(`${name}@${entry.version}`, [name, entry.version]);
  }
  return [...seen.values()];
}

async function times(name) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${values.registry}/${name.replace("/", "%2f")}`, { headers: { accept: "application/json" } });
    if (res.ok) return (await res.json()).time ?? {};
    if (attempt >= 3 || (res.status !== 429 && res.status < 500)) throw new Error(`${name}: the registry answered ${res.status}`);
    await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
  }
}

// R10-26: compared as real paths, so a run through a symlinked folder (a symlinked checkout, or macOS /tmp) still runs the check.
const isMain = (() => {
  try {
    return Boolean(process.argv[1]) && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1]);
  } catch {
    return false;
  }
})();
if (isMain) {
  const pkgs = lockPackages(JSON.parse(readFileSync(values.lock, "utf8")));
  const names = [...new Set(pkgs.map(([n]) => n))];
  const byName = new Map();
  let i = 0;
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (i < names.length) {
      const n = names[i++];
      byName.set(n, await times(n));
    }
  }));
  const rows = pkgs.map(([name, version]) => ({ name, version, published: byName.get(name)[version] ?? null })).sort((a, b) => (a.published ?? "").localeCompare(b.published ?? ""));
  const missing = rows.filter((r) => r.published === null);
  const young = rows.filter((r) => r.published !== null && Date.parse(r.published) > cutoff);
  console.log(`check-ages: ${rows.length} packages (${names.length} names) in ${values.lock}, each must be published at least ${MIN_AGE_DAYS} days before ${new Date(now).toISOString()} (on or before ${new Date(cutoff).toISOString()})`);
  console.log(`newest: ${rows.filter((r) => r.published).slice(-5).map((r) => `${r.name}@${r.version} ${r.published}`).join(", ")}`);
  for (const r of missing) console.log(`NO PUBLISH TIME: ${r.name}@${r.version}`);
  for (const r of young) console.log(`TOO NEW: ${r.name}@${r.version} published ${r.published}`);
  if (values.json) writeFileSync(values.json, `${JSON.stringify({ now: new Date(now).toISOString(), minAgeDays: MIN_AGE_DAYS, rows }, null, 2)}\n`);
  if (missing.length || young.length) {
    console.log(`REFUSED: ${young.length} too new, ${missing.length} without a publish time. Pin each to a version at least ${MIN_AGE_DAYS} days old (package.json "overrides"), npm install, and run this again.`);
    process.exit(1);
  }
  console.log(`OK: all ${rows.length} are at least ${MIN_AGE_DAYS} days old.`);
}
