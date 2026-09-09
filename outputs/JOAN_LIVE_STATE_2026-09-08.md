# JOAN live state — chain 5042, read-only, 2026-09-08

Measurement run against Arc mainnet. No writes, no broadcast, no key, no
`--broadcast`, no armed keeper. Every number below came from an `eth_call`,
`eth_getLogs`, `eth_getCode`, `eth_getBlockByNumber` or `eth_getTransaction*`
against a named endpoint at a named block. Where a figure came from a document
instead, it is labelled as such.

Instruments: `contracts-ark/tools/measure-joan/` (added by this run) and
`contracts-ark/tools/keeper/keeper.mjs --rehearse` (already in the tree).

---

## 0. THE ENDPOINT THAT ANSWERED, BEFORE ANYTHING ELSE

| endpoint | `eth_chainId` | verdict |
|---|---|---|
| **`https://rpc.arc-scan.org`** | `0x13b2` = **5042** | **answered — every measurement below used this one** |
| `https://arc-mainnet-rpc.baracat.meme` | `0x13b2` = 5042 | answered — used as failover on rate limits |
| `https://rpc.labsapis.com/mainnet/arc` | — | returns ASCII-art, not JSON. The `.env.example` warning is correct. |

Head at the start of the run **19,838,645**; at the end **19,840,903**
(2026-09-08T18:35:08Z). Archive state is available: `eth_call` at the launch
block 19,674,581 answers, so launch-time and head-time state are separable.

`eth_getLogs` is capped at **10,000 blocks** — measured, not assumed: a 100,000
window returns `-32614 "eth_getLogs is limited to a 10,000 range"`. The census
below runs 17 windows.

---

## 1. 🔴 THE HEADLINE: n IS NOT 1, AND THE PROMPT'S PREMISE IS FALSE

> *"THIS IS THE ONLY REAL INSTANCE THIS PRODUCT LINE HAS EVER HAD. n = 1."*

**Measured: n = 18.** JOAN is one of eighteen launches on the v4 hooked line,
and it is the OLDEST, not the only.

| Portal | deployed | `tokenCount()` | `launches()` words | in `DEPLOYED.md`? |
|---|---|---|---|---|
| `0x056B278ebB887561249bb05315CEbbb1736CEadF` | 2026-09-07 | 0 | — | yes, superseded |
| `0xfA6d6aB94D60e460e977eFD805d4b7912af607e2` | 2026-09-07 | 0 | — | yes, superseded |
| `0x7A17Ab0106C46C0be30623F3EB7F299CC0058338` | 2026-09-07 18:42:37Z, block 19,674,154 | **1** (JOAN) | **9** | yes — called "the LIVE line" |
| 🔴 **`0xa36c443a797771df82533b8b4a86f0affd970862`** | **2026-09-07 21:01:54Z, block 19,690,658** | **17** | **10** | **NO — documented nowhere in this repo** |

The fourth Portal was deployed **2 hours 15 minutes after JOAN launched** and
has carried every launch since. It is absent from `DEPLOYED.md`, from
`tools/keeper/pads.json`, and from every `.md`, `.json`, `.mjs` and `.sol` in
the tree (`grep -rn a36c443a` → zero hits).

**Its seventeen launches are all real and all trading**, measured as logs
emitted by each token contract between block 19,690,658 and 19,840,903:

| symbol | token | logs | first..last block |
|---|---|---|---|
| POTATO | `0x333a0796…` | 468 | 19,757,147..19,840,675 |
| GARC | `0x6b5092e9…` | 430 | 19,695,262..19,839,165 |
| LOCK | `0x7c216797…` | 338 | 19,696,595..19,839,141 |
| ARK | `0xb1020dad…` | 334 | 19,693,173..19,837,455 |
| 豆 | `0x61bbacb4…` | 225 | 19,693,750..19,837,462 |
| 5042 | `0x65bff4f9…` | 94 | 19,719,091..19,814,575 |
| DIVIDENDS | `0xdb0f22a5…` | 88 | 19,702,029..19,714,026 |
| CURVE | `0xa4824d19…` | 67 | 19,691,833..19,770,037 |
| CASH | `0xdcefd155…` | 21 | 19,759,980..19,795,813 |
| BARC | `0x399bb88d…` | 20 | 19,733,972..19,736,503 |
| 5042 (2nd) | `0x2a2db992…` | 20 | 19,802,065..19,808,109 |
| JERRY | `0x34f80abb…` | 15 | 19,813,467..19,813,714 |
| CFA | `0xbcc9ab98…` | 14 | 19,733,588..19,734,782 |
| SQUIRREL | `0x5aa5bb5f…` | 13 | 19,703,247..19,703,575 |
| RADIUS | `0xb259423e…` | 8 | 19,826,712..19,826,727 |
| ROUNDED | `0x1b86283e…` | 5 | 19,732,791 |
| ELIZABAO | `0xf873a377…` | 5 | 19,823,597 |

