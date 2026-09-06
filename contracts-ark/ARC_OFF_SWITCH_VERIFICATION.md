# Verification of the remediation of `ARC_OFF_SWITCH.md`

Subject of this verification: `remediate/arc-off-switch` at
`1b0d804c84423720c696c6b3558eec04e112ba7e`, in the clone
`~/Desktop/Agent Mac/argus-token` (`iRedFox/ArgusPad`), against Arc mainnet 5042.

Chain of custody:

| stage | branch | commit |
|---|---|---|
| the measurement | `measure/arc-off-switch` | `3cd47cf` |
| the audit (11 findings) | `audit/arc-off-switch` | `e39496f` |
| the remediation | `remediate/arc-off-switch` | `1b0d804` |
| this verification | `close/arc-off-switch` | head of this PR |

Read-only. No transaction was sent, no key was used, nothing was deployed. Nothing
under `src/`, `test/` or `tools/` was modified. `git status --porcelain` shows only
this file and the PR body.

**STATUS: the remediation holds. Both findings it closed by declaring an instrument
wrong — F2 and F3 — were re-derived here from scratch and both reproduce exactly;
in F2's case the instrument really was the thing that diverged, and §6.7 stays
struck. All eleven dispositions were checked against the code and the chain rather
than against the report's description of them, and every figure reproduces. Four
observations of this verification's own are recorded in §5; one of them
(V-1) should be fixed before §5 is forwarded to the client, and it is one clause.**

---

## 0. Instrument

| property | measured here |
|---|---|
| RPC | `https://rpc.arc-scan.org` |
| `eth_chainId` | `0x13b2` = **5042** |
| primary pin | **19,394,800** — the subject's and the remediation's own pin |
| pin block hash | `0xd71f944f52658e076423f1b4037f925a1e8e60ccade2773788cb8febc73cd21f` |
| pin timestamp | 1,788,665,123 = 2026-09-06 03:25:23 UTC |
| second pin hash | `0x0e55410b8bb252b592e178ca3d697e95edd206b5a5cb7411044eda585fe5ac02` (19,426,000) |
| chain head at the close of this work | **19,439,409** (2026-09-06 09:41:52 UTC) |
| block 1 timestamp | 1,778,853,531 = 2026-05-15 13:58:51 UTC |
| implied rate | 113.6-day chain, **170,789 blocks/day** |

Both pin hashes reproduce the subject's and the remediation's byte for byte, so all
four documents read the same chain state.

**The archive-depth control re-run, because every other number rests on it.** The
discriminating reads — ones whose answer *changes* with depth — reproduce exactly:

```
0x3600…0000.totalSupply()   @1 1.0000e10  @5M 3.9758e12  @10M 4.6670e10
                            @15M 8.7795e12  @pin 4.3593e12
deployer nonce              @15M 204  @18,298,471 282  @18,298,472 287  @pin 355  @head 356
```

**Two of the subject's §0 instrument claims re-run.** JSON-RPC batching works (a
two-call batch returned two results). Topic0 OR-arrays work and are additive:
`OR{TokenCreated_9param, 0x3db8d3d2…, CurveOpened}` over block 18,819,901 returns
**2 logs / 2 distinct topic0**, exactly as §0 states, and `0x3db8d3d2…` alone
returns 0. ⚠️ *§0 does not name which three topics it used; this reproduction
required inferring the set. See V-4.*

**Controls.** Where a measurement below is an absence, a positive control is stated
beside it. Where a control failed, the result is reported as a non-result.

---

## 1. F2 — re-derived in full. The repo was never wrong.

**The remediation's claim: the chain emits `0x875522b0…`, which is keccak of the
source's own nine-parameter `TokenCreated`; the audit's "source-derived"
`0x3db8d3d2…` is an eight-parameter signature that exists nowhere; and
`launchDates.ts` is where that eight-parameter string came from.**

**VERDICT: UPHELD ON MEASUREMENT, five independent ways. §6.7 stays struck.**

### 1.1 Both hashes, computed here, by two routes

`src/ArgusPortal.sol:252-262` declares **nine** parameters — counted line by line:
`252` is `event TokenCreated(`, `253`–`261` are the nine parameters, `262` is `);`.

```
$ cast keccak "TokenCreated(address,address,string,string,address,string,string,string,string)"
0x875522b092d9e19a1de359e4bd218090d582fa521c9733889acf1a5ff1941255
$ cast keccak "TokenCreated(address,address,string,string,address,string,string,string)"
0x3db8d3d2cf074394fe1c6deb7f1ae2144d4f517fec9f8eb5a945beebbc03e117
```

`cast sig-event` on the declaration text, as a second route, returns the identical
pair. The remediation's two hexes are correct.

### 1.2 The topic pulled off the chain — from a pad the remediation did not use

The remediation read its topic off the log emitted by `0x0F1C7Cb2…` at block
18,819,901. This verification read it off the **live pad `0xBed9880A…246C`**
instead, and did so **with no topic filter at all**, so the topic was discovered
rather than looked up:

1. Binary search on `eth_getCode` puts the live pad's first code at block
   **19,056,397** (0 B at 19,056,396, 16,176 B at 19,056,397), timestamp
   2026-09-04 03:50:20 UTC.
2. `eth_getLogs` on that address, 19,056,397 → 19,200,000, **no `topics` field**,
   0 uncovered ranges: 4 logs, 4 distinct topic0.
3. One of them is `0x875522b092d9e19a1de359e4bd218090d582fa521c9733889acf1a5ff1941255`,
   at block **19,124,882**, tx `0xe26d110ee454d272bb59bdd8ffff5a2434d3e2049dc031027a2d0f4602749618`,
   timestamp 2026-09-04 13:28:08 UTC.

