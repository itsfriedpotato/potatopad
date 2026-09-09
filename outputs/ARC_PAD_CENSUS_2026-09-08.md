# Arc pad census — chain 5042, read-only, 2026-09-08

Every Argus pad ever deployed on Arc mainnet, derived twice from the chain and
reconciled. No writes, no broadcast, no deploy, no key, no signer. Every number
below came from `eth_call`, `eth_getLogs`, `eth_getCode`, `eth_getBlockByNumber`,
`eth_getTransactionReceipt` or `eth_getTransactionCount` against a named endpoint,
or from a `forge build` of this tree. Where a figure came from a document it is
labelled as such.

Instruments added by this run, all under `contracts-ark/tools/arc-pad-census/`:
`scan-launches.mjs` · `walk-deployers.mjs` · `classify-pads.mjs` · `bond-pad.mjs`
· `hook-bytes.mjs` · `cranker.mjs`. They import `../measure-joan/rpc.mjs` and
`../measure-joan/graph.mjs` from the previous run rather than re-implementing them.

---

## 0. THE ENDPOINT, AND THE ONE THAT IS GONE

| endpoint | probe | verdict |
|---|---|---|
| **`https://rpc.arc-scan.org`** | `eth_chainId` → `0x13b2` = **5042** | **answered — every chain read below used this one** |
| `https://arc-mainnet-rpc.baracat.meme` | `error code: 502` on 3 consecutive probes | 🔴 **DOWN. The previous run's failover no longer exists.** |
| `https://rpc.labsapis.com/mainnet/arc` | returns ASCII-art, not JSON | not an RPC endpoint |

🔴 **This run had ONE working endpoint and therefore no failover.** The census
tools were written to raise `COULD NOT MEASURE` and exit non-zero rather than
report a smaller number on a rate limit. **They never had to: 0 windows across
1,985 could not be read.** Head 19,843,989 at the start of the chain-wide scan
and 19,845,617 at the end of the bond-pad run.

`eth_getLogs` is capped at 10,000 blocks — inherited as measured from the prior
run and re-honoured; the chain-wide scan runs 1,985 windows.

---

## 1. ONE — THE POPULATION, DERIVED TWICE

### 1.1 Method A — the deployer's full nonce walk

`0x7d613c6316eDe9d257f3BF512777Cb4Ea4A6beE4`, the only deployer
`tools/keeper/pads.json` names. Nonce **402**, so 402 candidate CREATE addresses
were derived and probed, one `tokenCount()` each. **Zero nonces were unprobeable.**

**Control, run before the walk:** `contractAddress(0x7d613c63…, 393)` must
reproduce `0xa36c443a797771df82533b8b4a86f0affd970862`. It does. A walk that
finds nothing and a broken RLP encoder are otherwise the same output.

**Result: 7 pads. All 7 classify as a known line; none was ambiguous.**

| nonce | pad | kind | `tokenCount()` | deployed | in a tracked file? |
|---|---|---|---|---|---|
| 286 | `0x31198ff00ade358ce533e8ea728e25e4810d5756` | v3 | 0 | 2026-08-30 18,298,472 | yes (10 files) |
| 323 | `0x0f1c7cb26d6cd36bd4189e41947658b39437587a` | v3 | 1 | 2026-09-02 18,817,867 | yes (21 files) |
| 337 | `0xbed9880a0ba12722ba4b8791c0b6f8c74338246c` | v3 | 1 | 2026-09-04 19,056,397 | yes (18 files) |
| 372 | `0x056b278ebb887561249bb05315cebbb1736ceadf` | v4hooked | 0 | 2026-09-07 19,663,707 | yes (4 files) |
| 379 | `0xfa6d6ab94d60e460e977efd805d4b7912af607e2` | v4hooked | 0 | 2026-09-07 19,671,025 | yes (5 files) |
| 385 | `0x7a17ab0106c46c0be30623f3eb7f299cc0058338` | v4hooked | 1 | 2026-09-07 19,674,154 | yes (7 files) |
| **393** | **`0xa36c443a797771df82533b8b4a86f0affd970862`** | **v4hooked** | **17** | **2026-09-07 19,690,658** | **only in files the PREVIOUS RUN wrote** |

