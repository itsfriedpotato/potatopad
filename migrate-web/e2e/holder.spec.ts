/**
 * The holder app against the fork: every send goes through the page's own button and is checked on chain. The page has no amount field
 * and one button (design U10, U11, U13), so a test reads the card's state id (data-state, the resolver's id in src/lib/view.ts) and
 * the figure's raw value (data-raw), and compares both with what the chain and the tools say.
 */
import { expect, test, type Page } from "@playwright/test";
import { createPublicClient, encodeFunctionData, http, parseAbi, type Address, type Hex, type PublicClient } from "viem";
import { execThroughSafe } from "../../tools/migrate-checks/src/fork-sim.js";
import { plainCall } from "../../tools/migrate-checks/src/safe-tx.js";
import { quoteLateClaim } from "../../tools/migrate-checks/src/late-quote-lib.js";
import { cardIn, connect, figureRaw, migrationUrl, openMigration, openSection, scenario, servers, serveSnapshot, shot, state, stateOf, useTestWallet, type ScenarioState } from "./helpers";
import { compact1, figure } from "../src/lib/format";
import { E2E_PINNED_TICKER, KAIRO } from "./pins";

const DEAD = "0x000000000000000000000000000000000000dEaD" as Address;
const SAFE_ADDR = "0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB" as Address;
const M = parseAbi([
  "function oldToken() view returns (address)",
  "function newToken() view returns (address)",
  "function rateWad() view returns (uint256)",
  "function phase() view returns (uint8)",
  "function lateReserve() view returns (uint256)",
  "function lateReserveInitial() view returns (uint256)",
  "function deposited(address) view returns (uint256)",
  "function lateDeposited(address) view returns (uint256)",
  "function claimed(address) view returns (bool)",
  "function refunded(address) view returns (bool)",
]);
const E = parseAbi(["function balanceOf(address) view returns (uint256)", "function allowance(address,address) view returns (uint256)"]);
const min = (a: bigint, b: bigint) => (a < b ? a : b);
const fork = () => createPublicClient({ transport: http(state().rpcUrl) }) as PublicClient;
const snapshotBalance = (sc: ScenarioState, who: string) => BigInt((JSON.parse(sc.snapshot!).holders as Array<{ address: string; balance: string }>).find((h) => h.address === who)!.balance);
const checkpointAmount = (sc: ScenarioState, who: string) => BigInt((JSON.parse(sc.checkpoints[0]).accounts as Array<{ address: string; amount: string }>).find((x) => x.address === who)!.amount);

/** One wallet's position, read from the fork. */
async function position(client: PublicClient, sc: ScenarioState, who: Address) {
  const mig = sc.migration as Address;
  const [oldT, newT] = await Promise.all([client.readContract({ address: mig, abi: M, functionName: "oldToken" }), client.readContract({ address: mig, abi: M, functionName: "newToken" })]);
  const [held, deposited, lateDeposited] = await Promise.all([
    client.readContract({ address: oldT, abi: E, functionName: "balanceOf", args: [who] }),
    client.readContract({ address: mig, abi: M, functionName: "deposited", args: [who] }),
    client.readContract({ address: mig, abi: M, functionName: "lateDeposited", args: [who] }),
  ]);
  return { mig, oldT, newT, held, deposited, lateDeposited };
}

/**
 * The page offers nothing to send: no main button that sends, and no field to type an amount into. The card's one field is "Or check
 * any address", shown only while no wallet is connected; it looks an address up and sends nothing.
 */
async function offersNothing(page: Page) {
  await expect(page.locator('[data-testid="action"][data-kind="send"]')).toHaveCount(0);
  await expect(page.getByTestId("card").locator('input:not([data-testid="address-input"])')).toHaveCount(0);
}

test("Start screen: one row per migration, with the wallet's line only once a wallet is connected (A1, A2)", async ({ page }) => {
  const sc = scenario("open");
  await useTestWallet(page, { account: sc.holders.depositor });
  await serveSnapshot(page, sc.snapshot, sc.checkpoints);
  await page.goto(servers().open);
  await expect(page.getByTestId("start")).toBeVisible();
  const row = page.getByTestId("row");
  await expect(row).toHaveCount(1);
  await expect(row.getByTestId("stage-badge")).toHaveText("Deposits open");
  await expect(row.getByTestId("row-share")).toHaveText(/^\d{1,3}\.\d%$/);
  await expect(row.getByTestId("row-button")).toHaveText("Deposit");
  await expect(page.getByTestId("tab-live")).toHaveAttribute("aria-selected", "true");
  // A2: nobody connected, so no personal line.
  await expect(page.getByTestId("row-line")).toHaveCount(0);
  await shot(page, "30-start-live-not-connected");
  // A1: connected, the row says what this wallet can do.
  await connect(page);
  await expect(page.getByTestId("row-line")).toContainText("You can deposit");
  await shot(page, "31-start-live-connected");
  // The row is a link to that migration's page. Nothing on the start screen sends.
  await expect(page.locator('[data-testid="action"]')).toHaveCount(0);
  await row.click();
  await expect(page).toHaveURL(migrationUrl("open"));
  await expect(page.getByTestId("migration-page")).toBeVisible();
});

test("Start screen: a migration with claims open sits under Claim (A3)", async ({ page }) => {
  const sc = scenario("claiming");
  await serveSnapshot(page, sc.snapshot, sc.checkpoints);
  await page.goto(servers().claiming);
  await expect(page.getByTestId("tab-claim")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("row").getByTestId("stage-badge")).toHaveText("Claims open");
  await expect(page.getByTestId("row-button")).toHaveText("Claim");
  await page.getByTestId("tab-live").click();
  await expect(page.getByTestId("row")).toHaveCount(0);
  await expect(page.getByTestId("empty")).toBeVisible();
});

