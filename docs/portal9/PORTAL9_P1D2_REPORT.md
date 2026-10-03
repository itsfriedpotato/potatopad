# Portal 9: Phase 1d part 2 report (P1d-1 fixes, via-IR, `launchWithPermit`, the hook-salt miner)

- **Date:** 2026-10-02. **Run:** R8 (W1).
- **Spec:** `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.13_2026-10-02.md` (v2.13, 169,058 bytes, SHA-256 `dd2cab2a326e892e7713af78fecbc8c087189e352a00b652a4c4e63d7f79d39d`), copied `cmp`-identical from `~/Desktop/Agent Mac/outputs/`. v2.12 is kept. In `docs/portal9/README.md` only the spec pointer changed.
- **Branches and commits** (nothing pushed):
  - `portal9/p1d-portal`: `19527404` "Portal 9 P1d-1 fixes (spec v2.13)" (Part A, §2), on `e033858a`.
  - `portal9/p1d2-permit`, created from `19527404`:
    - `b8d204c4` "compiler settings frozen: via-IR" (no `src/` change);
    - then the P1d-2 commit: `launchWithPermit`, the miner, this report.
- **Hard rules:**
  - No deploys, no broadcasts, no keys. RPC use was read-only: `cast call` / `cast block` and forks.
  - Nothing was deleted. Scratch went under `$TMPDIR`.
  - `argus-portal9-w2`, `argus-portal9-w3`, `contracts-ark/` and `portal8-baseline/` were not touched. Other branches were read with `git show` / `git grep` only.
  - CreatorRegistry, TakeoverDesk, IdentityClaims and lane-executor sources and interface files are **unchanged**.
- **Scope:**
  - Part A: Q-D9, Q-D10, Q-D2, Q-D3, the escrow views and the `positionId` test.
  - Part B:
    - via-IR;
    - R-POR-13 `launchWithPermit`, both paths;
    - the R-POR-12 size steps;
    - launch gas against Arc's block gas limit (§9.2, Q-D7);
    - the front end's hook-salt miner;
    - `ArgusV6LaunchMath` deploy and link facts.

## 1. Summary

- **`make ci` is green at every commit:**

  | Commit | Tests | Portal runtime |
  |---|---|---|
  | `19527404` (legacy pipeline) | 212 | 23,664 |
  | `b8d204c4` (via-IR) | 212 | 20,997 |
  | P1d-2 | **235** (+23: 19 unit, 4 Arc fork) | **22,191** |

  - Every commit also passes `forge build -D warnings`, the size gate and `check-reqs`.
  - `forge lint` reports 0 findings.
- **Coverage:** **72 / 107** on-chain MUSTs (+1: R-POR-13). **No P1 MUST is uncited.**
- **Compiler (v2.13, frozen):** solc 0.8.26, cancun, optimizer 200 runs, **`via_ir = true`**, CBOR metadata kept (`bytecode_hash = "ipfs"`). Every `src/` contract shrank except `ArgusV6LaunchMath` (§6).
- **Sizes, R-POR-12:** after `launchWithPermit` the Portal is **22,191 bytes, a margin of 1,809** (≥ 1,500).
  - Getting there took **step 1 only**: the digest, EIP-3009 and Permit2 building moved into `ArgusV6LaunchMath`. `isReservedQuoteSide` (step 2) was **not needed** and not built.
  - **The Permit2 path ships.**
  - The PartsFactory's margin is **1,624** (≥ 1,000), so it is **not split**.
- **R-POR-13 is built exactly as written:**
  - USDC uses EIP-3009 `receiveWithAuthorization` only, with `nonce = launchDigest`, `to` = the Portal, and `value` = seed + opening buy + launch fee.
  - Other quotes use one Permit2 `permitWitnessTransferFrom`, in the batch form when a USDC fee is due, with witness = `launchDigest`.
  - There is no `permit` path and no allowance fallback.
  - **EIP-3009 works on the Arc fork against the real `0x3600` USDC.** The existing P1b precompile mock was enough, so the P1b mocks were not extended. Permit2 is the real `0x0000…8BA3` on the fork.
- **Launch gas (§9.2, Q-D7):**
  - Arc's `block.gaslimit` is **30,000,000**: at the fork block 23,926,200, at the latest block 23,963,583, and inside the fork test.
  - Ceiling = min(15M, 50%) = **15,000,000**.
  - The worst case the Portal allows (64-byte name, 16-byte symbol, 25 snipe entries, a 10-leg split, an opening buy, a launch fee):

    | Path | Fork | Unit |
    |---|---|---|
    | plain `launch` | **12,536,026** | 12,317,458 |
    | `launchWithPermit` | **12,216,066** | 12,512,338 |

  - All are under 15M. **The snipe-list cap stays 25.**
  - A typical launch is **10.84–11.08M**, under the 12M target.
- **E1e** (§0 item 6, per-swap gas of the reference tick): **430** under via-IR, against the < 5k target. It was 657 on the legacy pipeline.
- **Hook-salt miner:** `tools/mine-hook-salt`, offline and deterministic (§3.5).
  - Its algorithm is `script/HookSaltMiner.sol`, which every test's `_mineHookSalt` / `_mine` now calls.
  - Every fork launch uses a salt from its offline init-code hash, checked against the Portal's view.
- **Mutation-checked:** **29 mutants** (Part A 13, Part B 16), all killed. Every restore was verified `cmp`-identical (§4.5).
- **Deviations:** none from a requirement. Builder choices are listed in §9, spec questions in §8.

## 2. Part A: P1d-1 fixes (v2.13), commit `19527404` on `portal9/p1d-portal`