🔴 **THERE HAS NEVER BEEN A HOOKLESS v4 PAD.** `ArgusV4Portal` — a whole line in
`src/`, in `lines.mjs`, in the keeper's `LAUNCH_WORDS`, with its own five-word
struct and its own tests — **has been deployed zero times by this deployer, and
appears nowhere in the chain-wide scan either.** Its population is n = 0. This is
the §2 rule pointed at our own code: a line the tooling treats as a first-class
peer of the other two has never had a single real instance.

⚠️ **`0xa36c443a` is "known" only because I wrote it into two files yesterday**
(`tools/measure-joan/verify-deployed-md.mjs` and
`outputs/JOAN_LIVE_STATE_2026-09-08.md`). It is still absent from `DEPLOYED.md`,
from `tools/keeper/pads.json`, from `ark-web/`, and from every `.sol`. **The pad
carrying 17 of the line's 18 launches is in no file anyone would consult.**

### 1.2 Method B — chain-wide `eth_getLogs` on the launch event, from genesis

Block 0 (verified to exist) through 19,844,321. **No address filter.** Three
topic0s, because the three Portal generations declare three different
`TokenCreated` signatures:

| topic0 | signature | line |
|---|---|---|
| `0x875522b0…` | `TokenCreated(address,address,string,string,address,…)` | v3, `address pool` |
| `0x4307a0dd…` | `TokenCreated(address,address,string,string,bytes32,…,string)` | v4 hookless, trailing `description` |
| `0x1d891723…` | `TokenCreated(address,address,string,string,bytes32,…)` | v4 hooked |

**Positive control for the OR-array filter, run in the same invocation before the
scan** — this is the ADR-002 trap and it is not taken on trust:

```
single 0x875522b0…    6   [v3]
single 0x4307a0dd…    0   [v4 hookless]
single 0x1d891723…    5   [v4 hooked]
sum of singles       11
nested OR [[a,b,c]]  11   (2 distinct topic0)
flat      [a,b,c]     0   <- 0 is the CORRECT answer for positional AND
```

The OR form reproduces the sum **and saw more than one shape**, so "it worked" is
distinguishable from "it matched only the first topic". *(This re-proves what
`tools/measure/probe-or.mjs` already established in this repo — I did not know
that file existed until afterwards.)*

**Result: 408 `TokenCreated` logs, 25 distinct emitters, 0 unreadable windows.**

### 1.3 🔴 THE RECONCILIATION, AND THE PLACE I WAS WRONG FIRST

My first reading of Method B's raw output was **"25 pads, 21 of them not ours —
the v3 code has been forked by 21 other parties."** That is wrong, and the run's
own classification step is what refuted it.

Every emitter was put through the **same two-sided `padKind` test the nonce walk
uses** (`tokenCount()`, then `poolManager()`, then `splitterImpl()` vs
`lockerTreasuryBps()`). **Twenty-one of the twenty-five are not Argus pads.** They
answer neither `launches(address)` nor `lockerTreasuryBps()` nor `argusFeeBps()`;
they share 5–47% of our v3 Portal's PUSH4 selector constants (mostly generic
ERC-20/ownership shapes); and **none of them carries our `CurveOpened` topic0 in
its runtime.** They are separate Arc launchpads that happen to declare the same
`TokenCreated` signature — which is what a hash collision on a *deliberately
generic* event shape (name, symbol, pool, image, website, twitter, telegram) looks
like. Two of them additionally share `DevBuy(address,address,uint256,uint256)`,
same reason.

**⇒ topic0 alone is NOT an Argus-pad enumerator on this chain. topic0 + the
two-sided pad test is.** Reported as a collision list, not as a fork list, because
the evidence supports the first and not the second.

| | count |
|---|---|
| A: nonce walk | **7** |
| B: chain-wide launch scan | **25 emitters** |
| in both | **4** |
| only in A | **3** — `0x31198ff0`, `0x056b278e`, `0xfa6d6ab9`, all `tokenCount() == 0`. A pad that has never launched emits no `TokenCreated`; the log scan **structurally cannot** see them. |
| only in B | **21** — all classified **not-a-pad**. Zero are Argus pads. |

**The two methods agree exactly once the collision filter is applied.** Argus pads
that have ever launched: **4**, and the sum of their `tokenCount()` is
`1 + 1 + 1 + 17 = 20`, which equals the 20 `TokenCreated` logs the chain-wide scan
attributes to those same four addresses. **The launch population reconciles to
the token.** The other 388 launch events belong to other people's launchpads.

