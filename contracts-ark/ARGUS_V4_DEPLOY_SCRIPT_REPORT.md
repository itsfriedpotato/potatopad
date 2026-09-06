# The v4 deployment path: what was built, what was measured, and what is still unmeasured

## 🔴 THE ONE LINE

**The gap is closed by code.** `script/DeployArgusV4.s.sol` deploys the five v4
contracts and asserts all seven of `ARGUS_V4_LAUNCH_TOKEN_DEPLOY_GAP.md` §4's
preflight items before anything is broadcast; `test/fork/DeployArgusV4Script.t.sol`
runs that script against live Arc state, performs the §4 item 8 rehearsal launch,
and carries **twenty postflight negative controls** covering every silent shape of
all four permanent immutables, each defeated with a real live contract rather
than an invented one; and **28 of the script's 31 assertions have been shown to
fire** by a mutation that deletes or weakens each one — 30 cases, 30 behaving as
required. `DEPLOY_V4.md` is the runbook, including the §4 item 9 record step and
— per the addendum — what the client's front end must do before the first launch.

> 🔴 **CORRECTED BY REMEDIATION, AND THE ORIGINAL WORDING IS KEPT VISIBLE.** This
> sentence read *"**every** assertion in the script has been shown to fire … 19
> cases"*. **It was false as written, and the body of this report did not carry
> the condition that would have made it true:** §3.1's table scopes itself to
> gap-doc §4 items 1–9, but the headline said *every assertion*. Measured by an
> independent audit and reproduced here before anything was changed — the script
> holds **31** `require` statements, the 19 cases covered **18**, and deleting
> each of the other 13 one at a time turned **nothing** red. Adding the one this
> report already disclosed, the true count of assertions with no firing case was
> **14, not the 1 named**.
>
> **Eleven of those fourteen now have a firing case**, each built from real,
> correctly compiled contracts (`test_B11`–`test_B12`, `test_C11`–`test_C20`;
> prover cases `N1`–`N11`). **The remaining three cannot have one, and are named
> rather than rounded off:** two collision checks are unreachable — no set exists
> that reaches them, which `test_C21` and `test_C22` measure rather than assert —
> and §4 item 6's behavioural probe is strictly redundant while the `extcodehash`
> identity check beside it stands (`test_C23`). **An assertion that cannot be
> shown to fire is not evidence, and this report no longer implies otherwise.**
> Full disposition: `ARGUS_V4_DEPLOY_SCRIPT_REMEDIATION.md`.

**Nothing was deployed. Nothing was broadcast. No contract was changed.**

**Suite:** unit 548 → **548**, fork 380 → **426**, 0 failing throughout. The 46
new tests are all in the one new fork file — 31 at first delivery, **15 added by
the remediation pass** to close the gap above.

**And the load-bearing question was answered by measurement, not by plausibility.**
The two PoolManager-shaped contracts on Arc turned out to be the **same compiled
contract deployed twice**, differing in exactly twenty bytes — each carrying its
own address. Six independent signals agree on which one is the venue, and none of
them disagrees. §1.

---

## 1. 🔴 The PoolManager question, resolved

### 1.1 What was asked

Two contracts on Arc 5042 carry the Uniswap v4 PoolManager's exact 24,009-byte
runtime with different bytecode hashes. Every ERC-6909 census in this engagement
hardcoded the first and could not have seen the second. Choosing wrong is silent
failure #2: the launch is clean, the real venue ends up an ordinary shareholder
in the reward denominator, and the token pays out wrong forever.

```
0x8366a39cc670b4001a1121b8f6a443a643e40951   24,009 B   keccak 0xbd3881180b547f5f…
0x5c72fbe6dbbbc4fd8f98d754db8720feb7a83fa8   24,009 B   keccak 0x6af3562934e317d2…
```

All measurements below are live against `https://rpc.arc-scan.org`, chain id
**5042** confirmed by `eth_chainId`, on **2026-09-06** at head block
**19,470,684** (head moved during the run; the sweep in §1.4 ran to 19,469,920).

### 1.2 🔴 The finding that reframes the question: they are the SAME CONTRACT

The census called them "SAME SIZE, DIFFERENT BYTECODE" and treated the difference
as evidence of a fork. It is not. Both runtimes were fetched with `eth_getCode`
and compared byte by byte:

```
len 24009 24009
differing bytes: 20
runs: 1
  0x3532..0x3545 (20B)  A=8366a39cc670b4001a1121b8f6a443a643e40951
                        B=5c72fbe6dbbbc4fd8f98d754db8720feb7a83fa8
```

**They differ in exactly twenty bytes, at one offset, and those twenty bytes are
each contract's own address.** That is the signature of an immutable initialised
to `address(this)` — in Uniswap v4's `PoolManager` that is `NoDelegateCall`,
which stores `address(this)` in its constructor and compares against it on every
guarded entry point. Consistent with the runtime carrying exactly one such
20-byte slot, and with `DelegateCallNotAllowed()` = `0x0d89438e` being present in
both (negative control in the same run: `thisFunctionCannotExist(uint256)` =
`0x3b6f2457` is absent from both).

The creation transactions settle it beyond the runtime. Both initcodes were
fetched and compared:

```
canonical PM deploy tx : 0x2a3f2686d0dfc0e8bea88ec2dd006d0cb788410a5d24a946c8d638a32868341e
  from                 : 0x9701fb0ade1e269c8f64ec0c7b3cfadb31a13a52
  to                   : 0x4e59b44847b379578588920ca78fbf26c0b4956c   <- the deterministic CREATE2 deployer
  salt                 : 0x0000…0000
  initcode len         : 24226 bytes

second PM  deploy tx   : 0x6ba5918bc635da288b0b91b4ba4eb44c614f1fcb30a890bd7d8a91f3c63f44fa
  from                 : 0x697fc17642bd9030eb5ce19636b6d75ecb7720b6
  to                   : null                                          <- a plain EOA CREATE
  initcode len         : 24226 bytes

IDENTICAL INITCODE: false
  differing bytes in common prefix: 20
   0x5e8e..0x5ea1  A=9701fb0ade1e269c8f64ec0c7b3cfadb31a13a52
                   B=697fc17642bd9030eb5ce19636b6d75ecb7720b6
```

**The two initcodes are byte-identical except for the 20-byte `initialOwner`
constructor argument, and each deployer passed its own address.** Same compiler,
same source, same optimizer settings, same metadata. Neither is a fork, neither
is an impostor, and **bytecode alone cannot discriminate between them** — which
is exactly why this had to be answered another way.

The canonical address was then reproduced locally from its own initcode, which
is a check that needs no external authority at all:

```
keccak(initcode) 0x1debe8d2bf707a0cea57ce3cdf7b399d61515897a5698b37050d2d5df0a95b2c
CREATE2(deployer 0x4e59b448…, salt 0, that hash) => 0x8366a39CC670B4001A1121B8F6A443A643e40951   ✅
```

`0x5c72fbe6…` reproduces the same way from `CREATE(0x697fc176…, nonce 51)` — it
is an ordinary contract creation from an ordinary account.

### 1.3 The six signals, and none disagrees

| # | signal | canonical `0x8366a39c…` | second `0x5c72fbe6…` |
|---|---|---|---|
| 1 | **`StateView.poolManager()`** — the Portal's own constructor cross-check (`ArgusV4Portal.sol:511`) | **names it** | not named |
| 2 | **`PositionManager.poolManager()`** — a separate contract, separately deployed; also the contract that will hold every launch's LP position | **names it** | not named |
| 3 | **`UniversalRouter.poolManager()`** — a third independent contract | **names it** | not named |
| 4 | **provenance** | CREATE2 salt 0 through the deterministic deployer, block **1,948,056**, 2026-05-27, in a coordinated trio with the PositionManager (1,948,068) and StateView (1,948,075) — three blocks, one transaction each, nineteen blocks and ten seconds apart | plain EOA `CREATE`, block **12,936,873**, 2026-07-30 — two months later, in an ordinary busy block |
| 5 | **inventory** (`0x3600.balanceOf`) | **22,463,538,640** = **$22,463.54** | **832** = **$0.000832** |
| 6 | **owner / use** | `owner()` = `0x33F26c5d69E2c40956f22c6195B6A499cF4151E8`; 280 `Initialize`, 575 ERC-6909 `Transfer` over its life | `owner()` = `address(0)` (renounced or deployed ownerless); **1** `Initialize`, **22** `Transfer`, ever |

**A seventh, external and non-circular:** Uniswap's own repository,
`Uniswap/UniswapX` → `playbook/chains/arc.md`, names chain 5042's v4 PoolManager
as `0x8366a39cc670b4001a1121b8f6a443a643e40951` **and** names the PoolManager
owner as `0x33f26c5d69e2c40956f22c6195b6a499cf4151e8` — which matches signal 6,
a value read on chain before the document was fetched. *(Uniswap's public
deployments page does not list Arc at all; checked, and it says so.)*

### 1.4 What each of the two contracts IS

**`0x8366a39cc670b4001a1121b8f6a443a643e40951` — the Uniswap v4 PoolManager on
Arc.** Deployed at chain bring-up through the deterministic CREATE2 deployer
alongside the PositionManager and StateView, owned, in production use, holding
$22k of quote inventory, and named by every other contract in the v4 stack.

**`0x5c72fbe6dbbbc4fd8f98d754db8720feb7a83fa8` — a second, independent deployment
of the identical PoolManager source by an unrelated account, used once and
abandoned.** A log sweep over its entire life —
blocks 12,936,873 to 19,469,920, **654 `eth_getLogs` calls at the RPC's 10,000-block
range cap, no gaps, no address filter beyond the subject** — returns **33 logs in
total**, of which the two bearing on the venue question are:

```
  v4 Initialize      : 1
  ERC-6909 Transfer  : 22
  Initialize blk 12936990  poolId 0x70e28c7d…3ed7
    currency0 0x3600000000000000000000000000000000000000
    currency1 0x373a3d343329703a9a6cef257fc663484499a370
    fee 0   spacing 60   hooks 0xf04201870b3d2cc75dbbf3286fb2506ae2f02a88
  6909 activity window : blocks 12,936,990 .. 12,951,056   (~2 hours, then nothing for 6.5M blocks)
  distinct txs         : 11, from 2 EOAs (one of them the deployer)
                         (11 across Initialize+Transfer; 13 across all 33 logs)
```

> **The enumeration above is a SELECTION, not the whole sweep, and the original
> wording ("a complete log sweep … returns:") read as exhaustive.** The sweep
> returns 33 logs; the block above accounts for 23 of them. The other ten are
> **8 `Swap`** and **2 `OwnershipTransferred`**. An independent audit re-swept
> the same range at a different chunk size — so the chunk seams fall in
> different places, which a re-run at the same size would not test — and
> confirmed the totals and the zero gaps.
>
> **Neither omission weakens the conclusion and one strengthens it.**
> `OwnershipTransferred` shows `0x0 → 0x697fc176…` at block 12,936,873 and
> `0x697fc176… → 0x0` at block 12,937,536 — renunciation **663 blocks (~11
> minutes) after deployment**, which is positive on-chain evidence for a claim
> this report had inferred only from `owner() == 0`. And **8 `Swap`s with 0
> `ModifyLiquidity`** is a pool that was traded without liquidity ever being
> added through the standard path — the signature of a custom-curve or no-op
> hook, i.e. exactly the "somebody's hook experiment" reading given below.
>
> 🔴 **`ModifyLiquidity` is the cleanest structural discriminator between the two
> venues and this report did not name it:** the canonical venue has **440**, this
> one has **0**. Liquidity has been provided on the venue hundreds of times and
> never once here.

