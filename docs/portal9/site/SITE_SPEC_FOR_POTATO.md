# Portal 9 site spec for Potato (the `arguspad` port)

- **Date:** 2026-10-12. **Written on:** `portal9/site-spec`, cut from `dfbe2b19` (the vault line). Not pushed.
- **Why it exists.** M's ruling **G5** (2026-10-12): the ark-web UI is frozen, and the site becomes a spec that Potato
  ports into his own `arguspad` site. G5 was OPEN with M until then (`POTATO_HANDOFF.md` (0.5) row 13; spec v2.30
  §0.22 D, C8). The recommendation on record there is what this file carries out: ship the portable logic (launch
  authorization, the getLogs split SITE-30/31, the claim-monitor rules SITE-50/51/53, signer-log reconciliation) and
  the lane-removal and dev-lock changes as a spec. **The G5 ruling text is not in the repo at this commit.** It was
  given in this window's brief; M records it.
- **What it is not.** It is not code, an ABI or an address list. Every ABI and address comes from the regeneration
  window (§5).
- **Appendices.** [`APPENDIX_A_ERRORS.md`](APPENDIX_A_ERRORS.md) lists every new error with its selector and a draft
  message. [`APPENDIX_B_PR144_LOGIC.md`](APPENDIX_B_PR144_LOGIC.md) gives the PR #144 locations for §3, file by file.

## 0. How to read this

**Truth rule.** Every behavior, number, selector, event, error or address below is taken from one of these sources,
and the source is cited next to it:
- **Spec**: `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.30_2026-10-12.md`, cited by section (§5, §6.13, §8, §15, §0.22).
- **Register**: `docs/portal9/DECISIONS_REGISTER.md`, cited by ID (DR-S-nn, DR-OPS-nn, DR-C-nn).
- **Source**: `contracts-portal9/src/` at `dfbe2b19`, cited as `src/<file>:<line>`.
- **[SITE]**: PR #144's branch `origin/codex/argus-portal9-site` at `b3fdee41` (2026-10-07), cited as
  `[SITE] <path>:<line>`. Read it with `git show origin/codex/argus-portal9-site:<path>`. Its head **predates** Delta
  D1 (2026-10-09), the lane removal (2026-10-10) and the vault (2026-10-11/12). Everything in §1 is new to it.

Anything no source decides is marked **OPEN**, with its owner. Draft UI copy is marked **draft**.

