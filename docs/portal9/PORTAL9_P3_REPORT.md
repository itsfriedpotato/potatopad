# Portal 9: Phase 3 report (IdentityClaims), with the P2a / P2b v2.13 fixes

- **Date:** 2026-10-02
- **Spec:** `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.13_2026-10-02.md` (v2.13, 169,058 bytes, SHA-256 `dd2cab2a…e7d79d39d`), copied `cmp`-identical from `~/Desktop/Agent Mac/outputs/`; v2.12 kept. Read: §0 (incl. §0.5), §6.4, §6.9, §6.10, §6.11, §7, §8.2, §9, §10, R-POR-11, and every v2.11–v2.13 note touching identity.
- **Run:** R11 (W2). Part A1 + A2 = P2a / P2b fixes; Part B = P3.
- **Folder:** `~/Desktop/Agent Mac/argus-portal9-w2` only. `argus-portal9`, `argus-portal9-w3`, `contracts-ark/`, `portal8-baseline/` and `foundry.toml` untouched.
- **Hard rules:** no deploys, no broadcasts, no keys. RPC use: the existing P1a/P1b fork tests and the new P3 fork test, read-only forks of Arc at block 23,926,200.
- **Compiler:** unchanged (0.8.26, cancun, 200 runs, **legacy pipeline, `via_ir = false`**). Every size and gas number below is **legacy-pipeline**; W1's switch to via-IR will change them.

**Commits (local only, nothing pushed):**

| Branch | Commit | What |
|---|---|---|
| `portal9/p2a-creator-registry` | `0ebc1cef` | Portal 9 P2a fixes (spec v2.13) — spec copy, README pointer, registry Q-D1 |
| `portal9/p2-takeover-desk` | `03c1db2d` | Merge of the above (with the P2bBase constructor update so the merge builds) |
| `portal9/p2-takeover-desk` | `a015415c` | Portal 9 P2b fixes (spec v2.13) |
| `portal9/p3-identity-claims` | (this commit) | Portal 9 P3: ArgusV6IdentityClaims (spec v2.13) |

## 1. Summary

- **Part A (P2a / P2b fixes, v2.13): done.** The registry and the desk take `deployer` explicitly (Q-D1) and expose the cross-check getters as `address` (Q-D3); the desk's refund events carry the asset (Q-P2B-2) and its setters are bounded (Q-P2B-3); the pending cap cites R-CTO-2. Mutants: registry 3 / 3 killed, desk **25 / 25 killed**.
- **Part B (P3): `ArgusV6IdentityClaims` built**, R-ID-1, 2, 3, 4, 7, 8, 9, 10 (R-ID-5 / 6 removed in the spec; R-ID-11 off-chain). Runtime **13,662 bytes**, initcode 15,113 (legacy pipeline); margin to 24,000: **10,338**. No split needed.
- **Integration:** against the **real** CreatorRegistry, TakeoverDesk and P1b token / escrow on a v4-core PoolManager; the Portal is the P2b mock. **Arc fork:** a real 2-of-3 claim of three escrows under one unlock on Arc's PoolManager, EURC and USDC.
- **`make ci` green at every commit** (A1 185, merge 230, A2 231, P3 **269** tests = 231 + **38 new**: 24 unit, 4 integration, 4 invariants, 1 vectors, 3 gas, 2 fork). `check-reqs`: **60 / 107** on-chain MUSTs (53 before; +8 R-ID, −1 R-POR-11, whose over-claim from my Part A test names is removed, §2.4).
- **Invariants:** no double claim, carry conservation, "migrate moves carry exactly" (every owed wei claimable by exactly one live key), sequential nonces — 128 × 200 calls each, 0 reverts.
- **Gas per claim (legacy):** 1 token **244,993**; 10 tokens **1,776,693** (~178k / token); 50 tokens **8,732,401** (~175k / token).
- **Signer services:** exact domain, typehash string, field order, encoding and a byte-for-byte test vector with three signatures (§4).
- **Mutation (IdentityClaims):** **27 / 27 killed** (signature rules, nonce, expiry, pause, recipient, migration inheritance and remap, `claimedFrom` floor and scope, reassign guard, FQ-B1 list, sweep, token-list rules, signer-set rules, typed-struct order, unlock guard, deployer, key encoding).
- **One deviation**, forced by this run's "don't edit the escrow" rule: migrate moves no-longer-bound carry by claim right inside IdentityClaims, not through a new escrow entry (§3.1, Q-P3-1). **15 questions** (§12). R11b: nothing from this run's scope (§14).

## 2. Part A: P2a and P2b fixes (v2.13)

### 2.1 A1 — `ArgusV6CreatorRegistry` (commit `0ebc1cef`)

| Item | Change |
|---|---|
| SPEC step | v2.13 copied into `docs/portal9/` (`cmp` identical). `README.md`: only the spec pointer (line 3: file name and "version v2.13"). |
| Q-D1 (R-POR-11) | Constructor `(safe, deployer)`; `deployer == 0` reverts `ZeroAddress`; `wire` stays deployer-only, once. |
| Q-D3 | `portal`, `takeoverDesk`, `identityClaims` are now `address public` (they were interface-typed); `deployer()`, `portal()`, `takeoverDesk()`, `identityClaims()` declared on `IArgusV6CreatorRegistry` (append-only). Internal calls cast at the call site; behaviour unchanged. |
| Test | `test_QD1_deployerArgThroughCreate2Factory` (originally `test_R_POR_11_…`, renamed in P3, §2.4): deploy through `MockCreate2Deployer` (the `0x4e59…956c` calling convention, `salt ‖ initcode`); zero deployer refused; `deployer()` is the EOA, not the factory; the factory's own call, the Safe and the test contract revert `NotDeployer`; the EOA wires once; getters zero before, set after. |
| Mutants | A1-M1 `deployer = msg.sender`, A1-M2 zero check removed, A1-M3 `wire` not deployer-only: **all killed**; source restored and `cmp`-identical after each. |
| CI | green: 185 tests. |

### 2.2 The merge (`03c1db2d`) — reported because it was redone

`git merge` of A1 into `portal9/p2-takeover-desk` auto-committed a merge that **did not compile** (`P2bBase` still called the one-argument registry constructor), which would have left a red commit. That merge commit was mine, local, unpushed and about one minute old; I reset the branch to `7f4451f4` (the tree was clean, nothing else lost) and redid it as `git merge --no-commit --no-ff`, adding the one-line `P2bBase` constructor fix inside the merge. `make ci` green on the merge (230 tests). No rebase, squash or amend; no other history touched. Flagging it since the rules forbid history rewriting and this is the closest I came.

