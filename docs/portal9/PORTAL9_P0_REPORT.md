# Portal 9: Phase 0 report (workspace, Portal 8 baseline, scaffold)

- **Date:** 2026-10-02
- **Spec:** `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.8_2026-10-02.md` (v2.8)
- **Worktree:** `~/Desktop/Agent Mac/argus-portal9`
- **Branch:** `portal9/p0-scaffold`, created from `portal9/main`, which was created from `origin/arc-chain` `bc76ca5d`
- **Scope:** P0 only. There is no contract logic: interfaces, types, one mock and CI gates. Nothing was deployed or broadcast. No key material was touched.

## 1. Summary

- **Portal 8 baseline: 18 of 18 contracts MATCH.** The set is the 12 deployed contracts, the linked library, the attest module and a sample per-launch set of 4. Each was rebuilt from its verified std-JSON with the exact compiler and settings, and compared to `eth_getCode` at Arc block 23,924,419 with immutables and the CBOR tail masked.
  - One caveat: the **Portal's** CBOR metadata hash differs from the chain. The code is identical; the metadata hash is not.
- **Compiler:** solc **0.8.26**, `evm_version = cancun`, optimizer 200 runs, legacy pipeline, CBOR metadata kept (`bytecode_hash = "ipfs"`).
  - 0.8.26 is what Arc's own PoolManager and PositionManager were built with.
  - The Portal 8 baseline is 0.8.24. Both cannot be matched at once (§3).
- **Dependency pins.** v4-core and v4-periphery are the exact commits whose sources rebuild **byte-identical** to Arc's deployed PoolManager `0x8366…0951` and PositionManager `0x6049…f82b`, CBOR included. OpenZeppelin is **v5.6.1**, identical to every OZ file in the Portal 8 baseline.
- **Interfaces.** 19 interfaces cover every contract in the §4.1 inventory, plus the shared types, the **placeholder** `IArgusLockVault` and `MockLockVault`.
  - `make ci` is green: `forge build -D warnings`, the size gate, tests and the requirements report.
- **Requirements index.** 115 R-IDs are indexed: 112 MUST, 1 SHOULD, 2 REMOVED. Test coverage is **0 of 112 MUST**, as expected in P0.
- **Spec questions.** 13 are listed in §6. Four matter before P1:
  - **Q-PH-1:** P1 vs P4 for the hook's reference tick and liquidity gate.
  - **Q-PH-2:** does P1 wait for the lock-vault interface?
  - **Q-PH-3:** does P1 test the Portal against mocks of the P2–P4 contracts?
  - **Q-QR-2:** a v4 price pool can't be proven hookless from its pool id.

  One PRD name cannot compile: **Q-CTO-1**, `apply` is a reserved word in Solidity.

## 2. What was done, step by step

**Step 1: preflight**
- First attempt: `argus-hook/.git/index.lock` existed (0 bytes, 13:17), so I stopped and reported. M removed it; it was a stale lock from a Cowork read-only `git status`.
- Re-check: no lock, and `git status` was clean on `arc-chain`.
- `git fetch origin`: **`origin/arc-chain` = `bc76ca5d5f81b1a04a88001e976804ded394f782`** ("Merge pull request #90 from iRedFox/fix/ci-can-go-green").
  - Local `arc-chain` (`f5e3390d`) is **5 commits behind** origin, with no local-only commits. It was not touched.

**Step 2: worktree and branches**
- `portal9/main` was created from `origin/arc-chain` with no tracking.
- The worktree `~/Desktop/Agent Mac/argus-portal9` is on the new branch `portal9/p0-scaffold`, created from `portal9/main`.
- All later work happened in the worktree.

**Step 3: spec**
- M corrected the instructions: there is now a single spec file, and it is the only file copied.
- `ARGUS_PORTAL9_PRD_FINAL_v2.8_2026-10-02.md` was copied unchanged (`cmp` identical; SHA-256 `0e1c66a3…05aa6`; 139,492 bytes).
- `docs/portal9/README.md` names it as the single spec, version v2.8, and says §0 is the open-items list.