| Q | Built | Tests |
|---|---|---|
| **Q-D9** (R-MCAP-7) | The hook's latch confirmation reads `_sharedBondPrice(BOND_REFRESH_NEAR_BLOCKS - 1)`, a maxAge of 119, the same `interval − 1` as the refresh | `test_R_MCAP_7_latchConfirmMaxAgeIsIntervalMinusOne` (see below) |
| **Q-D10** (R-POR-8) | `mapping(address => bool) public isLaunchPart`, set at step 13 for the hook, escrow and locker. `isReserved(token, addr)` also returns true for `isLaunchPart[addr]` and for `isPortal9Launch(addr)` (`_launches[addr].poolId != 0`), whatever `token` is | `test_R_POR_8_launchPartsReservedLineWide` (see below) |
| **Q-D2** (R-POR-8) | `isReserved` ends with `basketFactory.isBasket(addr)`, which replaces the registry's "admitted as BASKET" check. `isBasket(address)` is declared on `IArgusV6BasketFactory`. `wire` requires the BasketFactory and the Zap to be non-zero. Builder addition: `wire` also probes `isBasket(address(0)) == false`, see §9 | `test_R_POR_8_everyBasketTheFactoryCreated`: a basket the factory created but never admitted is reserved from any token and refused as payee; every non-reserved answer asks the factory. Wiring negatives are in Q-D3's row |
| **Q-D3** (R-POR-11) | `wire` checks `portal()` on the 3 factories, the lane executor, CreatorRegistry, TakeoverDesk and IdentityClaims; the PartsFactory's executor, PoolManager and PositionManager; `creatorRegistry.takeoverDesk()` and `.identityClaims()`; `takeoverDesk.registry()`; and `laneExecutor.lockVault() == w.lockVault`. Other windows' getters are read through file-level interfaces in the Portal source (`IPortalBound`, `IRegistryWiring`, `IDeskWiring`, `IExecutorWiring`), using the names those contracts already expose on their branches. One helper, `_expect`, does a single assembly `staticcall`; any failure (revert, no code, wrong word) is `WiringMismatch(counterpart)` | `test_R_POR_11_wireCrossChecksAndLaunchesPausedUntilWired` (see below) |
| Escrow views | `IArgusV6Escrow` declares `token() returns (IArgusV6Token)`, `quote()`, `laneExecutor()` and `laneBudget(Lane)`, as in P4a §8.1. **No escrow code change**: the public variables and function already implement them | Build |
| `positionId` (R-POR-9/10) | Unchanged code; now tested | `test_R_POR_10_launchRecordPositionIdIsTheLockers`, both orderings: `launches(token).positionId` = `locker.positionId()`; the PositionManager `ownerOf` is the locker; the position's pool id and hook are this launch's; two launches get two positions |

**The new tests in more detail:**

- **Q-D9:** both orderings and both sides of the boundary. A keeper stores the shared price at block `u`. The level is refreshed at `u+1`, and the pool is pushed past it and held. The pool then reports a price at which the tick is below $45,000.
  - At `u+119` the stored $2 is reused, with no pool read, and the swap latches.
  - At `u+120` the confirmation re-reads, stores the new price, and does not latch.
  - The level was not refreshed: the confirmation alone read the pool.
- **Q-D10:** launch A's token, hook, escrow and locker are each refused in launch B as a WALLET payee, a SPLIT leg, a snipe entry and the opening-buy recipient. `isReserved` returns true for them from B's predicted token, `0x1234` and `address(0)`. After B launches, B's parts are reserved for A.
- **Q-D3:** one negative per check:
  - each of the 10 slots set to zero;
  - each of the 7 `portal()` counterparts pointing at another Portal;
  - the PartsFactory's executor, PoolManager and PositionManager;
  - the registry naming another desk, and another IdentityClaims;
  - the desk naming another registry;
  - the executor's vault ≠ the wired vault, both directions;
  - a counterpart with no code;
  - a BasketFactory with no code, one without `isBasket`, and one whose `isBasket(0)` is true.

**Gas added by Q-D10 and Q-D2** (unit, legacy pipeline, before vs after Part A):

| Launch | Before (`e033858a`) | After (`19527404`) | Added |
|---|---|---|---|
| Typical | 11,573,141 | 11,653,333 | **+80,192** |
| Worst (25 snipes, 10-leg split, opening buy) | 12,827,590 | 13,051,816 | **+224,226** |

- Most of it is the three new `SSTORE`s at step 13 (~66k).
- The rest is two more storage reads plus the `isBasket` call per `isReserved`. The worst case makes ~50 `isReserved` calls: 36 in the Portal (25 snipes, 10 legs, the recipient) and 14 in the mock registry's `bind`.

**Part A mutants (all killed, restores `cmp`-identical):**

| Mutant | Killed by |
|---|---|
| A1: confirm maxAge back to 120 | `latchConfirmMaxAgeIsIntervalMinusOne` |
| A2: `isLaunchPart` never recorded | `launchPartsReservedLineWide` |
| A3: other launches' tokens not reserved | same |
| A4: `isReserved` ignores `isLaunchPart` | same |
| A5: baskets not reserved | `everyBasketTheFactoryCreated` |
| A6: zero BasketFactory or Zap accepted | `R_POR_11` |
| A7: no IdentityClaims `portal()` check | same |
| A8: no `registry.takeoverDesk()` check | same |
| A9: no `registry.identityClaims()` check | same |
| A10: no `desk.registry()` check | same |
| A11: no `executor.lockVault()` check | same |
| A12: no `isBasket` probe | same |
| A13: `_expect` ignores the returned word | same |

## 3. Part B: what was built

### 3.1 Files

