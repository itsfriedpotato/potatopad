/**
 * The screens, rendered to HTML from the real resolver's output and compared with the design's words (pages 49 to 51) as literals.
 * No browser: the props-only views are rendered with react-dom/server. What a click does is the containers' business and v1's handlers'
 * (hooks/useActions.test.ts); this pins what each screen says and that it offers nothing else.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement as h, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Address, Hex } from "viem";
import { describe, expect, test } from "vitest";
import { buildEnv } from "../config";
import { PHASE } from "../lib/abi";
import { CANT_VERIFY_BADGE, STEP_LINE } from "../lib/copy";
import { signedFigure } from "../lib/format";
import { logoFor } from "../lib/logo";
import { pageData } from "../lib/page-data";
import { pinnedToken } from "../lib/pinned";
import type { MigrationState, WalletState } from "../lib/reads";
import type { Eligibility, SnapshotFile } from "../lib/safety";
import { burnView, neverSendZero, resolveWalletView, rowButton, rowLine, type LateState, type ViewInput } from "../lib/view";
import { Shell } from "../ui/Shell";
import { argusSiteUrl, footerLinks, tradeUrl, txUrl } from "../ui/site";
import { WalletButton } from "../ui/WalletButton";
import { MigrationPage, type MigrationPageProps } from "./MigrationPage";
import { BurnSection, CancelSection, Details, Questions } from "./Sections";
import { Row, StartView } from "./StartView";
import { WalletCard, type WalletCardProps } from "./WalletCard";

const E18 = 10n ** 18n;
const k = (whole: bigint, cents = 0n) => whole * E18 + cents * 10n ** 16n;
const HOLDER = "0xDcAD33Fc4103C52e10c3c0258ee6f2550F5456F5" as Address;
const OLD = "0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA" as Address;
const NEW = "0xfbeEE6AF672c620DCafEa34B74ae5e81c245c1bD" as Address;
const MIGRATION = "0xe7043B8095D51285734643E7a7811aDE60eF5F1D" as Address;
const ZERO = "0x0000000000000000000000000000000000000000" as Address;
const TX = `0x${"ab".repeat(32)}` as Hex;
const S = k(421_112n, 9n);
const RATE = (k(482_709n, 47n) * E18) / S + 1n;
const DEPOSIT_END = BigInt(Date.UTC(2026, 11, 15, 19, 0) / 1000);
const BURN_AT = BigInt(Date.UTC(2027, 2, 17, 15, 0) / 1000);
const DAY = 86_400n;
const EXPLORER = "https://explorer.example.org";
const SITE = "https://argus.world";

function migration(over: Partial<MigrationState> = {}): MigrationState {
  return {
    block: 100n, now: DEPOSIT_END - 10n * DAY - 37_387n, chainId: 5042, phase: PHASE.Open, owner: ZERO, portal: ZERO, oldToken: OLD, quoteToken: ZERO, sourcePool: ZERO, newToken: ZERO,
    depositDuration: 14n * DAY, claimDuration: 90n * DAY, cancelGrace: 30n * DAY, latePenaltyBps: 2_500, merkleRoot: `0x${"12".repeat(32)}`, snapshotBlock: 1n, snapshotUri: "", depositEnd: DEPOSIT_END, claimStart: 0n, burnAt: 0n,
    rateWad: 0n, totalDeposited: k(181_300_000n), withdrawnAmount: 0n, newTokenDeposited: 0n, outstanding: 0n, totalClaimed: 0n, totalRefunded: 0n, totalLateDeposited: 0n, totalLatePaid: 0n, totalPenaltyHeld: 0n, lateTotal: 0n,
    lateReserveInitial: 0n, lateReserve: 0n, eligibilityRoots: [], old: { symbol: "KAIRO", decimals: 18, rawSymbol: "KAIRO" }, fresh: null, ...over,
  };
}
const claims = (over: Partial<MigrationState> = {}) =>
  migration({ phase: PHASE.Claiming, now: BURN_AT - 87n * DAY, burnAt: BURN_AT, rateWad: RATE, newToken: NEW, totalDeposited: k(392_500_000n), fresh: { symbol: "KAIRO", decimals: 18, rawSymbol: "KAIRO" }, lateReserve: k(900_000_000n), eligibilityRoots: [{ root: `0x${"34".repeat(32)}`, checkpointBlock: 2n, lateTotal: 0n }], ...over });
const wallet = (over: Partial<WalletState> = {}): WalletState => ({ address: HOLDER, oldBalance: 0n, oldAllowance: 0n, deposited: 0n, lateDeposited: 0n, entitlement: 0n, claimed: false, refunded: false, newBalance: 0n, ...over });
const eligible: Eligibility = { kind: "eligible", snapshotBalance: S, proof: [] };
const FILE: SnapshotFile = { kind: "ok", holders: [], total: k(785_000_000n), count: 1_341 };
const input = (over: Partial<ViewInput>): ViewInput => ({ verdict: "ok", m: migration(), subject: { kind: "connected", address: HOLDER }, wrongNetwork: false, w: wallet(), snapshot: { kind: "ok" }, eligibility: eligible, late: { kind: "loading" } as LateState, fresh: true, session: {}, ...over });

/** The card's props for a resolver input, with the tokens' own logos (monograms here: nothing is fetched). */
function card(over: Partial<ViewInput>, extra: Partial<WalletCardProps> = {}): WalletCardProps {
  const i = input(over);
  const view = resolveWalletView(i);
  const m = i.m!;
  const old = { symbol: m.old.symbol, logo: logoFor(m.oldToken, { symbol: m.old.symbol, onChain: null, gateway: null }) };
  const fresh = m.fresh ? { symbol: m.fresh.symbol, logo: logoFor(m.newToken, { symbol: m.fresh.symbol, onChain: null, gateway: null }), address: m.newToken, explorerHref: `${EXPLORER}/address/${m.newToken}`, flagged: null } : null;
  return { view, old, fresh, tradeHref: fresh ? tradeUrl(SITE, m.newToken) : null, txHref: view.show.txLink ? txUrl(EXPLORER, view.show.txLink) : null, check: { value: "", error: null, onCheck: () => undefined }, ...extra };
}
const html = (el: ReactElement) => renderToStaticMarkup(el);
/** What is said to a screen reader only (ui/parts.tsx Announce): drawn nowhere, so it is not part of what a reader sees. */
const STATUS = /<span class="sr-only" role="status"[^>]*>([^<]*)<\/span>/g;
const said = (markup: string) => [...markup.matchAll(STATUS)].map((match) => match[1]).filter(Boolean);
/** What a reader sees: the markup without tags and attributes. */
const seen = (markup: string) => markup.replace(STATUS, "").replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const cardHtml = (over: Partial<ViewInput>, extra: Partial<WalletCardProps> = {}) => html(h(WalletCard, card(over, extra)));
const count = (markup: string, re: RegExp) => (markup.match(re) ?? []).length;
/** "<0.01" as a reader sees it (the markup carries it escaped). */
const lt = (text: string) => text.replace(/&lt;/g, "<");

