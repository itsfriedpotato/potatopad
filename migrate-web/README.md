# migrate-web: Argus Migrate holder and team page v1

PRD v1.9 §9 (ruling DD5, M, 2026-11-15). A **reference implementation** for Potato to port into `arguspad`. This repo does not deploy it.

- **Holder view** (`/`): the phase and its countdowns, your snapshot balance and deposit, and the one action that fits the phase: deposit, refund, claim, or a late deposit-and-claim with minimums.
- **Team view** (`/team`), read-only: every immutable, phase and totals, the owner Safe (threshold, owners, modules), the source pool, and the runbook (PRD §5) as a checklist read on chain, with the next CLI command. It has no wallet, builds no transaction and signs nothing.

## Run it

Machine: any machine with Node 24 or later. From the repo root:

```
cd migrate-web
npm ci
cp .env.example .env.local    # then fill it in; .env.local is never committed
npm run dev                   # http://127.0.0.1:5173 (Vite picks another port if that one is taken)
npm run build                 # typecheck, then a static build in dist/
```

Configuration is **build time only** (`.env.example` lists it): `VITE_ARC_RPC_URL`, `VITE_MIGRATION_ADDRESS`, `VITE_SNAPSHOT_URL` (where `proofs.json` is published, Q11), `VITE_MIGRATION_DEPLOY_TX` (runbook step 3's hash: required, because the runtime code alone can't prove the contract's storage), `VITE_LATE_RANGE_TEXT` and `VITE_CARRY_OVER_TEXT` (the re-measured AA4 range and carry-over, from `npm run rehearse:live` on launch day: required, with no default), and optionally `VITE_ALLOWED_MODULES` (the plan file's `allowedModules`, for the team view). No URL is written in any file. A missing or malformed value stops the page with the reason.