| File | What |
|---|---|
| `contracts-portal9/foundry.toml` | `via_ir = true` and its comment. Nothing else changed |
| `src/ArgusV6Portal.sol` | `launchWithPermit`. `launch` and `launchWithPermit` share `_open` (step 0, the fee bound), `_prepare` (steps 1–3 and the pre-deploy step 5 / step 11 checks) and `_execute` (steps 4–13). `Ctx` carries `creator` and `payer`. `_pull` uses `transfer` when paying from the Portal |
| `src/libraries/ArgusV6LaunchMath.sol` | + `launchDigest(p, portal, signer, seed, fee)`, a public view callable directly by front ends and relayers, and + `collect(launchCall, seed, fee, feeRouter)`, public and run by DELEGATECALL. `collect` decodes the Portal's own `msg.data`, builds the digest, and makes the EIP-3009 call (then pays the fee to the router), or the Permit2 single or batch call |
| `src/interfaces/IArgusV6Portal.sol` | `launchWithPermit` is back in `IArgusV6Portal`; `IArgusV6PortalPermit` is removed |
| `src/types/ArgusV6Types.sol` | `PermitData` replaces the P0 placeholder: `{address signer; uint256 nonce; bytes signature}` |
| `script/HookSaltMiner.sol` | The one hook-salt mining algorithm: `escrowOf`, `lockerOf`, `hookInitCodeHash`, `mine`, `hasFlags` |
| `script/MineHookSalt.s.sol` | A forge script with no broadcast: `run(HookLine, creator, partsSalt, quote, buy, sell, start)` and `runWithHash(hookFactory, initCodeHash, start)` |
| `tools/mine-hook-salt` | The CLI, §3.5 |
| `test/p1d/ArgusV6PortalPermit.t.sol` | 18 R-POR-13 unit tests (§4.2) |
| `test/p1d/PermitSigning.sol` | Signing helpers shared by the unit and fork tests: the digest from first principles, EIP-3009, and Permit2 single and batch |
| `test/p1d/mocks/P1dMocks.sol` | + `MockUsdc3009` (unit-test USDC at `0x3600`, see §4.2). Part A added `MockP1dBasketFactory` and the cross-check getters |
| `test/p1d/P1dBase.sol` | USDC = `MockUsdc3009`. Permit2 is etched from Uniswap's precompiled bytecode (`permit2/test/utils/DeployPermit2.sol`), because its sources pin solc 0.8.17. `_mineHookSalt` = `HookSaltMiner.mine` |
| `test/p1d/fork/ArgusV6P1dFork.t.sol` | 4 new fork tests. `_mine` is the offline miner |

### 3.2 Requirements

| R-ID | How |
|---|---|
| R-POR-12 | Portal **22,191** bytes, margin 1,809 (§6) |
| R-POR-13 | See §3.3 |
| §9.2 Q-D7 | §5 |
| §10 step 5 | via-IR set and frozen (§6) |
| R-HOOK-1 / R-FAC-2 / R-FAC-3 (B2) | The offline miner (§3.5) |

### 3.3 `launchWithPermit` (R-POR-13), as built

**The digest:**

- `launchDigest = keccak256(abi.encode(LAUNCH_TYPEHASH, block.chainid, portal, keccak256(abi.encode(p)), signer, totalAmount, p.deadline))`.
- `LAUNCH_TYPEHASH = keccak256("ArgusV6Launch(uint256 chainId,address portal,bytes32 params,address signer,uint256 totalAmount,uint256 deadline)")`.
- `p` is the full `LaunchParams`. It is hashed as its canonical ABI encoding, re-encoded by the library from the decoded call.
- `deadline` is `p.deadline` (Q-R8-1).

**USDC quote:**

- The call is `USDC.receiveWithAuthorization(signer, Portal, value, 0, p.deadline, launchDigest, signature)`, in its `bytes`-signature form.
  - Both forms are deployed on Arc's `0x3600`, measured by `eth_call`: the v,r,s form answers "FiatTokenV2: invalid signature", the bytes form "ECRecover: invalid signature 'v' value".
  - The bytes form also accepts ERC-1271 smart wallets.
- `value = totalAmount` = seed + opening buy + launch fee, exact.
- The Portal then pays the fee to the FeeRouter, and the seed and opening buy into the PoolManager by `transfer`.

**Any other quote:**

- One Permit2 `permitWitnessTransferFrom`: owner = signer, spender = the Portal, `nonce = d.nonce`, `deadline = p.deadline`.
- The permitted amount is `p.maxSeedQuote + p.openingBuyQuote` (= `totalAmount`).
- The Portal requests exactly seed + opening buy, to itself.
- When a launch fee is due, the batch form adds `(USDC, p.maxLaunchFee)`, with exactly the fee requested, signer → FeeRouter.
- Witness = `keccak256(abi.encode(keccak256("ArgusV6LaunchWitness(bytes32 launchDigest)"), launchDigest))`.
- Witness type string: `ArgusV6LaunchWitness witness)ArgusV6LaunchWitness(bytes32 launchDigest)TokenPermissions(address token,uint256 amount)` (Q-R8-3).

**Order of refusals:**

1. Step 0 and step 0b's bound.
2. `ZeroAddress` for a zero signer.
3. Steps 1–3, `HookMismatch` and `SeedTooExpensive`, all for the **signer** as creator.
4. Then the authorization. A used, expired, mismatched or replayed authorization reverts inside USDC or Permit2.
5. Then steps 4–13.

**Behaviour:**

- **Nothing moves before validation passes**, and nothing reads an allowance.
- The creator of record, the CREATE2 salts and `Launched.creator` are all the signer. The relayer pays nothing.
- **Plain `launch` is unchanged in behaviour:** `msg.sender` is the creator and the payer, and the fee is pulled at step 0b.

### 3.4 R-POR-12 size steps, in the order v2.13 gives

| Portal variant (via-IR) | Runtime | Margin |
|---|---|---|
| Before R-POR-13 (`b8d204c4`) | 20,997 | 3,003 |
| `launchWithPermit` written in the Portal | 25,006 | **−1,006 (over the gate)** |
| Step 1: digest / EIP-3009 / Permit2 building moved to `ArgusV6LaunchMath` | 23,467 | 533 |
| Same, but with one shared internal `_launch` for both entry points | 30,504 | via-IR inlined everything into both (rejected) |
| Step 1, with the Portal's `launchDigest` view removed (now in the library) | 23,012 | 988 |
| Step 1, the Portal passes its own `msg.data` to `collect` (no `LaunchParams` encoder in the Portal) | **22,191** | **1,809** |

- Step 2 (`isReservedQuoteSide`) was not needed.
- All of these changes are within step 1: "move the launch digest / EIP-3009 / Permit2 building into the library".

### 3.5 The hook-salt miner (`tools/mine-hook-salt`)

**Offline and deterministic.** The CLI runs `forge script script/MineHookSalt.s.sol:MineHookSalt` with **no `--rpc-url`, no `--broadcast` and no key**: a local simulation of pure functions over this build.

```
tools/mine-hook-salt --line line.json --creator 0x.. --parts-salt 0x.. --quote 0x.. --buy 300 --sell 500 [--start N] [--json]
tools/mine-hook-salt --hook-factory 0x.. --init-code-hash 0x.. [--start N] [--json]
```

