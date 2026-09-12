import {parseAbi, formatUnits} from "viem";

import {GAS_SPIKE_ALERT, GAS_SPIKE_WARN, LAUNCH_PORTAL} from "../config";
import {probeAll, read} from "../rpc";
import type {Check} from "../types";

/// 🔴 A REAL `eth_call`, CHOSEN FOR ITS KIND RATHER THAN ITS CHEAPNESS.
/// `tokenCount()` on the launch Portal is a view with no arguments, so it costs
/// almost nothing, but it goes down the same road as every read the pad depends
/// on. A quota-exhausted endpoint refuses this and still answers
/// `eth_blockNumber`, which is exactly how a dead primary was reported healthy.
const portalAbi = parseAbi(["function tokenCount() view returns (uint256)"]);

const probe = async (c: Parameters<Parameters<typeof read>[0]>[0]) =>
  c.readContract({address: LAUNCH_PORTAL, abi: portalAbi, functionName: "tokenCount"});

export async function rpcHealth(atMs: number): Promise<Check> {
  const results = await probeAll(probe);
  const up = results.filter((r) => r.ok);
  const down = results.filter((r) => !r.ok);

  if (results.length === 0) {
    return {
      id: "rpc-health",
      label: "Arc RPC endpoints",
      group: "chain",
      level: "unread",
      value: null,
      detail: "No Arc RPC is configured on this deployment, so nothing on this panel can read the chain.",
      atMs,
    };
  }

  const value = `${up.length}/${results.length} answering eth_call`;
  const named = down.map((d) => `${d.label} (${d.why})`).join("  |  ");

  /// Zero working endpoints is not "degraded", it is the pad being unable to
  /// launch. That is what happened for 10.7 hours on 2026-09-12.
  if (up.length === 0) {
    return {
      id: "rpc-health",
      label: "Arc RPC endpoints",
      group: "chain",
      level: "alert",
      value,
      detail: `Nobody can launch a token right now. Every endpoint refused a plain eth_call. ${named}`,
      atMs,
    };
  }

  /// 🔴 THE PRIMARY FAILING IS AN ALARM EVEN WHEN A FALLBACK COVERS IT, because
  /// the fallbacks are not equivalent. The public nodes rate limit datacenter
  /// IPs and one of them cannot serve the salt reads a launch needs at all, so
  /// "one endpoint still answers" is not the same as "launching works". Running
  /// on fallback is a state that should end, not one to sit in quietly.
  if (!results[0].ok) {
    return {
      id: "rpc-health",
      label: "Arc RPC endpoints",
      group: "chain",
      level: "alert",
      value,
      detail:
        `The PRIMARY endpoint is failing and the pad is running on fallbacks, which cannot serve ` +
        `everything a launch needs. ${named}`,
      atMs,
    };
  }

  if (down.length > 0) {
    return {
      id: "rpc-health",
      label: "Arc RPC endpoints",
      group: "chain",
      level: "warn",
      value,
      detail: `The primary is healthy. A fallback is down, so there is less headroom than it looks. ${named}`,
      atMs,
    };
  }

  return {
    id: "rpc-health",
    label: "Arc RPC endpoints",
    group: "chain",
    level: "ok",
    value,
    detail: "Every configured endpoint served a real eth_call.",
    atMs,
  };
}

/* ------------------------------------------------------------ network gas -- */

/// A rolling window of this panel's own readings.
///
/// 🔴 IN MEMORY, AND THE CHECK SAYS SO WHEN IT IS THIN. The operator asked to be
/// told about "20x gas", which needs a baseline, and there is no constant worth
/// hardcoding: Arc's normal price is whatever it has been lately. So the
/// baseline is the median of recent readings. That resets when the service
/// restarts, which is a real limitation rather than an implementation detail: a
/// panel that restarted a minute ago cannot tell a spike from normal, and it
/// reports `unread` instead of guessing. Persisting this is the obvious upgrade
/// once there is somewhere to persist it.
const history: bigint[] = [];
const HISTORY_MAX = 288;
/// Enough readings that a median means something. At one snapshot every five
/// minutes this is an hour of warm-up after a restart.
const HISTORY_MIN = 12;

export function recordGas(wei: bigint): void {
  history.push(wei);
  if (history.length > HISTORY_MAX) history.shift();
}

export function gasBaseline(): bigint | null {
  if (history.length < HISTORY_MIN) return null;
  const sorted = [...history].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return sorted[Math.floor(sorted.length / 2)];
}

/// Exported for the test: the panel must be able to prove it alarms at 20x.
export function gasLevel(now: bigint, base: bigint | null): {level: Check["level"]; multiple: number | null} {
  if (base === null || base === 0n) return {level: "unread", multiple: null};
  /// Integer maths to a hundredth, so a 19.99x does not round into an alert.
  const multiple = Number((now * 100n) / base) / 100;
  if (multiple >= GAS_SPIKE_ALERT) return {level: "alert", multiple};
  if (multiple >= GAS_SPIKE_WARN) return {level: "warn", multiple};
  return {level: "ok", multiple};
}

export async function networkGas(atMs: number): Promise<Check> {
  const got = await read((c) => c.getGasPrice());
  if (!got.ok) {
    return {
      id: "network-gas",
      label: "Network gas",
      group: "chain",
      level: "unread",
      value: null,
      detail: `Could not read the gas price from any endpoint, so a spike would not be noticed. ${got.failures
        .map((f) => `${f.label}: ${f.why}`)
        .join("  |  ")}`,
      atMs,
    };
  }

  const nowWei = got.value;
  const base = gasBaseline();
  recordGas(nowWei);

  const gwei = Number(formatUnits(nowWei, 9)).toFixed(3);
  const {level, multiple} = gasLevel(nowWei, base);

  if (level === "unread") {
    return {
      id: "network-gas",
      label: "Network gas",
      group: "chain",
      level: "unread",
      /// Warming up, not broken: the read SUCCEEDED, there is simply no baseline
      /// to compare against yet. It fills itself in an hour and needs nobody.
      quiet: true,
      value: `${gwei} gwei`,
      detail:
        `Reading fine, but there is not enough history yet to know what normal is ` +
        `(${history.length}/${HISTORY_MIN} readings). A spike cannot be detected until there is.`,
      atMs,
    };
  }

  return {
    id: "network-gas",
    label: "Network gas",
    group: "chain",
    level,
    value: `${gwei} gwei  (${multiple?.toFixed(2)}x)`,
    detail:
      level === "ok"
        ? `Normal against a median of recent readings.`
        : `Gas is ${multiple?.toFixed(1)}x its recent median. Keeper cranks cost proportionally more while this lasts.`,
    atMs,
  };
}