**The topic the chain emits is keccak of the nine-parameter signature this repo's
source declares.** Read from a second pad, by a method that could not have found it
if it were not there.

### 1.3 The 17-word discriminator, decomposed by hand

The log at 18,819,901 carries 17 data words. Laid out against the nine-parameter
ABI, every word is consumed and the last offset lands exactly on the last word:

| word | value | role, nine-parameter layout |
|---|---|---|
| w0 | 224 | offset(`name`) |
| w1 | 288 | offset(`symbol`) |
| w2 | `0x6A3bAcAa…1e02` | `pool` (a head slot, not an offset) |
| w3 | 352 | offset(`imageURI`) |
| w4 | 448 | offset(`website`) |
| w5 | 480 | offset(`twitter`) |
| w6 | 512 | offset(`telegram`) |
| w7–w8 | 5, `"Argus"` | `name` |
| w9–w10 | 5, `"ARGUS"` | `symbol` |
| w11–w13 | 53, `ipfs://QmSr2v…D1ww` | `imageURI` |
| w14 | 0 | `website` |
| w15 | 0 | `twitter` |
| w16 | 0 | `telegram` |

Head = 7 words = 224 bytes, which is exactly where `offset(name)` points. Under the
**eight**-parameter layout the head is 6 words and w6 is not a head slot at all:
the five string offsets still resolve to w7/w9/w11/w14/w15, so the payload decodes
without error — but **w6 and w16 are never read**. 17 consumed vs 15 consumed.

The remediation's caveat is also correct and was checked: ABI *decoding* does not
discriminate; the word count and the topic hash do.

### 1.4 The error's origin, read verbatim

`ark-web/lib/launchDates.ts:30-45` reads, in full:

> *"VERIFIED AGAINST THE CHAIN, NOT DERIVED FROM THE SOURCE, and the two disagree.
> keccak256 of the signature as written in contracts-ark/src/ArgusPortal.sol -
> `TokenCreated(address,address,string,string,address,string,string,string)` - is
> 0x3db8d3d2…"*

That is the **eight**-parameter string attributed to a source file that declares
nine. Its constant is nonetheless right:
`TOKEN_CREATED_TOPIC = "0x875522b092d9e19a1de359e4bd218090d582fa521c9733889acf1a5ff1941255"`.
The file behaves correctly and only its stated reason is wrong — a comment fix, as
§6.10 records. **The audit's §1.4 cited this comment as independent confirmation of
a divergence; it is where the divergence claim came from.**

### 1.5 The launch selector, from the build output and from the chain

```
$ jq -r '.methodIdentifiers|to_entries[]|select(.key|startswith("launch"))' out/ArgusPortal.sol/ArgusPortal.json
a3aeecb3  launch((string,string,uint256,uint256,uint256,(uint16,uint16,uint16,uint16,uint16,address,uint32,uint96)),(string,string,string,string),bytes32)
```

The real ARGUS launch transaction's calldata begins `0xa3aeecb3`, so the build
output and the chain agree. `0xbc66e59e` appears nowhere in the repo except inside
the two documents that discuss it being wrong.

### 1.6 The decisive counter — the differ, re-implemented from scratch, with both controls

A byte-for-byte diff of each artifact's `deployedBytecode.object` against
`eth_getCode` at the pin, classifying every differing byte as inside a span the
artifact's own `deployedBytecode.immutableReferences` declares, inside the CBOR
metadata trailer, or **unexplained**:

| contract | nonce | address | artifact | chain | differing | in immutables | in metadata | **unexplained** |
|---|---|---|---|---|---|---|---|---|
| `ArgusFeeLocker` | 336 | `0xc247e34B…0570` | 5,006 B | 5,006 B | **0** | 0 | 0 | **0** |
| `ArgusDividendTracker` | 335 | `0x9EC65ea6…4D34` | 7,392 B | 7,392 B | **0** | 0 | 0 | **0** |
| `ArgusTaxToken` | 333 | `0x59466aC3…644F` | 11,166 B | 11,166 B | 32 (1 run) | 0 | 32 | **0** |
| **`ArgusPortal`** | 337 | `0xBed9880A…246C` | 16,176 B | 16,176 B | 460 (30 runs) | 428 (29 runs) | 32 (1 run) | **0** |

Reproduces the remediation's table exactly, including "460 in 30 runs, 29 immutable
runs, 1 metadata run, zero unexplained".

*Control A — can the differ see an unexplained byte?* XOR one byte of the deployed
Portal code at offset 100 (outside every declared immutable span and outside the
trailer): **461 differing bytes in 31 runs, 1 unexplained.** Fires.

*Control B — can it tell two contracts apart?* The Portal artifact against the
other pad `0x0F1C7Cb2…` (16,048 B): **size mismatch**, not a match. Fires.

*The immutables recovered from the deployed bytes*, all ten, against `eth_call`:

```
0xf0db7b58…3918  = v3Factory()          0x59466ac3…644f  = tokenImpl()
0x39654a85…1377  = positionManager()    0xe6300111…c26c  = processorImpl()
0x934dea9a…0705  = treasury()           0x9ec65ea6…4d34  = trackerImpl()
0xc247e34b…0570  = feeLockerImpl()      0x64 = 100 · 0x03e8 = 1000 · 0x2710 = 10000
```

**This working tree compiles to the deployed live pad exactly. There is no
source/bytecode divergence in this repo.** F2 is closed by measurement.

---

## 2. F3 — nine on-chain collections, re-pulled, and the corrected arithmetic checked

