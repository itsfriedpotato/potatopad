# Portal 9 vesting vault: addendum for the dev team and the auditor

This document describes `ArgusV6VestingVault`, the contract that holds Portal 9's optional "dev lock", and how a launch
creates that lock. It is written for readers who have never seen this project. Every statement points at the file it
rests on. **Since 2026-10-26 (run A14, session (am-11)):** the hand-off tag is **`portal9-audit-2026-10-26`** on
`portal9/audit-final-1` (keeper `portal9/audit-final-1-keeper` `14a9c77d` (run B12), site spec `portal9/audit-final-1-site`
`f7618e8d`, spec v2.32; `contracts-portal9/src` identical to `portal9-audit-2026-10-19`'s, `tools/deploy-config` changed again
by run A14, the preflight's `--safe-nonce`, AF-202; its commit: `git rev-parse portal9-audit-2026-10-26^{}`); the heads are
listed in `PORTAL9_SCOPE_AND_HANDOFF.md` at the top. Before it: **since 2026-10-25 (run A13, session (am-10)):** the hand-off tag is **`portal9-audit-2026-10-25`** on
`portal9/audit-final-1` (keeper `portal9/audit-final-1-keeper` `14a9c77d` (run B12), site spec `portal9/audit-final-1-site`
`f7618e8d`, spec v2.32; `contracts-portal9/src` identical to `portal9-audit-2026-10-19`'s, `script/` and `tools/deploy-config`
changed by runs A12 and A13); the heads are listed in `PORTAL9_SCOPE_AND_HANDOFF.md` at the top. Before it: **since 2026-10-21 (run A8, session (am-6); re-made by run A9, session (am-7)):** the hand-off tag is **`portal9-audit-2026-10-21`** on `portal9/audit-final-1` (keeper `portal9/audit-final-1-keeper` `379218e2` (run B9), site spec `portal9/audit-final-1-site` `f7618e8d`, spec v2.32); the heads are listed in `PORTAL9_SCOPE_AND_HANDOFF.md` at the top. The vault is unchanged by it. Before it, the audited code was the tag `portal9-audit-2026-10-14` = `e1fac943` (branch `portal9/vesting-vault`, PR #151;
pushed). This file was written at `2e350dd8`, cleaned at `e1fac943`, and corrected after the tag in a docs-only commit
(session log (aj-3)); `src/`, `script/`, `tools/` and the tests are unchanged by it. Line numbers are at commit
`787c1e40`; `src/`, `script/`, `test/` and the root `tools/` are identical at the tag (`git diff 787c1e40 e1fac943`
over them is empty). All paths are relative to the repository root unless they start with
`src/`, `test/`, `script/` or `out/`, which are under `contracts-portal9/`.

Nothing here changes code. The vault, its interface, the Portal and LaunchMath are unchanged since the audit round 2
head `59143672` (checked: `git diff 59143672 787c1e40` over those four files is empty; the vault file's last commit is
`6d553f48`, "Vesting vault: ArgusV6VestingVault").

**Refreshed 2026-10-16 (session (al), `portal9/audit-final-1`; P9 audit final changes AF-79, AF-81; spec v2.31):** §3.1's
rounding sentence corrected (each tranche is the floor or the ceiling of `amount / count`); §5.2 and §6 now state the
double-entry-point exception (AF-62) and rebase / reflection yield as surplus (AF-63); §8.3 records AF-61…AF-63 as
accepted. §8.2's gas figures stand (AF-45 closed: `R2`'s cold run matched them). The vault itself is unchanged.

**Refreshed 2026-10-19 (session (am), run A5; audit round 3, AF-100; spec v2.32):** the Portal no longer checks the
bond after the opening buy (J10: the opening buy may cross the bond), so §4's step 3 is the slippage check only; the
dev lock path past the bond is tested (`test_R_POR_5_devLockOpeningBuyPastTheBond`). The vault is unchanged; the
Portal's line numbers below are at `e1fac943`.

---

## Terms

| Term | Meaning |
|---|---|
| **Argus (M)** | The Argus owner, who makes the final rulings. Written "M" in the repository's records. |
| **Portal** | `ArgusV6Portal` (`src/ArgusV6Portal.sol`), the contract that launches tokens. |
| **LaunchMath** | `ArgusV6LaunchMath` (`src/libraries/ArgusV6LaunchMath.sol`), a linked library the Portal runs with DELEGATECALL, so its calls are made *as the Portal*. |
| **Vault** | `ArgusV6VestingVault` (`src/ArgusV6VestingVault.sol`), one contract that holds any ERC-20 under per-lock vesting schedules. |
| **Lock** | One deposit into the vault, with its own id, token, amount, beneficiary and schedule. Ids run 1, 2, 3, …; id 0 never exists. |
| **Beneficiary** | The only address a lock ever pays. Fixed when the lock is made, forever. |
| **Depositor** | The address that called `lock` and paid the tokens in. It is recorded only in the `Locked` event and has no power over the lock. |
| **Dev lock** | The lock a launch can make out of its own opening buy (below). The Portal is its depositor. |
| **Opening buy** | An optional first purchase of the new token, made inside the launch transaction (spec §5 step 12). |
| **bps** | Basis points: 10,000 bps = 100%. |
| **Tranche** | One unlock step of a schedule. |
| **Type (a) / type (b)** | The two schedule shapes. Type (a): everything at one unlock time (`count = 1`, `interval = 0`). Type (b): `count` equal tranches, `interval` seconds apart (`count` 2…260). |
| **Vested** | The part of a lock that the schedule has unlocked by a given time. |
| **Releasable** | Vested minus already released: unlocked tokens still sitting in the vault until someone sends a `release` transaction. |
| **Still vesting** | Amount minus vested: the part that is really still locked. |
| **`lockedTotal`** | Per token, the sum over that token's locks of (amount − released). It includes releasable tokens. |
| **Surplus** | Tokens in the vault above `lockedTotal` (pushed dividends, stray transfers, and the rebase or reflection yield of a locked token, AF-63). Owned by no lock. |
| **Sweeper** | The one privileged address of the vault: the Portal 9 Safe. It can move surplus only. |
| **Safe** | The Portal 9 multisig wallet (`addresses.safe` in the deploy config). |
| **Measured delta** | The vault's balance after a deposit minus its balance before. The vault credits this, never the amount asked for. |
| **Raw units** | Token amounts in the token's smallest unit (Portal 9 launch tokens have 18 decimals; supply 1,000,000,000 × 10^18). |
| **Stage A** | The first deploy stage: 17 contracts deployed through a CREATE2 deployer, each at a predicted address. |
| **Spec** | `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.30_2026-10-12.md` (v2.30). The vault's requirements are R-VV-1…R-VV-13 in §6.13. |
| **Register** | `docs/portal9/DECISIONS_REGISTER.md`, the log of owner decisions (ids such as DR-C-91). |
| **Rehearsal** | The full deploy run on a local anvil fork of Arc. Its log is `docs/portal9/deploy/portal9-rehearsal-log.anvil.txt`. The last run is the log's final section (line 5519 onward, headed "Hand-off final"), dated 2026-10-14. |
| **Canary** | A real launch made right after deploy, to prove the line works. One canary (EURC quote) carries a dev lock. |

Sources: `src/ArgusV6VestingVault.sol`, `src/interfaces/IArgusV6VestingVault.sol`, `src/types/ArgusV6Types.sol:83-116`,
spec §6.13, `script/Portal9DeployBase.sol:136`, rehearsal log line 5519; the supply figure from the site spec at
`7c226ee8` §2.2 ("the fixed supply 1,000,000,000 × 10^18", citing spec §5 step 4).

---

## 0. Where the vault sits in the deploy

- **Stage A, 4th of 17.** The deploy script lists the stage-A contracts in order, and `VestingVault` is index 3
  (`script/Portal9DeployBase.sol:1256-1274`; `N_LINE = 17` at `:136`). It is deployed through the CREATE2 deployer like the
  others (`_c2Deploy`, `:1225-1241`).
- **Constructor `(Safe)`.** Its init code is `type(ArgusV6VestingVault).creationCode` with `abi.encode(c.safe)`
  (`script/Portal9DeployBase.sol:1283-1285`: "the sweeper is the Safe, immutable; the vault takes no Portal address").
  The constructor refuses address zero (`src/ArgusV6VestingVault.sol:89-92`).
- **Salt.** `keccak256("argus.portal9.v1:VestingVault")` =
  `0xeb6fe444a546b08c048fa9870fae9a8dab0796980b8e20bbbb585ea7d8710604` (`docs/portal9/V5.md` §2.1).
- **Portal wiring slot 7.** The Portal stores ten wired addresses in `PortalWiring`
  (`src/interfaces/IArgusV6Portal.sol:10-24`). The vault is the field `vestingVault`, index 7 (counting from 0), documented
  at `:18-21` as "Slot 7 … Excluded from dividends …, bound as the token's `vault`, reserved (R-POR-8), and the dev lock's
  vault". The stage-B script fills it from the stage-A vault (`script/Portal9PortalStage.sol:94`).
- **What `wire` checks.** Only that slot 7 is non-zero and different from the other nine
  (`src/libraries/ArgusV6LaunchMath.sol:317-343`, `checkWiring`). There is no on-chain identity check: the Portal cannot
  know the Safe (ruling E14, register DR-C-85).
- **What the deploy checker pins instead** (`script/CheckPortal9.s.sol:153-189`, DEPLOY-16): the deployed vault's code
  hash equals this build's `ArgusV6VestingVault(Safe)`; `sweeper() == addresses.safe`; the six limit constants as
  literals; and Portal storage slot 7 holds exactly this vault. Before `wire`, stage B also refuses a predicted vault that
  has no code, whose `sweeper()` is not `addresses.safe`, or whose runtime differs from this build's
  `ArgusV6VestingVault(Safe)` apart from the compiler's metadata tail (`script/Portal9PortalStage.sol:34-53`, audit
  round 2 R2-T-3).
