# Argus Migrate — Product Requirements Document (FINAL v1.3)

**Date:** 2026-11-02 · **Owners:** M and Potato · **Reviewer:** Andrew · **Repo:** iRedFox/ArgusPad, new folder `contracts-migrate/`, branch `feat/argus-migrate` off `arc-chain`
**First case:** KAIRO (Tolly, Arc) → a new Portal 9 launch
**Supersedes:** v1.2, v1.1, v1.0 (2026-11-02) and v0.1 (2026-11-01). All kept for the record.

## v1.3 rulings (2026-11-02, after M1.2; report `docs/migrate/M1_2_REPORT.md`)
| ID | Question from M1.2 | Ruling |
|---|---|---|
| X1 | Runbook step 9 leaves the buy-in tokens on the operator EOA, and no step moves them to the Safe, so step 10's rate comes out too low, permanently | **New step 9b:** the operator EOA transfers **every** new token it bought to the Safe before step 10. The step-10 planner already refuses to run while tokens sit on the operator. |
| X2 | The planner's 70% check: it blocks when the Safe holds under 70% of the new supply | **Confirmed at 70%.** The opening buy alone buys 76.4% (§4), so a Safe holding under 70% means tokens are sitting somewhere else. |
| X3 | Two holders left in on judgment: `0x00000000Cf1c…031c` (13.27M, a trading contract) and `0x34Ba…474E` (625,217, prediction-market collateral) | **Both stay in** (W6). A contract that can't call `deposit` simply can't claim, which costs depositors nothing. |


## v1.2 rulings (2026-11-02, after M1.1; report `docs/migrate/M1_1_REPORT.md`)
| ID | Question from M1.1 | Ruling |
|---|---|---|
| W1 | Surplus bound lowered from 50% to 20% (round-2 M-2) | **Accept 20%:** `MAX_INITIAL_SURPLUS_BPS = 2,000`. This supersedes V1's 50%. Any reserve above 20% goes in through `topUp`, in the open. |
| W2 | F-1: a rate wrong by any factor passes if the deposit amount is worked out from that same rate | **Closed by process, not code:** runbook step 10 text, plus a step-10 planner that simulates the call on a fork and asserts the result before the Safe signs. |
| W3 | Runbook step 6's minimum-out can't work: the sale averages 47.5–90% below spot | **Replace TWAP − 3% with a curve floor:** the exact V3 output for the actual withdrawn amount (the `g2-recovery` math), read at the block the Safe signs, minus 1%. One transaction. |
| W4 | Section 4's numbers were wrong for KAIRO | **Replaced with the on-chain measurements** (§4). Net recovery is 7–9% lower. **The decision to proceed is unchanged:** buy-in still gives depositors about 91–95% of the new supply. The fee stays 2.5%. |
| W5 | Burn each token separately in `burnAll` (L-2) | **Closed, no change.** KAIRO is proven on a fork. Every Portal 9 token necessarily accepts transfers to `0x…dEaD`, because its launch transaction sends the seed buy there (R-POR-6). |
| W6 | 36 unidentified contract holders with 14.98M KAIRO | **Exclude only proven pools and lockers.** A contract that can't call `deposit` simply can't claim, so including it costs depositors nothing. The next session classifies all 36, starting with `0x00000000Cf1cD5867BE5D90B99A6EBd683BC031c` (13.27M) and `0xE0d05c1F…BFA7`, and lists anything still ambiguous for M. |
| W7 | A direct deploy skips the script's checks (I-7) | **Runbook:** deploy only through the script. Before `openDeposits`, Potato reads every immutable and `owner()` and checks them against the plan. |
| W8 | How often the second-0 buy-in can be hit (G1) | **Measured:** about 93% if the launch lands first in its second, about 4% if not, about 49% overall. **O1 must be decided before launch day.** It does not block the push. |
| W9 | Announcement wording (I-1) | **Say:** "you can deposit up to your snapshot balance." **Not:** "tokens bought after the snapshot can't be deposited", which is false: a seller can buy back and deposit. |