**Tokens with any log: 17. With zero: 0.**

**How it was found: not by me — by the keeper.** `keeper.mjs --rehearse` walks
the deployer's nonces rather than trusting its seed file, found the pad at
`0x7d613c63…` nonce 393, and reported it as a PROBLEM. My own object-graph
reader had already concluded "population = 1" from two Portal reads and would
have kept concluding it, because I measured the class *"the v4 hooked line"* as
*"the Portal `DEPLOYED.md` names"*. That is §2 sub-rule 2 exactly: I aimed a
correct instrument at the wrong target. The nonce walk is the positive control
the design already had, and it fired.

---

## 2. ONE — THE OBJECT GRAPH OF THE JOAN LAUNCH

Every row names the read that produced it. Portal
`0x7A17Ab0106C46C0be30623F3EB7F299CC0058338`.

| part | address | read |
|---|---|---|
| token (JOAN) | `0x247d016816e4ccbb2f7c4d510843c6a3b1dd8ef7` | `getTokens(0,50)` → `0x494cfc6c`; also `allTokens(0)` |
| creator | `0xec57c01609cd12813f473e8cbef0e704b2a9fa62` | `launches(token)` word 0 |
| **locker** | `0x1ae36338981ab85027a337e89845336c12d81aeb` | `launches(token)` word 3 |
| **hook** | `0x586824bff783d6e27122c155295a890f223b2044` | `launches(token)` word 4 |
| **splitter** | `0x96192b3f93333d82cecf174b4ea2766fd7f670e3` | `launches(token)` word 5 |
| **reward tracker** | `0xb9df68b8817dbf6ada5a500c4774a8d193d262f4` | `token.rewardTracker()` → `0x6bcb411a` |
| launch config / registry | `0x6b661985cec6ecdebc226fe40d933ae98e130dcc` | `token.launchConfig()` → `0x5293fc6f` |
| PoolManager | `0x8366a39cc670b4001a1121b8f6a443a643e40951` | `token.poolManager()` → `0xdc4c90d3` |
| PositionManager | `0x6049c9a0e26405c0985f9e3685c87d0ae917f82b` | `Portal.positionManager()` → `0x791b98bc` |
| quote asset (USDC) | `0x3600000000000000000000000000000000000000` | `token.quoteAsset()` → `0xfdf262b7` |
| **pool id** | `0x9dda2914b122c5761b3ae2f884726a24c743152cbd350ea2c7c2768b6616dc37` | `Portal.poolIdFor(token,hook)` → `0xb76ae535`; **independently confirmed** by `locker.poolId()` and by the top 25 bytes of POSM `info` |

Token: `name()` **"Joan of Arc"**, `symbol()` **JOAN**, `decimals()` 18,
`totalSupply()` **1e27** = 1,000,000,000 whole tokens. Token, locker and
splitter are all **45-byte** EIP-1167 clones; the hook is a real 4,442-byte
CREATE2 deployment.

### Tick parameters

| field | value | read |
|---|---|---|
| `tickStart` | **−405,400** | `launches()` word 1 |
| `tokenIsToken0` | **true** | `launches()` word 2 |
| `positionId` | **180** | `launches()` word 8 |
| `tickBond` | **ABSENT — the struct has no such field** | `launches()` returns 9 words |
| position `tickLower` | **−405,400** (= `tickStart`) | POSM `getPoolAndPositionInfo(180)` |
| position `tickUpper` | **887,200** | same |
| pool `fee` | 10,000 (1%) | same, `key.fee` |
| pool `tickSpacing` | 200 | same |
| current pool `tick` | **−403,556** | `PoolManager.extsload` of `keccak(poolId ‖ uint256(6))` |
| pool `sqrtPriceX96` | 136,843,199,870,066,961,572 | same |
| pool `liquidity` | 1,575,037,795,897,358,225 | `extsload(base+3)`, agrees with `getPositionLiquidity(180)` |

