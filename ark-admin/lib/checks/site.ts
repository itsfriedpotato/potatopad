import {parseAbi} from "viem";

import {cloudflare, LAUNCH_PORTAL, SITE_URL} from "../config";
import {isRevert, probeAll} from "../rpc";
import type {Check} from "../types";

/// Is the site up, and can anyone actually use it?
///
/// 🔴 THOSE ARE TWO DIFFERENT QUESTIONS AND ONLY ONE OF THEM WAS ASKED. On
/// 2026-09-12 arguspad.io returned 200, rendered the whole board, and served
/// every page - while no token could be launched for 10.7 hours, because the one
/// path a launch needs was the one the RPC quota refused. A green "front end
/// live" light would have been TRUE and would have told the operator nothing.
/// So there are two checks here: the site answers, and the launch path works.

export async function frontEndLive(atMs: number): Promise<Check> {
  const started = Date.now();
  try {
    const res = await fetch(SITE_URL, {
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
      headers: {"user-agent": "ark-admin-monitor"},
    });
    const body = await res.text();
    const ms = Date.now() - started;

    /// A 200 carrying an error page is still down for a reader, so the check
    /// looks for evidence the board actually rendered rather than trusting the
    /// status byte. The shell is served even when every chain read fails, so
    /// this is deliberately a weak signal and the launch-path check below is the
    /// strong one.
    const rendered = body.length > 20_000;

    if (!res.ok) {
      return {
        id: "site-live",
        label: "Front end",
        group: "site",
        level: "alert",
        value: `HTTP ${res.status}`,
        detail: `arguspad.io answered ${res.status} in ${ms}ms. Nobody can use the site.`,
        atMs,
      };
    }
    if (!rendered) {
      return {
        id: "site-live",
        label: "Front end",
        group: "site",
        level: "warn",
        value: `HTTP 200, ${Math.round(body.length / 1024)}kb`,
        detail: `The site answered but returned very little markup, which usually means it rendered an error rather than the board.`,
        atMs,
      };
    }
    return {
      id: "site-live",
      label: "Front end",
      group: "site",
      level: ms > 8_000 ? "warn" : "ok",
      value: `HTTP 200, ${ms}ms`,
      detail:
        ms > 8_000
          ? `Serving, but slowly. Server-rendered pages read the chain, so this usually tracks RPC health.`
          : `Serving the board normally. This does NOT mean launching works: see the launch path check.`,
      atMs,
    };
  } catch (e) {
    return {
      id: "site-live",
      label: "Front end",
      group: "site",
      level: "alert",
      value: null,
      detail: `Could not reach ${SITE_URL}: ${(e as Error)?.message?.slice(0, 120)}`,
      atMs,
    };
  }
}

/* ------------------------------------------------------------ launch path -- */

/// The two reads a launch cannot happen without.
///
/// `/api/hook-salt` mines a vanity salt for the token's hook, and to do that it
/// must read `predictSplitter` and then `hookInitCodeHash` from the Portal. Both
/// are `eth_call`s. When the primary endpoint went over quota these were refused
/// while cheap methods kept answering, so the site looked perfectly healthy and
/// every launch failed with "could not reach Arc to read the Portal".
///
/// 🔴 THIS CHECK IS THE PRODUCT, NOT THE PLUMBING. It is worth more than every
/// other row on this panel, because it is the only one that answers "can a
/// creator launch right now" and that question has already been wrong for ten
/// hours without anyone knowing.
/// 🔴 TWO OVERLOADS, AND PICKING THE WRONG ONE COST A FALSE ALARM. The quoted
/// line takes the quote asset as a fourth argument; the older line does not.
/// The live launch Portal is the quoted one, so the 3-arg call REVERTS on it -
/// correctly - and the first version of this check read that revert as "nobody
/// can launch" and said so in the operator's dev group while 25 tokens launched.
const saltAbi = parseAbi([
  "function predictSplitter(address creator, bytes32 tokenSalt) view returns (address)",
  "function hookInitCodeHash(address splitter, uint16 buyTaxBps, uint16 sellTaxBps) view returns (bytes32)",
  "function hookInitCodeHash(address splitter, uint16 buyTaxBps, uint16 sellTaxBps, address quote) view returns (bytes32)",
]);

/// Arc's USDC, the quote every live launch uses.
const QUOTE = "0x3600000000000000000000000000000000000000" as const;

/// A fixed creator and salt. The answer is not used for anything, so it does not
/// matter whose they are; what matters is that the calls execute.
const PROBE_CREATOR = "0x0000000000000000000000000000000000000001" as const;
const PROBE_SALT = `0x${"11".repeat(32)}` as const;