**VERDICT: UPHELD, and the sweep was re-run more completely than the remediation ran
it. The corrected split is right as a number. One word in its explanation is not.**

### 2.1 The sweep, with no topic filter

Arc serves archive state from genesis (§0), so there is no depth excuse and none was
taken. The ARGUS locker `0x52AeCd78ce71a40f8DDEE8DB02b63aE9f6ef62F3` was swept
**18,800,000 → 19,426,000, 63 ranges, 0 uncovered, and with no `topics` field at
all**, so the classification below is a partition of everything that contract has
ever emitted rather than a filtered view of it:

| topic0 | event | count |
|---|---|---|
| `0x617372bc…` | `Initialized(address,address,address,uint16)` | 1 |
| `0x53821de7…` | `PositionBound(uint256,address,address)` | 1 |
| `0x2e4fb607…` | `FeesCollected(address,uint256,uint256)` | **9** |
| `0x330117c0…` | `QuotePaid(address,uint256)` | **18** |
| `0xc16f2a60…` | `TokenFeesBurned(uint256)` | **9** |
| | **total** | **38 — every log accounted for, zero unexplained** |

`QuotePayFailed`, `TokenBurnFailed` and `QuoteClaimed` are **absent**, which is what
makes 18 = 9 × 2 mean "every push succeeded" rather than "some were parked".

The locker was itself derived independently, from the `PartsDeployed` log in the
ARGUS launch transaction, rather than read out of the report.

### 2.2 The nine collections

`quoteIsToken0()` = `true`, so `amount0` is the quote leg.

| # | block | caller | quote (6dp) | token (18dp) |
|---|---|---|---|---|
| 1 | 18,896,963 | `0x7d613c63…` client | 336,413,750 | 5,056,539,064,709,848,976,336,718 |
| 2 | 18,965,845 | `0x7d613c63…` client | 51,360,202 | 676,060,957,013,908,535,724,108 |
| 3 | 19,011,052 | `0x7d613c63…` client | 55,125,396 | 282,333,503,280,235,127,838,676 |
| 4 | 19,042,902 | `0x934dea9a…` treasury | 14,791,616 | 219,328,919,243,804,960,866,069 |
| 5 | 19,155,282 | `0x7d613c63…` client | 43,695,064 | 264,834,560,192,193,650,192,838 |
| 6 | 19,230,210 | `0x7d613c63…` client | 22,963,583 | 260,418,149,167,100,639,442,126 |
| 7 | 19,313,887 | `0x7d613c63…` client | 32,489,781 | 99,254,946,383,572,360,003,427 |
| 8 | 19,356,709 | **`0x54baabad…babdb`** | 13,739,389 | 46,917,904,209,497,914,614,706 |
| 9 | 19,385,372 | **`0x54baabad…babdb`** | 13,198,420 | 78,558,761,317,914,020,574,104 |

| | measured here | remediation |
|---|---|---|
| quote collected | **583,777,201** = 583.78 USDC | 583.78 USDC ✓ |
| → `treasury` | 58,377,717 = 58.38 USDC | 58.38 ✓ |
| → `creator` | 525,399,484 = 525.40 USDC | 525.40 ✓ |
| → anyone else | **0** | 0 ✓ |
| token collected | **6,984,246,765,518,076,185,592,772** | identical ✓ |
| `TokenFeesBurned` to `0x…dEaD` | **6,984,246,765,518,076,185,592,772** | identical ✓ |
| burned == collected | **true, to the base unit** | ✓ |

`sum(QuotePaid) == sum(quote leg) × 1e12` holds exactly, so nothing was parked and
nothing leaked between the two views.

**The crank caller.** `0x54baabad1a2ccdd97dc72c9acd2e4d6077bbabdb`:
`eth_getTransactionCount` at the pin = **2**, `eth_getCode` = empty. Two
transactions ever sent on Arc, and both are these cranks. Confirmed.

**The source.** `_splitQuote` (`ArgusFeeLocker.sol:348`) splits `quoteUsdc6` only;
`_burnTokenSide` (`:413`) reads the locker's whole token **balance** and transfers
it to `ArgusConstants.DEAD` = `0x…dEaD` (`src/types/ArgusTypes.sol:142`). There is
no branch in it that pays anyone. `treasuryBps` reads **1000** on **both** lockers.

### 2.3 The corrected arithmetic — checked, not just re-read

