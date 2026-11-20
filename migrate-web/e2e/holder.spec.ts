import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { createPublicClient, encodeFunctionData, http, parseAbi, type Address, type Hex, type PublicClient } from "viem";
import { execThroughSafe } from "../../tools/migrate-checks/src/fork-sim.js";
import { plainCall } from "../../tools/migrate-checks/src/safe-tx.js";
import { connect, scenario, servers, serveSnapshot, shot, state, useTestWallet } from "./helpers";

const TOOLS = resolve(import.meta.dirname, "../../tools/migrate-checks");

test("Open: the snapshot holder sees their balance and deposits with an exact approval", async ({ page }) => {
  const sc = scenario("open");
  const who = sc.holders.depositor;
  await useTestWallet(page, { account: who });
  await serveSnapshot(page, sc.snapshot, sc.checkpoints);
  await page.goto(servers().open);
  await connect(page);
  await expect(page.getByTestId("phase")).toHaveText("Open");
  await expect(page.getByTestId("snapshot-balance")).toBeVisible();
  await expect(page.getByTestId("w9")).toHaveText("You can deposit up to your snapshot balance.");
  await expect(page.getByTestId("aa4")).toContainText("Late claims pay");
  await shot(page, "01-holder-open-before-deposit");
  await page.getByTestId("deposit-amount").fill("1000");
  await page.getByTestId("deposit").click();
  await expect(page.getByTestId("deposit-message")).toHaveText("Deposited.", { timeout: 120_000 });
  await expect(page.getByTestId("deposited")).toContainText("1,000 ", { timeout: 60_000 });
  await shot(page, "02-holder-open-after-deposit");
});

test("Open: a wallet that isn't in the snapshot is shown as not eligible", async ({ page }) => {
  const sc = scenario("open");
  await useTestWallet(page, { account: state().stranger });
  await serveSnapshot(page, sc.snapshot, sc.checkpoints);
  await page.goto(servers().open);
  await connect(page);
  await expect(page.getByTestId("not-eligible")).toBeVisible();
  await expect(page.getByTestId("deposit")).toHaveCount(0);
  await shot(page, "03-holder-not-eligible");
});

test("Open: a tampered proofs.json is refused, and no deposit is offered", async ({ page }) => {
  const sc = scenario("open");
  const who = sc.holders.depositor;
  const o = JSON.parse(sc.snapshot!);
  const h = o.holders.find((x: { address: string }) => x.address === who);
  h.balance = (BigInt(h.balance) * 1000n).toString();
  await useTestWallet(page, { account: who });
  await serveSnapshot(page, JSON.stringify(o));
  await page.goto(servers().open);
  await connect(page);
  await expect(page.getByTestId("snapshot-refused")).toContainText(/don't verify against the migration's on-chain root|don't rebuild the migration's on-chain root/);
  await expect(page.getByTestId("deposit")).toHaveCount(0);
  await shot(page, "04-holder-tampered-snapshot-refused");
});

test("Open: a wallet on the wrong chain is refused", async ({ page }) => {
  const sc = scenario("open");
  await useTestWallet(page, { account: sc.holders.depositor, chainId: 1 });
  await serveSnapshot(page, sc.snapshot, sc.checkpoints);
  await page.goto(servers().open);
  await expect(page.getByTestId("phase")).toHaveText("Open");
  // wagmi may refuse the connection outright (chain 1 isn't configured) or connect on chain 1: either way the page must refuse.
  await page.getByTestId("connect").click();
  await expect(page.getByTestId("wrong-chain")).toContainText("chain 1");
  await expect(page.getByTestId("deposit")).toHaveCount(0);
  await shot(page, "05-holder-wrong-chain");
});