- **`line.json`** keys: `portal`, `hookFactory`, `partsFactory`, `poolManager`, `positionManager`, `feeRouter`, `laneExecutor`, `quoteRegistry`. Each can also be given as a flag (`--hook-factory` and so on); flags win.
- **`--creator`** is the launcher: `msg.sender` of `launch`, or the **signer** of `launchWithPermit`, never the relayer.
- **Output:** `hookSalt`, the hook address and the init-code hash, plus the predicted escrow and locker. `--json` gives one JSON object.
- **`--start`:** the search returns the first salt ≥ `--start` whose CREATE2 address under the HookFactory has low 14 bits exactly `0x28CC`. Pass a found salt + 1 to get the next valid one.
- **Second mode:** `--init-code-hash` mines against a hash read from the Portal's `hookInitCodeHash(creator, partsSalt, quote, buy, sell)` view.
- **Caveat** (also in `--help`): the computed init-code hash is right only for a build from the same sources and frozen settings as the deployed factories, because creation code carries the CBOR hash.

**Tests:**

- `test_B2_offlineMinerMatchesPortalAndLaunches` (unit), over 4 creator / salt / quote / tax combinations:
  - the offline escrow, locker and init-code hash equal the Portal's and the PartsFactory's views;
  - the script's salt equals the tests' `_mineHookSalt`;
  - the next valid salt launches at the mined address;
  - a wrong-bits salt is `HookMismatch`.
- `test_fork_offlineMinedSaltsLaunch_wrongBitsRefused` (fork):
  - USDC and EURC, both orderings, launch at the offline-mined address;
  - salt + 1 with the wrong bits is `HookMismatch`.
- Every other fork launch also mines through `HookSaltMiner` and asserts the offline hash equals the Portal's.
- Smoke runs of the CLI (both modes, `--json`, and a missing-argument error) were done by hand. The output's low 14 bits are `0x28CC`.

## 4. Tests

### 4.1 Totals

**235 tests**:

- 212 at `b8d204c4`;
- \+ 18 in `ArgusV6PortalPermit.t.sol`;
- \+ 1 `test_B2_offlineMinerMatchesPortalAndLaunches`;
- \+ 4 fork tests.

### 4.2 Unit: `test/p1d/ArgusV6PortalPermit.t.sol` (18)

**Fixtures:**

- USDC is `MockUsdc3009` at `0x3600`: FiatToken's EIP-3009 (`receiveWithAuthorization`, bytes form; `cancelAuthorization`; `authorizationState`) and EIP-2612 `permit`.
  - Domain ("USDC", "2", chainid, this).
  - The name, version and typehashes were read from the real `0x3600`.
- Permit2 is Uniswap's precompiled bytecode at the canonical address.

**The tests, in R-POR-13's order:**

1. `usdcOneSignatureNoApprovalThirdPartyLaunchesForCreator`:
   - the wallet has no approval anywhere, and a relayer that pays nothing submits;
   - the digest equals the formula written out in the test;
   - the token is at the signer's predicted address, and the creator of record and `Launched.creator` are the signer;
   - the signer pays exactly seed + opening buy + fee, and the fee reaches the FeeRouter;
   - the Portal holds 0, and the nonce (= digest) is spent.
2. `permit2OneSignatureSingleAndBatch`: 6- and 18-decimal quotes, both orderings, fee 0 (single form) and fee 3 USDC (batch form).
   - The signer pays exactly seed + opening buy, plus exactly the fee.
   - There is no Portal allowance.
   - A resubmission is refused.
3. **One relayer test per field group, each over both paths** (USDC 3009 and Permit2 batch). The relayer re-finalizes the changed params (terms hash, hook salt) so that only the authorization can fail. It fails with USDC's `InvalidSignature` or Permit2's `InvalidSigner`, and the signed launch then still goes through for the signer.

   | Test | Fields changed |
   |---|---|
   | `relayerChangesIdentityFields` | name, symbol |
   | `relayerChangesSalts` | tokenSalt, partsSalt, and hookSalt (another **valid** salt) |
   | `relayerChangesTaxes` | buy, sell |
   | `relayerChangesAllocation` | two other allocations |
   | `relayerChangesQuote` | USDC ↔ token, so also the wrong scheme |
   | `relayerChangesPayout` | relayer as WALLET, as a SPLIT leg, an IDENTITY payout |
   | `relayerChangesSnipeList` | itself added, another list |
   | `relayerChangesOpeningBuy` | amount, recipient, `minTokensOut` |
   | `relayerChangesBounds` | `maxSeedQuote`, `maxLaunchFee`, `deadline` |
   | `relayerChangesSigner` | itself as `d.signer`, with the hook re-mined for it; a zero signer → `ZeroAddress` |

4. `crossPortalAndCrossChainReplay`: a signature over the same params for another Portal address, or made on chain 5042 and submitted here, is refused on both paths.
5. `usdcUsedCancelledExpiredWrongToNonceValue`, each refused with nothing moved:
   - a second submission;
   - an authorization the signer cancelled (`AuthorizationUsed`);
   - expired: at `t = p.deadline` EIP-3009's strict `validBefore` gives `AuthorizationExpired`; after it, `LaunchExpired`;
   - signed to another `to`, with another nonce, or for value − 1.
6. `permit2UsedNonceWrongSpenderWrongTypeExpired`:
   - a Permit2 nonce used by an earlier launch, over new params → `InvalidNonce`;
   - another spender → `InvalidSigner`;
   - another witness type string → `InvalidSigner`;
   - past the deadline → `LaunchExpired`.
7. `standingApprovalNeverUsed`: a wallet with **max** approvals of USDC and the quote to the Portal.
   - A forged signature naming it is refused on both paths.
   - Its own **valid** Permit2 signature, with no Permit2 approval, fails `TRANSFER_FROM_FAILED`: there is no fallback to the Portal allowance.
   - A stranger's plain `launch` pulls from the stranger, `SeedFailed`.
   - The wallet's balances and allowances are unchanged.
8. `noEip2612PermitPath`:
   - the signer's **valid** EIP-2612 permit (spender the Portal, the exact value) handed over as the launch signature is refused;
   - the token's permit nonce stays 0 and no allowance appears;
   - no `permit`-shaped entry point exists.