- **Who decided.** Stage A with constructor `(Safe)`: ruling E15, Argus (M), final, recorded 2026-10-12 (spec §0.22 A
  row E15). The rename `lockVault` → `vestingVault` at the same position: ruling E18, Argus (M), 2026-10-11 (register
  DR-C-88).
- **In the final rehearsal** (rehearsal only, not production): the vault was deployed at
  `0x7fE811677013Efa292B5213533AcF8fE3B2Ff78b` by stage-A transaction
  `0x09bd7bdbf0a7e9fc4e6dca528e6f31dd24fd9be400a46de9dfa7175b068bb94c` (rehearsal log line 5583). The production
  address exists only after the mainnet deploy (site spec at `7c226ee8`, §1.3 "Address").

Sources: `script/Portal9DeployBase.sol:29-36, 136, 1225-1241, 1256-1285`; `script/CheckPortal9.s.sol:153-189`;
`script/Portal9PortalStage.sol:34-53, 94`; `src/interfaces/IArgusV6Portal.sol:10-24`;
`src/libraries/ArgusV6LaunchMath.sol:317-343`; `docs/portal9/V5.md` §2.1; spec §0.22 A (E14, E15, E18); register
DR-C-85, DR-C-88; rehearsal log line 5583.

---

## 1. Purpose and design choices

**What it is for.** Argus (M) decided on 2026-10-10 (design decisions 2 and 4; register DR-C-65):
- a launch may optionally lock part of the developer's supply, inside the one-signature launch, with a schedule the
  launcher picks within fixed limits;
- the same vault is general-purpose: anyone can lock any ERC-20 later under the same rules. The dev lock is one user.

**Design choices, and why** (vault NatSpec `src/ArgusV6VestingVault.sol:15-51`; design
`docs/portal9/VAULT_AND_LANE_REMOVAL_DESIGN.md` §C):

| Choice | What it means | Why (source) |
|---|---|---|
| One immutable singleton | No owner, admin, proxy, initializer, `delegatecall`, `selfdestruct` or `receive()` | R-VV-1; design §C.11 |
| Permissionless `lock` | Anyone may lock any ERC-20 for any beneficiary | Decision 4 (general-purpose); R-VV-2 |
| Beneficiary fixed forever | Zero means the caller; otherwise the named address. No setter, transfer, redirect or admin path | Decision 3, Argus (M), 2026-10-10 (DR-C-66); G2/G3/G3c, Argus (M), 2026-10-09/10 (DR-C-68, DR-C-69, DR-C-71) |
| No top-up, no extend | Every `lock` call is a new id; a schedule never moves | E5, E6, Argus (M), 2026-10-11 (DR-C-76, DR-C-77) |
| Permissionless `release` | Anyone may call it; it always pays the lock's beneficiary; the caller chooses only *when* | E7, Argus (M), 2026-10-11 (DR-C-78). Design §C.3: a keeper or the site can push tranches; a beneficiary that is a contract with no call path still receives; it matches how Portal 9 lets anyone push dividends |
| Fixed limits for everyone | First tranche ≥ 1 day; last tranche 7 days…1,825 days; interval 1–365 days; count 1–260; amount ≥ count | E8, Argus (M), 2026-10-11 (DR-C-79) |
| The vault judges the schedule | The Portal adds no schedule check; a bad schedule reverts the launch inside the vault | E9 (variant 1c), Argus (M), 2026-10-11 (DR-C-80): saves Portal bytes |
| Measured delta | `lock` credits balance-after minus balance-before | Design §C.6: crediting the request would promise tokens that are not there, paid out of another lock of the same token |
| Balance re-read after every outbound transfer | `release` and `sweep` revert if the balance fell below `lockedTotal` | Design §C.6: a token that debits the sender extra cannot pull other locks under water |
| `nonReentrant` everywhere state changes | OpenZeppelin `ReentrancyGuardTransient` | Design §C.7: load-bearing in `lock`, where a re-entered deposit would be credited twice |
| No per-token lock list on chain | A per-beneficiary list (paginated) only; a launch's dev lock is found from its transaction's `Locked` event | E13, Argus (M), 2026-10-11 (DR-C-84). Design §C.10: a per-token set "would add ~44k gas to every lock" (an estimate) |
| Locked Portal 9 tokens earn no dividends | The vault is in every launch's dividend-exclusion set | E2, Argus (M), 2026-10-11 (DR-C-73) |

**Who the sweeper is, and why.** The sweeper is an immutable constructor argument, set to the Portal 9 Safe
(`src/ArgusV6VestingVault.sol:71-75`). Its only power is `sweep`: moving surplus above `lockedTotal`. It cannot release,
shorten, redirect or reduce a lock (design §C.11; R-VV-1, R-VV-7). Reasons given in the source:
- surplus exists because tokens can arrive without `lock` (pushed dividends of a token that does not exclude the vault,
  stray transfers); without a sweeper they would be stuck forever (`src/ArgusV6VestingVault.sol:16-20`; spec §15
  "Non-Portal-9 tokens' dividends become surplus");
- it is not rotatable because the Safe rotates its signers behind a stable address, "so a setter would add a takeover
  surface and buy nothing. Losing it costs only the surplus" (`src/ArgusV6VestingVault.sol:71-73`);
- the vault takes no Portal address and trusts no caller; the Portal is just another depositor, which keeps the vault
  general-purpose (design §C.11).

**Accepted risks** (spec §15, lines 2913-2917):
- *Fixed beneficiary* (E4, Argus (M), 2026-10-11, DR-C-75): lost keys, or a token that blocklists the beneficiary, strand
  the lock; there is no redirect. The site discloses it before signing.
- *Outside the isolation guarantee*: negative-rebasing tokens, tokens that charge the sender extra on transfer out, and
  blocklisting tokens.
- *Late schedule refusal* (E9): a bad dev-lock schedule reverts the launch after the deploys and swaps (gas, never funds).
- *Permissionless release* (E7): a beneficiary can receive a tranche at a time it did not choose.

Sources: `src/ArgusV6VestingVault.sol:15-51, 71-75`; `docs/portal9/VAULT_AND_LANE_REMOVAL_DESIGN.md` header (decisions
1-5), §C.3, §C.6, §C.7, §C.10, §C.11; spec §6.13 R-VV-1…R-VV-9, §15 (lines 2913-2917), §0.22 A; register DR-C-65…DR-C-80,
DR-C-84.

---

## 2. The full interface

### 2.1 How the selectors were computed

Every selector below is computed from the build artifact `out/ArgusV6VestingVault.sol/ArgusV6VestingVault.json` (current
for `src/` at this commit), not typed by hand. Functions come straight from the artifact's `methodIdentifiers`. For events
and errors, the canonical signature is built from the artifact's ABI (every input is an elementary type, so no tuple
expansion is needed) and hashed with `cast keccak`; topic0 is the full hash, an error selector its first 4 bytes:

```sh
A=contracts-portal9/out/ArgusV6VestingVault.sol/ArgusV6VestingVault.json; jq '.methodIdentifiers' $A; jq -r '.abi[]|select(.type=="event" or .type=="error")|"\(.type) \(.name)(\([.inputs[].type]|join(",")))"' $A | while read t s; do h=$(cast keccak "$s"); [ $t = error ] && h=${h:0:10}; echo "$t $s $h"; done
```

Cross-checks (also computed): the interface artifact `out/IArgusV6VestingVault.sol/IArgusV6VestingVault.json` has
identical `methodIdentifiers` and identical events and errors, except that the contract's ABI adds two OpenZeppelin
errors (`ReentrancyGuardReentrantCall`, `SafeERC20FailedOperation`). The three topic0s match the ones written in spec
§6.13 R-VV-10 and the site spec at `7c226ee8` §1.3, and the function selectors match the site spec's §1.3 tables.

### 2.2 Functions (21)

| Function | Selector | Kind | Line |
|---|---|---|---|
| `lock(address,uint256,address,uint32,uint32,uint16)` → `uint256 id` | `0x657f2413` | state-changing, `nonReentrant` | 96-133 |
| `release(uint256)` → `uint256 amount` | `0x37bdc99b` | state-changing, `nonReentrant` | 137-140 |
| `releaseMany(uint256[])` → `uint256 total` | `0x0715139b` | state-changing, `nonReentrant` | 143-147 |
| `sweep(address,address,uint256)` | `0x62c06767` | state-changing, `nonReentrant`, sweeper only | 178-192 |
| `checkSchedule(uint256,uint256,uint256)` | `0xcbf22138` | `pure` | 196-210 |
| `getLock(uint256)` → `Lock` | `0xd68f4dd1` | view | 231-233 |
| `releasable(uint256)` → `uint256` | `0xe4bf01a8` | view | 236-240 |
| `vestedAt(uint256,uint256)` → `uint256` | `0xccc42e26` | view | 243-247 |
| `sweepable(address)` → `uint256` | `0xf62c6cc3` | view | 250-254 |
| `lockCountOf(address)` → `uint256` | `0x15e7c79d` | view | 257-259 |
| `locksOf(address,uint256,uint256)` → `(uint256[] ids, Lock[] records, uint256 total)` | `0xe991d21d` | view | 262-278 |
| `exclusionStatus(address)` → `(bool excluded, bool known)` | `0x2ac53358` | view | 283-290 |
| `lockedTotal(address)` → `uint256` | `0x0e4ac0b8` | public mapping getter | 84 |
| `lockCount()` → `uint256` | `0x9b10b6f5` | public getter | 79 |
| `sweeper()` → `address` | `0x9189a59e` | public immutable | 75 |
| `MIN_FIRST_UNLOCK()` → `86400` (1 day) | `0x1a8a9e6e` | constant | 59 |
| `MIN_END()` → `604800` (7 days) | `0x648aa54a` | constant | 61 |
| `MAX_END()` → `157680000` (1,825 days) | `0x553a52e3` | constant | 63 |
| `MIN_INTERVAL()` → `86400` (1 day) | `0xc0368740` | constant | 65 |
| `MAX_INTERVAL()` → `31536000` (365 days) | `0xfede6114` | constant | 66 |
| `MAX_COUNT()` → `260` | `0x77163c1d` | constant | 68 |

