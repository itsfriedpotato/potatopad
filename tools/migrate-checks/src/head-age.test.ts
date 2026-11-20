/** R10-09: the one head-age rule, at its boundary, and every tool that judges a head using it rather than its own comparison. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { headAgeSeconds, isHeadStale, MAX_HEAD_AGE_SECONDS } from "./head-age.js";
import * as bundleLib from "./bundle-sell-lib.js";
import * as lateLib from "./late-quote-lib.js";

const here = dirname(fileURLToPath(import.meta.url));

test("R10-09: exactly 60 seconds old is current, 61 is stale, and a head ahead of the clock is current", () => {
  assert.equal(MAX_HEAD_AGE_SECONDS, 60n);
  assert.equal(isHeadStale(60n), false, "exactly at the limit passes");
  assert.equal(isHeadStale(61n), true, "one second over refuses");
  assert.equal(isHeadStale(0n), false);
  assert.equal(isHeadStale(-5n), false, "a head timestamped ahead of the local clock");
});

test("R10-09: the age is whole seconds of the local clock less the head's timestamp", () => {
  assert.equal(headAgeSeconds(1_000n, 1_060_999), 60n, "1,060.999 s is 60 whole seconds after 1,000");
  assert.equal(headAgeSeconds(1_000n, 1_061_000), 61n);
  assert.equal(isHeadStale(headAgeSeconds(1_000n, 1_060_999)), false);
  assert.equal(isHeadStale(headAgeSeconds(1_000n, 1_061_000)), true);
});

test("R10-09: bundle-sell-lib and late-quote-lib export the same limit, and late-quote's page rule is the shared one at the boundary", () => {
  assert.equal(bundleLib.MAX_HEAD_AGE_SECONDS, MAX_HEAD_AGE_SECONDS);
  assert.equal(lateLib.MAX_HEAD_AGE_SECONDS, MAX_HEAD_AGE_SECONDS);
  assert.equal(lateLib.staleHeadProblem({ chainId: 5042, headAge: 60n, rehearsal: false }), null);
  assert.match(lateLib.staleHeadProblem({ chainId: 5042, headAge: 61n, rehearsal: false }) ?? "", /61 seconds old/);
});

test("R10-09: bundle-sell, sell-floor, build-launch, check-launch and late-quote-lib judge the head with isHeadStale, not a comparison of their own", () => {
  for (const file of ["bundle-sell.ts", "sell-floor.ts", "build-launch.ts", "check-launch.ts", "late-quote-lib.ts"]) {
    const text = readFileSync(join(here, file), "utf8");
    assert.match(text, /import \{[^}]*\bisHeadStale\b[^}]*\} from "\.\/head-age\.js"/, `${file} imports the shared rule`);
    assert.doesNotMatch(text, /headAge\s*(>|<=)\s*MAX_HEAD_AGE_SECONDS/, `${file} has no comparison of its own`);
    assert.doesNotMatch(text, /const MAX_HEAD_AGE_SECONDS\s*=/, `${file} has no limit of its own`);
  }
});