The remediation caught its own instrument error here: a first pass computed
`Number(t*10000n/tot)/100`, which floors, and printed **9.99% / 90.01%**; it
reported the correct figure as **10.00000% / 90.00000%**, *"exactly `treasuryBps =
1000`, as the contract says it should be."*

Recomputed here three ways from the nine on-chain amounts:

```
floored integer  (t*10000n/tot)/100      ->  9.99% / 90.00%     (reproduces the artifact)
floating point    t/tot*100              -> 10.00000% / 90.00000%
exact rational    tre*10000n == tot*1000n -> FALSE
```

**The contract's model, reproduced independently:** `treasury = Σ floor(qᵢ × 1000 /
10000)` = **58,377,717**, which equals the measured on-chain total exactly. So the
remediation's correction is right: the **9.99% was a display artifact of integer
flooring in the reporting code, not a property of the contract**, and the client's
contract is not off by a basis point.

⚠️ **But it is not "exactly 1000 bps" either, and the word "exactly" is doing more
work than the numbers support.** Exact 10% of 583,777,201 is 58,377,720.1; the
treasury received 58,377,717. The shortfall is **3.1 units of 1e-6 USDC**, and the
realised share is:

```
treasury  9.9999994690 %
creator  90.0000005310 %
```

Two of the nine amounts are exact tenths; seven are not, and `_splitQuote` floors
the treasury half and hands the remainder to the creator — which the source says on
purpose (`ArgusFeeLocker.sol:353-354`: *"Remainder, not a second multiplication:
rounding can only ever go to the creator"*). **The figure is correct at every
precision it is printed at (10.00% and 10.00000%); the claim of exactness is not.**
Recorded as V-3; it is in the remediation, not in §5, so it does not reach the
client.

---

## 3. The other nine findings, verified against the code and the chain

Each row below was checked against the artifact it names, not against the
remediation's description of it.

### F1 — §5 spoke for three pads where §1–§3 measured two

**UPHELD, verified. Every cell re-measured on the contract it names.**

CREATE derivation from the deployer key, re-run here (`cast compute-address`):

```
nonce 286 -> 0x31198FF00ADE358Ce533e8eA728e25E4810d5756   ✓
nonce 323 -> 0x0F1C7Cb26D6cD36BD4189E41947658b39437587A   ✓
nonce 337 -> 0xBed9880A0ba12722ba4b8791c0B6F8c74338246C   ✓
CONTROL nonce 336 -> 0xc247e34Bd84B078B15070142d9E3Df088d800570  (not a pad) ✓
```

Dispatch surface by call, at the pin — the three-way `argusFeeBps`/`arkFeeBps`
split is the positive control and it fires on every column:

```
                  n286 (15,923 B)   n323 (16,048 B)   n337 (16,176 B)
owner()           revert            revert            revert
paused()          revert            revert            revert
transferOwnership revert            revert            revert
treasury()        0x934dea9a…       0x934dea9a…       0x934dea9a…
tokenCount()      0                 1                 1
argusFeeBps()     revert            100               100
arkFeeBps()       100               revert            revert
lockerTreasuryBps 1000              1000              1000
```

Selector scan over the raw runtime bytes: `owner()`, `paused()`,
`transferOwnership`, `upgradeTo`, `upgradeToAndCall`, `pause()`, `unpause()`,
`setPaused`, `renounceOwnership` **absent from all three**; `0xa3aeecb3` present on
all three. **Twelve setter-family selectors additionally scanned** (`setTreasury`,
`setArgusFeeBps`, `setArkFeeBps`, `setLockerTreasuryBps`, `setDevBuyMaxBps`,
`setFeeRecipient`, `setV3Factory`, `setPositionManager`, `setTokenImpl`,
`setFeeLockerImpl`, `setAdmin`, `initialize`): **absent from all three**, with
`treasury()` and `0xa3aeecb3` present as the reading controls. And the artifact's
own ABI census closes it from the other side: `ArgusPortal` has exactly **three**
non-`view` functions — `launch`, `bond`, `uniswapV3SwapCallback` — and 24 views.

**Stranger replay, re-run: 3 pads × 2 strangers × 4 pins = 24 observations, 24
SUCCESS, no disagreement.** Both strangers verified nonce 0, balance 0, no code at
every pin. Using the document's own salt (`0xde…de`) the six returned addresses
reproduce its published values **digit for digit**:

```
                       from 0x1111…1111                              from 0x2222…2222