(The seconds values of the constants are computed from the `days` literals at the lines shown.) The constructor is
`constructor(address sweeper_)` (line 89).

### 2.3 Events (3)

| Event (canonical signature) | topic0 | Emitted by |
|---|---|---|
| `Locked(uint256 indexed id, address indexed token, address indexed beneficiary, address depositor, uint256 amount, uint64 firstUnlock, uint32 interval, uint16 count)` — `Locked(uint256,address,address,address,uint256,uint64,uint32,uint16)` | `0x0f3475a9968a25c3ab9337f554dd8a8c2b7502fa723d021ae46330b62cd4b043` | `lock` (line 132) |
| `Released(uint256 indexed id, address indexed token, address indexed beneficiary, uint256 amount, uint256 releasedTotal)` — `Released(uint256,address,address,uint256,uint256)` | `0xb1b9258bbacb7a165db855862dffc472df9f7de7e998193f11f7f00f5ba37d01` | `_release` (line 170) |
| `SurplusSwept(address indexed token, address indexed to, uint256 amount, uint256 lockedTotal)` — `SurplusSwept(address,address,uint256,uint256)` | `0x94c7777c4aa29b0a4126c52f259837bf8d876b6e0692e903f3d260ba2a8f09fd` | `sweep` (line 191) |

Indexed fields go to topics 1-3 in the order shown; the rest is ABI-encoded in `data`. So in `Locked`, topic1 = id,
topic2 = token, topic3 = beneficiary, and `data` starts with `depositor`. These topic0s differ by design from Portal 8's
`ArgusV5LockVault.Locked(address,address,uint256,uint256)` and from the removed lane executor's `Locked`, so an indexer
keyed on topic0 can never mix a vesting lock with a permanent sink (`src/interfaces/IArgusV6VestingVault.sol:31-33`;
R-VV-10).

### 2.4 Custom errors (15 declared, plus 2 inherited)

| Error | Selector | Raised by (line in `src/ArgusV6VestingVault.sol`) |
|---|---|---|
| `ZeroAddress()` | `0xd92e233d` | constructor with sweeper 0 (90); `lock` with token 0 (101); `sweep` with token 0 or `to` 0 (180) |
| `ZeroAmount()` | `0x1f2a2005` | `sweep` with amount 0 (181) |
| `BeneficiaryIsVault()` | `0xe93d06e7` | `lock` naming the vault as beneficiary (104) |
| `CountOutOfRange(uint256)` | `0x9720a2ab` | `checkSchedule`: count 0 or > 260 (197) |
| `IntervalOutOfRange(uint256)` | `0xa308282c` | `checkSchedule`: count 1 with interval ≠ 0 (200); count ≥ 2 with interval outside 1–365 days (202) |
| `FirstUnlockTooSoon(uint256,uint256)` | `0xb05f3990` | `checkSchedule`: firstUnlockAfter < 1 day (204) |
| `EndTooSoon(uint256,uint256)` | `0xeb32a05c` | `checkSchedule`: last tranche < 7 days (208) |
| `EndTooFar(uint256,uint256)` | `0x238c04da` | `checkSchedule`: firstUnlockAfter > 1,825 days (206), or last tranche > 1,825 days (209) |
| `NothingReceived()` | `0xb5c74a27` | `lock`: the balance did not rise (109) |
| `AmountBelowCount(uint256,uint256)` | `0xb62ee28a` | `lock`: received < count (111) |
| `AmountTooLarge(uint256)` | `0x08083b2a` | `lock`: received > 2^128 − 1 (112) |
| `NothingToRelease(uint256)` | `0xd79fffd8` | `release`: nothing vested and unpaid, unknown id included (139) |
| `BalanceBelowLocked(uint256,uint256)` | `0x184b4bb3` | `_release` (168) and `sweep` (189): balance after the transfer below `lockedTotal` |
| `NotSweeper(address)` | `0xb560aa7b` | `sweep` by anyone but the sweeper (179) |
| `ExceedsSweepable(uint256,uint256)` | `0x6747bc74` | `sweep` asking more than `sweepable` (184) |
| `ReentrancyGuardReentrantCall()` (OpenZeppelin) | `0x3ee5aeb5` | any re-entry into `lock`, `release`, `releaseMany` or `sweep` (`lib/openzeppelin-contracts/contracts/utils/ReentrancyGuardTransient.sol:27, 57`) |
| `SafeERC20FailedOperation(address)` (OpenZeppelin) | `0x5274afe7` | `safeTransferFrom` / `safeTransfer` when the token returns `false` (`lib/openzeppelin-contracts/contracts/token/ERC20/utils/SafeERC20.sol:33-47`). A token that *reverts* has its own revert data passed through unchanged (same file, `_safeTransfer`, lines 187-191) |

The errors are declared at `src/interfaces/IArgusV6VestingVault.sol:53-72`.

### 2.5 The `Lock` struct (three storage slots per lock)

Declared at `src/interfaces/IArgusV6VestingVault.sol:16-28`; written once by `lock` (`src/ArgusV6VestingVault.sol:118-127`).

| Slot | Field | Type | Meaning |
|---|---|---|---|
| 0 | `token` | `address` | The ERC-20 locked. |
| 0 | `firstUnlock` | `uint64` | Absolute time (seconds) of the first tranche; for type (a), the unlock time. Set to `block.timestamp + firstUnlockAfter` (line 116). |
| 0 | `interval` | `uint32` | Seconds between tranches; 0 when `count == 1`. |
| 1 | `beneficiary` | `address` | The only payee, fixed at lock time forever. Non-zero for every existing id, so `beneficiary == 0` means "no such lock" (lines 153-154, 238, 245). |
| 1 | `lockedAt` | `uint64` | `block.timestamp` of the `lock` call (line 123). |
| 1 | `count` | `uint16` | Number of tranches: 1 = type (a); 2…260 = type (b). |
| 2 | `amount` | `uint128` | The measured delta credited at lock time (line 125). Never changes. |
| 2 | `released` | `uint128` | Paid to the beneficiary so far. Only grows (line 162). |

The interface comment describes type (b) as "`firstUnlock` = lock time + cliff + I" (`:15`). That is a convention for
how a caller chooses `firstUnlockAfter`; the contract itself has no cliff field and simply stores
`block.timestamp + firstUnlockAfter` (line 116). Spec R-VV-2 says the same in other words: "a cliff is a later first
tranche".

### 2.6 Exact behaviour of each function

**`lock(token, amount, beneficiary, firstUnlockAfter, interval, count)`** (lines 96-133). Permissionless. In order:
1. The reentrancy guard (`nonReentrant`, line 98).
2. `token == 0` → `ZeroAddress` (101).
3. `checkSchedule(firstUnlockAfter, interval, count)` (102), with its checks in the order given below.
4. Beneficiary: `0` means `msg.sender` (103); the vault itself → `BeneficiaryIsVault` (104).
5. Reads the vault's balance of `token` (106), pulls `amount` from `msg.sender` with `safeTransferFrom` (107; the caller
   must approve first), reads the balance again (108).
6. Balance did not rise → `NothingReceived` (109). Otherwise `received = after − before` (110).
7. `received < count` → `AmountBelowCount(received, count)` (111): each tranche must be at least 1 raw unit.
8. `received > 2^128 − 1` → `AmountTooLarge(received)` (112). Exactly `2^128 − 1` is accepted
   (`test/vault/ArgusV6VestingVault.t.sol:328`, `test_lock_uint128MaxIsAccepted`).
9. `id = ++lockCount` (117); writes the record (118-127); `lockedTotal[token] += received` (129); adds the id to the
   beneficiary's list (130).
10. Emits `Locked(id, token, b, msg.sender, received, firstUnlock, interval, count)` (132).

Because steps 2-4 come before step 5, a bad token, schedule or beneficiary is refused before anything is pulled
(`test_lock_refusesABadScheduleBeforeAnyPull`, `test/vault/ArgusV6VestingVault.t.sol:299`).

**`checkSchedule(firstUnlockAfter, interval, count)`** (lines 196-210). `pure`. In order:
1. `count == 0 || count > 260` → `CountOutOfRange(count)` (197).
2. If `count == 1`: `interval != 0` → `IntervalOutOfRange(interval)` (200). Else: `interval < 1 day || interval > 365
   days` → `IntervalOutOfRange(interval)` (202).
3. `firstUnlockAfter < 1 day` → `FirstUnlockTooSoon(firstUnlockAfter, 86400)` (204).
4. `firstUnlockAfter > 1,825 days` → `EndTooFar(firstUnlockAfter, 157680000)` (206). This is checked before `end` is
   formed, so the addition cannot overflow (205).
5. `end = firstUnlockAfter + (count − 1) × interval` (207); `end < 7 days` → `EndTooSoon(end, 604800)` (208);
   `end > 1,825 days` → `EndTooFar(end, 157680000)` (209).

It takes no amount, so it does not check amount ≥ count; `lock` checks that on the measured amount (site spec at
`7c226ee8` §1.3, R2-S-7).

**`release(id)`** (lines 137-140). Permissionless. Runs `_release(id)`; if it paid 0 → `NothingToRelease(id)`.

**`_release(id)`** (private, lines 151-171), checks-effects-interactions:
1. Unknown id (beneficiary 0) → returns 0 (153-154).
2. `amt = vested(now) − released` (155). It cannot underflow because vested is monotone and `released` never exceeds it.
   `amt == 0` → returns 0 (156).
3. Effects first: `released += amt` (161-162); `lockedTotal[token] −= amt` (163-164).
4. Interaction: `safeTransfer(beneficiary, amt)` (166). A token revert passes through unchanged.
5. Re-read: `balanceOf(vault) < new lockedTotal` → `BalanceBelowLocked(balance, lockedTotal)` (167-168), which undoes
   the whole call.