**Step 4: Portal 8 baseline** (§4 below)
- Addresses come from the audit extract and were cross-checked against **live getters on the Portal 8 Portal**.
- The sample per-launch set comes from the first Portal 8 launch, confirmed live with `Portal.launches(token)`.
- Sources come from Sourcify v2. Blockscout at explorer.arc.io returns a Cloudflare challenge (HTTP 403) to scripted requests, so it was unusable.
- ArgusKeeperForwarder is the one contract Sourcify does not hold. For it, I used the verifier's own input embedded in its arc.etherscan.io page (Etherscan: "Exact Match").
- Everything is under `portal8-baseline/<Contract>/` (`.std.json`, `meta.json`, `match.json`), with `MATCH_REPORT.md` and `README.md`.
- Tools:
  - `tools/portal8-baseline/fetch_and_match.py`
  - `tools/portal8-baseline/etherscan_page_to_stdjson.py`

**Step 5: Foundry project `contracts-portal9/`**
- It has its own `foundry.toml`; nothing is reused from contracts-ark.
- Five git submodules, each pinned (§3): forge-std, OpenZeppelin, v4-core, v4-periphery and permit2. permit2 is needed because `IPositionManager` imports it.
- CI gates are Makefile targets, plus `tools/check-sizes` and `tools/check-reqs`:

  | Target | What it checks |
  |---|---|
  | `make build` | `forge build -D warnings` |
  | `make sizes` | Every `src/` contract under 24,000 bytes, gated by source path from the build artifacts |
  | `make test` | The test suite |
  | `make reqs` / `make reqs-strict` | Requirement coverage |
  | `make ci` | All of the above |
  | `make stdjson` | Build-info std-JSON for DEC-6 |

- Tested:
  - the size gate fails on a synthetic 24,000-byte `src/` entry (exit 1);
  - `-D warnings` fails on a lint warning (it caught one in the P0 test, which I fixed);
  - a clean rebuild is byte-identical (MockLockVault runtime SHA-256 unchanged after `forge clean`).

**Step 6: requirements**
- `docs/portal9/REQUIREMENTS.md` has one row per R-ID: level, contract, phase (§12), status (§0 + §13), kind (on-/off-chain), blockers (R-LV-1 q1–q6, §0 items) and open parts.
- `tools/check-reqs`:
  - re-derives the R-ID set from the spec and **fails if the index drifts** from it (missing, extra or wrong level);
  - scans `*.t.sol` for citations;
  - `--report` (the P0 default) exits 0; `--strict` exits 1 while any MUST is uncited (verified).

**Step 7: interfaces and mocks**
- Interfaces are in `contracts-portal9/src/interfaces/`, types in `src/types/ArgusV6Types.sol`, and the mock and P0 test in `test/`.
- Rules followed:
  - declared surface = what the PRD names;
  - every event and error is spelled as the PRD spells it;
  - what the PRD requires but does not name is listed in each interface's `@dev`, not invented (§5).
- `forge build` passes with warnings denied.

**Step 8:** this report, and one local commit on `portal9/p0-scaffold`. Nothing was pushed.

**Housekeeping, stated for completeness:**
- I deleted two things, both generated by this session:
  - `portal8-baseline/ArgusKeeperForwarder/`, minutes after a failed first attempt created it; it was then regenerated;
  - a scratch `out/.neg.json` used to test the size gate.
- Nothing pre-existing was deleted or modified.
- Only these Arc RPC methods were used: `eth_chainId`, `eth_blockNumber`, `eth_getCode` and `eth_call`.

## 3. Compiler and dependency pins, with evidence