test("A migration that isn't owned by the pinned Safe is refused before anything is offered", async ({ page }) => {
  const sc = scenario("wrong-owner");
  await useTestWallet(page, { account: sc.holders.depositor });
  await serveSnapshot(page, sc.snapshot, sc.checkpoints);
  await page.goto(servers()["wrong-owner"]);
  // Its initial owner was never the pinned Safe: refused outright (page audit round 4, L-2), not an owner-change warning.
  await expect(page.getByTestId("migration-refused")).toContainText("SAFE_NOT_PINNED");
  await expect(page.getByTestId("owner-warning")).toHaveCount(0);
  await expect(page.getByTestId("connect")).toBeVisible();
  await expect(page.getByTestId("deposit")).toHaveCount(0);
  await shot(page, "06-holder-wrong-migration-refused");
});

test("Cancelled: the depositor takes a refund", async ({ page }) => {
  const sc = scenario("cancelled");
  await useTestWallet(page, { account: sc.holders.depositor });
  await serveSnapshot(page, sc.snapshot, sc.checkpoints);
  await page.goto(servers().cancelled);
  await connect(page);
  await expect(page.getByTestId("phase")).toHaveText("Cancelled");
  await shot(page, "07-holder-cancelled-before-refund");
  await page.getByTestId("refund").click();
  // On success the panel re-reads the chain and shows the refunded state in place of the button.
  await expect(page.getByTestId("refunded")).toBeVisible({ timeout: 120_000 });
  await expect(page.getByTestId("refund")).toHaveCount(0);
  await shot(page, "08-holder-cancelled-refunded");
});

test("Claiming: with the snapshot file unreachable, the depositor is still offered the claim (page audit round 2, M-1)", async ({ page }) => {
  const sc = scenario("claiming");
  await useTestWallet(page, { account: sc.holders.depositor });
  await page.route("**/snapshot/**", (route) => route.abort());
  await page.goto(servers().claiming);
  await connect(page);
  await expect(page.getByTestId("phase")).toHaveText("Claiming");
  await expect(page.getByTestId("snapshot-error")).toBeVisible();
  await expect(page.getByTestId("claim")).toBeVisible();
  await expect(page.getByTestId("late-send")).toHaveCount(0);
  await shot(page, "14-holder-claim-without-snapshot");
});

test("Claiming: a pending owner set through the Safe shows a warning, keeps the claim, and offers no late claim (page audit round 3, M-1)", async ({ page }) => {
  const sc = scenario("claiming");
  const client = createPublicClient({ transport: http(state().rpcUrl) }) as PublicClient;
  const raw = (method: string, params: unknown[]) => client.request({ method: method as never, params: params as never }) as Promise<unknown>;
  const SAFE = "0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB" as Address;
  const transfer = (to: Address) => execThroughSafe(raw as never, client, SAFE, plainCall(sc.migration as Address, encodeFunctionData({ abi: parseAbi(["function transferOwnership(address)"]), functionName: "transferOwnership", args: [to] }), 0));
  expect((await transfer(state().stranger as Address)).receipt.status).toBe("success");
  try {
    await useTestWallet(page, { account: sc.holders.depositor });
    await serveSnapshot(page, sc.snapshot, sc.checkpoints);
    await page.goto(servers().claiming);
    await connect(page);
    await expect(page.getByTestId("owner-warning")).toContainText("PENDING_OWNER");
    await expect(page.getByTestId("claim")).toBeVisible();
    await expect(page.getByTestId("late-send")).toHaveCount(0);
    await expect(page.getByTestId("late-amount")).toHaveCount(0);
    await shot(page, "15-holder-owner-warning-claim-kept");
  } finally {
    expect((await transfer("0x0000000000000000000000000000000000000000")).receipt.status).toBe("success");
  }
});

test("Claiming: the depositor claims, and the burn warning shows", async ({ page }) => {
  const sc = scenario("claiming");
  await useTestWallet(page, { account: sc.holders.depositor });
  await serveSnapshot(page, sc.snapshot, sc.checkpoints);
  await page.goto(servers().claiming);
  await connect(page);
  await expect(page.getByTestId("phase")).toHaveText("Claiming");
  await expect(page.getByTestId("burn-warning")).toBeVisible();
  await shot(page, "09-holder-claiming-before-claim");
  await page.getByTestId("claim").click();
  await expect(page.getByTestId("claimed")).toBeVisible({ timeout: 120_000 });
  await expect(page.getByTestId("new-balance")).not.toHaveText(/^0 /);
  await shot(page, "10-holder-claimed");
});