6. Emits `Released(id, token, beneficiary, amt, releasedTotal)` (170), where `releasedTotal` is the lock's new cumulative
   `released`.

**`releaseMany(ids)`** (lines 143-147). Permissionless. Sums `_release` over the array. An id with nothing to release, an
unknown id, and an id already paid earlier in the same batch all return 0 and are skipped. A batch that pays nothing
transfers nothing and emits nothing (`test_releaseMany_skipsEmptiesAndUnknownIds`, test file `:373`). It does **not**
skip a lock whose token reverts on transfer out: see §5.

**`sweep(token, to, amount)`** (lines 178-192). In order:
1. Reentrancy guard.
2. `msg.sender != sweeper` → `NotSweeper(msg.sender)` (179).
3. `token == 0 || to == 0` → `ZeroAddress` (180).
4. `amount == 0` → `ZeroAmount` (181).
5. `amount > sweepable(token)` → `ExceedsSweepable(amount, sweepable)` (183-184). Refused, not clamped: "silently
   sending less is how an operator sweeps twice by mistake" (175-176).
6. `safeTransfer(to, amount)` (187); re-read; balance below `lockedTotal` → `BalanceBelowLocked` (188-189).
7. Emits `SurplusSwept(token, to, amount, lockedTotal)` (191). `lockedTotal` is unchanged by a sweep.

**Views.**
- `getLock(id)` (231-233): the record; all zeros for an unknown id.
- `releasable(id)` (236-240): `vested(now) − released`; 0 for an unknown id.
- `vestedAt(id, t)` (243-247): `vested(t)` for any `t`, past or future; 0 for an unknown id.
- `sweepable(token)` (250-254): `balanceOf(vault) − lockedTotal[token]`, or 0 if the balance is not above it.
- `lockCountOf(beneficiary)` (257-259) and `locksOf(beneficiary, offset, limit)` (262-278): the beneficiary's ids, fully
  released ones included (87), in pages; `total` tells a caller when to stop.
- `exclusionStatus(token)` (283-290): an advisory probe of `token.isExcluded(vault)` by raw `staticcall`. Anything but
  one ABI word equal to 0 or 1 answers `(false, false)` ("unknown"), including an address with no code.

None of the views reverts for an unknown id (`test_views_unknownIdAnswersZeroNotRevert`, test file `:654`).

Sources: `out/ArgusV6VestingVault.sol/ArgusV6VestingVault.json` (`methodIdentifiers`, `abi`);
`out/IArgusV6VestingVault.sol/IArgusV6VestingVault.json`; `src/ArgusV6VestingVault.sol:56-290`;
`src/interfaces/IArgusV6VestingVault.sol:13-137`; `lib/openzeppelin-contracts/contracts/utils/ReentrancyGuardTransient.sol`;
`lib/openzeppelin-contracts/contracts/token/ERC20/utils/SafeERC20.sol`; `test/vault/ArgusV6VestingVault.t.sol`; spec
§6.13 R-VV-2…R-VV-10; site spec at `7c226ee8` §1.3.

---

## 3. The schedule math

### 3.1 The formula

`_vested(lock, t)` (`src/ArgusV6VestingVault.sol:219-227`), O(1) whatever `count` is:

```
vested(t) = 0                                   if t < firstUnlock
n         = 1                                   if count == 1
          = 1 + (t − firstUnlock) / interval    otherwise (integer division)
vested(t) = amount                              if n ≥ count
          = floor(amount × n / count)           otherwise
```

- `releasable(id) = vested(now) − released` (line 239). `vestedAt(id, t) = vested(t)` (line 246).
- **Tranche times.** Tranche `k` (1-based) unlocks at `firstUnlock + (k − 1) × interval`. The last tranche is at
  `firstUnlock + (count − 1) × interval`.
- **Rounding.** Every intermediate value rounds **down** (floor), so the vault never pays ahead of schedule. At `n = count`
  the formula returns `amount` itself, so the releases of a lock sum to exactly `amount` (lines 212-218; R-VV-4).
  ~~so the last tranche carries all the rounding dust~~ **Corrected (AF-79, P9 audit final changes, 2026-10-16; `R2 J9`):**
  the dust is spread, not all in the last tranche: **each** tranche, `vested(n) − vested(n − 1)`, is the floor or the
  ceiling of `amount / count` (`test_typeB_tranchesAndExactRemainder`, test file `:134`, asserts 100 or 101 for 1,005
  over 10). In the worked example (§3.2) tranches 4 and 7 each carry one raw unit more.
- **Overflow.** `amount < 2^128` and `n < 2^16`, so `amount × n` fits (line 226).
- **Monotone.** `n` never decreases and `floor(amount·n/count)` is non-decreasing in `n`, so `released` can never exceed
  vested (lines 217-218).
- **Missed tranches.** One release pays every tranche that has unlocked since the last one
  (`test_typeB_skippedTranchesPaidInOneRelease`, test file `:164`).

Small examples already in the tests: 7 units over 3 tranches pay 2, 2, 3 (`test_remainderRounding_indivisibleAmount`,
`:177`); 1,000 units over 7 daily tranches pay 142 at the first tranche and the remaining 858 at the end
(`test_release_effectsAreWrittenBeforeTheTransfer`, `:588`).

### 3.2 Worked example: the EURC canary's dev lock in the final rehearsal

**The inputs.**
- From the rehearsal log, final section (2026-10-14), line 5726 (repeated at 6114):
  `PORTAL9_CANARY_DEVLOCK EURC 0x3f3FF62F719e7b50F0da0245e60028e736d39a1A 1 9418116356338815469488573 0 1791054548`.
  The fields are `<name> <token> <lock id> <amount> <released> <firstUnlock>` (`script/CanaryPortal9.s.sol:791-792`,
  printed at `:849-860`). So: lock id **1**, amount **A = 9,418,116,356,338,815,469,488,573** raw units (about
  9,418,116.36 tokens at 18 decimals), released **0**, firstUnlock **F = 1,791,054,548**.
- From the canary script's constants (`script/CanaryPortal9.s.sol:93-97`): `DEV_LOCK_BPS = 5_000` (50%),
  `DEV_LOCK_FIRST_UNLOCK_AFTER = 1 days`, `DEV_LOCK_INTERVAL = 1 days` (86,400 s), `DEV_LOCK_COUNT = 7`. A type (b)
  schedule at the minimums of ruling E8: seven daily tranches, the first one day after inclusion, the last at seven days
  (`:91-92`).
- **lockedAt (derived).** The log does not print `lockedAt`. The source states the relation: `lock` sets
  `firstUnlock = block.timestamp + firstUnlockAfter` and `lockedAt = block.timestamp` in the same call
  (`src/ArgusV6VestingVault.sol:116, 123`). The status script also refuses to print the line unless
  `k.firstUnlock == k.lockedAt + DEV_LOCK_FIRST_UNLOCK_AFTER` (`script/CanaryPortal9.s.sol:156-160`). So
  **lockedAt = F − 86,400 = 1,790,968,148** (computed).
- Computed UTC dates (from the rehearsal node's block clock, an anvil fork of Arc block 23,926,200; these are not the
  wall-clock date of the run, which was 2026-10-14): lockedAt 2026-10-02 19:09:08; F 2026-10-03 19:09:08; last tranche
  F + 6 × 86,400 = 1,791,572,948 = 2026-10-09 19:09:08.

**`vestedAt(1, t)` at several times** (computed with the formula above; A mod 7 = 2):

| t | n | Arithmetic | vested | still vesting (A − vested) |
|---|---|---|---|---|
| lockedAt = 1,790,968,148 | — | t < F | 0 | 9,418,116,356,338,815,469,488,573 |
| F − 1 = 1,791,054,547 | — | t < F | 0 | 9,418,116,356,338,815,469,488,573 |
| F = 1,791,054,548 | 1 + 0/86,400 = 1 | floor(A × 1 / 7) | 1,345,445,193,762,687,924,212,653 | 8,072,671,162,576,127,545,275,920 |
| F + 86,399 | 1 + 86,399/86,400 = 1 | same as at F | 1,345,445,193,762,687,924,212,653 | 8,072,671,162,576,127,545,275,920 |
| F + 3 × 86,400 = 1,791,313,748 (mid-schedule) | 1 + 3 = 4 | floor(4A / 7) = floor(37,672,465,425,355,261,877,954,292 / 7), remainder 1 | 5,381,780,775,050,751,696,850,613 | 4,036,335,581,288,063,772,637,960 |
| F + 5 × 86,400 = 1,791,486,548 | 6 | floor(6A / 7) = floor(56,508,698,138,032,892,816,931,438 / 7), remainder 5 | 8,072,671,162,576,127,545,275,919 | 1,345,445,193,762,687,924,212,654 |
| F + 6 × 86,400 − 1 | 6 | as above | 8,072,671,162,576,127,545,275,919 | 1,345,445,193,762,687,924,212,654 |
| F + 6 × 86,400 = 1,791,572,948 (the end) | 7 ≥ count | returns A itself | 9,418,116,356,338,815,469,488,573 | 0 |
| any later time | ≥ 7 | returns A | 9,418,116,356,338,815,469,488,573 | 0 |

**Tranche sizes** (computed as vested(n) − vested(n − 1)): tranches 1, 2, 3, 5 and 6 pay
1,345,445,193,762,687,924,212,653; tranches 4 and 7 pay 1,345,445,193,762,687,924,212,654 (one raw unit more, from
rounding). They sum to exactly A.

**What `releasable` would be.** With `released = 0` (as logged), `releasable(1)` at any of these times equals the
vested column. Nothing pays automatically: each amount stays in the vault until someone sends `release(1)`.

**Share of supply** (computed): A / (1,000,000,000 × 10^18) ≈ 0.9418% of the fixed supply was locked at launch.