n286  0x32b25a6ab56a4d5278f6bed59900dc9769b75df0   0x989b0115c9b86988a9ff0a8fcc50a8e1b6f9552b
n323  0x41d6706d10c534b532563de91b9daa7061087439   0x12ddb062893a4819de5d3f147bf2148ac6b7df80
n337  0xbec258e4c38710c062f1c1def27ef2ea8b501818   0x08a7f160cac9d09bf9dcc1b855f39c6315f4aada
```

All three controls fire on all three pads: (i) `totalSupply` zeroed returns
`execution reverted, data: 0x35be3ac8` = `cast sig 'InvalidConfig()'` — **the raw
revert payload, not just a revert**; (ii) the returned address moves with
`msg.sender`; (iii) `predictToken(address,bytes32)` returns the same six addresses
from a function that does not run the launch.

⚠️ *Instrument note of my own, recorded.* My first replay set the salt to the
**last** calldata word and every call died with `panic: memory allocation error
(0x41)`. The salt is **head word 2** — the third top-level argument, static, ahead
of the two dynamic tuples — so the last word is inside a string's data region and
overwriting it corrupts the ABI. That is a failed instrument, not a result; the
table above is the re-run. It independently confirms §1.3's "the salt word (head
word 2)".

Opcode scan, PUSH-aware, CBOR trailer validated by finding `solc`/`ipfs` before
removal:

| | n286 | n323 | n337 |
|---|---|---|---|
| DELEGATECALL (stripped) | 0 | 0 | 0 |
| SELFDESTRUCT (stripped) | 0 | 0 | 0 |
| SELFDESTRUCT (PUSH-aware, trailer **not** stripped) | **1** | 0 | 0 |

The subject's self-caught false SELFDESTRUCT on `n286` reproduces and strips away.
Detector unit controls all fire: `0x33ff` → SELFDESTRUCT 1; `0x60ff` (PUSH1 data) →
0; PUSH32 full of `0xf4` → 0; an EIP-1167 body → DELEGATECALL 1. Live control:
`0x3600…0000` → DELEGATECALL 1.

Proxy slots: three ERC-1967 + two ZeppelinOS on each of the three pads = **15 reads,
15 zeros**. The slot-convention control fires — the same reader at the same two
ZeppelinOS slots on `0x3600…0000` returns `0xc6ad664a…3ca6` and `0x9005e53e…16e0`.

### F3 — see §2. **UPHELD, re-derived from the chain.**

### F4 — magnitudes

**UPHELD, all re-derived.** `ARGUS.decimals()` = **18**, `totalSupply()` = **1e27
base units = 1,000,000,000 ARGUS**. `collect()` simulated at the pin returns
`(88,616,600 , 46,255,262,341,808,890,506,673)` — the raw return is
`0x…05482e98` / `0x…9cb80b73cfdf602edb1`, matching digit for digit. That is
**88.62 USDC** and **46,255.26 ARGUS**, and **0.004626%** of supply, so §5's "about
0.0046%" is right. `lockerTreasuryBps` = 1000 and `argusFeeBps`/`arkFeeBps` = 100
on all three pads. `ownerOf(6978)` = the ARGUS locker; `ownerOf(7193)` =
`0x0cDD2Ef3…58F5`.

### F5 — the factory and the position manager

**UPHELD, reproduced with every control.** Same `eth_call` state-override
instrument, all three pads, at the pin:

| override | bare launch (`value = 0`) |
|---|---|
| none *(control)* | SUCCESS · SUCCESS · SUCCESS |
| empty override object *(control)* | SUCCESS · SUCCESS · SUCCESS, identical return |
| quote asset `0x3600…0000` → `0xfe` | **SUCCESS · SUCCESS · SUCCESS** |
| `v3Factory` `0xf0dB7b58…3918` → `0xfe` | **REVERT · REVERT · REVERT** |
| `positionManager` `0x39654A85…1377` → `0xfe` | **REVERT · REVERT · REVERT** |
| the pad's own code → `0xfe` *(control)* | `InvalidFEOpcode` ×3 |

**The remediation's recorded instrument failure reproduces exactly.** Run from a
zero-balance stranger, the dev-buy row returns `OutOfFunds` in *both* the intact and
the stubbed cell — the test could not have detected a dependency either way. Re-run
with a balance override on the caller, it separates cleanly: intact **SUCCESS ×3**,
quote stubbed **REVERT ×3**. Reporting that as a failed control rather than as a
result was correct.

`positionManager` was resolved **from the pad itself** (`positionManager()` →
`0x39654a85a4c05127f5fd6ed22caec077a0fb1377`), not taken from the report.

The factory: `owner()` = `0x33F26c5d…51E8`, **171 bytes**, and its code begins
`0x608060405273…600054167fa619486e…` — the `masterCopy()` short-circuit that
identifies a Gnosis Safe proxy. Runtime 24,535 B, DELEGATECALL 0, SELFDESTRUCT 0.
Selector surface as stated: `owner`, `setOwner`, `enableFeeAmount`, `createPool`,
`getPool`, `feeAmountTickSpacing` all PRESENT; `pause`, `unpause`, `paused`,
`setPaused`, `disableFeeAmount`, `renounceOwnership`, `transferOwnership`,
`upgradeTo` all **absent**. `feeAmountTickSpacing(10000)` = **200**.
Position manager: 24,384 B, no `owner()`, `pause()`, `paused()`, `setOwner`,
`upgradeTo` or `transferOwnership`; `multicall(bytes[])` present as the control.

⚠️ **Closed partly by inference, and named as such.** "The owner cannot pause,
cannot remove a pool, cannot turn off the 1% tier" rests on **selector absence in
the runtime** plus the premise the document states — a dispatch entry cannot exist
without its 4-byte constant appearing in the code. The premise is sound *because*
the factory is not a proxy (DELEGATECALL 0, five proxy slots zero), and both of
those were measured here. It is a measurement plus one stated inference, not a
direct test of the owner's powers, and the document is right to say the Safe's
master copy, signer set and threshold were never read.

### F6 — nine files, not two

**UPHELD, and the enumeration was recomputed from the tree rather than read.** Every
git-tracked file was scanned for each of the three pad addresses:

| pads named | count | files |
|---|---|---|
| **exactly two** | **9** | `{n286,n323}`: `DEPLOYED.md`, `tools/checkup.mjs`, `tools/measure/creation.mjs`, `tools/measure/tokens.mjs` · `{n323,n337}`: `ARGUS_INTEGRATION.md`, `argus-abi.json`, `ark-web/lib/arc.ts`, `tools/launch.mjs`, `tools/measure/aggregate.json` |
| exactly one | **8** | `tools/LAUNCH.md`, `ark-web/app/create/page.tsx`, `ark-web/lib/portals.test.ts`, `ark-web/lib/swap.test.ts`, `test/fork/ArgusShadowAcquire.t.sol`, `test/fork/ArgusShadowCrank.t.sol`, `tools/measure/family.json`, `V4_PORTAL_VERIFICATION.md` |
| **all three** | **1** | `contracts-ark/ARC_OFF_SWITCH.md` |

Nine, eight and one — the remediation's three counts, all three exact, both
pairings exact.

**The consequence, verified against the real transaction rather than argued.**
`checkup.mjs:183-186` defines `KNOWN_LAUNCHPADS` with exactly two entries, neither
of them `0xbed9880a…`; `:731` sets `creator = tx.to.toLowerCase()`; `:741` resolves
`KNOWN_LAUNCHPADS[creator] ?? null`. The third-party launch transaction
`0xe26d110e…749618` has `to = 0xbed9880a0ba12722ba4b8791c0b6f8c74338246c`, which is
not in that table, so **`launchpad` resolves to `null`** and a token launched on the
client's own newest pad is reported with no launchpad named. `tools/measure/tokens.mjs`
`PADS` (2 entries) and `tools/measure/creation.mjs` `TARGETS` (5 entries) both omit
it. Confirmed.

### F7 — the front-end remedy

**UPHELD, verified verbatim.** `ark-web/lib/arc.ts:189-198` reads
`NEXT_PUBLIC_ARGUS_PORTALS || NEXT_PUBLIC_ARGUS_PORTAL || NEXT_PUBLIC_ARK_PORTALS ||
NEXT_PUBLIC_ARK_PORTAL || ""`; `:203` falls back to `DEPLOYED_PORTALS` only when
that yields nothing; `:224-229` **throws at module load** on an empty list. None of
the four names is set anywhere in the repo and there is no `ark-web/.env*` file, so
which one is in force on the deployed service is genuinely not determinable from
here. The grep's positive control fires — it finds all four names in `arc.ts`.

### F8 — five privileged roles

**UPHELD, all five re-read at the pin:**

| role | address | code | nonce |
|---|---|---|---|
| proxy admin (ZeppelinOS slot) | `0x9005e53e3ee2f27999f15e7a52c58f804fc716e0` | none | **0** |
| `owner()` | `0xf5a5658b55983e2aa037cac7a8431b510e8a97f4` | none | 3 |
| `pauser()` | `0x51fa31e029abf0ce307bca9ee6bf48aed6345212` | none | **0** |
| `blacklister()` | `0x2a2b7ff330f15f9a8c52af5fec27d775f5138467` | none | **423** |
| `masterMinter()` | `0x5a6e6899ad7387ee1aae23041e3eb29ba11140e3` | **5,346 B** | 1 |
| `rescuer()` | `0x0000…0000` — unset | — | — |

`paused()` **false**, `version()` `"2"`, `symbol()` `"USDC"`, `decimals()` 6.
Implementation `0xc6ad664a…3ca6` is **23,659 B**; the proxy is **1,798 B** total,
**1,745 B** after the 53-byte CBOR trailer, matching §4.1's figure; the proxy admin
EOA's balance is **0.2e18**. Both ZeppelinOS slot preimages were recomputed here
with `cast keccak`.

⚠️ **Closed partly by argument, and named as such.** The step that keeps this from
weakening the conclusion — *"the §4.2 override replaces the entire contract, which
is strictly worse than pause, blacklist or a hostile upgrade"* — is reasoning, not
a measurement. It is sound for the four **contract-scoped** roles. It does not
cover the **blacklister**, whose power acts on the *caller*, not on the contract,
and which §6.11 correctly holds open. That gap is V-1.

### F9 — pad 6

**UPHELD, verified.** `0xe18afd444d6e366459279d2caded3eda066a6fa7.tokenCount()` =
**1**, matching its single swept log. Cross-check across the six pads that expose a
counter, at the pin, against my own independent sweep:

| pad | `tokenCount()` | my sweep |
|---|---|---|
| `0xcad7ee36…9c8b` | 196 | 196 |
| `0x86f7ac9f…890b` | revert | 19 |
| `0x24196cd6…6f29` | 11 | 11 |
| `0xcad2c404…8398` | revert | 4 |
| `0x3ca7bbd5…d3bc` | revert | 2 |
| `0xe18afd44…6fa7` | **1** | **1** |
| `0x0F1C7Cb2…587A` | 1 | 1 |
| `0xBed9880A…246C` | 1 | 1 |
| `0x31198FF0…5756` | 0 | 0 |

**Six pads cross-checked; the single-instrument set is three.** Correct.

### F10 — "changed only the salt"

**UPHELD, verified.** §1.3 now names both changes — the salt word (head word 2) and
`value` set to 0 — says the second removes the dev buy, and cross-references §4.2
for why that matters. §5 says "changed the salt and removed the dev buy". The real
transaction's `value` is `0x22b1c8c1227a00000` = 40e18, so the dev buy was real and
removing it was a material change.

### F11 — single-pin

**UPHELD, verified, and the volatility figure re-derived at all six pins:**

| block | pending quote | pending token |
|---|---|---|
| 19,124,883 | 31.47 USDC | 252,644 ARGUS |
| 19,250,000 | **3.37** | 16,214 |
| 19,356,000 | 13.74 | 46,918 |
| **19,394,800** *(the pin)* | **88.62** | **46,255** |
| 19,410,000 | 133.17 | 126,014 |
| 19,426,000 | **143.70** | 159,320 |

Every one of the twelve figures reproduces exactly. The swing is
143,704,838 / 3,365,959 = **42.6936×**, which rounds to **42.7×** on the raw base
units and on the rounded USDC alike. §6.9 does label everything except the
off-switch verdict provisional.

### The ledger, and whether it is honest

Checked against the audit at `e39496f` finding by finding: **all eleven are UPHELD,
none disputed, none downgraded.** The remediation additionally struck §6.7, which
the audit did not name — a self-initiated consequence of F2, and correct.

**And the divergence claim really is gone everywhere.** Every surviving occurrence
of "diverge", "the two disagree" or "not shaped the way" in the shipped document is
a withdrawal or a correction (`:84`, `:214`, `:242`, `:307`, `:1029`, `:1077`); none
is an assertion. `0x3db8d3d2…` survives only as the wrong answer being named.

### The census, re-run end to end

An independent genesis→pin `eth_getLogs` sweep on `0x875522b0…` alone, no address
filter: **1,940 ranges, 0 uncovered, 235 logs, 8 emitters**, per-emitter counts
`196 · 19 · 11 · 4 · 2 · 1 · 1 · 1` — identical to §2.3, and summing to 235.
`0x31198FF0…` emits nothing, which is why the emitter count is 8 against 9 pads.

§6.1's absence over the six third-party pads also reproduces: **DELEGATECALL 0,
SELFDESTRUCT 0, ERC-1967 implementation slot zero, and no `pause`/`unpause`/
`paused`/`setPaused` selector, on all six**; `0xa3aeecb3` absent from all six, so
their reverts under the client's calldata are signature mismatches and not
permission checks. Two live owners, `0xe740d161…7683` (nonce **8303**) and
`0x0f7972e8…fa7f` (nonce **18**); `owner()` reverts on the other four.

---

## 4. What is still carried, through two layers now

Stated so that "verified" is not read as wider than it is.

1. 🔴 **The width behind "three pads" is a two-layer carry.** Re-derived here: the
   three addresses from the deployer's nonces 286/323/337 by CREATE derivation with
   a firing control, and the emitter set by my own genesis→pin sweep. **Not
   re-derived by the remediation and not re-derived here:** the deployer key's
   closed nonce range 0–354, the classification of all 355 transactions, the CREATE
   closure to level 2, and the pad test over all 1,048 addresses the key has ever
   touched. Those are the audit's, and they are what rules out a *fourth* pad from
   that key. The count of three is not in doubt; the evidence for its
   **exhaustiveness** has now been carried twice without re-measurement.
2. 🔴 **§6.11's blacklist control is a two-layer carry.** "420 of 421 blacklisted
   addresses had nonce 0 at their own blacklist block" is the audit's; the
   remediation carried it, and this verification did not re-derive it either. It is
   the evidence for a **non-result**, so carrying it cannot manufacture a finding —
   but the non-result is load-bearing for V-1 below.
3. **The audit's 39-instance opcode sweep totals.** Six instances were re-scanned
   here (three client pads, the factory, the position manager, the quote proxy) plus
   the six third-party pads = twelve. The remaining count is carried.
4. **`ArgusV4Portal`.** No bytecode exists on 5042, so there is nothing to check the
   source against. Its `launch` selector `0x38af7507` was confirmed from the build
   output and confirmed **absent from all three pads**, with `0xa3aeecb3` present on
   the same bytes as the firing control.
5. **Not measured by anyone, unchanged:** whether Arc will sequence a transaction
   addressed to these contracts (§6.12); whether the blacklister can stop an address
   transacting at all (§6.11); who holds any of the five quote-asset keys; the
   Safe's master copy, signer set and threshold; which `NEXT_PUBLIC_*` name is in
   force on the deployed service; the six third-party pads' launch paths.

---

## 5. Findings of this verification

Four, none of which changes the substantive answer. **V-1 should be fixed before §5
is forwarded**; the rest are recorded.

### V-1 ⚠️ §5's closing sentence sweeps the blacklister into a conclusion §6.11 holds open

§5 ends:

> *"…it carries the standard USDC control set — an upgrade admin, an owner, a
> pauser, a **blacklister** and a minter role, all held by addresses that are not
> yours… and we tested what the strongest of them could reach: with that entire
> contract disabled, a plain launch on your pad still goes through, and only a
> launch with a dev buy fails. **So none of those keys can stop launches on your
> pads either.**"*

The override test replaces the quote-asset **contract**. That models the admin, the
owner, the pauser and the minter, whose powers all act on the contract. It does not
model the **blacklister**, whose power acts on an **account** — and on Arc the gas
token *is* USDC, so a frozen account cannot pay gas for anything, including a
launch. §6.11 says exactly this: *"It is also the only mechanism found anywhere in
this work that could stop a particular person from launching"*, and it is
**UNMEASURED** because its control failed.

So the body carries a condition and the last bolded sentence of the forwardable
paragraph drops it. §5.1 does disclose the omission — *"It does not claim anything
about… whether the quote asset's blacklister could stop a specific person from
transacting"* — but §5.1 is not the part that gets forwarded, and the sentence it is
disclaiming reads, plainly, as the opposite. The scope qualifier that saves it, *"on
your pads"* (meaning *disable the pad*, not *stop a given launcher*), is not a
distinction a client will draw unaided.

**This is the engagement's recorded pattern — a body that carries a condition and a
headline that drops it — in the sentence the client actually reads.** It survived
the audit because the audit was assessing a narrower sentence about one key
(`D#20`, *"So that key cannot stop launches on your pads either"*, marked ✅); the
remediation broadened "that key" to "none of those keys" and the argument behind it
did not broaden with it.