/** Parity: the page's quote equals `late-quote`'s output to the raw unit, at the same block, at three sizes. */
test("Claiming: late quote parity with late-quote at 3 sizes, then a late claim with minOut", async ({ page }) => {
  const sc = scenario("claiming");
  const who = sc.holders.late;
  await useTestWallet(page, { account: who });
  await serveSnapshot(page, sc.snapshot, sc.checkpoints);
  await page.goto(servers().claiming);
  await connect(page);
  await expect(page.getByTestId("late-claim")).toBeVisible();
  const snap = JSON.parse(sc.snapshot!).holders.find((h: { address: string }) => h.address === who);
  const whole = BigInt(snap.balance) / 10n ** 18n;
  const sizes = [whole / 100n, whole / 10n, whole / 3n].map((n) => (n === 0n ? 1n : n));
  const tmp = mkdtempSync(join(tmpdir(), "parity-"));
  const results: string[] = [];
  for (const [i, size] of sizes.entries()) {
    await page.getByTestId("late-amount").fill(size.toString());
    await page.getByTestId("late-quote").click();
    await expect(page.getByTestId("late-quote-result")).toBeVisible();
    const block = await page.getByTestId("late-quote-block").innerText();
    const pageNums = { payout: await page.getByTestId("late-payout").getAttribute("data-raw"), minUsdcOut: await page.getByTestId("late-min-usdc").getAttribute("data-raw"), minNewOut: await page.getByTestId("late-min-new").getAttribute("data-raw") };
    const out = join(tmp, `q${i}.json`);
    const cli = spawnSync(process.execPath, ["--import", "tsx", "src/late-quote.ts", "--migration", sc.migration, "--amount", (size * 10n ** 18n).toString(), "--block", block, "--slippage-bps", "100", "--json", out], { cwd: TOOLS, env: { ...process.env, ARC_RPC_URL: state().rpcUrl }, encoding: "utf8" });
    expect(cli.status, cli.stderr + cli.stdout).toBe(0);
    const j = JSON.parse(readFileSync(out, "utf8"));
    expect(j.block).toBe(block);
    expect(pageNums).toEqual({ payout: j.payout, minUsdcOut: j.minUsdcOut, minNewOut: j.minNewOut });
    results.push(`size ${size} KAIRO at block ${block}: payout ${j.payout}, minUsdcOut ${j.minUsdcOut}, minNewOut ${j.minNewOut} (page = CLI)`);
  }
  console.log(`PARITY\n${results.join("\n")}`);
  await shot(page, "11-holder-late-quote");
  // The late claim itself, at the middle size, with the minimums the page computed.
  await page.getByTestId("late-amount").fill(sizes[1].toString());
  await page.getByTestId("late-quote").click();
  const minNew = BigInt((await page.getByTestId("late-min-new").getAttribute("data-raw"))!);
  await page.getByTestId("late-send").click();
  await expect(page.getByTestId("late-message")).toHaveText("Late claim done.", { timeout: 180_000 });
  await expect(page.getByTestId("new-balance")).not.toHaveText(/^0 /);
  expect(minNew).toBeGreaterThan(0n);
  await shot(page, "12-holder-late-claimed");
});

test("Burned: the holder view says the migration is over", async ({ page }) => {
  const sc = scenario("burned");
  await useTestWallet(page, { account: sc.holders.depositor });
  await serveSnapshot(page, sc.snapshot, sc.checkpoints);
  await page.goto(servers().burned);
  await connect(page);
  await expect(page.getByTestId("phase")).toHaveText("Burned");
  await shot(page, "13-holder-burned");
});