9. `test_launchGasWithPermit`: typical (USDC) and the worst case through Permit2 batch, the worst case asserted ≤ 15M.

### 4.3 Arc fork: `test/p1d/fork/ArgusV6P1dFork.t.sol` (+4), block 23,926,200

- **`test_fork_launchWithPermit_USDC_EIP3009`**, both orderings, fee 2 USDC, against the **real** `0x3600`:
  - a relayer substituting its payout wallet gets `"FiatTokenV2: invalid signature"` from the real token;
  - the exact submission launches for the signer, who pays exactly seed + opening buy + fee;
  - the real token's `authorizationState(signer, digest)` is true.
- **`test_fork_launchWithPermit_EURC_Permit2`**, both orderings, fee 2 USDC (batch), against the **real** Permit2 and real EURC:
  - a relayer adding itself to the snipe list gets `InvalidSigner`;
  - the signer pays exactly seed + opening buy in EURC and the fee in USDC.
- **`test_fork_offlineMinedSaltsLaunch_wrongBitsRefused`**: §3.5.
- **`test_fork_launchGasWorstCase`**: `block.gaslimit` = 30,000,000 (asserted); the worst case via `launch` and via `launchWithPermit`, each asserted ≤ min(15M, 50%).

### 4.4 Tests changed only because of via-IR (commit `b8d204c4`)

**1. The test file that would not compile.** `test/p1c/ArgusV6TaxHookBond.t.sol` failed: "Yul exception: … too deep in the stack by 1 slots".

- The cause was `_assertBondedLog`: the `Vm.Log[]` decoder inlined with the assertions.
- It was split into `_bondedLog` (find the log) and `_assertBondedLog` (assert). Same checks: the latch is permanent, so there is at most one `Bonded` log.
- The Part A Q-D9 test was also split into helpers (`_heldPastAFreshLevel`, `_confirmAt`, `_assertShared`). Same assertions.

**2. Ten tests failed on stale block reads.** Under via-IR, `block.number` / `block.timestamp` / `block.chainid` inside one test function are treated as constant across `vm.roll` / `vm.warp` / `vm.chainId` (a known Foundry + via-IR behaviour).

- **Failing tests:**
  - `test_R_HOOK_5_R_HOOK_10_surchargeSchedule`
  - `test_R_HOOK_8_writeOrderAndClamp`
  - `test_R_HOOK_8_quietPoolConverges` (the hook panicked 0x11 because the test rolled backwards)
  - `test_R_HOOK_4_snipeListedSurchargeOnlyOnlyWhileWindowLive`
  - `test_R_MCAP_7_confirmingReadPreventsFalseBond`
  - `test_R_MCAP_7_nearIntervalIs120Blocks`
  - `test_R_MCAP_7_oracleFailureNeverRevertsSwap`
  - `test_R_HOOK_2b_feeBoundsAndExactTaxThroughThePortal`
  - `test_fork_fullLaunch_USDC`
  - `test_fork_fullLaunch_EURC`
- **Fix:** test contracts read `vm.getBlockNumber()` / `vm.getBlockTimestamp()` instead.
- **Files** (test contracts only; mocks, the hook harness and `modifyLiquidities` deadline arguments keep `block.*`):
  - `p1a/ArgusV6QuoteRegistry.t.sol` (1)
  - `p1a/fork/ArgusV6PricingFork.t.sol` (4)
  - `p1c/ArgusV6TaxHook.t.sol` (10)
  - `p1c/ArgusV6TaxHookBond.t.sol` (35)
  - `p1c/ArgusV6TaxHookRef.t.sol` (9)
  - `p1c/fork/ArgusV6P1cFork.t.sol` (5)
  - `p1d/ArgusV6Portal.t.sol` (4)
  - `p1d/P1dBase.sol` (1)
  - `p1d/fork/ArgusV6P1dFork.t.sol` (4)
- The P1d-2 replay test reads `vm.getChainId()` for the same reason.
- **⚠ This applies to every window that merges onto via-IR** (P2a, P2b, P4a tests that roll or warp; see §8 Q-R8-9).

**3. One exact-gas assertion.** In `test_R_HOOK_8_gasPerSwap`, "second swap: real == Portal-8-checkpoint-only" became "within 99 gas", i.e. no storage operation. Under via-IR the two overrides' identical early returns compile 5 gas apart; the measured 5 is logged.

### 4.5 Mutation check (Part B)

- **Method:** the same as P1d-1. Each file was copied to `$TMPDIR/r8-mut/backup` first. Each mutant ran its tests, the file was restored from the copy in a `finally`, and the restore was **verified `cmp`-identical**. All three files were `cmp`-identical at the end.
- **The runner:** `$TMPDIR/r8-mut/run.py`. Part A's mutants are in §2.

| Mutant | Killed by (test count in the log) |
|---|---|
| B1: the digest omits `keccak(p)` | 11 tests |
| B2: the digest omits the signer | the formula assertion |
| B3: the digest omits the chain id and the Portal | the formula assertion |
| B4: the EIP-3009 nonce is not the digest | 11 |
| B5: the EIP-3009 value omits the fee | 10 |
| B6: the Permit2 witness is the raw digest | 12 |
| B7: the batch fee leg goes to the Portal | 1 |
| B8: Permit2 requests the signed maximum | 1 |
| B9: the relayer pays in the permit path | 13 |
| B10: the relayer is the creator | 16 |
| B11: a zero signer is accepted | 1 |
| B12: the Portal pays out with `transferFrom` | 13 |
| B13: the USDC-path fee is kept by the Portal | 1 |
| B14: miner, the locker salt without `"locker"` | the offline-miner test |
| B15: miner, the hook config's router | same |
| B16: miner, `--start` ignored | same |

