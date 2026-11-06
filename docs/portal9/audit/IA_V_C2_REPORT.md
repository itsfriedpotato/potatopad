# IA-V-C2 — G-IA DECLARED by IA-V-C3 (2026-10-06; see the last section)

G-IA was left open by C2 below. IA-V-C3 re-ran the suite that hit HTTP 429, re-ran `make ci`, `make ci-fork` and the
full-line invariants and `make mutate` on `codex/argus-portal9-integration`, and evaluated every G-IA criterion: see
[IA-V-C3](#ia-v-c3-g-ia-evaluation). G-IA is an internal-audit gate only: the real-vault delta review, the external
audit, live acceptance and the GitHub CI state remain separate and open.

Independent verification dated 2026-10-06 UTC. This report is an internal verification draft for the final audit owners. It does not authorize deployment or replace the separate real-vault delta review or external audit.

## Scope and provenance

Production source pin: `3dab81aca0862be8262bc2c61ba117fe8b81d718` (`portal9/ia-fixed`). Verification work is on `codex/argus-ia-vc-green`. Production contracts, deployment scripts, and `foundry.toml` remain byte-for-byte unchanged from that pin. C2 changes are evidence tooling, test-fixture repairs, and documentation:

| Commit | Change |
|---|---|
| `f4db5d08` | Exact index runner, 11 mechanism tests, documentation; two independent review rounds |
| `5c71162e` | Explicit mock import for the standalone registry regression (IA-C1 F6b) |
| `edb56171` | Preserve complete captured Forge output in mutation logs; independent source review |
| `727c6f9c` | Stage `safe_creation.py` in the E3 remapping-control scratch helper; independent source review |

The parent integration separately contains `44069382` (v2.25 specification and `arc-chain` workflow base coverage), independently reviewed in two rounds. Its documentation clarifies accepted behavior; it is outside the pinned production-code verdict.

Measured inventory: 21 original finding IDs (4 IA-1, 9 IA-2, 8 IA-3), represented by 20 rows because IA1-001=IA3-001; 19 verifier/fix rows; 80 Solidity test files. The original index has 342 structural rows/48 files. Internal/verifier command population is 123 rows: 121 Forge rows and 2 shell-script rows. Exact deduplication gives 115 Forge commands. The reviewed runner selects exactly the same 115 commands as the initial campaign. C2 adds 11 Python mechanism rows, giving 353 structural rows/49 files, zero misses.

All counts are from the actual source/index, not inferred from report claims. `base-to-fixed-diff-manifest.json` hashes 151 changed paths between `portal9/ia-base` and the pin. That inventory is not a claim of a new whole-repository audit: this verification independently reviews the fixes, their dependencies, and the required follow-ups. The new eventscan logic receives its 33-test regression run, not a fresh comprehensive security audit here.

Environment: Foundry 1.7.1 (`4072e487`), Solidity 0.8.26, five initialized dependency gitlinks matching the pin. The five gitlinks also exactly match the V-A-03 red baseline `75feed18`. No relevant build-setting environment overrides were present. Forks use read-only Arc mainnet RPC at the tests' pinned blocks; fork threads=1 and only one Forge campaign ran at a time. No public-chain transactions, signing, broadcasts, authority changes, or private-key access occurred. Forge fixtures deploy contracts within the local test EVM.

Persistent raw evidence: `outputs/portal9-audit-log/ia_v_c2_20261006/` in the shared workspace. Per-command stdout, exit codes, populations, source hashes, and prior-log provenance are retained. Source/log hashes and the final snapshot are recorded in that directory's final manifest. Historical IA-V-C1 logs were inspected and hashed; they remain historical executions, not fresh C2 runs.

## Fresh execution ledger

These campaigns overlap; do not add their counts as distinct tests.

| Campaign | Measured result | Evidence |
|---|---|---|
| Fresh `make ci`, RPC unset |559 passed, 0 failed/skipped; 61 suites; build/sizes/strict index green; Python36+33 passed | `ci.log` |
| Full fork CI, one thread |146 passed, 0 failed/skipped; 23 suites | `ci-fork.log` |
| Exact original Forge finding commands |114/115 initially green; sole F6b setup failure preserved; repaired clean build and exact selector retry each 1/1; combined 115/115 across runs | `index/results.json`, `cold-registry.log`, `index-registry-fixed/results.json` |
| Exact IA-F3-Q1 Python commands |36 commands passed; 37 executions because one substring selects two methods; 36 unique tests | `python-index-results.json` |
| Full invariants |18/18; 512 runs×500 depth=256,000 calls each; 0 reverts; 1,571.27s suite wall time | `invariants-ci.log` |
| Inflow capture fuzz |1 property passed 5,000 runs | `fuzz-inflow-ci.log` |
| Gas suites |4 isolated audit-gas tests, 2 unit launch tests, 4 fork launch tests passed | `gas-*.log` |
| Build-environment script |17/17 bytecode comparisons positive and 17/17 negative controls sensitive; E3 harness dependency repaired; fresh fixed full replay passed | `build-env.log`, `build-env-fixed.log` |
| V-A-03 red baseline |2 tests executed: dedupe fails at intended gas-delta assertion, unique-holder gas control passes | `red-va03.log` |
| Isolation counterfactual |Initial 70-test scratch run: 57 pass, 12 semantic mismatches, 1 RPC429. Focused retry reached the expected dividend mismatch; unchanged isolated control passed 1/1. Cumulative: 57 pass, 13 expected mismatches, 0 unresolved infrastructure cases | `isolation-counterfactual.log`, `isolation-basket-retry.log`, `isolation-basket-control.log` |
| Mutation definitions |14 lists, 245 definitions valid; fresh required subset 46/46 killed serially (34 executor, 3 hook, 9 locker), each by named tests | `mutations-check.log`, `mutation-results.json` |
| Evidence runner |11/11 unit controls and 11/11 exact new indexed commands; actual zero-test Forge exit 0 rejected by runner exit 1 | `runner-unit-r2.log`, `runner-index-results.json`, `zero-control/` |

The initial cold compiler completed in 1,195.42s without compiler warnings. The sandbox refused writes to the optional trace-signature cache; those runtime cache warnings did not fail compilation or tests.

The 18 full-depth invariant logs each show 10,208 DonationProbe selector calls and 10,079 CreditProbe calls, with 0 probe-call reverts/discards. Terminal `afterInvariant` counters show 16 donation attempts, 14–16 quote credits, 5–8 token credits, 3–5 returned credits, 2–4 above-drawn income cases, and 500 A5 boundaries. These terminal counters are not summed into a fabricated aggregate count. Credits are deliberately injected fee-growth scenarios using the real protocol machinery; this proves handling, not live-market incidence.

## Severity and finding dispositions

Severity is graded under **IA_SCOPE.md §9.1**, not the PRD's invariant section. Original Critical donation freeze: Critical×Likely. High capture/Zap/hop cases: Major×Likely. Payout approval: Major×Possible. Factory/Safe/provenance cases: Critical×Unlikely. IA1-002: Major×Unlikely. Remappings and inflow-list cost: Minor×Possible. Test/documentation/CI gaps: None impact, hence Info.

IA3-008's historical report labels it Info but explicitly gives Minor×Unlikely, which maps to Low. C2 records that discrepancy as **Low on its stated basis**, keeps the authorized carry, and makes no assertion about the economic severity of an unreviewed production vault. That integration must be assessed in its own delta review.

### Original findings (21 IDs, 20 rows)

| Finding | Severity | Disposition | Independent basis and limits |
|---|---|---|---|
| IA1-001 = IA3-001 | Critical (filed High by both; raised in §0.16) | Verified fix | Hook mask 0x28EC and unconditional beforeDonate refusal; locker zero-liquidity poke and TAKE_PAIR resolve credits before add; executor caps refunds at drawn. Real-line unit/fork regressions and I-12 are green. The full-depth suite and 46/46 mutation proof passed. |
| IA2-003 | High | Verified fix | Every excluded sender creates inflow; inflow moves first on eligible transfers; checkpoint after each accrual prevents same-transaction capture. Exact direct, marked-pool, relay and PositionManager selectors passed. Unmarked/non-markable lenders remain accepted scope. |
| IA2-004 | High (rule as written; tiny per sell) | Verified fix | Zap sells settle directly from seller to PoolManager after afterSwap; the Zap never becomes the eligible intermediate holder. Exact regression passed. Fork-only mutation killers remain an accepted gap. |
| IA2-001 | Medium | Verified fix | Approval binds expectedWallet and rejects mismatch; same-wallet re-request is intentional, recover/CTO clear pending request. Exact selectors passed. Earlier ia-base red only proved the absent three-argument surface, not the behavioural assertion. |
| IA2-002 | Medium | Verified fix | Setter rejects absent/malformed/reverting probe responses; checker pins the canonical predicted factory. A7 intentionally proves a probe-passing hostile factory still fails later: a residual control, not a bug-flip. |
| IA3-005 | Medium | Verified fix | Required Safe shape, proxy own-runtime check14, expected nonce check15 and verified creation provenance together close the original/impostor/hidden-storage gaps. 45 indexed Safe/checker selections passed. No production Safe approved by this report. |
| IA1-002 | Low | Verified fix | At most one current-price-only venue prevents two movable prices outvoting the TWAP. Full-suite regression passed; isolated command exposed F6b, fixed by explicit mock import5c71162e. Clean output/cache and exact-selector retries each passed 1/1. |
| IA3-003 | Low | Verified fix | All 17 deployed contracts passed A=B=C, D differs, and exact metadata remapping checks. Eight dependency remapping files were actually removed. E1/E2 passed; E3 exposed the missing scratch dependency C2-E3, then the fixed full script passed. |
| IA3-002 | Info | Verified fix | Donation refusal plus credit-aware principal accounting prevent the original small-donation misreport; three exact selectors passed. |
| IA1-003 | Info | Verified fix | Zero is not reserved for a non-launch; real-launch reserved components remain unchanged. Two selectors passed. An inert zero snipe-list entry remains accepted N7. |
| IA1-004 | Info | Verified prescribed documentation | NatSpec now states upward reciprocal-price rounding below one tick; the triage prescribed documentation, not arithmetic change. |
| IA3-007 | Info | Verified documentation | Reviewed executor/interface/fee constant comments reflect decided parameters and bucketLevelsNow; remaining stale text N5 also corrected. |
| IA2-005 | Info | Verified prescribed documentation | Closed-epoch flooring dust is documented per triage; dust behaviour is unchanged and must not be described as eliminated. |
| IA2-006 | Info | Verified prescribed documentation | One heartbeat nonce per payee across tokens/legs is explicitly documented; behaviour unchanged. |
| IA2-007 | Info | Verified fix | selfActive reports counted activity, including closed-epoch no-activity case. Exact selectors passed. |
| IA2-008 | Info | Verified fix | No-op router operations and markActive emit intended events. Exact selectors passed. |
| IA2-009 | Info | Verified fix | migrateIdentity verifies the old identity before migration. Exact selector passed. |
| IA3-004 | Info | Logic verified; hosted run open | Same-repository missing RPC fails locally; present RPC runs; fork PR reports deliberate skip. Three exact branch-condition controls passed. Hosted GitHub runs and branch protection are not verified. arc-chain base trigger added separately in44069382. |
| IA3-006 | Info | Verified fix | Checker re-derives Portal, verifies immutables, signer/desk/price fields and canonical factory. Exact negative-check selectors passed; accepted new surface has no full ia-base port. |
| IA3-008 | Low on stated basis; historical Info | Carried to real vault delta review | Carried to real vault delta review. _lock still subtracts the post-deposit executor balance and can underflow if the vault increases it. Historical Info label conflicts with its stated Minor×Unlikely (Low) basis. No production-vault safety conclusion. |

### Verifier/fix findings (19 rows)

| Finding | Severity | Disposition | Independent basis and limits |
|---|---|---|---|
| V-A-01 | High (Major × Likely) | Verified fix | Deny-by-default excludes every flagged sender from same-transaction dividend creation, including PositionManager/vault hops. Unit buy/sell/marked-pool and real fork selectors passed. |
| V-A-02 | Medium (Critical × Unlikely) | Verified fix | Check14 compares the candidate's own proxy runtime, not merely singleton slot0. Impostor rejected and real Safe controls pass. |
| IA-F3-Q1 | Medium (M's grade: V-A-02's cell) | Verified fix | Off-chain creation proof verifies canonical successful factory creation/setup and accepted to/data shapes; on-chain nonce plus mandatory safeCreationTx prevents bypass. Nine Forge selections and 36 Python tests passed. Hidden mapping cannot be disproven from on-chain pagination alone. |
| V-A-03 | Low (Minor × Possible) | Dedupe verified; uncapped residual accepted | Fresh red at 75feed18: later buy after 1/200 round trips88,949/533,127 (delta444,178 exceeds5,000). Fixed86,684/86,694 (delta10). Unique-holder list remains uncapped; measured 500-holder fifth buy1,202,697 and second-call gas-estimate failure remain accepted. |
| V-A-04 | Info | Verified fix | All 18 invariants passed 512×500 with zero reverts. Every terminal sequence logged 500 A5 boundary checks; every handler and both probes assert zero inflow at transaction entry. |
| V-A-05 | Info | Accepted residual | Accepted residual: unmarked pools and non-markable lenders are outside source classification, not fixed by the token. v2.25 §15 in separately reviewed integration44069382. |
| V-A-06 | Info | Verified fix | Vault hop closed by construction because vault is excluded and every excluded source creates inflow. Does not close IA3-008 or the real-vault review. |
| V-A-07 | Info | Verified fix | E1 environment autodetection and E2 explicit-remapping overrides refused correctly; normal environment passed. E3 originally failed to import its incomplete scratch helper, not at the expected refusal. One staging dependency fix727c6f9c; fresh full replay passed. |
| V-A-08 | Info | Accepted skip; hosted run open | Accepted deliberate fork-PR skip with explicit notice; no secrets are exposed to forks. Acceptance carried into v2.25 §15. Hosted execution still unverified. |
| V-A-09 | Info | Verified runbook | Runbook§5.4 now specifies expectedWallet and same-wallet/recovery/CTO semantics, matching NatSpec and tests. |
| V-A-10 | Info | Verified fix | All 342 original structural rows resolve; C2 extends to 353 rows/49 files.115 unique original Forge commands:114 initially passed, one F6b setup failure fixed by explicit import and passed on clean and exact-selector retries. Real empty Forge selection exits0; runner correctly exits1. |
| N1 | Info | Verified fix | All 18 invariant campaigns executed10,208 DonationProbe calls, with zero probe-call reverts/discards. Each terminal sequence logged 16 donation attempts; exact wrapped refusal and refusedOther==0 assertions passed. |
| N2 | Info | Verified fix | Four indexed credit selectors passed. All 18 full-depth campaigns executed10,079 CreditProbe calls; terminal sequences planted14–16 quote and 5–8 token credits, returned3–5 credits, including2–4 above-drawn income cases. No standalone I-3 red; I-12 plus K9 is the accepted evidence rule. |
| N3 | Info | Counterfactual classified | All isolated committed suites passed. Removing seven isolate directives selected70 tests: 57 passed,12 expected dividend/carry/event mismatches and one basket HTTP429 infrastructure failure. A focused retry reached the same dividend assertion as the nonfork basket counterfactual; the unchanged isolated fork basket passed1/1. Across runs:57 pass,13 expected semantic mismatches,0 unresolved RPC cases. A focused `-vvvv` trace confirmed an intervening token `Transfer` before `FeeBooked`. Warm gas measured separately below. |
| N4 | Info (pending measurement) | Measured; hard limits pass | Fresh typical maximum12,016,053:16,053 above 12M target,483,947 below 12.5M hard. Worst13,162,923:1,837,077 below 15M hard. Recorded separately from historical variance. |
| N5 | Info | Verified documentation | Stale PROVISIONAL/interface/mock settlement comments corrected; p4a/p4c in fresh 559-test CI passed. |
| N6 | Info | Carried at pin; fixed in paired spec integration | At pinned3dab81ac, §0.16 precedence still governs the zero-liquidity poke. Separately reviewed v2.25 integration44069382 explicitly permits DECREASE_LIQUIDITY(0), preserving no principal withdrawal. |
| N7 | Info | Accepted residual | Accepted inert zero snipe-list entry; zero cannot be tx.origin. v2.25 §15 records acceptance; no code change claimed. |
| N8 | Info | Fresh mutation proof passed | K9 mutates literal zero liquidity decrease to one and was killed by six named unit regressions, including both-sign locker credit and token-as-currency1. |

## New/reproduced evidence defects

| ID | Grade | Evidence and repair |
|---|---|---|
| IA-C1-F6b | Info: None×Possible | Exact standalone registry command fails in setup (`vm.getCode` artifact access); full 559-test suite is the positive control. `5c71162e` adds the actual `MockERC20D` dependency. Fresh output/cache run passes1/1. |
| C2-E3 | Info: None×Likely | Original build script's E3 scratch copy omits `safe_creation.py`, causing `ModuleNotFoundError` before the required remapping refusal. Syntax-checked minimal import fails only in scratch and passes after staging the dependency. `727c6f9c` preserves the original refusal assertion; fresh full script replay passed. |
| C2-CI-BASE | Info: None×Possible | Pinned workflow's PR-base filter excludes `arc-chain`. Parent integration `44069382` adds that branch; independent source reviews passed. Hosted execution remains unverified. |

The runner's independent round-one review also found malformed selected rows could be skipped and existing output directories could overwrite evidence. Both were repaired before final tooling review: code-span pipes are preserved, malformed selected Forge rows refuse, and nonempty output directories refuse. Original115-command inventories before/after are identical. The actual zero-selection control selects no real test and is therefore only a mechanism control, never contract-verification evidence.

## Gas and size margins

Values below are isolated transaction measurements. The 12M typical value is a target;12.5M typical and 15M worst are the approved hard limits.

| Launch case | Gas | Margin to 12M target | Margin to hard limit |
|---|---:|---:|---:|
| Unit basket SPLIT(10), permit |11,942,627|57,373|557,373|
| Fork USDC SPLIT(10), permit |11,918,283|81,717|581,717|
| Fork basket SPLIT(10), permit |12,011,983|−11,983|488,017|
| Fork EURC SPLIT(10), permit |12,016,053|−16,053|483,947|
| Unit worst |13,061,875|n/a|1,938,125|
| Fork worst |13,162,923|n/a|1,837,077|

PartsFactory runtime is 22,992 bytes: 1,008 below the project 24,000-byte gate and 1,584 below EIP-170. The fresh size gate passed. Existing deployment predictions remain stale after earlier remapping/code changes; C2 does not regenerate or approve release deployment artifacts.

| Audit gas operation | Isolated | Warm scratch counterfactual |
|---|---:|---:|
| Public 100-USDC buy |202,910|76,965|
| Public exact-in sell |201,494|76,689|
| Executed liquidity crank |671,769|661,815|
| Combined BUY+LIQUIDITY crank |1,000,871|1,059,590|
| Executed BUY crank |550,439|506,519|

The warm figures are not substituted for the isolated record; warm execution need not always be cheaper because it changes transient eligibility and resulting work.

| Unique inflow holders | First later buy | Fifth later buy |
|---|---:|---:|
|0 (control)|215,143|86,685|
|10|109,059|109,005|
|100|309,944|309,887|
|500|1,202,762|1,202,697|

The fifth-buy increment at 500 holders is 1,116,012 over the 0-holder control, about 2,232 per listed holder. A lone buy costs 237,327; after creating 500 holders, a second call constrained to 1.5× that estimate fails while the zero-list control succeeds. Dedupe solves repeated listings of one account, not the accepted unique-holder growth cost.

## Required follow-up reconciliation

| Follow-up | C2 disposition |
|---|---|
| V-A A1/A2 | Exact unit/fork buy/sell/PositionManager/marked-pool regressions passed. |
| V-A A3 | Strengthened capture property passed 5,000 runs, including marked-pool, mid-transaction marking and PositionManager paths. |
| V-A A4 | Actual marked-v3-pool flash fork selector passed. |
| V-A A5 | All 18 invariant campaigns exercised both probes and transaction-entry inflow boundaries. |
| V-A A6 | Complete 0/10/100/500 holder and first/fifth accrual matrix, two-call estimate control, and correct `75feed18` dedupe red demonstrated. |
| V-A A7 | Residual factory control passed; a probe does not prove arbitrary future calls. Canonical-factory checker is the closure. |
| V-A A8 | Impostor runtime and hidden-setup/nonce tests passed; real proxy controls are distinguished from stand-ins. |
| V-A A9 | Same-wallet re-request and recovery/CTO pending-request controls passed; runbook matches. |
| V-A A10 | All 17 bytecodes measured with sensitive negative control; repaired E3 full script replay passed. A/B/C bytecodes match, remapped D differs, and the deploy tool rejects unwanted remappings. |
| V-A A11 | Three exact local workflow-condition branches passed. No hosted run IDs or branch-protection proof; open Info operational follow-up. |
| V-A’s 13 isolated W1 expectations |70-test scratch control measured:57 pass,13 expected semantic mismatches across initial run and focused basket retry. The unchanged isolated basket passed1/1. Event trace classified; no generic revert accepted as an expected mismatch. |
| V-B credit additions 1–3 |Receipts/other lanes/solvency, quote-as-currency1 and excluded inflow controls passed. |
| V-B CreditProbe + DonationProbe |Nonzero full-depth execution and exact refusal reasons demonstrated; no standalone I-3 red is claimed. |
| V-B K9 + locker/hook/executor mutations | Fresh 46/46 mutants killed (34 executor, 3 hook, 9 locker), with named test killers for every mutant and zero survivors, timeouts, equivalents or stillborn. K9 is killed. |
| V-B gas/size/build |Fresh gas and size recorded above; repaired 17-contract build-environment replay and two Portal launch-gas selectors passed. |
| C1 F1 |Correct red `75feed18` executed; ia-base was the wrong population because it had no inflow ledger. |
| C1 F2/F3 |No standalone I-3 red; inflow-control test has no pre-ledger baseline. Accepted I-12+K9 evidence rule retained. |
| C1 F4 |A7/A9 are residual/control tests, not incorrectly labeled bug-flips. |
| C1 F5 |Earlier quote-orientation discrepancy retained in historical provenance; current both-orientation credit controls passed. |
| C1 F6/F6b |Exact signature selectors and zero-test rejection verified; actual missing artifact dependency repaired. |
| C1 F7 |Historical payout red only showed absent three-argument ABI; not a new behavioural-red claim. Current mismatch and unchanged-leg/no-attacker-pay assertions passed. |
| C1 F8 |Historical real-pool baseline 909,303 versus 9,959 control retained; estimated 905,787 is not substituted. Fresh fixed fork selector passed. |
| C1 F9 |Fresh Python suite is 36 unique tests, not 35. |

## Limits, acceptances, and remaining gates

- No production-vault code or complete vault integration is certified. V-A-06 closure does not close IA3-008.
- No hosted GitHub three-path exercise, first-PR workflow execution, or required-check configuration is certified. Local branching logic is separately proven.
- Paid independent RPC rerun remains Potato's follow-up under handoff §4; public RPC was used. The initial scratch basket test hit HTTP429; a focused retry reached the expected dividend assertion and the unchanged isolated test passed1/1. GitHub-hosted fork jobs currently fail because `ARC_RPC_URL` is absent from Actions secrets.
- CreditProbe has no standalone I-3 red; the handoff explicitly accepts I-12 and K9. Fresh K9 mutation proof passed.
- The required 46-mutant subset is fresh C2 work: 46/46 KILLED, each with named test killers, zero timeout or infrastructure-only outcomes. Historical 245-mutant results are not presented as freshly rerun.
- Accepted boundaries include unmarked/non-markable lenders, uncapped distinct-holder inflow growth, inert zero snipe entries, fork-PR skip, fork-only Zap killers, and the gas target/hard-limit distinction. v2.25 §15 records the parent-reviewed acceptances; no new product parameter was chosen here.
- No release deployment rehearsal, authority transition, Safe approval, signing, broadcast, push or PR was performed by C2. Stale prediction artifacts must be regenerated in the authorized release workflow.

## Remaining C2 actions before final verdict

The 46-mutation campaign, repaired 17-contract script, exact registry selector and paired basket counterfactual/control are complete. The final evidence manifest records the current source and artifacts. G-IA remains undeclared pending final independent review; GitHub-hosted fork jobs need `ARC_RPC_URL`. Real-vault and external audits remain separate release gates.

## <a id="ia-v-c3-g-ia-evaluation"></a>IA-V-C3 — the HTTP 429 re-run and the G-IA evaluation (2026-10-06)

Branch `codex/argus-portal9-integration`. Contract evidence heads `3cdb0a88` (`make ci`, `make ci-fork`, invariants) and
`e3e38374` (mutation): `a351c1a5` plus CI-workflow and audit-doc commits; no contract, script, `foundry.toml` or `lib/` change. Measured: `git diff 3dab81ac HEAD -- contracts-portal9/{src,script,
foundry.toml,lib}` is empty; since C2's `727c6f9c` one test file changed (`test/ia/IA3DeployChecks.t.sol`, 2 lines, in
`9339cd15`); C2's `727c6f9c` and IA-M2's mutation commit `04a7c19e` are ancestors of HEAD, with `src/` and `test/fullline/`
unchanged since both. RPC: the free public `https://arc.drpc.org` (named in `contracts-portal9/foundry.toml`; answered
`eth_chainId` 0x13b2 = 5042), read-only, each suite's pinned block, one fork thread, one Forge campaign at a time. M's
instruction for this run (public endpoint; M does not manage RPCs) supersedes the earlier "IA-V uses a keyed RPC" (IA-R1
Q9). Retries: only on a test whose failure text is an HTTP 429 or a connection reset, that test alone, 30 s × 2ⁿ backoff,
at most 4; never on an assertion. Raw logs (including `make ci` and the mutation run), the retry wrapper and a SHA-256
manifest: `outputs/portal9-audit-log/ia_v_c3_20261006/` in the shared workspace.