test("Open: any address can be checked without a wallet, and nothing is offered to it but Connect (B1, B2, B3)", async ({ page }) => {
  const sc = scenario("open");
  const who = sc.holders.depositor as Address;
  const client = fork();
  const p = await position(client, sc, who);
  const S = snapshotBalance(sc, who);
  await serveSnapshot(page, sc.snapshot, sc.checkpoints);
  await openMigration(page, "open");
  await cardIn(page, "B1");
  await expect(page.getByTestId("action")).toHaveText("Connect wallet");
  // A bad checksum (one letter in the other case) is refused with a sentence, and nothing is looked up.
  await page.getByTestId("address-input").fill(`0x${who.slice(2).replace(/[a-fA-F]/, (c) => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase()))}`);
  await page.getByTestId("address-check").click();
  await expect(page.getByTestId("address-error")).toBeVisible();
  await cardIn(page, "B1");
  const room = S > p.deposited ? S - p.deposited : 0n;
  const amount = min(p.held, room);
  await page.getByTestId("address-input").fill(who);
  await page.getByTestId("address-check").click();
  if (amount > 0n) {
    await cardIn(page, "B2");
    await expect(page.getByTestId("card-label")).toHaveText("This wallet can deposit");
    expect(await figureRaw(page)).toBe(amount);
    await expect(page.getByTestId("action")).toHaveText("Connect wallet to deposit");
    await expect(page.getByTestId("action")).toHaveAttribute("data-kind", "connect");
  }
  await expect(page.getByTestId("address-input")).toHaveValue(who);
  await offersNothing(page);
  await shot(page, "32-holder-address-checked");
  // An address that held nothing at the snapshot.
  await page.getByTestId("address-input").fill(state().stranger);
  await page.getByTestId("address-check").click();
  await cardIn(page, "B3");
  await expect(page.getByTestId("card-label")).toHaveText("Not in the snapshot");
  await offersNothing(page);
});

test("Open: the snapshot holder sees everything they can deposit and deposits it with an exact approval (B4, B8)", async ({ page }) => {
  const sc = scenario("open");
  const who = sc.holders.depositor as Address;
  const client = fork();
  const before = await position(client, sc, who);
  const S = snapshotBalance(sc, who);
  const amount = min(before.held, S > before.deposited ? S - before.deposited : 0n);
  expect(amount).toBeGreaterThan(0n);
  await useTestWallet(page, { account: who });
  await serveSnapshot(page, sc.snapshot, sc.checkpoints);
  await openMigration(page, "open");
  await connect(page);
  await expect(page.getByTestId("stage-badge")).toHaveText("Deposits open");
  // B4 when the wallet holds its whole snapshot balance, B5 when it holds less, B9 when it has deposited before.
  await cardIn(page, /^B[459]$/);
  await expect(page.getByTestId("card-label")).toHaveText("You can deposit");
  // U10: no amount field. The figure is the smaller of the wallet's balance and its unused snapshot balance.
  expect(await figureRaw(page)).toBe(amount);
  await expect(page.getByTestId("card").locator("input")).toHaveCount(0);
  await expect(page.getByTestId("action")).toHaveText("Deposit all");
  await expect(page.getByTestId("note")).toContainText("Deposits are final.");
  await shot(page, "01-holder-open-before-deposit");
  await page.getByTestId("action").click();
  await cardIn(page, "B8", 180_000);
  await expect(page.getByTestId("card-label")).toHaveText("Deposited");
  expect(await figureRaw(page)).toBe(before.deposited + amount);
  await expect(page.getByTestId("tx-link")).toBeVisible();
  await expect(page.getByTestId("action")).toHaveCount(0);
  // On chain: exactly that amount was deposited, and the approval was for exactly that amount, so none is left.
  const after = await position(client, sc, who);
  expect(after.deposited - before.deposited).toBe(amount);
  expect(before.held - after.held).toBe(amount);
  expect(await client.readContract({ address: before.oldT, abi: E, functionName: "allowance", args: [who, before.mig] })).toBe(0n);
  await shot(page, "02-holder-open-after-deposit");
});

test("Open: a wallet that isn't in the snapshot is told so, and offered nothing (B11)", async ({ page }) => {
  const sc = scenario("open");
  await useTestWallet(page, { account: state().stranger });
  await serveSnapshot(page, sc.snapshot, sc.checkpoints);
  await openMigration(page, "open");
  await connect(page);
  await cardIn(page, "B11");
  await expect(page.getByTestId("card-label")).toHaveText("Not in the snapshot");
  await expect(page.getByTestId("action")).toHaveCount(0);
  await shot(page, "03-holder-not-eligible");
});

test("Open: a tampered proofs.json is refused: the Stop card, the Can't verify badge, and no deposit", async ({ page }) => {
  const sc = scenario("open");
  const who = sc.holders.depositor;
  const o = JSON.parse(sc.snapshot!);
  const h = o.holders.find((x: { address: string }) => x.address === who);
  h.balance = (BigInt(h.balance) * 1000n).toString();
  await useTestWallet(page, { account: who });
  await serveSnapshot(page, JSON.stringify(o));
  await openMigration(page, "open");
  // Said before anyone connects: no invitation to deposit, no Connect button on the card, the badge already red.
  await cardIn(page, "STOP");
  await expect(page.getByTestId("stage-badge")).toHaveText("Can't verify");
  await expect(page.getByTestId("action")).toHaveCount(0);
  await connect(page);
  // The contract itself verified, so this is the Stop card inside the page (B13's words); a wrong contract is the test below.
  await cardIn(page, "STOP");
  await expect(page.getByTestId("card-label")).toHaveText("Stop");
  await expect(page.getByTestId("headline")).toHaveText("This page can't verify the migration contract");
  await expect(page.getByTestId("stage-badge")).toHaveText("Can't verify");
  await expect(page.getByTestId("action")).toHaveCount(0);
  await shot(page, "04-holder-tampered-snapshot-refused");
});

test("Open: a wallet on the wrong chain is asked to switch, and nothing is sent (B12)", async ({ page }) => {
  const sc = scenario("open");
  await useTestWallet(page, { account: sc.holders.depositor, chainId: 1 });
  await serveSnapshot(page, sc.snapshot, sc.checkpoints);
  await openMigration(page, "open");
  // wagmi may refuse the connection outright (chain 1 isn't configured) or connect on chain 1: either way the page must refuse.
  await page.getByTestId("connect").click();
  await cardIn(page, "B12");
  await expect(page.getByTestId("headline")).toHaveText("Switch your wallet to Arc");
  await expect(page.getByTestId("action")).toHaveText("Switch to Arc");
  await expect(page.getByTestId("action")).toHaveAttribute("data-kind", "switch");
  await offersNothing(page);
  await shot(page, "05-holder-wrong-chain");
  // The page only asks the wallet to switch. It never adds the network, so its RPC address is never handed to a wallet; the test
  // wallet doesn't know Arc, and the page says so.
  await page.getByTestId("action").click();
  await expect(page.getByTestId("red-line")).toHaveText("Add Arc to your wallet, then try again.");
  await cardIn(page, "B12");
});

