/**
 * SOAK HARNESS ONLY. The one gate between this harness and KEEPER_SEND=1.
 *
 * The soak runs the keeper with KEEPER_SEND=1. That is allowed ONLY against a local anvil the harness
 * started itself, reached at a loopback / container-local address. This module refuses, before any
 * keeper process exists, if any of that is not true:
 *   1. every RPC URL (keeper read, keeper send, the harness's own upstream) is http(s) to a loopback
 *      host: 127.0.0.0/8, ::1 or `localhost`. Container-local means loopback inside the container's
 *      network namespace, so the same rule covers the Docker runtime;
 *   2. the upstream answers eth_chainId = 31337 (anvil's dev chain) and web3_clientVersion `anvil/…`,
 *      and the chain id is not Arc mainnet (5042) or any id in KNOWN_LIVE;
 *   3. anvil_nodeInfo reports no fork URL (a forked anvil would replay a live chain's state);
 *   4. the parent environment carries no KEEPER_RPC_URLS / KEEPER_RPC_SEND_URLS pointing elsewhere;
 *   5. the signing addresses are anvil's well-known dev accounts and nothing else.
 * There is no override flag.
 */
import { isIP } from "node:net";

export const ANVIL_CHAIN_ID = 31337;
/** Chains the soak must never sign for: Arc mainnet, Arc testnet, Ethereum, Base, Robinhood. */
export const KNOWN_LIVE = new Set([5042, 5042002, 1, 8453, 4663, 46630, 84532, 11155111]);
/** anvil's default mnemonic, accounts 0..9 ("test test … junk"). Public test keys, never funded anywhere real. */
export const ANVIL_KEYS = [
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
  "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",
  "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a",
  "0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba",
  "0x92db14e403b83dfe3df233f83dfa3a0d7096f21ca9b0d6d6b8d88b2b4ec1564e",
  "0x4bbbf85ce3377467afe5d46f804f221813b2bb87f24d81f60f1fcdbf7cbf4356",
  "0xdbda1821b80551c9d65939329250298aa3472ba22feea921c0cf5d620ea67b97",
  "0x2a871d0798f97d79848a013d4936a73bf4cc922c825d33c1cf7073dff6d409c6",
] as const;
export const ANVIL_ADDRESSES = [
  "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266", "0x70997970c51812dc3a010c7d01b50e0d17dc79c8",
  "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc", "0x90f79bf6eb2c4f870365e785982e1f101e93b906",
  "0x15d34aaf54267db7d7c367839aaf71a00a2c6a65", "0x9965507d1a55bcc2695c58ba16fb37d819b0a4dc",
  "0x976ea74026e726554db657fa54763abd0c3a0aa9", "0x14dc79964da2c08b23698b3d3cc7ca32193d9955",
  "0x23618e81e3f5cdf7f54c3d65f7fbc0abf5b21e8f", "0xa0ee7a142d267c1f36714e4a8f75612f20a79720",
] as const;

export class GuardError extends Error {
  override name = "GuardError";
}

export function loopbackHost(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, "").toLowerCase();
  if (h === "localhost") return true;
  if (isIP(h) === 4) return h.split(".")[0] === "127";
  if (isIP(h) === 6) return h === "::1" || h === "0:0:0:0:0:0:0:1";
  return false;
}

/** Throws unless `url` is http(s) to a loopback host. */
export function assertLoopbackUrl(url: string, what: string): void {
  let u: URL;
  try { u = new URL(url); } catch { throw new GuardError(`${what}: not a URL`); }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new GuardError(`${what}: ${u.protocol} is not http(s)`);
  if (!loopbackHost(u.hostname)) throw new GuardError(`${what}: host ${u.hostname} is not loopback or container-local; KEEPER_SEND=1 is allowed only against the harness's own local anvil`);
  if (u.username || u.password) throw new GuardError(`${what}: credentials in an RPC URL are refused`);
}

/** Every KEEPER_* RPC variable already in the parent environment must also be loopback. */
export function assertEnvironment(env: NodeJS.ProcessEnv): void {
  for (const key of ["KEEPER_RPC_URLS", "KEEPER_RPC_SEND_URLS"]) {
    for (const url of String(env[key] ?? "").split(/[\s,]+/).filter(Boolean)) assertLoopbackUrl(url, `parent ${key}`);
  }
}

export function assertSigners(addresses: readonly string[]): void {
  for (const a of addresses) if (!(ANVIL_ADDRESSES as readonly string[]).includes(a.toLowerCase())) throw new GuardError(`signer ${a} is not an anvil dev account`);
}

type Rpc = (method: string, params?: unknown[]) => Promise<unknown>;

/** Live checks against the upstream the keeper will reach (directly or through the proxy). */
export async function assertLocalAnvil(url: string, rpc: Rpc): Promise<{ chainId: number; client: string }> {
  assertLoopbackUrl(url, "chain RPC");
  const chainId = Number(BigInt(String(await rpc("eth_chainId"))));
  if (KNOWN_LIVE.has(chainId)) throw new GuardError(`chain id ${chainId} is a live network; refusing`);
  if (chainId !== ANVIL_CHAIN_ID) throw new GuardError(`chain id ${chainId} is not the local anvil (${ANVIL_CHAIN_ID})`);
  const client = String(await rpc("web3_clientVersion"));
  if (!client.toLowerCase().startsWith("anvil/")) throw new GuardError(`client ${client} is not anvil`);
  const info = await rpc("anvil_nodeInfo") as { forkConfig?: { forkUrl?: string | null } } | null;
  if (info?.forkConfig?.forkUrl) throw new GuardError("anvil is forking a remote chain; refusing");
  return { chainId, client };
}

/** All of the above for one soak configuration. */
export async function assertSoakTarget(input: { upstream: string; keeperUrls: readonly string[]; signers: readonly string[]; env: NodeJS.ProcessEnv; rpc: Rpc }) {
  assertEnvironment(input.env);
  for (const u of input.keeperUrls) assertLoopbackUrl(u, "keeper RPC");
  assertSigners(input.signers);
  return assertLocalAnvil(input.upstream, input.rpc);
}