**What "0 transport errors" does and does not show.** Foundry keeps fork state per chain and block in
`~/.foundry/cache/rpc/5042/<block>`; that cache already held the pinned blocks from earlier runs (some through
thirdweb). `make ci-fork` took 28.47 s for 146 tests (IA-M2: 705 s), so most storage reads were cache hits, not
requests to `arc.drpc.org`. The results are valid because the blocks are pinned and immutable, but this run is not
evidence about the public endpoint's rate limits, and the 429 could not recur on a cache hit.

**The suite that hit 429.** C2's initial isolation counterfactual ran 7 files in a scratch copy with the sole
`default.isolate = true` line removed from each; the 429 was in `test/fullline/fork/ArgusV6FullLineFork.t.sol`
(`test_fork_fullLine_e2e_basket`, `failed to get storage … HTTP error 429`, thirdweb). C3 rebuilt the scratch copy from
HEAD and removed the same line: the file hashes `f58ea494…` before and `f55b5f8a…` after, exactly C2's recorded
`old_sha256` / `new_sha256`, so the suite is byte-identical. Command: `forge test --match-path
test/fullline/fork/ArgusV6FullLineFork.t.sol --threads 1 -vv`.

| Test (scratch, isolation removed) | C3 result | Gas | C2 |
|---|---|---:|---|
| `test_fork_fullLine_e2e_basket` | expected mismatch `dividends accrued to the holder: 0 <= 0` | 106,352,137 | initial: HTTP 429; focused retry: same assertion, 106,352,137 |
| `test_fork_fullLine_e2e_eurc` | expected mismatch, same assertion | 102,964,075 | same, 102,964,075 |
| `test_fork_fullLine_e2e_usdc` | expected mismatch, same assertion | 88,243,525 | same, 88,243,525 |
| `test_fork_fullLine_gas_worstCase` | pass | — | pass |