| Pin | Value | Evidence |
|---|---|---|
| solc | **0.8.26** (`auto_detect_solc = false`) | Arc's PoolManager and PositionManager were both built with `0.8.26+commit.8a97fa7a` (Sourcify and Etherscan "Exact Match"). v4-core `PoolManager.sol` and v4-periphery `PositionManager.sol` pin `pragma solidity 0.8.26` exactly, so any test that deploys a fresh v4 stack needs 0.8.26. The Portal 8 baseline is `0.8.24+commit.e11b9ed9` (all 18 contracts); 0.8.24 cannot compile those v4 files, so the v4 match wins. |
| evm_version | cancun | Same in the Portal 8 baseline (all 18) and in Arc's v4 stack. TSTORE/TLOAD/MCOPY were measured live on Arc (contracts-ark `foundry.toml`). |
| optimizer | enabled, 200 runs, `via_ir = false` | Same as the Portal 8 baseline (all 18 std-JSONs). Arc's v4 stack is via-IR at 44,444,444 / 30,000 runs; v4 is not rebuilt into Portal 9. **Open for P1:** whether size or stack-depth forces `via_ir` (§7). |
| metadata | `bytecode_hash = "ipfs"`, `cbor_metadata = true` | DEC-6 / §10 step 5: keep the CBOR hash for Sourcify exact matches. Verified: the artifact ends in `a2646970667358221220…64736f6c634300081a0033`. |
| forge-std | `v1.17.0` = `f3dae6e6ee381f25eb6a246f7da9b85c91a68219` | Latest release tag at fetch. Not part of deployed bytecode. |
| OpenZeppelin | `v5.6.1` = `5fd1781b1454fd1ef8e722282f86f9293cacf256` | All **24** OZ files used across the 18 Portal 8 inputs are byte-identical to v5.6.0 and v5.6.1. Every other v5 release differs (v5.5.0: 6 differ; v5.7.0: 5 differ). |
| v4-core | `59d3ecf53afa9264a16bba0e38f4c5d2231f80bc` ("bump to 1.0.2", 2025-05-13; `v4.0.0-12`) | Arc's PoolManager verified sources: **44/44** v4-core files identical to our checkout. First identical commit `a7cf038c` (2025-04-28); `src/` is unchanged from there to `59d3ecf` and to HEAD. `59d3ecf` is exactly the commit our v4-periphery pin records, so the tree is coherent. **Rebuilt from our checkout with Arc's settings: MATCH, 24,009 runtime bytes, CBOR identical** (32 immutable bytes masked). |
| v4-periphery | `03b2d0939b2cb13c4d3cb98eadc563a349fbad3b` (2026-03-17) | Arc's PositionManager verified sources: the 37 periphery files are identical **only** at this commit (the next commit to `src/` changes one of them). The 28 nested v4-core files are identical to our v4-core pin. **Rebuilt from our checkouts: MATCH, 23,877 runtime bytes, CBOR identical** (1,280 immutable bytes masked). |
| permit2 | `cc56ad0f3439c502c246fc5cfcc3db92bb8b7219` | v4-periphery's own gitlink. The 4 permit2 files in PositionManager's verified input are identical. |

**Not under a pin, reported by the tool:**
- PoolManager: 1 file, solmate `Owned.sol`.
- PositionManager: 2 files, OZ `IERC20` and solmate `ERC721`.

These come from v4-core's nested submodules, which are pinned by v4-core's own gitlinks. Nested submodules are not initialised in P0. P1 needs v4-core's `lib/solmate` to deploy a fresh PoolManager in unit tests (§7).

**Reproduce the evidence:**
- `python3 tools/v4-pin/check_v4_pin.py` writes `tools/v4-pin/v4_pin_evidence.json`.
- `tools/v4-pin/find_v4_commit.py <std.json> <prefix> <repo>` finds the matching commits.

## 4. Portal 8 baseline

**Byte-match rule:**
1. Strip the CBOR tail from both sides.
2. Mask every `immutableReferences` range from our own compile output, plus a library's 20-byte self-address.
3. MATCH means the remaining bytes are identical.

Arc mainnet block 23,924,419, RPC `https://arc.drpc.org`.

