import {describe, it} from "node:test";
import assert from "node:assert/strict";
import {readFileSync, readdirSync} from "node:fs";
import {dirname, join, relative, resolve} from "node:path";
import {fileURLToPath} from "node:url";

/*//////////////////////////////////////////////////////////////////////////
    THE TEST RUN IS A HAND WRITTEN LIST, SO THE LIST NEEDS A TEST

    🔴 THE FAILURE THIS EXISTS TO MAKE VISIBLE. `npm test` names every file
    explicitly. There is no glob. So a test file that is never added to
    package.json does not fail, does not warn, and does not appear anywhere: it
    simply never runs, and the suite reports a healthy green count the whole
    time. A DROPPED ENTRY LOOKS EXACTLY LIKE A HEALTHY RUN, which is the same
    shape as every other bug this codebase writes comments about, and the one
    place it would go unnoticed longest is the thing we point at to prove
    nothing is broken.

    Several agents add files to this repo at once, and the suite count moves for
    honest reasons every hour, so "the number went up" is not evidence that
    anybody's tests are running. This turns that from a thing somebody has to
    remember into a thing CI says out loud.

    WHY NOT JUST USE A GLOB. A recursive glob passed to `tsx --test` would
    remove the list and this file with it, and it is the better answer whenever
    someone wants to make that change. It is not made here because the run also
    includes a file from a sibling package (contracts-ark/tools/tools.test.mjs)
    and changing how the whole suite is invoked is a bigger decision than the
    one this file is fixing. Reach for the glob; delete this when you do.
//////////////////////////////////////////////////////////////////////////*/

const HERE = dirname(fileURLToPath(import.meta.url));
const APP_ROOT = resolve(HERE, "..");

/// Directories that hold tests. `node_modules` and `.next` are excluded by
/// naming the roots rather than by filtering, because a filter that misses one
/// walks tens of thousands of files.
/// `tools` since the PnL keeper's USDC-only rule got a test beside the keeper.
const ROOTS = ["lib", "components", "app", "tools"];

/// Every test file under `dir`, as a path relative to the app root with forward
/// slashes, which is the spelling package.json uses on every platform.
function testFilesIn(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    let entries;
    try {
      entries = readdirSync(d, {withFileTypes: true});
    } catch {
      // A root that does not exist is not a failure. `components` could be
      // deleted tomorrow and this file has no opinion about that.
      return;
    }
    for (const e of entries) {
      const full = join(d, e.name);
      if (e.isDirectory()) walk(full);
      else if (/\.test\.(ts|tsx|mts)$/.test(e.name)) {
        out.push(relative(APP_ROOT, full).split("\\").join("/"));
      }
    }
  };
  walk(join(APP_ROOT, dir));
  return out.sort();
}

/// The files `npm test` actually names.
///
/// Parsed out of the script string rather than by running it, so this costs
/// nothing and cannot recurse into itself. Entries starting with `..` are the
/// sibling package's and are not on disk under this app, so they are compared
/// separately.
function registeredFiles(): {local: string[]; external: string[]} {
  const pkg = JSON.parse(readFileSync(join(APP_ROOT, "package.json"), "utf8")) as {
    scripts: {test: string};
  };
  const found = pkg.scripts.test.match(/[\w./[\]-]+\.test\.(?:ts|tsx|mts|mjs)/g) ?? [];
  return {
    local: found.filter((f) => !f.startsWith("..")).sort(),
    external: found.filter((f) => f.startsWith("..")).sort(),
  };
}

describe("every test on disk is in the run", () => {
  it("🔴 has no unregistered test file", () => {
    // The one that matters. An unregistered file is a test suite somebody wrote,
    // believes is protecting them, and which has never executed once.
    const onDisk = ROOTS.flatMap(testFilesIn);
    const {local} = registeredFiles();
    const missing = onDisk.filter((f) => !local.includes(f));
    assert.deepEqual(
      missing,
      [],
      `these test files exist but npm test never runs them, so they pass by not being asked:\n  ${missing.join("\n  ")}\n` +
        "Add them to the `test` script in package.json.",
    );
  });

  it("names nothing that is gone", () => {
    // The opposite drift, and it is louder: a registered file that was deleted
    // or renamed makes the whole run fail to start, so nobody's tests execute.
    // Caught here so the message names the entry rather than being a module
    // resolution error from the runner.
    const onDisk = ROOTS.flatMap(testFilesIn);
    const {local} = registeredFiles();
    const ghosts = local.filter((f) => !onDisk.includes(f));
    assert.deepEqual(ghosts, [], `package.json names test files that do not exist:\n  ${ghosts.join("\n  ")}`);
  });

  it("still runs the sibling package's tools tests", () => {
    // Named separately because it lives outside this app and the walk above
    // cannot see it. It is the oldest entry in the list and the easiest to drop
    // by accident while editing the local ones.
    const {external} = registeredFiles();
    assert.ok(
      external.some((f) => f.includes("contracts-ark")),
      "the contracts-ark tools tests are no longer in the run",
    );
  });

  it("finds tests at all, so a broken walk cannot pass this file", () => {
    // 🔴 WITHOUT THIS, THE TWO CHECKS ABOVE ARE VACUOUS. If `testFilesIn` ever
    // returned nothing (a renamed root, a changed extension, a path separator
    // bug on another platform) both comparisons would be empty against empty
    // and this file would report green while checking nothing at all. That is
    // precisely the failure mode it was written to stop, so it has to be
    // guarded against in itself.
    const onDisk = ROOTS.flatMap(testFilesIn);
    assert.ok(onDisk.length > 20, `only found ${onDisk.length} test files, the walk is broken`);
    assert.ok(onDisk.includes("lib/profile/edit.test.ts"), "the walk did not find a known test file");
  });
});