**Fix — one clause, no re-measurement needed:**

> *"…So none of those keys can disable your pads. The one power we could **not**
> bound is the blacklister: Arc's gas token is USDC, so an address it freezes cannot
> pay gas for anything at all — we could not establish whether that is true and we
> are not claiming it is, only that our test does not reach it."*

### V-2 ⚠️ §5 gives the client one environment-variable name out of four

§5 tells him his site reads `NEXT_PUBLIC_ARGUS_PORTALS`, then that he must *"clear
whichever one is actually in force"*. The code reads **four** names in a fallback
chain (`arc.ts:189-193`), and the other three — `NEXT_PUBLIC_ARGUS_PORTAL`,
`NEXT_PUBLIC_ARK_PORTALS`, `NEXT_PUBLIC_ARK_PORTAL` — are never given to him. §2.4
names all four; the client paragraph reduces them to a pronoun. A client who clears
the one name he was given, finds the pads still listed, and has no list to check
next is exactly the failure this finding predicts. **Fix: name all four in §5.**

### V-3 ⚠️ "exactly `treasuryBps = 1000`" is not exact

See §2.3. The realised aggregate split is **9.9999994690% / 90.0000005310%**,
because `_splitQuote` floors the treasury half per collection and the source says
the remainder goes to the creator by design. The printed figures (10.00%, 10.00000%)
are correct; the assertion of exactness is not. Internal to the remediation; **it
does not reach §5**, which states 10/90 as the configured rule and reports the
realised amounts in USDC rather than as a percentage.