**Network:** the page talks to exactly two places, the RPC and the snapshot URL. No analytics, no fonts or CDNs, no WalletConnect relay (wagmi's injected connector only), and viem's CCIP-read is off so a revert can't make it fetch a URL a contract names.

## Tests

```
npm test            # unit tests (vitest): proof verification, the safety checks, every error's sentence, config, the runbook
npm run e2e         # Playwright against a local arc-anvil fork of Arc; needs ARC_RPC_URL in the shell and Google Chrome
```

The e2e suite starts `e2e/fixture.ts`: arc-anvil (`~/.arc-foundry/v0.8.0-2/bin/arc-anvil`, or `ARC_ANVIL`) forked at block 31,489,000, reaching `ARC_RPC_URL` only through the tools' read-only relay (`tools/migrate-checks/scripts/arc-fork-node.ts`). On it, one ArgusMigration per state, each the build's own bytecode owned by the **pinned admin Safe** on the **live Portal 9 line**, with real KAIRO and its real pool. The Safe's calls go through its real `execTransaction` (`tools/migrate-checks/src/fork-sim.ts`: owners impersonated, `approveHash`, no key); the holders are real KAIRO holders found in recent Transfer logs, impersonated by the fork. The browser wallet is an injected EIP-1193 provider that sends to the fork (`e2e/helpers.ts`). No private key exists anywhere. One Vite dev server per state, on free ports. The quote parity case runs `late-quote` itself and compares raw units. Screenshots go to `docs/migrate/ui/`.

## What the page checks before it offers anything (PRD §9.2)

| Check | Where | Shared module (imported, not copied) |
|---|---|---|
| The RPC is chain 5042, and so is the wallet | `src/lib/safety.ts` `chainProblem`; again before each send in `src/lib/send.ts`, and viem's `writeContract` asserts the chain | |
| The migration's runtime is the audited build | `src/lib/safety.ts` `verifyMigration` / `migrationPinProblem` | `tools/migrate-checks/src/migration-code.ts` `isPinnedMigration` |
| Its `portal()` is the pinned Portal, its `owner()` the pinned Safe, no pending owner | same | `tools/migrate-checks/src/migration-checks.ts` `ARC_PORTAL`, `ARC_OWNER_SAFE`, `portalPinProblem`, `safePinProblem` |
| Always (page audit round 1, M-1): the deployment's provenance from `VITE_MIGRATION_DEPLOY_TX`, every immutable against R-13's Arc pins, V3's bounds, and the live line's Safe | same | `migration-checks.ts` `migrationProblem` |
| The snapshot file's root, block, token and chain are the contract's; **the root rebuilt from every leaf in the file equals the on-chain `merkleRoot()`**, so a deleted or zeroed entry can't tell a holder "not in the snapshot" (page audit round 1, M-2); the wallet's leaf and proof verify against the on-chain root | `src/lib/safety.ts` `checkEligibility` | `tools/migrate-checks/src/open-check-lib.ts` `parseSnapshot`, `standardRoot`, `standardLeaf`, `proofVerifies` |
| Names and symbols are plain text: React text nodes only, controls and bidi overrides stripped | `src/lib/text.ts` `plainText` | |
| The migration is re-checked before every send | `src/views/Holder.tsx` `useSend` | |

Every send is simulated first against the configured RPC (`src/lib/send.ts`), so a revert is a sentence before the wallet is asked. A receipt that doesn't arrive in 3 minutes is reported as possibly still landing, with its hash, and every action locks until the page is reloaded, so nothing is sent twice.

**The configured RPC must serve historical transactions and receipts** (the page reads the migration's deployment transaction on every check; an endpoint that prunes them refuses every action). **The configured RPC is trusted.** A malicious endpoint could answer the pin checks, the pools and the root falsely. Use an endpoint the team controls.

**Approvals are exact.** Deposit and late claim each approve the old token for exactly the amount being sent, never unlimited (`approveExact`).

**Late claims** take their quote from `tools/migrate-checks/src/late-quote-lib.ts` `quoteLateClaim`, the same function the `late-quote` CLI runs. `minUsdcOut` and `minNewOut` use a visible, editable slippage margin (100 bps per swap by default, 1,000 at most). The page re-quotes at the head right before sending; if the payout or the minimum fell, it shows the new quote and asks again. The deadline is the head's time plus 5 minutes. The 25% penalty (read from `latePenaltyBps`) and the AA4 range are shown with the quote, and the quote is also shown as a share of depositors' rate.

## Errors

Every revert the holder's calls can meet is decoded to a sentence (`src/lib/errors.ts`). Sources: all 44 custom errors in ArgusMigration's build ABI (a unit test fails if one lacks a sentence or a sentence is stale); Portal 9 at `da459cd1`, the code a late claim's buy runs through (`src/interfaces/IArgusV6TaxHook.sol`, `src/libraries/ArgusV6SwapCases.sol`, `ArgusV6SwapHandshake.sol`, `ArgusV6FeeMath.sol`, `src/ArgusV6Token.sol`); the Uniswap v4-core PoolManager errors a swap can raise, at the commit Portal 9 pins (`59d3ecf5`), with `WrappedError` unwrapped (round 8 T16: Arc USDC's `Error("Blocked address")` arrives inside it, `0x90bfb865`); OpenZeppelin v5's ERC-20 errors; and the string reverts of Uniswap V3 and Arc USDC. The hand-off pack's own error list is outside git, so this list is built from those sources; check it against the pack when porting.

## Warnings shown (PRD §5 step 4, W9, AA4)

The "What to know" panel shows every item of §5 step 4: deposits are final but the Safe can cancel before withdrawing; no minimum; the carry-over; "you can deposit up to your snapshot balance" (W9's wording, and never the false "tokens bought after the snapshot can't be deposited"); non-depositors keep far less and a late claim pays market value minus the penalty; the 2.5% fee; the 90-day burn; the custody window (AR-1); and the date `cancelStale` opens. AA4's range is in the same panel and beside every late quote. Within 14 days of `burnAt` a burn warning shows.

## Porting into arguspad: what must not change

1. **The verifications** in the table above, before any action and again before each send: the chain, the pinned code, the pinned Portal and Safe, no pending owner, **the deployment's provenance and immutables (`migrationProblem`, with the required deploy hash)**, **the whole file rebuilt to the on-chain root**, and the wallet's proof checked against the **on-chain** root (never the file's).
2. **The shared modules.** Import them from `tools/migrate-checks/src` (or vendor them byte for byte with a test that holds them equal); never re-implement the code pin, the Merkle leaf, or the late-claim math. `late-quote-lib.ts` is what `late-quote` runs, which is what the fork proofs hold to real swaps.
3. **Exact approvals.** Never `MaxUint256`, never an amount above what is being sent.
4. **`minOut` on every late claim**, from `quoteLateClaim` at the head, re-quoted right before sending, with a short deadline. Never send zero minimums.
5. **Reads through the configured RPC**, never through the wallet's provider, and no network destination beyond the RPC and the snapshot URL.
6. **Plain-text rendering** of anything a token contract returns.

Free to change: layout, styling, routing, the wallet connectors (if a connector adds network calls, list them), and copy, as long as every warning above is still shown.

## Layout

```
src/config.ts         build-time config, validated
src/lib/arc.ts        chain 5042, the read client (CCIP-read off)
src/lib/safety.ts     the checks above
src/lib/reads.ts      one consistent read of the migration and the wallet
src/lib/send.ts       simulate, chain check, send, receipt
src/lib/errors.ts     revert decoding
src/views/Holder.tsx  the holder view
src/views/Team.tsx    the read-only team view and the runbook
e2e/                  the fork fixture, the test wallet, the specs
```
