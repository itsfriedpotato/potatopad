/**
 * The arc-anvil fork the fork proofs run on, behind the read-only relay process. One place starts both and one place stops both,
 * so no proof can stop one and forget the other (round 8 T13). arc-anvil only ever sees the relay's loopback URL.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createPublicClient, http, type PublicClient } from "viem";
import { freePort, scrubbedEnv } from "../src/rpc-relay.js";
import { stopChild } from "./children.js";
import { startRelayProcess, type RelayProcess } from "./relay-process.js";

export interface ArcFork {
  rpcUrl: string;
  client: PublicClient;
  relayPid: number;
}

let relay: RelayProcess | undefined;
let node: ChildProcess | undefined;

/** Stops arc-anvil and the relay, and resolves once both have exited. Safe to call twice, and before anything started. */
export async function stopArcFork(): Promise<void> {
  const [n, r] = [node, relay];
  node = undefined;
  relay = undefined;
  await Promise.all([stopChild(n), r?.stop()]);
}

/** Exits with the code set so far, once every child is gone. Every fork proof ends here, pass or fail. */
export async function exitAfterStopping(cleanup?: () => void): Promise<never> {
  await stopArcFork();
  cleanup?.();
  process.exit(process.exitCode ?? 0);
}

export async function startArcFork(upstream: string, block: bigint): Promise<ArcFork> {
  const binary = process.env.ARC_ANVIL ?? join(homedir(), ".arc-foundry/v0.8.0-2/bin/arc-anvil");
  if (!existsSync(binary)) throw new Error(`arc-anvil not found at ${binary}. Plain anvil can't run Arc's USDC precompile, so this proof needs it`);
  const port = await freePort();
  // M1.8: storage caching is ON. Every proof forks the same fixed block, and the endpoint is rate-limited, so the fork's reads are kept
  // in Foundry's cache (~/.foundry/cache/rpc/<chain>/<block>). It holds public chain state only; anvil sees the relay's loopback URL.
  console.log(`arc-anvil on 127.0.0.1:${port}, fork of Arc at block ${block} (storage cache on)`);
  relay = await startRelayProcess(upstream);
  console.log(`read-only relay: process ${relay.pid}, loopback only. It stops with this script, and by itself if this script dies.`);
  const child = spawn(binary, ["--fork-url", relay.url, "--fork-block-number", block.toString(), "--port", String(port), "--host", "127.0.0.1", "--auto-impersonate", "--silent", "--retries", "20", "--timeout", "60000"], { stdio: "ignore", env: scrubbedEnv() });
  node = child;
  // A node that dies at once (a wrong binary, a bad flag) fails the proof now, instead of after a minute of polling.
  const died = new Promise<never>((_, no) => {
    child.once("error", (e) => no(new Error(`could not start arc-anvil: ${e.message}`)));
    child.once("exit", (code, signal) => no(new Error(`arc-anvil exited ${code ?? signal} before it served`)));
  });
  died.catch(() => undefined);
  const rpcUrl = `http://127.0.0.1:${port}`;
  const client = createPublicClient({ cacheTime: 0, transport: http(rpcUrl, { timeout: 300_000, retryCount: 0 }) }) as PublicClient;
  const up = (async () => {
    for (let i = 0; ; i++) {
      try {
        await client.getBlockNumber();
        return;
      } catch (error) {
        if (i > 300) throw error;
        await new Promise((r) => setTimeout(r, 200));
      }
    }
  })();
  await Promise.race([up, died]);
  return { rpcUrl, client, relayPid: relay.pid };
}