test("A migration that isn't owned by the pinned Safe is refused before anything read from it is shown (B13)", async ({ page }) => {
  const sc = scenario("wrong-owner");
  await useTestWallet(page, { account: sc.holders.depositor });
  await serveSnapshot(page, sc.snapshot, sc.checkpoints);
  await openMigration(page, "wrong-owner");
  // Its initial owner was never the pinned Safe: refused outright (page audit round 4, L-2).
  await cardIn(page, "B13");
  await expect(page.getByTestId("card-label")).toHaveText("Stop");
  await expect(page.getByTestId("sentence")).toHaveText("Don't deposit or sign anything here.");
  await expect(page.getByTestId("stage-badge")).toHaveText("Can't verify");
  // Nothing read from the contract: no countdown, steps, progress, Details, Questions or closed sections. The title is the ticker this
  // build pins (owner ruling, 2026-11-22), with the pinned old token's logo. The fixture pins "KPIN" while the token on chain says
  // "KAIRO", so a title read from the chain would fail here, and the chain's ticker is nowhere on the page.
  await expect(page.getByTestId("title")).toHaveText(`$${E2E_PINNED_TICKER}`);
  await expect(page.locator(".title .logo")).toHaveAttribute("data-token", KAIRO);
  await expect(page.locator(".title .logo")).toHaveAttribute("data-source", "monogram");
  await expect(page.getByTestId("migration-page")).not.toContainText("KAIRO");
  for (const id of ["countdown", "steps", "progress", "details", "questions", "burn-section", "contract-holder-section", "figure", "new-contract"]) await expect(page.getByTestId(id)).toHaveCount(0);
  await expect(page.getByTestId("connect")).toBeVisible();
  await expect(page.getByTestId("action")).toHaveCount(0);
  await shot(page, "06-holder-wrong-migration-refused");
  // The start screen lists it with the badge and nothing else: no share, no countdown, no button, and it is not a link.
  await page.goto(servers()["wrong-owner"]);
  const row = page.getByTestId("row");
  await expect(row).toHaveAttribute("data-unverified", "true");
  await expect(row.getByTestId("stage-badge")).toHaveText("Can't verify");
  await expect(row.locator(".row-ticker")).toHaveText(`$${E2E_PINNED_TICKER}`);
  await expect(row).not.toContainText("KAIRO");
  for (const id of ["row-share", "row-button", "row-line", "countdown"]) await expect(page.getByTestId(id)).toHaveCount(0);
});

test("Cancelled: the depositor takes a refund (E1, E2)", async ({ page }) => {
  const sc = scenario("cancelled");
  const who = sc.holders.depositor as Address;
  const client = fork();
  const before = await position(client, sc, who);
  await useTestWallet(page, { account: who });
  await serveSnapshot(page, sc.snapshot, sc.checkpoints);
  await openMigration(page, "cancelled");
  await connect(page);
  await expect(page.getByTestId("stage-badge")).toHaveText("Cancelled");
  await cardIn(page, "E1");
  expect(await figureRaw(page)).toBe(before.deposited);
  await expect(page.getByTestId("action")).toHaveText("Refund");
  await expect(page.getByTestId("questions")).toHaveCount(0);
  await shot(page, "07-holder-cancelled-before-refund");
  await page.getByTestId("action").click();
  // On success the page re-reads the chain and shows the refunded state in place of the button.
  await cardIn(page, "E2", 180_000);
  await expect(page.getByTestId("action")).toHaveCount(0);
  await expect(page.getByTestId("tx-link")).toBeVisible();
  expect(await client.readContract({ address: before.mig, abi: M, functionName: "refunded", args: [who] })).toBe(true);
  expect((await position(client, sc, who)).held - before.held).toBe(before.deposited);
  await shot(page, "08-holder-cancelled-refunded");
});

test("Claiming: with the snapshot file unreachable, the depositor is still offered the claim (page audit round 2, M-1)", async ({ page }) => {
  const sc = scenario("claiming");
  await useTestWallet(page, { account: sc.holders.depositor });
  await page.route("**/snapshot/**", (route) => route.abort());
  await openMigration(page, "claiming");
  await connect(page);
  await expect(page.getByTestId("stage-badge")).toHaveText("Claims open");
  await cardIn(page, "D1");
  await expect(page.getByTestId("action")).toHaveText("Claim");
  await expect(page.getByTestId("action")).toHaveAttribute("data-action", "claim");
  await expect(page.locator('[data-action="lateClaim"]')).toHaveCount(0);
  await shot(page, "14-holder-claim-without-snapshot");
});

test("Claiming: a pending owner set through the Safe keeps the depositor's claim, and stops the wallet whose claim needs proofs (page audit round 3, M-1)", async ({ page, browser }) => {
  const sc = scenario("claiming");
  const client = fork();
  const raw = (method: string, params: unknown[]) => client.request({ method: method as never, params: params as never }) as Promise<unknown>;
  const transfer = (to: Address) => execThroughSafe(raw as never, client, SAFE_ADDR, plainCall(sc.migration as Address, encodeFunctionData({ abi: parseAbi(["function transferOwnership(address)"]), functionName: "transferOwnership", args: [to] }), 0));
  expect((await transfer(state().stranger as Address)).receipt.status).toBe("success");
  try {
    await useTestWallet(page, { account: sc.holders.depositor });
    await serveSnapshot(page, sc.snapshot, sc.checkpoints);
    await openMigration(page, "claiming");
    await connect(page);
    // The depositor's claim takes no proof, so it stays, under the stage's own badge.
    await cardIn(page, "D1");
    await expect(page.getByTestId("action")).toHaveAttribute("data-action", "claim");
    await expect(page.getByTestId("stage-badge")).toHaveText("Claims open");
    await shot(page, "15-holder-owner-warning-claim-kept");
    // The wallet that did not deposit could only claim with proofs: it gets the Stop card and nothing to press.
    const page2 = await browser.newPage(); // a fresh context: the first page's connection must not carry over
    await useTestWallet(page2, { account: sc.holders.late });
    await serveSnapshot(page2, sc.snapshot, sc.checkpoints);
    await openMigration(page2, "claiming");
    await connect(page2);
    await cardIn(page2, "STOP");
    await expect(page2.getByTestId("action")).toHaveCount(0);
    await page2.close();
  } finally {
    expect((await transfer("0x0000000000000000000000000000000000000000")).receipt.status).toBe("success");
  }
});

