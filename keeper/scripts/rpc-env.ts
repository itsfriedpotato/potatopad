/**
 * AF-26b (a) (M, 2026-10-17): endpoints for the read-only evidence scripts (gk4-prices, gk4-fork, census). Official Arc
 * endpoints only, plus the paid node, all from KEEPER_RPC_URLS; never a built-in list, never a URL on the command line.
 * Each host passes the keeper's own allowlist (AF-26b (b)): an official Arc host, a host pinned in the operations
 * file's rpc.paidNodeHosts (read when KEEPER_OPERATIONS_FILE is set; otherwise none), or a loopback IP literal. Every
 * URL and its token-bearing parts are registered as secrets, so scrub() removes them from what the script prints.
 */
import { isLoopbackHost, registerUrlSecrets, rpcHostProblems } from "../src/core/config/index.ts";
import { operationsConfig } from "../src/core/supervisor/config.ts";

export function scriptRpcUrls(argv: readonly string[], env: NodeJS.ProcessEnv): string[] {
  if (argv.some(a => a.includes("://")))
    throw Error("a URL on the command line is refused: endpoint URLs are read from KEEPER_RPC_URLS only (AF-26b)");
  return allowedRpcUrls(env);
}

/**
 * AF-26c (a): KEEPER_RPC_URLS on the AF-26b allowlist, registered as secrets. Shared with probe.ts, finality-probe.ts
 * and cutover-compare.ts shadow, which parse their own argv. AF-86: https, or http to a loopback IP literal only.
 */
export function allowedRpcUrls(env: NodeJS.ProcessEnv): string[] {
  const urls = (env["KEEPER_RPC_URLS"] ?? "").split(/[\s,]+/).filter(Boolean);
  if (!urls.length) throw Error("KEEPER_RPC_URLS is required (https://rpc.mainnet.arc.io and the paid node; it is never printed)");
  const paid = env["KEEPER_OPERATIONS_FILE"] ? operationsPaidHosts(env["KEEPER_OPERATIONS_FILE"]) : [];
  const problems = rpcHostProblems(urls, paid);
  // AF-86 (run B4): https only; plain http only to a loopback IP literal (a local anvil). Index and host, never the URL.
  urls.forEach((url, i) => {
    let u: URL;
    try { u = new URL(url); } catch { return; }
    if (u.protocol !== "https:" && !(u.protocol === "http:" && isLoopbackHost(u.hostname)))
      problems.push(`KEEPER_RPC_URLS endpoint[${i}]: host ${u.hostname.toLowerCase()} must use https (plain http only to a loopback IP literal)`);
  });
  if (problems.length) throw Error(`refused (AF-26b): ${problems.join("; ")}`);
  registerUrlSecrets(urls);
  return urls;
}

/**
 * Run B8 item 2 (B3 #5): rpc.paidNodeHosts from the operations file. A file that cannot be read or parsed is named by
 * its error code only (the fs error quotes the path; a JSON error can quote content); the validator's own messages are
 * fixed text and pass through.
 */
function operationsPaidHosts(file: string): string[] {
  try { return operationsConfig(file).rpc?.paidNodeHosts ?? []; }
  catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code) throw Error(`KEEPER_OPERATIONS_FILE cannot be read (${code})`);
    if (error instanceof SyntaxError) throw Error("KEEPER_OPERATIONS_FILE is not valid JSON");
    throw error;
  }
}

/** An endpoint as the scripts print it: its index and host, never the scheme-and-path form scrub() would redact whole. */
export function endpointLabel(url: string, index: number): string {
  return `endpoint[${index}] ${new URL(url).host}`;
}