Single-sided range from `tickStart` to the top of the tick space, exactly as
the design describes.

### Custody — confirmed

`PositionManager.ownerOf(180)` → `0x1ae36338981ab85027a337e89845336c12d81aeb`,
**identical to `launches().locker`**. The locker holds POSM #180.
`locker.positionId()` → `0xb4` = 180, and `locker.poolId()` matches
`poolIdFor()`. Three independent reads agree.

### Hook permission bits — confirmed

Low 14 bits of `0x586824bf…2044` = **`0x2044`**:

| bit | flag |
|---|---|
| 13 | `BEFORE_INITIALIZE` |
| 6 | `AFTER_SWAP` |
| 2 | `AFTER_SWAP_RETURNS_DELTA` |

`hook.REQUIRED_FLAGS()` reads **`0x2044`** live, and
`ArgusV4TaxHook.sol:649` reverts in the constructor unless
`uint160(address(this)) & ALL_MASK == REQUIRED`. The address carries exactly
the permissions its own code requires — measured on both sides, not inferred
from one.

### Where the prompt was right and I was wrong

The prompt's launch-time figures are **correct** and my first check of them was
not. At block 19,674,581 the PoolManager holds
**999,999,999.999999999745830432** JOAN and `0x…dEaD` holds **254,169,568 wei**
— genuine dust. My first pass printed "1,000,000,000" and "0" because I
formatted with `Number(v)/1e18`, and 999999999.999999999745830432 needs more
significant digits than a double carries. **The prompt was right; my formatter
was the defect.** Every balance in this report is now exact integer arithmetic.

Launch transaction, re-derived: **`0x35d289b87a18e645135915e427365fe7e90b5e4c916a91d32c5187c15f1b8fbf`**,
the **only** transaction in block 19,674,581, from `0xec57c016…` to the Portal,
status 1, gas used 3,127,041 at 29.52 gwei, **20 logs** — the prompt's count is
exact. Block timestamp 1788806773 = **2026-09-07T18:46:13Z**, also exact.
Emitters: token 6, Portal 4, locker 2, splitter 2, PoolManager 2, Permit2 2,
hook 1, POSM 1.

One correction the prompt did not state: **`tx.value` is 0 and the creator's
balance at the launch block is 0 — there was no dev buy.** JOAN launched with
the entire supply in the pool and nothing held back.

---

## 3. TWO — WHAT HAS HAPPENED SINCE. NOT ZERO. NOT CLOSE TO ZERO.

Range **19,674,582 .. 19,840,903** — strictly after the launch block, so
launch-transaction logs are excluded.

| address | logs | breakdown |
|---|---|---|
| JOAN token | **192** | 165 `Transfer`, 27 `Approval` |
| reward tracker | **138** | 129 `ShareUpdated`, 9 `Deposited` |
| locker | **9** | 6 `Forwarded`, **3 `FeesCollected`** |
| splitter | **90** | 23 `Paid`, **20 `Distributed`**, 20 `PrincipalParked`, 9 `Netted`, 9 `DividendFunded`, 9 `Burned` |
| hook | **75** | 75 `TaxTaken` |
| Portal | **0** | — (correct: the Portal emits only at launch) |
| PoolManager, `topic1 = poolId` | **78** | **75 `Swap`**, 3 `ModifyLiquidity` |

### Answers to the four questions as asked

- **Has a single swap occurred?** **75 swaps.** First 19,674,645
  (2026-09-07T18:46:46Z — 33 seconds after the launch); last 19,814,522
  (2026-09-08T14:55:11Z). Five distinct senders: `0x4fca4a51…` ×55,
  the splitter itself ×9 (its own netting swaps), `0xa130577e…` ×7,
  `0xfea2a3be…` ×3, `0x00000000e91fc5…` ×1. Gross flow
  1,137,003,051.51 JOAN and 5,235.996977 USDC.
- **Has any fee accrued to the locker's position?** **Yes, and it is still
  accruing.** Three collects have already harvested 5,067,981.24 JOAN and
  27.505236 USDC. Simulating `collect()` by `eth_call` right now returns a
  further **202,889.703582952925148970 JOAN + 0.010667 USDC** pending.