**Its one pool is HOOKED, at fee 0 and tick spacing 60.** `ArgusV4Portal`
hardcodes `POOL_FEE = 10000`, `TICK_SPACING = 200` and `HOOKS = address(0)`, and
re-checks the zero hook per launch — so this pad could not have used that pool
even if it wanted to. The shape reads as somebody's hook experiment: deploy a
private PoolManager, initialise one hooked pool, run a couple of hours of tests,
renounce ownership, walk away.

**The signals do not disagree, so there was nothing to stop on.** Had signal 1
and signal 2 pointed at different addresses, this section would say so and the
script would not exist.

### 1.5 How the answer is enforced rather than trusted

The address is a **constant** in `script/DeployArgusV4.s.sol`, not an environment
variable, for the same reason `DeployArgusInfra` hardcodes the v3 factory: there
is no correct value to choose, only a correct value to copy — and here a pasted
address is a live way to be wrong. The same constant is passed to **both** the
token implementation and the Portal, so §4 item 4 is true by construction. On top
of that, the preflight independently asks the StateView **and** the
PositionManager which PoolManager they answer to and refuses to continue unless
both agree (signals 1 and 2, re-derived at deploy time rather than inherited from
this document).

`test_A1_theV4StackIsWhatItClaimsToBe` writes the resolution down as a test: the
second venue is asserted to exist with 24,009 bytes, to be a different address,
and **not** to be the one the StateView names. If any of that stops being true,
that test is where it surfaces.

---

## 2. What was built

| file | lines | what it is |
|---|---|---|
| `script/DeployArgusV4.s.sol` | 673 | the five deploys, the preflight (§4 items 1–3) and the postflight (§4 items 4–7), plus a report that reads all eleven immutables back off the deployed contracts |
| `test/fork/DeployArgusV4Script.t.sol` | ~1,300 | **46** tests in 5 contracts against a fork of Arc at block 19,370,000 (31 at first delivery, 15 added by remediation) |
| `tools/deploy-v4/prove-deploy-assertions.mjs` | ~470 | **30** mutation cases; **28 of the script's 31 assertions** shown to fire. Carries `--self-test`, which makes its own message check unsatisfiable and requires every case that names a test (29 of 30) to be rejected |
| `DEPLOY_V4.md` | — | the runbook, written for someone who has read none of the audit documents |
| `DEPLOYED.md` | +68 | an **"Argus v4 — NOT DEPLOYED"** section: the §4 item 9 record shape, pre-filled with blanks |
| `.env.example` | +35 | the two environment variables, and why they share no name with the v3 scripts |

### 2.1 The two design decisions worth arguing with

**(a) What the assertions actually guarantee — stated precisely, because the
brief's phrasing and `forge script`'s behaviour are not the same thing.**

The gap doc asks for a preflight "run inside the deploying transaction so a wrong
wiring cannot be broadcast." `forge script` does not give per-transaction
atomicity: five `new` expressions are five transactions. What it *does* give is
that forge **simulates the entire script against live forked state and only then
broadcasts**, so an assertion failure aborts the run with **nothing broadcast at
all**. In effect that is stronger than a single-transaction guard for this
purpose — it refuses before spending anything, rather than reverting after — but
it is a different mechanism and the script says so rather than claiming
atomicity it does not have.

**The residual is named and the runbook forbids it:** `--skip-simulation` and
`--resume` both route around the gate. `DEPLOY_V4.md` §5 says not to use either
and says why, and §5's recovery advice for a part-broadcast run is "start again",
never `--resume`.

The one cross-check that *is* enforced on chain inside a single transaction is
the Portal's own constructor: `stateView_.poolManager() != address(poolManager_)`
⇒ `InvalidConfig()`.

A deployer *contract* whose constructor did all five `new`s would have given
literal atomicity. It was considered and rejected: it changes every deployed
address's provenance from EOA-`CREATE` to inner-`CREATE`, complicates
verification and the `DEPLOYED.md` record, and diverges from the v3 template the
client's other deploy already follows — for a guarantee that the simulation gate
already delivers against every failure mode this set can produce.

**(b) `ArgusUnits.USDC` was NOT hardcoded into the launch token, and that
decision was not revisited.** The gap doc rejected it: it would import the
address binding the tracker's P-2 deliberately refuses and cost the
decimals-agnosticism measured to hold at 0, 2, 6, 8 and 18 decimals. So the token
still takes the quote asset as a constructor argument, and **the script is what
makes the two agree** — which is precisely why §4 item 5 is an assertion here
rather than a `require` in the token. No contract was changed.

---

## 3. Every assertion, and the mutation that proves it fires

`node tools/deploy-v4/prove-deploy-assertions.mjs` (needs `ARC_RPC_URL`). Each
case deletes or weakens **exactly one** assertion in the deploy script, runs the
fork suite, and requires that the named tests go **red**, that they go red **on
their own property** (the FAIL *reason* is read, not just the test name), and
that the tests which must not move stay **green** in the same run. The script is
verified byte-identical after every case.

