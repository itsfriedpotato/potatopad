# Portal 9 disclosures (for the site and the launch docs)

Plain-language texts that the site (Potato's `arguspad` port, spec G5) and the launch docs show to users. Each states
facts recorded in this repo, with its source. The site and the docs may shorten a text but must keep its facts.

## D-1. Uniswap's protocol fee is switched on for Arc (C9; M, 2026-10-12: disclose and monitor)

**Text for the site and the launch docs:**

> Portal 9 pools run on Uniswap v4. Uniswap v4 has its own "protocol fee", which Argus does not control and cannot
> turn off. On Arc it is switched on: since 5 October 2026 a fee controller can charge up to 0.1% of each swap, per
> direction, on any Uniswap v4 pool on Arc, including Argus pools. It has already set fees between 0.0125% and 0.1% on
> some Arc pools. If it sets one on a Portal 9 pool:
> - **when you buy**, the protocol fee is charged on top of the token's buy tax: you receive slightly fewer tokens
>   (about 0.1% fewer at the maximum), and the creator's tax is unchanged;
> - **when you sell**, the protocol fee is taken from the tokens you sell before the swap, so you receive slightly
>   less, and the tax paid to the creator and holders is slightly smaller.
>
> The protocol fee is collected by that fee controller, not by Argus, the creator or holders. Argus monitors Arc for
> protocol-fee changes on Portal 9 and Portal 8 pools.

**When the last sentence holds, and may be published (AF-24, AF-38; P9 audit final changes, 2026-10-16; `R2 J5`,
`R2 J6`).** "Argus monitors …" is true only while the keeper runs in a configuration that watches both pool sets and
can deliver an alert. `R2 J5` found that these conditions were not required together; AF-24 (CONFIRMED by M,
2026-10-16) makes the code guarantee them rather than the text hedging them.

1. **The keeper enforces five operating conditions** (keeper branch `portal9/audit-final-1-keeper`, `441e3814`;
   `keeper/HANDOFF.md`, "Disclosure D-1's five operating conditions"). Every crank mode refuses to start without a valid
   alert webhook, and the hand-off check (`scripts/handoff-check.ts`) fails, naming each missing one, unless all five
   hold:

   | # | Condition | Why D-1 needs it |
   |---|---|---|
   | 1 | `webhook`: a valid alert webhook (`operations.json` `webhookFile`) | the alerts are the monitoring |
   | 2 | `p9-module-on`: `p9.yaml` `mode: MONITOR` or `CRANK` | the protocol-fee watch (C9) runs inside the Portal 9 monitor |
   | 3 | `p9-deployment`: `p9.yaml` params bind the Portal 9 deployment (the Portal, the line, `deploymentBlock`, `floorRaw`) | Portal 9 pools are known only from the deployment |
   | 4 | `p9-monitor`: `p9MonitorFile` set, with a valid monitor policy | the monitor the watch runs in is built from it |
   | 5 | `p8-source`: `p8.yaml` (any mode, `OFF` included) with `params.portal` and `params.fromBlock` | Portal 8 pools are discovered for the watch |

   So the hand-off check can pass only once Portal 9 is deployed and configured (conditions 2–4 need its addresses).
2. **The site publishes the sentence only while the keeper's `/status` `c9` shows all four of** (site spec §4,
   re-audit RA-S-2, audit round 2 R2-S-5): `c9.watching: true`; a Portal 8 source (`c9.p8.source` not `none`); a
   complete census (`c9.p8.census.complete: true`); and **every known pool's fee read, `c9.feeRead.pending == 0`**
   (restored by AF-38: it was in RA-S-2's recommendation and dropped when the gate was written; until it is 0, a pool
   already carrying a fee may not have been checked). Check it before publishing, and again whenever the keeper's
   Portal 9 or Portal 8 configuration changes.

**Facts behind it:**