- **Has `collect()` ever been called?** **Three times**, all direct calls to the
  locker: block 19,683,057 by the creator `0xec57c016…`; blocks 19,713,968 and
  19,758,501 by `0x94526a5fb9d18545ff1767c8a6ffd3ef1c716b6c`.
- **Has `distribute()` ever been called?** **Twenty times.** Once by the
  deployer `0x7d613c63…` (block 19,684,037) and **nineteen times by
  `0x94526a5f…`** on a steady ~7,400-block cadence, most recently block
  19,837,434 — i.e. something is running a keeper against this line right now.

### Where the money went

| destination | amount |
|---|---|
| treasury `0x934dea9a…` | 10.202415 USDC + 1,104,363.799333786317987144 JOAN |
| creator `0xec57c016…` | 13.203200 USDC |
| burned to `0x…dEaD` | **22,146,544.877856232744208734 JOAN** (9 `Burned` events) |
| dividends funded | 33.008006 USDC (9 events) |
| hook took, lifetime | 6,099,159.569267476924241989 JOAN + 74.532184 USDC (75 `TaxTaken`) |

**Cross-check that closes:** 22,146,544.877856232744208734 burned +
254,169,568 wei of launch dust = **22,146,544.877856232998378302**, which is
`balanceOf(0x…dEaD)` at head **to the wei**. The burn accounting reconciles.

### Positive control — the same instrument on the v3 line's ARCASH

Same `countLogs()`, same endpoint, same 10,000-block windows, same run:

| address | logs | breakdown |
|---|---|---|
| ARCASH token `0x0bffa97f…` | **690** | 565 `Transfer`, 97 `Approval`, 28 other |
| ARCASH locker `0x0cdd2ef3…` | **161** | **51 `FeesCollected`**, 75 + 35 other |
| ARCASH v3 pool `0x7dbcec05…` | **353** | **251 `Swap`**, 51 `Burn`, 51 `Collect` |

The instrument returns large non-zero counts on a line known to have volume,
and large non-zero counts on JOAN. **There is no zero in this section to
defend.** The one place the run *did* fail — a rate limit mid-control — the
tool raised `COULD NOT MEASURE` and exited non-zero rather than reporting a
zero, which is the behaviour that matters.

---

## 4. THREE — THE KEEPER IN `--rehearse` AGAINST JOAN

`ARC_RPC_URL=https://rpc.arc-scan.org node tools/keeper/keeper.mjs --rehearse`,
at block 19,839,865, gas 40.00 gwei. Not armed: `--rehearse` refuses to combine
with `--send` at parse time, no `Armed` object is constructed, and the `send`
function is never reached. `rpc: 676 calls, 70 rate-limited, 0 transport
failures`. **Exit code 1** (`return problems.length > 0 ? 1 : 0`).

### What it would have sent

It planned **two** sends across the whole chain, and **neither is on JOAN's
locker**:

| # | action | to | calldata | gas | cost |
|---|---|---|---|---|---|
| 1 | `collect` (ARGUS, v3) | `0x52aecd78ce71a40f8ddee8db02b63ae9f6ef62f3` | `0xe5225381` | 266,263 | 0.010650 USDC |
| 2 | `splitter-distribute` (**JOAN**) | `0x96192b3f93333d82cecf174b4ea2766fd7f670e3` | `0xe4fc6b6d` | 116,300 | 0.004652 USDC |

Literal rehearsed command for the JOAN one:

```
cast send 0x96192b3f93333d82cecf174b4ea2766fd7f670e3 0xe4fc6b6d --rpc-url "$ARC_RPC_URL" <signer>
```

Its stated reason is the interesting part, and it is honest about its own
blind spot:

> no NEW revenue, but 0.000007 USDC and 0 token units of PRINCIPAL are parked
> from a liquidity add that failed earlier, and re-running `distribute()` is the
> only thing that ever moves them. It returns (0,0) while doing so, which is why
> this row is not "nothing to do". … the re-simulation CANNOT tell an unchanged
> parked principal from one another keeper has already delivered. Sending:
> losing that race costs gas, not money.