### 2.3 A2 — `ArgusV6TakeoverDesk` (commit `a015415c`)

| Item | Change |
|---|---|
| Q-D1 | Constructor `(safe, deployer, usdc, registry, router)`; zero deployer refused; only it wires. Test through the CREATE2-style deployer (as A1). |
| Q-D3 | `registry` and `portal` are `address public` (were interface-typed); `deployer()`, `registry()`, `portal()` declared on the interface. |
| Q-P2B-2 (R-CTO-6b) | `RefundCredited(applicant, asset, amount)` and `RefundWithdrawn(applicant, asset, amount)` (both `applicant` and `asset` indexed); `RefundAssetCredited` / `RefundAssetWithdrawn` **removed**. `withdrawRefund()` pays every asset (unchanged); `withdrawRefundToken(asset)` stays. |
| Q-P2B-3 (R-CTO-2) | Setter bounds, each with its own error: `inactivityWindow` 3–30 d (`InactivityWindowOutOfRange`); `minAge` 0–7 d and `minAge + 1 d ≤ lapse` (`MinAgeOutOfRange`); `lapse ≥ minAge + 1 d` and `≤ 60 d` (`LapseOutOfRange`); `holdBps` 100–2,000 (`HoldBpsOutOfRange`, replaces `HoldBpsTooHigh`); `burnBps ≤ holdBps` (`BurnAboveHold`, unchanged); `fee ≤ 5,000 USDC` (`FeeTooHigh`). Public constants `MIN_/MAX_INACTIVITY_WINDOW`, `MAX_MIN_AGE`, `LAPSE_OVER_MIN_AGE`, `MAX_LAPSE`, `MIN_/MAX_HOLD_BPS`, `MAX_FEE`. **The `lapse ≥ minAge + 1 d` relation is enforced from both setters** (conservative reading: otherwise `setMinAge` could break it after `setLapse` passed) — see Q-P3-9. |
| Q-P2B-1 | `MAX_PENDING_PER_TOKEN = 10` NatSpec now cites R-CTO-2 (v2.13). Value unchanged. |
| Tests | `test_R_CTO_2_setterBounds` rewritten: every edge inside, at and outside (e.g. holdBps 99 / 100 / 101 / 1,999 / 2,000 / 2,001; lapse `8 d − 1 / 8 d / 8 d + 1` at minAge 7 d; minAge refused once it would push past the lapse). Event tests use the widened events. `test_R_CTO_2_snapshottedPerApplication`, `test_int_R_CTO_2_snapshotGovernsApproval` and the invariant handler's `setParams` moved inside the new bounds (the old values — `minAge` 10 d, `lapse` 1 s, `inactivityWindow` 1 h — are now refused). |
| Mutants | **25, all killed** (the 12 P2b mutants re-run on the new source, plus 13 on the changed code: deployer ×2, each bound edge, the wrong refund asset, `withdrawRefund` paying one asset). Log `$TMPDIR/p3-mut/desk.log`; source restored and `cmp`-identical after each and at the end. Invariants ran at 64 runs per mutant for time. |
| CI | green: 231 tests. Desk runtime 10,631 bytes (+473), initcode 11,278. |

### 2.4 Part A follow-up made in the P3 commit

