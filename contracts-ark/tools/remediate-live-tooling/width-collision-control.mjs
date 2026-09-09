#!/usr/bin/env node
/**
 * THE WIDTH COLLISION, BEFORE AND AFTER, ON REAL RETURNDATA - WITH CONTROLS.
 *
 *   ARC_RPC_URL=… node tools/remediate-live-tooling/width-collision-control.mjs [--at-block N]
 *
 * Read-only: it fetches `launches()` returndata from live pads and then decodes
 * OFFLINE. No key, no broadcast, and nothing here can send.
 *
 * ---------------------------------------------------------------------------
 * THE DEFECT
 * ---------------------------------------------------------------------------
 * `discover.mjs.padKind`'s header has always promised a backstop:
 *
 *   "{readLaunch} therefore re-checks the returned WORD COUNT against the kind
 *    and refuses a mismatch rather than indexing into it, so a wrong verdict
 *    here fails loudly one call later."
 *
 * That held while v3 was the only ten-word line. `SHAPES.v4hooked[10]` made the
 * widths collide, so a misrouted `kind` now produces a width the table accepts
 * and a decode that succeeds at the wrong offsets - with `shapeWitnessed: true`
 * attached to it, and `launch.splitter` is a SEND TARGET in `--send` mode.
 *
 * ---------------------------------------------------------------------------
 * WHAT THIS RUN PRINTS
 * ---------------------------------------------------------------------------
 *   BEFORE      the committed `discover.mjs` from the merge-base of this branch,
 *               loaded from git into a temporary directory - not a description
 *               of it - decoding a live v3 launch as `v4hooked`.
 *   AFTER       this tree's `discover.mjs`, same bytes, same call.
 *   CONTROL 1   the same v3 launch decoded as `v3`: must stay ok, or the new
 *               bounds refuse the truth as well as the lie.
 *   CONTROL 2   a real HOOKED launch decoded as `v4hooked`: must stay ok, for
 *               the same reason. This is the one that would catch a bound set
 *               so tight it refuses everything.
 *
 * A refusal with no control beside it is not a measurement, and the failure
 * mode this file is aimed at - an instrument that refuses everything and looks
 * strict - is exactly what controls 1 and 2 detect.
 */
import {execFileSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";

import {SEL, ZERO, encAddr, encUint, addrWord} from "../keeper/lib/abi.mjs";
import {padKind} from "../keeper/lib/discover.mjs";
import {Rpc} from "../keeper/lib/rpc.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const REPO = path.resolve(ROOT, "..");

/** The commit the branch's F-2 work landed on top of: the "before" state. */
const BASELINE = process.env.BASELINE_REF ?? "903fe54";

const argv = process.argv.slice(2);
const at = (() => {
  const i = argv.indexOf("--at-block");
  return i === -1 ? null : argv[i + 1];
})();

const url = process.env.ARC_RPC_URL;
if (!url) {
  console.error("ARC_RPC_URL is not set. See contracts-ark/.env.example.");
  process.exit(2);
}
const say = (s = "") => console.log(s);

/** The three keeper lib files at `ref`, in a throwaway directory. */
function baselineLib(ref) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "keeper-baseline-"));
  for (const f of ["abi.mjs", "lines.mjs", "discover.mjs"]) {
    const blob = execFileSync("git", ["show", `${ref}:contracts-ark/tools/keeper/lib/${f}`], {
      cwd: REPO,
      encoding: "utf8",
      maxBuffer: 1 << 26,
    });
    fs.writeFileSync(path.join(dir, f), blob);
  }
  return dir;
}

/**
 * An RPC that answers exactly one `launches(token)` and nothing else.
 *
 * 🔴 IT THROWS ON ANY OTHER CALL. A fake that returns a plausible default for an
 * unexpected selector is how a decode test ends up measuring the fake.
 */
function fixedRpc(pad, token, ret, {maxTaxBps = 1000} = {}) {
  return {
    async call(to, data) {
      if (to.toLowerCase() === pad.toLowerCase() && data === SEL.launches + encAddr(token)) {
        return {ok: true, ret};
      }
      if (data === SEL.maxTaxBps) {
        return {ok: true, ret: "0x" + maxTaxBps.toString(16).padStart(64, "0")};
      }
      throw new Error(`the offline harness was asked for ${data.slice(0, 10)} on ${to}, which it does not hold`);
    },
  };
}

const short = (v) => (typeof v === "bigint" && v > 10n ** 12n ? `${v} (${Number(v).toExponential(3)})` : String(v));

function show(label, L) {
  if (!L.ok) {
    say(`  ${label.padEnd(10)} ok=false`);
    say(`             why: ${L.why}`);
    return;
  }
  say(
    `  ${label.padEnd(10)} ok=true  witnessed=${L.shapeWitnessed}  locker=${L.locker}  hook=${L.hook ?? "-"}`
  );
  say(`             buyTaxBps=${short(L.buyTaxBps)}  sellTaxBps=${short(L.sellTaxBps)}`);
  say(`             positionId=${short(L.positionId)}`);
}