## v1.1 rulings (2026-11-02, after the M1 build; M1 report `docs/migrate/M1_BUILD_REPORT.md`)
| ID | Question from M1 | Ruling |
|---|---|---|
| V1 | The 50% surplus bound added for audit M-1 | **Keep it, as a constant** (`MAX_INITIAL_SURPLUS_BPS = 5,000`). It is now part of R-5. A larger late reserve goes in through `topUp`, in the open. |
| V2 | Late-claim arbitrage | **No code change.** Disclosed as AR-8. The owner keeps the late reserve small (runbook step 10). |
| V3 | Duration floors and ceilings (L-5) | **Enforce them in the deploy script, not the contract.** The script refuses `depositDuration` outside 1–60 days, `claimDuration` outside 30–365 days and `cancelGrace` outside 7–90 days. The constructor stays chain-agnostic. |
| V4 | Ownership moving to an EOA after deployment (L-8) | **Accepted risk** (AR-9). C9 holds at deployment; afterwards the Safe's own signers govern any transfer. |
| V5 | `burnAll` burning each token separately (L-3) | **No change, provided the fork run proves it.** Both tokens are expected to accept transfers to `0x…dEaD`: Tolly burns its sell fee there (iq.wiki), and Portal 9 sends the seed buy there (R-POR-6). The fork test must assert a real KAIRO transfer to `0x…dEaD` succeeds. If it fails, this ruling is reopened. |
| V6 | `outstanding` is `floor(totalDeposited × rate)`, not the sum of per-holder floors | **Accepted.** At most (depositors − 1) base units of dust stay reserved until the burn (AR-10). |
| V7 | Tolly's factory and FeeLocker addresses | **Discover them on-chain:** `factory()` comes from the pool; the FeeLocker is the owner of the LP position, found from the pool's Mint events (G2). Each address is recorded with the evidence that identifies it. |

---

## 0. What changed from v0.1

**Andrew's review (2026-11-02) replaces v0.1's design.**
- v0.1 put the whole migration on-chain in one transaction: sell, launch on Portal 9, buy in, claim.
- v1.0 splits it in two:
  - **The contract** is a snapshot-gated escrow and claim contract.
  - **The owner** does the sell, the Portal 9 launch and the buy-in, by hand, from a Safe, following a runbook (§5).

**Andrew's six requirements, as specified here:**
| # | Andrew | Where |
|---|---|---|
| A0 | Accepts a snapshot to open deposits and starts the 14-day clock | R-1 `openDeposits` |
| A1 | Deposits of the specified token against the snapshot, recorded in the contract or as a migrate NFT | R-2 `deposit`. **In-contract ledger chosen** (§0.2 C1) |
| A2 | Owner withdraws the deposited tokens at the end of 14 days | R-3 `withdrawDeposits` |
| A3 | Cancellation before withdraw refunds depositors | R-4 `cancel` / `refund` |
| A4 | Owner enters the new contract and deposits the new token | R-5 `depositNewToken` |
| A5 | Claim based on deposits and the snapshot; late deposit and claim at a penalty | R-6 `claim`, R-7 `lateDepositAndClaim` |
| A6 | Burn all tokens in the contract after 3 months | R-8 `burnAll` |

**Consequences of the change:**
- **The contract never touches Portal 9.** G3 (Portal 9 code checks) drops out of the contract scope. The "no Portal 9 src change" ruling is trivially kept.
- **The contract is custodial between withdraw and new-token deposit** (§6, AR-1). This is the main trade Andrew's design makes: simpler code in exchange for trusting the owner.
- **The second-0 buy-in becomes an operator step** (runbook §5 step 9), not contract logic.
- **The 2.5% fee becomes an operator step.** The contract never holds the USDC, so it cannot enforce the fee.
- **D5 changes:** v0.1 let the team choose burn or team for unclaimed tokens; now **everything left after 3 months is burned** (Andrew A6).

### 0.1 Decisions (M, 2026-11-01; updated by Andrew 2026-11-02)
| ID | Decision |
|---|---|
| D1 | **Deposits are final.** Depositors can never withdraw. The only way back is an owner cancel (A3), which refunds everyone. |
| D2 | **No minimum threshold.** |
| D3 | **2.5% fee** on USDC sale proceeds, sent by the owner to a separate fee wallet (runbook step 7). Not enforced on-chain. |
| D4 | **Late deposit and claim at a penalty** until the 3-month burn. After the burn, nothing (A5, A6). |
| D5 | **Burn everything** in the contract 3 months after claims open (A6). Supersedes v0.1. |
| D6 | **Owners are M and Potato.** Same repo as Portal 9. Potato deploys to mainnet; no agent deploys. |
| D7 | **The destination is a Portal 9 launch**, done by the owner. **No Portal 9 source change.** |

