import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Locator, type Page } from "@playwright/test";
import { SOCIAL } from "../src/ui/site";

const here = dirname(fileURLToPath(import.meta.url));
/** Where shot() writes. MIGRATE_WEB_SHOTS_DIR sends a run's screenshots elsewhere, so a check run leaves docs/migrate/ui untouched (M1.10). */
export const SHOTS = process.env.MIGRATE_WEB_SHOTS_DIR ? resolve(process.env.MIGRATE_WEB_SHOTS_DIR) : resolve(here, "../../docs/migrate/ui");

export interface ScenarioState {
  name: string;
  migration: string;
  deployTx: string;
  snapshot: string | null;
  phase: string;
  holders: Record<string, string>;
  /** HH3: the published checkpoint files, by root index. */
  checkpoints: string[];
  /** HH2: the page's VITE_FEE_BPS. */
  feeBps: number;
  /** The USDC the Safe's sale brought in (its balance after less before), raw, or null. */
  saleProceeds: string | null;
}
export interface State {
  rpcUrl: string;
  forkBlock: string;
  holders: Record<"H1" | "H2" | "H3" | "H4", string>;
  stranger: string;
  scenarios: ScenarioState[];
}

export const state = (): State => JSON.parse(readFileSync(join(here, ".state/state.json"), "utf8"));
export const servers = (): Record<string, string> => JSON.parse(readFileSync(join(here, ".state/servers.json"), "utf8")).servers;
export const scenario = (name: string) => state().scenarios.find((s) => s.name === name)!;

/**
 * The test wallet: an EIP-1193 provider injected as window.ethereum, which wagmi's injected connector uses unchanged. Accounts and
 * chain id are the test's; everything else, eth_sendTransaction included, goes to the local fork, which runs with
 * --auto-impersonate, so a send from a real holder's address needs no key. No key exists anywhere.
 */
export async function useTestWallet(page: Page, a: { account: string; chainId?: number; clockSkewSeconds?: number }) {
  const s = state();
  // R10-04: the page's clock follows the fork's, which the scenarios warp days ahead. Date.now is offset to the fork's head (plus any
  // skew a test asks for), so the 60 s freshness check judges the fork, not the gap to real time.
  const headRes = await fetch(s.rpcUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_getBlockByNumber", params: ["latest", false] }) });
  const headTs = Number(BigInt((await headRes.json()).result.timestamp));
  const offsetMs = headTs * 1000 - Date.now() + (a.clockSkewSeconds ?? 0) * 1000;
  await page.addInitScript((off: number) => {
    const real = Date.now.bind(Date);
    Date.now = () => real() + off;
  }, offsetMs);
  await page.addInitScript(
    ({ account, chainId, rpc }) => {
      let id = 0;
      const listeners: Record<string, Array<(x: unknown) => void>> = {};
      const provider = {
        isTestWallet: true,
        async request({ method, params }: { method: string; params?: unknown[] }) {
          if (method === "eth_requestAccounts" || method === "eth_accounts") return [account];
          if (method === "eth_chainId") return `0x${chainId.toString(16)}`;
          if (method === "wallet_switchEthereumChain" || method === "wallet_addEthereumChain") throw Object.assign(new Error("the test wallet doesn't switch chains"), { code: 4902 });
          if (method === "wallet_requestPermissions" || method === "wallet_getPermissions") return [{ parentCapability: "eth_accounts" }];
          const r = await fetch(rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params: params ?? [] }) });
          const j = await r.json();
          if (j.error) throw Object.assign(new Error(j.error.message), { code: j.error.code, data: j.error.data });
          return j.result;
        },
        on(e: string, f: (x: unknown) => void) {
          (listeners[e] ??= []).push(f);
        },
        removeListener(e: string, f: (x: unknown) => void) {
          listeners[e] = (listeners[e] ?? []).filter((g) => g !== f);
        },
      };
      (window as unknown as { ethereum: unknown }).ethereum = provider;
    },
    { account: a.account, chainId: a.chainId ?? 5042, rpc: s.rpcUrl },
  );
}

/** Serves the snapshot file at the page's configured URL. `edit` lets a test tamper with it. */
export async function serveSnapshot(page: Page, text: string | null, checkpoints: readonly string[] = []) {
  await page.route("**/snapshot/proofs.json", (route) => (text === null ? route.fulfill({ status: 404, body: "" }) : route.fulfill({ status: 200, contentType: "application/json", body: text })));
  // HH3: the scenario's checkpoint files, beside proofs.json, by root index.
  await page.route(/\/snapshot\/checkpoint-(\d+)\.json$/, (route) => {
    const i = Number(/checkpoint-(\d+)\.json$/.exec(route.request().url())![1]);
    const body = checkpoints[i];
    return body === undefined ? route.fulfill({ status: 404, body: "" }) : route.fulfill({ status: 200, contentType: "application/json", body });
  });
}

export async function connect(page: Page) {
  await page.getByTestId("connect").click();
  await expect(page.getByTestId("wallet-address")).toBeVisible();
}

/** One migration's page: /m/<address> on that scenario's server. */
export const migrationUrl = (name: string) => `${servers()[name]}/m/${scenario(name).migration}`;
export async function openMigration(page: Page, name: string) {
  await page.goto(migrationUrl(name));
  await expect(page.getByTestId("migration-page")).toBeVisible();
}

/** The wallet card, once it shows the state `id` (the resolver's id, lib/view.ts), or one of several. */
export async function cardIn(page: Page, id: string | RegExp, timeout = 60_000): Promise<Locator> {
  const card = page.getByTestId("card");
  await expect(card).toHaveAttribute("data-state", id, { timeout });
  return card;
}
export const stateOf = async (page: Page) => (await page.getByTestId("card").getAttribute("data-state")) ?? "";
/** The figure's raw value, in the token's base units, exactly as the page would send or was paid. */
export const figureRaw = async (page: Page) => BigInt((await page.getByTestId("figure").getAttribute("data-raw"))!);

/** Opens a closed section (Details, Burn what's left) if it isn't open yet. */
export async function openSection(page: Page, testid: string) {
  const section = page.getByTestId(testid);
  await expect(section).toBeVisible();
  if ((await section.getAttribute("data-open")) !== "true") await section.locator(".fold-head").click();
  await expect(section).toHaveAttribute("data-open", "true");
}

/**
 * A full-page screenshot, after checking that no RPC address is anywhere in the page, and no address off this machine either. The one
 * allowance is the footer's two social links, exactly as src/ui/site.ts spells them: the site's own, opened only by a click.
 */
export async function shot(page: Page, name: string) {
  const html = await page.content();
  expect(html).not.toContain(state().rpcUrl);
  const own = html.split(`href="${SOCIAL.x}"`).join("").split(`href="${SOCIAL.telegram}"`).join("");
  expect(own).not.toMatch(/https?:\/\/(?!127\.0\.0\.1)/);
  await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: true });
}