const main = async () => {
  const probe = new Rpc(url);
  const head = await probe.headBlockNumber();
  const pin = at === null ? head : BigInt(at);
  const rpc = new Rpc(url, {blockTag: pin});
  say(`ENDPOINT ${rpc.safeUrl}   READ AT ${pin}${pin === head ? " (head at start)" : ` (pinned, head ${head})`}`);
  say(`BASELINE ${BASELINE} (git), CURRENT this working tree`);
  say();

  // Find one live launch on each of the two lines, from the seed's own pads.
  const seed = JSON.parse(fs.readFileSync(path.join(ROOT, "tools", "keeper", "pads.json"), "utf8"));
  const candidates = [...seed.pads, "0xa36c443a797771df82533b8b4a86f0affd970862"];
  let v3 = null;
  let hooked = null;
  for (const pad of candidates) {
    const k = await padKind(rpc, pad);
    if (!k.kind) continue;
    const tc = await rpc.call(pad, SEL.tokenCount);
    if (!tc.ok || tc.ret.length < 66) continue;
    if (BigInt(tc.ret) === 0n) continue;
    const g = await rpc.call(pad, SEL.getTokens + encUint(0) + encUint(1));
    if (!g.ok || g.ret.length < 2 + 64 * 3) continue;
    const token = addrWord(g.ret, 2);
    const r = await rpc.call(pad, SEL.launches + encAddr(token));
    if (!r.ok) continue;
    const words = (r.ret.length - 2) / 64;
    const row = {pad, token, ret: r.ret, words, kind: k.kind};
    if (k.kind === "v3" && !v3) v3 = row;
    if (k.kind === "v4hooked" && words === 10 && !hooked) hooked = row;
  }
  if (!v3 || !hooked) {
    say("*** COULD NOT MEASURE: no live v3 launch and ten-word hooked launch pair at this height.");
    process.exit(1);
  }
  say(`v3 launch      pad ${v3.pad}  token ${v3.token}  ${v3.words} words`);
  say(`hooked launch  pad ${hooked.pad}  token ${hooked.token}  ${hooked.words} words`);
  say("THE TWO WIDTHS ARE EQUAL, which is the whole defect: width can no longer tell these apart.");
  say();

  const dir = baselineLib(BASELINE);
  const before = await import(path.join(dir, "discover.mjs"));
  const after = await import("../keeper/lib/discover.mjs");

  say("THE PROBE - a v3 launch decoded as `v4hooked` (a misrouted kind)");
  show("BEFORE", await before.readLaunch(fixedRpc(v3.pad, v3.token, v3.ret), v3.pad, "v4hooked", v3.token, 10));
  show("AFTER", await after.readLaunch(fixedRpc(v3.pad, v3.token, v3.ret), v3.pad, "v4hooked", v3.token, 10, 1000));
  say();

  say("THE PROBE, OTHER DIRECTION - a hooked launch decoded as `v3`");
  say("  (this one the width never caught either, and it is the direction that puts a HOOK");
  say("   address in the `bonded` bool and a tax rate in the `tracker` field)");
  show("BEFORE", await before.readLaunch(fixedRpc(hooked.pad, hooked.token, hooked.ret), hooked.pad, "v3", hooked.token, 10));
  show("AFTER", await after.readLaunch(fixedRpc(hooked.pad, hooked.token, hooked.ret), hooked.pad, "v3", hooked.token, 10, null));
  say();

  say("CONTROL 1 - the same v3 launch, decoded as `v3` (the truth)");
  show("BEFORE", await before.readLaunch(fixedRpc(v3.pad, v3.token, v3.ret), v3.pad, "v3", v3.token, 10));
  show("AFTER", await after.readLaunch(fixedRpc(v3.pad, v3.token, v3.ret), v3.pad, "v3", v3.token, 10, null));
  say();

  say("CONTROL 2 - a real hooked launch, decoded as `v4hooked` (also the truth)");
  show("BEFORE", await before.readLaunch(fixedRpc(hooked.pad, hooked.token, hooked.ret), hooked.pad, "v4hooked", hooked.token, 10));
  show("AFTER", await after.readLaunch(fixedRpc(hooked.pad, hooked.token, hooked.ret), hooked.pad, "v4hooked", hooked.token, 10, 1000));
  say();

  fs.rmSync(dir, {recursive: true, force: true});
  say(`RPC ${rpc.calls + probe.calls} calls, ${rpc.rateLimited} rate-limited, ${rpc.transportFailures} transport failures`);
};

main().catch((e) => {
  console.error(`*** COULD NOT MEASURE: ${e.message}`);
  process.exit(1);
});