### 0.2 Defaults chosen in this version (changeable by M or Andrew before audit)
| ID | Default | Why |
|---|---|---|
| C1 | **In-contract ledger, not an NFT** (A1 allows either) | A transferable NFT creates a secondary market in claims, adds an ERC-721 surface to audit, and its gas is wasted. The ledger is the receipt. |
| C2 | **Late penalty 25%**, a constructor parameter, range 0–50% | migrate.fun examples run 15–25%. Signs Club ran 25/50/75 stepped. |
| C3 | **Exchange rate set by the owner when the new token is deposited** (`rateWad`, new token per old, 1e18 = 1:1) | The number of new tokens is only known after the launch. |
| C4 | **The new-token deposit must fully cover every on-time claim.** Late claims are paid only from the surplus above that. | Depositors who took the risk can never be shorted by late claimers. |
| C5 | **Anyone may cancel** if the owner has not withdrawn 30 days after the deadline | Otherwise deposits are stuck forever if the owner disappears. |
| C6 | **The 3-month clock starts at `depositNewToken`**: claims open → burn after 90 days | "After 3 months" needs an anchor. Claims can't start before the new token exists. |
| C7 | **The snapshot is a Merkle root** of `(address, balance)` at a stated block, built by `tools/migrate-snapshot`. The CSV and tree are published. | Lets anyone verify their entitlement and the root. |
| C8 | **One contract per migration.** No factory, no upgrades, no proxies. | Smallest audit surface. |
| C9 | **The owner must be a Safe** (the deploy script refuses an EOA owner) | The owner holds the old tokens, then the USDC, then the new tokens in between steps (AR-1). |

---

## 1. Summary
1. The owner builds a snapshot of old-token holders and deploys `ArgusMigration`.
2. `openDeposits(root)` starts the 14-day clock.
3. Holders deposit up to their snapshot balance. Deposits are final.
4. At day 14 the owner either:
   - withdraws every deposited old token to its Safe, **or**
   - cancels, and depositors pull refunds.
5. Off-chain, the owner (runbook §5):
   - sells the old tokens into the Tolly pool;
   - sends 2.5% to the fee wallet;
   - launches on Portal 9 with the largest opening buy under the bond;
   - buys in the remainder at second 0;
   - deposits the new tokens into the contract with a rate.
6. Depositors claim `deposited × rate`.
7. Holders who missed the window can deposit late and claim at `rate × 75%`, while the surplus lasts.
8. 90 days after claims open, anyone calls `burnAll()`: every token left in the contract goes to `0x…dEaD`.

---

## 2. Contract: `ArgusMigration` (`contracts-migrate/src/ArgusMigration.sol`)

**Build settings:** solc 0.8.26, EVM cancun, optimizer 200 runs (matches the Portal 9 line). OpenZeppelin v5: `MerkleProof`, `SafeERC20`, `Ownable2Step`, `ReentrancyGuard`. No proxies, no `delegatecall`, no `selfdestruct`.

### 2.1 Constructor (all immutable)
- `oldToken`, `initialOwner`
- `depositDuration` (default 14 days)
- `claimDuration` (default 90 days)
- `latePenaltyBps` (default 2,500; ≤ 5,000)
- `cancelGrace` (default 30 days)

Refuses a zero address, `latePenaltyBps > 5,000` and a zero duration. The owner-without-code refusal (C9) and the duration bounds (V3) live in the deploy script; the constructor stays chain-agnostic for tests.

### 2.2 State machine
`Created → Open → (Withdrawn → Claiming → Burned) | Cancelled`
- "Closed" is not a state. It is `Open` with `block.timestamp ≥ depositEnd`.
- `Cancelled` and `Burned` are terminal.