- **Over-claim removed.** The A1/A2 tests were named `test_R_POR_11_…` and their NatSpec said "(R-POR-11)". `check-reqs` counts any `*.t.sol` mention, so R-POR-11 (the Portal's cross-check, P1d, not built) showed as covered. Renamed to `test_QD1_…` and reworded to "§10 step 2"; R-POR-11 is uncited again.
- `REQUIREMENTS.md` notes for R-POR-11 (the three P2/P3 contracts take `deployer` and expose the getters).

## 3. Part B: what was built (`src/ArgusV6IdentityClaims.sol`)

Singleton, `ArgusV6SafeOwned` (the §7 Safe, immutable), OpenZeppelin `EIP712` and `ReentrancyGuardTransient`, v4 `IUnlockCallback`.

| R-ID | How |
|---|---|
| R-ID-1 | `isProvider(bytes32)` — the declaration in `IArgusV6IdentityClaims` is **byte-identical** (the file only gained an appended section). Add-only: `addProvider` (Safe; `ProviderExists`, `ZeroProvider`); no removal path (a test calls three plausible removal selectors). Seeded in the constructor with `x` and `github` (DEC-5) as ASCII left-aligned `bytes32` (`bytes32("x")`, `bytes32("github")`) — Q-P3-7. `identityKey(provider, subject) = keccak256(abi.encode("argus.v6.identity", provider, subject))`, asserted equal to the registry's `identityKeyOf` and different from the packed form. |
| R-ID-2 | Subjects are opaque `uint256` on-chain. A test binds and claims a string-id subject `uint256(keccak256(bytes("github:octocat")))` and a numeric one (`583231`) as-is. TikTok `union_id` and each platform's id fields are off-chain checks; still OPEN (§0 #16). |
| R-ID-3 | EIP-712 domain `{name "ArgusIdentityClaims", version "1", chainId, verifyingContract}`; type exactly as R-ID-3 (§4). **Exactly `threshold` signatures** (`WrongSignatureCount`), ECDSA via OZ `tryRecover` (high-s refused), each a current signer (`BadSignature(i)`), recovered addresses strictly ascending (`SignersNotAscending(i)`: no duplicates). Per-identity nonce `nonceOf[key]`, strictly sequential from 0 (`BadNonce(expected, got)`); `expiry` inclusive (`ClaimExpired`). Safe: `setSignerSet(signers, threshold)` replaces the whole set (covers add / remove / replace / threshold), 2 ≤ m ≤ n ≤ 7, ascending and non-zero; `setPaused(bool)`. **The set is empty at deploy (threshold 0): claims fail closed until the Safe sets it** — the deploy key never chooses signers (Q-P3-6). |
| R-ID-4 | `claim(Claim, sigs)`, permissionless relay, `nonReentrant`. Checks: not paused, wired, provider allowlisted, recipient ≠ 0, 1–50 tokens, key not migrated away, nonce, signatures; then `nonceOf[key]++` before any external call. Payout: **one PoolManager unlock per claim** (R-ESC-2, "IdentityClaims pays ~50 escrows under one unlock"); inside it, per token: duplicates refused, escrow from `registry.escrowOf(token)` (unbound refused), pay `escrow.identityOwed(key)` and the same for every key this one inherited by migration (§3.1) via `payIdentity` to the **signed** recipient; if the token's current identity is this key (or an inherited key it is still bound to), `registry.markIdentityActive` and, when the amount ≥ the launch's `minCrankRaw`, `claimedFrom[token] = true`; `Claimed(provider, subject, recipient, token, quote, amount)` per token, including 0. A claim made inside someone else's unlock pays directly (no nested unlock). `unlockCallback` is PoolManager-only and only with a one-shot transient flag set by `claim`. No price read (R-ID-6), no cap, no cooldown (R-ID-5). |
| R-ID-7 | `reassign(token, target)`: Safe, `AlreadyClaimed` once `claimedFrom`; refuses an IDENTITY target whose key was migrated away; the registry validates the mode (IDENTITY only) and the target, settles the escrow (undrawn → the old key's carry), clears the creator of record, restarts the window and cancels CTO applications. Records the token in the FQ-B1 lists (`carryTokensOf(oldKey)`, `carryKeysOf(token)`). The old identity can still claim its carry: paid, not activity, not `claimedFrom` (R-CR-7, Q-P2A-4). |
| R-ID-8 | `migrateIdentity(oldP, oldS, newP, newS)` (Safe): new provider allowlisted, new subject ≠ 0, keys differ, neither key already migrated away, inheritance ≤ `MAX_CARRIED_FROM` (4). **O(1):** records `migratedTo[old] = new` and appends `old` (and everything `old` inherited) to `carriedFrom(new)`. From then on the old key cannot claim, and the new key claims what every inherited key is owed **on any token** — carry on tokens reassigned away, carry on tokens **CTO'd away** (which no reassign list can see), and the lane of tokens still bound. `migrateTokens(oldKey, tokens[])` (Safe, paginated by the caller's list) remaps tokens still bound to `oldKey` to the **final** key of its migration chain via `registry.migrateIdentity` (escrow `settleIdentityChange(true)`: the old lane and the old key's carry on that token follow into the new key's epoch; window restarts; CTO applications cancelled). See §3.1 and Q-P3-1/2. |
| R-ID-9 | `emergencySweep(token, to)` (Safe, `to ≠ 0`): sweeps the token's current identity key and every key recorded in `carryKeysOf(token)` through `escrow.emergencySweepIdentity`; emits `IdentityEmergencySweep(token, to, total)`; config untouched. Companion `emergencySweepIdentity(token, key, to)` for a key IdentityClaims never saw (an identity CTO'd away; its key is in the escrow's `EpochClosed` log) — Q-P3-8. |
| R-ID-10 | All seven events as declared (unchanged signatures), plus `Wired(registry, portal)`. |
| R-ID-5 / R-ID-6 | Removed in the spec; nothing built (no queue, caps, earmark or price read). |
| R-ID-11 | OFF-CHAIN (claim monitor). `Claimed` per token is what it compares. |
| Q-D1 / Q-D3 | Constructor `(safe, deployer, poolManager)`; `wire(registry, portal)` deployer-only, once, both non-zero (IdentityClaims is deployed **before** both, §10 step 3 item 6). `portal()`, `registry()`, `deployer()` public. Tested through the CREATE2-style deployer like the registry and the desk. |

### 3.1 FQ-B1 / R-ID-8: how carry moves on migrate (and why not through an escrow entry)

The spec says migrate moves the old key's carry on tokens it is no longer bound to "through an IdentityClaims-only escrow entry". This run may not edit the escrow or its interface, and the P1b escrow has no such entry (`settleIdentityChange(true)` only carries a **bound** token's carry forward). So the move is done where the authority already is: only IdentityClaims can instruct `payIdentity`, so **who may claim a key's escrow balance is the carry's owner**. Migrating `old → new` makes `old`'s balances claimable only by `new` (and `old` can never claim again), on every token, with no loop. The escrow keeps labelling that carry with `old`; nothing else reads the label. The invariant `invariant_R_ID_8_carryOwedToExactlyOneLiveKey` checks, after random reassigns, CTOs, migrations, remaps, claims and sweeps, that on every token the sum of what live keys can claim equals what the escrow owes all keys — every owed wei belongs to exactly one live key.

This is wider than the spec's list: the reassign-only list cannot see carry created by a **CTO** of an identity launch (IdentityClaims does not perform CTOs), but the claim-right move covers it. The FQ-B1 list is still kept (`carryTokensOf`, `carryKeysOf`) because the sweep and the front end need it. If M wants the escrow-side relabel instead, it is one IdentityClaims-only escrow function (`moveIdentityCarry(fromKey, toKey)`) in the escrow's window; IdentityClaims would then call it from `migrateTokens` for listed tokens (Q-P3-1).

## 4. The claim signature — spec for the signer services (O8–O10)