| Fact | Value | Source |
|---|---|---|
| Arc's PoolManager | `0x8366a39CC670B4001A1121B8F6A443A643e40951` | `test/fullline/fork/FullLineForkBase.sol` |
| Protocol-fee controller | `0x2f2bd3F43880b9644211f16d861b0672aaB23782` (a contract), set by the PoolManager's owner at block **24,430,314** (2026-10-05) | read live 2026-10-12, `SESSION_LOG.md` (ab); spec v2.30 §0.22 C9 |
| At the fork pin 23,926,200 | no controller | `test_fork_v4ProtocolFee` |
| Fees set so far | 19 `ProtocolFeeUpdated` events in blocks 24,430,314–24,730,313, **125 to 1,000 pips per direction** (1,000 pips = 0.1%, the v4 maximum) | `SESSION_LOG.md` (ab) |
| Blocks 24,730,314 → 25,673,989 | **Verified 2026-10-12, session (ad)**: 3 more `ProtocolFeeUpdated` (`rpc.mainnet.arc.io`, 944 ranges of 1,000 blocks, 31 waits of 60 s on HTTP 429): block 24,744,811 pool `0xa04f…9917` 500 / 500 pips (native USDC / `$TABL`, fee 0.30%, no hook); 25,078,395 pool `0xca93…d0ea` 400 / 400 (native USDC / `STOCK`, 0.25%, no hook); 25,622,238 pool `0xae7b…b05b` 400 / 400 (native USDC / `HPCANARY`, 0.25%, no hook). Keys read from Arc's PositionManager `poolKeys` and re-hashed to each id. ~~**not verified**~~: `rpc.mainnet.arc.io` answered `eth_getLogs` with HTTP 403 ((ab)); one try on `rpc.drpc.mainnet.arc.io` (2026-10-12, session (ac)) was refused, HTTP 400 "ranges over 10000 blocks are not supported on free plan" (head 25,633,073) | `SESSION_LOG.md` (ab), (ac) |
| Which pools carry a fee (Portal 8's included) | not established for 24,430,314–24,730,313 (19 events, pools not identified); from 24,730,314 to 25,673,989: **none is a Portal 9 or Portal 8 pool** (all three are hookless static-fee pools; Portal 8 pools carry `ArgusV5TaxHook`, Portal 9 pools their own hook and the dynamic-fee flag, `ArgusV4Portal`'s are 1% / spacing 200; Portal 9 is not deployed) | spec v2.30 §0.22 C9; `SESSION_LOG.md` (ad) |
| Measured effect on a Portal 9 pool at 0.1% / 0.1% (EURC launch, Arc fork, both orderings) | buy of 100 EURC at a 3% buy tax: tax unchanged (3,000,000 raw), ~0.096% fewer tokens (97,000 raw EURC accrued to the protocol); sell of half at a 5% sell tax: tax 2,476,288 → 2,471,340 raw, quote out 147,049,466 → 146,955,454 raw | `test/p1d/fork/ArgusV6P1dFork.t.sol::test_fork_v4ProtocolFee` (NatSpec and log) |
| Why Argus cannot stop it | the hook overrides only the LP fee (to 0, R-HOOK-1); the protocol fee is the PoolManager's | spec v2.30 §15 "Uniswap v4 protocol fee", §0.21 item 7 |
| **Exact-output buys (run A15, 2026-10-26; Andrew's round-6 R5)** | on an exact-output buy with a protocol fee on, the tax also covers the protocol fee (at most 0.001% of the buy): the trader pays it inside the tax, not on top of it; the text above ("on top of the token's buy tax") describes the exact-input buy the site routes. The spec's §15 paragraph says so at the next bump | round 6 (2026-10-24 to 26), recorded in `audit/P9_AUDIT_FINAL_CHANGES.md` AF-225 |

**Monitoring (owner: the keeper).** An alert on every `ProtocolFeeUpdated(PoolId indexed id, uint24 protocolFee)`
(topic0 `0xe9c42593e71f84403b84352cd168d693e2c9fcd1fdbcc3feb21d92b43e6696f9`, `cast keccak`) from Arc's PoolManager whose
`id` is a Portal 9 or a Portal 8 pool, and on `ProtocolFeeControllerUpdated`. Built in the keeper window (not here).
~~Until the keeper scans it, the range 24,730,314 → head is unverified.~~ **AF-38 (2026-10-16):** the facts table above
verifies 24,730,314 → 25,673,989 (session (ad)); until the keeper scans it, the range **25,673,990 → head** is
unverified (the keeper checks every pool's current fee when it first learns the pool, and alerts on every later
update).

## D-2. A wallet on Circle's USDC blocklist cannot be paid until it is unblocked (round-6 O4; run A15, 2026-10-26)

**Text for the site and the launch docs:**

> Portal 9 pays out in USDC and in the other quote tokens on Arc. Circle keeps a blocklist for USDC on Arc, and Arc
> enforces it on every USDC move. If your wallet is on that list, USDC cannot move to it or from it: you cannot withdraw
> a takeover deposit or claim your dividends, and nobody can move them for you, not Argus, not the token's creator, not
> the Argus Safe. Nothing is lost: what you are owed stays recorded, and once Circle unblocks the wallet everything is
> paid in full. The same holds for a creator's payout wallet and for Argus's own fee wallets.

**Facts behind it:**

| Fact | Value | Source |
|---|---|---|
| Arc's USDC blocklist | enforced at runtime on every move: a `transfer` or `transferFrom` whose sender or recipient is blocklisted reverts (state rolls back, the gas is consumed); a transaction from a blocklisted sender is rejected by the RPC node before the mempool; `Blocklisted` / `UnBlocklisted` events on the USDC contract `0x3600…0000` publish the list | docs.arc.io: Concepts > Execution layer (the Native Coin Control precompile `0x1800…0001`, "address blocklist for the native coin"), Integrate > Wallet integration, Infrastructure > "Monitor Blocklist Compliance" |
| The revert a payout sees | ~~`Error("Blacklistable: account is blacklisted")`~~ **corrected in round 8 (T16, 2026-11-06):** Arc's USDC refuses a blocklisted recipient with `Error("Blocked address")`, not FiatToken's text (keeper `ar5.ts` matches it since B16 `dbd58bd8`, AF-359). An escrow payout bubbles it raw by SafeERC20 out of the Portal 9 call (`src/ArgusV6Escrow.sol:570`); when v4's PoolManager moves the token to that recipient (a `take`), v4 wraps it in `WrappedError` (`0x90bfb865`) with the token as the first argument and `transfer` as the selector, so a decoder unwraps it (round 8 T8: the keeper's wrapped case is on `fix/r8-keeper`). The keeper decodes it as AR-5 and raises `p9:ar-5:<target>` (warn) with the leg, the payer and the recipient, holds the target unsimulated for about an hour and never sends it; it resolves when a later simulation proves | keeper run B13 `ea1caab6`; spec v2.32 §15 risk register AR-5 |
| Why nothing is lost | every payout is a pull from the launch's escrow against a recorded entitlement (ESCROW-01; lane entitlements = share × receipts − drawn); a failed payout changes nothing; the takeover deposit stays in the desk's application record | spec v2.32 §6 escrow, R-CTO-4 / R-CTO-5 |
| Measured by round 6 (2026-10-24 to 26, Arc fork) | a blocklisted wallet could not withdraw its takeover deposit or its dividends, and nothing could move them for it; after unblocking everything was paid in full | Andrew's round-6 report, O4 (`audit/P9_AUDIT_FINAL_CHANGES.md` AF-213) |
| The line's own wallets | a launch fee above zero with a blocklisted fee router stops every launch: the Safe sets the fee to zero or moves the router (O5; runbook §6.6, a rule for any later `setLaunchFee`); native dust sweeping hands a blocked team share to the buyback leg (under a millionth of a dollar; R9) | round-6 O5, R9 (AF-214, AF-229) |
| How the site shows it | the text above on the claim, dividend and takeover pages, and in the launch docs; the site may test a wallet with `isBlacklisted(address)` on `0x3600…0000` before a claim and show the line when it is true | `handoff/OPEN_QUESTIONS_FOR_POTATO.md` Q-29 |