**`--self-test` makes that message check unsatisfiable and requires every case
that names a test to be rejected** — 29 of 29, measured; the thirtieth (Q6)
names none and is correctly unaffected. It is there because the check it replaced
could not fail: `mustSay` used the same predicate as `mustFail` and ignored the
reason entirely, so the property the header advertised was not implemented. The
property held anyway, enforced by the tests' exact-message `vm.expectRevert`; the
instrument's account of itself was what was wrong.

```
THE ASSERTIONS IN script/DeployArgusV4.s.sol THAT CAN BE SHOWN TO FIRE

  PASS  P1   §4 item 1 - the chain-id assertion deleted
  PASS  P2   §4 item 2 - the PoolManager code check deleted
  PASS  P3   §4 item 2 - the StateView code check deleted
  PASS  P4   🔴 §4 item 3 - the StateView cross-link deleted
  PASS  P5   the PositionManager cross-link deleted
  PASS  P6   the zero-treasury refusal deleted
  PASS  P7   the deployer-funding floor deleted
  PASS  P8   the bps bound deleted - which is also the uint16 TRUNCATION guard
  PASS  Q1   🔴 §4 item 4 DELETED - 'the single highest-value assertion in the list'
  PASS  Q2   §4 item 5 - the quote-asset identity check deleted
  PASS  Q3   §4 item 5 second half - the DECIMALS check deleted
  PASS  Q4   🔴 §4 item 6, the LENGTH half deleted - the dead-proxy case
  PASS  Q5   🔴 §4 item 6, the IDENTITY half deleted - an impostor with code is admitted
  PASS  Q6   §4 item 6, the behavioural probe deleted
  PASS  Q7   §4 item 7 first half - the launchConfig code check deleted
  PASS  Q8   §4 item 7 second half - the configFor probe deleted
  PASS  Q9   the Portal-to-token binding check deleted
  PASS  Q10  the treasury read-back deleted
  PASS  N1   the PositionManager code check deleted        <- added by remediation
  PASS  N2   the quote-asset code check deleted             <- added by remediation
  PASS  N3   §4 item 4's SECOND half - the token's venue code check
  PASS  N4   the token-to-tracker BINDING check deleted
  PASS  N5   the token-to-registry BINDING check deleted
  PASS  N6   the Portal-to-locker binding check deleted
  PASS  N7   🔴 the lockerTreasuryBps read-back deleted - the ONLY permanent value
             on the set for which ZERO IS LEGAL, and it had no case in EITHER
             instrument (the runbook's eye-check omitted it too)
  PASS  N8   the pinned-StateView check deleted
  PASS  N9   the pinned-PositionManager check deleted
  PASS  N10  the token/locker collision check deleted
  PASS  N11  the tracker/locker collision check deleted
  PASS  W1   🔴 THE GAP DOC'S CLAIM, AS A MUTANT: item 6's identity check
             REPLACED by 'a length check alone'

  script/DeployArgusV4.s.sol verified byte-identical after every case
  30/30 cases behaved as required
  28 DISTINCT assertion messages shown to fire, of 31 require statements
  the remainder: 2 unreachable (test_C21, test_C22) + 1 redundant probe (Q6, test_C23)
```

**The three not covered, stated rather than absorbed into a total:**

| assertion | why it has no firing case | measured by |
|---|---|---|
| `d.trackerImpl != d.tokenImpl` | reaching it needs the token implementation to **be** the tracker implementation — the `extcodehash` check pins `trackerImpl` to a byte-identical `ArgusV4RewardTracker`, and that contract exposes no `poolManager()`, so item 4's read reverts ~100 lines earlier | `test_C21` |
| `address(d.launchConfig) != d.trackerImpl` | same pin, and the tracker exposes no `configFor(address)`, so item 7's probe refuses first — on a **named** message | `test_C22` |
| §4 item 6's `_answersWith32Bytes` probe | the identity check admits exactly one runtime, and that runtime answers. While (a) stands, (b) is unreachable **by construction** — which is not a reason to delete it: W1 measures that weakening (a) to a bare length check leaves (b) as the only thing still refusing a dead tracker | `test_C23`, W1 |

### 3.1 §4 item by item

| §4 item | assertion, as it appears in the script | proven by |
|---|---|---|
| 1 | `block.chainid == 5042` | P1 → `test_B2` |
| 2 | code at PoolManager / PositionManager / StateView / quote asset | P2 → `test_B3`, P3 → `test_B4`, **N1 → `test_B11`**, **N2 → `test_B12`** |
| 3 | `stateView.poolManager() == POOL_MANAGER` (+ the PositionManager, added) | P4 → `test_B5`, P5 → `test_B6` |
| **4** | **`token.poolManager() == portal.poolManager()`** and `token.poolManager()` has code | **Q1 → `test_C1` and `test_C2`**, **N3 → `test_C11`** |
| 5 | `token.quoteAsset() == 0x3600…0000` **and** `decimals() == 6` | Q2 → `test_C3`, Q3 → `test_C4` |
| 6 | `trackerImpl.code.length > 0` **and** `extcodehash == keccak(locally compiled runtime)` **and** a 32-byte-returndata probe **and** the token is bound to it | Q4 → `test_C5`, Q5/W1 → `test_C6`, **N4 → `test_C12`**; the probe: **unreachable while the identity check stands, `test_C23`** |
| 7 | `launchConfig.code.length > 0` **and** `configFor()` answers 64 bytes **and** the token is bound to it | Q7 → `test_C7`, Q8 → `test_C8`, **N5 → `test_C13`** |
| 8 | the rehearsal launch | §4 of this report |
| 9 | the record step | `DEPLOY_V4.md` §6 + the `DEPLOYED.md` skeleton |