test("Claiming, before burnAt: Burn what's left is refused with a sentence, and no burn is offered (M1.9)", async ({ page }) => {
  const sc = scenario("claiming");
  await useTestWallet(page, { account: state().stranger });
  await serveSnapshot(page, sc.snapshot, sc.checkpoints);
  await page.goto(servers().claiming);
  await connect(page);
  await expect(page.getByTestId("phase")).toHaveText("Claiming");
  await expect(page.getByTestId("burn-all-early")).toContainText("Nothing can be burned yet: the claim window is open until");
  await expect(page.getByTestId("burn-all-early")).not.toContainText("Nothing was sent.");
  await expect(page.getByTestId("burn-all-send")).toHaveCount(0);
  await shot(page, "16-holder-burn-refused-before-burnAt");
});

test("Past burnAt: a wallet that isn't in the snapshot burns what's left with burnAll (M1.9)", async ({ page }) => {
  const sc = scenario("expired");
  const client = createPublicClient({ transport: http(state().rpcUrl) }) as PublicClient;
  const DEAD = "0x000000000000000000000000000000000000dEaD" as Address;
  const M = parseAbi(["function oldToken() view returns (address)", "function newToken() view returns (address)", "function phase() view returns (uint8)"]);
  const E = parseAbi(["function balanceOf(address) view returns (uint256)"]);
  const [oldT, newT] = await Promise.all([client.readContract({ address: sc.migration as Address, abi: M, functionName: "oldToken" }), client.readContract({ address: sc.migration as Address, abi: M, functionName: "newToken" })]);
  const held = await client.readContract({ address: newT, abi: E, functionName: "balanceOf", args: [sc.migration as Address] });
  const deadBefore = await client.readContract({ address: newT, abi: E, functionName: "balanceOf", args: [DEAD] });
  expect(held).toBeGreaterThan(0n);
  await useTestWallet(page, { account: state().stranger });
  await serveSnapshot(page, sc.snapshot, sc.checkpoints);
  await page.goto(servers().expired);
  await connect(page);
  await expect(page.getByTestId("phase")).toHaveText("Claiming");
  await expect(page.getByTestId("burn-passed")).toBeVisible();
  await expect(page.getByTestId("not-eligible")).toBeVisible();
  await expect(page.getByTestId("burn-all-send")).toBeVisible();
  // Page audit M1.9 round 1, L-3: the button waits for a deliberate tick.
  await expect(page.getByTestId("burn-all-send")).toBeDisabled();
  await page.getByTestId("burn-all-confirm").check();
  await shot(page, "17-holder-past-burnAt-burn-offered");
  await page.getByTestId("burn-all-send").click();
  await expect(page.getByTestId("phase")).toHaveText("Burned", { timeout: 120_000 });
  await expect(page.getByTestId("burn-all-send")).toHaveCount(0);
  // Everything the migration held went to the burn address, and nothing to the sender.
  expect(await client.readContract({ address: sc.migration as Address, abi: M, functionName: "phase" })).toBe(4);
  expect(await client.readContract({ address: newT, abi: E, functionName: "balanceOf", args: [sc.migration as Address] })).toBe(0n);
  expect(await client.readContract({ address: oldT, abi: E, functionName: "balanceOf", args: [sc.migration as Address] })).toBe(0n);
  expect((await client.readContract({ address: newT, abi: E, functionName: "balanceOf", args: [DEAD] })) - deadBefore).toBe(held);
  expect(await client.readContract({ address: newT, abi: E, functionName: "balanceOf", args: [state().stranger as Address] })).toBe(0n);
  await shot(page, "18-holder-burned-by-page");
});

/**
 * R9-18: the page's RPC load, counted on the wire. Every JSON-RPC call the page sends to the configured RPC is counted (a batched
 * HTTP body counts each call in it), over 120 s of an idle Claiming page with a depositor connected: 8 ticks of 15 s.
 */