### 2.3 Requirements
- **R-1 `openDeposits(bytes32 root, uint64 snapshotBlock, string uri)`** — `onlyOwner`, `Created → Open`. Sets `depositEnd = now + depositDuration`. Emits `DepositsOpened(root, snapshotBlock, uri, depositEnd)`. Callable once.
- **R-2 `deposit(uint256 amount, uint256 snapshotBalance, bytes32[] proof)`** — `Open` and `now < depositEnd`.
  - Verifies the leaf `keccak256(bytes.concat(keccak256(abi.encode(msg.sender, snapshotBalance))))`. That is the OpenZeppelin StandardMerkleTree encoding.
  - Pulls `amount` and **credits the balance delta** (fee-on-transfer safe).
  - Requires `deposited[msg.sender] + credited ≤ snapshotBalance`. Multiple deposits accumulate.
  - `totalDeposited += credited`. Emits `Deposited(holder, credited, cumulative)`.
- **R-3 `withdrawDeposits(address to)`** — `onlyOwner`, `Open`, `now ≥ depositEnd`, `→ Withdrawn`.
  - Transfers the contract's **entire** old-token balance to `to` (equal to `totalDeposited` unless someone sent tokens directly).
  - Records `withdrawnAmount`. Emits `DepositsWithdrawn(to, amount)`.
- **R-4 `cancel()`** — `onlyOwner`, in `Created` or `Open`, `→ Cancelled`.
  - **`cancelStale()`**: anyone, `Open`, `now ≥ depositEnd + cancelGrace` (C5).
  - **`refund()`**: in `Cancelled`, pays the depositor `deposited[msg.sender]` once (pull, never a push loop). Emits `Refunded`.
  - No cancel is possible after `withdrawDeposits`.
- **R-5 `depositNewToken(address newToken, uint256 amount, uint256 rateWad)`** — `onlyOwner`, `Withdrawn → Claiming`.
  - `newToken` must be nonzero and not `oldToken`. `rateWad` must be > 0.
  - Credits the balance delta. Requires `credited ≥ ceil(totalDeposited × rateWad / 1e18)` (C4). Sets `outstanding = floor(totalDeposited × rateWad / 1e18)`, an upper bound on Σ on-time entitlements (V6).
  - **v1.1 (V1):** when `totalDeposited > 0`, it refuses a surplus above coverage greater than 50% of the deposit (`ExcessiveSurplus`). This catches a rate typed 2× or more too low, which would otherwise send depositors' value to the burn.
  - Sets `claimStart = now` and `burnAt = now + claimDuration` (C6). Emits `NewTokenDeposited(newToken, credited, rateWad, burnAt)`.
  - `topUp(uint256 amount)`: anyone, `Claiming`, adds new tokens (funds late claims).
- **R-6 `claim()`** — `Claiming`, `now < burnAt`.
  - Pays `entitlement = deposited[msg.sender] × rateWad / 1e18` (floor), once. `outstanding -= entitlement`.
  - Callable by contracts: no `tx.origin` or EOA check. Emits `Claimed`.
- **R-7 `lateDepositAndClaim(uint256 amount, uint256 snapshotBalance, bytes32[] proof)`** — `Claiming`, `now < burnAt`.
  - Same proof as R-2. Requires `deposited + lateDeposited + credited ≤ snapshotBalance`.
  - Pulls the old tokens (balance delta).
  - Pays `credited × rateWad / 1e18 × (10,000 − latePenaltyBps) / 10,000`.
  - **Requires `newBalance − outstanding ≥ payout`** (C4). If not, it reverts with `LateReserveExhausted(available, needed)`.
  - The late old tokens stay in the contract until the burn. Emits `LateClaimed(holder, oldIn, newOut)`.
- **R-8 `burnAll()`** — anyone, `Claiming`, `now ≥ burnAt`, `→ Burned`.
  - Transfers the full old-token and new-token balances to `0x000000000000000000000000000000000000dEaD`.
  - Unclaimed on-time entitlements are burned too (A6). Emits `Burned(oldAmount, newAmount)`.
- **R-9 `rescue(address token, address to)`** — `onlyOwner`, any state. Refuses `oldToken` and `newToken`. Recovers tokens sent by mistake.
- **R-10 No other exits.** No function moves `oldToken` except R-3, R-4 refunds and R-8. No function moves `newToken` except R-6, R-7 and R-8. **The owner cannot take new tokens back once they are deposited.**
- **R-11** `renounceOwnership` reverts. Ownership moves only through `Ownable2Step`.
- **R-12 Views:** `phase()`, `entitlementOf(addr)`, `lateQuote(amount)`, `lateReserve()`, and every counter.