⚠️ **The residual blind spot, stated rather than papered over:** an Argus pad
deployed by a *different* EOA that has *never launched* is invisible to both
methods — A cannot see another deployer, B cannot see a silent pad. Nothing in
this run rules that out.

### 1.4 Which pads no tracked file knows about

Every one of the 28 addresses was grepped against `git ls-files`, excluding this
run's own directory (otherwise the answer is circular).

- **17 of 28 appear in no tracked file at all** — all 17 are topic0 collisions,
  i.e. other people's launchpads. Correctly absent. (The other 4 collisions ARE
  in a tracked file — see below.)
- 🔴 **`0xa36c443a` — 17 launches — appears only in two files the previous
  session wrote.** Not in `DEPLOYED.md`, not in `pads.json`, not in `ark-web`.
- 🔴 **`0xcad7ee36…` (288 launches, the busiest emitter in this scan) appears
  in exactly one tracked file: `contracts-ark/tools/measure/aggregate.json`,
  under the key `controlEmitters`.** A prior run of `tools/measure/` had already
  done a genesis→19,325,000 chain-wide scan and recorded 226 events from 6
  emitters — **and labelled the whole result `TokenCreated_CONTROL`.** The data
  was in the tree; it was filed as an instrument check rather than read as a
  population. ⚠️ That scan used the **v3 topic0 only**, so it could not have seen
  a single v4 hooked launch.

---

## 2. TWO — THE SEVENTEEN LAUNCHES ON `0xa36c443a`

Population first: `tokenCount()` = **17** and `getTokens(0,17)` returns **17**.
Two independent Portal reads, and they agree.

Every launch: `launches(address)` returns **10 words** —
`(creator, tickStart, tokenIsToken0, locker, hook, splitter, buyTaxBps,
sellTaxBps, positionId, tickBond)` — decoded against the **returned width**, not
against the repo's struct.