test("RPC load: JSON-RPC calls per 15 s tick on an idle page, counted on the wire (R9-18)", async ({ page }) => {
  const sc = scenario("claiming");
  const rpc = state().rpcUrl.replace(/\/+$/, "");
  const seen = { requests: 0, calls: 0, methods: {} as Record<string, number> };
  await page.route(
    (u) => u.href.replace(/\/+$/, "").startsWith(rpc),
    async (route) => {
      const body = route.request().postDataJSON() as { method: string } | Array<{ method: string }> | null;
      const list = body === null ? [] : Array.isArray(body) ? body : [body];
      seen.requests++;
      seen.calls += list.length;
      for (const c of list) seen.methods[c.method] = (seen.methods[c.method] ?? 0) + 1;
      await route.continue();
    },
  );
  await useTestWallet(page, { account: sc.holders.depositor });
  await serveSnapshot(page, sc.snapshot, sc.checkpoints);
  await page.goto(servers().claiming);
  await connect(page);
  await expect(page.getByTestId("new-balance")).toBeVisible();
  // R9-18: the page reads through Multicall3; it has code on the Arc fork (the live chain's state at the fork block).
  const forkClient = createPublicClient({ transport: http(state().rpcUrl) }) as PublicClient;
  const mc3 = await forkClient.getCode({ address: "0xcA11bde05977b3631167028862bE2a173976CA11" });
  console.log(`MULTICALL3 on the Arc fork: ${mc3 ? (mc3.length - 2) / 2 : 0} bytes of code`);
  expect((mc3?.length ?? 0) > 2).toBe(true);
  await page.waitForTimeout(5_000);
  seen.requests = 0;
  seen.calls = 0;
  seen.methods = {};
  const TICKS = 8;
  await page.waitForTimeout(TICKS * 15_000);
  const perTick = seen.calls / TICKS;
  console.log(`RPC_LOAD over ${TICKS} ticks: ${seen.calls} JSON-RPC calls in ${seen.requests} HTTP requests, ${perTick.toFixed(1)} calls per tick; by method ${JSON.stringify(seen.methods)}`);
  expect(perTick).toBeLessThanOrEqual(12);
});

/**
 * R9-16: the read-only panel for a contract holder. The visitor types a snapshot holder's address; the panel shows its leaf, proof and the
 * exact approve and deposit calls; the test then submits exactly those two calls from that address on the fork, and the migration credits
 * it. The page itself sends nothing: no wallet is connected.
 */
test("Open: the contract-holder panel's approve and deposit calldata, submitted as shown, deposits (R9-16)", async ({ page }) => {
  const sc = scenario("open");
  const holder = state().holders.H2 as Address;
  const client = createPublicClient({ transport: http(state().rpcUrl) }) as PublicClient;
  const raw = (method: string, params: unknown[]) => client.request({ method: method as never, params: params as never }) as Promise<unknown>;
  const M = parseAbi(["function deposited(address) view returns (uint256)"]);
  const before = await client.readContract({ address: sc.migration as Address, abi: M, functionName: "deposited", args: [holder] });
  await serveSnapshot(page, sc.snapshot, sc.checkpoints);
  await page.goto(servers().open);
  await expect(page.getByTestId("phase")).toHaveText("Open");
  await expect(page.getByTestId("contract-holders")).toContainText("Do not move");
  await page.getByTestId("contract-holder-address").fill(holder.toLowerCase());
  await page.getByTestId("contract-holder-show").click();
  await expect(page.getByTestId("contract-holder-kind")).toContainText("key-held");
  await expect(page.getByTestId("contract-holder-leaf")).toHaveText(/^0x[0-9a-f]{64}$/);
  await page.getByTestId("contract-holder-amount").fill("1000");
  const to1 = (await page.getByTestId("ch-approve-to").innerText()) as Address;
  const data1 = (await page.getByTestId("ch-approve-data").innerText()) as Hex;
  const to2 = (await page.getByTestId("ch-deposit-to").innerText()) as Address;
  const data2 = (await page.getByTestId("ch-deposit-data").innerText()) as Hex;
  expect(await page.getByTestId("ch-approve-value").innerText()).toBe("0");
  expect(await page.getByTestId("ch-deposit-value").innerText()).toBe("0");
  expect(to2).toBe(sc.migration);
  await raw("anvil_setBalance", [holder, "0x56BC75E2D63100000"]);
  for (const [to, data] of [[to1, data1], [to2, data2]] as const) {
    const hash = (await raw("eth_sendTransaction", [{ from: holder, to, data, value: "0x0" }])) as Hex;
    expect((await client.waitForTransactionReceipt({ hash })).status).toBe("success");
  }
  const after = await client.readContract({ address: sc.migration as Address, abi: M, functionName: "deposited", args: [holder] });
  expect(after - before).toBe(1000n * 10n ** 18n);
});

