import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { createPublicClient, encodeFunctionData, http, parseAbi, type Address, type PublicClient } from "viem";
import { execThroughSafe } from "../../tools/migrate-checks/src/fork-sim.js";
import { plainCall } from "../../tools/migrate-checks/src/safe-tx.js";
import { connect, scenario, servers, serveSnapshot, shot, state, useTestWallet } from "./helpers";

const TOOLS = resolve(import.meta.dirname, "../../tools/migrate-checks");

test("Open: the snapshot holder sees their balance and deposits with an exact approval", async ({ page }) => {
  const sc = scenario("open");
  const who = sc.holders.depositor;
  await useTestWallet(page, { account: who });
  await serveSnapshot(page, sc.snapshot);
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
  await serveSnapshot(page, sc.snapshot);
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
  await serveSnapshot(page, sc.snapshot);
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
  await serveSnapshot(page, sc.snapshot);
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
  await serveSnapshot(page, sc.snapshot);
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
    await serveSnapshot(page, sc.snapshot);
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
  await serveSnapshot(page, sc.snapshot);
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
  await serveSnapshot(page, sc.snapshot);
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
  await serveSnapshot(page, sc.snapshot);
  await page.goto(servers().burned);
  await connect(page);
  await expect(page.getByTestId("phase")).toHaveText("Burned");
  await shot(page, "13-holder-burned");
});

test("Claiming, before burnAt: Burn what's left is refused with a sentence, and no burn is offered (M1.9)", async ({ page }) => {
  const sc = scenario("claiming");
  await useTestWallet(page, { account: state().stranger });
  await serveSnapshot(page, sc.snapshot);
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
  await serveSnapshot(page, sc.snapshot);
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
