# Portal 9 implementation review (2026-10-08): decisions and follow-ups

**Source:** the "Portal 9 Implementation Review" artifact (claude.ai, 2026-10-08), items I1–I13.
**Scope of that review:** PR #143 only (contracts, head `0105ca95`, branch `codex/argus-portal9-integration`), checked
against spec v2.28, the decisions register, the internal audit record, the deploy tooling and M's rulings from the v1.5,
v2 and v2.8 reviews. Keeper (#142) and site (#144) were not covered.
**Its verdict:** no Critical finding. Checked and holding:
- the one-signature launch;
- the fee machine and ERC-6909 booking;
- the outside-liquidity gate;
- crank fairness with the θ/2 per-block bound;
- the escrow accounting identity;
- the salts;
- the takeover desk;
- the fee router.

The review's own build and test runs were still pending when it was written.

**Spot-check (M's coordinator, 2026-10-08):** five of the review's claims were verified against the code at `0105ca95`
and all were accurate:
- `IArgusLockVault` is marked "!!! PLACEHOLDER !!!";
- the lock subtraction `before - balanceOf` at `ArgusV6LaneExecutor.sol:389` underflows if the vault returns tokens;
- `ArgusV6LineControl`'s constructor never sets `launchesPaused`;
- XAUM and GBPA are `admitAtDeploy = false` (`Portal9ArcConstants.sol:96,99`);
- `MIN_PRICE_READ_GAS_CAP = 120_000` (`ArgusV6QuoteRegistry.sol:39`).

This document stands alone. It covers only this review.

---

## Key realization

**The contracts will change before deploy regardless, because of the lock vault (I1).** The lane executor is immutable
and coded against a placeholder vault interface, and Redbullish's vault does not exist yet (R-LV-1 OPEN). Once his
interface is final, the executor's `_lock` path must be rewritten. That is a contract change and an audit delta in any
case.

**Consequence:** every cheap contract fix this review proposes should land in that **same single contract change**, so
there is one re-audit delta instead of several. See §3.

**Critical path:** Redbullish's final interface, and his answer to **R-LV-1 question 2**: does the vault need per-launch
lock terms? A "yes" also means adding lock terms to `LaunchParams` and the terms hash, so the Portal changes too.

---

## 1. Decisions for M

| # | Item | Question | Recommendation | M's call |
|---|---|---|---|---|
| D1 | **I2 — XAUM and GBPA** | The register (DR-OPS-10/11, spec §0.10 Q2/Q3) excludes both at deploy, on a price-impact test and a trade-count test. Your rulings (rows 4, 5, 12) say admit both, and that the only test is price-pool liquidity of $30k–$50k. Both clear it: XAUM pool $289,232, GBPA pool $161,122. Spec line 1300 still states the liquidity-only rule. Which stands? | Follow the original ruling: admit all seven at deploy. Change `admitAtDeploy` for both, the checker's count of 5 (`CheckPortal9.s.sol:303`), §0.10 and DR-OPS-10/11. Script and config only, no contract change. (The Safe can also admit them later.) | |
| D2 | **I3 — creator of record blocks takeovers** | A launcher who is no longer a payee can claim (even 0) every ~2.9 days and make every `desk.approve` revert `PayeeStillActive`, forever. No Safe action clears it (`recoverLeg` moves the payee, not the creator of record). The same applies if the launcher's key is stolen. Options: (a) Safe-only `clearCreatorOfRecord(token)`, allowed only when the creator of record isn't a current payee, with an event; (b) stop counting its claims after N days as a non-payee; (c) accept it and correct R-CR-1b. | **(a)**, in the single contract change. If no contract change happens: (c), and rewrite R-CR-1b. | |
| D3 | **I4 — identity drain with no detection** | Option A puts 2 of the 3 signing keys in one service. A breach can sign a claim for every identity to any recipient in one transaction. It closes reassign for good and refreshes activity, which blocks takeovers. At launch there is no monitor (R-ID-11, a MUST, is deferred), no alerts (DR-S-09), no threshold (DR-S-10), no cold-key flag (DR-S-29), and no check that the hot keys aren't Safe owners (DR-D-08). Options: split the keys before unpause (`setSignerSet`, no redeploy); ship the R-ID-11 monitor (with signer recovery and pause path) before unpause; or accept it explicitly in §15 with corrected mitigations. | **Before launches unpause, Potato either splits the keys across independent services, or the monitor ships.** Don't unpause with neither. Send this to Potato. | |
| D4 | **I11 row 18 — testnet first** | Your ruling: test on Arc testnet before mainnet. The register (DR-D-23) replaced it with an anvil fork, and the deploy scripts refuse any chain except 5042, so a testnet run is impossible as built. | Decide whether a testnet run is still required. If yes: allow the testnet chain id in the scripts, and confirm Arc testnet has Uniswap v4 and price pools. If no: confirm DR-D-23. | |
| D5 | **I11 row 21 — verification coverage** | Your ruling: Sourcify, Blockscout and Etherscan, at 10–20× volume. The register (DR-OPS-13) has Etherscan only, by hand, with no Sourcify path in `tools/`. Spec §10 step 5 still requires Sourcify. | Confirm Etherscan-only for launch and drop Sourcify from §10, or commission a Sourcify submit tool. | |
| D6 | **I11 row 8 — what counts as activity** | Your ruling: claims by the launcher and all fee recipients count. Narrowed by DR-C-40, DR-C-25 and L-C-19: identity launches count only the identity's claims; after a takeover the launcher's claims stop counting; closed-epoch claims don't count. | Confirm the narrowing. It's consistent with D2's mechanics. | |
| D7 | **I11 row 11 — forfeited dividends** | Your ruling: forfeited dividends go to the platform. DR-S-24 has DefiLlama book them as holder dividends. | Confirm DR-S-24 (reporting only, no money moves differently), or correct the adapter. | |
| D8 | **I11 — 7 unreviewed builder defaults** | Never reviewed by you:<br>• DR-D-05: windows, floors, `minCrankRaw`, basket units and the gas cap are unpinned;<br>• DR-D-20: canary buys with 0 minimum out, up to ~$2,800 sandwich loss;<br>• DR-D-24: ~15 deploy-tooling Lows logged, not fixed;<br>• DR-S-06: Transfer and Swap not indexed, so the payee-buy evidence is missing;<br>• DR-S-27: site opening-buy `minTokensOut` 0, CSP `unsafe-inline`, no HSTS, an npm audit High;<br>• DR-OPS-05: Portal 1–8 treasury key holders not recorded;<br>• DR-OPS-27: one bearer token gates three site surfaces.<br>Also: DR-C-40 (~1,000 builder constants) and DR-C-19 (names), tagged M but never reviewed one by one. | Fix DR-D-05, DR-D-20 and DR-D-24 in the deploy-tooling queue (§4). Fix DR-S-06, DR-S-27 and DR-OPS-27 in the site queue. DR-OPS-05 is a deploy input for Potato. Accept DR-C-40 and DR-C-19 as reviewed by the internal audit. | |
| D9 | **I1 — fallback if the vault fails permanently** | Without a fallback, a vault that always refuses strands the lock share in the executor for good (`lockPending` grows; no sweep; `retryLock` only re-offers to the same vault). Should there be a bounded fallback, e.g. treat LOCK as BURN after N consecutive deferrals? | Yes, a bounded fallback, designed alongside Redbullish's interface. | |

---

## 2. Questions for Redbullish (lock vault)

1. **What is the final vault interface?**
   - The executor today calls the placeholder `deposit(address token, uint256 amount, bytes terms)` with empty terms,
     approve-then-pull (`ArgusV6LaneExecutor.sol:385`, `IArgusLockVault.sol:37-39`).
   - R-LV-1 question 1: push-then-notify, or pull after approve?
2. **R-LV-1 question 2: does the vault need per-launch lock terms?** A yes means lock terms go into `LaunchParams` and
   the terms hash.
3. Will `deposit` ever return tokens to the caller, or take less than `amount`?
4. What gas does `deposit` need? The executor gives it a fixed `LOCK_VAULT_GAS` stipend.
5. When will the vault be deployed, and at what address? The executor binds it immutably, and a no-code address breaks
   every crank.
6. What powers does the vault's admin hold? Spec §7 lists them as "TBD by Redbullish's interface".

---

## 3. The single contract change (timed with the vault interface)

**One delta to `contracts-portal9/src`, made once Redbullish answers §2, then one re-audit delta.** Items:

| Item | Change | Source |
|---|---|---|
| Vault rewrite | Rewrite `_lock` to the final interface. Constructor check `lockVault_.code.length != 0`. Low-level `call` (a missing contract is a deferral, not a revert). Saturating subtraction for `locked`. Bounded fallback per D9 | I1, I8 |
| Lock terms | If R-LV-1 q2 is yes: lock terms in `LaunchParams` and the terms hash | I1 |
| F1 | On the bond path, keep a `BOND_WRITE_RESERVE` of 30,000 on top of the current guard, or return `(0, false)` in `_refreshBond` when `gasleft() < 30_000` before the SSTORE. Optionally also raise `MIN_PRICE_READ_GAS_CAP` to 150,000 | I5 |
| `wire` distinctness | Require the ten excluded addresses to be pairwise distinct. Otherwise every launch reverts `AlreadyExcluded` and the line must be redeployed (~100 bytes; margin 1,721) | I8 |
| Opening-buy cast | `SafeCast.toInt256(amountIn)` at `ArgusV6Portal.sol:631`. An `openingBuyQuote` ≥ 2^255 would emit a false `OpeningBuy.quoteIn` | I8 |
| `addDexFactory` | Allow a one-time venue-kind correction while no `PoolMarked` has used the factory. Otherwise accept the risk in §15 | I8 |
| Pause at construction | `LineControl` constructor sets `launchesPaused = true`, as spec §10 says | I9 |
| Creator of record | Per D2 (a): Safe-only `clearCreatorOfRecord` | I3 |
| `wire` checks (optional) | Add the missing cross-checks (`IdentityClaims.registry()`, `TakeoverDesk.router()`, `Zap.basketFactory()`, `BasketFactory.quoteRegistry()`), or reword R-POR-11 | I13 |

Frozen compiler settings stay unchanged. Every CREATE2 address moves, so predictions, the rehearsal and the deploy
config pins are regenerated.

---

## 4. Fixes that need no contract change

**Deploy tooling (#143):**
- **I6:** stages A and B never verify the Safe's creation. Forge only checks `safeCreationTx != 0`. In forge, read the
  creation receipt with `vm.rpc` and assert the canonical factory, a `ProxyCreation(safe)` log and a null `setup.to`.
  Or require an attestation hash printed by `safe_creation.py`, bound to (safe, txHash, block).
- **I9, official RPCs only:**
  - `rpc.py:22,32`, the config's `rpc.endpoints` and `foundry.toml:86-87` default to thirdweb and drpc;
  - `measure.py:953` rotates to them on a 429 even with `ARC_RPC_URL` set, so on-chain floors and windows can come from
    non-official reads;
  - use only `https://rpc.mainnet.arc.io`, `https://rpc.drpc.mainnet.arc.io` or the paid node.
- **I9, freshness in the gate:** check `measuredAtBlock` against `block.number` (170,000 blocks) in `_requireReady`.
  Today only the live preflight checks it, so stage A can broadcast days after it.
- **I9, idempotent stage B:** skip one-shot setters already set to the expected value (`Portal9PortalStage.sol:92-113`).
- **I1, deploy day:**
  - pin the vault's code hash and simulate a zero deposit in the gate;
  - the canary's final stage must see one `Locked` per launch and zero `LockDeferred` (`CanaryPortal9.s.sol:629-647`);
  - the event scan must treat `LockDeferred` as a failure (`eventscan.py:75`).
- **I5:** a `priceReadGasCap` floor of 150,000 in the preflight and `_requireMeasuredPins`, plus an F1 row in
  `AUDIT_CHANGELOG.md`, whose "0 Open" count leaves F1 out.
- **D1:** if you rule "admit", change the XAUM/GBPA constants and the checker count.
- **D8:** DR-D-05 pins, DR-D-20 canary minimum-out, and the DR-D-24 Lows.

**Keeper (#142), Portal 9 day one:**
- **I7, bond latch:**
  - the hook runs the bond read only when the swap carries ~230,000 spare gas (`ArgusV6TaxHook.sol:415-419`);
  - wallets and aggregators estimate under that, and only the Argus site adds 660,000;
  - so trades outside the site leave the bonded badge stale indefinitely, contrary to I-15;
  - **fix:** the keeper calls `registry.refreshBondPrice(quote)` every < 120 blocks for each non-USD quote with an
    unbonded launch near its level;
  - also skip the confirming read in a swap whose refresh just failed.
- **I10, simulation fallback:** `eth_simulateV1` has no `eth_call` fallback (DR-K-02). If the paid node lacks it,
  Portal 9 cranking does not run at all. Spec §8.4 allows the fallback.
- **I10, silent stops:**
  - `KEEPER_BOOTSTRAP` set to any value forces SEND=0 (DR-OPS-22);
  - a webhook misconfiguration stops sends (DR-OPS-24);
  - both fail silently, so make them loud.
- **I10, cutover only:** the Portal 8 failover crank defaults off (DR-K-10); it must be enabled before the old keeper
  stops (DR-OPS-20).

**Site (#144):** DR-S-06, DR-S-27 and DR-OPS-27 (see D8).

---

## 5. Tests and CI (I12)

- **No CI check has passed at any current head.**
  - Billing has blocked jobs since ~2026-10-06 23:00 UTC.
  - Earlier, the gate and invariants jobs were OOM-killed on the 8 GB runner (run 37481904241).
  - The 16 GB runner variable may be unset.
  - The fork lane passes green with nothing run when `ARC_RPC_URL` is missing.
  - The only hosted proof is run 37443409889.
  - **Get one green hosted run per job before deploy.**
- **Requirement coverage:**
  - `check-reqs` counts any text mention, comments included.
  - CI runs it in `--report` mode, which can never fail. Wire `reqs-strict` into CI.
  - Uncited requirements: R-ID-11, R-QR-4b, R-CTO-7, R-BSK-8, R-BSK-9.
  - `AUDIT_TEST_INDEX.md` cites only 5 of 115 R-IDs.
- **Weak tests:**
  - I-14's Zap clause is vacuous: the full-line handler never calls `zap.buy` or `zap.sell`. Add Zap handler actions.
  - Fairness is tested only at the default allocation, and only as "LIQUIDITY ran at least once". Reproduce M's
    60:40, 70:30 and 90:10 grid, and port the EXEC-01 proof of concept.
  - The JIT gate-off runs assert nothing.
  - The Portal 8 replay exits 0 even on FAIL.
  - The I-12 fuzz rarely puts two cranks in one block.
  - The Permit2 nonce test is satisfied by `TokenSaltUsed` firing first (`ArgusV6PortalPermit.t.sol:200-203`).
- **Missing tests:**
  - vaults with no code, a wrong ABI, or that return tokens;
  - F1 (`test_F1_bondWriteNeverRevertsAnyStipend`);
  - a gas-limit sweep of a refresh-due swap;
  - v4 band denial;
  - Arc's v4 protocol fee = 0;
  - the permanent non-payee block (I3);
  - end-to-end compromised-signer recovery (I4);
  - cross-token and cross-chain `heartbeatBySig`;
  - the reserved-address sweep.
- **Reproducible build:**
  - `make stdjson` only lists `out/build-info`, and the generated standard JSON is git-ignored. Publish the standard
    JSON for the audited commit.
  - The Portal's bytecode is a second build with the library linked.
  - The size gate covers runtime only; PartsFactory has 1,008 bytes of margin.

---

## 6. Spec text corrections for v2.29 (I13)

- **I-12:** "no crank executes below `MIN_FILL_BPS` of its full size" is false under the fair-share bucket rule. Restate
  as "of min(full, fairQ)". Remove the superseded "one bucket per launch" lines in §6.14 (~1716, ~1765).
- **R-CR-1b:** "the follow rules cover the dead ends" is false (I3).
- **R-POR-11:** overstates what `wire` checks. Reword, or add the checks (§3).
- **§0.16:** says the takeover contest-griefing entry was added to §15; it wasn't.
  - Add it: a griefer pays one extra 10% deposit per round; the Safe resolves with a batched reject + approve.
- **§7:** missing `rejectAll`, `migrateTokens` and `emergencySweepIdentity`. `setWallets` also redirects balances
  already owed, not only future distributions.
- **§15:** add these accepted risks:
  - the v4 cross-check lets anyone refuse EURC and ARGUS launches by pushing the v4 pool off the TWAP;
  - Uniswap's v4 protocol fee is outside the hook's control;
  - the snipe list keys on `tx.origin`, so a listed bundler exempts everything it carries;
  - ARGUS taxes transfers through its own v3 pool, which is on the Zap whitelist, so USDC/ARGUS basket sells deliver
    constituents.
- **§10 step 5:** requires a Sourcify exact match, but no Sourcify path exists (D5).
- **§0.10:** align with D1.

---

## 7. Order of work

1. **Now:** M answers D1–D9. Send §2 to Redbullish. Send D3 to Potato.
2. **No waiting needed:** the §4 tooling and keeper fixes, the §5 tests, and the §6 spec text.
3. **When Redbullish answers:** the §3 contract change, then regenerate predictions and pins, re-run the rehearsal, and
   do one re-audit delta.
4. **Before deploy:** one green hosted CI run per job.

M