**Where the addresses came from:**
- **[A]** The audit extract `ARGUS_PORTAL8_AUDIT_2026-09-27_extract.txt`, section "What was audited".
- **[L]** A live getter on ArgusV5Portal `0xeed7…5D93`, read at block 23,922,190: `registry`, `creatorRegistry`, `partsFactory`, `hookFactory`, `burnExecutor`, `liquidityExecutor`, `lockExecutor`, `lockVault`, `converter`.
- **[S]** The first Portal 8 launch: token `0xEDf5…081A` at block 22,257,558, from `outputs/argus-portal8-2026-09-23/data/launched.json`. Confirmed live with `Portal.launches(token)`, which returned the same hook, escrow, locker and positionId 239310.

| Contract | Address | Address from | Result | Runtime bytes | Masked | CBOR tail | Source |
|---|---|---|---|---|---|---|---|
| ArgusV5Portal | `0xeed7559B8A6ABf64427dc41Cb5cc6400109C5D93` | A; `creatorRegistry.portal()` | **MATCH** | 20,062 | 2,592 | **differs** | Sourcify `match` (partial) |
| ArgusQuoteRouteRegistry | `0x58398c03c7a6240d8aa1ced42592933ad857843a` | A, L | **MATCH** | 16,521 | 1,248 | identical | Sourcify `exact_match` |
| ArgusV5CreatorRegistry | `0x986B478bE2F05b44b47c61E26a0BbcBcC07610eD` | A, L | **MATCH** | 6,745 | 416 | identical | Sourcify `exact_match` |
| ArgusV5IdentityEscrow | `0x10634798c7f5C37009026BAb3f81773389F4e97d` | A; `CreatorRegistry.identityEscrow()` | **MATCH** | 4,400 | 64 | identical | Sourcify `exact_match` |
| ArgusV5BurnExecutor | `0x917E6E0deC873b8Ee8A8F183a43c397ee3fe527d` | A, L | **MATCH** | 6,754 | 288 | identical | Sourcify `exact_match` |
| ArgusV5LiquidityExecutor | `0xDeBebDed037435ae0BfcB010840558a410c4AD0D` | A, L | **MATCH** | 8,975 | 288 | identical | Sourcify `exact_match` |
| ArgusV5LockExecutor | `0x52bf02bd941d246356bfa9ec9dc7afa7d42f5088` | A, L | **MATCH** | 7,357 | 416 | identical | Sourcify `exact_match` |
| ArgusV5LockVault | `0xf61641b4aa3c7ace1084b8d4380920eccbfd7af2` | A, L | **MATCH** | 2,221 | 64 | identical | Sourcify `exact_match` |
| ArgusV5Converter | `0x90fed5c170f43b299c3f70befc9bd3b2305d9f07` | A, L | **MATCH** | 8,289 | 256 | identical | Sourcify `exact_match` |
| ArgusV5PartsFactory | `0xD969062076F75fbC4fd0195561501dC13eF87C72` | A, L | **MATCH** | 23,214 | 128 | identical | Sourcify `exact_match` |
| ArgusV5HookFactory | `0xA7a0F2D2DaE22851d77946A42d4010c5ba5aaD97` | A, L | **MATCH** | 12,733 | 64 | identical | Sourcify `exact_match` |
| ArgusKeeperForwarder | `0x26f46ca87e97c50461eef64a0af2421df4697be1` | A (no Portal getter) | **MATCH** | 4,828 | 192 | identical | Not on Sourcify (404); arc.etherscan.io embedded verifier input, "Exact Match" |
| ArgusV4Curve (library) | `0x307a733ad8816827aBD271ca5aa67C71E64d5C18` | A; Portal `settings.libraries` | **MATCH** | 3,593 | 20 | identical | Sourcify `exact_match` |
| ArgusIdentityAttestModule | `0xb4f1f596EBa7014634dE2CD2581175D46f28204b` | A; PRD §0 item 17 | **MATCH** | 6,257 | 928 | identical | Sourcify `exact_match` |
| ArgusV5RewardedToken (sample) | `0xEDf569700fE57704f3A6d4AD3210366CFB33081A` | S | **MATCH** | 5,116 | 96 | identical | Sourcify `exact_match` |
| ArgusV5TaxHook (sample) | `0xa41f7DCB21f5Fb956bEE95b8efc633b307aC60Cc` | S | **MATCH** | 10,423 | 1,280 | identical | Sourcify `exact_match` |
| ArgusV5PayoutEscrow (sample) | `0x6eb8c79948a1AFd7954cdfB54FcC92e8DE5f1B4d` | S | **MATCH** | 8,310 | 64 | identical | Sourcify `exact_match` |
| ArgusV5Locker (sample) | `0x3De1aab82543F75A858ed834263D21A607f6C0BA` | S | **MATCH** | 5,254 | 416 | identical | Sourcify `exact_match` |