### 2.4 Invariants (Foundry invariant tests)
1. While `Open`: `oldToken.balanceOf(this) ≥ totalDeposited`.
2. While `Cancelled`: `oldToken.balanceOf(this) ≥ Σ unrefunded deposits`.
3. While `Claiming`: `newToken.balanceOf(this) ≥ outstanding`, for every call sequence including late claims.
4. For every address, `deposited + lateDeposited ≤` its snapshot balance.
5. Σ on-time claims paid ≤ `totalDeposited × rate`; each address is paid at most once.
6. In every state, no address other than a depositor (refund/claim), a late claimer, the owner (`withdrawDeposits` and `rescue` of foreign tokens only) or `0x…dEaD` ever receives the old or new token from the contract.

---

## 3. Snapshot tool (`tools/migrate-snapshot/`)
- **Input:** `ARC_RPC_URL` from the environment (**never written into a repo file**), the token address, the snapshot block and an exclusion list.
- **Method:** replay `Transfer` logs from the token's creation block to the snapshot block, in chunks, then compute balances.
- **Exclusions:**
  - zero, `0x…dEaD`;
  - every pool holding the token (the KAIRO v3 pool `0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db`; the v4 PoolManager if it holds any);
  - Tolly's FeeLocker;
  - any address the owner lists.
- **Output:** `snapshot.csv`, the OpenZeppelin `StandardMerkleTree` dump (`["address","uint256"]`), and a JSON of per-address proofs. It prints the root, the holder count and the total.
- **Self-check (must pass, or the tool exits nonzero):** Σ included balances + Σ excluded balances = `totalSupply()` at the snapshot block.
- **The leaf encoding must match R-2 byte for byte.** A committed fixture proves it: a tree generated by the tool, verified by a Solidity test.

---

## 4. KAIRO numbers (measured on-chain in M1.1, block 29,194,401; v1.2)
**Pool `0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db`:**
| Field | Measured |
|---|---|
| Balances | 49,278 USDC and 110.84M KAIRO |
| USDC a sell can reach | **48,852** (the rest is protocol fees and LP fees owed) |
| Factory | the shared Arc Uniswap V3 factory `0xf0db7b58379503491d857dB50AC9ece64c653918`. Tolly is the launcher `0xCAD7…8C8B`, not the factory |
| Fee | a 1% pool fee: 5/6 goes to the LP, 1/6 is protocol fee. **There is no token tax.** The locker burns the KAIRO side of the LP fee later, when anyone triggers its collect (~0.83% of a sell) |
| Launch position | NFT 7574, single-sided, ticks [198000, 398400], owned by the locker `0xE20E4297759597Da75c8998EE76Ec900600aD920` |
| Spot | ~0.000579 USDC per KAIRO |

**Lookalike:** a different "Kairo" token at `0xB09fBCe91FcC0F493207F4EC7BF5317c75902C43` is never configured. A second KAIRO pool `0xCdC0…55E7` holds dust and is excluded.

**Depositable supply after exclusions: 832,412,141 KAIRO, across 1,358 holders.** That includes 36 unidentified contracts holding 14.98M (W6).

**About $48.4k is real.** That is all the USDC selling every depositable token would return, before the fee. KAIRO's market cap does not carry over.

**Portal 9 cap:** ~$8,107 net (~$8,188 gross at 1% tax), buying 76.4% of supply. Target the cap minus 3% (Q-D4).

| d (share of 832.4M) | KAIRO sold | Recovered | 2.5% fee | Net | Above the 8,107 cap | Buy-in: new supply bought | Buy-in: market cap | Rate if no late reserve |
|---|---|---|---|---|---|---|---|---|
| 10% | 83.2M | 25,304 | 633 | 24,671 | 16,564 | 90.7% | ~$290k | 10.90 |
| 25% | 208.1M | 37,105 | 928 | 36,178 | 28,071 | 93.5% | ~$587k | 4.49 |
| 50% | 416.2M | 43,936 | 1,098 | 42,837 | 34,730 | 94.4% | ~$807k | 2.27 |
| 75% | 624.3M | 46,808 | 1,170 | 45,637 | 37,530 | 94.8% | ~$909k | 1.52 |
| 100% | 832.4M | 48,389 | 1,210 | 47,180 | 39,073 | 94.9% | ~$969k | 1.14 |

