/// Tests for the thing that stops a redeploy re-announcing the world.
///
/// 🔴 THESE ASSERT A LIMITATION AS WELL AS A FEATURE. Railway filesystems are
/// ephemeral without a volume, so the honest claim is "durable when
/// ALERT_STATE_DIR points somewhere that survives", and {seenStatus} has to say
/// which of the two it is in. A store that silently could not write, while
/// reporting success, would be the same failure as no store at all.
import assert from "node:assert/strict";
import {mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {afterEach, beforeEach, describe, it} from "node:test";

import {noteFirstSeen, resetSeen, seenStatus} from "./seen";

let dir: string | null = null;
const prev = process.env.ALERT_STATE_DIR;

beforeEach(() => resetSeen());
afterEach(() => {
  if (dir) rmSync(dir, {recursive: true, force: true});
  dir = null;
  if (prev === undefined) delete process.env.ALERT_STATE_DIR;
  else process.env.ALERT_STATE_DIR = prev;
});

describe("without a volume", () => {
  it("works in memory and SAYS it will forget on a redeploy", () => {
    delete process.env.ALERT_STATE_DIR;
    const first = noteFirstSeen(["a"], 1000);
    assert.equal(first.get("a"), 1000);
    const again = noteFirstSeen(["a"], 9999);
    assert.equal(again.get("a"), 1000, "first sighting must not be overwritten");

    const s = seenStatus();
    assert.equal(s.durable, false);
    assert.match(s.why, /redeploy forgets/);
  });
});

describe("with a writable directory", () => {
  it("keeps the ORIGINAL first-seen time across a restart", () => {
    // The restart case, which is the whole reason this file exists. A process
    // that comes back up must reload when it first saw a listing, not decide it
    // is seeing it for the first time now.
    dir = mkdtempSync(join(tmpdir(), "ark-seen-"));
    process.env.ALERT_STATE_DIR = dir;

    noteFirstSeen(["listing-1"], 5000);
    assert.equal(seenStatus().durable, true);

    // Simulate the process dying and coming back.
    resetSeen();
    const after = noteFirstSeen(["listing-1"], 999_999);
    assert.equal(after.get("listing-1"), 5000, "a restart must not reset first-seen");
  });

  it("records a genuinely new listing after a restart", () => {
    dir = mkdtempSync(join(tmpdir(), "ark-seen-"));
    process.env.ALERT_STATE_DIR = dir;
    noteFirstSeen(["old"], 5000);
    resetSeen();
    const after = noteFirstSeen(["old", "new"], 7000);
    assert.equal(after.get("old"), 5000);
    assert.equal(after.get("new"), 7000);
  });
});

describe("when the directory cannot be used", () => {
  it("degrades to memory and reports that it is not durable", () => {
    // ALERT_STATE_DIR pointing at a FILE rather than a directory, which is what
    // a mistyped Railway mount path looks like. The panel must keep working and
    // must not claim durability it does not have.
    dir = mkdtempSync(join(tmpdir(), "ark-seen-"));
    const notADir = join(dir, "iam-a-file");
    writeFileSync(notADir, "x");
    process.env.ALERT_STATE_DIR = notADir;

    const first = noteFirstSeen(["x"], 1);
    assert.equal(first.get("x"), 1, "it must still work, in memory");
    const s = seenStatus();
    assert.equal(s.durable, false);
    assert.match(s.why, /could not use/);
  });
});