/**
 * D1, then D13's red line (the fixture leaves 12 days), then the claim. A depositor that still holds old tokens is then shown the rest
 * it can claim with the same button (D8), and after that the total (D7): the sequence under the design's table.
 */
test("Claiming: the depositor claims under the burn warning, then claims for the old tokens it still holds (D1, D13, D3 or D8 then D7)", async ({ page }) => {
  const sc = scenario("claiming");
  const who = sc.holders.depositor as Address;
  const client = fork();
  const p = await position(client, sc, who);
  const rate = await client.readContract({ address: p.mig, abi: M, functionName: "rateWad" });
  await useTestWallet(page, { account: who });
  await serveSnapshot(page, sc.snapshot, sc.checkpoints);
  await openMigration(page, "claiming");
  await connect(page);
  await expect(page.getByTestId("stage-badge")).toHaveText("Claims open");
  await cardIn(page, "D1");
  const owed = (p.deposited * rate) / 10n ** 18n;
  expect(await figureRaw(page)).toBe(owed);
  await expect(page.getByTestId("figure")).toHaveAttribute("data-token", "new");
  await expect(page.getByTestId("new-token")).toHaveText(p.newT);
  // D13: the last 14 days. One red line with the burn date, and the countdown in red.
  await expect(page.getByTestId("red-line")).toContainText("Unclaimed tokens are burned on");
  await expect(page.getByTestId("countdown")).toHaveAttribute("data-red", "true");
  // U20: no burn section while claims are open.
  await expect(page.getByTestId("burn-section")).toHaveCount(0);
  await shot(page, "09-holder-claiming-before-claim");
  const newBefore = await client.readContract({ address: p.newT, abi: E, functionName: "balanceOf", args: [who] });
  await page.getByTestId("action").click();
  await cardIn(page, /^D[38]$/, 180_000);
  expect(await client.readContract({ address: p.mig, abi: M, functionName: "claimed", args: [who] })).toBe(true);
  expect((await client.readContract({ address: p.newT, abi: E, functionName: "balanceOf", args: [who] })) - newBefore).toBe(owed);
  await shot(page, "10-holder-claimed");
  if ((await stateOf(page)) === "D8") {
    // It still holds old tokens it kept until the pool migrated: the same button now claims for those, at the fixed share.
    await expect(page.getByTestId("card-label")).toHaveText("You can claim");
    await expect(page.getByTestId("sentence")).toContainText("You've claimed");
    const rest = await figureRaw(page);
    const mid = await client.readContract({ address: p.newT, abi: E, functionName: "balanceOf", args: [who] });
    await page.getByTestId("action").click();
    await cardIn(page, "D7", 180_000);
    expect((await client.readContract({ address: p.newT, abi: E, functionName: "balanceOf", args: [who] })) - mid).toBe(rest);
  } else {
    await expect(page.getByTestId("card-label")).toHaveText("Claimed");
    expect(await figureRaw(page)).toBe(owed);
    await expect(page.getByTestId("trade")).toBeVisible();
  }
});

/**
 * HH5: a reserve that is spent. The Safe stated lateTotal as H2's quota alone and H2 claimed it all, so H3's claim is refused before the
 * wallet is asked. Order matters: this runs before H3's own claim in the "claiming" migration below. The page has no amount field, so
 * that claim burns every old token H3 holds, and a wallet with none left is shown D9 here, not D16.
 */
test("HH5: a set-aside that is fully claimed shows Nothing to claim with no button, and the contract agrees (D16)", async ({ page }) => {
  const sc = scenario("claiming-reserve-short");
  const who = sc.holders.late as Address;
  const client = fork();
  const reserve = await client.readContract({ address: sc.migration as Address, abi: M, functionName: "lateReserve" });
  expect(await client.readContract({ address: sc.migration as Address, abi: M, functionName: "lateReserveInitial" })).toBeGreaterThan(0n);
  expect(reserve).toBe(0n);
  await useTestWallet(page, { account: who });
  await serveSnapshot(page, sc.snapshot, sc.checkpoints);
  await openMigration(page, "claiming-reserve-short");
  await connect(page);
  await cardIn(page, "D16");
  await expect(page.getByTestId("card-label")).toHaveText("Nothing to claim");
  await expect(page.getByTestId("headline")).toHaveText("Everything set aside has been claimed");
  await expect(page.getByTestId("action")).toHaveCount(0);
  await expect(page.getByTestId("figure")).toHaveCount(0);
  await shot(page, "29-holder-late-reserve-spent");
  // The contract refuses the same claim: LateReserveExhausted, simulated from the holder.
  const cp = JSON.parse(sc.checkpoints[0]) as { accounts: Array<{ address: string; amount: string; proof: Hex[] }> };
  const e = cp.accounts.find((x) => x.address === who)!;
  const snapE = JSON.parse(sc.snapshot!).holders.find((h: { address: string }) => h.address === who) as { balance: string; proof: Hex[] };
  const LATE = parseAbi(["function lateDepositAndClaim(uint256 amount, uint256 snapshotBalance, bytes32[] proof, (uint256 amount, bytes32[] proof)[] eligibility)", "error LateReserveExhausted(uint256 remaining, uint256 required)"]);
  // The pull comes before the reserve check, so the holder approves first (on the fork, impersonated); then the only refusal left is the
  // reserve's.
  const rawCall = (method: string, params: unknown[]) => client.request({ method: method as never, params: params as never }) as Promise<unknown>;
  await rawCall("anvil_setBalance", [who, "0x56BC75E2D63100000"]);
  const approveData = encodeFunctionData({ abi: parseAbi(["function approve(address,uint256) returns (bool)"]), functionName: "approve", args: [sc.migration as Address, 10n ** 18n] });
  const kairo = await client.readContract({ address: sc.migration as Address, abi: M, functionName: "oldToken" });
  await client.waitForTransactionReceipt({ hash: (await rawCall("eth_sendTransaction", [{ from: who, to: kairo, data: approveData, value: "0x0" }])) as Hex });
  await expect(client.simulateContract({ account: who, address: sc.migration as Address, abi: LATE, functionName: "lateDepositAndClaim", args: [10n ** 18n, BigInt(snapE.balance), snapE.proof, [{ amount: BigInt(e.amount), proof: e.proof }]] })).rejects.toThrow(/LateReserveExhausted/);
});