**The opening buy behind it** (computed from the floor split in §4): `A = floor(out × 5,000 / 10,000)`, so the opening
buy's full output `out` was 2A or 2A + 1 raw units, and the Safe received `out − A` liquid. The log does not print `out`,
so which of the two it was is not stated in the repository.

Sources: `src/ArgusV6VestingVault.sol:116, 123, 212-227, 236-247`; `script/CanaryPortal9.s.sol:83-97, 127-161,
791-792, 842-871`; rehearsal log lines 5519, 5726, 6114; spec §6.13 R-VV-4; `test/vault/ArgusV6VestingVault.t.sol:134,
164, 177, 588`.

---

## 4. How a launch creates a dev lock

### 4.1 The parameters

`LaunchParams.devLock` is a `DevLock` (`src/types/ArgusV6Types.sol:88-93`), the 15th field of `LaunchParams`
(`:111`, between `minTokensOut` and `maxSeedQuote`):

| Field | Type | Meaning |
|---|---|---|
| `lockBps` | `uint16` | Share of the opening-buy output to lock, 1…10,000; 0 when `count == 0` |
| `firstUnlockAfter` | `uint32` | Seconds from the launch's inclusion to the first tranche |
| `interval` | `uint32` | Seconds between tranches; 0 for type (a) |
| `count` | `uint16` | 0 = no lock; 1 = type (a); 2…260 = type (b) |

There is no separate beneficiary field: the beneficiary is `LaunchParams.openingBuyRecipient` (`:109`; ruling E3, Argus
(M), 2026-10-11, register DR-C-74). The partial lock replaced the recommendation "lock all of the opening-buy output"
(ruling E10 overridden, Argus (M), 2026-10-11, DR-C-81).

### 4.2 Step by step

**Step 3 of the launch (validation, before any deploy).** `src/ArgusV6Portal.sol:373-380`:
1. If there is an opening buy, the recipient must be non-zero and not a reserved address (`_checkPayee`, `:373`, `:390-393`).
   The vault is a reserved address (`isReserved`, `:600`), so the vault can never be the dev lock's beneficiary.
2. `count == 0` with any of `lockBps`, `firstUnlockAfter`, `interval` non-zero → **`BadDevLock()`**. `count != 0` with
   `lockBps == 0` or `lockBps > 10,000` → **`BadDevLock()`** (`:376-379`).
3. `count != 0` and `openingBuyQuote == 0` → **`DevLockWithoutBuy()`** (`:380`).
4. The Portal does **not** check the schedule (comment at `:374-375`; ruling E9).

**Step 12 (the opening buy and the lock).** `src/ArgusV6Portal.sol:497-506`:
1. No opening buy → return (`:498`).
2. `locking = devLock.count != 0` (`:499`). With a lock, the swap's output goes to **the Portal itself**; without one,
   straight to `openingBuyRecipient` (`:500`).
3. ~~The bond check (`BundleCrossedTheBond`) and~~ The slippage check (`out < minTokensOut` → `Slippage`) runs on the
   **full** output (`:501-503`; v2.32, AF-100: the bond check is removed, the opening buy may cross the bond).
4. With a lock, the Portal calls `ArgusV6LaunchMath.devLock(token, _w.vestingVault, out, openingBuyRecipient, devLock)`
   (`:504`). It runs by DELEGATECALL, so the approval, the deposit and the transfer below are made by the Portal
   (`src/libraries/ArgusV6LaunchMath.sol:457-462`).
5. Inside `devLock` (`src/libraries/ArgusV6LaunchMath.sol:463-469`):
   - `locked = out × lockBps / 10,000`, rounded down (`:464`);
   - the Portal approves the vault for **exactly** `locked`; a `false` return → `DevLockTransferFailed()` (`:465`);
   - it calls `vault.lock(token, locked, beneficiary, firstUnlockAfter, interval, count)` (`:466`): the vault's own
     `lock`, with the Portal as `msg.sender` (so the Portal is the depositor) and `openingBuyRecipient` as the
     beneficiary;
   - `liquid = out − locked` (`:467`); if non-zero, it is transferred to the beneficiary; a `false` return →
     `DevLockTransferFailed()` (`:468`).
6. `OpeningBuy(token, openingBuyRecipient, quoteIn, out)` is emitted with the **full** output, unchanged by the lock
   (`src/ArgusV6Portal.sol:505-506`; ruling E12 amended, Argus (M), 2026-10-11, DR-C-83). The vault's `Locked` in the
   same transaction carries the locked part. So the liquid amount the recipient received is
   `OpeningBuy.tokensOut − Locked.amount`.

**The approval and its return to 0.** There is no explicit `approve(vault, 0)` call. The approval is exactly `locked`,
and the vault's `lock` pulls exactly `locked` with `transferFrom`, which spends it, so the allowance ends at 0
(`src/libraries/ArgusV6LaunchMath.sol:461-462`: "The approval is exactly `locked` and the vault pulls exactly that, so it
ends at 0"). The unit test asserts `allowance(portal, vault) == 0` after each launch, and that the Portal keeps no tokens
(`test/p1d/ArgusV6Portal.t.sol:1352-1353`, in `_devLockCase`). If anything fails, the whole transaction reverts, so no
allowance survives either way.

**Why the measured delta equals `locked` here.** Portal 9 launch tokens have no transfer fee or transfer hook that moves
value (design §C.12: "`ArgusV6Token` has no transfer fee or transfer hook. `_update` only checkpoints dividends"), so the
vault credits exactly `locked`. The test checks `Locked.amount == locked` and `vault.lockedTotal(token) == locked`
(`test/p1d/ArgusV6Portal.t.sol:1354, 1362`).

**Dividends.** The vault is excluded from dividends on every launch token at step 6 (`src/ArgusV6Portal.sol:409-423`,
`w.vestingVault` at `:416`) and bound as the token's `vault` at step 7 (`:425`). Locked tokens earn nothing and leave
`eligibleSupply` (ruling E2, DR-C-73; R-VV-12).

### 4.3 Errors on this path

Computed from the Portal's artifact `out/ArgusV6Portal.sol/ArgusV6Portal.json` (and LaunchMath's
`out/ArgusV6LaunchMath.sol/ArgusV6LaunchMath.json`) with the same `jq … | cast keccak` method as §2.1:

| Error | Selector | Declared at | When |
|---|---|---|---|
| `BadDevLock()` | `0x7c13a140` | `src/interfaces/IArgusV6Portal.sol:58` | step 3, the shape rule above |
| `DevLockWithoutBuy()` | `0xdcefb266` | `src/interfaces/IArgusV6Portal.sol:59` | step 3, a lock with no opening buy |
| `DevLockTransferFailed()` | `0x5f0c9684` | `src/libraries/ArgusV6LaunchMath.sol:94` | step 12, the token's `approve` or liquid `transfer` returned `false` ("an `ArgusV6Token` never does", `:93`) |

The same two Portal selectors appear in the interface artifact `out/IArgusV6Portal.sol/IArgusV6Portal.json` and in the
site spec's Appendix A at `7c226ee8`.

### 4.4 A vault refusal reverts the whole launch

`devLock` calls `vault.lock` as a plain external call (`src/libraries/ArgusV6LaunchMath.sol:466`), so any vault error
(`FirstUnlockTooSoon`, `IntervalOutOfRange`, `CountOutOfRange`, `EndTooSoon`, `EndTooFar`, `AmountBelowCount`,
`NothingReceived` when `locked == 0`, …) reverts the launch transaction with the vault's revert data unchanged: nothing
is deployed and nothing is paid (`src/ArgusV6Portal.sol:496`: "A vault refusal reverts the whole launch"; R-VV-13). The
site therefore needs the vault's error ABI to decode a failed launch (site spec at `7c226ee8`, Appendix A, "Where the
revert surfaces").

Tests:
- `test_VestingVault_devLockPlainLaunchSplitsAtLockBps` (`test/p1d/ArgusV6Portal.t.sol:1322`): `lockBps` 1, 5,000 and
  10,000, types (a) and (b); exact floor split; beneficiary = `openingBuyRecipient`; depositor = the Portal; allowance 0;
  `OpeningBuy` unchanged; absolute `firstUnlock` in the event.
- `test_VestingVault_devLockShapeRefusedBeforeAnyDeploy` (`:1377`): six bad shapes → `BadDevLock`, a lock with no buy →
  `DevLockWithoutBuy`; the predicted token stays undeployed.
- `test_VestingVault_devLockVaultRefusalRevertsTheWholeLaunch` (`:1411`): five bad schedules revert with the vault's own
  errors, and `locked < count` (a 3-wei opening buy, `lockBps` 1, 260 tranches) reverts `AmountBelowCount`; nothing
  deployed, nothing paid, `launchCount() == 0`.
- `test_VestingVault_devLockBothPermitPaths` and `test_R_POR_13_relayerChangesDevLock`
  (`test/p1d/ArgusV6PortalPermit.t.sol:648, 694`): the lock through both permit paths; a relayer changing any `devLock`
  field makes the launch revert (`devLock` is signed through `launchDigest`, not in `termsHash`; R-VV-13).
- `test_fork_devLock_allPathsAndWorstCaseGas` (`test/p1d/fork/ArgusV6P1dFork.t.sol:451`): the same on an Arc fork.

Sources: `src/types/ArgusV6Types.sol:83-116`; `src/ArgusV6Portal.sol:373-380, 390-393, 409-425, 489-507, 596-601`;
`src/libraries/ArgusV6LaunchMath.sol:93-94, 456-469`; `src/interfaces/IArgusV6Portal.sol:56-59, 112-115`; the Portal,
LaunchMath and interface artifacts; `test/p1d/ArgusV6Portal.t.sol:1314-1410`; `test/p1d/ArgusV6PortalPermit.t.sol`;
`docs/portal9/VAULT_AND_LANE_REMOVAL_DESIGN.md` §C.12; spec §6.13 R-VV-13, §0.22 A (E2, E3, E9, E10, E12); register
DR-C-73, DR-C-74, DR-C-80, DR-C-81, DR-C-83; site spec at `7c226ee8` §1.2 and Appendix A.

