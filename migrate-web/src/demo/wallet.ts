/**
 * The demo connector (M1.9, EE2). An EIP-1193 provider installed as window.ethereum, which the page's own injected connector uses
 * unchanged, exactly as the e2e test wallet does (e2e/helpers.ts). The visitor picks an account: a real KAIRO snapshot holder or the owner
 * Safe. Sends go to the local fork as eth_sendTransaction from that address; arc-anvil runs with --auto-impersonate, so no key exists.
 *
 * It refuses to run unless the configured RPC is a loopback address served by anvil: it can never send anything to a real chain.
 * This module lives in src/demo/ and is never part of a production build (vite.config.ts, demoGuard).
 */
import { DEMO_MARKER } from "./marker";

export interface DemoAccount {
  label: string;
  address: string;
}
export interface DemoScenario {
  name: string;
  phase: string;
  url: string;
  note: string;
}

const KEY = "argus-migrate-demo-account";
/** 1,000 USDC of gas (Arc's native USDC has 18 decimals), set only when an account holds less than 1 USDC. */
const FUEL = "0x3635C9ADC5DEA00000";
const ONE_USDC = 10n ** 18n;

export function demoAccounts(env: Record<string, string | undefined>): DemoAccount[] {
  try {
    const list = JSON.parse(env.VITE_DEMO_ACCOUNTS ?? "[]") as DemoAccount[];
    return list.filter((a) => /^0x[0-9a-fA-F]{40}$/.test(a.address));
  } catch {
    return [];
  }
}

export function demoScenarios(env: Record<string, string | undefined>): DemoScenario[] {
  try {
    return JSON.parse(env.VITE_DEMO_SCENARIOS ?? "[]") as DemoScenario[];
  } catch {
    return [];
  }
}

/** The RPC must be loopback: the demo wallet talks to a local fork and nothing else. */
export function loopbackRpc(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === "http:" && (u.hostname === "127.0.0.1" || u.hostname === "localhost") ? url : null;
  } catch {
    return null;
  }
}

export function chosenAccount(accounts: DemoAccount[]): DemoAccount | null {
  let saved: string | null = null;
  try {
    saved = sessionStorage.getItem(KEY);
  } catch {
    // storage blocked: fall back to the first account
  }
  return accounts.find((a) => a.address === saved) ?? accounts[0] ?? null;
}

export function chooseAccount(address: string) {
  try {
    sessionStorage.setItem(KEY, address);
  } catch {
    // storage blocked: the reload keeps the first account
  }
  window.location.reload();
}

export type DemoStatus = { ok: true; account: DemoAccount; rpc: string } | { ok: false; reason: string };

export function installDemoWallet(env: Record<string, string | undefined>): DemoStatus {
  const rpc = loopbackRpc(env.VITE_ARC_RPC_URL);
  if (!rpc) return { ok: false, reason: "The demo wallet refuses this RPC: it isn't a loopback address, so it isn't the local fork. Nothing will be sent." };
  const account = chosenAccount(demoAccounts(env));
  if (!account) return { ok: false, reason: "No demo accounts were configured." };
  let id = 0;
  const call = async (method: string, params: unknown[] = []) => {
    const r = await fetch(rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) });
    const j = await r.json();
    if (j.error) throw Object.assign(new Error(j.error.message), { code: j.error.code, data: j.error.data });
    return j.result;
  };
  // Checked before anything is sent: the node must say it is anvil. A real endpoint never does. A failed check (the fork not up yet) is
  // asked again on the next request instead of sticking (page audit M1.9 round 1, L-6); a "no" sticks.
  let anvilCheck: Promise<boolean> | null = null;
  const isAnvilNow = () => (anvilCheck ??= call("web3_clientVersion").then((v) => typeof v === "string" && /anvil/i.test(v)).catch(() => { anvilCheck = null; return false; }));
  const listeners: Record<string, Array<(x: unknown) => void>> = {};
  const provider = {
    isArgusMigrateDemo: DEMO_MARKER,
    async request({ method, params }: { method: string; params?: unknown[] }) {
      if (!(await isAnvilNow())) throw Object.assign(new Error("The demo wallet only talks to a local anvil fork, and this RPC isn't one. Nothing was sent."), { code: 4100 });
      if (method === "eth_requestAccounts" || method === "eth_accounts") return [account.address];
      if (method === "eth_chainId") return call("eth_chainId");
      if (method === "wallet_switchEthereumChain" || method === "wallet_addEthereumChain") throw Object.assign(new Error("the demo wallet doesn't switch chains"), { code: 4902 });
      if (method === "wallet_requestPermissions" || method === "wallet_getPermissions") return [{ parentCapability: "eth_accounts" }];
      if (method === "eth_sendTransaction") {
        const tx = (params?.[0] ?? {}) as { from?: string };
        if (tx.from && tx.from.toLowerCase() !== account.address.toLowerCase()) throw Object.assign(new Error("the demo wallet only sends from the account you picked"), { code: 4100 });
        const balance = BigInt((await call("eth_getBalance", [account.address, "latest"])) as string);
        if (balance < ONE_USDC) await call("anvil_setBalance", [account.address, FUEL]);
        return call("eth_sendTransaction", [{ ...tx, from: account.address }]);
      }
      return call(method, params ?? []);
    },
    on(e: string, f: (x: unknown) => void) {
      (listeners[e] ??= []).push(f);
    },
    removeListener(e: string, f: (x: unknown) => void) {
      listeners[e] = (listeners[e] ?? []).filter((g) => g !== f);
    },
  };
  (window as unknown as { ethereum: unknown }).ethereum = provider;
  return { ok: true, account, rpc };
}