/**
 * HH5 and U13: there is no amount field. The figure is the payout for everything the wallet can claim, min(held, limit - used), equal to
 * the tools' own quoteLateClaim (late-quote-lib) for that amount and to floor(floor(amount * rate) * 75%); the claim pays exactly that,
 * and the old KAIRO goes to 0x...dEaD.
 */
test("Claiming: the wallet that did not deposit sees one fixed figure (= the tools' quote), claims it, and is paid exactly 75% of the depositors' rate (D4, D7)", async ({ page }) => {
  const sc = scenario("claiming");
  const who = sc.holders.late as Address;
  const client = fork();
  const p = await position(client, sc, who);
  const rate = await client.readContract({ address: p.mig, abi: M, functionName: "rateWad" });
  const limit = min(snapshotBalance(sc, who), checkpointAmount(sc, who));
  const used = p.deposited + p.lateDeposited;
  const amount = min(p.held, limit > used ? limit - used : 0n);
  expect(amount).toBeGreaterThan(0n);
  await useTestWallet(page, { account: who });
  await serveSnapshot(page, sc.snapshot, sc.checkpoints);
  await openMigration(page, "claiming");
  await connect(page);
  await cardIn(page, /^D[45]$/);
  // U11: the same label and the same button as a depositor's claim. Nothing on the page calls it by another name.
  await expect(page.getByTestId("card-label")).toHaveText("You can claim");
  await expect(page.getByTestId("action")).toHaveText("Claim");
  await expect(page.getByTestId("action")).toHaveAttribute("data-action", "lateClaim");
  await expect(page.getByTestId("card").locator("input")).toHaveCount(0);
  await expect(page.getByTestId("card")).not.toContainText(/quote|slippage|sells your|buys the new token|reserve/i);
  const shown = await figureRaw(page);
  const head = await client.getBlockNumber();
  const q = await quoteLateClaim(client, { chainId: 5042, migration: p.mig, amount, blockNumber: head });
  expect(shown).toBe(q.payout);
  expect(shown).toBe((((amount * rate) / 10n ** 18n) * 7_500n) / 10_000n);
  console.log(`FIXED PAYOUT\n${amount} raw KAIRO at block ${head}: payout ${q.payout} (page = tools = 75% of floor(amount * rateWad ${rate}))`);
  await shot(page, "11-holder-late-fixed-amount");
  const [newBefore, deadBefore] = await Promise.all([client.readContract({ address: p.newT, abi: E, functionName: "balanceOf", args: [who] }), client.readContract({ address: p.oldT, abi: E, functionName: "balanceOf", args: [DEAD] })]);
  await page.getByTestId("action").click();
  await cardIn(page, "D7", 180_000);
  const [newAfter, deadAfter] = await Promise.all([client.readContract({ address: p.newT, abi: E, functionName: "balanceOf", args: [who] }), client.readContract({ address: p.oldT, abi: E, functionName: "balanceOf", args: [DEAD] })]);
  expect(newAfter - newBefore).toBe(shown);
  expect(deadAfter - deadBefore).toBe(amount);
  // The approval was for exactly the amount, so none is left.
  expect(await client.readContract({ address: p.oldT, abi: E, functionName: "allowance", args: [who, p.mig] })).toBe(0n);
  await expect(page.getByTestId("card-label")).toHaveText("Claimed");
  expect(await figureRaw(page)).toBe(shown);
  await expect(page.getByTestId("tx-link")).toBeVisible();
  console.log(`CLAIM WITH PROOFS: ${amount} raw KAIRO to dEaD, paid ${shown} raw new tokens, exactly 75% of floor(amount * rateWad)`);
  await shot(page, "12-holder-late-claimed");
});

test("Burned: the page says the migration has ended, and the burn section says everything left was burned (F1, F3)", async ({ page }) => {
  const sc = scenario("burned");
  await useTestWallet(page, { account: sc.holders.depositor });
  await serveSnapshot(page, sc.snapshot, sc.checkpoints);
  await openMigration(page, "burned");
  await connect(page);
  await expect(page.getByTestId("stage-badge")).toHaveText("Ended");
  await cardIn(page, "F1");
  await expect(page.getByTestId("headline")).toHaveText("This migration has ended");
  await offersNothing(page);
  await expect(page.getByTestId("questions")).toHaveCount(0);
  await openSection(page, "burn-section");
  await expect(page.getByTestId("burned")).toHaveText(/Everything left was burned/);
  await expect(page.getByTestId("burn-all-send")).toHaveCount(0);
  await shot(page, "13-holder-burned");
});

/**
 * v1's test "Burn what's left is refused with a sentence before burnAt" is removed by U20 (design page 47: "Dropped: Burn what's left
 * only appears once claims are closed"). In its place: while claims are open there is no burn section at all. The gate itself
 * (lib/gating.ts burnAllGate) keeps its unit tests.
 */
test("Claiming, before burnAt: there is no Burn what's left section at all (U20)", async ({ page }) => {
  const sc = scenario("claiming");
  await useTestWallet(page, { account: state().stranger });
  await serveSnapshot(page, sc.snapshot, sc.checkpoints);
  await openMigration(page, "claiming");
  await connect(page);
  await expect(page.getByTestId("stage-badge")).toHaveText("Claims open");
  // A connected wallet that isn't in the snapshot: one screen, no reason given, and the new token can still be traded (D9).
  await cardIn(page, "D9");
  await expect(page.getByTestId("burn-section")).toHaveCount(0);
  await expect(page.getByTestId("burn-all-send")).toHaveCount(0);
  await expect(page.getByTestId("burn-all-confirm")).toHaveCount(0);
  await shot(page, "16-holder-claims-open-no-burn-section");
});