test("HH2: built with the default fee (0) the warnings say exactly that no migration fee is taken; the paid page, built with 250, says 2.5%", async ({ page }) => {
  const zero = scenario("withdrawn");
  expect(zero.feeBps).toBe(0);
  await useTestWallet(page, { account: zero.holders.depositor });
  await serveSnapshot(page, zero.snapshot, zero.checkpoints);
  await page.goto(servers().withdrawn);
  await connect(page);
  await expect(page.getByTestId("phase")).toHaveText("Withdrawn");
  await expect(page.getByTestId("fee")).toHaveText("No migration fee is taken from the USDC the sale recovers.");
  await expect(page.getByTestId("usdc-flow")).toContainText("Depositors' USDC still pays the new token's 1% buy tax");
  await expect(page.getByTestId("warnings")).not.toContainText("2.5%");
  await expect(page.getByTestId("warnings")).not.toContainText("Argus takes no fee");
  await expect(page.getByTestId("keep-kairo-warning")).toHaveText("Keep your KAIRO in your snapshot wallet until the migration sale. Moving or selling it before then lowers what you can late-claim.");
  const paid = scenario("withdrawn-paid");
  expect(paid.feeBps).toBe(250);
  await serveSnapshot(page, paid.snapshot, paid.checkpoints);
  await page.goto(servers()["withdrawn-paid"]);
  await expect(page.getByTestId("fee")).toHaveText("A 2.5% migration fee (250 bps) is taken from the USDC the sale recovers, before the launch.");
  await expect(page.getByTestId("usdc-flow")).toContainText("Besides the 2.5% migration fee, depositors' USDC also pays");
  await shot(page, "19-holder-withdrawn-fee-250");
});

test("HH3: before any balance check is uploaded, the late claim says it opens after the team publishes it, and offers nothing", async ({ page }) => {
  const sc = scenario("claiming-noroot");
  await useTestWallet(page, { account: sc.holders.late });
  await serveSnapshot(page, sc.snapshot, sc.checkpoints);
  await page.goto(servers()["claiming-noroot"]);
  await connect(page);
  await expect(page.getByTestId("phase")).toHaveText("Claiming");
  await expect(page.getByTestId("late-no-checkpoint")).toHaveText("Late claims open after the team publishes the pre-sale balance check.");
  await expect(page.getByTestId("late-amount")).toHaveCount(0);
  await expect(page.getByTestId("late-send")).toHaveCount(0);
  await shot(page, "27-holder-late-before-checkpoint");
});