| # | sym | token | creator | hook | locker | splitter | tracker | posId | buy/sell bps |
|---|---|---|---|---|---|---|---|---|---|
| 1 | CURVE | `0xa4824d19…` | `0xec57c016…` | `0xe6d98173…2044` | `0x0c5a00ac…` | `0xfe1373cd…` | `0xc0fac0bc…` | 181 | 300/300 |
| 2 | ARK | `0xb1020dad…` | `0x63e30ef2…` | `0x1ccdfa23…2044` | `0x74db3417…` | `0x5867dab2…` | `0x77477d99…` | 182 | 100/100 |
| 3 | 豆 | `0x61bbacb4…` | `0x90c99029…` | `0x09c3818e…2044` | `0xce063bb2…` | `0x506bdf21…` | **`0x0`** | 183 | 100/100 |
| 4 | GARC | `0x6b5092e9…` | `0x40afa835…` | `0x7260f4b6…2044` | `0x9b808a3c…` | `0x07fc6348…` | **`0x0`** | 184 | 100/100 |
| 5 | LOCK | `0x7c216797…` | `0xdc3c7705…` | `0xc55ff646…2044` | `0x2b82b46d…` | `0xefe624b4…` | `0xd1216280…` | 185 | 300/300 |
| 6 | DIVIDENDS | `0xdb0f22a5…` | `0x19b40cb1…` | `0xe3f4278b…2044` | `0x9236f851…` | `0xc93277bc…` | `0xfaf30679…` | 186 | 100/500 |
| 7 | SQUIRREL | `0x5aa5bb5f…` | `0x59781565…` | `0xb68816d1…2044` | `0x2048f14c…` | `0x472b80db…` | `0xf9589860…` | 187 | 100/100 |
| 8 | 5042 | `0x65bff4f9…` | `0x4aa8af3c…` | `0x552d70ad…2044` | `0x506ad2b2…` | `0x5d48918b…` | `0x0e1b6868…` | 188 | 200/200 |
| 9 | ROUNDED | `0x1b86283e…` | `0x7821f1d9…` | `0xa344fd49…2044` | `0x399bc7ac…` | `0x6e2955b7…` | **`0x0`** | 189 | 200/200 |
| 10 | CFA | `0xbcc9ab98…` | `0x401cdfb3…` | `0x9f10ac46…2044` | `0xcb7b9dbd…` | `0x020283fb…` | **`0x0`** | 190 | 100/200 |
| 11 | BARC | `0x399bb88d…` | `0x857d64bf…` | `0x85a7768a…2044` | `0x7c504d88…` | `0x9402d4a3…` | `0x9b1c61df…` | 191 | 100/**1000** |
| 12 | POTATO | `0x333a0796…` | `0xd2077214…` | `0xd9ae0b48…2044` | `0xace1c84e…` | `0x62265dbf…` | **`0x0`** | 192 | **900**/300 |
| 13 | CASH | `0xdcefd155…` | `0xd63db203…` | `0x346c2e6c…2044` | `0x6c37e4ed…` | `0x741d1693…` | `0xaf19312e…` | 193 | 100/100 |
| 14 | 5042 | `0x2a2db992…` | `0x54cc45b6…` | `0x20a880ed…2044` | `0xf21c76cb…` | `0x9eebe12a…` | **`0x0`** | 195 | 100/100 |
| 15 | JERRY | `0x34f80abb…` | `0x0c7b3890…` | `0xc1b76c0f…2044` | `0x5ab6aca1…` | `0x2c0ca69b…` | `0x69397436…` | 196 | 200/200 |
| 16 | ELIZABAO | `0xf873a377…` | `0xe5bbec3f…` | `0x4d271f64…2044` | `0xc24bed96…` | `0x70dd29b7…` | **`0x0`** | 198 | 100/**1000** |
| 17 | RADIUS | `0xb259423e…` | `0xa4099506…` | `0x182e0a90…2044` | `0xcab31c55…` | `0x37e223a0…` | **`0x0`** | 199 | 100/100 |

Pool ids are in `.out/bond-pad-launches.json`; every one came from
`Portal.poolIdFor(token, hook)`. Every hook address ends in the mask **`0x2044`**
(`BEFORE_INITIALIZE | AFTER_SWAP | AFTER_SWAP_RETURNS_DELTA`) — 17 of 17.

**17 distinct creators, 17 distinct hooks, lockers and splitters.** Position ids
run 181–199 with **194 and 197 absent** from this pad (not investigated).

⚠️ **8 of 17 have `rewardTracker() == address(0)`** — 豆, GARC, ROUNDED, CFA,
POTATO, 5042(2nd), ELIZABAO, RADIUS. That is an *answered* zero, not a revert:
those tokens have no reward tracker, so the holder-reward half of the product
does not exist for roughly half the line.

### Which are bonded: **none of them.**

`tickStart` is `±405,400` and `tickBond` is `±376,400` on all 17 — a uniform
**29,000-tick** milestone, signed to the pool's ordering (`tokenIsToken0` true ⇒
milestone above; false ⇒ below). `hook.bondBound()` reads **true** on 17 of 17;
`hook.bondTick()` agrees with the struct's word 9 on 17 of 17.

**`hook.bonded()` reads FALSE on 17 of 17.**

| symbol | tick moved | of needed | reached |
|---|---|---|---|
| GARC | −24,316 | −29,000 (**84%**) | no |
| ARK | −18,269 | −29,000 | no |
| LOCK | −16,125 | −29,000 | no |
| POTATO | +15,363 | +29,000 | no |
| 豆 | −8,016 | −29,000 | no |
| everything else | ≤ ±469 | ±29,000 | no |

### Has the milestone ever latched on chain — and the control that was wrong first

🔴 **My first control was the defect, not the chain.** I chose
`BondBound(bytes32,int24)` as the positive control for `Bonded(bytes32,int24)`:
they are declared one line apart in `ArgusV4TaxHook.sol:558,564`, binding must
precede latching, and `bondBound()` reads true everywhere — so the sibling event
had to be present. **It returned 0 logs**, and the tool refused to draw a
conclusion, printing *"CONTROL DID NOT FIRE — the Bonded zero proves NOTHING."*

That refusal was right. Scanning the deployed hook runtime for `PUSH32` constants
— every emittable event topic appears as one — gives:

| topic | in the 17 deployed hooks |
|---|---|
| `Bonded(bytes32,int24)` `0x8814d8f4…` | **17 / 17** |
| `PoolBound(bytes32,address,bool)` `0x4d7a87ac…` | **17 / 17** |
| `TaxTaken` / `SnipeTaxApplied` | present |
| **`BondBound(bytes32,int24)` `0x72b702d2…`** | **0 / 17** |

**The event I controlled with does not exist in the deployed code.** It is
declared in this repository and has never been on chain. Re-run with
`PoolBound` — present in the bytecode, emitted by these same 17 hooks:

```
PoolBound (control)   17 logs chain-wide, 17 of them from THESE 17 hooks
Bonded    (subject)    0 logs chain-wide, from 0 distinct emitters
```

🟢 **The identical query returns a presence for a sibling event on the same
emitters and zero for `Bonded`. Cross-checked against storage, which needs no
event to exist at all: `hook.bonded()` is false 17/17.**
**⇒ NO LAUNCH HAS EVER LATCHED ITS BOND MILESTONE. The mechanism is live,
armed on every launch, and untriggered.**

---

## 3. THREE — IS THE DEPLOYED BOND HOOK THE ONE IN OUR TREE? **NO.**

Both halves were done. Neither is asserted from the other.

### (A) From the chain, with no compiler — and it is self-validating

`ArgusV4HookedPortal` splices `type(ArgusV4TaxHook).creationCode` into its own
runtime and publishes `hookInitCodeHash(splitter, buy, sell)` =
`keccak(creationCode ‖ abi.encode(9 args))`. So a candidate slice of the Portal's
runtime can be **checked**, not guessed: anchor on the hook runtime's final 40
bytes (metadata, which carries no immutables), then sweep the length until the
hash reproduces what the Portal itself answers.

```
Portal.hookInitCodeHash(0xfe1373cd…, 300, 300) = 0x6dc7fcda6de61471b443584f70620eae0f80f012081a65c4285fe8a148151e0d
Portal runtime 24,324 bytes; deployed hook runtime 5,175 bytes
anchored at Portal byte offset 24,199; creation code ends at 24,239
✅ slice [18,161 .. 24,239), length 6,078 bytes, reproduces the Portal's own hash
```

| | keccak256 of creation code (no args) | length |
|---|---|---|
| **deployed on chain** | **`0x20806181287d15cdaffed9d21305db8ee98fdcbfe3c8bb252884e912d3db85ae`** | **6,078** |
| `DEPLOYED.md` forecast | `0x9c0e9a3e70a4c8f14574a74ddb3ed84704f8931d69ba16ffcc6c8916f0c5eef8` | 6,109 |

🔴 **DIFFERENT. The deployed hook is not the artifact `DEPLOYED.md` forecasts —
it is 31 bytes shorter.** All 17 hooks share one runtime length (5,175) and one
metadata tail, so there is exactly one deployed hook code on this pad.

### (B) The recompile — done, and it explains the 31 bytes exactly

`contracts-ark/lib/` is gitignored and held only `forge-std`, so `forge build`
failed on `@openzeppelin/contracts/*`. I cloned OpenZeppelin into `lib/`
(gitignored, not committed) and built at solc **0.8.24 / cancun / runs=200** from
`foundry.toml`:

```
compiled ArgusV4TaxHook creation code: 6,109 bytes   <- EXACTLY DEPLOYED.md's stated length
keccak256 (OZ v5.0.2): 0x2eed8ff135808c64945906c2e907754d600c6210bbc1d286e2121199be0b5bfe
keccak256 (OZ v5.1.0): 0x0ae9a94288a62fe41eb99c7105e4449ea8df46ba5d5bba905faaa6454258f2a1
```

**Control on the dependency set:** two OpenZeppelin versions give the **same
6,109-byte length** and **different hashes**. solc appends a metadata hash
covering every source in the compilation unit, dependencies included — so the
*length* is stable against the dependency set and the *hash* is not. **⇒ neither
compiled hash equalling `0x9c0e9a3e…` is evidence against `DEPLOYED.md`; the
length matching it to the byte is evidence for it.**

Byte-diffing the compiled creation code against the extracted deployed one:

```
compiled  6,109 total = 6,056 code + 53 metadata
deployed  6,078 total = 6,025 code + 53 metadata
code-section delta:  31 bytes
first difference at byte 25:  compiled 0x17dd (6109)   deployed 0x17be (6078)
                              ^ the constructor's own copy-length constant
compiled contains the BondBound topic:  true
deployed contains the BondBound topic:  false
```

🟢 **The 31 bytes ARE the `emit BondBound` at `ArgusV4TaxHook.sol:767`.** The
chain is running the same bond hook one revision earlier — with `bindBond`, with
the `afterSwap` latch, with `Bonded`, and without the bind event.

🔴 **So `DEPLOYED.md`'s heading "🔴 NOT YET DEPLOYED — the hook the BOND MILESTONE
requires" is wrong, and its artifact is not the one live.** A 31-byte-earlier
revision of that hook has been deployed **17 times**, is armed on every one, and
has been trading for a day.

---

## 4. FOUR — WHO IS CRANKING

### `0x94526a5fb9d18545ff1767c8a6ffd3ef1c716b6c` is an **EOA**

`eth_getCode` → `"0x"`, 0 bytes. **There is therefore no deployer and no deploy
transaction to find** — an EOA is a keypair, and who holds it is not a fact chain
state contains. That is a different thing from unmeasured, and it is not
attributable from here.

- `eth_getTransactionCount` = **171** transactions ever sent
- balance **18.734825746911935083 ETH**
- **165 of those 171 are cranks.** ~96% of everything this address has ever done
  is cranking; six transactions in its entire life are something else.

### It is cranking both lines, and it is not alone

229 distinct crank transactions chain-wide (`Distributed` + `FeesCollected`):

| sender | txs | type | avg gas | cost / crank | targets |
|---|---|---|---|---|---|
| **`0x94526a5f…`** | **165** | EOA | 235,100 | **0.0066660 ETH** | **20** |
| `0x337ae649…` | 42 | EOA | 182,658 | 0.0051527 ETH | 1 (ARCASH locker) |
| `0xb5a84bfd…` | 4 | EOA | 166,574 | 0.0056855 ETH | 1 |
| `0xce97dce7…` | 4 | EOA | 148,990 | 0.0032033 ETH | 2 |
| `0x7d613c63…` (our deployer) | 2 | EOA | 366,415 | 0.0129838 ETH | 2 |
| 10 others | 1–2 each | all EOAs | — | — | 1–2 each |

**Lifetime spend by `0x94526a5f…` on cranking: 1.09989031 ETH.** Cadence: 165 txs
between blocks 19,713,964 and 19,843,680, gaps **min 1 / median 5 / max 7,764**
blocks. That is a machine, not a person.

Its 20 targets resolve completely:

- **16 parts of the bond pad** — the lockers and splitters of CURVE, ARK, 豆,
  GARC, LOCK, DIVIDENDS, 5042, BARC, POTATO
- **JOAN's locker and splitter** on `0x7A17Ab01`
- **2 v3-line lockers** — `0x52aecd78…` (ARGUS) and `0x0cdd2ef3…` (ARCASH)

### Are the 17 being serviced? **Nine of them are. Eight are not.**

Control built in: the identical scan runs over JOAN, which is known to have been
cranked. It fires, so the zeros below are measurements.

```
CONTROL  JOAN (1 launch):        21 Distributed,  3 FeesCollected
SUBJECT  bond pad (17 launches): 79 Distributed, 51 FeesCollected
```

| launch | `distribute()` | `collect()` | | launch | `distribute()` | `collect()` |
|---|---|---|---|---|---|---|
| BARC | 15 | 0 | | SQUIRREL | 0 | 2 |
| POTATO | 13 | 14 | | CASH | 0 | 1 |
| LOCK | 12 | 7 | | ROUNDED | **0** | **0** |
| GARC | 9 | 9 | | CFA | **0** | **0** |
| 5042 | 9 | 2 | | 5042 (2nd) | **0** | **0** |
| ARK | 8 | 7 | | JERRY | **0** | **0** |
| 豆 | 7 | 5 | | ELIZABAO | **0** | **0** |
| CURVE | 5 | 3 | | RADIUS | **0** | **0** |
| DIVIDENDS | 1 | 1 | | | | |

🔴 **Six launches have never had either crank run (ROUNDED, CFA, 5042(2nd), JERRY,
ELIZABAO, RADIUS), and three more have one side at zero** — BARC has 15
`distribute()` and **0** `collect()`; SQUIRREL and CASH have collects and **0**
distributes. The uncranked are the low-volume tail; whoever runs `0x94526a5f…`
is servicing what pays and leaving the rest, which is a rational keeper policy and
also means **tax is accruing inside six tokens with nothing at all scheduled to move
it.** Chain-wide, all 100 `Distributed` events sit on our two hooked pads — this
second crank stage exists nowhere else on Arc.

**We do not run a keeper on Arc, and something is doing 96% of the work of one.**

---

## 5. FIVE — WHAT THE KEEPER GETS WRONG, AND WHAT CHANGES

### The mechanism, exactly

1. `walkDeployer` finds `0xa36c443a` at nonce 393. **The discovery layer is
   correct and has been from the start.**
2. `padKind` classifies it **`v4hooked`** — correctly by its own test, because the
   bond Portal answers `poolManager()` and `splitterImpl()` and reverts
   `lockerTreasuryBps()`, exactly like the Portal it was modelled on.
3. `readLaunch` (`discover.mjs:319`) computes `words = 10`, compares against
   `LAUNCH_WORDS.v4hooked = 9` from `lines.mjs:172`, and returns

   > `launches() returned 10 words; a v4hooked pad must return 9`

   **for all 17 tokens.** The guard fires correctly — it refuses rather than
   indexing into a struct it cannot describe — but the consequence is that
   **17 live launches, 34 crankable contracts, reach the action planner as 17
   problems and 0 plans.**

### The assumption underneath it

`launchWords` is declared **per LINE** in `lines.mjs`. It is actually a property
**per PORTAL**. Measured, on `launches(address(0))` — which returns the
zero-struct at the right ABI width and so works even on a pad with no launches:

| hooked Portal | `launches(0)` width | `tokenCount()` |
|---|---|---|
| `0x056B278e` | **8 words** | 0 |
| `0xfA6d6aB9` | 9 words | 0 |
| `0x7A17Ab01` (JOAN) | 9 words | 1 |
| `0xa36c443a` (bond) | **10 words** | 17 |

🔴 **Three widths across four Portals of one "line", and `lines.mjs` names one of
them.** The 8-word Portal is the pre-buy/sell-split shape `DEPLOYED.md` records
as having existed "for about an hour on 2026-09-07". So the keeper mis-describes
**two** of the four hooked pads, not one; today the other costs nothing only
because it has zero launches.

### 🟢 The repository already knows. Its own test is red.

I did not infer this — I ran it. After building the artifacts:

```
✖ pins every line's launch struct offsets to the compiled ABI, by name
  AssertionError: ArgusV4HookedPortal.launches returns 10 words and lines.mjs
  says 9. The struct changed; every offset below it is now a guess.
  10 !== 9
```

`keeper.test.mjs:1761` compares `lines.mjs` against the **compiled ABI of this
tree**, and HEAD's `Launch` struct has 10 fields. **The guard that would have
caught this is already failing and already names the defect.** ⚠️ It could not be
*seen* in a fresh clone: `lib/` is gitignored, `forge build` fails on the missing
OpenZeppelin, and `contractAbi()` then aborts with "the compiled artifact is
missing — run `forge build` first". Both states are red, for different reasons,
and the second hides the first.

### What changes

1. **Measure the width per pad, don't declare it per line.** `launches(address(0))`
   is one call, needs no launch, and is the only pad-level discriminator that
   exists — I probed `bondFdvUsdc6()`, `tickBondFor(address)` and `bondTick()` on
   all four hooked Portals and **none of them answers on any pad**; the bond state
   lives exclusively on the hook. So `padKind` cannot separate the two hooked
   Portals by a getter, and the ABI width is the discriminator.
2. **Keep the refusal, add the shape.** The width guard is correct and should not
   be loosened; a fourth row (10 words, `tickBondWord: 9`) plus per-pad width
   detection turns 17 refusals into 17 plans without weakening anything.
3. **Restore a buildable `lib/`** so the ABI-pinning test can fail *for its own
   reason*. A test that aborts on a missing artifact is honest, but it masks the
   signal that matters.
4. **Seed the pad.** `pads.json` is a cache and the walk is the root of trust, so
   this is cosmetic — but `DEPLOYED.md` naming `0x7A17Ab01` "🔴 THE LIVE v4 HOOKED
   LINE" while `0xa36c443a` carries 17 of 18 launches is not.

---

## 6. WHAT I REFUSED TO CONCLUDE

- **That the 21 foreign emitters are forks of our code.** They share a topic0 and
  little else. I measured selector overlap, event-topic presence and getter
  responses, and every one of those says *unrelated launchpad*. But I did not
  decompile them, and "not a fork" is a weaker claim than "not an Argus pad" —
  the second is measured, the first is my reading of the evidence.
- **Who `0x94526a5f…` is.** It is an EOA; chain state contains no owner. It cranks
  our v3 lockers *and* both hooked pads, which is consistent with the client, with
  a third party, and with a bot that read the events. **Unidentified, not
  attributed.**
- **That `DEPLOYED.md`'s `0x9c0e9a3e…` describes this tree.** The length matches to
  the byte and two dependency sets show the length is stable while the hash is
  not — that is strong, and it is not proof. I do not have the original
  dependency set.
- **Why 8 of 17 launches have `rewardTracker() == address(0)`.** I read the field;
  I did not open the path that sets it.
- **Anything about positions 194 and 197**, absent from this pad's id run.
- **That no Argus pad exists outside this deployer.** Both methods have a blind
  spot for a foreign pad with zero launches, and neither closes it.
- **Any economic judgement.** Crank costs are in ETH from receipts. I did not
  price a single token.

---

## 7. WHERE MY OWN INSTRUMENTS WERE WRONG FIRST

Four, and each was caught by a control or an exact re-measurement — none by
reasoning about my own output.

1. 🔴 **The bond control named an event that has never existed on chain.** I
   picked `BondBound` as the positive control for `Bonded` because the two are
   declared one line apart in our source and `bondBound()` reads true on all 17
   hooks. It returned zero. **The honest reading of a dead control is that the
   instrument failed, and the tool said so and refused the conclusion.** The
   deployed hooks carry no `BondBound` topic at all. **I chose a control from the
   SOURCE for a question about the CHAIN** — the same document-over-chain error
   the previous run made in its first five minutes, in a new costume. The fix
   (pick the control by scanning the deployed bytecode for `PUSH32` topics) is
   what then produced the strongest evidence in section 2.
2. 🔴 **I read "25 emitters, 21 not ours" as 21 forks of our v3 Portal.** It was
   in my head for several minutes and it is exactly backwards: all 21 fail the
   two-sided pad test. **A topic0 match is a hash collision until something else
   confirms it**, and the classification step I had already written is what
   refuted me. Had I reported the raw scan I would have published a fork panic.
3. ⚠️ **My first framing of the bond pad's servicing was "probably nothing is
   cranking the seventeen."** Measured: 79 `Distributed` and 51 `FeesCollected`
   across nine of them. The real finding was narrower and more useful — *eight*
   are unserviced — and I would have missed it by asserting the wider one.
4. ⚠️ **I predicted the keeper's ABI test would fail before running it**, from the
   compiled ABI showing 10 outputs against `lines.mjs`'s 9. That prediction was
   correct, and it was still a prediction. I built the artifacts and ran the test.
   **Five wrong claims on this engagement have all been inference from source
   about runtime; the rule is to run it, including when I am sure.**

One thing that went right and is worth recording: **every control in this run was
run BEFORE the measurement it guards, and one of them failed.** The OR-array
control, the CREATE-derivation control, the JOAN crank control and the
dependency-set length control all fired; the `BondBound` control did not, and
because it ran first the report never contained the claim it would have supported.

---

## 8. FILES

| file | what |
|---|---|
| `tools/arc-pad-census/scan-launches.mjs` | chain-wide launch scan from genesis, 3 topic0s, OR-array control |
| `tools/arc-pad-census/walk-deployers.mjs` | nonce walk + `padKind` + CREATE-derivation control |
| `tools/arc-pad-census/classify-pads.mjs` | reconciles the two populations; deployer attribution from receipts |
| `tools/arc-pad-census/bond-pad.mjs` | the 17 launches, bond state, `PUSH32` topic scan, milestone distance |
| `tools/arc-pad-census/hook-bytes.mjs` | self-validating creation-code extraction + recompile |
| `tools/arc-pad-census/cranker.mjs` | who cranks, what it costs, which launches are serviced |
| `tools/arc-pad-census/.out/*.json` | every raw result above (gitignored; regenerate with the tools) |

Nothing in this directory can send: no signer, no key read, no
`eth_sendRawTransaction`, no `cast send`, no `--broadcast`.