### V-4 ⚠️ Three small reproducibility/consistency notes

1. **§5: *"no file in your repo lists all three pads"*** is falsified by this PR.
   §2.4's own enumeration says *"the only file naming all three is
   `ARC_OFF_SWITCH.md` itself"*, and my count confirms it — one file, this one.
   Once the document lands, the sentence is wrong about the repo it is in.
   Fix: *"no file in your repo other than this report…"*.
2. **§0's *"the OR of three topics returned exactly 2 across 2 distinct topic0
   values"*** does not say which three. It reproduces on
   `{TokenCreated_9param, 0x3db8d3d2…, CurveOpened}` and not on the other plausible
   set I tried first; naming the set would make it reproducible as written.
3. **§6.13 puts a paraphrase in quotation marks and attributes it to a source
   line.** `ArgusPortal.sol:603-604` reads *"and it catches a griefer who / created
   and priced this pool between {_grindSalt} and here"*; §6.13 renders it as
   *"a griefer who pre-creates a pool at the predicted address"*. The gloss is
   accurate and the finding is unaffected — but a hand-typed string attributed to a
   source file is the exact shape of F2, in a document whose subject is F2.

---

## 6. Gates

### Test suites, before and after

"Before" = the working tree with the two documents removed, i.e. byte-identical to
`origin/arc-chain` (`git diff --stat origin/arc-chain` empty in that state, verified
in the same run). "After" = `close/arc-off-switch` head. The tree was restored and
`git status --porcelain` verified empty afterwards.