**Notes:**
- **Portal CBOR.** The Portal's executable code matches. Its metadata hash does not, and Sourcify agrees: it rates the Portal only `match` (partial).
  - Sourcify's std-JSON keys `settings.libraries` by the consuming file (`src/ArgusV5Portal.sol`), so solc leaves the six `ArgusV4Curve` placeholders unlinked. The tool links them from that same map (recorded in `match.json`).
  - Re-keying the libraries map by the library's own file did **not** reproduce the deployed CBOR. The exact metadata input of the deployed Portal is therefore not what Sourcify holds.
  - Not pursued further in P0. It does not affect the code baseline.
- **Not found / not applicable:**
  - Portal 8 has **no fee router**. The 80/20 split is manual (PRD §11 A4). The closest pieces are the Converter (in the table) and the treasury, which is the 3-of-4 **Safe** `0x1D79DF4e2e8BF1847e9a07bBAa9aEd67EA09767f` (`Portal.treasury()` live).
  - The Universal Router `0x4fcA…9Fb1` is Uniswap's, not Portal 8's.
  - Safes are not Portal 8 contracts and were not byte-matched.
  - Portal 8 has **no TakeoverDesk** contract on chain (takeovers are Safe-initiated, PRD §11). The branch `origin/feat/portal8-takeover-desk` exists but has no deployed address in the audit.
- **Hook permission bits.** The sample hook address ends in `0x20CC` (`addr & 0x3FFF`), which confirms R-HOOK-1's "Portal 8's `0x20CC`".
- **Repo search.** No Portal 8 address appears anywhere in the `arc-chain` tree. They live only in `outputs/` and the audit extract.
- **Explorer and RPC availability (2026-10-02):**
  - explorer.arc.io: Cloudflare challenge (403) on both `/api` and `/api/v2`. Unusable from a script.
  - `contracts-ark/foundry.toml`'s `arc = "${ARC_RPC_URL}"`: unset in this shell.
  - Its documented alternate `arc-mainnet-rpc.baracat.meme`: 502. `rpc.arc-scan.org`: 530/1033.
  - Used instead: `https://arc.drpc.org` and `https://5042.rpc.thirdweb.com`. Both return `eth_chainId = 0x13b2`. Both are recorded in `contracts-portal9/foundry.toml`.
- Raw Sourcify responses (about 1.5 MB each, with `stdJsonOutput`) are cached in `.cache/`, which is gitignored. Only the std-JSON and meta are committed (3.1 MB total).

## 5. Interfaces (P0 Step 7): what is declared and what is not