test("HH5: past burnAt no claim is offered, and the contract says the claim window has closed (F1)", async ({ page }) => {
  const sc = scenario("expired");
  const who = state().holders.H3 as Address;
  const client = fork();
  await useTestWallet(page, { account: who });
  await serveSnapshot(page, sc.snapshot, sc.checkpoints);
  await openMigration(page, "expired");
  await connect(page);
  await expect(page.getByTestId("stage-badge")).toHaveText("Ended");
  await cardIn(page, "F1");
  await offersNothing(page);
  await expect(page.getByTestId("countdown")).toHaveCount(0);
  const cp = JSON.parse(sc.checkpoints[0]) as { accounts: Array<{ address: string; amount: string; proof: Hex[] }> };
  const e = cp.accounts.find((x) => x.address === who)!;
  const snapE = JSON.parse(sc.snapshot!).holders.find((h: { address: string }) => h.address === who) as { balance: string; proof: Hex[] };
  const LATE = parseAbi(["function lateDepositAndClaim(uint256 amount, uint256 snapshotBalance, bytes32[] proof, (uint256 amount, bytes32[] proof)[] eligibility)", "error ClaimWindowClosed(uint256 burnAt)"]);
  await expect(client.simulateContract({ account: who, address: sc.migration as Address, abi: LATE, functionName: "lateDepositAndClaim", args: [1n, BigInt(snapE.balance), snapE.proof, [{ amount: BigInt(e.amount), proof: e.proof }]] })).rejects.toThrow(/ClaimWindowClosed/);
});

test("Past burnAt: a wallet that isn't in the snapshot burns what's left from the closed section, after ticking the box (F1, F2, F3)", async ({ page }) => {
  const sc = scenario("expired");
  const client = fork();
  const [oldT, newT] = await Promise.all([client.readContract({ address: sc.migration as Address, abi: M, functionName: "oldToken" }), client.readContract({ address: sc.migration as Address, abi: M, functionName: "newToken" })]);
  const held = await client.readContract({ address: newT, abi: E, functionName: "balanceOf", args: [sc.migration as Address] });
  const deadBefore = await client.readContract({ address: newT, abi: E, functionName: "balanceOf", args: [DEAD] });
  expect(held).toBeGreaterThan(0n);
  await useTestWallet(page, { account: state().stranger });
  await serveSnapshot(page, sc.snapshot, sc.checkpoints);
  await openMigration(page, "expired");
  await connect(page);
  await expect(page.getByTestId("stage-badge")).toHaveText("Ended");
  await cardIn(page, "F1");
  // U20: burning is not the main action. It sits in a closed section, and the card itself has no button that sends.
  await offersNothing(page);
  await expect(page.getByTestId("burn-section")).toHaveAttribute("data-open", "false");
  await expect(page.getByTestId("burn-all-send")).toHaveCount(0);
  await openSection(page, "burn-section");
  // Page audit M1.9 round 1, L-3: the button waits for a deliberate tick.
  await expect(page.getByTestId("burn-all-send")).toBeDisabled();
  await page.getByTestId("burn-all-confirm").check();
  await shot(page, "17-holder-past-burnAt-burn-offered");
  await page.getByTestId("burn-all-send").click();
  await expect(page.getByTestId("burned")).toBeVisible({ timeout: 180_000 });
  await expect(page.getByTestId("burn-all-send")).toHaveCount(0);
  await expect(page.getByTestId("burn-tx-link")).toBeVisible();
  // Everything the migration held went to the burn address, and nothing to the sender.
  expect(await client.readContract({ address: sc.migration as Address, abi: M, functionName: "phase" })).toBe(4);
  expect(await client.readContract({ address: newT, abi: E, functionName: "balanceOf", args: [sc.migration as Address] })).toBe(0n);
  expect(await client.readContract({ address: oldT, abi: E, functionName: "balanceOf", args: [sc.migration as Address] })).toBe(0n);
  expect((await client.readContract({ address: newT, abi: E, functionName: "balanceOf", args: [DEAD] })) - deadBefore).toBe(held);
  expect(await client.readContract({ address: newT, abi: E, functionName: "balanceOf", args: [state().stranger as Address] })).toBe(0n);
  await shot(page, "18-holder-burned-by-page");
});

/** Counts every JSON-RPC call the page sends to the configured RPC (a batched HTTP body counts each call in it). */
async function countRpc(page: Page) {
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
  return seen;
}

/**
 * Owner ruling of 2026-11-22: "Migrated N USDC" is read from the chain. The fixture measured what each sale brought in as the Safe's
 * own USDC balance after the sale less before it; the page must show exactly that, found by itself in the pool's log. No build here
 * sets VITE_USDC_MIGRATED except "claiming-reserve-short", which sets a wrong one on purpose: the chain's figure wins. Four migrations
 * sold on this fork, two of them back to back twice over, so each page also has to tell its own sale from its neighbour's.
 */
test("Claims open and after: the USDC migrated is the chain's own figure, in the step and in Details, for each migration its own", async ({ page }) => {
  const seen = new Set<string>();
  for (const name of ["claiming", "claiming-reserve-short", "burned", "expired"]) {
    const sc = scenario(name);
    expect(sc.saleProceeds, name).not.toBeNull();
    const paid = BigInt(sc.saleProceeds!);
    expect(paid > 0n, name).toBe(true);
    await serveSnapshot(page, sc.snapshot, sc.checkpoints);
    await openMigration(page, name);
    await expect(page.getByTestId("steps").locator(".step").nth(1).locator(".step-caption"), name).toHaveText(`${compact1(paid, 6)} USDC`, { timeout: 30_000 });
    await openSection(page, "details");
    const row = page.getByTestId("details").locator(".detail-row").filter({ hasText: "Migrated" });
    await expect(row.locator("dd"), name).toHaveText(`${figure(paid, 6)} USDC`);
    seen.add(sc.saleProceeds!);
  }
  // Four sales of four different sizes: a page showing a neighbour's figure would have failed above.
  expect(seen.size).toBe(4);
});