**The script asserts more than §4 asks for, and that remainder is where the
coverage gap was.** §4 has nine items. Six of the Portal's seven constructor
arguments (the seventh, `poolManager`, is item 4) and the four
implementation-collision checks are outside them — **ten assertions, of which
only two had a firing case before the remediation pass.** Six were given one;
the last two cannot have one:

| beyond §4 | proven by |
|---|---|
| `portal.tokenImpl()` is the token this run deployed | Q9 → `test_C9` |
| `portal.treasury()` is `ARGUS_V4_TREASURY` | Q10 → `test_C10` |
| `portal.feeLockerImpl()` is the locker this run deployed | **N6 → `test_C14`** |
| 🔴 `portal.lockerTreasuryBps()` is the configured split | **N7 → `test_C15`, `test_C16`** |
| `portal.stateView()` is the pinned StateView | **N8 → `test_C17`** |
| `portal.positionManager()` is the pinned PositionManager | **N9 → `test_C18`** |
| token ≠ locker implementation | **N10 → `test_C19`** |
| tracker ≠ locker implementation | **N11 → `test_C20`** |
| tracker ≠ token implementation | **unreachable — `test_C21`** |
| launch config ≠ tracker | **unreachable — `test_C22`** |

🔴 **`lockerTreasuryBps` is the row that mattered.** It is the only permanent
value on the deployed set that a human chooses and for which **zero is legal** —
every address immutable on both contracts is refused at zero by its own
constructor, and this one cannot be, because `0` is a valid split. It had no
firing case *and* `DEPLOY_V4.md` §6's eye-check omitted it, so **two independent
instruments missed the same permanent value.** Both halves are now closed; see
`ARGUS_V4_DEPLOY_SCRIPT_REMEDIATION.md` for the survey that asked whether any
other value has that shape.

### 3.2 🔴 W1 — the gap doc's claim about item 6, measured rather than quoted

The gap doc says a `code.length > 0` check "is weaker than it looks, because the
dead-proxy failure is a length-0 target but an impostor WITH code passes a length
check." **W1 is that sentence as a mutant.** It replaces the `extcodehash`
identity check with a bare length check and shows the asymmetry directly:

- `test_C5` (codeless tracker — the dead proxy) **stays green.** The weak check
  still catches it.
- `test_C6` (a real contract with code, a matching `initialize` selector, and a
  `payoutAsset()` that answers 32 bytes) **goes red.** The impostor walks
  straight through.

`test_C6` asserts both weaker checks passing on the impostor **in the same run**,
so the claim is not left as a comment.

**Which check was chosen, and why: both.** The `extcodehash` comparison against
`type(ArgusV4RewardTracker).runtimeCode` is the identity half and is the one that
actually refuses an impostor. The raw-staticcall returndata-length probe is the
behavioural half; it is run against the implementation rather than a clone
because a clone would have to be deployed on chain to answer a question the
implementation answers for free, and because the postflight is `view`.

> ⚠️ **And the probe is REDUNDANT on every defeat this suite can construct — Q6
> is the case that says so.** Deleting it turns nothing red. It is kept for one
> narrow reason and that reason is stated rather than implied: `extcodehash` is
> only legitimate here because the script deploys the tracker itself, in the same
> compilation. If anyone ever changes the script to accept an existing
> `trackerImpl` from the environment, the identity check could refuse a
> *correct* tracker compiled with different metadata settings, and the probe
> would be the check still standing. **Under the current script it is an
> assertion with zero measured firing cases, and it is listed here as one.**
> `type(...).runtimeCode` is also only legal because `ArgusV4RewardTracker` has
> no immutables; if one is ever added, the script stops compiling, which is the
> right way to find out.

### 3.3 Q4's honest reading

Deleting item 6's length check does **not** admit the dead tracker — the
`extcodehash` check catches it too, on a different message. `test_C5` still
refuses; it refuses for a different reason. The prover requires the test to go
red **on its own named message**, which is why Q4 counts as a firing assertion
rather than as dead weight. Two checks, overlapping, and the overlap is measured
rather than assumed.

---

## 4. The fork test, and the three-miswiring demonstration

```
Ran 3 tests for DeployArgusV4ScriptTest            3 passed
Ran 10 tests for DeployArgusV4PreflightTest       10 passed
Ran 10 tests for DeployArgusV4PostflightTest      10 passed
Ran 4 tests for DeployArgusV4RehearsalTest         4 passed
Ran 4 tests for DeployArgusV4FrontEndContractTest  4 passed

Ran 5 test suites: 46 tests passed, 0 failed, 0 skipped (46 total tests)
```

The script's own `_report`, executed by the suite rather than merely compiled,
against Arc at block 19,370,000:

```
=== Argus v4: launchpad infrastructure deployed ===
chain              5042
block              19370000
-- the token implementation's FOUR PERMANENT immutables, read back --
trackerImpl        0xCB6f5076b5bbae81D7643BfBf57897E8E3FB1db9
poolManager        0x8366a39CC670B4001A1121B8F6A443A643e40951
quoteAsset         0x3600000000000000000000000000000000000000
launchConfig       0x4f81992FCe2E1846dD528eC0102e6eE1f61ed3e2
-- the Portal's SEVEN PERMANENT immutables, read back --
poolManager        0x8366a39CC670B4001A1121B8F6A443A643e40951
positionManager    0x6049c9a0e26405C0985f9E3685C87d0aE917f82B
stateView          0xF3334192D15450CdD385c8B70e03f9A6bD9E673b
tokenImpl          0xA11d35fE4b9Ca9979F2FF84283a9Ce190F60Cd00
feeLockerImpl      0x5Fa39CD9DD20a3A77BA0CaD164bD5CF0d7bb3303
treasury           0xf43Bca55E8091977223Fa5b776E23528D205dcA8
lockerTreasuryBps  2750
```