| PRD contract (§4.1) | Interface | File |
|---|---|---|
| ArgusV6Portal | `IArgusV6Portal` | `IArgusV6Portal.sol` |
| ArgusV6LineControl | `IArgusV6LineControl` | `IArgusV6LineControl.sol` |
| ArgusV6QuoteRegistry | `IArgusV6QuoteRegistry` | `IArgusV6QuoteRegistry.sol` |
| ArgusV6TokenFactory / PartsFactory / HookFactory | `IArgusV6TokenFactory`, `IArgusV6PartsFactory`, `IArgusV6HookFactory` | `IArgusV6Factories.sol` |
| ArgusV6Token | `IArgusV6Token` | `IArgusV6Token.sol` |
| ArgusV6TaxHook | `IArgusV6TaxHook` | `IArgusV6TaxHook.sol` |
| ArgusV6Escrow | `IArgusV6Escrow` | `IArgusV6Escrow.sol` |
| ArgusV6Locker | `IArgusV6Locker` | `IArgusV6Locker.sol` |
| ArgusV6CreatorRegistry | `IArgusV6CreatorRegistry` | `IArgusV6CreatorRegistry.sol` |
| ArgusV6TakeoverDesk | `IArgusV6TakeoverDesk` | `IArgusV6TakeoverDesk.sol` |
| ArgusV6IdentityClaims | `IArgusV6IdentityClaims` | `IArgusV6IdentityClaims.sol` |
| ArgusV6FeeRouter | `IArgusV6FeeRouter` | `IArgusV6FeeRouter.sol` |
| ArgusV6LaneExecutor | `IArgusV6LaneExecutor` | `IArgusV6LaneExecutor.sol` |
| Lock vault (DEC-4) | `IArgusLockVault`, **PLACEHOLDER** (R-LV-1's six questions in its NatSpec) + `test/mocks/MockLockVault.sol` | `IArgusLockVault.sol` |
| ArgusV6Basket / BasketFactory / Zap | `IArgusV6Basket`, `IArgusV6BasketFactory`, `IArgusV6Zap` | `IArgusV6Baskets.sol` |

**Events and errors.** Every event and error the PRD names is declared under that exact name.

R-HOOK-11 says "keep" Portal 8's dust-sell and exact-out refusals without naming them. Those errors take Portal 8's names from the baseline:
- `PartialFill`;
- `InvalidAmount`, the dust sell;
- `ExactOutputInSnipeWindow`.

**Signatures chosen in P0** (the PRD gives the name but not the types or parameters; P1 may change any of them):
- **Types:**
  - all struct field types in `ArgusV6Types.sol`;
  - the `LaunchRecord` fields beyond quote/poolId/positionId, which carry Portal 8's `launches()` tuple forward;
  - `PricePool.pool` as `bytes32`, so it can hold a v4 pool id;
  - `PermitData`, an opaque placeholder pending §0 item 8.
- **Functions:**
  - `LineControl.dexFactories(address) → (bool, VenueKind)`;
  - `QuoteRegistry.setPricePools(quote, PricePool[], maxDeviationBps)`;
  - factory `deploy*` parameters (the names are Portal 8's);
  - `Token.bindHook(hook, escrow, locker, vault)`, following §5 step 7's list;
  - `Locker.bindPosition(positionId, tickLower, tickUpper)`.
- **Events:**
  - parameter lists for `PayoutChangeRequested/Cancelled/Approved`, `SignerPaused`, `ProviderAdded`, `Reassigned` and `IdentityMigrated`;
  - every `indexed` choice.

**Required by the PRD but not named, so not declared** (each is listed in its interface's `@dev`). This is Q-SIG-1:

| Interface | Missing surface | R-ID |
|---|---|---|
| Portal | One-shot setters and their events | R-POR-11 |
| Portal | `hookInitCodeHash(...)` arguments | R-POR-10 |
| Portal | Per-check errors | §5 step 3 |
| LineControl | `launchFee` setter, pauser setter, DEX-factory adder | — |
| LineControl | Every setter event | R-LC-4 |
| QuoteRegistry | admit, `minCrankRaw`, venue and reader setters, and their events | R-QR-2 |
| Factories | One-shot portal setter | R-FAC-1 |
| Factories | Init-code-hash getters | R-FAC-3 |
| Token | "other binds" | R-TOK-6 |
| Token | Accrual entry | R-HOOK-6 |
| Hook | Bind entry points | — |
| Escrow | bind | — |
| Escrow | Per-leg move | R-ESC-5 |
| Escrow | Emergency-sweep entry | R-ID-9 |
| Locker | Add entry | R-EX-4 |
| Locker | sqrt-bound getters | R-LCK-2 |
| CreatorRegistry | reassign/migrate write paths | R-CR-5 |
| CreatorRegistry | `markActive` signature | R-CR-7 |
| TakeoverDesk | The `apply` entry | Q-CTO-1 |
| TakeoverDesk | Parameter setters | R-CTO-2 |
| IdentityClaims | Signer-set management and pause, provider add | — |
| IdentityClaims | `migrateIdentity` pagination | R-ID-8 |
| FeeRouter | Events | R-FR-4 |
| Zap | Buy and sell entry points, whitelisted-pool setter | — |

`ArgusV6Fees` (R-HOOK-2b) holds constants, and P0 writes no code that holds values. So it was not created; P1 creates it.

## 6. Spec questions: ambiguities, contradictions and gaps (not resolved here)

**Q-PH-1 (R-HOOK-8, R-HOOK-12, §12).** §12 puts the hook in **P1** and puts "reference price … liquidity gate" in **P4**. But both live in the per-launch, immutable hook. §0 item 6 also measures the reference tick's gas at **P1**.
- Does the P1 hook implement R-HOOK-8 and R-HOOK-12, with P4 only proving them?
- Or does P4 reopen the hook?

`MAX_STEP` is a hook immutable and PROVISIONAL until P4. If P4 changes it, the hook changes after its P1 review.

**Q-PH-2 (R-LV-1, §0 item 1, §12).** These disagree on what the lock-vault interface gates:
- §0.1 says the vault interface "blocks completion (not the start of coding)" and must be frozen "before spec freeze for the lock path".
- §12's **P0 exit** requires "Redbullish's vault interface frozen".
- R-LV-1 says "frozen before P0 spec freeze".
- §12 gives the vault no build phase: it appears only at P6 (audit scope) and P7 (deploy first).

Can P0 exit, and P1 start, while R-LV-1 q1–q6 are unanswered? Who builds the vault: Redbullish (R-LV-1, §15 "Redbullish's vault interface and build") or this line? §4.1 says "built to Redbullish's interface" and §6.13 is headed `ArgusV6LockVault`.

**Q-PH-3 (§5, §12).** The P1 Portal's launch calls CreatorRegistry (§5 step 9, a P2 contract) and wires the lane executor (P4). It also reserves and excludes TakeoverDesk and IdentityClaims (P2/P3). Confirm that P1's "unit + fork green" means the Portal is tested against mocks of the P2–P4 contracts.

**Q-CTO-1 (R-CTO-3).** `apply(token, uint256 tweetId, string contact)` cannot compile. `apply` is a reserved keyword in Solidity; solc 0.8.26 reports "Expected identifier but got reserved keyword 'apply'". The interface leaves it out. M picks the name; it is needed by P2.

**Q-QR-2 (R-QR-3, R-QR-4).** A v4 cross-check pool "must have a **zero hook address**" and is identified by "pool id = hash of the key". A pool id alone cannot prove the hook is zero; registration must supply the full PoolKey. What does `setPricePools` take for a v4 pool? The R-QR-4 route table lists only ids.

**Q-QR-1 (R-QR-3, R-LC-3, R-TOK-5).** The price venues have "venue kinds", but their values are never listed (v3 TWAP, Aero Lite TWAP, v4 current price). LineControl's kinds (`V2`, `V3_FEE`, `CL_TICKSPACING`, `ALGEBRA`) are pool-lookup kinds. Is it one enum or two?

**Q-INV-1 (§4.1, R-QR-4, R-POR-8, §10 step 3.10).** Two pieces are missing from the §4.1 inventory, so they have no interface in P0:
- the **price-pool readers**: P1 "ships three pool readers", R-POR-8 reserves "every registered price reader", and §10 deploys them;
- the `ArgusV6Fees` library (R-HOOK-2b).

Should the inventory list them?

**Q-STAT-1 (R-CR-1b, §0 item 15, §13 DEC-2).** §13 marks DEC-2 **DECIDED**. §0 item 15 lists its details under "Research and later decisions", owner M, before P2 exit. I indexed R-CR-1b as DECIDED, with §0 #15 as a blocker. Confirm that is the intended status.

**Q-REQ-1 (§12 acceptance; R-QR-4b, R-ID-11, R-CTO-7, R-CTO-8, R-BSK-8).** §12 requires "every R-* requirement … cited by at least one test". These five MUSTs are monitors, UI copy or indexers, so no Solidity test in this repo can exercise them. Where do their tests live, and should `check-reqs --strict` scan there (`--tests-dir`) or exclude off-chain rows?

**Q-SIG-1.** The PRD-required but unnamed surface in §5's table. It is needed per phase; P1's share is the Portal, LineControl, QuoteRegistry, factories, Token, Hook, Escrow, Locker and FeeRouter rows.

**Q-SIG-2 (R-HOOK-2b).** "The front end (reads them from the contract via a view)": which contract exposes `MIN_FEE_BPS` and `MAX_FEE_BPS`?

**Q-ERR-1 (§5 step 3, R-POR-3).** "Named errors per check" are not named. That covers taxes, allocation and exact dividend share, executor wiring, name and symbol length, symbol collision, snipe list, payout config, opening-buy recipient, and empty predicted addresses.

**Q-NAME-1 (low).** Two names are both an error and an event in different contracts:
- `PayeeActive`: an event in CreatorRegistry (R-CR-7) and an error in TakeoverDesk (R-CTO-4).
- `Expired`: an error in the Portal (§5 step 0) and an event in TakeoverDesk (R-CTO-6b).

This compiles, but it collides in any contract or ABI that combines them. Keep the names, or rename?

**Notes, not questions:**
- `CreatorClaimed` is declared with **7** fields. R-ESC-4 lists 6 (v2.5); R-CR-7 (v2.6) says it "gains" `byCreatorOfRecord`.
- Off-chain open items for which no contract change is needed:
  - §0 #2: no auditor named, which blocks P6;
  - §0 #3: signer owners;
  - §0 #16: app reviews;
  - §0 #17: Portal 8's attest module is still enabled, marked "**Now**" in the PRD and outside this build.

## 7. What P1 needs before it starts

1. **M's answers to Q-PH-1, Q-PH-2, Q-PH-3 and Q-QR-2.** These change what the P1 hook and registry contain. Q-CTO-1 can wait for P2.
2. **Names for P1's share of the unnamed surface** (Q-SIG-1, Q-SIG-2, Q-ERR-1). Otherwise the P1 builder names them and reports them in the P1 PR.
3. **Builder decisions P1 owns** (§0.2), each reported in the P1 PR:
   - §0 #8: the permit scheme for `launchWithPermit`. The `PermitData` placeholder gets replaced.
   - §0 #7: the price-read gas cap.
   - §0 #6: the reference-tick gas (if Q-PH-1 puts it in P1).
   - §0 #9: the burn-then-take fork test.
   - §0 #10: the `buybackBps` bounds.
   - §0 #5: an early size estimate of the lane executor.
4. **A decision on the line-wide build settings before any code is sized.** `Launched` has 19 fields, and the hook carries the full fee machine. If either needs `via_ir` or a different run count to compile or fit under 24,000 bytes, change it once in `contracts-portal9/foundry.toml` before the first deploy. Exact-match verification (DEC-6) makes these settings permanent for every launch afterwards.
5. **Fork-test inputs:**
   - `ARC_RPC_URL` set to a working endpoint (§4 notes).
   - The audit's 270-test fork harness and Andrew's `PrdCrank.t.sol` (§9.2, R-EX-2). **These are not on this machine:** the audit lists them under `C:\1. Final Codes\…\Portal 9\audit\`, and a search of `~/Desktop/Agent Mac` and `outputs/` found neither. Someone has to supply them.
   - That harness includes the Arc USDC precompile mocks at `0x1800…00` and `0x1800…01`.
6. **Nested submodules for unit tests that deploy a fresh v4 stack:** `git -C contracts-portal9/lib/v4-core submodule update --init lib/solmate` (pinned by v4-core's gitlink `4b47a190`).
7. **Switch CI to `make reqs-strict`** once P1 tests start citing R-IDs. The open question is the treatment of off-chain rows (Q-REQ-1).