**0 transport errors, 0 retries.** The whole suite in one run now gives C2's cumulative classification for it (1 pass, 3
expected semantic mismatches, 0 infrastructure cases). The unchanged, isolated suite is the control: in C3's `make ci-fork`
all four pass, basket at 139,726,509 gas (C2's control: 139,726,509). With the other six files' C2 results unchanged
(non-fork, no RPC), the 70-test counterfactual stands at 57 pass, 13 expected mismatches, **0 unresolved RPC cases**.

**Fresh runs on this branch.**

| Run | Result |
|---|---|
| `env -u ARC_RPC_URL make ci` | exit 0; **559 passed, 0 failed, 0 skipped, 61 suites**; size gate OK; reqs 107/107 MUST on-chain cited; `audit-index --strict` 353 rows / 49 files, 353 resolved, 0 misses; pytests 38 + 33; 187.75 s |
| `ARC_RPC_URL=https://arc.drpc.org make ci-fork FORK_THREADS=1` | exit 0; **146 passed, 0 failed, 0 skipped, 23 suites** (population: 146 `function test*` in the 24 `test/*/fork/*.sol` files; `test/deploy/fork/SafeV141.sol` has none); 0 transport retries; includes `test_IA3_001_fork_donationFreezesLiquidityLane` and `test_IAVA_fork_markedV3PoolFlashCapturesNothing` |
| `FOUNDRY_PROFILE=ci make fullline-invariants TEST_ARGS='--threads 4 -vv'` at `3cdb0a88` | exit 0; **18 / 18**, each 512 runs, 256,000 calls, **0 reverts**; 1,532.64 s wall, 5,835.89 s CPU |

### G-IA criteria, one by one

Sources: build plan §4 (v1.7: "no open Critical/High, every Medium fixed or accepted by M in §15, all PoCs flipped to
green regression tests, `make ci` / `make ci-fork` / invariants / mutation green"); spec v2.24 §0.16, carried in v2.25
("G-IA passes when IA-V reports no open Critical, High or Medium"; IA-V runs `make ci`, `make ci-fork`, the full-line
invariants at 512 × 500, `make mutate` on the changed contracts, and the donation and flash attacks on the Arc fork).

| # | Criterion | Evidence | Met |
|---|---|---|---|
| 1 | No open Critical or High | 4 rows: IA1-001 = IA3-001 (Critical), IA2-003, IA2-004, V-A-01 (High), each "Verified fix" above, with green real-line unit and fork regressions; master table updated to Fixed | yes |
| 2 | Every Medium fixed or accepted by M in §15 | 5 Mediums: IA2-001, IA2-002, IA3-005, V-A-02, IA-F3-Q1, each "Verified fix" above; none relies on an acceptance | yes |
| 3 | Every PoC flipped to a green regression test | `AUDIT_TEST_INDEX.md`'s Kind column names a PoC in 18 rows: 16 PoCs (11 flipped, 5 regression PoCs) and 2 pins that cite one. All 18 report `[PASS]` in this run's `make ci` or `make ci-fork` logs (matched by function name), and all are in C2's 115/115 exact-command replay | yes |
| 4 | `make ci` green | row 1 of the table above | yes |
| 5 | `make ci-fork` green | row 2 above; 0 retries | yes |
| 6 | Full-line invariants green at 512 × 500 | row 3 above (18/18, 0 reverts); C2's 18/18 at `727c6f9c` agrees | yes |
| 7 | Mutation green on the changed contracts | **Fresh in C3:** `make mutate JOBS=2` from `e3e38374` (sources identical to HEAD), all 14 lists: **245 generated, 236 killed, 0 survived, 9 equivalent, 0 stillborn, 0 timeout**, 10,846.64 s; the same nine equivalents as IA-M2; 0 `HTTP error 429` / `Too Many Requests` / `connection reset` lines in any list log. `docs/portal9/audit/mutation/SUMMARY.md` regenerated, its seed- and fork-dependent section carried forward. Agrees with C2's fresh 46/46 subset and IA-M2's 245 at `04a7c19e` | yes |
| 8 | Donation and flash attacks replayed on the Arc fork | the two fork selectors named in row 2, passing at the pinned block | yes |
| 9 | C2's own open items: the basket HTTP 429; the final independent review | 429: resolved above. Review: round 1 (independent subagent, read-only, diff `a351c1a5..e3e38374` and the raw evidence) found 0 Critical/High, 5 Medium, 6 Low; every Medium was fixed or closed with evidence (mutation re-run above; this row held pending; evidence set completed; memory claims restated; cache saved straight after the build). Round 2 (a fresh independent subagent over `e3e38374..be7e7fe6`) confirmed all eleven fixed, re-derived every number, and found **nothing above Low** (6 Low, 2 Info, logged below) | yes |

**Verdict: G-IA is DECLARED. All nine criteria are met by evidence on this branch.** Recorded limits, none of them a
G-IA criterion as written:

- **For M: IA3-005's two flipped PoCs have no measured pre-fix red.** M's AL-1 Q5 answer asked IA-V-C to measure the
  pre-fix failure of every flipped PoC; 14 of the 16 PoC rows have one. For these two the evidence is that the unflipped
  PoCs (`…AcceptsANonSafe`, `…AcceptsASafeWithAModuleAndThresholdOne`) passed on `portal9/ia-3`; the flipped assertions
  were not run there. `portal9/ia-base` has no `test/ia/` and different deploy-script APIs, so a measurement needs a port.
  V-A-02's impostor case has a measured red (`7d270cda`). **Question for M:** accept this in writing, or require the port
  before G-IA counts for Potato's review.
- **IA3-008** (Low on its stated basis) stays carried to the real-vault delta review; V-A-05, V-A-08 and N7 are accepted
  behaviour in v2.25 §15 (M's sign-off of those lines is not recorded in the audit log); N4 is a measurement within the
  hard limits.
- **IA3-004** is Fixed on one of its three paths hosted (same-repository PR, secret empty: fails, as designed). The
  secret-set and fork-PR paths have run only locally.
- **GitHub CI is not part of this verdict.** At the time of this run no portal9 `gate` or `invariants` job has ever completed
  on GitHub (7 runs, 10 jobs, every one killed in the cold compile); the `fork` jobs fail without the `ARC_RPC_URL`
  secret. The workflow change is separate; its result is reported in the PR, not here.
- G-IA unblocks nothing on its own beyond the internal-audit gate: Potato's review, the real-vault delta review, the
  external audit (G4) and live acceptance remain.

### Review round 2: Lows logged, not fixed (the two-round rule)

1. `mutation/SUMMARY.md` tool note: `results.json` names 6 killers for A5 (4 invariants, 2 `testFuzz_HOOK11_*`), not 3
   (3 is the per-mutant log line); the cause is deliberate truncation in `tools/mutate/mutate.py` (`killers[:6]`,
   `killers[:3]` over a sorted list), not a parser miss; `fuzzOnly` is computed on the full set and is reliable; "as
   IA-M2 recorded" has no source. A5's raw log: 39 passed, 27 failed.
2. The "≤ 3.35 GB" sample peak (workflow header, `portal9-ci.sh`, change-log entry) reads `ps` RSS KiB as 1,000 bytes:
   the highest sample, 3,345,168 KiB, is **3,425,452,032 bytes**. The conclusion is unchanged.
3. Mutation provenance: the run started at `e3e38374`; 12 of the 14 list logs record `a3a426a4` (the `.github/`-only
   commit made during the run; contract sources identical). Index §8 wrongly puts `make mutate` "at `3cdb0a88`".
4. The carried-forward SUMMARY section dropped IA-M2's `--fuzz-seed <seed>` reproduction hint and the IA-R2b Q3
   traceability sentence (the killer names are present).
5. `RUN_HEADS.txt` omits the invariants and mutation runs (their heads are in `invariants.start` / `mutate.start`);
   `make ci`'s `audit-index` ran over an uncommitted index, re-confirmed 353/353 at committed `be7e7fe6`.
6. The cache key's `v1.7.1` is a literal, not tied to the toolchain `version:` input; a bump must change both.
7. (Info) A new PR's first run is always cold (caches are scoped to the PR merge ref); the warm cache helps re-runs.
8. (Info) The save step runs before the tests; `actions/cache/save` v4 treats reserve/upload failures as warnings.