| suite | before (`arc-chain` tree) | after (this branch) |
|---|---|---|
| `forge test --no-match-path 'test/fork/*'` | **471 passed, 0 failed, 0 skipped — 24 suites** | **471 passed, 0 failed, 0 skipped — 24 suites** |
| `ark-web` — `npm test` (`tsx --test`, 14 files) | **513 tests, 492 pass, 0 fail, 21 skipped — 86 suites** | **513 tests, 492 pass, 0 fail, 21 skipped — 86 suites** |

Identical, which is the expected result: the change is two markdown files and
touches nothing executable. `forge` 1.7.1. Fork suites were **not** run — they need
`ARC_RPC_URL` and send read-only calls against live Arc; nothing in this change can
affect them and they are outside this pass.

### Tree integrity

Changed set against `origin/arc-chain` (`4776699`) — **2 files, both added, 1,681
insertions, 0 deletions, 0 modifications, nothing outside `contracts-ark/`:**

```
A  contracts-ark/ARC_OFF_SWITCH.md
A  contracts-ark/ARC_OFF_SWITCH_REMEDIATION.md
```

At `1b0d804` (the remediation head this verification measured):

| file | git blob (commit) | sha256 (worktree) |
|---|---|---|
| `contracts-ark/ARC_OFF_SWITCH.md` | `9b30f3bdc66e18eeb72d0e8644915970d009053d` | `f011e92c48663c7360d7b1a6e3396e7c85dc4bf36d153ae97ba1d6af7a3bb2ec` |
| `contracts-ark/ARC_OFF_SWITCH_REMEDIATION.md` | `8f7ab287923e9c7e87613b62a58306c3094dcefb` | `ccc4e9af0ba0688383f6e9cf8cc1342149f57f46d56b37ab671db844d087d8f2` |

`git hash-object` on each worktree file equals its blob in the commit, so the tree
that was measured is the tree that is committed.

**Control A — a one-byte change must move both hashes.** Appending a single space
to `ARC_OFF_SWITCH.md`:

```
sha256  f011e92c…3bb2ec  ->  cf90776e…04dad0
blob    9b30f3bd…09053d  ->  ea83b531…358239
```

Fires.

**Control B — the check must be able to tell this branch from another.** This is the
control that matters, because a PR body in this engagement last week named the wrong
PR's tree and survived three reads:

```
measure/arc-off-switch    tree e62a536a8c81cc81b4a14e373cd2a9e2431ab60d   ARC_OFF_SWITCH.md blob bf9d86f7…
remediate/arc-off-switch  tree f409215c4b24f76d738aa335b76185a043d971bd   ARC_OFF_SWITCH.md blob 9b30f3bd…
close/stranded-since      tree 68a552af8ca2cf9c27ef86e5eb918635c75c20e6   511 changed files vs arc-chain
```

Different trees, different blobs, and a file count two orders of magnitude apart.
Fires: naming the wrong tree is detectable by this check.

---

## 7. What this verification did NOT do

1. **Nothing was executed.** Every result is `eth_call`, `eth_getLogs`,
   `eth_getCode`, `eth_getStorageAt`, `eth_getBalance`, `eth_getTransactionCount`,
   `eth_getTransactionByHash` or `eth_getTransactionReceipt`. No transaction was
   signed or broadcast and no key was used.
2. **The fork suites were not run** (no `ARC_RPC_URL`; out of scope for a docs-only
   change).
3. **The four carries in §4 were not closed**, and are named there rather than
   absorbed.
4. **No file under `src/`, `test/`, `tools/` or `ark-web/` was modified**, including
   the two defects this chain reported and deliberately did not fix:
   `launchDates.ts`'s comment (§6.10) and the four stale pad lists (F6). Those are
   the client's to change and remain open.
5. **V-1 through V-4 were reported, not applied.** Editing the document under
   verification would end the independence of the verification. The fixes are given
   verbatim in §5 for whoever applies them.