test("HH3: a holder who moved KAIRO away before the sale and got it back is capped at what it still held; the honest holder isn't", async ({ page, browser }) => {
  const sc = scenario("claiming");
  const capped = sc.holders.capped;
  const cp = JSON.parse(sc.checkpoints[0]) as { accounts: Array<{ address: string; amount: string }> };
  const kept = BigInt(cp.accounts.find((x) => x.address === capped)!.amount);
  const snapBalance = BigInt(JSON.parse(sc.snapshot!).holders.find((h: { address: string }) => h.address === capped).balance);
  // H4 moved three quarters of its snapshot balance away; it had also deposited a twentieth in the "expired" scenario's migration,
  // so it kept a fifth. Either way the checkpoint is below the snapshot and above 0.
  expect(kept > 0n && kept <= snapBalance / 4n).toBe(true);
  await useTestWallet(page, { account: capped });
  await serveSnapshot(page, sc.snapshot, sc.checkpoints);
  await page.goto(servers().claiming);
  await connect(page);
  await expect(page.getByTestId("late-limit")).toHaveAttribute("data-raw", kept.toString());
  await expect(page.getByTestId("late-limit")).toContainText("can't use KAIRO bought back after the sale");
  // It holds its whole snapshot balance again, but the field's maximum is the limit: one whole KAIRO past it can't be quoted.
  const over = (kept / 10n ** 18n + 1n).toString();
  await page.getByTestId("late-amount").fill(over);
  await expect(page.getByTestId("late-quote")).toBeDisabled();
  await shot(page, "28-holder-late-capped");
  // The honest late claimer held through the sale: its limit is its snapshot balance.
  const honest = sc.holders.late;
  const honestSnap = BigInt(JSON.parse(sc.snapshot!).holders.find((h: { address: string }) => h.address === honest).balance);
  const page2 = await browser.newPage(); // a fresh context: the first page's connection must not carry over
  await useTestWallet(page2, { account: honest });
  await serveSnapshot(page2, sc.snapshot, sc.checkpoints);
  await page2.goto(servers().claiming);
  await connect(page2);
  await expect(page2.getByTestId("late-limit")).toHaveAttribute("data-raw", honestSnap.toString());
  await expect(page2.getByTestId("late-limit")).toContainText("your snapshot balance");
  await page2.close();
});

test("HH3: a tampered checkpoint file is refused, and nothing is offered", async ({ page }) => {
  const sc = scenario("claiming");
  const t = JSON.parse(sc.checkpoints[0]);
  const capped = t.accounts.find((x: { address: string }) => x.address === sc.holders.capped);
  capped.amount = JSON.parse(sc.snapshot!).holders.find((h: { address: string }) => h.address === sc.holders.capped).balance;
  await useTestWallet(page, { account: sc.holders.capped });
  await serveSnapshot(page, sc.snapshot, [JSON.stringify(t)]);
  await page.goto(servers().claiming);
  await connect(page);
  await expect(page.getByTestId("late-checkpoint-refused")).toBeVisible();
  await expect(page.getByTestId("late-amount")).toHaveCount(0);
});

test("R10-04: a head more than 60 s off this device's clock, either way, shows no quote and names both causes", async ({ page, browser }) => {
  const sc = scenario("claiming");
  // This device's clock, 10 minutes ahead of the fork's head.
  await useTestWallet(page, { account: sc.holders.late, clockSkewSeconds: 600 });
  await serveSnapshot(page, sc.snapshot, sc.checkpoints);
  await page.goto(servers().claiming);
  await connect(page);
  await page.getByTestId("late-amount").fill("1");
  await page.getByTestId("late-quote").click();
  await expect(page.getByTestId("late-quote-error")).toContainText("Either the chain's RPC is behind or this device's clock is wrong");
  await expect(page.getByTestId("late-quote-result")).toHaveCount(0);
  // And 10 minutes behind it: the head "from the future" is refused the same way.
  const page2 = await browser.newPage(); // a fresh context: the first page's connection must not carry over
  await useTestWallet(page2, { account: sc.holders.late, clockSkewSeconds: -600 });
  await serveSnapshot(page2, sc.snapshot, sc.checkpoints);
  await page2.goto(servers().claiming);
  await connect(page2);
  await page2.getByTestId("late-amount").fill("1");
  await page2.getByTestId("late-quote").click();
  await expect(page2.getByTestId("late-quote-error")).toContainText("ahead of this device's clock");
  await page2.close();
});