export async function launchPath(atMs: number): Promise<Check> {
  const results = await probeAll(async (c) => {
    const splitter = (await c.readContract({
      address: LAUNCH_PORTAL,
      abi: saltAbi,
      functionName: "predictSplitter",
      args: [PROBE_CREATOR, PROBE_SALT],
    })) as `0x${string}`;
    /// The quoted overload first, since that is what the live Portal is, then
    /// the older one. Both reverting is a defect in THIS panel's ABI, not an
    /// outage, and is reported as such below.
    try {
      return await c.readContract({
        address: LAUNCH_PORTAL,
        abi: saltAbi,
        functionName: "hookInitCodeHash",
        args: [splitter, 100, 100, QUOTE],
      });
    } catch {
      return c.readContract({
        address: LAUNCH_PORTAL,
        abi: saltAbi,
        functionName: "hookInitCodeHash",
        args: [splitter, 100, 100],
      });
    }
  });

  /// 🔴 A REVERT COUNTS AS THE ENDPOINT SERVING. It proves the node accepted an
  /// eth_call, executed it and returned. Whether the ARGUMENTS were right is a
  /// question about this panel, not about whether the chain is reachable, and
  /// treating the two alike is what turned a wrong overload into "NOBODY CAN
  /// LAUNCH A TOKEN".
  const served = results.filter((r) => r.ok || isRevert(r.why ?? ""));
  const up = results.filter((r) => r.ok);
  const reverted = results.filter((r) => !r.ok && isRevert(r.why ?? ""));
  const named = results
    .filter((r) => !r.ok)
    .map((d) => `${d.label} (${d.why})`)
    .join("  |  ");

  if (results.length === 0) {
    return {
      id: "launch-path",
      label: "Launch path",
      group: "site",
      level: "unread",
      value: null,
      detail: "No Arc RPC configured, so it is unknown whether launching works.",
      atMs,
    };
  }
  /// Only a chain nobody can REACH is an outage. If every endpoint executed the
  /// call and merely reverted, the infrastructure is fine and this panel is
  /// asking the wrong thing.
  if (served.length === 0) {
    return {
      id: "launch-path",
      label: "Launch path",
      group: "site",
      level: "alert",
      value: "BLOCKED",
      detail:
        `NOBODY CAN LAUNCH A TOKEN. No endpoint could even execute the reads /api/hook-salt needs. ` +
        `The site will still look fine, because only eth_call is affected. ${named}`,
      atMs,
    };
  }

  if (up.length === 0) {
    return {
      id: "launch-path",
      label: "Launch path",
      group: "site",
      level: "warn",
      value: "probe reverted",
      detail:
        `The chain is reachable and executed the call, so launching is very likely FINE. ` +
        `Every endpoint reverted this panel's probe, which points at the probe's arguments rather ` +
        `than at an outage: check the hookInitCodeHash overload against the live Portal. ${named}`,
      atMs,
    };
  }
  return {
    id: "launch-path",
    label: "Launch path",
    group: "site",
    level: served.length < results.length ? "warn" : "ok",
    value: `${up.length}/${results.length} endpoints`,
    detail:
      up.length < results.length
        ? `Launching works, but not on every endpoint, so the margin is thinner than it looks. ${named}`
        : `predictSplitter and hookInitCodeHash both served. A creator can launch.`,
    atMs,
  };
}

/* -------------------------------------------------------------- cloudflare -- */

/// Cloudflare traffic and threat activity.
///
/// Reports `unread` rather than quietly not existing when no token is set. A
/// check that silently disappears when it is unconfigured is indistinguishable
/// from one that is passing, which is the failure this whole panel is built to
/// avoid.
export async function cloudflareActivity(atMs: number): Promise<Check> {
  const cfg = cloudflare();
  if (!cfg) {
    return {
      id: "cloudflare",
      label: "Cloudflare",
      group: "site",
      level: "unread",
      quiet: true,
      value: null,
      detail:
        "Not configured. Set CLOUDFLARE_API_TOKEN and CLOUDFLARE_ZONE_ID on this service to monitor traffic and blocked threats.",
      atMs,
    };
  }

  try {
    /// The zone analytics summary for the last hour. A read-scoped token is
    /// enough; this never writes and never needs one that can.
    const since = new Date(Date.now() - 3_600_000).toISOString();
    const res = await fetch(
      `https://api.cloudflare.com/client/v4/zones/${cfg.zone}/analytics/dashboard?since=${encodeURIComponent(since)}`,
      {
        headers: {authorization: `Bearer ${cfg.token}`},
        cache: "no-store",
        signal: AbortSignal.timeout(20_000),
      }
    );
    if (!res.ok) {
      return {
        id: "cloudflare",
        label: "Cloudflare",
        group: "site",
        level: "unread",
        value: `HTTP ${res.status}`,
        detail:
          res.status === 403
            ? "Cloudflare refused the token. It needs Zone Analytics Read on this zone."
            : `Cloudflare answered ${res.status}, so traffic is unmonitored right now.`,
        atMs,
      };
    }
    const j = (await res.json()) as {
      result?: {totals?: {requests?: {all?: number}; threats?: {all?: number}}};
    };
    const requests = j.result?.totals?.requests?.all ?? 0;
    const threats = j.result?.totals?.threats?.all ?? 0;
    /// Threats are what Cloudflare already BLOCKED. A non-zero count is normal
    /// background noise on any public site and is not an incident on its own, so
    /// it is reported as a proportion and only raised when it dominates.
    const share = requests > 0 ? threats / requests : 0;
    return {
      id: "cloudflare",
      label: "Cloudflare",
      group: "site",
      level: share > 0.25 ? "warn" : "ok",
      value: `${requests.toLocaleString()} req/h, ${threats.toLocaleString()} blocked`,
      detail:
        share > 0.25
          ? `Over a quarter of the last hour's requests were blocked as threats. Worth looking at the Cloudflare dashboard.`
          : `Normal traffic. Blocked threats are requests Cloudflare already stopped, not ones that reached the site.`,
      atMs,
    };
  } catch (e) {
    return {
      id: "cloudflare",
      label: "Cloudflare",
      group: "site",
      level: "unread",
      value: null,
      detail: `Could not reach the Cloudflare API: ${(e as Error)?.message?.slice(0, 120)}`,
      atMs,
    };
  }
}