**JOAN's `collect()` was held, correctly**: harvest 0.010667 USDC against a
gas cost of 0.010844 USDC — *"harvest 10667000000000000 wei is below its own
gas cost 10844640000000000 wei"*. It declines to spend more than it collects.
It also correctly held `syncDeposit` on JOAN's tracker, which answered
`NothingDeposited()`.

### What the rehearsal gets wrong

Four things, in descending order of consequence.

1. 🔴 **Its economics for JOAN are quote-only, and JOAN's revenue is
   overwhelmingly in TOKEN.** The row prints
   *"harvest 0.010667 USDC + 202889703582952925148970 token units, which
   `collect()` BURNS (unpriced here)"* and then compares only the **USDC** leg
   against gas. Measured against the chain, the token leg is not a rounding
   detail: across three real collects the locker harvested **5,067,981 JOAN
   against 27.5 USDC**, and the splitter has burned **22.1M JOAN**. The keeper
   is holding a crank as uneconomic on the basis of the smaller of the two legs
   while declaring the larger one unpriced. It states this limitation plainly —
   it is a known gap, not a hidden one — but on the hooked line the gap is the
   dominant term, and this is the first launch where that could be seen. The
   `--max-idle` band it prints for JOAN is likewise computed with no accrual
   rate at all, unlike the v3 rows which carry a measured USDC/hour.
2. 🔴 **Its model of the line is right and its map of the line is wrong.** It
   classified `0xa36c443a…` as `v4hooked` and then raised 17 problems reading
   *"launches() returned 10 words; a v4hooked pad must return 9"* — one per
   launch. The nine-word shape is hard-coded from the one hooked Portal anyone
   wrote down, so the moment a fourth Portal shipped with `tickBond`, every
   launch on it became unreadable and none of its lockers or splitters is
   planned at all. **17 live launches are invisible to the keeper's action
   planner.** The discovery layer is doing its job perfectly; the decoder
   behind it assumes the struct is a constant of the line rather than a
   property of a Portal.
3. ⚠️ **It has never seen a hooked launch's second stage under contention.**
   `pads.json` records this pad was verified "at head 19,676,281 … both cranks
   planned, exit 0" — 1,700 blocks after launch, before any crank had run. Since
   then `0x94526a5f…` has taken 19 of the 20 `distribute()` calls, so on the one
   live hooked launch this keeper has essentially always lost the race, and its
   `distribute` recheck cannot detect that (its own note above). The 20
   `PrincipalParked` events beside 20 `Distributed` say the parked-principal
   retry has been firing repeatedly without clearing.
4. ⚠️ **`--holders` was not run**, so nothing in this rehearsal exercised the
   reward-distribution path, and the tracker's 129 `ShareUpdated` / 9
   `Deposited` events are unexamined by it. That is a deliberate default, not a
   defect, but it means the rehearsal covers the LP-fee half of the product and
   not the holder-reward half.

---

## 5. FOUR — `contracts-ark/DEPLOYED.md`, LINE BY LINE

Twenty-six checkable live-state claims about the hooked line. **Twenty-two
hold, three are contradicted, one is not a live-state claim.**

The prompt's prior — *"the last time this file's live-state claims were
checked, five of five were wrong"* — **does not reproduce.** The addresses, the
code hashes and the immutables are accurate. What is wrong is confined to the
file's narrative claims about *what is happening* and *what exists*, and one
transcribed number.

### Holds (22)

| claim | evidence |
|---|---|
| six contracts live at the six stated addresses | `eth_getCode` → 820 / 8,700 / 5,242 / 7,745 / 17,436 / 24,202 bytes |
| runtime extcodehashes `0x8a54129f…`, `0x010f60c5…`, `0x068639bb…`, `0x600118df…`, `0x1cb177e4…`, `0x4e6f7b21…` in that order | all six `keccak256(runtime)` match, in order |
| `treasury()` = `0x934DEA9A…` | `eth_call 0x61d027b3` |
| `treasuryBps()` = 1000 | `eth_call 0x4dc10ea1` |
| `MAX_TAX_BPS()` = 1000 | `eth_call 0x2c597de9` |
| `devBuyMaxBps()` = 10000 | `eth_call 0x054accd8` |
| registry = `tokenImpl().launchConfig()` = `0x6B661985…`, never hardcoded | two chained `eth_call`s |
| deployed at block 19,674,154 | binary search on `eth_getCode`: first block with code is **exactly 19,674,154**, 2026-09-07T18:42:37Z |
| `0x056B278e` `tokenCount()` = 0 | `eth_call` → 0 |
| `0xfA6d6aB9` `tokenCount()` = 0 | `eth_call` → 0 |
| `0x7A17Ab01` is "live" | `tokenCount()` → 1 |
| hook permission mask is `0x2044` | low 14 bits of the live hook address; `REQUIRED_FLAGS()` agrees |
| treasury is an EOA | `eth_getCode` → `0x` |
| treasury is reachable / holds a balance | 543.064809 USDC at head, up from 368.578983 at deploy |