**C10 ruled 2026-10-12, commit `3339d39f`** (`portal9/vesting-vault`, "Vesting vault: bond-read reserve 187,000
(C10)"; spec v2.30 §0.22 A row C10 and register DR-C-90 on that branch). The re-measure landed after this branch was cut,
so `src/ArgusV6TaxHook.sol:101` **at this commit (`dfbe2b19`) still reads 186,000**. The figures below are the ruled
ones, from `3339d39f:contracts-portal9/src/ArgusV6TaxHook.sol:103`. Keep them as named values:

| Name | Today's figure | Where it comes from | Status |
|---|---|---|---|
| `BOND_READ_RESERVE` | **187,000** gas (was 186,000, Delta D1 I14) | `3339d39f:contracts-portal9/src/ArgusV6TaxHook.sol:103` | **C10 ruled 2026-10-12, commit `3339d39f`**: worst tail over 24 CREATE2 layouts, both token orderings, 155,214 (token = currency1; 154,884 as currency0) × 1.2 = 186,257, rounded up to the next 1,000 (commit message; register DR-C-90 on `portal9/vesting-vault`) |
| `PORTAL9_BOND_READ_HEADROOM` (the site's) | **787,000** gas = `BOND_READ_GAS` 600,000 (`3339d39f:contracts-portal9/src/ArgusV6TaxHook.sol:96`) + `BOND_READ_RESERVE` 187,000 | register DR-C-90 ("Consequences": "The site headroom … = **787,000** (was 786,000; site port)") and spec v2.30 §0.22 A row C10, both on `portal9/vesting-vault`; formula spec §6.15 | **C10 ruled 2026-10-12, commit `3339d39f`** (derived) |
| The latch threshold (a swap below it skips the bond read) | about **525,000** gas, buy and sell (was ~522,500 buy / 525,000 sell at 186,000, spec §6.15) | register DR-C-90 on `portal9/vesting-vault`: "A swap below ~525,000 gas (buy and sell) skips the read" | **C10 ruled 2026-10-12, commit `3339d39f`** (derived) |

## 1. What changed in the contracts the site talks to since PR #144

### 1.1 The four-share allocation (lane removal, 2026-10-10)

- **`alloc` is `uint16[4]`** in the order creator, burn, dividends, liquidity (`src/types/ArgusV6Types.sol:104`; the
  `Lane` enum `:21-26`). The fifth share, LOCK, is gone: there is no buyback-and-lock (spec §0.22 A1;
  `docs/portal9/LANE_REMOVAL.md` §1). It still sums to 10,000, with an **exact** dividend share:
  `(10,000 − treasuryBps) · div` divisible by 10,000 (spec §5 step 3; errors `AllocationSum`, `DividendShareNotExact`).
- **The launch form** shows four shares. Nothing shows or decodes a lock lane.
- **`previewTerms(address,uint16,uint16,uint16[4])`** is `0x78a639da`. It returns `(hash, seedAmountNow, treasuryBps,
  launchFee, priceUsed)` (`src/interfaces/IArgusV6Portal.sol:149-152`).
- **`Launched`** carries `uint16[4] alloc`, so its topic0 is new:
  `0xbeab4017325c44f2a1b045bfaae7f7b9beb9852acc7ebbe0a1620cb79dc24a4c` (`LANE_REMOVAL.md` §6, recomputed in this window
  from `src/interfaces/IArgusV6Portal.sol:91-111`). `OpeningBuy` is unchanged: `0xb695ac4a…8b69` (recomputed).
- **The lane executor.** `bucketState` returns a **4-tuple** `(levelBuy, levelLiq, bucketBlock, cap)` (spec §0.22 A,
  E16). The executor's `Locked`, `LockDeferred`, `retryLock`, `lockPending` and `InsufficientGasForVault` are deleted
  (`LANE_REMOVAL.md` §6). An index that decodes them must drop them. The BUY group only burns (spec §0.22 B "Lane
  removal").
- **The `launchDigest` builder** encodes `p`, so only the `uint16[4]` type changes for it (`LANE_REMOVAL.md` §6). The
  new `devLock` field changes it again (§1.2).

### 1.2 The dev lock (`LaunchParams.devLock`; spec §5 steps 3 and 12, R-VV-13)

**The struct** (`src/types/ArgusV6Types.sol:88-93`):

```solidity
struct DevLock {
    uint16 lockBps;          // share of the opening-buy output locked, [1, 10,000]; 0 when count == 0
    uint32 firstUnlockAfter; // seconds from inclusion to the first tranche (type a: to the unlock)
    uint32 interval;         // seconds between tranches; 0 for type (a)
    uint16 count;            // tranches; 0 = no lock, 1 = type (a), 2..260 = type (b)
}
```

It is the 15th field of `LaunchParams`, between `minTokensOut` and `maxSeedQuote` (`src/types/ArgusV6Types.sol:96-116`).
The site's encoder must put it exactly there.

**Validation, §5 step 3** (`src/ArgusV6Portal.sol:374-380`):
- `count == 0` (no lock): `lockBps`, `firstUnlockAfter` and `interval` must all be 0. Otherwise the launch reverts with
  **`BadDevLock`**.
- `count != 0` (a lock): `lockBps` must be in [1, 10,000]. Otherwise **`BadDevLock`**.
- A lock needs an opening buy: `count != 0` with `openingBuyQuote == 0` reverts with **`DevLockWithoutBuy`**.
- **The Portal does not check the schedule** (E9, variant 1c). A bad schedule reverts the whole launch at step 12, after
  the deploys and swaps. That costs the sender gas, never funds (spec §15 "Late schedule refusal"). **So the site must
  pre-check it with `checkSchedule`** (§2.1).

**Execution, §5 step 12** (`src/ArgusV6Portal.sol:499-506`; `src/libraries/ArgusV6LaunchMath.sol:463-469`):
1. The opening buy's output comes to the Portal. The bond check and `minTokensOut` run on the **full** output.
2. `locked = floor(out × lockBps / 10,000)` is approved to the vault, and `vault.lock(token, locked,
   openingBuyRecipient, firstUnlockAfter, interval, count)` runs. The depositor is the Portal and the beneficiary is the
   recipient.
3. `out − locked`, if any, goes to `openingBuyRecipient`, liquid.
4. Any vault refusal reverts the whole launch, and nothing is stranded (R-VV-13).

**Events** (E12, amended):
- **`OpeningBuy` is unchanged**: `recipient` = `openingBuyRecipient`, `tokensOut` = the **full** output
  (`src/interfaces/IArgusV6Portal.sol:112-115`).
- **The vault's `Locked`**, in the same transaction, carries the locked part, with depositor = the Portal (§1.3).
- So **the liquid amount the recipient received is `OpeningBuy.tokensOut − Locked.amount`**. Never read `tokensOut` as
  "liquid to the creator" when a `Locked` is present.

**What the signature covers.**
- `devLock` is signed through `launchDigest`, because the digest hashes the full `abi.encode(p)`
  (`src/libraries/ArgusV6LaunchMath.sol:189-195`, `:258-265`).
- It is **not** in `termsHash` (R-POR-4, R-VV-13).
- A third-party submitter cannot change any `devLock` field (design §F.2 V2).

**The beneficiary is the opening-buy recipient.** There is no separate beneficiary field in `LaunchParams` (E3). The
recipient is already checked: non-zero and not reserved (`_checkPayee`, `src/ArgusV6Portal.sol:373`, `:390`). With a lock, the
same address gets the liquid part and is the lock's fixed beneficiary.

**Gas.** A launch with a dev lock measured up to 13,277,446 gas (permit, worst case, 100% lock). All the dev-lock
figures are ≤ 15,000,000 (spec §0.22 C; R-VV-13). Every figure the UI shows before inclusion is an **estimate**
(DR-S-16, spec §8.1).

### 1.3 The vesting vault (`ArgusV6VestingVault`; spec §6.13 R-VV-1…R-VV-13)

**What it is.**
- One immutable singleton (R-VV-1). It has no owner, admin or proxy.
- It holds any ERC-20 under per-lock schedules.
- Its only privileged address is `sweeper` (the Portal 9 Safe), whose only power is the surplus above `lockedTotal`.
- The site never calls `sweep`.

**Entry points the site calls** (selectors: `cast sig` of `src/interfaces/IArgusV6VestingVault.sol`, this window):

| Call | Selector | Rule |
|---|---|---|
| `lock(address token, uint256 amount, address beneficiary, uint32 firstUnlockAfter, uint32 interval, uint16 count) → uint256 id` | `0x657f2413` | **Permissionless** (R-VV-2). It checks the token (non-zero) and the schedule **before** pulling anything. It pulls with `safeTransferFrom`, so approve first, and credits the **measured** balance delta (fee-on-transfer tokens are credited what arrived). Beneficiary 0 = `msg.sender`, and the vault itself is refused. **Every call is a new id: no top-up (E5), no extend (E6)** |
| `release(uint256 id) → uint256 amount` | `0x37bdc99b` | **Anyone** (E7). It pays everything vested and unpaid to **the lock's beneficiary, never the caller**. If that is 0 (an unknown id included), it reverts `NothingToRelease(id)` (R-VV-5) |
| `releaseMany(uint256[] ids) → uint256 total` | `0x0715139b` | Anyone. It **skips** an id with nothing to release, an unknown id, or an id already paid in the batch. A batch that pays nothing transfers and emits nothing (R-VV-6) |
| `checkSchedule(uint256 firstUnlockAfter, uint256 interval, uint256 count)` | `0xcbf22138` | `pure`. It applies exactly the limits below and reverts with the vault's error. `lock` calls it, and **the site calls it before signing** (R-VV-3, E9) |

**Views** (R-VV-9). None of them reverts for an unknown id.

| View | Selector | Returns |
|---|---|---|
| `getLock(uint256 id)` | `0xd68f4dd1` | `Lock {token, firstUnlock (uint64, absolute), interval, beneficiary, lockedAt, count, amount (uint128), released (uint128)}` (`src/interfaces/IArgusV6VestingVault.sol:16-28`); zeros for an unknown id |
| `releasable(uint256 id)` | `0xe4bf01a8` | `vested(now) − released`; 0 if unknown |
| `vestedAt(uint256 id, uint256 t)` | `0xccc42e26` | `vested(t)` (for a chart); 0 if unknown |
| `lockedTotal(address token)` | `0x0e4ac0b8` | Σ (amount − released) over that token's locks |
| `locksOf(address beneficiary, uint256 offset, uint256 limit)` | `0xe991d21d` | `(ids, records, total)`, paginated; it includes fully released locks (`src/ArgusV6VestingVault.sol`, `_byBeneficiary` NatSpec) |
| `lockCountOf(address)` / `lockCount()` | `0x15e7c79d` / `0x9b10b6f5` | counts; ids run 1…`lockCount`, and id 0 never exists |
| `sweepable(address token)` | `0xf62c6cc3` | balance − `lockedTotal`, saturating at 0 |
| `exclusionStatus(address token)` | `0x2ac53358` | `(excluded, known)`, advisory: whether the token excludes the vault from dividends. A token without `isExcluded`, or an address with no code, answers `(false, false)` |
| `sweeper()` | `0x9189a59e` | the Safe |
| `MIN_FIRST_UNLOCK()`, `MIN_END()`, `MAX_END()`, `MIN_INTERVAL()`, `MAX_INTERVAL()`, `MAX_COUNT()` | (ABI) | the limits below |

**There is no on-chain list of locks per token** (E13). A launch's dev lock is found from its transaction's `Locked`
event (R-VV-9; §2.2).

**The limits** (E8, R-VV-3; constants, the same for every user; `src/ArgusV6VestingVault.sol`):

| Constant | Value | Rule |
|---|---|---|
| `MIN_FIRST_UNLOCK` | 1 day (86,400 s) | `firstUnlockAfter ≥` it |
| `MIN_END` | 7 days | last tranche `firstUnlockAfter + (count − 1) × interval ≥` it |
| `MAX_END` | 1,825 days (5 years) | `firstUnlockAfter ≤` it and the last tranche `≤` it |
| `MIN_INTERVAL` / `MAX_INTERVAL` | 1 day / 365 days | type (b) only |
| `MAX_COUNT` | 260 | `count` in 1…260 |
| (shape) | | `count == 1` ⇔ `interval == 0`; amount ≥ count (each tranche ≥ 1 raw unit) |

**The vesting math** (R-VV-4; `_vested` in `src/ArgusV6VestingVault.sol`). The site needs it for previews and for
"next unlock":
- `vested(t) = 0` for `t < firstUnlock`.
- Otherwise `n = (count == 1) ? 1 : 1 + (t − firstUnlock) / interval`.
- `vested = amount` when `n ≥ count`, else `floor(amount × n / count)`.
- So the last tranche pays the exact remainder.

**The beneficiary is fixed forever** (A3, G3c, R-VV-2):
- There is no setter, transfer, redirect or admin path.
- A later, separate lock may name anyone.
- If the beneficiary becomes unusable (lost keys, or a token that blocklists it), the tokens can never be released to
  anyone. This risk is **accepted, and disclosed on the site before signing** (E4; spec §15 "Fixed beneficiary").

**Events** (R-VV-10; topic0 from spec §0.22 C, recomputed in this window):

| Event | topic0 |
|---|---|
| `Locked(uint256 indexed id, address indexed token, address indexed beneficiary, address depositor, uint256 amount, uint64 firstUnlock, uint32 interval, uint16 count)` | `0x0f3475a9968a25c3ab9337f554dd8a8c2b7502fa723d021ae46330b62cd4b043` |
| `Released(uint256 indexed id, address indexed token, address indexed beneficiary, uint256 amount, uint256 releasedTotal)` | `0xb1b9258bbacb7a165db855862dffc472df9f7de7e998193f11f7f00f5ba37d01` |
| `SurplusSwept(address indexed token, address indexed to, uint256 amount, uint256 lockedTotal)` | `0x94c7777c4aa29b0a4126c52f259837bf8d876b6e0692e903f3d260ba2a8f09fd` |

These topic0s differ from Portal 8's `ArgusV5LockVault.Locked(address,address,uint256,uint256)` and from the removed
executor `Locked`. **Key the decoder on topic0 and the vault's address**, and a vesting lock is never read as a
permanent sink (R-VV-10).

**Portal 9 tokens in the vault** (E2, R-VV-12):
- The vault is in every launch's exclusion set (wiring slot 7, `PortalWiring.vestingVault`).
- Locked tokens earn no dividends, and they leave `eligibleSupply`, which raises every other holder's share.
- `lock`, `release` and `sweep` are plain ERC-20 transfers, untaxed.
- Released tokens earn dividends from the **next** transaction (IA-F2; spec §15 "Permissionless release"). Design §C.12
  says that this is "worth one line in the site's copy".

**Address.** The vault is a CREATE2 singleton deployed in stage A, with constructor `(Safe)` (E15). Its salt is
`keccak256("argus.portal9.v1:VestingVault")` = `0xeb6fe444…0604` (spec §0.22 C). The address comes from the regenerated
predicted file, `.line.VestingVault` (`contracts-portal9/script/Portal9DeployBase.sol:1247`). **The committed
`docs/portal9/deploy/portal9-predicted-addresses.anvil.json` is stale.** It still names `lockVault` and has no `VestingVault` (§5).

### 1.4 Selectors

Verified in this window with `cast sig` over the canonical signatures built from `src/types/ArgusV6Types.sol` (enum
`PayoutMode` = `uint8`). That is a hash; no build was run.

```
LaunchParams = (string,string,bytes32,bytes32,bytes32,uint16,uint16,uint16[4],address,
                (uint8,address,(address,uint16)[],bytes32,uint256),address[],uint256,address,uint256,
                (uint16,uint32,uint32,uint16),uint256,bytes32,uint256,uint256)
PermitData   = (address,uint256,bytes)
```

| Function | Now | Was | Record |
|---|---|---|---|
| `launch(LaunchParams)` | **`0x5c093a86`** | `0xe4bb3709` (lane removal); `0x59a8d3e5` (before it) | spec §0.22 C; `LANE_REMOVAL.md` §6 |
| `launchWithPermit(LaunchParams, PermitData)` | **`0x4ec8cc7f`** | `0xad996317` (lane removal); `0xe1616dda` (before it) | as above |
| `previewTerms(address,uint16,uint16,uint16[4])` | `0x78a639da` (unchanged by the vault) | `0x81c219cc` | as above |

PR #144 was written before both changes, so it uses the oldest of these values (§7).

### 1.5 New errors

There are new errors in the Portal (`BadDevLock`, `DevLockWithoutBuy`), in `ArgusV6LaunchMath`
(`DevLockTransferFailed`), in the vault (14 errors) and from Delta D1 (`IdentityLaunchNotTakeoverEligible`,
`DuplicateWiredAddress`, `SafeCastOverflowedUintToInt`). Each is listed **in Appendix A** with its selector, its
condition and a draft message. The launch decoder needs the Portal's, `ArgusV6LaunchMath`'s and the vault's error ABIs,
because a vault refusal bubbles up through the launch (Appendix A, "Where the revert surfaces").

### 1.6 Identity launches are not takeover-eligible (Delta D1 I11)

- `TakeoverDesk.applyForTakeover(token, tweetId, contact)` reverts **`IdentityLaunchNotTakeoverEligible(token)`** when
  `CreatorRegistry.identityKeyOf(token) != 0`. The test is the launch's **current** payout mode
  (`src/ArgusV6TakeoverDesk.sol:161-166`; spec §0.21 item 1g; R-CTO-3).
- A launch reassigned to WALLET or SPLIT is eligible again (`src/interfaces/IArgusV6TakeoverDesk.sol:37-44`).
- **Site rule:** read `identityKeyOf(token)` on every render of the token page. While it is non-zero, **hide "apply for
  takeover"** (`DELTA_D1.md` "Follow-ups", I11; spec §0.21 "Not done by this branch").

### 1.7 The bond headroom (C10 ruled 2026-10-12, commit `3339d39f`)

- The site's trade gas limit is `estimate × 12/10 + PORTAL9_BOND_READ_HEADROOM` (`[SITE]
  ark-web/lib/portal9Trade.ts:393`, as cited in spec §6.15).
- `PORTAL9_BOND_READ_HEADROOM = BOND_READ_GAS + BOND_READ_RESERVE` = 600,000 + 187,000 = **787,000 (C10 ruled 2026-10-12, commit
  `3339d39f`; register DR-C-90)**. PR #144 still has 660,000, the pre-D1 reserve (`DELTA_D1.md` "Follow-ups", I14).
- PR #144 adds the headroom only where the hook can read the oracle: an unbonded launch on a non-USD quote, which
  includes every basket (`[SITE] ark-web/lib/portal9Trade.ts:395-398`). Keep that rule.
- **Make it a named value, derived from the two contract constants, and never a literal.** C10 changed
  `BOND_READ_RESERVE` once already (186,000 → 187,000, §0); the regeneration window re-measures at the audited commit.
- Why it matters: a swap sent with less than about 525,000 gas, buy or sell (C10 ruled 2026-10-12, commit `3339d39f`; DR-C-90), skips the bond read, so the
  bonded badge can lag. That lag is an accepted risk (I7, no `confirmBond()`; spec §15 "Live-USD bond"). "The Argus
  site's swaps carry enough gas to latch" (§15) holds only with the headroom above.
- "Bonded" is shown only while it is true (spec §8.1).

### 1.8 Other Delta D1 changes the site sees

- **LineControl is paused from construction** (Delta D1 I9). No launch runs until the Safe's `unpause` (spec §5 step 0;
  error `LaunchesPaused`). The launch page reads `LineControl.launchesPaused()`
  (`src/interfaces/IArgusV6LineControl.sol:42`) and says that launches are paused.
- **The event set changed.** It gained `DexFactoryKindCorrected` (`src/interfaces/IArgusV6LineControl.sol:38`;
  `DELTA_D1.md` "Follow-ups", I8d) and a first `LaunchesPausedSet` by the deployer at construction (`DELTA_D1.md`). The
  lane removal deleted two executor events, and the vault adds three. **Regenerate the event catalogue from the new
  ABIs** (DR-S-06, §3.5). Do not carry over the count "106".

## 2. The UI M ruled (E19; register DR-S-30)

E19 (spec §0.22 A; design §E row 19) has four parts: (a) the launch form, (b) the token page badge, (c) the
beneficiary's locks and Release, and (d) "lock tokens" for any token. §2.5 adds the takeover rule from §1.6.

### 2.1 Launch form: the dev lock (E19 (a))

**Controls.**

| Control | Encodes | Rule (source) |
|---|---|---|
| **"Lock my opening buy"** toggle (E19's name) | off: `devLock = (0, 0, 0, 0)` | Off: all four fields 0, or the launch reverts `BadDevLock` (§1.2). **On only with an opening buy > 0**, or the launch reverts `DevLockWithoutBuy`. Disable the toggle while the opening buy is 0 |
| **Share slider** | `lockBps` | 1…10,000 (0.01%…100%) (R-VV-13). The default position is **OPEN (Potato)**: no ruling |
| **Schedule type** | `count` | Type (a), "all at once": `count = 1`. Type (b), "equal tranches": `count` 2…260 (R-VV-2) |
| Type (a): **the unlock** | `firstUnlockAfter`; `interval = 0` | Seconds **from the block that includes the launch** (E11). Because `count = 1`, the end is `firstUnlockAfter`, so in practice 7 days…1,825 days (`MIN_END`, `MAX_END`). E19 says "date". If the form takes a date, the encoded value is `date − now` and the real unlock is later by the inclusion delay. Show it as "≈" and label it as counted from inclusion. Date or duration input: **OPEN (Potato)** |
| Type (b): **cliff, interval, count** | `firstUnlockAfter = cliff + interval`; `interval`; `count` | The vault's NatSpec defines type (b) as "`firstUnlock` = lock time + cliff + I" (`src/interfaces/IArgusV6VestingVault.sol:13-15`), so the first tranche is one interval after the cliff. Interval 1…365 days; first unlock ≥ 1 day; last tranche `firstUnlockAfter + (count − 1) × interval` within 7…1,825 days (§1.3) |
| **Beneficiary** | `openingBuyRecipient` | Pre-filled with the connected wallet and editable before signing (E3). There is no separate field: it is the opening-buy recipient, which then gets the liquid part and is the lock's beneficiary (§1.2). Refuse a reserved address before signing (spec §8.1 "Refuse reserved payees"; `Portal.isReserved(token, addr)`; error `ReservedAddress`) |
| **"Fixed forever" warning** | — | Shown next to the beneficiary and acknowledged before signing (E4; spec §15 "Fixed beneficiary"). It must say: the beneficiary can never be changed, by anyone, Argus included; if that wallet's keys are lost, the locked tokens can never be released to anyone. Final wording: **OPEN (Potato; M if it counts as a disclosure)** |

**Live preview** (E19: "from `checkSchedule` / `vestedAt`").
1. On every change, `eth_call` **`vault.checkSchedule(firstUnlockAfter, interval, count)`**. A revert is decoded to its
   message (Appendix A.2) and blocks the signature (E9, spec §15 "Late schedule refusal").
2. The tranche table and chart are computed **in the browser with the R-VV-4 formula** (§1.3). `vestedAt(id, t)`
   needs an existing lock id and answers 0 for an unknown one (R-VV-9), so before the launch there is nothing to call
   it on. After the launch, use `vestedAt` on the real id (§2.2).
3. The amount shown is an **estimate**. The output is known only at inclusion. Lower bound:
   `floor(minTokensOut × lockBps / 10,000)`; estimate: the same with the simulated output (DR-S-16). PR #144 defaults
   `minTokensOut` to 0 (DR-S-27, Funds L2). With a lock on, that lower bound means nothing, so the form should require
   a real `minTokensOut`. **OPEN (Potato)**: no ruling.
4. Pre-check `locked ≥ count` on the estimate. Otherwise the vault reverts `AmountBelowCount`, or `NothingReceived` at
   0 (R-VV-2).
5. Show both parts: "locked for {beneficiary}: X" and "liquid to {beneficiary}: out − X".

**Before the signature.**
- **The decoded launch preview must show the dev lock.** It shows the share, the schedule (absolute ≈ dates) and the
  beneficiary, because `devLock` is signed inside the opaque digest (DR-S-21: the site shows the decoded launch
  details before a `launchWithPermit` signature; §1.2).
- **Simulate the whole launch** (`eth_estimateGas`) before asking for any signature (spec §8.1). A vault refusal shows
  up there. The migrated-identity check stays (spec §8.1).
- **Build the digest with the new struct.** Either call `ArgusV6LaunchMath.launchDigest(p, portal, signer, seed, fee)`
  (a `view`, callable directly: `src/libraries/ArgusV6LaunchMath.sol:181-195`), or re-encode `p` with the
  `(uint16,uint32,uint32,uint16)` tuple at field 15 (§1.4). Which one PR #144 does: §3.1.

**After inclusion** the receipt holds `OpeningBuy` (full output) and, with a lock, exactly one vault `Locked` with
`token` = the launch token and `depositor` = the Portal. V5's canary expects exactly one (`docs/portal9/V5.md` §2.6).
Show the lock id and link to §2.3.

### 2.2 Token page: the "Dev supply locked" badge (E19 (b))

**Finding the lock** (E13: no per-token list on chain).
1. Take the launch transaction from the `Launched` event (the index).
2. In its receipt, take the log with address = the vault, topic0 = `Locked` (§1.3), topic2 (`token`) = this token and
   `depositor` = the Portal. Its `id` is the dev lock.
3. No such log means no dev lock, so show no badge.
4. Cache the id: it never changes (V-4).

**Reads.**
- `getLock(id)`: `amount`, `released`, `firstUnlock`, `interval`, `count`, `beneficiary`.
- `releasable(id)`.
- `vestedAt(id, t)` for the chart.

**What the badge shows** (E19):

| Item | How |
|---|---|
| **Amount** | `amount` (locked at launch) and still locked = `amount − released`. Label which one is which |
| **% of supply** | divide by the fixed supply 1,000,000,000 × 10^18 (spec §5 step 4; `src/types/ArgusV6Types.sol:95` "fixed 1B") |
| **Next unlock** | From the record: before `firstUnlock` it is `firstUnlock`. Otherwise, for `count ≥ 2`, `k = 1 + (now − firstUnlock) / interval`; while `k < count`, the next is `firstUnlock + k × interval`. Otherwise none (fully vested). Tranche `n` pays `floor(amount·n/count) − floor(amount·(n−1)/count)`, and the last one pays the remainder (R-VV-4) |
| **Schedule** | type (a): one unlock at `firstUnlock`. Type (b): `count` tranches every `interval` from `firstUnlock` to `firstUnlock + (count − 1) × interval` |
| Beneficiary | `beneficiary`, marked "fixed forever" |

**Copy rules.**
- **Never call it a burn** (E19). These tokens are locked and then released to a wallet. The seed burn to
  `0x…dEaD` (spec §5 step 11) is a separate item.
- Released tokens are liquid in the beneficiary's wallet. They earn dividends from the next transaction (§1.3).

**OPEN (M):**
- Whether the badge also shows `lockedTotal(token)`, which includes other people's later locks of the same token. The
  design suggests it for "X% of supply locked" (design §C.10), but E19 names the dev lock only.
- What the badge says once the lock is fully released.
- Whether the token page offers Release to any visitor. Anyone may release (E7); E19 places the button with the
  beneficiary (§2.3).

### 2.3 The beneficiary's locks, with Release (E19 (c))

**Reads.**
- `lockCountOf(wallet)`, then `locksOf(wallet, offset, limit)` in pages. The list includes fully released locks.
- Per lock: `releasable(id)`, and the token's symbol and decimals.
- The default wallet is the connected one. Any address can be viewed read-only, since the data is public.

**Per lock, show:**
- token, amount, released, releasable now;
- the schedule and next unlock (§2.2);
- the beneficiary ("fixed forever");
- whether it is a launch dev lock: `depositor` = the Portal in its `Locked` event. `depositor` is in the event only,
  not in the record (R-VV-2).

**Release.**
- **Release** sends `release(id)`. It is enabled only when `releasable(id) > 0`, because 0 reverts `NothingToRelease`.
- **Release all** sends `releaseMany(ids)` over the ids with `releasable > 0`; the vault skips the rest (R-VV-6).
- Simulate each first (spec §8.1); the gas shown is an estimate (DR-S-16).
- The receipt's `Released` events give the amounts.

**Copy.** The tokens always go to the lock's beneficiary, whoever presses the button (R-VV-5, E7). Anyone may release,
so a beneficiary can receive a tranche at a time they did not choose (spec §15 "Permissionless release").

**Spam.** Anyone can create locks naming any beneficiary, so the list can hold spam. It is paginated for that reason
(R-VV-9). Any filtering beyond pagination (hide unknown tokens, and so on) is **OPEN (Potato)**.

### 2.4 "Lock tokens" for any token (E19 (d))

**Flow.**
1. **Token.** Read its symbol and decimals, the wallet's balance and **`vault.exclusionStatus(token)`**.
2. **Amount, beneficiary and schedule.**
   - The beneficiary is pre-filled with the connected wallet (E3; in `lock`, 0 = `msg.sender`).
   - The schedule controls and live `checkSchedule` preview are the same as in §2.1.
   - Show the "fixed forever" warning (E4).
   - The vault is refused as beneficiary (`BeneficiaryIsVault`).
3. **Approve exactly `amount`** to the vault (PR #144 uses exact approvals only: DR-S-19). Then simulate and send
   `lock(token, amount, beneficiary, firstUnlockAfter, interval, count)`.
4. **Show the credited amount from `Locked.amount`.** It is the measured delta and may be less than requested for a
   fee-on-transfer token (R-VV-2).

**The `exclusionStatus` warning** (E19 (d); spec §15 "Non-Portal-9 tokens' dividends become surplus"). The wording
below is draft (**OPEN: Potato**):

| `(excluded, known)` | Meaning | Warning |
|---|---|---|
| `(true, true)` | The token excludes the vault (every Portal 9 token, E2) | None needed. Info: "locked tokens earn no dividends while locked" (R-VV-12) |
| `(false, true)` | The token has dividends and does **not** exclude the vault (for example a Portal 8 token) | **Warn before signing**: dividends this token pays on the locked amount accrue to the vault as surplus. Only the Argus Safe can sweep that surplus; it never reaches the beneficiary (§15) |
| `(false, false)` | Unknown: the token has no `isExcluded`, or the address has no code | Advisory: the vault cannot tell. Add the §15 "Outside the vault's isolation guarantee" note: for rebasing, fee-on-transfer-out and blocklisting tokens, a release can revert. Argus launch tokens have none of these |

### 2.5 "Apply for takeover"

Hide it while `CreatorRegistry.identityKeyOf(token) != 0` (§1.6). Applications are made at `cto.argus.world` (spec
§8.1). The CTO monitor is a separate follow-up (DR-S-22, DR-S-23). It is not part of this spec.

## 3. The portable logic to carry over from PR #144

G5's recommendation names four pieces of portable logic, and this window adds three register items. The
item IDs **SITE-30/31 and SITE-50/51/53 are not defined anywhere in the repo**. They appear only in the G5 line
(`POTATO_HANDOFF.md` (0.5) row 13), whose source is M's 2026-10-11 handoff, which did not reach the repo. The mapping
below (getLogs split → §3.2, claim-monitor rules → §3.3) is this window's reading of that line. **OPEN (M): confirm
the mapping, or supply the SITE-nn texts.** The file-by-file locations are in Appendix B.

### 3.1 Launch authorization (Appendix B.1)

There is no server signature, allowlist or permit service. The creator's own wallet signs and sends (DR-S-15). What
the port must do:
1. **Preflight** (spec §8.1), from `[SITE] ark-web/lib/portal9Preflight.ts`:
   - wiring;
   - `launchesPaused` (§1.8);
   - a fresh `previewTerms` (new selector);
   - `predictToken`, `isReserved` (snipes, payees, recipient);
   - the quote-symbol check;
   - for IDENTITY payouts, `isProvider` and **`migratedTo(key)`**. A launch on a migrated-away key reverts at step 9
     after ~10.3M gas (spec §8.1, §15).
   - **New:** the dev-lock checks of §2.1 (`BadDevLock` / `DevLockWithoutBuy` locally, `checkSchedule` on the vault).
2. **The fingerprint check** (`[SITE] ark-web/lib/portal9Authorization.ts:66-100`). The digest from
   `ArgusV6LaunchMath.launchDigest` (library selector `0xcd922998`, unchanged) must equal a local recompute. The local
   one is `keccak256(abi.encode(LAUNCH_TYPEHASH, chainId, portal, keccak256(abi.encode(p)), signer, totalAmount,
   deadline))` (`src/libraries/ArgusV6LaunchMath.sol:99-101`, `:258-265`), where `totalAmount` is:
   - for USDC, `seed + openingBuyQuote + fee`;
   - otherwise, `maxSeedQuote + openingBuyQuote` (`:254-256`).

   **Change:** `p` is encoded with `uint16[4]` and the `DevLock` tuple at field 15 (§1.4).
3. **The authorization.**
   - USDC: EIP-3009 `ReceiveWithAuthorization` to the Portal, with `nonce` = the digest and `validBefore` = the
     deadline.
   - Other quotes: a Permit2 witness transfer (the batch form when a fee is due), witness
     `ArgusV6LaunchWitness(bytes32 launchDigest)` (`src/libraries/ArgusV6LaunchMath.sol:102-104`, `:198-252`).
4. **The decoded preview gate** (DR-S-21). It is shown before the typed-data signature and must show every field,
   **the dev lock included** (§2.1).
5. **The estimate after the typed-data signature** (DR-S-16). A pre-signature estimate cannot reach step 9.
   - Simulate the **signed** `launchWithPermit` from the sending wallet, under `min(15,000,000, block gas limit / 2)`.
   - The simulation must return the predicted token (`[SITE] ark-web/lib/portal9Execution.ts:8-44`).
   - Every figure shown is an estimate (spec §8.1).

### 3.2 The getLogs split (Appendix B.2; reading of SITE-30/31, OPEN: M)

What it must do (spec §8.5: the official RPC's limits are 10,000 blocks and 20,000 results per call):
- **Pages** of at most 9,000 blocks (default 2,000), up to the finalized head, with a 32-block reorg margin.
- **Two queries per page:**
  1. the singletons by address, the **vault included** (it is a singleton, §1.3);
  2. the per-launch parts and baskets **by topic only**.
- **The cap fallback.** When query 2 reaches 20,000 results or is refused as too large, retry the same topics filtered
  by address, in chunks of 500. Look-alike spam from a contract nobody indexes would otherwise stall the index for good
  (audit IX-M4, IX-R2-4). A capped answer from Argus's own emitters refuses the page.
- **No automatic bisection.** A range refusal or a capped page stops with "lower `PORTAL9_EVENTS_PAGE_BLOCKS`".
- **The range-limit classifier** (`portal9IsLogRangeLimit`), as in Appendix B.2.
- **The halt rules.** DR-S-01 (halt-clear tool only), DR-S-02 (optional second endpoint, which Potato should set), DR-S-04
  (readers refuse an index older than 900 s) and DR-S-05 (a reorg behind the checkpoint halts; no rewind).
- **Arc USDC logs `Transfer` twice** (from `0x3600…` and `0xffff…fffe`): read both and de-duplicate (spec §8.5).
- **An index-RPC caveat.** The live read of 2026-10-12 got HTTP 403 from the RPC for `eth_getLogs` over part
  of the range (spec §0.22 D, C9). `PORTAL9_INDEX_RPC_URL` must be a paid or keyed endpoint (DR-OPS-28).

### 3.3 The claim-monitor rules (Appendix B.3; reading of SITE-50/51/53, OPEN: M)

It is event-only and sends no alerts (DR-S-09). An external poller reads `GET /api/portal9/claims/anomalies` behind a
bearer token of ≥ 32 characters (DR-S-12) and advances to `judged.throughBlock`. The rules:

| Rule | Severity | Fires when |
|---|---|---|
| `claim-without-signer-setup` | high | the indexed signer policy before the claim was not `wired && !paused && threshold ≥ 2 && signers ≥ threshold` |
| `claim-without-identity-setup` | high (low at amount 0) | the key was not the token's identity, or was migrated away |
| `amount-mismatch` | high | Σ `IdentityPaid` ≠ `Claimed.amount`, or it was not paid from that token's escrow to the signed recipient, for a held key, in the launch's quote |
| `payment-without-claim` | high | an `IdentityPaid` with no `Claimed` |
| `duplicate-claim` | medium | a duplicate `Claimed` |
| `change-near-claim` | medium | a registry or signer change within 600,000 blocks before the claim (DR-S-11; cap 1,000,000) |
| `large-claim` | medium | `amount ≥ PORTAL9_CLAIM_LARGE_THRESHOLD_QUOTE_<quote>` (raw quote units; off unless set; DR-S-10) |
| `signer-log-unmatched` | high | disabled (§3.4) |

States (DR-S-07, DR-S-14): Claimable is the live `owedTo`; Claimed is the contract's `claimedFrom`; also Dust claim
and Never claimed.

**Not built in #144, and required by the register:** flag any claim signed with the cold identity key, by recovering
the signers from each claim's calldata against `claimDigest(c)` (DR-S-29; R-ID-11). It is deferred to the follow-up
with the CTO monitor. **OPEN**: who builds it now that the site moves (M, G9); the signer arrangement (Potato, G4).

### 3.4 Signer-log reconciliation (Appendix B.4)

- Built, but **off** (`PORTAL9_SIGNER_LOG_SOURCE = null`; DR-S-08). R-ID-11 is unmet until the signers exist.
- What it must do: each `Claimed` is covered by ≥ threshold (≥ 2) distinct signer **addresses** whose log entries
  recompute to a valid claim digest and match its provider, subject, recipient and token. Otherwise a high
  `signer-log-unmatched`.
- **Before enabling it**, close the two limits the code states itself (`[SITE] ark-web/lib/portal9SignerLogs.ts:60-66`):
  - the digest is a public hash, not a signature, so the logs' integrity must come from the services;
  - `Claimed` has no nonce, so one logged signature vouches for later identical claims.
- It depends on G4 (the signer arrangement, Potato; it conflicts with DR-OPS-01's option A).

### 3.5 DR-S-06: "every Portal 9 event" (Appendix B.5)

- Builder reading, not confirmed by M: spec §8.5's "every Portal 9 event" = the contracts' own events. ERC-20
  Transfer / Approval and PoolManager Swap / Initialize are not indexed. The CTO monitor reads those itself (DR-S-23).
- **Change:** the catalogue is "106 pairs over 18 contracts" at a pre-lane-removal source. Regenerate it from the new
  ABIs:
  - the vault's `Locked`, `Released` and `SurplusSwept` in;
  - the executor's `Locked` and `LockDeferred` out;
  - `DexFactoryKindCorrected` in;
  - the `uint16[4]` topics for `Launched` and the escrow's `Bound`.
- Recount the number. The vault's `Locked` must never be confused with Portal 8's or the old executor's (§1.3).

### 3.6 DR-S-27: residual site Lows (Appendix B.5)

Builder-logged, not shown to M one by one. They carry over as known issues:
- the opening-buy `minTokensOut` defaults to 0 (Funds L2; with a dev lock, see §2.1 item 3);
- USDC trades reserve no gas (L3);
- the creator signs an opaque digest (I1; resolved by DR-S-21's preview);
- public index routes have no rate limit (API-L3);
- CSP `script-src 'unsafe-inline'`, and no HSTS;
- `npm audit` reports 1 High (`ws` under the unwired WalletConnect).

`arguspad`'s own audit decides which of them apply there (**OPEN: Potato**).

### 3.7 DR-OPS-27: supervisor and Railway defaults (Appendix B.5)

These are builder defaults:
- pass interval 60 s (5–3,600 s, at most a third of the max age);
- backoff 5 s doubling to 300 s;
- run timeout 600 s; shutdown grace 10 s; 100 pages per pass;
- a malformed indexer setting starts the site alone and reports `configError`;
- Railway's healthcheck stays `/`;
- `GET /api/portal9/service-health` uses the same `PORTAL9_CLAIM_MONITOR_TOKEN` bearer and returns 200 only when every
  index is healthy;
- `RAILWAY_DEPLOYMENT_DRAINING_SECONDS=15`.

They apply only if `arguspad` keeps the in-process indexer design (DR-OPS-26). **Alert on the health route**:
otherwise the indexes can stop silently (the DR-OPS-27 risk).

## 4. The Uniswap v4 protocol fee disclosure (C9; spec §15)

**The facts** (spec §0.22 D, C9; read live 2026-10-12; owner M):
- Arc's PoolManager is `0x8366a39CC670B4001A1121B8F6A443A643e40951`
  (`docs/portal9/deploy/portal9-deploy-config.json:142`).
- It had no protocol-fee controller at the fork pin 23,926,200. Its owner set one at block **24,430,314**
  (2026-10-05 18:10 UTC): **`0x2f2bd3F43880b9644211f16d861b0672aaB23782`**, a contract of 3,481 bytes.
- **That controller is not Argus's**, and Argus cannot prevent it (spec §15 "Uniswap v4 protocol fee").
- Between blocks 24,430,314 and 24,730,313 it emitted 19 `ProtocolFeeUpdated` on Arc pools, at 125 to 1,000 pips per
  direction (1,000 = 0.1%, the v4 maximum).
- The rest of the range was not verified (the RPC answered `eth_getLogs` with HTTP 403). Which pools were affected,
  Portal 8's included, is not established.
- It can set a fee on any pool, a Portal 9 pool included, at any time.

**What it does to a Portal 9 trade.** This was measured on a Portal 9 EURC pool with a 1,000 / 1,000 fee
(`contracts-portal9/test/p1d/fork/ArgusV6P1dFork.t.sol:687-700`, `test_fork_v4ProtocolFee`):
- **On a buy, the fee is paid on top of the creator's tax.** The tax is unchanged and the buyer gets fewer tokens
  (≈ 0.096% fewer in the measured case).
- **On a sell, it shrinks the creator's tax base.** The fee is taken in the launch token, so the quote leg is smaller,
  and with it the tax (2,476,288 → 2,471,340) and the seller's proceeds.
- The hook owns only the LP fee, which stays 0 (R-HOOK-1). A protocol fee is outside its control (spec §15, v2.29
  note).

**The disclosure.** §15 said "Monitor it, and disclose it if it is ever enabled on Arc", and it is now enabled. M ruled
on 2026-10-12 (C9) that the site discloses it ("disclose and monitor"). **The wording below is final**: D-1 of
`docs/portal9/DISCLOSURES.md` on `portal9/vesting-vault` (added in `7a047eeb`, read at `256b3821` with `git -C
~/argus/p9-vesting show portal9/vesting-vault:docs/portal9/DISCLOSURES.md`). It is not at this commit. Quoted verbatim;
DISCLOSURES.md lets the site shorten a text but it "must keep its facts". Do not write your own wording.

**D-1. Uniswap's protocol fee is switched on for Arc** (final text, verbatim):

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

**Where the site shows it** (each place is tied to the spec item it extends). The final placement is set with the text
in DISCLOSURES.md, which gives the text for "the site and the launch docs" but names no page. The places below are
this spec's proposal (**OPEN: M / Potato**):

| Place | Why there | Content (final text: D-1 above) |
|---|---|---|
| **Trade panel, buy and sell** | Spec §8.1 "Trading UI": the panel "shows the trade's tax and the surcharge schedule". The protocol fee is part of a trade's cost | buy: may be charged on top of the tax; sell: may reduce what the seller receives and the creator's tax |
| **Launch form, at the tax settings** | The creator sets the taxes (spec §8.1 "Launch UI"), and a sell-side protocol fee shrinks the creator's tax base | the creator-side effect |
| **Token page fee details** | Where the taxes are shown to holders | the same two lines |

**Optional live read** (**OPEN: Potato / M**). The monitoring itself is the keeper's: DISCLOSURES.md D-1 "Monitoring (owner: the keeper)", an alert on every `ProtocolFeeUpdated` for a Portal 9 or Portal 8 pool. The site could read the pool's current fee
with `PoolManager.getSlot0(poolId)`, which returns `protocolFee` packed as `oneForZero << 12 | zeroForOne` in pips, and
`protocolFeeController()`. The fork test reads both
(`contracts-portal9/test/p1d/fork/ArgusV6P1dFork.t.sol:708`, `:714`, `:726`). The disclosure must not depend on that
read: a fee can be set at any time.

## 5. ABIs and addresses

**None is generated here.** Every ABI and address comes from the **regeneration window**, C1 (spec §0.22 D, owner: the
dev team, then M), which regenerates:
- the predicted addresses: 17 line contracts and the Portal, with the vault in stage A;
- the `.anvil` bundles and sidecars;
- the SafeTx anchor sheet;
- the rehearsal fixture and log (`docs/portal9/V5.md` §8 "Regeneration window").

The v2.30 NatSpec edit moved the CBOR metadata of ten `src/` contracts, so their CREATE2 addresses move too (C1).
**Every address in the committed `docs/portal9/deploy/portal9-predicted-addresses.anvil.json` is stale.** It still
names `lockVault`, and the scripts and eventscan refuse it (`docs/portal9/V5.md` §2.3).

**Addresses.**
- Take each one from the regenerated `portal9-predicted-addresses.json`, `.line.<Name>`, with the names of
  `deploy.order` (`docs/portal9/deploy/portal9-deploy-config.json:805-827`): LineControl, QuoteRegistry, FeeRouter,
  **VestingVault**, LaneExecutor, IdentityClaims, CreatorRegistry, TakeoverDesk, TokenFactory, PartsFactory,
  HookFactory, the three readers, BasketFactory, Zap, **LaunchMath**, and Portal (`.portal`).
- The Zap's address is taken only from `.line.Zap` (spec §0.18 item 7; DR-S-18). Treat every line address the same
  way: a copy of the manifest, checked against the Portal's wiring.
- The mainnet manifest exists only after deploy (`POTATO_HANDOFF.md`, "Mainnet deployment manifest").

**ABIs the site needs** (contract-side: what §1–§4 call or decode):

| Contract | Why | New since PR #144 |
|---|---|---|
| `ArgusV6Portal` | `launch`, `launchWithPermit`, `previewTerms`, `isReserved`, `launches`, `isPortal9Launch`, `Launched`, `OpeningBuy`, `Wired`, errors | new selectors, `DevLock`, `uint16[4]`, new errors |
| `ArgusV6LaunchMath` | `launchDigest` (view), `DevLockTransferFailed` | the error; `launchDigest` over the new `p` |
| **`ArgusV6VestingVault`** | §1.3 in full | **new** |
| `ArgusV6LineControl` | `launchesPaused`, `launchFee`, events | `DexFactoryKindCorrected` |
| `ArgusV6CreatorRegistry` | `identityKeyOf`, `payeesOf`, `configOf` | (regenerate) |
| `ArgusV6TakeoverDesk` | `IdentityLaunchNotTakeoverEligible` | the error |
| `ArgusV6TaxHook` | `bonded`, the bond events, `BOND_READ_GAS` | (regenerate; `BOND_READ_RESERVE` is `internal`, so it is not in the ABI: use the named value, §0) |
| `ArgusV6LaneExecutor` | the index | `bucketState` 4-tuple; lock-lane items removed |
| `ArgusV6Escrow`, `ArgusV6IdentityClaims`, `ArgusV6QuoteRegistry`, `ArgusV6FeeRouter`, `ArgusV6Zap`, `ArgusV6Basket(Factory)`, `ArgusV6Token` | as PR #144 uses them (§3, Appendix B) | regenerate all: `alloc` arity, CBOR-moved addresses |
| Uniswap v4 `PoolManager` | `getSlot0`, `protocolFeeController` (§4, optional) | — |

**Pin them.** The site must refuse to start when an ABI's selectors or topics do not match the pins in §1.4 and §1.3.
PR #144's own pinning is in §3 and Appendix B.

## 6. Checklist for Potato, and the OPEN items that touch the site

### 6.1 Checklist

Contracts and ABIs:
- [ ] ABIs taken from the regeneration window (C1), not from PR #144 or this commit's stale `.anvil` files (§5).
- [ ] Selectors pinned: `launch` `0x5c093a86`, `launchWithPermit` `0x4ec8cc7f`, `previewTerms` `0x78a639da` (§1.4).
- [ ] `Launched` topic0 `0xbeab4017…4a4c`; vault `Locked` / `Released` / `SurplusSwept` topic0s (§1.1, §1.3).
- [ ] The event catalogue regenerated: executor `Locked`/`LockDeferred` out, vault events and
  `DexFactoryKindCorrected` in; DR-S-06's count recomputed (§1.8, §3.5).
- [ ] Every address from `.line.<Name>` of the regenerated manifest, `VestingVault` and `LaunchMath` included (§5).

Launch form:
- [ ] Four-share allocation with the exact dividend rule (§1.1).
- [ ] The `LaunchParams` encoder has `devLock` as field 15; the digest is rebuilt over it (§1.2, §2.1).
- [ ] The dev-lock toggle is disabled without an opening buy; off = `(0,0,0,0)` (§2.1).
- [ ] Share slider 1…10,000 bps; type (a) / type (b) controls; type (b) `firstUnlockAfter = cliff + interval` (§2.1).
- [ ] `checkSchedule` is called live and its revert blocks the signature (§2.1).
- [ ] The tranche preview uses R-VV-4 in the browser; amounts are labelled estimates (§2.1).
- [ ] The beneficiary = `openingBuyRecipient`, pre-filled, editable, reserved addresses refused (§2.1).
- [ ] The "fixed forever" warning is shown and acknowledged before signing (E4).
- [ ] The decoded permit preview shows the dev lock (DR-S-21).
- [ ] The whole launch is simulated before any signature (§8.1).
- [ ] A `launchesPaused()` banner (§1.8).

Token page and vault:
- [ ] "Dev supply locked" badge from the launch receipt's `Locked` (depositor = Portal) + `getLock` / `releasable`;
  amount, % of 1B, next unlock, schedule; never "burn" (§2.2).
- [ ] The beneficiary's locks view: `locksOf` paginated, `release` / `releaseMany`, simulate first (§2.3).
- [ ] "Lock tokens" for any token: exact approve, `lock`, the `exclusionStatus` warning, the credited amount shown
  from `Locked.amount` (§2.4).
- [ ] "Apply for takeover" hidden while `identityKeyOf(token) != 0` (§1.6, §2.5).

Trading and disclosures:
- [ ] `PORTAL9_BOND_READ_HEADROOM` = `BOND_READ_GAS + BOND_READ_RESERVE`, a named value, 787,000 (C10 ruled 2026-10-12, commit `3339d39f`) (§1.7).
- [ ] The protocol-fee disclosure in the trade panel, launch form and token page, with the final D-1 text
  (§4).
- [ ] Every error in Appendix A decoded to a message.

Portable logic (§3):
- [ ] Launch authorization ported, with the new `p` encoding (§3.1).
- [ ] The getLogs split ported; the vault in the singleton query (§3.2).
- [ ] The claim-monitor rules and the access rules ported; the cold-key rule scheduled (§3.3).
- [ ] Signer-log reconciliation kept off until G4 and its two stated limits are closed (§3.4).
- [ ] DR-S-27's Lows triaged for `arguspad`; DR-OPS-27's defaults kept or replaced, with alerting on the health route
  (§3.6, §3.7).
- [ ] Every item in §7 fixed in the port, not inherited from #144.

### 6.2 OPEN items that touch the site

Each item is open at this commit. Nothing here is decided.

| # | Item | Owner | Source |
|---|---|---|---|
| O1 | Record the G5 ruling (the site becomes a spec for Potato). Its text is not in the repo | M | this window's brief; `POTATO_HANDOFF.md` (0.5) row 13 |
| O2 | The texts of SITE-30/31 and SITE-50/51/53, or a confirmation of the mapping in §3.2 / §3.3 | M | `POTATO_HANDOFF.md` (0.5) row 13 |
| ~~O3~~ | ~~**C10**: `BOND_READ_RESERVE` and everything derived from it~~ **CLOSED: C10 ruled 2026-10-12, commit `3339d39f`**: reserve 187,000, headroom 787,000, latch threshold ~525,000 (§0, §1.7) | M (ruled) | `portal9/vesting-vault` `3339d39f`; register DR-C-90 there |
| O4 | **C1**: the regenerated ABIs, predicted addresses and manifest (`.line.VestingVault`, `.line.LaunchMath`, …); M approves the config hash (DEPLOY-15) | the dev team, then M | spec §0.22 D, C1; `docs/portal9/V5.md` §8 |
| O5 | **C9**: ~~the disclosure text~~ (final: D-1, §4) and ~~who monitors~~ (the keeper, D-1); still open: the placement (§4 proposes three places) and whether the site reads the live fee | M / Potato | spec §0.22 D, C9; DISCLOSURES.md D-1 on `portal9/vesting-vault` |
| O6 | The E19 details no ruling covers: the share slider's default; date or duration input for type (a); requiring a real `minTokensOut` with a dev lock; whether the badge shows `lockedTotal`; the fully-released badge wording; Release on the token page for any visitor; spam-lock filtering beyond pagination | Potato (the badge items with M) | §2.1–§2.3 |
| O7 | The wording of the "fixed forever" warning, and of every message in Appendix A (all draft) | Potato; M where it is a disclosure (E4) | §2.1; Appendix A |
| O8 | **G4**: the identity signer arrangement. It conflicts with DR-OPS-01's option A, and it blocks signer-log reconciliation and the cold-key rule | Potato | spec §0.22 D, C8; `POTATO_HANDOFF.md` (0.5) row 6 |
| O9 | Who runs the claim monitor (spec §13 ID1) and the three off-chain monitors (S1); who builds the cold-key rule (DR-S-29) | owner per G9 (M) | spec §8.2; `POTATO_HANDOFF.md` (0.5) rows 12, 14 |
| O10 | **G9**: who "the dev team" is. That covers the builder defaults DR-S-06, DR-S-27 and DR-OPS-27, which M has not reviewed | M | `POTATO_HANDOFF.md` (0.5) row 14 |
| O11 | The CTO monitor (deferred; M's three questions: the inactivity window, who sends the 3-day notice, IDENTITY launches; D1 has since made IDENTITY launches ineligible) | M | DR-S-22, DR-S-23 |
| O12 | **G8 / SITE-3**: are the `argus-keeper` writes on? Deploying #144's `railway.json` changes every service that uses it | Potato | `POTATO_HANDOFF.md` (0.5) row 9; DR-OPS-31 |
| O13 | DR-S-02's second endpoint (recommended in production); DR-OPS-29's staging probe (not run) | Potato | DR-S-02, DR-OPS-29 |
| O14 | `arguspad`'s triage of DR-S-27's Lows | Potato | §3.6 |
| O15 | The repo record `LANE_REMOVAL.md` §6 says `ark-web` has "no Portal 9 code on any local branch". That is stale against PR #144 (§7). It is not fixed here: this window adds files only | the dev team | `docs/portal9/LANE_REMOVAL.md` §6 |

## 7. Where PR #144 contradicts the current spec (listed, not fixed)

These are read from `[SITE]` at `b3fdee41`. They are listed, not fixed (the ark-web UI is frozen, G5). Each is
something the port must **not** inherit.

| # | PR #144 does | The spec / source now says | Where in #144 |
|---|---|---|---|
| X1 | A **five-share allocation** with a "Lock" lane (state, defaults 20 × 5, labels, validation message "…liquidity and lock allocations must sum to 100%") | Four shares, with no lock lane (§1.1; spec §0.22 A1) | `ark-web/lib/portal9Draft.ts:17`; `ark-web/app/create/portal9/Portal9LaunchForm.tsx:70`; `ark-web/lib/portal9LaunchReview.ts:42` |
| X2 | The Portal ABI has `uint16[5] alloc` and **no `devLock`**, so `launch` = `0x59a8d3e5`, `launchWithPermit` = `0xe1616dda`, `previewTerms` = `0x81c219cc` | `0x5c093a86`, `0x4ec8cc7f`, `0x78a639da`; `DevLock` at field 15 (§1.4) | `ark-web/lib/fixtures/ArgusV6Portal.site.abi.json` |
| X3 | The manifest parser **requires `.lockVault`**; the deployment check reads `LaneExecutor.lockVault()`; the deployment identity hashes `lockVault=`; `Wired` is decoded with a `lockVault` field | The executor has no `lockVault` (lane removal); slot 7 is `vestingVault` (E18); the manifest has `.line.VestingVault`, and a manifest naming `lockVault` is refused (`docs/portal9/V5.md` §2.3). The `Wired` topic0 is the same (same types), but its field name changed | `ark-web/lib/portal9EventIndexer.ts:59`, `:87-88`; `ark-web/lib/portal9EventIndexStore.ts:48`; `ark-web/lib/portal9EventCatalog.ts:64` |
| X4 | Catalogues and decodes the executor's `Locked(address,uint256,uint256,address)` and `LockDeferred`; the buybacks page shows "lane activity" from them | Both are deleted (§1.1). `Locked` now belongs to the vault, with a different signature (§1.3) | `ark-web/lib/portal9EventCatalog.ts:101-102`; `ark-web/lib/portal9ExecutorIndexer.ts:9`, `:12`, `:34`; `ark-web/app/portal9/buybacks/page.tsx:32` |
| X5 | Reads `laneBudget(4)` ("Lock") on the token page | No fifth lane (`src/types/ArgusV6Types.sol:21-26`) | `ark-web/lib/portal9LaneBudgets.ts:4` |
| X6 | `Launched` and the escrow's `Bound` with `uint16[5]`: wrong topic0s | `Launched` `0xbeab4017…4a4c`; `Bound` changed too (`LANE_REMOVAL.md` §6) | `ark-web/lib/portal9EventCatalog.ts:61`, `:181`; `ark-web/lib/portal9Indexer.ts:6`; `ark-web/lib/portal9LaunchCompanions.ts:7` |
| X7 | The catalogue is "106 pairs over 18 contracts" and has no vault; its test pins it to the ref's pre-lane-removal `contracts-portal9/src` | The vault's three events are new; the count changes (§1.8, §3.5) | `ark-web/lib/portal9EventIndexer.ts:10`; `ark-web/lib/portal9EventCatalog.test.ts:21` |
| X8 | `PORTAL9_BOND_READ_HEADROOM = 660_000n` (the comment says reserve 60k) | 787,000 = 600,000 + 187,000 (**C10 ruled 2026-10-12, commit `3339d39f`**; §1.7) | `ark-web/lib/portal9Trade.ts:389-393` |
| X9 | The protocol-fee line is shown **only when the pool's live `protocolFee` ≠ 0**, with the pre-C9 text | Enabled on Arc since block 24,430,314, and settable on any pool at any time; M ruled a disclosure, final text D-1 (§4) | `ark-web/lib/portal9TradeCopy.ts:31-39`; `ark-web/app/portal9/token/[address]/TradeControls.tsx:244` |
| X10 | The trade copy says the allocation is "creator / burn / dividends / liquidity / lock" | Four shares | `ark-web/lib/portal9TradeCopy.ts:15-16` |
| X11 | The DefiLlama adapter and integrator notes assume five lanes and buy-and-lock (`uint16[5]`, `FEES_TO_LAUNCHED_TOKEN_LOCK`) | Four shares; the BUY group only burns | `ark-web/integrations/defillama/portal9Fees.ts`; `ark-web/integrations/defillama/upstream/dimension-adapters/fees/arguspad/index.ts:74`, `:328`, `:676`; `ark-web/integrations/INTEGRATOR_NOTES.md:76` |
| X12 | No dev-lock UI: no toggle, schedule, beneficiary warning or `checkSchedule` preview; no badge, locks view, Release or "lock tokens" | E19 / DR-S-30 (§2) | `ark-web/app/create/portal9/Portal9LaunchForm.tsx` (absent) |
| X13 | Does not decode the new errors (`BadDevLock`, `DevLockWithoutBuy`, the vault's errors, `IdentityLaunchNotTakeoverEligible`, …) | Appendix A | grep over `ark-web` at the ref: none found |
| X14 | The read-only "CTO desk" panel shows on every launch, IDENTITY launches included. There is no "apply" action, so this does not break the I11 rule, but the panel describes a desk the launch cannot use | IDENTITY launches cannot be taken over (§1.6) | `ark-web/app/portal9/token/[address]/page.tsx:86-93`, `:250-261` |
| X15 | No address variable for the vault | The vault is a line contract the site calls (§1.3, §5) | `ark-web/DEPLOYING.md:171-199` |

Not a contradiction, but noted: #144's launch gas ceiling `min(15,000,000, block gas limit / 2)`
(`ark-web/lib/portal9Execution.ts:8-14`) still covers the dev-lock launch (≤ 13,277,446; spec §0.22 C).

## 8. Link check

Re-run 2026-10-12 (s2) over every path cited in the four files of `docs/portal9/site/` (the three spec files and
`SESSION_LOG_SITE.md`).

**Method.** Each backticked or linked path, minus its `:line` suffix, was resolved with `git cat-file -e`:
- at `HEAD` (`dfbe2b19`), as written or under `contracts-portal9/`, `docs/portal9/` or `docs/portal9/site/`;
- for `[SITE]` paths, at `origin/codex/argus-portal9-site` (`b3fdee41`), as written or under `ark-web/`;
- the new files, in the working tree.

Citations to `portal9/vesting-vault` were checked in `~/argus/p9-vesting`:
- `3339d39f:contracts-portal9/src/ArgusV6TaxHook.sol:96`, `:103` (`BOND_READ_GAS`, `BOND_READ_RESERVE = 187_000`);
- `docs/portal9/DISCLOSURES.md`, present at `256b3821`;
- register DR-C-90 and spec v2.30 §0.22 A row C10, both present.

**Result: 89 paths, 87 found.** The two not found are expected:
- `docs/portal9/DISCLOSURES.md` is not at this commit; it exists on `portal9/vesting-vault` (`7a047eeb`, read at
  `256b3821`), and its D-1 is quoted in §4.
- `portal9-predicted-addresses.json`, the regenerated or mainnet manifest, does not exist until the regeneration
  window and the deploy (§5). The committed `.anvil` file exists and is stale.

**Line numbers** are not checked by the script. Each `src/`, test, script and config line was re-read in this window.
Each `[SITE]` line in §7 and Appendix B was read on the ref with `git show`.

**Selectors and topics** (§1.3, §1.4, Appendix A) were recomputed with `cast sig` / `cast keccak` (hashes of the
signature text; no build).