- **Recovery** comes from exact V3 math over the pool's ticks. A real `pool.swap` on a fork matched it to the raw unit at all five sizes.
- **Buy-in columns** use the Portal 9 single-sided curve: net × 0.99 (tax) into a $2.5k start. Paper market caps above KAIRO's are an artefact of Portal 9's lower start. Don't market them.
- **If the remainder is not bought in:** depositors get 76.4% at a $45k market cap, with the "above the cap" USDC left over (O1).

**Late claims dilute depositors.** Every token reserved for late claims is a token depositors don't get.

**Non-depositors** keep roughly 9–10× less value per token than depositors (v0.1 §4.5). The announcement must say so.

---

## 5. Operator runbook (owner = Safe; Potato's infra)
1. **G2: re-measure the pool at the snapshot block (read-only)** with `tools/migrate-checks`. Re-run the §4 recovery table from that state. M1.1 established the facts in §4: a shared Uniswap V3 factory, a single-sided locker position, a 1% pool fee, no token tax.
2. **Snapshot.** Run `tools/migrate-snapshot` at a stated block. Publish the CSV, tree and root.
3. **Deploy and open.** Deploy `ArgusMigration` **only through the deploy script**, with owner = the Safe.
   - Before `openDeposits(root, block, uri)`, Potato reads every immutable and `owner()` on-chain and checks them against the plan (W7).
4. **Announce.** State plainly:
   - deposits are final;
   - there is no minimum;
   - about $48k of liquidity carries over (re-measured at the snapshot block), not KAIRO's market cap;
   - non-depositors are left with far less;
   - the 2.5% fee;
   - you can deposit up to your snapshot balance (W9);
   - the late penalty;
   - the 3-month burn;
   - the custody window (AR-1).
5. **Day 14:** `withdrawDeposits(safe)`, or `cancel()`.
6. **Sell** into the KAIRO pool from the Safe in one transaction (W3).
   - The minimum-out is the exact V3 output for the withdrawn amount, computed by the `g2-recovery` math at the block the Safe signs, minus 1%.
   - Do not use a TWAP: the sale averages 47.5–90% below spot, so a TWAP floor reverts at every size.
7. **Send 2.5%** of the proceeds to the fee wallet (D3).
8. **Portal 9 launch** from the Safe:
   - opening buy = min(net, cap × 0.97);
   - `openingBuyRecipient` = the Safe;
   - the snipe list holds the operator EOA;
   - taxes 1%/1%, dividends lane 0 (v0.1 O7).
9. **Buy-in at second 0.** In launch block + 1 with the **same timestamp**, the operator EOA buys the remainder: it is snipe-listed, so it pays the tax and skips the surcharge.
   - **G1 (measured in M1.1, 2,500 blocks):**
     - Arc makes about 2 blocks per second.
     - Block N+1 shares N's timestamp 49.3% of the time: 93.0% if N is first in its second, 4.4% if not.
     - 98.8% of multi-transaction blocks are sorted by tip, which is consistent with fee ordering.
     - Expect to miss second 0 about half the time (W8).
   - If second 0 is missed, **do not chase it.** From second 1 the remainder can be front-run (v0.1 §4.4). The remainder then stays as USDC in the Safe, and its use is an open item for M (O1).
9b. **Move the buy-in to the Safe (X1).** The operator EOA transfers every new token it holds to the Safe, then confirms its own balance is 0. This must happen before step 10.
10. **Set the rate (W2, closes F-1):**
    - **`amount` comes from holdings, never from a rate.** `amount` = the new tokens the Safe actually holds, minus any reserve meant for a later `topUp`.
    - Then compute `rateWad = floor((amount − reserveInDeposit) × 1e18 / totalDeposited)`, where `reserveInDeposit` ≤ 20% of `amount` (W1).
    - Because `amount` is fixed independently, a rate typed too high fails the coverage check, and one typed more than 1.25× too low fails the surplus bound.
    - Working `amount` out from a typed rate (amount = coverage at that rate) defeats both checks. That is F-1.
    - **Before signing:** run the step-10 planner on a fork at the current block. It must assert that, after the simulated `depositNewToken`:
      - `outstanding` equals `floor(totalDeposited × rateWad / 1e18)`;
      - `lateReserve()` equals the planned reserve.
    - Any reserve above 20% goes in afterwards through `topUp`. Keep the reserve small, because of AR-8.