---

## 5. Releasing, sweeping, and the two totals

### 5.1 `release` and `releaseMany`

- `release(id)` pays `vested(now) − released` to the lock's beneficiary, whoever calls it, and reverts
  `NothingToRelease(id)` when that is 0 (§2.6). A stranger calling it pays the beneficiary, never themselves
  (`test_release_permissionlessAlwaysPaysTheBeneficiary`, `test/vault/ArgusV6VestingVault.t.sol:360`).
- `releaseMany(ids)` skips empty, unknown and already-paid ids (§2.6).

**`releaseMany` is all-or-nothing against planted locks (audit round 2 R2-C-1, Low, proven).** A lock whose token
*reverts* on transfer out is not skipped: `_release` returns 0 only for an unknown id or nothing vested
(`src/ArgusV6VestingVault.sol:153-156`), so for a payable lock it calls the token, and the token's revert undoes the
whole batch. Since anyone can lock any token for any beneficiary, a stranger can lock 1 unit of such a token naming a
victim. That lock appears in `locksOf(victim)` forever, and `releaseMany(locksOf(victim))` then reverts every time.
`release(id)` on each of the victim's real locks still pays; no locked wei is at risk.
- Proof: a scratch test in `docs/portal9/audit/round2/CONTRACTS_TOOLING_FINDINGS.md` (R2-C-1, lines 324-379), deleted
  before commit; it logged `release(id 1) alone paid 1000000000000000000000000` after the batch reverted.
- Kept as a regression: the adversarial invariant handler's `releaseMany` asserts that a batch holding one payable lock
  of a frozen token reverts with the token's message and changes nothing
  (`test/vault/ArgusV6VestingVaultInvariant.t.sol:313-338`), and `test_RA_T_5_theAdversarialPathsRun` (`:440`) forces that
  path once.
- Accepted in the contract: see §8.3.

### 5.2 Sweeping: what can and cannot be swept

- **Can be swept:** for each token, `sweepable(token) = balanceOf(vault) − lockedTotal[token]` (saturating at 0). That is
  pushed dividends of tokens that do not exclude the vault, direct transfers, the whole balance of any token that has
  no lock at all (its `lockedTotal` is 0), and **(AF-63) the yield of a rebasing or reflection token while it is
  locked**: a positive rebase or a reflection raises the vault's balance above `lockedTotal`, the lock still pays only
  its `amount`, and the excess is surplus the Safe can sweep. No document said so before 2026-10-16.
- **Can never be swept:** any wei counted in `lockedTotal[token]` ~~(never a locked wei)~~, **for a token with one
  address. Exception (AF-62, accepted as Info; `R2 J8`):** a double-entry-point token (two addresses over one balance).
  `lockedTotal` is keyed per address (`src/ArgusV6VestingVault.sol:84`) but the balance is shared, so `sweepable` read
  through the second address does not see the first address's locks, and the Safe could sweep locked tokens through it
  (`:183-189`). That includes tokens that have vested but not been
  released, because `lockedTotal` falls only inside `_release` (`src/ArgusV6VestingVault.sol:163-164`). Two guards
  enforce it: the bound before the transfer (`:183-184`) and the re-read after it (`:186-189`), which catches a token that
  debits the vault more than `amount` (`test_sweep_reReadCatchesASenderTaxingToken`, test file `:431`).
- Only the sweeper may call it; amounts above `sweepable` are refused with both numbers, never clamped; a sweep never
  changes `lockedTotal` (`test_sweep_boundsAndAccess`, `:398`). Surplus never changes what a lock pays
  (`test_surplusNeverDisturbsTheLocks`, `:691`).
- Portal 9 launch tokens exclude the vault from dividends, so they accrue nothing to it. A non-Portal-9 token that pays
  dividends and does not exclude the vault (e.g. a Portal 8 token) accrues them to the vault as surplus, recoverable only
  by the Safe's `sweep` (spec §15; design §C.12). `exclusionStatus` lets a site warn before such a lock.
- **Who can reach AF-62 and AF-63:** only the Safe (the sweeper), and only for third-party tokens locked through the
  site's "Lock tokens for any token" (site spec §2.4, whose copy warns about both, on `portal9/audit-final-1-site`,
  `7777ef49`).
  Portal 9 launch tokens are plain ERC-20s with one entry point, no rebase and no reflection. Accepted, not coded (no
  `src/` change, rule 1; spec v2.31 §15).

### 5.3 `lockedTotal` and "releasedTotal"

- **`lockedTotal[token]`** (public mapping, `src/ArgusV6VestingVault.sol:84`): the sum of `amount − released` over that
  token's locks, every depositor's. It rises by the measured delta in `lock` (`:129`), falls by each payment in `_release`
  (`:163-164`), and does not move on `sweep`. It is not the vault's balance (`:82-83`). Invariant V-1 (§8).
- **There is no `releasedTotal` view or storage variable.** `releasedTotal` is the last field of the `Released` event: the
  lock's cumulative `released` after that payment (`:161-162, 170`). Per lock, `getLock(id).released` gives the same
  number. The vault keeps no per-token total of releases; the repository does not provide one other than by summing
  `Released` events.
- Audit round 2 R2-C-3 found that `releasedTotal` was asserted only on one full release. It is now asserted across partial
  releases, including skipped tranches and a `releaseMany` (`test_R2_C_3_releasedTotalAcrossPartialReleases`,
  `test/vault/ArgusV6VestingVault.t.sol:56`).
- The site spec says `lockedTotal` must never be shown as "locked", because it includes vested-but-unreleased tokens and
  third parties' locks (site spec at `7c226ee8` §1.3, §2.2, R2-S-1).

Sources: `src/ArgusV6VestingVault.sol:79-87, 129, 137-192, 250-254`; spec §6.13 R-VV-5…R-VV-7, §15;
`docs/portal9/audit/round2/CONTRACTS_TOOLING_FINDINGS.md` R2-C-1, R2-C-3; `test/vault/ArgusV6VestingVault.t.sol`;
`test/vault/ArgusV6VestingVaultInvariant.t.sol:214-339, 440-466`; site spec at `7c226ee8` §1.3, §2.2.

---

## 6. Token edge cases

The vault's NatSpec lists what is outside its guarantee: "negative-rebasing tokens, tokens that charge the SENDER extra on
transfer out, and blocklisting tokens. For those, isolation among locks of the same token can fail, or a release can
revert" (`src/ArgusV6VestingVault.sol:40-44`; spec §15). Argus launch tokens are plain OpenZeppelin ERC-20s with neither
property (same lines). What the tests show for each class (mocks in `test/vault/mocks/VaultMocks.sol` unless noted):

| Token class | What happens | Test (file : function) |
|---|---|---|
| **Fee-on-transfer (the receiver gets less)** — `MockFeeOnTransferToken`, 10% burned | `lock` of 1,000 credits **900**, the measured delta; `Locked.amount = 900`. At the unlock the vault pays 900, and the beneficiary receives 810 (the token takes its fee again). The vault's accounting is unaffected. If the delta is below `count`, `AmountBelowCount`. | `test/vault/ArgusV6VestingVault.t.sol` : `test_feeOnTransfer_creditsTheMeasuredDelta` (469). Also a 1% fee token in the adversarial invariant (`test/vault/ArgusV6VestingVaultInvariant.t.sol` : `invariant_R2_C_3_adversarialTokensKeepV1toV4`, 468), which asserts "the measured delta is credited" on every lock |
| **Sender-tax (debits the sender extra)** — `MockSenderTaxToken` | A release that would take other locks' tokens reverts `BalanceBelowLocked(0, 1000)` whole; `lockedTotal` and `released` unchanged. A sweep that would cross the locks reverts `BalanceBelowLocked(900, 1000)`. | `test_release_reReadProtectsOtherLocks` (448); `test_sweep_reReadCatchesASenderTaxingToken` (431) |
| **Blocklisting** — `MockBlocklistToken` (`test/p1a/mocks/MockTokens.sol:24`) | While the beneficiary is blocked, `release` reverts with the token's own message ("blocklisted"), and so does a `releaseMany` holding that lock. The lock is intact. Once the token's issuer unblocks the address, the release goes through. With a beneficiary fixed forever, a permanent block strands the lock (accepted, E4). | `test_blocklistingToken_releaseBlocksAndRecovers` (608) |
| **Freezable / paused** — `MockFreezableToken` | While frozen: `lock` of it reverts and nothing is locked; `release`, `sweep` and any `releaseMany` holding one of its payable locks revert with "frozen" and change nothing. Other tokens' locks are unaffected. After thawing, every lock pays in full. | `test/vault/ArgusV6VestingVaultInvariant.t.sol` : `AdversarialVaultHandler` (214-415), `test_RA_T_5_theAdversarialPathsRun` (440), `invariant_R2_C_3_adversarialTokensKeepV1toV4` (468) |
| **Reverts on transfer out of the vault ("poison")** | Not skipped by `releaseMany`; reverts the whole batch (R2-C-1, §5.1). `release` of other locks still works. | Proven by a deleted scratch test (`docs/portal9/audit/round2/CONTRACTS_TOOLING_FINDINGS.md` R2-C-1); the same behaviour is asserted with the freezable token in the adversarial handler (`:313-338`) |
| **Re-entrant (transfer hook calls back)** — `MockReentrantToken` | A nested `lock`, `release`, `releaseMany` or `sweep` is refused with exactly `ReentrancyGuardReentrantCall`; the outer call completes once. Views are not guarded, and a hook sees `released` and `lockedTotal` already written before the transfer. | `test_reentrantToken_lockInsideLockIsRefused` (491), `test_reentrantToken_releaseInsideReleaseIsRefused` (514), `test_reentrantToken_releaseManyInsideReleaseManyIsRefused` (556), `test_reentrantToken_sweepInsideSweepIsRefused` (571), `test_release_effectsAreWrittenBeforeTheTransfer` (588) |
| **Returns `false` instead of reverting** | `SafeERC20FailedOperation(token)` from OpenZeppelin (§2.4). | No vault test found in `test/` |
| **Negative-rebasing** | Outside the guarantee (NatSpec above). | No vault test found in `test/` |
| **Positive-rebasing or reflection** (AF-63) | The lock pays its `amount`; the yield is surplus the Safe can sweep (§5.2). Accepted, documented. | No vault test (the behaviour follows from `sweepable`, §5.2) |
| **Double entry point** (AF-62) | `lockedTotal` is per address and the balance shared: the Safe could sweep locked tokens through the second address (§5.2). Accepted as Info, documented. | No vault test |
| **No `isExcluded` surface / no code** | `exclusionStatus` answers `(false, false)`, never reverts. | `test_exclusionStatus` (661) |
| **Two different tokens** | Isolated: releasing one token's lock leaves the other's `lockedTotal` untouched. | `test_twoTokensAreIsolated` (700) |