**Domain** (EIP-712 `EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)`):
- `name` = `"ArgusIdentityClaims"`, `version` = `"1"`, `chainId` = 5042 (Arc mainnet; the testnet's id on the testnet), `verifyingContract` = the deployed IdentityClaims. `DOMAIN_SEPARATOR()` and ERC-5267 `eip712Domain()` return it.

**Type string (exact, no spaces after commas):**

```
Claim(bytes32 provider,uint256 subject,address recipient,address[] tokens,uint256 nonce,uint256 expiry)
```

`CLAIM_TYPEHASH = keccak256(type string) = 0xff4a2e10eca92ba9611fbee27c6de592983d2efde9b192801f2e9e2cba8b88f6`

**Field order and encoding (struct hash):** `keccak256(abi.encode(CLAIM_TYPEHASH, provider, subject, recipient, keccak256(abi.encodePacked(tokens)), nonce, expiry))` — `tokens` per EIP-712 arrays: each address left-padded to 32 bytes, concatenated, hashed. **Digest** = `keccak256(0x1901 ‖ domainSeparator ‖ structHash)`; the contract's `claimDigest(Claim)` view returns it.

**Rules the signers must apply:** `provider` = the canonical `bytes32` id (ASCII, left-aligned, zero-padded: `x` = `0x7800…00`); `subject` per R-ID-2; `recipient` = the requesting wallet; `nonce` = `nonceOf(identityKey)` read live (strictly sequential; a signature for a used or skipped nonce is useless); `expiry` = unix seconds, valid **through** that second; signature = 65 bytes `r ‖ s ‖ v`, low-s, `v ∈ {27, 28}`. The front end submits **exactly `threshold`** signatures **ordered by signer address ascending**.

**Test vector** (in `test/p3/ArgusV6IdentityClaimsVectors.t.sol`, asserted byte for byte):

| Input | Value |
|---|---|
| chainId / verifyingContract | 5042 / `0x1D3a000000000000000000000000000000000001` |
| provider | `bytes32("x")` = `0x7800000000000000000000000000000000000000000000000000000000000000` |
| subject | 1234567890 |
| recipient | `0x00000000000000000000000000000000000A11cE` |
| tokens | `[0x1111111111111111111111111111111111111111, 0x2222222222222222222222222222222222222222]` |
| nonce / expiry | 0 / 1800003600 |

| Output | Value |
|---|---|
| domain separator | `0xe2b95ac4d18810563db0bcfbb4e7e48ebe247a16e6e960d712201f0d8e4e3280` |
| `keccak256(abi.encodePacked(tokens))` | `0x1bbe365357fe28ec15df954baa1b29fb309dd0e8a21208d768bce9ab1c0c4fd0` |
| struct hash | `0xf4e2f2d4fcee5bc633d80b451acf9e34a0d51091577fbeeb118de6593e3d24df` |
| **digest** | `0x3f07d6f6fa935b66d56ca36659b152035bb8cc904cba915d2a79b22d5d9ae78b` |

Signatures (**TEST-ONLY keys**, `pk_i = keccak256("argus.p3.vector.signer." ‖ i)`, never use them anywhere; RFC 6979 deterministic), in submission order (address ascending):

| i | Signer | Signature (r ‖ s ‖ v) |
|---|---|---|
| 1 | `0x3CF5f9C7d9F468327a5779c4e88623658f2d16cc` | `0xc091ccc1ef7e58825ec1d48a00fab96ec4d4d3ad7a13521fcfb02b2fe8286d500f7760e85cc686eb47f5c3e1174177d2eeb6b69a33aaa270c6fd702d7364ccf11b` |
| 2 | `0xd162401cE6050751bD7262E625bEDe8843a583a2` | `0x2bf1178f7cf29ab1780d9f118b1dc933c0f4da8903ea7f8da03b0a8bdfdc26400557959ab629884df767b5eb12015a686a83b1af2858cb2ef8e8ae69c72760501c` |
| 0 | `0xd92ec30700bAA2577757D218a5ED0e076b7f6E16` | `0xf571c5d4dd3c38bf102dad6e63c67621e68df62b5e14c902e149a769abb2b38333bec4678a1b547523287b92f17b0e65f2c780e6b30eb3e56d51bf617f2798821b` |

The test also proves the contract accepts any two of them in ascending order and refuses them descending.

## 5. Tests

**Fixture (`test/p3/P3Base.sol`):** the **real** IdentityClaims, CreatorRegistry (P2a) and TakeoverDesk (P2b), the **real** P1b token and escrow on a fresh v4-core `PoolManager` (fees booked as 6909 claims by the P1b fee-booking mock hook), deployed in §10 order (IdentityClaims, registry, desk, then wiring). The Portal (P1d) is the P2b mock `MockPortalP2b`. Three signer keys from `vm.addr`, set 2-of-3 by the Safe. Claims are really signed (`vm.sign`) and relayed by a third party.

### 5.1 Unit: `test/p3/ArgusV6IdentityClaims.t.sol` (24)

- **Wiring:** `test_QD1_deployerArgThroughCreate2Factory` (CREATE2-style deploy; zero deployer refused; factory / Safe / others refused; the EOA wires once; zero arguments refused; a fresh contract has no signers); `test_unwiredRefusesSafePowers`.
- **R-ID-1:** `_providersSeededAddOnly` (x, github seeded; Safe-only add; duplicate and zero refused; no removal selector; the registry binds on a newly added provider); `_identityKeyMatchesRegistry`.
- **R-ID-2:** `_subjectEncoding` (string-id and numeric subjects bind and claim).
- **R-ID-3:** `_signerSetSafeOnlyAndBounds` (m = 0, 1, > n, n = 8 refused; 7-of-7 at the edge; unsorted, duplicate, zero refused; replacing clears old members); `_signatureRules` (1 and 3 signatures refused at threshold 2; a non-member; the same signer twice; descending; a signature over another claim; every ascending pair works); `_malleableSignatureRefused` (high-s); `_nonceAndExpiry` (replay, skipped nonce, expiry second inclusive, per-identity nonces); `_crossChainAndCrossContractReplay` (another chainId; another IdentityClaims with the same signers); `_pauseAndSignerChanges` (pause blocks, resume; a replaced signer's signatures stop counting; 3-of-3 needs three).
- **R-ID-4:** `_claimPaysWholeBalanceToSignedRecipient` (two tokens, whole balances, signed recipient, nothing to the relayer, `Claimed` per token, `claimedFrom`, activity; an immediate second claim pays 0 and still counts); `_claimedFromDustFloor` (999,999 does not mark; exactly 1,000,000 marks); `_tokenListRules` (0 and 51 tokens, duplicate, unbound, zero recipient, unlisted provider; nothing consumed); `_otherIdentitysTokenPaysNothing`; `_unlockPaths` (`unlockCallback` from a non-PoolManager and outside a claim refused; a claim relayed from inside another contract's unlock pays without a nested unlock).
- **R-ID-7:** `_reassignRules` (Safe-only; to a wallet; creator of record cleared; carry reserved; FQ-B1 lists; the old identity's carry claim is paid but not activity / not claimed; refused after a claim; non-identity refused by the registry); `_reassignToSplitOrIdentity`.
- **R-ID-8:** `_migrateRules` (Safe-only; unlisted provider, zero subject, same key, re-migrating, migrating into a migrated key, remapping an unmigrated key refused; a migrated key cannot claim or be a reassign target); `test_R_ID_8_FQ_B1_migrateMovesCarryExactly` (the old key's balance on a **reassigned-away** token, a **CTO'd** token and three still-bound tokens moves exactly; old key owed 0 everywhere; paginated remap in two pages; a non-bound token refused; one claim pays exactly the 2,100 USDC sum; activity and `claimedFrom` only where the new key is now current); `_claimMidMigration`; `_chainedMigration` (A → B → C; remap to the final key; the `MAX_CARRIED_FROM` edge and one past it).
- **R-ID-9:** `_emergencySweep` (Safe-only, zero `to` refused, current lane + reassigned carry to the Safe's address, config unchanged; a CTO'd key swept by name).
- **R-ID-10:** `_everyEvent`.

### 5.2 Integration with the real desk and registry: `test/p3/ArgusV6IdentityClaimsIntegration.t.sol` (4)

- `test_int_R_ID_4_identityClaimBlocksCto`: a real zero-amount identity claim at + 2 days blocks `approve` at + 3 days and + 5 days − 1 s; approved at + 5 days.
- `test_int_R_ID_7_R_ID_8_writePathsCancelCto`: reassign cancels the application at once; migrate is an O(1) record (the application stays), the remap cancels it and restarts the window; both refunds in full as pull balances.
- `test_int_R_ID_4_ctoThenCarryClaim`: a CTO of an identity launch → the identity claims its 140 USDC carry (not activity); the winner's 280 is untouched.
- `test_int_carryConservationAcrossFlows`: claim → CTO → migrate → claim: the identity gets every wei once (420), the winner 420, `creatorAccrued` 840.

### 5.3 Invariants: `test/p3/ArgusV6IdentityClaimsInvariant.t.sol` (4)

**Setup:** four identity launches (two on X/1, one on X/2, one on GitHub/3), eight identity keys, the real desk. **Handler (8 actions):** book fees; claim (random key — a migrated key claims through its final key —, random token subset, recipient and signer pair, always really signed; it **must not revert**); reassign (wallet or identity); migrate; remap; CTO through the desk (rare); sweep (rare); time.

| Invariant | Checks |
|---|---|
| `invariant_R_ID_4_noDoubleClaim` | Every claim paid exactly what its key was owed on the listed tokens and left it owed 0 there; recipients' total = claimed total |
| `invariant_R_ID_8_carryOwedToExactlyOneLiveKey` | Per token: Σ live keys' `owedTo` = Σ all keys' `escrow.identityOwed` (**migrate moves carry exactly**; none lost or doubled) |
| `invariant_R_ID_4_carryConservation` | Per launch: `creatorAccrued` = identity paid + swept + owed to all keys + WALLET/SPLIT epochs' owed; Σ per-key carry = `identityCarryTotal` |
| `invariant_R_ID_3_noncesSequential` | Each key's nonce = its successful claims |

**Scale:** each invariant **128 runs × 200 calls = 25,600 calls, 0 reverts** (`fail-on-revert` on). A sampled run's action mix (one run of 200): book 17, claim 32, reassign 3–5 executed (≈ 27 refused: claimed or no longer IDENTITY), migrate 5–6 executed (≈ 17 refused), remap 0–2, CTO 3–4, sweep 5–6, warp 26. Remaps are the thinnest path in the fuzzer; the unit and integration tests cover them deterministically.

### 5.4 Vectors and gas

- `test/p3/ArgusV6IdentityClaimsVectors.t.sol` (1): §4's values, byte for byte, plus acceptance of the vector signatures.
- `test/p3/ArgusV6IdentityClaimsGas.t.sol` (3): §7.

### 5.5 Arc fork: `test/p3/fork/ArgusV6P3Fork.t.sol` (2)

Arc mainnet fork at block 23,926,200 (the P1a/P1b pin), read-only. The real IdentityClaims, registry and desk; three P1b escrows holding **only 6909 claims** on Arc's **real PoolManager** `0x8366…0951`; one 2-of-3 signed claim of all three, relayed. Asserts: 420 to the signed recipient in the same tx, 420 taken out of Arc's PoolManager, each escrow burned exactly its payout, three `Claimed` logs, `claimedFrom`, activity, nonce 1. **EURC** and **Arc USDC `0x3600`** (the precompile mocks of `test/arc/`).

## 6. Mutants (IdentityClaims)

**Method:** `src/ArgusV6IdentityClaims.sol` copied to `$TMPDIR/p3-mut/ic.orig`; each mutant applied by exact single-occurrence replacement in the P3 development workspace; the P3 suites (`test/p3/*.t.sol`: unit, integration, invariants at 32 runs for time, vectors, gas) run; the source **restored from the copy and verified `cmp`-identical** after each mutant and at the end; the restored file is `cmp`-identical to the committed one. Log: `$TMPDIR/p3-mut/ic.log`. Count in brackets = distinct failing tests.

| Mutant | Result |
|---|---|
| I1 more than threshold signatures accepted | **killed** (1) |
| I2 signer membership not checked | **killed** (2) |
| I3 recovered signers need not ascend (duplicates) | **killed** (2) |
| I4 nonce not consumed | **killed** (4) |
| I5 expiry exclusive | **killed** (4) |
| I6 pause ignored | **killed** (1) |
| I7 pays the caller, not the signed recipient | **killed** (20) |
| I8 a migrated-away key can still claim | **killed** (1) |
| I9 inherited (migrated) carry not paid | **killed** (5) |
| I10 migrate drops the old key's own inheritance | **killed** (2) |
| I11 claimedFrom ignores the dust floor | **killed** (1) |
| I12 activity/claimed for any identity | **killed** (4) |
| I13 reassign ignores claimedFrom | **killed** (1) |
| I14 reassign does not record the carry list | **killed** (2) |
| I15 sweep skips recorded carry keys | **killed** (1) |
| I16 duplicate tokens allowed | **killed** (1) |
| I17 51 tokens allowed | **killed** (1) |
| I18 1-of-n allowed | **killed** (1) |
| I19 replaced signers keep membership | **killed** (2) |
| I20 typed-struct field order (nonce/expiry swapped) | **killed** (1) |
| I21 unlockCallback without the one-shot flag | **killed** (1) |
| I22 deployer = msg.sender (Q-D1) | **killed** (1) |
| I23 migrateTokens does not follow the chain | **killed** (1) |
| I24 migrateTokens skips the bound check | **killed** (1) |
| I25 provider allowlist not add-once | **killed** (1) |
| I26 owedTo counts a migrated-away key | **killed** (2) |
| I27 identity key derived with `abi.encodePacked` | **killed** (≥ 12; run by hand: the scripted pattern also matched the NatSpec line, so the runner stopped before mutating) |

**27 / 27 killed.** Part A mutants are in §2.1 (3 / 3) and §2.3 (25 / 25).

## 7. Gas (legacy pipeline)

**`claim`, measured** (`test/p3/ArgusV6IdentityClaimsGas.t.sol`, `gasleft()` around the call; each escrow holds only 6909 claims, so every payout redeems; relayed):

| Tokens | One unlock per claim (built) | Per-escrow unlock (first draft) |
|---|---|---|
| 1 | **244,993** | 242,898 |
| 10 | **1,776,693** | 1,832,492 |
| 50 | **8,732,401** | 9,383,571 |

Per extra token ≈ 175k: `escrowOf`, `identityOwed` (the escrow reads the registry's config and key), `payIdentity` (its own `identityOwed`, `burn` + `take`, the ERC-20 transfer), `identityKeyOf`, `markIdentityActive`, `minCrankRaw`, `quote`; mostly cold accesses to a new escrow and token each time. Each inherited key (after a migration) adds one `identityOwed` per token. If R8's block gas limit makes 50 too heavy, `MAX_TOKENS_PER_CLAIM` = 25 is ≈ 4.4M (Q-P3-10).

**Forge gas report** (unit + integration + vectors + gas suites):

| Function | Min | Median | Max |
|---|---|---|---|
| `claim` | 29,001 | 204,117 | 9,722,391 (the 50-token claim as the gas report counts it, with calldata and the transaction's call overhead) |
| `reassign` (incl. registry + escrow settle + desk `cancelAll`) | 22,948 | 441,149 | 583,374 |
| `migrateIdentity` (O(1)) | 22,138 | 142,083 | 191,707 |
| `migrateTokens` (per page) | 25,065 | 373,439 | 697,384 |
| `emergencySweep` | 22,150 | 31,041 | 241,908 |
| `emergencySweepIdentity` | 126,320 | 126,320 | 126,320 |
| `setSignerSet` | 23,234 | 205,674 | 304,302 |
| `setPaused` / `addProvider` | 21,607 / 21,637 | 27,681 / 24,173 | 27,693 / 45,444 |

The `gasleft()` table above is the in-call measurement; the gas report's figure for the same 50-token claim is higher because it counts the external call's calldata and overhead.

## 8. Sizes (runtime / initcode, bytes, legacy pipeline)

| Contract | Runtime | Initcode | Margin to 24,000 |
|---|---|---|---|
| `ArgusV6IdentityClaims` | **13,662** | 15,113 | 10,338 |
| `ArgusV6CreatorRegistry` | 13,308 | 14,469 | 10,692 (unchanged by the Part A edit: casts compile to the same calls) |
| `ArgusV6TakeoverDesk` | 10,631 | 11,278 | 13,369 (+473 for the bounds) |

**Legacy pipeline** (`via_ir = false`; `foundry.toml` unchanged in this folder). Not close to 24,000; no split options needed.

## 9. New names (for review)

**Contract `ArgusV6IdentityClaims`**
- **Constructor:** `(safe, deployer, poolManager)`.
- **Constants:** `CLAIM_TYPEHASH`, `MAX_TOKENS_PER_CLAIM` (50), `MIN_THRESHOLD` (2), `MAX_SIGNERS` (7), `MAX_CARRIED_FROM` (4).
- **State / views:** `deployer`, `portal`, `registry`, `poolManager`, `isProvider` (declared before), `claimedFrom` (declared before), `nonceOf(key)`, `migratedTo(key)`, `isSigner(addr)`, `threshold`, `paused`, `signers()`, `carriedFrom(key)`, `carryTokensOf(key)`, `carryKeysOf(token)`, `owedTo(key, token)`, `identityKey(provider, subject)`, `claimDigest(Claim)`, `DOMAIN_SEPARATOR()`.
- **Functions:** `wire(registry, portal)`; `setSignerSet(signers, threshold)`; `setPaused(bool)`; `addProvider(bytes32)`; `migrateTokens(oldKey, tokens[])`; `emergencySweepIdentity(token, key, to)`; `unlockCallback(bytes)` (v4).
- **Events:** `Wired(registry, portal)`. The seven R-ID-10 events are as declared in P0.
- **Errors:** `NotDeployer`, `AlreadyWired`, `NotWired`, `BadThreshold(threshold, signers)`, `SignersNotAscending(index)`, `WrongSignatureCount(got, threshold)`, `BadSignature(index)`, `SigningPaused`, `ClaimExpired(expiry)`, `BadNonce(expected, got)`, `BadTokenCount(count)`, `DuplicateToken(token)`, `TokenNotBound(token)`, `ProviderNotAllowed(provider)`, `ProviderExists(provider)`, `ZeroProvider`, `ZeroSubject`, `AlreadyClaimed(token)`, `IdentityMigratedAway(key)`, `SameIdentity`, `NotMigrated(key)`, `NotBoundToKey(token, key)`, `TooManyCarriedFrom(key)`, `NotPoolManager`, `UnexpectedCallback`; inherited `NotSafe`, `ZeroAddress`.
- **Local interface:** `IEscrowQuote { quote() }` (the escrow's public `quote`; `IArgusV6Escrow` gains `quote()` in R8 per §0.5, after which this goes).

**Part A (registry, desk):** `deployer()`, `portal()`, `takeoverDesk()`, `identityClaims()` declared on `IArgusV6CreatorRegistry` (and `escrowOf(token)` in P3); `deployer()`, `registry()`, `portal()` on `IArgusV6TakeoverDesk`; desk constants `MIN_INACTIVITY_WINDOW`, `MAX_INACTIVITY_WINDOW`, `MAX_MIN_AGE`, `LAPSE_OVER_MIN_AGE`, `MAX_LAPSE`, `MIN_HOLD_BPS`, `MAX_HOLD_BPS`, `MAX_FEE`; desk errors `HoldBpsOutOfRange` (replaces `HoldBpsTooHigh`), `FeeTooHigh`, `LapseOutOfRange`, `MinAgeOutOfRange`, `InactivityWindowOutOfRange`. **Removed:** `RefundAssetCredited`, `RefundAssetWithdrawn`, `HoldBpsTooHigh`.

**Test-only:** `MockCreate2Deployer` (`test/mocks/`), `P3Base`, `P3Handler`, `UnlockedRelayer`, `ArgusV6IdentityClaimsTest`, `…IntegrationTest`, `…InvariantTest`, `…VectorsTest`, `…GasTest`, `ArgusV6P3ForkTest`.

## 10. Changes to shared files, line by line

**Commit `0ebc1cef` (P2a fixes, branch `portal9/p2a-creator-registry`)**
- `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.13_2026-10-02.md`: added (copy, `cmp` identical).
- `docs/portal9/README.md` line 3: the spec pointer only (file name ×2, "version v2.12" → "v2.13"). The provenance bullet below it ("Copied unchanged … v2.12 … SHA-256 …") was **not** changed, per "change only the spec pointer" — it now describes v2.12 (Q-P3-15).
- `src/ArgusV6CreatorRegistry.sol`: lines 59–65 (deployer NatSpec; `portal`, `takeoverDesk`, `identityClaims` `address public`); 113–116 (constructor `(safe_, deployer_)`, zero check); 122, 124–126 (`wire` with address types); 134, 219, 278, 369 (auth checks compare addresses); 245, 261, 459 (`IArgusV6TakeoverDesk(takeoverDesk).cancelAll`); 418 (`IArgusV6Portal(portal).isReserved`); 432 (`IArgusV6IdentityClaims(identityClaims).isProvider`). No logic change.
- `src/interfaces/IArgusV6CreatorRegistry.sol` lines 106–115 **added** (`deployer`, `portal`, `takeoverDesk`, `identityClaims`); nothing above changed.
- Tests: `test/p2a/P2aBase.sol` line 63 and `test/p2a/ArgusV6CreatorRegistry.t.sol` line 21 (constructor); the new test; `test/mocks/MockCreate2Deployer.sol` (new).

**Commit `03c1db2d` (merge):** `test/p2b/P2bBase.sol` line 78 (registry constructor).

**Commit `a015415c` (P2b fixes, branch `portal9/p2-takeover-desk`)**
- `src/ArgusV6TakeoverDesk.sol`: 41–58 (cap NatSpec cites R-CTO-2; the eight bound constants); 61–62 (`registry` address); 66–70 (deployer NatSpec, `portal` address); 85–94 (constructor `(safe_, deployer_, usdc_, registry_, router_)`); 104–106 (`wire`); 111–114, 127, 133, 139, 145 (bounds in the six setters); 157, 193, 205, 241 (casts / address compare); 335, 343 (single widened refund events).
- `src/interfaces/IArgusV6TakeoverDesk.sol`: **lines 33–35 changed (above the P2b-additions line — spec-mandated, v2.13 Q-P2B-2):** `RefundCredited` / `RefundWithdrawn` gain `address indexed asset`; line 56 `withdrawRefund` NatSpec; lines 102–105 (the two companion events) **removed**; lines 119–125 the bound errors (`HoldBpsTooHigh` → `HoldBpsOutOfRange`, four added); lines 153–159 **added** (`deployer`, `registry`, `portal`).
- Tests: `test/p2b/P2bBase.sol` (desk constructor), `ArgusV6TakeoverDesk.t.sol` (constructor test, the new deployer test, bounds rewrite, snapshot values, widened events), `ArgusV6TakeoverDeskIntegration.t.sol` (lapse 1 s → 1 day), `ArgusV6TakeoverDeskInvariant.t.sol` (`setParams` inside the bounds).
- `docs/portal9/REQUIREMENTS.md` lines 126 and 131: notes column of R-CTO-2 and R-CTO-6b only.

**This commit (P3, branch `portal9/p3-identity-claims`)**
- `src/ArgusV6IdentityClaims.sol`: new.
- `src/interfaces/IArgusV6IdentityClaims.sol`: lines 61–129 **added** after the last P0 declaration; lines 1–60 (including `isProvider`) byte-identical.
- `src/interfaces/IArgusV6CreatorRegistry.sol`: lines 116–120 **added** (`escrowOf`, already public on the registry since P2a).
- `test/p2a/ArgusV6CreatorRegistry.t.sol` lines 43, 46 and `test/p2b/ArgusV6TakeoverDesk.t.sol` lines 56, 59: test renamed `test_QD1_…`, "(R-POR-11)" → "(§10 step 2)" (§2.4).
- `test/p3/` (new): `P3Base.sol`, five `*.t.sol`, `fork/ArgusV6P3Fork.t.sol`.
- `docs/portal9/README.md` line 34: the P3 report row added after the P2B row.
- `docs/portal9/REQUIREMENTS.md` line 56 (R-POR-11) and lines 114–117, 120–123 (R-ID-1, 2, 3, 4, 7, 8, 9, 10): **notes column only**; level, status, kind and blocked-on unchanged.
- `docs/portal9/PORTAL9_P3_REPORT.md`: this file.

**Not touched:** the Portal, factories, hook, token, escrow, locker, QuoteRegistry, LineControl, FeeRouter and their interfaces; `ArgusV6Types.sol`; `foundry.toml`; `contracts-ark/`, `portal8-baseline/`; the other worktrees.

## 11. Integration notes for other phases

- **P1d (Portal), R-POR-11 cross-check:** `identityClaims.portal()`, `creatorRegistry.takeoverDesk()` / `.identityClaims()` / `.portal()`, `takeoverDesk.registry()` / `.portal()` all return `address`. IdentityClaims also exposes `registry()`. §5 step 6 must exclude IdentityClaims (and the desk) from dividends (the P3 fixture does).
- **§10 deploy:** IdentityClaims (6) `(safe, deployKey, PoolManager)` → registry (7) `(safe, deployKey)` → desk (8) `(safe, deployKey, usdc, registry, router)` → … Portal (11); then `registry.wire(portal, desk, identityClaims)`, `desk.wire(portal)`, `identityClaims.wire(registry, portal)`. **Step 4 adds one Safe tx:** `setSignerSet(3 signers ascending, 2)`; until then claims revert. `x` and `github` are already allowlisted.
- **Portal binding:** consider refusing an IDENTITY bind whose key `identityClaims.migratedTo(key) != 0` (Q-P3-3).
- **Signer services / front end (§8.2):** §4 is the contract. Read `nonceOf(identityKey)` and `owedTo(key, token)` to build a claim; list tokens from `carryTokensOf(key)`, the registry's launches bound to the key, and `carriedFrom(key)`'s predecessors' tokens; sort signatures by signer address.
- **Claim monitor (R-ID-11):** one `Claimed` per token, also for 0.
- **W1 (via-IR):** sizes and gas here are legacy; re-measure. IdentityClaims has 10,338 bytes of margin, so no risk.

## 12. Spec questions (with R-IDs)

Each was built to the most conservative reading; confirm or redirect.

1. **Q-P3-1 (R-ID-8, FQ-B1): carry moves by claim right, not by an escrow entry.** The spec's "IdentityClaims-only escrow entry" needs an escrow change this run could not make. Built: §3.1 (covers CTO'd carry too). Options: (a) accept as built; (b) add `IArgusV6Escrow.moveIdentityCarry(fromKey, toKey)` (IdentityClaims-only) in the escrow's window and have `migrateTokens` call it for listed tokens, so the escrow's label also changes. Recommendation: (a) — no escrow change, complete coverage, one invariant proves it.
2. **Q-P3-2 (R-ID-8): pagination = the caller's token list.** Neither the registry nor IdentityClaims can enumerate the tokens bound to a key (no per-key index; adding one costs every launch an SSTORE). `migrateTokens(oldKey, tokens[])` is Safe-only and refuses a token not bound to `oldKey`. The Safe finds the tokens off-chain (registry `PayoutBound` / `PayoutMigrated`). Balances are already moved by `migrateIdentity`, so an unfinished remap loses nothing (the new key claims them); it only delays the payee record, activity and new fees' labelling. Should `migrateTokens` be **permissionless** (it can only apply what the Safe decided)?
3. **Q-P3-3 (R-ID-8, R-CR-1): binding to a migrated-away key.** The Portal can still launch a new token on an old key. Its fees are claimable by the final key (inherited), and the Safe can remap it. Should the Portal (P1d) refuse such a bind (`identityClaims.migratedTo(key) != 0`)?
4. **Q-P3-4 (R-ID-4 step 3, R-ID-7): `claimedFrom` only for the current identity.** The spec marks `claimedFrom[token]` for any claim ≥ `minCrankRaw` on the token. Built: only when the claimant is the token's **current** identity (or an inherited key the token is still bound to), mirroring Q-P2A-4 for activity. Otherwise identity A claiming its carry on a token reassigned to B would make B un-reassignable though B never claimed. Confirm.
5. **Q-P3-5 (R-ID-3): exactly `threshold` signatures.** More are refused (`WrongSignatureCount`). Confirm (the alternative: accept ≥ threshold, verify all).
6. **Q-P3-6 (R-ID-3, §7, §10 step 4): the signer set starts empty.** The deploy key never chooses signers; the Safe's first `setSignerSet` enables claims. Confirm.
7. **Q-P3-7 (R-ID-1): canonical provider ids** = the ASCII name left-aligned in `bytes32` (`x` = `0x78…00`); app-scoped ids (`instagram:<appId>`) must fit 32 bytes. Confirm the encoding (the signers and the Portal's UI must use the same bytes).
8. **Q-P3-8 (R-ID-9): sweep coverage.** `emergencySweep(token, to)` sweeps the current key and keys reassigned away from the token; a key CTO'd away is invisible to IdentityClaims, so `emergencySweepIdentity(token, key, to)` sweeps it by name. Confirm the companion.
9. **Q-P3-9 (R-CTO-2, Part A):** `lapse ≥ minAge + 1 day` is enforced from **both** `setLapse` and `setMinAge`. Confirm.
10. **Q-P3-10 (R-ID-4, E3e): 50 tokens = 8.73M gas** (legacy pipeline, 6909-redeem path; §7). If Arc's block gas limit (R8 measures it) makes that too large a share, lower `MAX_TOKENS_PER_CLAIM` (25 ≈ 4.4M).
11. **Q-P3-11 (R-ID-8): `MAX_CARRIED_FROM = 4`.** Each inherited key adds an escrow read and pay per token to every claim. A fifth inheritance into one key is refused (`TooManyCarriedFrom`). Confirm the bound.
12. **Q-P3-12 (R-ID-4): one bad token reverts the whole claim** (unbound or duplicate), rather than being skipped. The front end controls the list. Confirm.
13. **Q-P3-13 (R-ID-10, R-CR-7): a zero-amount claim** emits `Claimed(…, 0)` and counts as activity for the current identity (as zero creator claims do, R-ESC-4). Confirm.
14. **Q-P3-14 (R-ID-4, R-ESC-2): one unlock per claim** (built, 7% cheaper at 50 tokens, slightly dearer for 1). It adds the PoolManager to IdentityClaims' constructor and `PoolManager.unlock` to its write surface. Confirm, or drop it for the simpler per-escrow unlock.
15. **Q-P3-15 (housekeeping): README provenance line.** "Change only the spec pointer" left the "Copied unchanged … v2.12, size, SHA-256" bullet describing v2.12. Update it to v2.13 (169,058 bytes, `dd2cab2a…e7d79d39d`) next run?

## 13. Deviations from the spec

- **FQ-B1 mechanism (R-ID-8):** the spec says migrate moves no-longer-bound carry "through an IdentityClaims-only escrow entry"; this run may not edit the escrow, so the move is done by claim right in IdentityClaims (§3.1, Q-P3-1). Effect is the same for every holder; the escrow's per-key label is not rewritten.
- No other deviation from a stated rule. Builder choices where the spec is silent: the names in §9, `migrateTokens` and its caller-list pagination, `MAX_CARRIED_FROM`, exactly-threshold signatures, the empty initial signer set, `claimedFrom` for the current identity only, the sweep companion, one unlock per claim, and (Part A) the two-sided lapse / minAge check.

## 14. R11b (not done in this run)

Nothing from R11's scope is left unbuilt. Open, outside this run: the Portal's R-POR-11 cross-check (P1d); the optional escrow relabel entry (Q-P3-1 b); the signer services, owners and claim monitor (§0 #3, R-ID-11, OFF-CHAIN); TikTok `union_id` and per-platform id checks (R-ID-2, §0 #16); via-IR re-measurement of sizes and gas (W1).

## 15. Housekeeping

- **Nothing was deleted** (no `rm`, `git rm` or `git clean`). Nothing to propose for removal: `MockIdentityP2a` is still used by the P2a and P2b suites.
- **Scratch under `$TMPDIR` / the session scratchpad:** `p3-mut/` (desk and IdentityClaims originals, both runners, both logs), the CI logs `p3-a1-ci.log`, `p3-merge-ci.log`, `p3-a2-ci.log`, `p3-b-ci.log`, the P3 development workspace (a copy of `contracts-portal9` with `lib/` symlinked; P3 was built and mutated there so the desk mutation run in the repo was never disturbed), a probe test, and the report draft. None of it is in the repo.
- **History:** the one reset of my own unpushed merge commit (§2.2). No rebase, squash, amend or push. Four commits, listed at the top.
- **Lint:** `forge build -D warnings` (incl. `forge lint`) is clean. Annotations: `unsafe-typecast` on `bytes32("x")` literals and selector casts in tests, `block-timestamp` on the claim expiry.
- **RPC:** read-only Arc forks only (the existing P1a/P1b fork suites and the new P3 fork test), through `ARC_RPC_URL` or the `https://arc.drpc.org` default.