**Honest note on B2 and B3:** they are killed by the formula assertion (library view == the spec's formula). The signer, chain and Portal are each **also** bound independently by EIP-3009's `from`, `to` and domain, and by Permit2's owner, spender and domain. So in the digest they are defence in depth: no submission behaves differently without them.

## 5. Launch gas (§9.2 v2.13, Q-D7)

**Arc's `block.gaslimit` = 30,000,000**: read by RPC at block 23,926,200 and at the latest block (23,963,583), and asserted in the fork test. **Ceiling = min(15M, 15M) = 15,000,000.**

| Launch | Legacy (`19527404`) | via-IR (`b8d204c4`) | P1d-2 |
|---|---|---|---|
| Typical (WALLET, opening buy), unit | 11,653,333 | 10,970,216 | **10,972,240** |
| Same, fork, USDC (2 orderings) | 11,512,782 – 11,645,913 | 10,834,539 – 10,967,582 | 10,837,235 – 10,969,973 |
| Same, fork, EURC | 11,545,319 – 11,682,683 | 10,864,316 – 11,001,598 | 10,867,014 – 11,003,991 |
| Worst plain (25 snipes, 10-leg split, opening buy), unit | 13,051,816 | 12,324,107 | **12,317,458** |
| `launchWithPermit` typical (USDC, EIP-3009), unit / fork | — | — | 11,021,693 / 10,881,149 – 11,011,756 |
| `launchWithPermit` (EURC, Permit2 batch), fork | — | — | 10,914,875 – 11,076,125 |
| **Worst the Portal allows**: 64/16-byte name/symbol, 25 snipes, 10-leg split, opening buy, fee. Plain `launch`, fork | — | — | **12,536,026** |
| Same through `launchWithPermit` (Permit2 batch): fork / unit | — | — | **12,216,066** / 12,512,338 |

- **All are ≤ 15M and ≤ 50% of the block gas limit, so the snipe-list cap stays 25.**
- **The typical launch meets the ≤ 12M target.**
- **Before Part A** (`e033858a`): 11,573,141 typical, 12,827,590 worst (P1D1 §4).
- **via-IR saves ~680k per launch.** Most of it is code deposit: the four per-launch contracts' runtime is 3,196 bytes smaller, ≈ 640k gas at 200 per byte.

**E1e** (P1c's per-swap measurement, `test_R_HOOK_8_gasPerSwap`):

| | First swap: real / P8 checkpoint / none | Reference tick adds | Second swap: real / P8 |
|---|---|---|---|
| Legacy | 255,487 / 254,830 / 247,023 | **657** | 136,082 / 136,082 |
| via-IR | 248,682 / 248,252 / 240,466 | **430** | 129,443 / 129,438 |

Target < 5,000. Met under both pipelines.

## 6. Sizes (runtime / initcode, bytes; the gate is < 24,000 runtime)

| Contract | Legacy runtime | Legacy initcode | via-IR runtime | via-IR initcode | **P1d-2 runtime** | P1d-2 initcode | Margin |
|---|---|---|---|---|---|---|---|
| `ArgusV6Portal` | 23,664 | 24,421 | 20,997 | 21,712 | **22,191** | 22,913 | **1,809** |
| `ArgusV6PartsFactory` | 22,866 | 23,253 | 22,376 | 22,713 | 22,376 | 22,713 | **1,624** |
| `ArgusV6HookFactory` | 20,050 | 20,222 | 18,251 | 18,405 | 18,251 | 18,405 | 5,749 |
| `ArgusV6TaxHook` | 17,198 | 18,541 | 15,326 | 16,568 | 15,326 | 16,568 | 8,674 |
| `ArgusV6Escrow` | 15,087 | 15,383 | 14,953 | 15,201 | 14,953 | 15,201 | 9,047 |
| `ArgusV6QuoteRegistry` | 12,043 | 12,325 | 9,838 | 10,098 | 9,838 | 10,098 | 14,162 |
| `ArgusV6TokenFactory` | 11,355 | 11,527 | 9,534 | 9,687 | 9,534 | 9,687 | 14,466 |
| `ArgusV6LaunchMath` (linked library) | 3,993 | 4,045 | 4,030 | 4,060 | **8,264** | 8,297 | 15,736 |
| `ArgusV6Token` | 7,408 | 9,738 | 6,426 | 8,187 | 6,426 | 8,187 | 17,574 |
| `ArgusV6Locker` | 5,240 | 5,559 | 5,032 | 5,337 | 5,032 | 5,337 | 18,968 |
| `ArgusV6FeeRouter` | 4,762 | 5,347 | 3,661 | 4,168 | 3,661 | 4,168 | 20,339 |
| `ArgusV6UniV3TwapReader` | 4,800 | 4,828 | 3,917 | 3,943 | 3,917 | 3,943 | 20,083 |
| `ArgusV6AeroLiteTwapReader` | 4,762 | 4,790 | 3,913 | 3,939 | 3,913 | 3,939 | 20,087 |
| `ArgusV6LineControl` | 2,296 | 2,689 | 1,878 | 2,244 | 1,878 | 2,244 | 22,122 |
| `ArgusV6UniV4SpotReader` | 2,553 | 2,581 | 1,966 | 1,992 | 1,966 | 1,992 | 22,034 |
| Internal libraries (`Fees`, `FeeMath`, `PriceMath`, `PriceVenueKinds`, `RewardAccounting`, `SwapCases`, `SwapHandshake`) | 85 each | 135 each | 57 each | 85 each | 57 each | 85 each | — |

- "Legacy" is the Part A commit `19527404`. "via-IR" is `b8d204c4`, the same sources.
- The per-launch contracts' sizes are unchanged by P1d-2. Their CBOR hash changes, because `ArgusV6Types.sol` is in their compilation unit.
- **PartsFactory:** margin 1,624 ≥ 1,000, so it is **not split** into EscrowFactory + LockerFactory.

## 7. `ArgusV6LaunchMath`: deploy position and Etherscan link entry

**§10 position:** step 3.11, as v2.13 writes it: after the factories (3.9) and the readers / BasketFactory / Zap (3.10), and **immediately before the Portal**.

- Deploy through the CREATE2 deployer `0x4e59b44847b379578588920ca78fbf26c0b4956c`.
- The init code is the library's creation bytecode alone: 8,297 bytes, no constructor, no links of its own.
- So its address is `CREATE2(0x4e59…956c, salt, keccak256(initcode))`, known before anything is deployed.
- Then deploy the Portal, linked to it.

**The link in the Portal:**

- Placeholder `__$16421dfc211c68467cbea310b7fabb832b$__` = `keccak256("src/libraries/ArgusV6LaunchMath.sol:ArgusV6LaunchMath")[0:17]`.
- 3 occurrences in the runtime code, at byte offsets 637, 14,753 and 14,856.

**Standard-JSON entry for Etherscan** (the Portal's input, under `settings`; everything else as in build-info):

```json
"settings": {
  "optimizer": { "enabled": true, "runs": 200 },
  "viaIR": true,
  "evmVersion": "cancun",
  "metadata": { "bytecodeHash": "ipfs" },
  "libraries": {
    "src/libraries/ArgusV6LaunchMath.sol": {
      "ArgusV6LaunchMath": "0x<the library's CREATE2 address>"
    }
  }
}
```

The compiler is `v0.8.26+commit.8a97fa7a`. The library itself is verified with the same settings and **no** `libraries` entry.

**⚠ Measured, and it matters for DEC-6 exact matches.** solc records `settings.libraries` in the metadata, so the CBOR hash depends on it.

- A Portal compiled **with** `--libraries …:0xAA…` differs from forge's default (compile unlinked, link afterwards) **only** in the 53-byte CBOR tail: 60 hex characters, from byte 22,148.
- So the Portal that is deployed must be compiled with the library address in `settings.libraries`. That is `forge build --libraries src/libraries/ArgusV6LaunchMath.sol:ArgusV6LaunchMath:<address>`, or a deploy profile's `libraries = [...]`, using the precomputed CREATE2 address.
- Then the standard JSON published with the entry above reproduces it byte for byte.
- A Portal linked after compilation would match Etherscan's recompile everywhere **except** the metadata hash.
- This is a deploy-procedure note. CI builds stay unlinked.

## 8. Spec questions (conservative reading built; please confirm)

1. **Q-R8-1 (R-POR-13), the deadline.** `deadline` in the digest is `p.deadline`. It is also EIP-3009's `validBefore` and Permit2's `deadline`, and `validAfter` is fixed at 0. So `PermitData` carries no amounts and no times that could widen what was signed.
   - Edge: at `block.timestamp == p.deadline`, step 0 passes but EIP-3009 refuses, because `validBefore` is strict. One second earlier than plain `launch`. Confirm.
2. **Q-R8-2 (R-POR-13), `totalAmount` for Permit2.** Built as `p.maxSeedQuote + p.openingBuyQuote`: the seed moves with the price every block, so a Permit2 signature can only sign a maximum.
   - The Portal requests exactly seed + opening buy.
   - The USDC fee leg's permitted amount is `p.maxLaunchFee`; exactly the fee is requested.
   - For USDC, `totalAmount` is the exact EIP-3009 `value`. Confirm.
3. **Q-R8-3 (R-POR-13), the witness shape.** "witness = launchDigest" is built as the one field of a witness struct, `ArgusV6LaunchWitness(bytes32 launchDigest)`. Permit2's `witness` argument is that struct's hash, which is what EIP-712 wallets display.
   - Passing the raw digest as the hash would not be valid typed data.
   - The type string is in §3.3 and in `ArgusV6LaunchMath`. Confirm.
4. **Q-R8-4 (R-POR-13), EIP-3009's `bytes` form.** Used so that ERC-1271 smart wallets can launch too. Both forms are measured on Arc. Confirm.
5. **Q-R8-5 (R-POR-12), no digest view on the Portal.** Front ends call `ArgusV6LaunchMath.launchDigest(p, portal, signer, seed, fee)` **directly**: a public view, no DELEGATECALL needed. `seed` and `fee` come from `previewTerms`.
   - On the Portal the view cost 455 bytes, which would leave a margin of 1,354 < 1,500. Confirm that this is acceptable.
6. **Q-R8-6 (R-POR-13), audit note.** `collect` re-decodes the Portal's own `msg.data` (always `launchWithPermit(p, d)`) and hashes the **canonical** re-encoding of `p`.
   - A submission whose calldata is non-canonically encoded but decodes to the same `p` is therefore still the signed launch. This is the same decoder the Portal uses.
   - The library's non-view `collect` is protected by the library call guard, so it cannot be called directly.
7. **Q-R8-7 (R-POR-11 / Q-D2), builder addition: the `isBasket` probe at `wire`.** `wire` also requires `isBasket(address(0)) == false` from the BasketFactory.
   - Every `isReserved` calls `isBasket`. A BasketFactory without it would make every launch of this immutable Portal revert, and `wire` is one-shot.
   - This is stricter than "non-zero". Confirm, or drop it to the plain non-zero check.
8. **Q-R8-8 (docs).** As instructed, only the README's spec pointer was changed. Its "Copied unchanged…" line and history table still describe v2.12. `REQUIREMENTS.md`'s "Source:" header also still says v2.12 (notes column only). Update both?
9. **Q-R8-9 (cross-window, via-IR).** When P2a (`argus-portal9-w2`), P2b and P4a (`argus-portal9-w3`) merge onto the via-IR line, their tests will hit the same two breakages as §4.4:
   - stale `block.number` / `block.timestamp` after `vm.roll` / `vm.warp`;
   - possibly stack-too-deep in log-decoding helpers.

   The fix is mechanical: `vm.getBlockNumber()` / `vm.getBlockTimestamp()`. Flag to those windows.
10. **Q-R8-10 (§10 / DEC-6).** §7's linking measurement: the deploy procedure must compile the Portal with `--libraries`. Add it to §10 step 3.11 / step 5?
11. **Q-R8-11 (R-POR-13), the opening buy in the permit path.** The Portal pays exactly what each exact-input swap consumes. A partial fill is only possible by exhausting the whole single-sided curve, which crosses the bond and reverts `BundleCrossedTheBond`. So the Portal never keeps a residue, and no explicit residue check was added. Confirm.

## 9. Deviations and builder choices

- **None from a requirement.**
- **Builder choices:** Q-R8-1…7 and Q-R8-11 above.
- **Part A:**
  - the `isBasket` probe;
  - `_expect` as one assembly `staticcall` (it cut the legacy-pipeline size, so Part A's commit stayed under the gate at 23,664);
  - the registry's "admitted BASKET" check is replaced by `isBasket` (Q-D2 defines "every basket" as `isBasket`).
- **Not built:**
  - `isReservedQuoteSide`: not needed (§3.4);
  - the PartsFactory split: not needed (§6);
  - a snipe-cap change: not needed (§5).

## 10. New names (P1d-2 builder names; the v2.9 header rule)

**Types:** `PermitData { address signer; uint256 nonce; bytes signature; }` replaces the placeholder.

**Portal:**

- `launchWithPermit` (in `IArgusV6Portal`);
- `isLaunchPart(address)` (Part A);
- file-level interfaces `IRegistryWiring`, `IDeskWiring`, `IExecutorWiring` (Part A; `IPortalBound` is P1d-1's);
- internal `_open`, `_prepare`, `_execute`, `_expect`; `Ctx.creator`, `Ctx.payer`.

**`ArgusV6LaunchMath`:**

- `launchDigest(LaunchParams, address portal, address signer, uint256 seed, uint256 fee) → (bytes32 digest, uint256 totalAmount)`;
- `collect(bytes launchCall, uint256 seed, uint256 fee, address feeRouter)`;
- constants `LAUNCH_TYPEHASH`, `WITNESS_TYPEHASH`, `WITNESS_TYPE_STRING`, `USDC`, `PERMIT2`;
- error `LaunchFeeUnpaid` (the Portal's selector);
- file-level interface `IUsdcReceiveWithAuthorization`.

**Off-chain type strings:**

- `ArgusV6Launch(uint256 chainId,address portal,bytes32 params,address signer,uint256 totalAmount,uint256 deadline)`;
- `ArgusV6LaunchWitness(bytes32 launchDigest)`.

**Basket interface:** `IArgusV6BasketFactory.isBasket(address)` (Part A, Q-D2).

**Escrow interface:** `token()`, `quote()`, `laneExecutor()`, `laneBudget(Lane)` (Part A).

**Tooling:** `script/HookSaltMiner.sol` (`HookSaltMiner`, `HookLine`), `script/MineHookSalt.s.sol` (`MineHookSalt.run`, `runWithHash`), `tools/mine-hook-salt`.

**Test-only:**

- `MockUsdc3009`, `MockP1dBasketFactory`, `PermitSigning`, `ArgusV6PortalPermitTest`;
- mock setters `setWiring`, `setRegistry`, `setLockVault`, `MockP1dIdentityClaims.setPortal`;
- `P1dBase._pointAt`, `ZAP`;
- `_bondedLog`, `_heldPastAFreshLevel`, `_confirmAt`, `_assertShared`.

## 11. Shared-file and cross-window changes, line by line (`e033858a` → P1d-2)

| File | Change |
|---|---|
| `contracts-portal9/foundry.toml` | `via_ir = false` → `true`; the 3-line comment above it rewritten (frozen, v2.13). Nothing else |
| `src/types/ArgusV6Types.sol` | `PermitData`: the P0 placeholder's 4-line NatSpec and its fields `uint8 kind; bytes payload;` replaced by an 8-line NatSpec and `address signer; uint256 nonce; bytes signature;`. **No other type touched.** Other branches carry the placeholder and use it nowhere (P2a mentions `launchWithPermit` only in a comment), so a merge conflicts in this hunk at most |
| `src/interfaces/IArgusV6Portal.sol` | **Removed:** `interface IArgusV6PortalPermit` (8 lines). **Added:** `launchWithPermit` to `IArgusV6Portal`, with NatSpec (Part B); `isLaunchPart(address)` (Part A). **NatSpec changed:** the `PortalWiring` comment (BasketFactory and Zap required), `wire`'s comment (the full cross-check), `isReserved`'s comment (line-wide), `launch`'s comment, the names line in the header. `isReserved`'s signature, the one P2a uses, is unchanged |
| `src/interfaces/IArgusV6Escrow.sol` | +1 import (`IArgusV6Token`); +5 lines: `token()`, `quote()`, `laneExecutor()`, `laneBudget(Lane)` and a comment line |
| `src/interfaces/IArgusV6Baskets.sol` | +4 lines in `IArgusV6BasketFactory`: `isBasket(address)` and its NatSpec |
| `src/ArgusV6TaxHook.sol` (P1c, this line) | 1 line: `_sharedBondPrice(BOND_REFRESH_NEAR_BLOCKS)` → `(BOND_REFRESH_NEAR_BLOCKS - 1)`; the comment above it is 2 lines (was 1) |
| `src/libraries/ArgusV6LaunchMath.sol` (P1d, this line) | +R-POR-13 code (§3.1); NatSpec header extended. `anchorTicks` / `seedRange` unchanged |
| `test/p1a/*`, `test/p1c/*` (other phases' tests) | Only the via-IR fixes in §4.4, the Q-D9 test, and the `gasPerSwap` tolerance. No assertion was weakened apart from that 99-gas tolerance |
| `docs/portal9/README.md` | Line 3: the spec pointer v2.12 → v2.13 (Part A). +1 row: `PORTAL9_P1D2_REPORT.md` |
| `docs/portal9/REQUIREMENTS.md` | The **notes column only**, on 7 rows: R-POR-8, R-POR-10, R-POR-11, R-POR-12, R-POR-13, R-HOOK-1, R-MCAP-7. No level, status, phase or blocker changed |
| `tools/mine-hook-salt` | New |
| CreatorRegistry / TakeoverDesk / IdentityClaims / lane-executor sources and interfaces | **Untouched**. Their getters are read through file-level interfaces in `ArgusV6Portal.sol` |

## 12. Housekeeping

- **Nothing was deleted.**
  - `test/p1d/Scratch.t.sol` (P1d-1's fixture self-test) is still there. Rename it later if wanted.
  - `PermitSigning.sol` was split out of the permit test file in this run. Both files are kept.
- **Scratch under `$TMPDIR`:**
  - `r8-head/`, `r8-partA/`: `git archive` snapshots for before-measurements;
  - `r8-libprobe/`: the linking probe;
  - `r8-mut/`: the runner, mutant specs, backups, logs;
  - `r8-*.log`, `r8-sizes-*.json`, `bond.orig`.
- **Not touched:** `argus-portal9-w2`, `argus-portal9-w3`, `contracts-ark/`, `portal8-baseline/`.
- **Nothing was pushed.**