test("Before claims open nothing is searched for: the Migrate step has no USDC figure and Details no Migrated row", async ({ page }) => {
  const sc = scenario("withdrawn");
  expect(sc.saleProceeds).toBeNull();
  const seen = await countRpc(page);
  await serveSnapshot(page, sc.snapshot, sc.checkpoints);
  await openMigration(page, "withdrawn");
  await expect(page.getByTestId("stage-badge")).toHaveText("Migrating");
  await page.waitForTimeout(3_000);
  await expect(page.getByTestId("steps")).not.toContainText("USDC");
  await openSection(page, "details");
  await expect(page.getByTestId("details").locator(".detail-row").filter({ hasText: "Migrated" })).toHaveCount(0);
  expect(seen.methods.eth_getLogs ?? 0).toBe(0);
});

/**
 * R9-18: the page's RPC load, counted on the wire, over 120 s of an idle migration page with a wallet connected: 8 ticks of 15 s. The
 * limit is v1's: the new page adds no read to the tick (the snapshot time, the logos and the cancel date are read once).
 */
test("RPC load: JSON-RPC calls per 15 s tick on an idle migration page, counted on the wire (R9-18)", async ({ page }) => {
  const sc = scenario("claiming");
  const seen = await countRpc(page);
  await useTestWallet(page, { account: sc.holders.depositor });
  await serveSnapshot(page, sc.snapshot, sc.checkpoints);
  await openMigration(page, "claiming");
  await connect(page);
  await expect(page.getByTestId("card")).not.toHaveAttribute("data-state", "WAIT");
  // R9-18: the page reads through Multicall3; it has code on the Arc fork (the live chain's state at the fork block).
  const mc3 = await fork().getCode({ address: "0xcA11bde05977b3631167028862bE2a173976CA11" });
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

test("RPC load: the start screen stays within the same limit per tick, and its countdown costs no read", async ({ page }) => {
  const sc = scenario("claiming");
  const seen = await countRpc(page);
  await useTestWallet(page, { account: sc.holders.depositor });
  await serveSnapshot(page, sc.snapshot, sc.checkpoints);
  await page.goto(servers().claiming);
  await connect(page);
  await expect(page.getByTestId("row").getByTestId("stage-badge")).toHaveText("Claims open");
  await page.waitForTimeout(5_000);
  seen.requests = 0;
  seen.calls = 0;
  seen.methods = {};
  const TICKS = 4;
  await page.waitForTimeout(TICKS * 15_000);
  const perTick = seen.calls / TICKS;
  console.log(`RPC_LOAD start screen over ${TICKS} ticks: ${seen.calls} JSON-RPC calls in ${seen.requests} HTTP requests, ${perTick.toFixed(1)} calls per tick; by method ${JSON.stringify(seen.methods)}`);
  expect(perTick).toBeLessThanOrEqual(12);
});

/**
 * v1's holder half of "HH2: the fee wording" is removed by U22 (the fee row and its warning are gone from the holder page). In its
 * place: the holder page says nothing about a fee, whatever VITE_FEE_BPS the build has. The fee setting, the meta tag and /team's fee
 * cases are unchanged (e2e/team.spec.ts, lib/fee-check.ts).
 */
test("Migrating: the holder page shows no fee, built with fee 0 or with 250 (U22), and the state is the migrating one (C1, C2)", async ({ page }) => {
  for (const name of ["withdrawn", "withdrawn-paid"]) {
    const sc = scenario(name);
    expect(sc.feeBps).toBe(name === "withdrawn" ? 0 : 250);
    await useTestWallet(page, { account: sc.holders.depositor });
    await serveSnapshot(page, sc.snapshot, sc.checkpoints);
    await openMigration(page, name);
    if (name === "withdrawn") await connect(page);
    else await expect(page.getByTestId("wallet-address").or(page.getByTestId("connect"))).toBeVisible();
    await expect(page.getByTestId("stage-badge")).toHaveText("Migrating");
    await expect(page.getByTestId("card")).not.toHaveAttribute("data-state", "WAIT");
    // No countdown while the pool migrates, and the final share deposited stays on the page.
    await expect(page.getByTestId("countdown")).toHaveCount(0);
    await expect(page.getByTestId("progress-share")).toHaveText(/^\d{1,3}\.\d%$/);
    await offersNothing(page);
    await openSection(page, "details");
    const text = await page.getByTestId("migration-page").innerText();
    expect(text).not.toMatch(/\bfee\b|2\.5%|\bbps\b|\bsale\b|Portal 9|cancelStale|burnAll/i);
  }
  await shot(page, "19-holder-migrating-no-fee");
});

/**
 * HH5: there is no Claiming without a root (depositNewToken refuses: NoEligibilityRoot), so "before any balance check" on chain is the
 * Withdrawn migration: the page shows the migrating state and offers nothing. Once claims are open, a wallet whose balance-check file
 * can't be loaded sits on "Preparing your claim" (D15, U25), with no figure and no button.
 */
test("HH5: before any balance check nothing is offered, and a balance-check file that can't be loaded shows Preparing your claim (D15)", async ({ page, browser }) => {
  const sc = scenario("withdrawn");
  const client = fork();
  const A = parseAbi(["function depositNewToken(address,uint256,uint256)", "function eligibilityRootCount() view returns (uint256)", "function lateClaimLimit(address holder, uint256 snapshotBalance, bytes32[] proof, (uint256 amount, bytes32[] proof)[] eligibility) view returns (uint256, uint256, uint256)", "error NoEligibilityRoot()"]);
  expect(await client.readContract({ address: sc.migration as Address, abi: A, functionName: "eligibilityRootCount" })).toBe(0n);
  await expect(client.simulateContract({ account: SAFE_ADDR, address: sc.migration as Address, abi: A, functionName: "depositNewToken", args: ["0x00000000000000000000000000000000000c0ffe", 1n, 1n] })).rejects.toThrow(/NoEligibilityRoot/);
  await expect(client.readContract({ address: sc.migration as Address, abi: A, functionName: "lateClaimLimit", args: [state().holders.H3 as Address, 1n, [], []] })).rejects.toThrow(/NoEligibilityRoot/);
  await useTestWallet(page, { account: state().holders.H3 });
  await serveSnapshot(page, sc.snapshot, sc.checkpoints);
  await openMigration(page, "withdrawn");
  await connect(page);
  await expect(page.getByTestId("stage-badge")).toHaveText("Migrating");
  await cardIn(page, /^C[123]$/);
  await offersNothing(page);
  await shot(page, "27-holder-late-before-checkpoint");
  await page.goto(`${servers().withdrawn}/team`);
  await expect(page.getByTestId("team-runbook")).toContainText("no root yet: depositNewToken refuses until there is one (NoEligibilityRoot)");
  // Claims open, the balance-check file unreachable: no figure, no button, and the page keeps trying by itself.
  const claiming = scenario("claiming");
  const page2 = await browser.newPage();
  await useTestWallet(page2, { account: claiming.holders.capped });
  await serveSnapshot(page2, claiming.snapshot, []);
  await openMigration(page2, "claiming");
  await connect(page2);
  await cardIn(page2, "D15");
  await expect(page2.getByTestId("card-label")).toHaveText("Almost ready");
  await expect(page2.getByTestId("headline")).toHaveText("Preparing your claim");
  await expect(page2.getByTestId("figure")).toHaveCount(0);
  await expect(page2.getByTestId("action")).toHaveCount(0);
  // A file that can't be fetched at all is said, so nobody waits without knowing why.
  await expect(page2.getByTestId("red-line")).toHaveText("The balance check couldn't be loaded. The page tries again by itself.");
  await page2.close();
});

/**
 * HH3 and U25: a holder who moved KAIRO away before the pool migrated and got it back holds more than it can claim. The screen is the
 * same as any claim and gives no reason (D5); the figure is the payout for what it still held then, not for what it holds now.
 */
test("HH3: a holder who moved KAIRO away and got it back is shown the payout for what it kept, with no reason given (D5)", async ({ page }) => {
  const sc = scenario("claiming");
  const who = sc.holders.capped as Address;
  const client = fork();
  const p = await position(client, sc, who);
  const rate = await client.readContract({ address: p.mig, abi: M, functionName: "rateWad" });
  const kept = checkpointAmount(sc, who);
  const snapBalance = snapshotBalance(sc, who);
  // H4 moved three quarters of its snapshot balance away; it had also deposited a twentieth in the "expired" scenario's migration,
  // so it kept a fifth. Either way the checkpoint is below the snapshot and above 0.
  expect(kept > 0n && kept <= snapBalance / 4n).toBe(true);
  const used = p.deposited + p.lateDeposited;
  const amount = min(p.held, kept > used ? kept - used : 0n);
  // It holds more again than it can claim: that is what makes this D5.
  expect(p.held).toBeGreaterThan(amount);
  expect(amount).toBeGreaterThan(0n);
  await useTestWallet(page, { account: who });
  await serveSnapshot(page, sc.snapshot, sc.checkpoints);
  await openMigration(page, "claiming");
  await connect(page);
  await cardIn(page, "D5");
  await expect(page.getByTestId("card-label")).toHaveText("You can claim");
  await expect(page.getByTestId("action")).toHaveText("Claim");
  // No reason, no limit row, no field: the Questions list covers it.
  await expect(page.getByTestId("sentence")).toHaveCount(0);
  await expect(page.getByTestId("card").locator("input")).toHaveCount(0);
  const shown = await figureRaw(page);
  expect(shown).toBe((((amount * rate) / 10n ** 18n) * 7_500n) / 10_000n);
  const q = await quoteLateClaim(client, { chainId: 5042, migration: p.mig, amount, blockNumber: await client.getBlockNumber() });
  expect(shown).toBe(q.payout);
  await shot(page, "28-holder-late-capped");
});

test("HH3: a tampered balance-check file is refused: the Stop card, and nothing is offered", async ({ page }) => {
  const sc = scenario("claiming");
  const t = JSON.parse(sc.checkpoints[0]);
  const capped = t.accounts.find((x: { address: string }) => x.address === sc.holders.capped);
  capped.amount = JSON.parse(sc.snapshot!).holders.find((h: { address: string }) => h.address === sc.holders.capped).balance;
  await useTestWallet(page, { account: sc.holders.capped });
  await serveSnapshot(page, sc.snapshot, [JSON.stringify(t)]);
  await openMigration(page, "claiming");
  await connect(page);
  await cardIn(page, "STOP");
  await expect(page.getByTestId("action")).toHaveCount(0);
  await expect(page.getByTestId("figure")).toHaveCount(0);
});

/**
 * R10-04 and U14: chain data more than 60 s off this device's clock, either way. v1 stopped at the click; now the figure and the button
 * are not shown at all, so the wallet is asked nothing, and the page reads again by itself.
 */
test("R10-04: a head more than 60 s off this device's clock, either way, shows Preparing your claim, with no figure and no button (D15)", async ({ page, browser }) => {
  const sc = scenario("claiming");
  for (const skew of [600, -600]) {
    const p = skew > 0 ? page : await browser.newPage(); // a fresh context for the second: the first page's connection must not carry over
    const asked: string[] = [];
    await p.exposeFunction("__asked", (method: string) => void asked.push(method));
    await useTestWallet(p, { account: sc.holders.capped, clockSkewSeconds: skew });
    await p.addInitScript(() => {
      const w = window as unknown as { ethereum?: { request: (a: { method: string }) => Promise<unknown> }; __asked: (m: string) => void };
      const wallet = w.ethereum;
      if (!wallet) return;
      const real = wallet.request.bind(wallet);
      wallet.request = (a) => {
        if (a.method === "eth_sendTransaction" || a.method.startsWith("personal_") || a.method.startsWith("eth_sign")) w.__asked(a.method);
        return real(a);
      };
    });
    await serveSnapshot(p, sc.snapshot, sc.checkpoints);
    await openMigration(p, "claiming");
    await connect(p);
    await cardIn(p, "D15");
    await expect(p.getByTestId("headline")).toHaveText("Preparing your claim");
    await expect(p.getByTestId("figure")).toHaveCount(0);
    await expect(p.getByTestId("action")).toHaveCount(0);
    await p.waitForTimeout(3_000);
    expect(asked).toEqual([]);
    if (p !== page) await p.close();
  }
});