describe("the wallet card says the design's words, state by state", () => {
  test("B1: connect, and the address check", () => {
    const out = cardHtml({ subject: { kind: "none" }, w: null, eligibility: null });
    expect(out).toContain('data-state="B1"');
    expect(seen(out)).toBe("Deposits are open Deposit your KAIRO to get the new token Connect wallet Check");
    expect(out).toContain('placeholder="Or check any address: 0x…"');
  });
  test("B4: the figure, Deposit all, and the note with its tooltip; no amount field", () => {
    const out = cardHtml({ w: wallet({ oldBalance: S }) });
    expect(out).toContain('data-state="B4"');
    expect(out).toContain(`data-raw="${S}"`);
    expect(seen(out)).toBe("You can deposit 421,112.09 KA KAIRO You claim the new token once available. Deposit all Deposits are final. The Argus Safe can cancel before the pool migrates. Every depositor then gets a full refund.");
    expect(out).toContain('role="tooltip"');
    expect(out).toContain('aria-label="More info"');
    expect(out).not.toContain("<input");
    expect(count(out, /<button/g)).toBe(2);
  });
  test("B5 and B9: the same card with their own sentence", () => {
    expect(seen(cardHtml({ w: wallet({ oldBalance: k(350_000n) }) }))).toContain("350,000.00 KA KAIRO Of 421,112.09 in your snapshot. Deposit all Deposits are final.");
    expect(seen(cardHtml({ w: wallet({ oldBalance: k(500_000n), deposited: k(350_000n) }) }))).toContain("71,112.09 KA KAIRO You've deposited 350,000.00 KAIRO so far. Deposit all Deposits are final.");
  });
  test("B6: the button waits with a spinner and the step line takes the note's place", () => {
    const out = cardHtml({ w: wallet({ oldBalance: S }) }, { busy: true, stepLine: STEP_LINE.approve("421,112.09", "KAIRO") });
    expect(seen(out)).toBe("You can deposit 421,112.09 KA KAIRO You claim the new token once available. Confirm in wallet… Step 1 of 2: approve 421,112.09 KAIRO.");
    // It waits without being disabled, so the keyboard's focus stays on it; a press does nothing, and a screen reader is told the step.
    expect(out).toMatch(/<button[^>]*data-busy="true"[^>]*aria-disabled="true"/);
    expect(out).not.toMatch(/<button[^>]*data-testid="action"[^>]* disabled=""/);
    expect(said(out)).toEqual(["Step 1 of 2: approve 421,112.09 KAIRO."]);
    expect(out).toContain('class="spin ');
    expect(out).not.toContain("Deposits are final.");
  });
  test("D2: a one-request send waits with no line under the button", () => {
    const out = cardHtml({ m: claims(), w: wallet({ deposited: S, entitlement: k(482_709n, 47n) }) }, { busy: true, stepLine: null });
    expect(seen(out)).toBe("You can claim 482,709.47 KA KAIRO KA $KAIRO New contract 0xfbeEE6AF672c620DCafEa34B74ae5e81c245c1bD Confirm in wallet…");
  });
  test("B7: one red sentence under the button, and nothing else changes", () => {
    const out = cardHtml({ w: wallet({ oldBalance: S }) }, { error: "You rejected the request in your wallet. Nothing was sent." });
    expect(seen(out)).toBe("You can deposit 421,112.09 KA KAIRO You claim the new token once available. Deposit all You rejected the request in your wallet. Nothing was sent.");
    expect(count(out, /class="red-line"/g)).toBe(1);
    expect(out).toMatch(/<button[^>]*data-busy="false"/);
  });
  test("B8: deposited, with View transaction only when this page sent it", () => {
    const w = wallet({ deposited: S });
    expect(seen(cardHtml({ w }))).toBe("Deposited 421,112.09 KA KAIRO Claim opens here once available.");
    const out = cardHtml({ w, session: { depositTx: TX } });
    expect(seen(out)).toBe("Deposited 421,112.09 KA KAIRO Claim opens here once available. View transaction");
    expect(out).toContain(`href="${EXPLORER}/tx/${TX}"`);
    expect(out).toContain('data-tone="done"');
  });
  test("B10, B11, B12, B13", () => {
    expect(seen(cardHtml({}))).toBe("Nothing to deposit yet This wallet holds no KAIRO right now Your snapshot allows up to 421,112.09 KAIRO.");
    expect(seen(cardHtml({ eligibility: { kind: "not-in-snapshot" } as Eligibility }))).toBe("Not in the snapshot This wallet held no KAIRO at the snapshot Only snapshot holders can deposit.");
    expect(seen(cardHtml({ wrongNetwork: true }))).toBe("Wrong network Switch your wallet to Arc Switch to Arc");
    const stop = cardHtml({ verdict: "hard" });
    expect(seen(stop)).toBe("Stop This page can't verify the migration contract Don't deposit or sign anything here.");
    expect(stop).toContain('data-tone="stop"');
    expect(stop).not.toContain("<button");
  });
  test("B2 and B3: a checked address keeps the field and offers only to connect", () => {
    const b2 = cardHtml({ subject: { kind: "checked", address: HOLDER }, w: wallet({ oldBalance: S }) }, { check: { value: HOLDER, error: null, onCheck: () => undefined } });
    expect(seen(b2)).toBe("This wallet can deposit 421,112.09 KA KAIRO Connect wallet to deposit Check");
    expect(b2).toContain(`value="${HOLDER}"`);
    const b3 = cardHtml({ subject: { kind: "checked", address: HOLDER }, eligibility: { kind: "not-in-snapshot" } as Eligibility });
    expect(seen(b3)).toBe("Not in the snapshot This wallet held no KAIRO at the snapshot Check");
  });
  test("C1 and C2", () => {
    const m = migration({ phase: PHASE.Withdrawn, now: DEPOSIT_END + DAY });
    expect(seen(cardHtml({ m, w: wallet({ deposited: S }) }))).toBe("Deposited 421,112.09 KA KAIRO Claim opens here once available.");
    expect(seen(cardHtml({ m, w: wallet({ oldBalance: S }) }))).toBe("Deposits are closed You can claim here once available Keep your KAIRO in this wallet until then.");
  });
  test("C4 and C5: a wallet that holds no KAIRO is told that; 'nothing to claim' is said only for a limit already 0", () => {
    const m = migration({ phase: PHASE.Withdrawn, now: DEPOSIT_END + DAY });
    const out = cardHtml({ m });
    expect(out).toContain('data-state="C4"');
    expect(seen(out)).toBe("Deposits are closed This wallet holds no KAIRO right now");
    expect(out).not.toContain("<button");
    const zero: LateState = { kind: "ok", limit: 0n, available: 0n, capped: true, eligibility: [] };
    const c5 = cardHtml({ m, w: wallet({ oldBalance: S }), late: zero });
    expect(c5).toContain('data-state="C5"');
    expect(seen(c5)).toBe("Deposits are closed This wallet has nothing to claim");
    expect(c5).not.toContain("<button");
    // Under 0.01 KAIRO counts as none (the 0.01 minimum); exactly 0.01 is C2 again.
    expect(cardHtml({ m, w: wallet({ oldBalance: 1n }) })).toContain('data-state="C4"');
    expect(cardHtml({ m, w: wallet({ oldBalance: 10n ** 16n }) })).toContain('data-state="C2"');
  });
  test("before deposits open: the headline has no full stop, like every other headline", () => {
    const out = cardHtml({ m: migration({ phase: PHASE.Created, depositEnd: 0n }) });
    expect(out).toContain('data-state="NEW"');
    expect(seen(out)).toBe("Deposits haven't opened yet");
  });
  test("the 0.01 minimum: under 0.01 of the old token nothing is offered to send; a claim for deposited tokens keeps its button", () => {
    const dust = 4_200_000_000_000_001n;
    const b5 = cardHtml({ w: wallet({ oldBalance: dust }) });
    expect(b5).toContain('data-state="B10"');
    expect(seen(b5)).toBe("Nothing to deposit yet This wallet holds no KAIRO right now Your snapshot allows up to 421,112.09 KAIRO.");
    expect(b5).not.toContain("<button");
    const b9 = cardHtml({ w: wallet({ deposited: S - 7n, oldBalance: k(1n) }) });
    expect(b9).toContain('data-state="B8"');
    expect(seen(b9)).toBe("Deposited 421,112.08 KA KAIRO Claim opens here once available.");
    // Tokens already in the migration have no minimum: the claim stays, and its figure is "<0.01", never "0.00".
    const c = claims();
    const d1 = cardHtml({ m: c, w: wallet({ deposited: 3n, entitlement: 3n }) });
    expect(lt(seen(d1))).toContain("You can claim <0.01 KA KAIRO");
    expect(d1).toMatch(/<button[^>]*data-testid="action"[^>]*data-action="claim"/);
    const late = { kind: "ok", limit: S, available: S, capped: false, eligibility: [] } as LateState;
    const d4 = cardHtml({ m: c, w: wallet({ oldBalance: 9n }), late });
    expect(d4).toContain('data-state="D9"');
    expect(d4).not.toContain('data-testid="action"');
    // Exactly 0.01 counts.
    const cent = cardHtml({ w: wallet({ oldBalance: 10n ** 16n }) });
    expect(cent).toContain('data-state="B5"');
    expect(seen(cent)).toContain("You can deposit 0.01 KA KAIRO");
    expect(cent).toMatch(/<button[^>]*data-testid="action"[^>]*data-action="deposit"/);
    for (const screen of [b5, b9, d1, d4, cent]) expect(seen(screen)).not.toMatch(/(^| )0\.00( |$)/);
  });
  test("a send for a true zero is drawn but can't be pressed, and says why", () => {
    const c = card({ w: wallet({ oldBalance: S }) });
    const b = c.view.button!;
    expect(b.kind).toBe("send");
    const zero = neverSendZero({ ...c.view, figure: { raw: 0n, token: "old", text: "0.00" }, button: { kind: "send", action: "deposit", amount: 0n, text: "Deposit all" } });
    expect(zero.button).toMatchObject({ kind: "send", amount: 0n, disabled: true });
    expect(zero.signs).toEqual([]);
    const out = html(h(WalletCard, { ...c, view: zero }));
    expect(out).toMatch(/<button[^>]*data-testid="action"[^>]* disabled=""/);
    expect(seen(out)).toBe("You can deposit 0.00 KA KAIRO You claim the new token once available. Deposit all Nothing to send from this wallet.");
    // With a red line in the note's place (the burn date, a failed send) the reason is still printed, above it.
    const red = html(h(WalletCard, { ...c, view: { ...zero, redLine: "Unclaimed tokens are burned on Mar 17, 15:00 UTC." } }));
    expect(seen(red)).toBe("You can deposit 0.00 KA KAIRO You claim the new token once available. Deposit all Nothing to send from this wallet. Unclaimed tokens are burned on Mar 17, 15:00 UTC.");
    expect(seen(html(h(WalletCard, { ...c, view: zero, error: "You rejected the request in your wallet. Nothing was sent." })))).toContain("Deposit all Nothing to send from this wallet. You rejected the request");
    // A live button with a red line prints the red line alone, as before.
    expect(html(h(WalletCard, { ...c, view: { ...c.view, redLine: "x" } }))).not.toContain("dead-reason");
    // A live amount is left exactly as it was.
    expect(neverSendZero(c.view)).toBe(c.view);
    expect(html(h(WalletCard, c))).not.toMatch(/<button[^>]*data-testid="action"[^>]* disabled/);
  });
  test("D1: the new token's own contract box, and Claim", () => {
    const out = cardHtml({ m: claims(), w: wallet({ deposited: S, entitlement: k(482_709n, 47n) }) });
    expect(seen(out)).toBe("You can claim 482,709.47 KA KAIRO KA $KAIRO New contract 0xfbeEE6AF672c620DCafEa34B74ae5e81c245c1bD Claim");
    // Both logos in the claim card are the new token's own, never the old token's.
    expect(count(out, new RegExp(`data-token="${NEW}"`, "g"))).toBe(2);
    expect(out).not.toContain(`data-token="${OLD}"`);
    expect(out).toContain(`href="${EXPLORER}/address/${NEW}"`);
    expect(out).toContain('aria-label="Copy the new contract address"');
  });
  test("D13: the burn date in red under Claim", () => {
    const out = cardHtml({ m: claims({ now: BURN_AT - 9n * DAY }), w: wallet({ deposited: S, entitlement: k(482_709n, 47n) }) });
    expect(seen(out)).toMatch(/Claim Unclaimed tokens are burned on Mar 17, 15:00 UTC\.$/);
    expect(count(out, /class="red-line"/g)).toBe(1);
  });
  test("D3: claimed, Trade on Argus as a link to the new token's page, View transaction", () => {
    const out = cardHtml({ m: claims(), w: wallet({ deposited: S, claimed: true }), session: { claimTx: TX } });
    expect(seen(out)).toBe("Claimed 482,709.47 KA KAIRO The tokens are in your wallet. KA $KAIRO New contract 0xfbeEE6AF672c620DCafEa34B74ae5e81c245c1bD Trade on Argus View transaction");
    expect(out).toContain(`href="${SITE}/token/${NEW}"`);
    expect(out).not.toContain('data-testid="action"');
  });
  test("D4 says nothing of why or how: the same card as D1", () => {
    const out = cardHtml({ m: claims(), w: wallet({ oldBalance: S }), late: { kind: "ok", limit: S, available: S, capped: false, eligibility: [] } });
    expect(out).toContain('data-state="D4"');
    expect(seen(out)).toBe("You can claim 362,032.10 KA KAIRO KA $KAIRO New contract 0xfbeEE6AF672c620DCafEa34B74ae5e81c245c1bD Claim");
  });
  test("D9, D15, D16", () => {
    expect(seen(cardHtml({ m: claims() }))).toBe("Nothing to claim This wallet has nothing to claim KA $KAIRO New contract 0xfbeEE6AF672c620DCafEa34B74ae5e81c245c1bD Trade on Argus");
    expect(seen(cardHtml({ m: claims(), w: wallet({ oldBalance: S }), late: { kind: "loading" } }))).toBe("Almost ready Preparing your claim");
    expect(seen(cardHtml({ m: claims({ lateReserve: 0n }), w: wallet({ oldBalance: S }), late: { kind: "ok", limit: S, available: S, capped: false, eligibility: [] } }))).toBe("Nothing to claim Everything set aside has been claimed");
  });
  test("D10 and D11", () => {
    expect(seen(cardHtml({ m: claims(), subject: { kind: "none" }, w: null, eligibility: null }))).toBe("Claims are open Claim your new KAIRO Connect wallet Check");
    expect(seen(cardHtml({ m: claims(), subject: { kind: "checked", address: HOLDER }, w: wallet({ deposited: S, entitlement: k(482_709n, 47n) }) }))).toBe("This wallet can claim 482,709.47 KA KAIRO Connect wallet to claim Check");
  });
  test("E1, E2, E3 and F1", () => {
    const m = migration({ phase: PHASE.Cancelled });
    expect(seen(cardHtml({ m, w: wallet({ deposited: S }) }))).toBe("You can take back 421,112.09 KA KAIRO This migration was cancelled. Refund");
    expect(seen(cardHtml({ m, w: wallet({ deposited: S, refunded: true }), session: { refundTx: TX } }))).toBe("Refunded 421,112.09 KA KAIRO The tokens are back in your wallet. View transaction");
    expect(seen(cardHtml({ m }))).toBe("Cancelled This migration was cancelled This wallet has nothing to take back.");
    expect(seen(cardHtml({ m: claims({ now: BURN_AT }) }))).toBe("Ended This migration has ended Claims closed on Mar 17, 15:00 UTC. KA $KAIRO New contract 0xfbeEE6AF672c620DCafEa34B74ae5e81c245c1bD Trade on Argus");
  });
  test("while the page is still reading, a skeleton; a reading problem is one red sentence", () => {
    const out = cardHtml({ verdict: "checking" }, { problem: "The page can't reach the chain." });
    expect(out).toContain('data-state="WAIT"');
    expect(seen(out)).toBe("The page can't reach the chain.");
  });
  test("a flagged new symbol is said in red inside the New contract box", () => {
    const p = card({ m: claims(), w: wallet({ deposited: S, entitlement: k(1n) }) });
    const out = html(h(WalletCard, { ...p, fresh: { ...p.fresh!, flagged: "Warning: flagged." } }));
    expect(out).toMatch(/data-testid="new-contract".*Warning: flagged\./);
  });
});