*(Addresses are fork-local. The point of printing them is that they are read back
off the deployed contracts rather than echoed from the script's inputs.)*

### 4.1 §4 item 8's claim, verified rather than trusted

The gap doc claims one assertion — three fields on the wired tracker — catches
**every** silent case in §3 at once. `test_D1` shows the three fields on a
correct deployment:

```
=== REHEARSAL LAUNCH - the three fields of gap doc s4 item 8 ===
  token                               0xae9ab586724246D0AFf7f693531B1ff2cAd5A11E
  tracker                             0x85517ac603Cf5EC118D4A6885dAf5bd7e4663a01
  isExcluded(portal.poolManager())    true
  payoutAsset()                       0x3600000000000000000000000000000000000000
  payoutDecimals()                    6
```

and `test_D2`/`D3`/`D4` construct each miswiring, **launch it**, and show it
being caught:

| miswiring | field 1 `isExcluded` | field 2 `payoutAsset` | field 3 `payoutDecimals` | caught |
|---|---|---|---|---|
| correct | `true` | `0x3600…0000` | `6` | — |
| **wrong venue** (wired to the real `0x5c72fbe6…`) | **`false`** | unchanged | unchanged | ✅ field 1 only |
| **foreign quote asset** (live 18-dp ERC-20) | unchanged | **the foreign address** | **`18`** | ✅ fields 2 and 3 |
| **dead tracker** (codeless `trackerImpl`) | — | **unreadable** | **unreadable** | ✅ fields 2 and 3 |

**The claim holds, and the tests also show why one field is not enough** — each
defeat moves a different subset, and every case asserts that the *other* fields
are unchanged, so each is isolated rather than a general breakage.

For the wrong-venue case, `test_D2` additionally asserts that the tracker excludes
`0x5c72fbe6…` — so the failure is "the wrong venue is excluded instead", not "no
venue is excluded".

### 4.2 🔴 The dead tracker is quieter than the gap doc predicted, and this run found it

`test_D4` went red on its first run, on the assertion that was supposed to be
routine, and the reason is a finding rather than a test bug.

`vm.expectRevert()` armed on `tracker.payoutAsset()` reported *"next call did not
revert as expected"*. **Because the call does not revert.** A clone of a codeless
implementation has 45 bytes of code, so `extcodesize` passes; the `DELEGATECALL`
to a codeless target succeeds returning zero bytes; the call returns cleanly.
What fails is the **ABI decode**, and that runs in the frame of *whoever made the
call*.

Consequences, all asserted in `test_D4` and both directions measured with a
positive control in the same run:

- The raw call **succeeds with zero returndata**.
- A typed read **fails**, but the failure surfaces **in the caller** — so it looks
  like a bug in the front end, the indexer or the keeper, not like a bad token.
- No instrument that watches the callee **for a revert** can see it —
  `vm.expectRevert` cannot, because there is no revert to catch: armed on
  `IAnswersAddress(dead).payoutAsset()` it fails with *"next call did not revert
  as expected"*, which is a test that will not go red for the reason its author
  intended. **An instrument that watches the callee for RETURNDATA sees it
  immediately**, and that is the whole difference.

> ⚠️ **Sharpened after review; the earlier wording dropped its own condition.**
> This bullet read *"No instrument that watches the callee can see it"*, which is
> too strong by exactly the word that matters and is contradicted by the very next
> paragraph — the postflight's returndata-length probe watches the callee and does
> see it. Read literally, the old sentence argued that the probe is pointless,
> which is the opposite of the finding.

This is why `DEPLOY_V4.md` §7c says to treat an **empty answer as a failure,
never as a zero**, and why the postflight's probe checks *returndata length*
rather than only success: success is the one thing a dead clone gives you.

### 4.3 The defeats are real contracts, not fictions

Every negative control is defeated with something an operator could plausibly
produce:

- the wrong venue is **the real `0x5c72fbe6…`**, live on Arc, asserted in
  `test_A1` to have 24,009 bytes at the pin;
- the foreign quote asset is a real 18-decimal ERC-20, chosen at 18 because the
  tracker already refuses >18 and refuses an asset that cannot answer `decimals()`
  at all, so 18 is the shape inside the accepted band;
- the tracker impostor is a real contract with a matching `initialize` selector
  that answers `payoutAsset()` with 32 bytes;
- the mute registry is a real contract with code and no `configFor`.

All construction happens **outside** any armed `vm.expectRevert`. This codebase
has recorded the same trap three times — `expectRevert` catching a contract
creation and reporting a constructor that was never meant to revert — and the
test file says so where it matters.

---

## 5. The addendum: what the client's front end must do

Delivered as `DEPLOY_V4.md` §8, **seven items**, written for a reader who has read
none of the audit documents. The three anchors in the brief were used as starting
points and each was re-derived; two of the three came back materially different
from the anchor.

### 5.1 How the sweep was done, so the aperture is on the record

1. **Enumerated the whole external surface** of all five v4 contracts from their
   **compiled ABIs** rather than by grepping the sources — 22 on the Portal, 20
   on the token, 35 on the tracker, 13 on the locker, 3 on the config, **93 in
   total** (the token's and tracker's counts include inherited ERC-20 surface,
   and the Portal's include public state getters, which is exactly why the ABI is
   the right instrument and a grep for `function.*external` is not: it misses
   both). Each was asked: *must something outside the Portal call or read this,
   and in what order?*
2. **Diffed the v4 Portal's surface against what the site actually calls**, by
   extracting every contract function name appearing in `ark-web/lib`,
   `ark-web/app` and `ark-web/components` and comparing against both Portals'
   compiled ABIs.
3. **Searched for every file naming a live pad address**, over every `.mjs`,
   `.ts`, `.tsx`, `.js`, `.md`, `.sol` and `.json` outside `node_modules` and
   build output — not just the three files the brief named.
4. **Ran the load-bearing claims as tests** rather than writing them down:
   `test_E1`–`test_E4` in the new fork file.

**Found: 7. Reported: 7.** Two were promoted to 🔴 because a correct deployment
plus a front end that ignores them is a pad that does not work as a product.
Nothing was padded — several surfaces were examined and dropped: `predictToken`
and `poolIdFor` are optional conveniences; the launch needs no ERC-20 approval
because `launch()` is not payable and the v4 line has no dev buy; `isExempt` is
display-only.

### 5.2 The two that changed on measurement

**Item 1, the reward config — confirmed and sharpened.** `test_E1`/`E2` measure
it: an unconfigured creator gets `RewardMode.NONE`, no tracker, **no event, no
revert**, and — the sentence the guide turns on —

> **A launch where the creator forgot to set a reward mode is, on the launched
> token, indistinguishable from a launch where the creator deliberately chose to
> have no rewards.**

Same `rewardTracker` (zero), same `rewardMode`, same events. If the deliberate
choice was written as `{NONE, 0}`, the registry entry is bit-identical too — the
only trace is a `ConfigSet` event, which is an event and not state. `test_E3` and
`test_E4` add the two ways to get the *call* wrong that also produce no error:
writing it **after** the launch (does nothing to that launch; does take effect on
the next one, because configs persist), and writing it from a **different
address** than the one signing `launch()`.

**Item 2, the site's Portal env var — the anchor is correct and insufficient.**
The four-name fallback chain at `arc.ts:189-193` was verified: `||`
short-circuits, so the first non-empty string wins outright and the rest are
never read; the value **replaces** the built-in list. Two silent traps were found
beyond the brief's framing: a value that fails the
`/^0x[0-9a-fA-F]{40}$/` filter makes `configured` empty and the site **falls back
to the hardcoded list as though nothing was set**; and `ARGUS_LAUNCH_PORTAL` is
index 0, so ordering decides where launches go.

🔴 **But setting the variable is not sufficient, because the v4 Portal is not a
drop-in for the v3 one.** Measured from both compiled ABIs:

| the site calls | on the v4 Portal |
|---|---|
| `launch(...)` selector `0xa3aeecb3` | **absent.** v4's is `0x38af7507` — different arguments. |
| `launches(address)` → **10 fields** (`tickBond`, `bonded`, `pool`, `processor`, …) | **5 fields**: `(creator, tickStart, tokenIsToken0, locker, positionId)` |
| `argusFeeBps()` | **absent.** There is no tax stream on the v4 line. |
| `allTokens(uint256)`, `tokenCount()` | present and equivalent |

Whole concepts the site renders that v4 does not have: a **pool address** (v4
pools are `bytes32` ids inside the singleton — `poolIdFor(token)`), **bonding /
graduation**, and **taxes**. *Not measured: how the running site behaves when
pointed at a v4 Portal. We did not run it. What is certain is the ABI mismatch.*

**Item 3, the pad register — the brief's three files verified, and the register is
already stale before v4 exists.** `KNOWN_LAUNCHPADS` (`checkup.mjs:183`), `PADS`
(`measure/tokens.mjs:3`) and `TARGETS` (`measure/creation.mjs:5`) each name **two**
pads. A **third** v3 Portal, `0xBed9880A0ba12722ba4b8791c0B6F8c74338246C`,
deployed 2026-09-04, is named in `tools/launch.mjs:101`, `ark-web/lib/arc.ts:159`,
`tools/LAUNCH.md`, `ARGUS_INTEGRATION.md` and `argus-abi.json` — and in none of
those three, nor in `DEPLOYED.md`. **Anything measured with those tools today is
already reporting on two pads out of three.** The search also surfaced two files
the brief did not name and that third parties may read: `ARGUS_INTEGRATION.md`
and `argus-abi.json`. **Listed, not fixed** — there is no v4 address yet, and
correcting the pre-existing v3 staleness is a separate change.

### 5.3 The four the sweep added

- **Rewards are funded from outside the token, by something nobody has built.**
  There is no transfer tax on the v4 line, so a `QUOTE`/`IN_KIND` tracker starts
  holding nothing with nothing scheduled to fill it. Rewards exist only if
  something calls `deposit(amount)` (needs an ERC-20 approval first) or
  `syncDeposit()`. And 🔴 **`syncDeposit()` is mandatory on Arc, not a
  convenience**: Arc's USDC is an ERC-20 *view* onto the native balance, so a
  plain native send raises the tracker's `balanceOf` with no ERC-20 call for
  `deposit()` to observe. Value sent that way is invisible and unpayable until
  someone syncs.
- **The cranks.** `collect()`, `distribute()`, `claim()`, `withdraw()`,
  `syncDeposit()` are all permissionless and none of them runs by itself. Until
  something sends them, fees accrue inside the position and rewards accrue
  unpaid, and from outside it looks like a plain token.
- **`logo()`** (`0xfb7f21eb`) — the selector explorers and wallets staticcall for
  a token's art. Also in the launch event, so a site reading only events still
  works.
- **`launchFdv(token)`** — the opening valuation in 6-decimal USDC, and the only
  price anchor the v4 Portal stores. There is no bond FDV.

---

## 6. Suite

| | before (`close/v4-launch-token`) | after |
|---|---|---|
| unit (`forge test --no-match-path 'test/fork/*'`) | **548** passed, 0 failed | **548** passed, 0 failed |
| fork (`forge test --match-path 'test/fork/*'`) | **380** passed, 0 failed | **426** passed, 0 failed |

All 46 new tests are in `test/fork/DeployArgusV4Script.t.sol`. **No existing test
was changed, and no contract under `src/` was touched** — `git diff --stat` shows
zero lines changed in `src/`.

---

## 7. 🔴 What was NOT measured, and what can still go wrong at deploy time

Stated as limits rather than implied by their absence.

### 7.1 Not measured

1. **No deployment was rehearsed on any network.** Everything here is a fork at
   block 19,370,000 plus a set of local deploys, and a set of `eth_call`s against
   live Arc. **"It deploys" remains a statement about one pinned block.** The v3
   line's script had been broadcast on Arc three times before it was trusted;
   this one has been broadcast zero times.
2. **The rehearsal launch has never been performed on chain.** `test_D1` performs
   it on a fork. `DEPLOY_V4.md` §7 is the first time it happens for real, and
   it is the only step covering all three silent failures against the contracts
   that actually exist.
3. **`0x5c72fbe6…`'s SOURCE was not read and not verified against Uniswap's
   published v4-core.** What was established is stronger than the census's claim
   and still narrower than "it is Uniswap v4": its initcode is byte-identical to
   the canonical deployment's except for one constructor argument. If the
   canonical one is not Uniswap v4, neither is it — and that possibility is
   bounded by signal 7 (Uniswap's own repository) and by nothing in this
   repository.
4. **`0xd490ddc2…` (17,110 B) and `0x46514314…` (20,629 B) were not
   characterised at all beyond the census's code size.** They are not
   PoolManager-shaped and were out of scope for this question. If a future
   instrument needs the full population of v4-ish contracts on Arc, they are
   unexamined.
5. **The client's intended `quoteAsset` is still an assumption.** The gap doc
   named this first and it is unchanged: every statement about "the intended
   deployment" assumes `0x3600…0000`, and no deploy artifact from the client
   exists to confirm it. The script asserts `0x3600…0000` and 6 decimals — so if
   the client meant something else, **the preflight will refuse the deploy**,
   loudly, which is the correct failure but is a failure. **It is still the first
   question to put to the client.**
6. **`ARGUS_V4_LOCKER_TREASURY_BPS` has no recommended value and none was
   chosen.** The v3 line runs 1000 (10%). `.env.example` suggests 1000 and the
   script accepts anything 0–10000, **including 0**, which means the treasury
   takes nothing forever. That is a business decision nobody in this run is in a
   position to make.
7. **The behavioural probe in §4 item 6 has zero measured firing cases** (§3.2).
   It is an assertion, not a control.
8. **The running front end was never executed.** §5.2's ABI mismatch is read from
   two compiled ABIs; how the site *renders* a v4 Portal is unmeasured.
9. **Gas was not measured for the v4 set.** `MIN_DEPLOYER_BALANCE = 3e18` is
   carried over from the v3 script's *measured* 13.4M gas across five
   transactions, on the argument that the two sets are comparable in size
   (~33 KB against the v3 line's five contracts). **That is an inference, not a
   measurement**, and it errs toward refusing a deploy rather than allowing an
   underfunded one.
10. **Nothing was verified on a block explorer.** `VERIFICATION.md` records that
    arc-scan verifies through Sourcify and Sourcify lists Arc testnet but not
    mainnet, so the five contracts will be unverified source on chain — the same
    state the v3 line is in.

### 7.2 What can still go wrong at deploy time

| risk | why it survives the preflight | what bounds it |
|---|---|---|
| 🔴 **`--skip-simulation` or `--resume`** | both bypass the simulation, which is where every assertion runs | the runbook forbids both and explains why. **Nothing in the tooling enforces it.** |
| 🔴 **A part-broadcast run leaving orphans** | a network drop between transactions is outside the script's control | recoverable — start again, discard the orphans, cost is the gas already spent. But a *resumed* run would skip the gate. |
| 🔴 **A wrong `ARGUS_V4_TREASURY` that is nonetheless a valid address** | the preflight can only refuse `address(0)` — it cannot know which address you meant | the report prints it twice and the runbook says "read it again". **Unbounded otherwise, and permanent.** |
| **A treasury that cannot receive on 100,000 gas, or is blocklisted on Arc** | not checkable from a script — it depends on the treasury's own code and on Arc's node-level list | named in the runbook §3 as something the operator must measure. |
| **Uniswap redeploying v4 on Arc between now and the deploy** | the constants would be stale | the preflight would refuse: the StateView and PositionManager cross-links would disagree with the constant. **This is the case §1.5 exists for.** |
| **The RPC serving stale or partial state** | a code check against a lagging node could see an empty address | the failure is a refusal, not a bad deploy. The runbook says to try an alternate RPC before believing a "no code" result. |
| **A launch reverting `LaunchGriefed`** | the Portal grinds 64 salts and every candidate pool already existed | retry with a different salt. Named in the runbook §7b. |
| 🔴 **The front end doing none of §8** | entirely outside this repository | the deployment would be correct and the product would not work. That is why §8 exists and why two of its items are red. |

### 7.3 The thing that has not changed

**Every failure this document is about is a deployment mistake, not a defect in
the shipped contracts.** Nothing in `src/` was touched, the code behaves correctly
on the intended wiring, and the expensive property is unchanged: **a wrong wiring
is unrepairable.** The script and the fork test move three silent failures into
the simulation, where they cost nothing. The rehearsal launch is what moves the
last of them onto the deployed set. Neither of them makes a mistake fixable — they
make it findable before it matters.