Notes on test quality (audit round 2 R2-C-3, `docs/portal9/audit/round2/CONTRACTS_TOOLING_FINDINGS.md` lines 405-419):
- Fixed (Fixed-pending-verify, `1b8ae73f`; `docs/portal9/audit/AUDIT_CHANGELOG.md` R2-C-3): the `releasedTotal` test and
  the adversarial-token invariant above.
- The finding also listed: no test of `sweepable`'s zero branch (balance below `lockedTotal`), no test of
  `exclusionStatus`'s `w > 1` and reverting-token branches, and that the nested call in
  `test_reentrantToken_lockInsideLockIsRefused` would also fail on allowance without the guard. The test index
  (`docs/portal9/audit/AUDIT_TEST_INDEX.md` §19) names no test for these three; this document found none either.

Sources: `src/ArgusV6VestingVault.sol:28-44`; `test/vault/ArgusV6VestingVault.t.sol:430-633, 661-717`;
`test/vault/ArgusV6VestingVaultInvariant.t.sol:207-496`; `test/vault/mocks/VaultMocks.sol`;
`test/p1a/mocks/MockTokens.sol:24`; spec §15; `docs/portal9/audit/round2/CONTRACTS_TOOLING_FINDINGS.md` R2-C-1, R2-C-3;
`docs/portal9/audit/AUDIT_TEST_INDEX.md` §19.

---

## 7. Third-party locks, and how to identify the real dev lock

**Anyone can lock any token for anyone.** `lock` is permissionless and takes any beneficiary (R-VV-2; decision 4). So
anyone can create a lock of a launch's token, of any amount and schedule, naming the launch's creator. It will appear in
`locksOf(creator)` and in `lockedTotal(token)` exactly like the real one.

**What cannot be forged.** The `depositor` field of the `Locked` event is the only thing that marks the Portal's dev lock,
and it is **not** stored in the `Lock` record (audit round 2 R2-C-4, Info). The event is emitted by the vault with
`depositor = msg.sender` (`src/ArgusV6VestingVault.sol:132`), so `depositor` is the Portal only when the Portal itself
called `lock`. In `src/` the only call into `lock` is `ArgusV6LaunchMath.devLock` (`src/libraries/ArgusV6LaunchMath.sol:466`),
reached only from the launch's step 12 (`src/ArgusV6Portal.sol:504`); this was checked by searching `src/` for `.lock(`. Combined with the vault's address and the launch
transaction, that gives a rule no third party can satisfy:

1. Take the launch transaction (from the Portal's `Launched` event).
2. In its receipt, take the log whose **emitter is the vault's address**, whose **topic0 is `Locked`**
   (`0x0f3475a9…4b043`), whose **topic2 (token) is this token**, and whose **`depositor` (first word of `data`) is the
   Portal**. Its topic1 is the dev lock's id.
3. No such log: no dev lock.
4. The id never changes (V-4), so it can be cached.
5. Every other lock of the token (another depositor, or not in the launch transaction) is a **third-party lock** and must
   be kept out of every dev-lock figure.

This is the rule in spec R-VV-6's note and R-VV-9 (E13), in the site spec at `7c226ee8` §2.2 "Finding the lock", and in
the register (DR-C-92). The deploy tooling applies the same rule: `CanaryPortal9Status` reads the vault's logs in the
launch block and requires exactly one `Locked` whose emitter is the vault, token and beneficiary match, and depositor is
the Portal (`script/CanaryPortal9.s.sol:127-161`; audit round 2 R2-T-2), and the event scan compares only Portal-deposited
locks (`tools/portal9-eventscan/eventscan.py:680-683`). Tests: `test/deploy/CanaryDevLock.t.sol` (for example
`test_R2_T_2_strangerLockAfterTheDevLockChangesNothing` at `:150`, `test_R2_T_2_aPerfectForgeryInTheSameBlockChangesNothing`
at `:165`, `test_R2_T_2_onlyTheVaultsLiveLogsCount` at `:224`). The final rehearsal planted two stranger locks after the
canary (a 1-wei WETH lock for an unrelated address, and a 1-unit lock of the EURC canary token for the Safe); the status
script still found dev lock id 1 and counted one other lock (`PORTAL9_CANARY_OTHER_LOCKS EURC 1`; rehearsal log lines
6106-6115).

**Spam.** Spam locks naming a victim only lengthen that victim's paginated `locksOf` list (R-VV-9); a site should list
them labelled as third-party locks, and never batch them into `releaseMany` (§5.1).

**What the site shows** (site spec at `7c226ee8`, §2.2 and §2.3; ruling E19, Argus (M), final):

| Item | How it is computed |
|---|---|
| Locked at launch | `amount` |
| **Still vesting** (the only figure called "locked") | `amount − vestedAt(id, now)`, with `now` = the latest block's timestamp |
| Available to release now | `releasable(id)`, shown separately and never counted as locked: these tokens have vested and wait only for a `release` transaction |
| Released so far | `released` |
| % of supply still vesting | still vesting ÷ 1,000,000,000 × 10^18 |
| Next unlock | before `firstUnlock`: `firstUnlock`; else for `count ≥ 2`, `k = 1 + (now − firstUnlock) / interval`, next = `firstUnlock + k × interval` while `k < count`; else none |
| Beneficiary | marked "fixed forever" |

Copy rules from the same sections: never call it a burn; **release is a transaction, never automatic** (nothing pays a
tranche when it unlocks; anyone may send `release(id)`, and the tokens always go to the beneficiary); the site releases
lock by lock and has no `releaseMany` over a beneficiary's locks (R2-C-1). Whether the badge also shows `lockedTotal`
is OPEN (M) in that spec; if shown, it is labelled "held by the vault for this token (vested or not, every depositor)",
never "locked".

Sources: `src/ArgusV6VestingVault.sol:96-133`; `src/interfaces/IArgusV6VestingVault.sol:34-45`; spec §6.13 R-VV-2,
R-VV-6 note, R-VV-9; register DR-C-84, DR-C-91, DR-C-92; `docs/portal9/audit/round2/CONTRACTS_TOOLING_FINDINGS.md` R2-C-4;
`script/CanaryPortal9.s.sol:104-177`; `tools/portal9-eventscan/eventscan.py:60, 680-694`; `test/deploy/CanaryDevLock.t.sol`;
rehearsal log lines 6106-6115; site spec at `7c226ee8` §1.3, §2.2, §2.3.

---

## 8. Invariants, gas, and accepted findings

### 8.1 Invariants

The vault's invariants, per token, as stated in its NatSpec (`src/ArgusV6VestingVault.sol:46-51`) and design §C.8:

| ID | Statement | Tests |
|---|---|---|
| **V-1** | `lockedTotal[token] == Σ (amount − released)` over that token's locks | `test/vault/ArgusV6VestingVaultInvariant.t.sol` : `invariant_V1_V3_V4_locksAndTotalsAgree` (166, plain tokens); `invariant_R2_C_3_adversarialTokensKeepV1toV4` (468, plain + fee-on-transfer + freezable) |
| **V-2** | `lockedTotal[token] ≤ token.balanceOf(vault)`; checked by `release` and `sweep` themselves | `invariant_V2_lockedNeverExceedsBalance` (200); `invariant_R2_C_3_adversarialTokensKeepV1toV4` (468) |
| **V-3** | `released ≤ vested(now) ≤ amount`; `released` only increases; total ever released == `amount` | `invariant_V1_V3_V4_locksAndTotalsAgree` (166; also "the end vests everything"); `invariant_R2_C_3_…` (468); fuzz: `test/vault/ArgusV6VestingVaultFuzz.t.sol` : `testFuzz_vestedMatchesTheTrancheReference` (63), `testFuzz_vestedIsMonotone` (89), `testFuzz_releaseSequencePaysExactlyTheAmount` (111) |
| **V-4** | beneficiary, token, amount and schedule never change after `lock`; every outbound transfer of a lock's tokens goes to its beneficiary (`sweep` bounded by V-2) | `invariant_V1_V3_V4_locksAndTotalsAgree` (166; per-call payment checks in `VaultHandler`); `invariant_R2_C_3_…` (468; batch payments measured from balances, `:339-366`) |

Both vault invariant suites run with `fail-on-revert = true` (`test/vault/ArgusV6VestingVaultInvariant.t.sol:148-149,
424-425`; R-VV-11). The limits are fuzzed by `testFuzz_checkScheduleAcceptsExactlyTheLimits` (Fuzz file, 148).

On the full line (the real vault with real launches; spec §9.1 row "VV", R-VV-12), three more invariants in
`test/fullline/ArgusV6FullLineInvariant.t.sol`:
- `invariant_VV_lockedDevSupplyExcludedFromDividends` (487): the vault is excluded, owed nothing, outside `eligibleSupply`;
- `invariant_VV_lockedDevSupplyUntaxedInAndOut` (506): the vault holds exactly the unreleased part; the beneficiary holds
  exactly its liquid share plus every release;
- `invariant_VV_lockedDevSupplyReleasedOnlyToBeneficiary` (526): the beneficiary never changes; `released` equals what it
  was paid; never ahead of vesting.

That file is outside the `make ci` gate for time; it runs in the `invariants` job and through `make fullline-invariants`
(spec §9.1 row VV). The full test map is `docs/portal9/audit/AUDIT_TEST_INDEX.md` §15 (rows VV-1…VV-5, V-1…V-4, VV-H) and
§19 (R2-C-3). `docs/portal9/audit/INVARIANT_COVERAGE.md` covers the system invariants I-1…I-18 and predates the vault; it
has no vault rows. Mutation evidence: the vault mutant list 57 of 57 killed with 1 equivalent, the dev-lock list 16 of 16
(`tools/mutate/mutants/devlock.json`; last run `RESULTS_BOND_RESERVE.md`, 2026-10-13; spec §15). Its first run, 17 of 17
(`docs/portal9/audit/mutation/vesting-vault/RESULTS.md`, 2026-10-12), included P23r, which moved to `portal.json` in V5
(`docs/portal9/V5.md`).

### 8.2 Gas

**Forge gas report (2026-10-14, session (aj-2)).** No gas snapshot file exists in `contracts-portal9/`; this report was
run for this document at commit `4b44a5da` (the vault's `src/` is unchanged since; the commit that adds this section
changes docs only), Foundry 1.7.1, default profile (plain build; fuzz 512 runs, invariant 256 × 500), from
`contracts-portal9/`:

```
forge test --match-path 'test/vault/*.t.sol' --no-match-path '*fork*' --gas-report
```

4 suites (`ArgusV6VestingVault.t.sol` 36, `ArgusV6VestingVaultFuzz.t.sol` 4, `ArgusV6VestingVaultInvariant.t.sol` 2 + 2):
44 passed, 0 failed. The `ArgusV6VestingVault` rows:

| Function | Min | Avg | Median | Max | Calls |
|---|---|---|---|---|---|
| `lock` | 12,143 | 149,251 | 152,279 | 308,651 | 62,149 |
| `release` | 1,267 | 12,141 | 1,738 | 131,712 | 62,796 |
| `releaseMany` | 1,592 | 30,043 | 26,504 | 174,074 | 59,940 |
| `sweep` | 3,401 | 17,122 | 16,229 | 120,792 | 58,446 |

Deployment cost in the same report: 1,235,715; its "size", 5,646 bytes, is the length of the creation transaction's
data (init code 5,614 + the 32-byte `sweeper_` argument; forge v1.7.1 `crates/forge/src/gas_report.rs` line 96,
`contract_info.size = trace.data.len()`; init code length from `out/ArgusV6VestingVault.sol/ArgusV6VestingVault.json`
`bytecode.object`), not the 5,460-byte runtime code (`deployedBytecode.object`, same artifact). How to read these: forge's gas report measures the
call to the vault only (no 21,000 base cost, no calldata), over every call the tests make, reverting calls included; most
calls come from the invariant handlers, so the median is that mix (`release`'s median, 1,738, is below the cost of any token transfer, so at least half
the calls paid nothing or reverted early), not a typical user transaction. The min and max bound what the suites exercised; neither is a worst case proved for
arbitrary inputs.

What the repository records besides (real-chain data points: the two planted-lock receipts):

| What | Gas | Kind of figure | Source |
|---|---|---|---|
| `lock` of 1 wei of WETH for a new beneficiary (`0x…BAD1`), type (a), 7 days | 263,171 | whole transaction receipt, anvil fork (includes the 21,000 base cost) | rehearsal log line 6109 |
| `lock` of 1 raw unit of the EURC canary token for the Safe, type (a), 7 days | 198,202 | whole transaction receipt, anvil fork | rehearsal log line 6112 |
| Vault deployment (stage A, CREATE2) | 1,238,709 | transaction receipt, final rehearsal | rehearsal log line 5583 |
| Vault deployment | 1,129,361 | fork test `predictionEqualsDeployment` | `docs/portal9/V5.md` §2.1 |
| EURC canary launch with its 50% dev lock (Safe transaction) | 11,746,791 | receipt, final rehearsal | rehearsal log line 5675 |
| Launch, worst case, with a 100% / 50% dev lock (plain `launch`) | 13,144,669 / 13,124,891 | unit test, `test_VestingVault_devLockLaunchGas` (`test/p1d/ArgusV6Portal.t.sol:1461`) | spec §6.13 R-VV-13 |
| Launch, worst case, with permit, 100% / 50% | 13,277,446 / 12,851,259 | unit test, `test_VestingVault_devLockLaunchGasWithPermit` | spec §6.13 R-VV-13 |
| Launch, worst case, Arc fork, 100% (Permit2 batch) | 13,098,528 | fork test | spec §6.13 R-VV-13 |
| Launch without a lock, typical / worst | 11,484,457 / 12,935,879 | unit test | spec §6.13 R-VV-13 |

All launch figures are under the 15,000,000 ceiling the tests assert (`test/p1d/ArgusV6Portal.t.sol:1483`). The two
`lock` receipts differ by 64,969 (computed); the repository does not break the difference down. The design's
pre-build estimate of "+0.19 M to +0.21 M on a launch with a dev lock" (`docs/portal9/VAULT_AND_LANE_REMOVAL_DESIGN.md`
§D.1) is an estimate, superseded by the measured figures above. The deploy script also prints its own in-simulation
measure for the vault, 3,684,643 (rehearsal log line 5565; `gasleft()` difference at `script/Portal9DeployBase.sol:1233-1235`),
which the repository does not reconcile with the receipt.

### 8.3 Accepted findings about the vault

**R2-C-1 (Low, proven): `releaseMany` is all-or-nothing against planted locks.** Described in §5.1.
- *Accepted by:* Argus (M), 2026-10-13, in the triage of audit round 2; accepted in the contract, no `src/` change
  (register DR-C-91; `docs/portal9/audit/round2/CONTRACTS_TOOLING_FINDINGS.md`, "Disposition").
- *Reasoning (DR-C-91):* the vault is permissionless by design (anyone may lock and release, DR-C-78); `release(id)` per
  lock still pays and no locked wei is at risk; consumers (site, keeper) release lock by lock, or batch only locks they
  recognise, and show as dev locks only Portal-deposited locks. The alternative, a per-id `try this.releaseOne(id)` inside
  `releaseMany`, would cost bytes and complexity and need a redeploy.
- *Recorded in:* spec §6.13 R-VV-6 note; `docs/portal9/audit/AUDIT_CHANGELOG.md` R2-C-1; tested as accepted by
  `ArgusV6VestingVaultAdversarialInvariantTest` (§5.1).

**R2-C-4 (Info): locks naming a creator are forgeable; the index is spammable.** Described in §7.
- *Accepted by:* Argus (M), 2026-10-13, audit round 2 triage, accepted Info, no change (register DR-C-92).
- *Reasoning (DR-C-92):* `Locked.depositor` is the only field that marks the Portal's dev lock, and it is not stored in
  `Lock`; `locksOf` pagination keeps spam harmless on chain; the site and keeper key the dev-lock badge on the launch
  transaction's `Locked` with depositor = the Portal, never on `locksOf(creator)`; the deploy tooling does the same since
  R2-T-1 / R2-T-2.

**AF-62 (Low → Info): a double-entry-point token's locked balance is sweepable through its second address.** §5.2.
- *Accepted by:* the dev team's decision, CONFIRMED by Argus (M), 2026-10-16 (`R2 J8`; P9 audit final changes AF-62).
- *Reasoning:* only the Safe can sweep (the owner's rule); launch tokens have one entry point; the case is a third-party
  token locked through "Lock tokens", whose copy now warns. Documented here, in spec v2.31 §15 and in the site spec.

**AF-63 (Low): rebase and reflection yield on a locked token becomes sweepable surplus.** §5.2, §6.
- *Accepted by:* as AF-62 (CONFIRMED 2026-10-16). *Reasoning:* the same reach: third-party tokens only, Safe only.

**AF-61 (Low): `wire` does not check the vault slot against the PoolManager, the PositionManager, the FeeRouter or the
Portal** (`src/libraries/ArgusV6LaunchMath.sol:325-343`). A match would make every launch fail and need a redeploy.
- *Decision:* accept on chain, enforce off chain (CONFIRMED 2026-10-16): stage B (`_beforeBroadcast`) and the pre-wire
  check refuse such a vault (`test/deploy/StageBPreWireGates.t.sol::test_AF_61_*`). The vault is a stage-A CREATE2
  contract at a predicted address, so a collision can only come from a wrong config, which the gates refuse first.

**Related, fixed rather than accepted: R2-C-3 (Low)**, test-quality gaps; two tests added (§5.3, §6), with three listed
gaps not covered by a named test (§6).

Sources: `src/ArgusV6VestingVault.sol:46-51`; `docs/portal9/VAULT_AND_LANE_REMOVAL_DESIGN.md` §C.8, §D.1;
`test/vault/ArgusV6VestingVaultInvariant.t.sol`; `test/vault/ArgusV6VestingVaultFuzz.t.sol`;
`test/fullline/ArgusV6FullLineInvariant.t.sol:478-536`; `docs/portal9/audit/AUDIT_TEST_INDEX.md` §15, §19;
`docs/portal9/audit/INVARIANT_COVERAGE.md`; spec §6.13 R-VV-11…R-VV-13, §9.1 row VV, §15 line 2912; rehearsal log lines
5565, 5583, 5675, 6109, 6112; `docs/portal9/V5.md` §2.1; register DR-C-91, DR-C-92;
`docs/portal9/audit/round2/CONTRACTS_TOOLING_FINDINGS.md` R2-C-1, R2-C-3, R2-C-4 and "Disposition";
`docs/portal9/audit/AUDIT_CHANGELOG.md`.