### Contradicted (3)

1. 🔴 **"Nothing is cranking. … `swapBack()`, `dispatch()`, `collect()` and
   `distributeDividend()` … only happen because something sends them.
   `tools/sweep.mjs` does this and has never run for real. Until it does, tax
   accrues as tokens inside each token and LP fees accrue inside the position:
   nothing is lost, nothing is paid, and from outside it looks like a plain
   token."**
   Every clause of the last sentence is false for JOAN. The locker has emitted
   9 logs and the splitter 90 since launch. `collect()` has run three times and
   `distribute()` twenty. 22.1M JOAN has been burned, 33.0 USDC of dividends
   funded, and 10.2 USDC + 1.1M JOAN paid to the treasury with 13.2 USDC to the
   creator. Something has been cranking on a fixed cadence for a day. *(The
   mechanism claim — that these are permissionless and need a sender — is
   correct; the state claim is stale.)*

2. 🔴 **"🔴 NOT YET DEPLOYED — the hook the BOND MILESTONE requires … bound to
   Portal: NOT YET DEPLOYED."**
   It is deployed. Portal `0xa36c443a…` went live 2026-09-07T21:01:54Z, its
   `launches()` returns the **10-word** struct with `tickBond`, and its per-launch
   hooks answer `bondTick()` — e.g. CURVE's hook reads `bondTick()` = **376,400**
   and `bonded()` = **false**, where JOAN's hook reverts on both selectors. The
   shipped Portal runtime is **24,324 bytes, EIP-170 margin 252**; the file's own
   table predicted 24,355 / 221 for this shape, so even the size forecast is
   superseded by 31 bytes. **Zero `Bonded` events have fired chain-wide**, so no
   launch has yet crossed its milestone — the mechanism is live and untriggered.

3. ⚠️ **"holding 360.4 USDC at deploy time."**
   The measured balance is **368.578983 USDC**, and it is flat at that value
   across blocks 19,674,000 through 19,674,581 — there is no nearby block at
   which 360.4 was true. A small transcription error; the surrounding claim
   (EOA, holds a balance, therefore provably able to receive) holds.

### Not a live-state claim (1)

- *"A trader pays at most 11%"* — `totalFeeBpsOf` on JOAN reads `onBuy=200`,
  `onSell=400`, i.e. 2% and 4%. That is consistent: the 1100 is the **ceiling**
  (`MAX_TAX_BPS` 1000 + 100 bps LP fee), both of which are separately verified
  above. JOAN simply does not sit at the ceiling. Nothing to contradict.

### The claim the file does not make, and should

`DEPLOYED.md` has no entry at all for `0xa36c443a…`, the Portal that has
carried **17 of the line's 18 launches**. The section it does have is titled
*"🔴 THE LIVE v4 HOOKED LINE"* and names a Portal that has taken one launch and
none since. `tools/keeper/pads.json` has the same gap, and says so out loud on
every run — which is exactly how this was found.

---

## 6. WHAT I REFUSED TO CONCLUDE

- **That the cranker `0x94526a5f…` is ours.** It has sent 19 of 20
  `distribute()` calls and 2 of 3 `collect()` calls on JOAN. I did not find it
  named in the repo and I did not identify it. It could be the fee-keeper
  container, a third party, or the client. `ARC_KEEPER_REMEDIATION.md` notes
  third-party bots already crank ARCASH, so a stranger is entirely plausible.
  **Unidentified, not attributed.**
- **That the bond-milestone hook on `0xa36c443a…` is byte-identical to the one
  `DEPLOYED.md` forecasts** (`0x9c0e9a3e…`, 6,109 bytes creation code). I did
  not verify that: the documented hash is over creation code *without*
  constructor args, and what is on chain is runtime code from a CREATE2 *with*
  args. Comparing them needs the creation code recompiled at solc 0.8.24 /
  cancun / runs=200, which is a build, not a chain read. What I measured is that
  the deployed hooks **have the bond feature** (`bondTick()` answers), not that
  they are that exact artifact.