11. **Claims run for 90 days.** After that, anyone calls `burnAll()`.

---

## 6. Trust model and accepted risks
- **AR-1 Custody (Andrew's design).** From `withdrawDeposits` until `depositNewToken`, the owner Safe holds the depositors' value: first as old tokens, then USDC, then new tokens. Nothing on-chain forces the deposit of new tokens.
  - Mitigations: the owner must be a Safe (C9); every step emits an event; the runbook is public.
  - **This is the main difference from migrate.fun's program-held vault and from v0.1, and it must be disclosed.**
- **AR-2 No threshold** (D2).
- **AR-3 Second-0 miss.** The remainder becomes USDC held by the Safe (runbook step 9, O1). Measured likelihood: about 49% (W8).
- **AR-4 Sell front-running** within the 1% curve floor (runbook step 6). Arc's blocks are consistent with tip ordering (G1), so a front-runner can pay to go first.
- **AR-5 Snapshot trust.** The owner posts the root. The tool, CSV and self-check make it verifiable, not trustless.
- **AR-6 Burn takes unclaimed entitlements** after 90 days (A6).
- **AR-7 The source venue is unaudited** (Tolly, per iq.wiki).
- **AR-8 Late-claim arbitrage (v1.1).** Once the owner sells into the Tolly pool, old tokens get cheap.
  - A snapshot address that sold during the window can buy back up to its snapshot cap and late-claim at 75% of the rate, ahead of genuine late holders.
  - The reserve is first come, first served.
  - Mitigation: a small reserve, and disclosure in the announcement.
- **AR-9 Ownership after deployment (v1.1).** C9 is enforced only at deployment. The Safe can later hand ownership to an EOA through `Ownable2Step`.
- **AR-10 Rounding dust (v1.1).** At most (depositors − 1) base units of the new token stay reserved until `burnAll`.

## 7. Open items
| ID | Item | Owner |
|---|---|---|
| O1 | What happens to USDC left over if the second-0 buy-in misses: buy over time, hold as treasury, or distribute. **Likely to be needed (W8). Decide before launch day.** | M |
| O2 | Penalty (C2) and late reserve size for KAIRO | M / KAIRO team |
| O5 | Review of the 36 unidentified contract holders (W6), after the next session classifies them | M / Potato |
| ~~G1~~ | Done in M1.1 (W8) | — |
| ~~G2~~ | Done in M1.1 (§4) | — |
| O3 | Fee wallet address (D3) | M |
| O4 | New token name and ticker | KAIRO team |

## 8. Test plan and audit gate
- **Unit tests:** every R-x happy path and every revert.
- **Fuzz:** amounts, rates and penalties, including 6/8/18-decimal tokens and a fee-on-transfer old token.
- **Invariants:** §2.4.
- **Merkle fixture parity:** §3.
- **Fork lifecycle test** against the real KAIRO token on Arc, when `ARC_RPC_URL` is set (skipped otherwise):
  - impersonate snapshot holders;
  - deposit → withdraw → mock new token → claim → late claim → burn.
- **Gate:** two adversarial audit rounds before hand-off. If round two finds only lows, ship and log them.
- **Deploy:** Potato deploys to mainnet. No agent deploys.

## 9. Prior art (detail in v0.1 §2)
- **migrate.fun** (Solana): program-held vault, 5% fee, 90-day claims, Merkle late claims at a penalty.
- **HomunculusLabs/token-migration** (Base, Uniswap v4): one-transaction launch with a minimum-out revert. Unaudited.
- **Nothing equivalent exists on Arc.**

## Sources
- Andrew's review, relayed by M, 2026-11-02 (§0)
- v0.1: `Agent Mac/outputs/ARGUS_MIGRATE_PRD_v0.1_2026-11-01.md`
- Portal 9 PRD v2.28: §5, R-POR-5, R-HOOK-4/5, §6.15, AR-2, AR-3, Q-D4
- DexScreener API, "KAIRO", 2026-11-01: https://api.dexscreener.com/latest/dex/search?q=KAIRO
- migrate.fun docs: https://docs.emblem.wiki/migratefun/project-guide · https://docs.emblem.wiki/migratefun/faqs
- OpenZeppelin StandardMerkleTree leaf encoding (the double-hashed `abi.encode`), per OZ merkle-tree docs