describe("under the card", () => {
  const facts = (m: MigrationState) => pageData({ m, migration: MIGRATION, file: FILE, snapshotAt: BigInt(Date.UTC(2026, 11, 1, 19, 0) / 1000), cancelledAt: null, usdcMigrated: 22_976_280_000n });
  const page = (m: MigrationState, over: Partial<ViewInput>, extra: Partial<MigrationPageProps> = {}): MigrationPageProps => {
    const pd = facts(m);
    const c = card({ m, ...over });
    return { back: { href: "/", onClick: () => undefined }, title: { ticker: "KAIRO", logo: c.old!.logo }, titleFallback: "0xe704...5F1D", badge: pd.badge, countdown: null, steps: pd.steps, card: c, progress: pd.progress ?? undefined, details: { data: pd.details, addressHref: (a) => `${EXPLORER}/address/${a}` }, questions: pd.questions, ...extra };
  };

  test("B4's page, in the design's order, with everything closed", () => {
    const out = html(h(MigrationPage, page(migration(), { w: wallet({ oldBalance: S }) })));
    expect(seen(out)).toBe(
      "Migrations KA $KAIRO Deposits open Deposit Until Dec 15 Migrate After deposits close Claim For 90 days " +
        "You can deposit 421,112.09 KA KAIRO You claim the new token once available. Deposit all Deposits are final. The Argus Safe can cancel before the pool migrates. Every depositor then gets a full refund. " +
        "Deposited so far 23.1% 181.3M of 785.0M KAIRO · 1.34K 1.34K holders Details Questions " +
        "Can I get my KAIRO back after depositing? Who can deposit? What do I get? What if I don't deposit in time? Who holds the funds while the pool migrates?",
    );
    expect(out).toContain('data-dot="green"');
    expect(count(out, /aria-expanded="true"/g)).toBe(0);
    expect(out).toContain('href="/"');
  });
  test("claims: no progress card, done steps with the share and the USDC, three questions", () => {
    const out = seen(html(h(MigrationPage, page(claims(), { w: wallet({ deposited: S, entitlement: k(482_709n, 47n) }) }))));
    expect(out).toContain("Claims open Deposit 50.0% deposited Migrate 23.0K USDC Claim Until Mar 17 You can claim");
    expect(out).not.toContain("Deposited so far");
    expect(out).toMatch(/Details Questions Is there a deadline to claim\? How is my amount worked out\? I didn't deposit\. Can I still claim\?$/);
  });
  test("can't verify: the red badge and the Stop card, and nothing read from the contract", () => {
    const c = card({ verdict: "hard" });
    const out = html(h(MigrationPage, { back: { href: "/", onClick: () => undefined }, title: null, titleFallback: "0xe704...5F1D", badge: CANT_VERIFY_BADGE, countdown: null, steps: null, card: { ...c, old: null }, details: null, questions: [] }));
    expect(seen(out)).toBe("Migrations 0xe704...5F1D Can't verify Stop This page can't verify the migration contract Don't deposit or sign anything here.");
    expect(out).toContain('data-dot="red"');
    for (const id of ["steps", "progress", "details", "questions", "countdown"]) expect(out).not.toContain(`data-testid="${id}"`);
  });
  test("can't verify, with the build's pinned ticker (owner ruling, 2026-11-22): the logo and $KAIRO in the title, and still nothing read from the contract", () => {
    const c = card({ verdict: "hard" });
    const out = html(h(MigrationPage, { back: { href: "/", onClick: () => undefined }, title: pinnedToken({ ticker: "KAIRO" }), titleFallback: "0xe704...5F1D", badge: CANT_VERIFY_BADGE, countdown: null, steps: null, card: { ...c, old: null }, details: null, questions: [] }));
    expect(seen(out)).toBe("Migrations KA $KAIRO Can't verify Stop This page can't verify the migration contract Don't deposit or sign anything here.");
    expect(out).not.toContain("0xe704...5F1D");
    expect(out).toContain('data-dot="red"');
    expect(out).toContain('data-tone="stop"');
    expect(out).not.toContain("<button");
    for (const id of ["steps", "progress", "details", "questions", "countdown", "figure", "new-contract", "action"]) expect(out).not.toContain(`data-testid="${id}"`);
  });
  test("Details: closed until opened; then the rows and the contracts with copy and explorer buttons", () => {
    // The design's rate, 1.1463 new for each old, exactly.
    const d = facts(claims({ rateWad: 11_463n * 10n ** 14n })).details;
    const closed = html(h(Details, { details: d, addressHref: () => null }));
    expect(seen(closed)).toBe("Details");
    const open = html(h(Details, { details: d, addressHref: (a) => `${EXPLORER}/address/${a}`, initialOpen: true }));
    expect(seen(open)).toBe("Details Deposited 392.5M KAIRO Eligible 785.0M KAIRO Holders in the snapshot 1,341 Snapshot Dec 1, 19:00 UTC Migrated 22,976.28 USDC Rate 1.1463 new per old KAIRO Old contract 0x3EAd...D3EA New contract 0xfbeE...c1bD Migration contract 0xe704...5F1D");
    expect(count(open, /data-testid="copy"/g)).toBe(3);
    expect(count(open, /data-testid="explorer"/g)).toBe(3);
    const early = html(h(Details, { details: facts(migration()).details, addressHref: () => null, initialOpen: true }));
    expect(seen(early)).toBe("Details Snapshot Dec 1, 19:00 UTC Old contract 0x3EAd...D3EA Migration contract 0xe704...5F1D");
  });
  test("Questions: none open at first, and one answer at a time", () => {
    const qs = facts(migration()).questions;
    // A closed answer is on the page, hidden and empty, so its question's aria-controls names an element that exists.
    const OPEN = /class="answer" id="[^"]*">/g;
    const closed = html(h(Questions, { questions: qs }));
    expect(count(closed, OPEN)).toBe(0);
    expect(count(closed, /class="answer" id="[^"]*" hidden=""><\/p>/g)).toBe(qs.length);
    for (const [, id] of closed.matchAll(/aria-controls="([^"]*)"/g)) expect(closed).toContain(`id="${id}"`);
    const out = html(h(Questions, { questions: qs, initialOpen: 3 }));
    expect(count(out, OPEN)).toBe(1);
    expect(count(out, /aria-expanded="true"/g)).toBe(1);
    expect(seen(out)).toContain("What if I don't deposit in time? You can still claim once the new token is available, at 75% of the depositors' rate.");
    expect(html(h(Questions, { questions: [] }))).toBe("");
  });
  test("Burn what's left: closed; opened it is a tick box and the red button, armed only by the tick", () => {
    const f2 = burnView(claims({ now: BURN_AT }))!;
    const base = { view: f2, confirmed: false, onConfirm: () => undefined, busy: false, error: null, onBurn: () => undefined, connected: true, onConnect: () => undefined, txHref: null };
    expect(seen(html(h(BurnSection, base)))).toBe("Burn what's left");
    const open = html(h(BurnSection, { ...base, initialOpen: true }));
    expect(seen(open)).toBe("Burn what's left Burn every unclaimed token, for good Burn");
    expect(open).toMatch(/<button[^>]*class="btn btn-main btn-sell"[^>]*disabled=""/);
    expect(open).toContain('type="checkbox"');
    const armed = html(h(BurnSection, { ...base, confirmed: true, initialOpen: true }));
    expect(armed).not.toMatch(/btn-sell"[^>]* disabled=""/);
    expect(armed).toMatch(/btn-sell"[^>]*aria-disabled="false"/);
    const f3 = burnView(claims({ phase: PHASE.Burned, now: BURN_AT }), { burnTx: TX })!;
    const done = html(h(BurnSection, { ...base, view: f3, txHref: `${EXPLORER}/tx/${TX}`, initialOpen: true }));
    expect(seen(done)).toBe("Burn what's left Everything left was burned View transaction");
    expect(done).not.toContain("checkbox");
    // Before claims close there is no burn section at all (U20).
    expect(burnView(claims())).toBeNull();
  });
  test("the section kept from v1 for a migration that was never migrated", () => {
    expect(seen(html(h(CancelSection, { busy: false, error: null, onCancel: () => undefined })))).toBe("Cancel this migration");
  });
});

describe("start screen", () => {
  const m = migration();
  const pd = pageData({ m, migration: MIGRATION, file: FILE, snapshotAt: null, cancelledAt: null, usdcMigrated: null });
  const view = resolveWalletView(input({ m, w: wallet({ oldBalance: S }) }));
  const logo = logoFor(OLD, { symbol: "KAIRO", onChain: null, gateway: null });
  const row = { link: { href: `/m/${MIGRATION}`, onClick: () => undefined }, token: { ticker: "KAIRO", logo }, address: null, badge: pd.badge, line: rowLine(view, { old: "KAIRO", fresh: null }), share: pd.share, countdown: { anchor: { chainNow: m.now, at: 0 }, target: pd.countdown!.target, label: pd.countdown!.label, redFrom: null, frozen: m.now }, closed: pd.closed, button: rowButton(pd.stage) };

  test("A1: title, tabs with counts, one row that is one link", () => {
    const out = html(h(StartView, { active: "live", counts: { live: 1, claim: 0, ended: 0 }, onTab: () => undefined, empty: false, children: h(Row, row) }));
    expect(seen(out)).toBe("Migrate Move your tokens to a new launch on Argus. Live 1 Claim 0 Ended 0 KA $KAIRO Deposits open You can deposit 421,112.09 KAIRO Deposited 23.1% 10 d 10 h 23 m 07 s until deposits close Deposit");
    expect(count(out, /<a /g)).toBe(1);
    expect(out).toContain(`href="/m/${MIGRATION}"`);
    // The row's button is part of the link: it is not a button and sends nothing.
    expect(count(out, /<button/g)).toBe(3);
    expect(out).toMatch(/role="tab"[^>]*aria-selected="true"[^>]*data-testid="tab-live"/);
  });
  test("A2: not connected, the row drops the personal line", () => {
    expect(seen(html(h(Row, { ...row, line: null })))).toBe("KA $KAIRO Deposits open Deposited 23.1% 10 d 10 h 23 m 07 s until deposits close Deposit");
  });
  test("A4: an ended row says when it closed and offers View", () => {
    const e = claims({ now: BURN_AT });
    const epd = pageData({ m: e, migration: MIGRATION, file: FILE, snapshotAt: null, cancelledAt: null, usdcMigrated: null });
    expect(seen(html(h(Row, { ...row, badge: epd.badge, line: null, share: epd.share, countdown: null, closed: epd.closed, button: rowButton(epd.stage) })))).toBe("KA $KAIRO Ended Deposited 50.0% Closed Mar 17 View");
  });
  test("A5: the empty tab, and counts only once known", () => {
    const out = html(h(StartView, { active: "claim", counts: { live: null, claim: null, ended: null }, onTab: () => undefined, empty: true, children: null }));
    expect(seen(out)).toBe("Migrate Move your tokens to a new launch on Argus. Live Claim Ended Nothing to claim right now.");
  });
  test("a migration the page can't verify is a badge and its own address in full, nothing else: not a link, no share, no countdown, no button", () => {
    const out = html(h(Row, { link: null, token: null, address: MIGRATION, badge: CANT_VERIFY_BADGE, line: null, share: null, countdown: null, closed: null, button: null }));
    expect(seen(out)).toBe(`Can't verify ${MIGRATION}`);
    expect(out).not.toContain("<a ");
    // With the build's pinned ticker the row names the token, and is still only that, the badge and the address.
    const named = html(h(Row, { link: null, token: pinnedToken({ ticker: "KAIRO" }), address: MIGRATION, badge: CANT_VERIFY_BADGE, line: null, share: null, countdown: null, closed: null, button: null }));
    expect(seen(named)).toBe(`KA $KAIRO Can't verify ${MIGRATION}`);
    expect(named).not.toContain("<a ");
    expect(named).toContain('data-unverified="true"');
    // A6: the address is whole, all 42 characters in one element that may wrap, and never the 6 + 4 short form.
    for (const row of [out, named]) {
      expect(row).toContain(`<p class="row-address mono" data-testid="row-address">${MIGRATION}</p>`);
      expect(row).not.toContain("...");
      expect(row).not.toContain("\u2026");
    }
  });
  test("a verified row prints no address", () => {
    expect(html(h(Row, row))).not.toContain("row-address");
  });
  test("the row's layout rules: the countdown and the button get a line of their own until three columns have room for them", () => {
    const css = readFileSync(fileURLToPath(new URL("../styles/app.css", import.meta.url)), "utf8");
    const block = (query: string) => {
      const at = css.indexOf(`@media (${query}) {`);
      expect(at, query).toBeGreaterThan(-1);
      return css.slice(at, css.indexOf("\n}\n", at));
    };
    // Three columns by default, with the countdown and button in the third.
    expect(css).toContain(".row { display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr) minmax(0, 1.1fr);");
    expect(css).toMatch(/\.row-end \{ grid-column: 3; [^}]*min-width: 0; \}/);
    // Also in three columns the pair may wrap, and the countdown may shrink and break between its groups: with larger browser text
    // (1024px at 125%) it otherwise ran left over the share, since a flex item that can't shrink spills out of a right-aligned line.
    expect(css).toMatch(/\.row-end \{ grid-column: 3; [^}]*flex-wrap: wrap;/);
    expect(css).toContain(".row-end .countdown { flex: 0 1 auto; min-width: 0; }");
    expect(css).toContain(".row-end .countdown-time { flex-wrap: wrap; }");
    // A ticker of the longest allowed length breaks inside the card instead of running out of it.
    expect(css).toMatch(/\.row-ticker \{ min-width: 0; [^}]*overflow-wrap: anywhere; \}/);
    // At 1023px and under they span the whole row under the token and the bar, and may wrap rather than run over anything.
    const mid = block("max-width: 1023px");
    expect(mid).toMatch(/\.row-end \{ grid-column: 1 \/ -1; [^}]*flex-wrap: wrap;/);
    expect(mid).toContain(".row { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);");
    // A phone: one column. The narrowest: the button takes its own full line.
    const phone = block("max-width: 640px");
    expect(phone).toContain(".row { grid-template-columns: minmax(0, 1fr);");
    expect(phone).toMatch(/\.row-end \{ grid-column: 1; /);
    expect(block("max-width: 359px")).toContain(".row-end .btn-row { flex: 1 1 100%; }");
    // A step's caption wraps at any width it does not fit, instead of running into the next step's (it did from 360 to 385px).
    expect(css).not.toContain(".step-caption { white-space: nowrap; }");
    // The media blocks come widest first, so the narrower one wins.
    expect(css.indexOf("@media (max-width: 1023px)")).toBeLessThan(css.indexOf("@media (max-width: 640px)"));
    expect(css.indexOf("@media (max-width: 640px)")).toBeLessThan(css.indexOf("@media (max-width: 359px)"));
    // The full address wraps anywhere instead of pushing the card wider.
    expect(css).toMatch(/\.row-address \{[^}]*overflow-wrap: anywhere;/);
  });
});

describe("the frame", () => {
  const site = argusSiteUrl(buildEnv());
  const connectButton = h(WalletButton, { state: { kind: "disconnected", connecting: false, wrongNetwork: false }, onConnect: () => undefined, onDisconnect: () => undefined, explorerHref: null });

  test("the header is the lockup, linking to the Argus site, and the wallet button; nothing else", () => {
    const out = html(h(Shell, { wallet: connectButton, year: 2026, children: null }));
    const header = /<header[\s\S]*?<\/header>/.exec(out)![0];
    expect(seen(header)).toBe("Connect wallet");
    expect(count(header, /<a /g)).toBe(1);
    expect(count(header, /<button/g)).toBe(1);
    expect(header).toContain(`href="${site}"`);
    expect(header).toContain('aria-label="Argus home"');
    expect(count(header, /<img /g)).toBe(1);
  });
  test("the footer is the site's, with absolute links in the site's order", () => {
    const out = html(h(Shell, { year: 2026, children: null }));
    const footer = /<footer[\s\S]*?<\/footer>/.exec(out)![0];
    expect(seen(footer)).toBe("Every idea gets a seat. Analytics Brandkit Docs For agents Terms Privacy © 2026 Argus. All rights reserved.");
    const hrefs = [...footer.matchAll(/href="([^"]+)"/g)].map((x) => x[1]);
    expect(hrefs).toEqual([site, ...footerLinks(site).map((l) => l.href), "https://x.com/arguspad", "https://t.me/argus_arc"]);
    for (const href of hrefs) expect(href).toMatch(/^https?:\/\//);
    expect(footer).toContain('aria-label="X"');
    expect(footer).toContain('aria-label="Telegram"');
    // Without a wallet button (the team view's frame) the header holds no button at all.
    expect(count(out, /<button/g)).toBe(0);
    expect(out).not.toContain("/team");
  });
  test("the wallet button: Connect wallet, the short address, Wrong network; the menu's three entries", () => {
    const noop = () => undefined;
    expect(seen(html(connectButton))).toBe("Connect wallet");
    const connected = html(h(WalletButton, { state: { kind: "connected", address: HOLDER, wrongNetwork: false }, onConnect: noop, onDisconnect: noop, explorerHref: null }));
    expect(seen(connected)).toBe("0xDcAD...56F5");
    expect(connected).toContain(`data-address="${HOLDER}"`);
    expect(connected).toContain('data-testid="wallet-address"');
    expect(seen(html(h(WalletButton, { state: { kind: "connected", address: HOLDER, wrongNetwork: true }, onConnect: noop, onDisconnect: noop, explorerHref: null })))).toBe("Wrong network");
    expect(seen(html(h(WalletButton, { state: { kind: "disconnected", connecting: true, wrongNetwork: false }, onConnect: noop, onDisconnect: noop, explorerHref: null })))).toBe("Connecting…");
    const menu = html(h(WalletButton, { state: { kind: "connected", address: HOLDER, wrongNetwork: false }, onConnect: noop, onDisconnect: noop, explorerHref: `${EXPLORER}/address/${HOLDER}`, initialOpen: true }));
    expect(seen(menu)).toBe(`0xDcAD...56F5 ${HOLDER} Copy address View on explorer Disconnect`);
  });
});

describe("wording, over everything rendered above", () => {
  const m = claims();
  const screens = [
    cardHtml({ w: wallet({ oldBalance: S }) }),
    cardHtml({ m, w: wallet({ oldBalance: S }), late: { kind: "ok", limit: S, available: S, capped: false, eligibility: [] } }),
    cardHtml({ m, w: wallet({ oldBalance: k(500_000n) }), late: { kind: "ok", limit: k(300_000n), available: k(300_000n), capped: true, eligibility: [] } }),
    cardHtml({ m, w: wallet({ oldBalance: k(100n), lateDeposited: S }), late: { kind: "ok", limit: S, available: 0n, capped: false, eligibility: [] } }),
    html(h(Questions, { questions: pageData({ m, migration: MIGRATION, file: FILE, snapshotAt: null, cancelledAt: null, usdcMigrated: null }).questions, initialOpen: 2 })),
    html(h(Shell, { year: 2026, children: null })),
    html(h(CancelSection, { busy: false, error: null, onCancel: () => undefined })),
  ].map(seen);

  test("a claim made after the deposit window is just a claim: nothing says so, and nothing names a fee or the pool's sale", () => {
    expect(screens[1]).toContain("You can claim 362,032.10");
    expect(screens[2]).toContain("You can claim 257,911.4");
    expect(screens[3]).toContain("Claimed 362,032.10");
    for (const s of screens) for (const r of [/\blate\b/i, /\bfees?\b/i, /\bsale\b/i, /\bsold\b/i, /portal/i, /\bbps\b/i, /penalty/i]) expect(r.test(s), `${JSON.stringify(s)} matches ${r}`).toBe(false);
  });
  test("no long dashes anywhere on screen", () => {
    const dash = new RegExp(`[${String.fromCharCode(0x2012)}-${String.fromCharCode(0x2015)}]`);
    for (const s of screens) expect(dash.test(s)).toBe(false);
  });
});