- **Why 20 `PrincipalParked` events sit beside 20 `Distributed`.** The pattern
  says a liquidity add is failing and being retried, and the keeper's own text
  agrees, but I did not open the failing path or determine the cause.
- **Any economic judgement about the token leg.** The keeper says "unpriced
  here" and so do I: I report JOAN quantities as quantities. I did not price
  JOAN in USDC and no conclusion here depends on a price.
- **That position #180 has never had liquidity modified.** There are 3
  `ModifyLiquidity` events on the pool since launch; I did not attribute each
  one to a position.

---

## 7. WHERE MY OWN INSTRUMENTS WERE WRONG FIRST

Five, and the order matters: **every one was caught by something in this
repository or by an exact re-measurement, never by my reasoning about my own
output.**

1. 🔴 **I decoded the live `launches()` return against the repository's source
   struct and it threw.** `ArgusV4HookedPortal.sol` at HEAD declares ten fields;
   the deployed Portal returns nine. My reader read one word past the end and
   died with `Cannot convert 0x to a BigInt`. **The crash was the finding** — the
   source in this tree is ahead of the chain — but I had written the decoder
   from the `.sol` file rather than from the return, which is the document-over-
   chain error the prompt warns about, committed in the first five minutes.
2. 🔴 **I said "n = 1" from two Portal reads and it was 18.** I measured the
   population of the Portal instead of the population of the line. The keeper's
   deployer-nonce walk found the missing Portal; my instrument had no path to.
   This is the largest error of the run and it would have survived the whole
   report if I had not run task THREE.
3. 🔴 **I formatted exact wei through a float and contradicted a correct
   prompt.** `Number(999999999999999999745830432n)/1e18` prints
   `1,000,000,000`, so I briefly had the launch supply and the dEaD dust both
   wrong and was about to report the prompt as mistaken. Caught by re-printing
   as integer strings.
4. ⚠️ **My main-guard compared `import.meta.url` to `process.argv[1]` and the
   script silently did nothing.** This tree lives under `Agent Mac`; the URL
   percent-encodes to `Agent%20Mac` and never matches. The repo documents this
   trap in three separate places, including at the top of `keeper.mjs`, and I
   walked into it anyway. **A no-op that exits 0 is the failure mode this whole
   codebase is written against.** Fixed with `fileURLToPath`.
5. ⚠️ **I mis-computed the head block by hand** (`0x12eb5fe` read as 19,846,142;
   it is 19,838,462) and **I read the keeper's exit code off a pipe**, so a
   `tail` exit of 0 masked the keeper's real exit of 1. Both are the same shape:
   trusting an intermediary instead of the thing itself.

One thing that went right and is worth recording: **the census tool's refusal
to report a zero it could not measure.** When `rpc.arc-scan.org` rate-limited
mid-control it raised `COULD NOT MEASURE window 19804582-19814581` and exited
non-zero, rather than printing a smaller number. Had it swallowed that, the
ARCASH control would have under-reported and the JOAN comparison with it.

---

## 8. FILES

- `contracts-ark/tools/measure-joan/rpc.mjs` — endpoint helper; classifies
  "the node answered" against "I could not ask", fails over between the two
  working endpoints.
- `contracts-ark/tools/measure-joan/graph.mjs` — task ONE; object graph,
  decoded against the **returned word count**, not against the source struct.
- `contracts-ark/tools/measure-joan/posm.mjs` — POSM #180 custody, pool key,
  slot0 via `extsload`, exact-integer balances.
- `contracts-ark/tools/measure-joan/census.mjs` + `run-census.mjs` — task TWO;
  windowed log census with the ARCASH positive control in the same run.
- `contracts-ark/tools/measure-joan/cranks.mjs` — who cranked, when, how much.
- `contracts-ark/tools/measure-joan/verify-deployed-md.mjs` — task FOUR;
  prints HOLDS / CONTRADICTED per claim with the read beside it.

Nothing in this directory can send: there is no signer, no private key read, no
`eth_sendRawTransaction` and no `cast send` anywhere in it.
