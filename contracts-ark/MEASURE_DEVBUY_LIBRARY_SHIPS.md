# THE DEV-BUY LIBRARY ALREADY SHIPPED, FOUR TIMES

Measurement round. No contract was changed. Branch `fix/rebase-onto-devbuy-seam`
at `95f5602`; `origin/arc-chain` fetched to `f8957e0`; Arc mainnet 5042 read live
at block ~19,883,304 through `ARC_RPC_URL`.

---

## 0. THE BRIEF'S PREMISE IS TRUE OF THIS BRANCH AND FALSE OF THE CHAIN

The brief says `ArgusV4DevBuy` "carries two unresolved library placeholders, and
no deploy document in this repo names it". Both halves are correct **on this
branch** and both are already obsolete.

* `git grep -l ArgusV4DevBuy` on `HEAD` names 12 files: the library, the Portal,
  a harness, five tests, two mutation tools and two markdown reports. **Zero
  scripts, zero deploy docs.**
* The same sweep on `origin/arc-chain` (`f8957e0`) names **35**, including
  `script/DeployArgusV4Hooked.s.sol` (9 hits), `DEPLOY_V4.md` (6), `DEPLOYED.md`
  (3), `ARGUS_V4_HOOKED_DEPLOY_SCRIPT.md` (5), the `Makefile`, and a report
  written about nothing else — `CENSUS_LIBRARY_BLINDSPOT.md` (24).
* *Positive control that the sweep detects a presence:* the identical command for
  `ArgusV4HookedPortal` on `HEAD` returns `script/DeployArgusV4Hooked.s.sol` (24
  hits) and `ARGUS_V4_HOOKED_DEPLOY_SCRIPT.md` (7). The instrument finds names in
  scripts and deploy docs when they are there. The absence on `HEAD` is real.

The closing commit is `9d7a746`, *"The deploy stops being blind to the library it
delegatecalls"* — in `origin/arc-chain`, **not** an ancestor of `HEAD`
(`git merge-base --is-ancestor` → NO).

**This branch is behind. The question the brief asks was answered upstream on
2026-09-07 and the answer was: it ships.**

---

## 1. IS IT REACHABLE ON THE LIVE CHAIN? YES — ONE LIBRARY, FOUR PORTALS, NINE CALL SITES

`ArgusV4DevBuy` is live on Arc 5042 at **`0x45Ac73afe111526dFE26a9378B26cbbd81918811`**,
4,604 bytes (`DEPLOYED.md:215` on `origin/arc-chain`; read back with `cast code`).

Every deployed Portal, scanned by walking the runtime opcode by opcode (PUSH
immediates skipped, so no false positives) and reading the 20 bytes at each
`DELEGATECALL`'s nearest preceding `PUSH20`:

| Portal | runtime | EIP-170 margin | `tokenCount()` | DELEGATECALL sites |
|---|---|---|---|---|
| `0x056B278e…CEadF` v4 hooked #1, superseded | 24,126 | 450 | 0 | **2 → `0x45Ac73af…`** |
| `0xfA6d6aB9…607e2` v4 hooked #2, superseded | 24,202 | 374 | 0 | **2 → `0x45Ac73af…`** + 2 → `ArgusV4Curve 0x4ec61660…` |
| `0x7A17Ab01…58338` v4 hooked #3, live | 24,202 | 374 | **1** | **2 → `0x45Ac73af…`** + 2 → `0x4ec61660…` |
| `0xa36c443A…70862` v4 hooked #4, bond line, live | 24,324 | 252 | **19** | **2 → `0x45Ac73af…`** + 3 → `ArgusV4Curve 0x307a733a…` |
| `0xBed9880A…246C` Argus v3, current | 16,176 | — | 1 | **0** |
| `0x0F1C7Cb2…587A` Argus v3, first | 16,048 | — | 1 | **0** |
| `0x31198FF0…5756` ArkPortal, retired | 15,923 | — | 0 | **0** |
| four third-party pads on 5042 | 8.5k–17.2k | — | 196/19/11/1 | **0** each |

*Positive control for the scanner:* Arc's quote asset `0x3600…0000` reports
`DELEGATECALL ×1` on the same pass. It finds a presence, so the zeros on the v3
and third-party pads are real absences.

**Count: 8 DevBuy call sites across 4 Portals, all pointing at one library, and
one of those Portals has launched 19 tokens.** The `0x45Ac73af…` address holds
code today. It is not a branch artefact.

The recorded extcodehashes are also correct: `keccak256` of the live runtime of
`0x056B278e…`, `0xfA6d6aB9…` and `0xa36c443A…` reproduces `DEPLOYED.md`'s
`0xe2443439…`, `0x0ed292b8…` and `0x3303ff99…` exactly.

**And the live library is this branch's library.** Splicing `0x45ac73af…` into the
`PUSH20` prologue of the locally compiled runtime leaves the two byte-for-byte
identical from byte 0 to byte 4,560. The only differences sit at bytes
4,561–4,603, inside the 51-byte CBOR metadata trailer that begins at 4,551
(length read from the last two bytes). **Executable code identical; metadata
hash different.**

---

## 2. WHAT THE DELEGATECALL DOES TO PORTAL STATE: NOTHING. ZERO SSTORE.

Disassembling the library's deployed runtime — both the local build and the live
`0x45Ac73af…` copy:

```
SLOAD 0   SSTORE 0   TLOAD 0   TSTORE 0
DELEGATECALL 0   CREATE 0   CREATE2 0   SELFDESTRUCT 0
CALL 7   STATICCALL 3
```

*Positive control:* the same walker reports `SSTORE ×15` on `ArgusV4HookedPortal`
and `SSTORE ×7` on the frozen `ArgusV4Portal`. It counts stores where stores
exist.

The Portal's writable surface is slot 0 (`launches` mapping base), slot 1
(`allTokens`), their derived slots, and OpenZeppelin's ERC-7201 reentrancy slot
`0x9b779b17…55f00` (`ReentrancyGuard.sol:37`). **The library can reach all of
them and writes none of them.** So the answer to "is any of them one the Portal
relies on afterwards" is that the question does not arise: `_record` at
`ArgusV4HookedPortal.sol:750` writes `launches`/`allTokens` after the dev buy
returns, and nothing the library ran can have touched them.

What *does* cross the frame is control, not storage, and both crossings are
closed:

* `poolManager.unlock(...)` at `ArgusV4DevBuy.sol:71` re-enters the Portal at
  `unlockCallback` (`:1258`), which refuses anything but
  `msg.sender == poolManager && _reentrancyGuardEntered()`.
* the refund `msg.sender.call{value: refund}("")` at `ArgusV4DevBuy.sol:88` hands
  the creator control **before** `_record`. The Portal has exactly two non-view
  external entry points — `launch` (`:675`, `nonReentrant`) and `unlockCallback`
  (`:1258`, guarded above). There is no third door to walk through in that window.

The one thing the header gets right and is worth keeping: the library has **no
`SELFDESTRUCT`**, so once `0x45Ac73af…` exists the delegatecall target is
permanent and no Portal linked to it can be bricked by removing it.

---

## 3. THE "TWO PLACEHOLDERS" ARE ONE LIBRARY AT TWO CALL SITES

`forge build` on `HEAD`, `out/ArgusV4HookedPortal.sol/ArgusV4HookedPortal.json`:

```
deployedBytecode.linkReferences:
  src/libraries/ArgusV4DevBuy.sol -> ArgusV4DevBuy: [{3390,20},{3917,20}]
placeholder tokens: ['__$2abaea744cee6e2141e295190b86f3f84b$__']   (one, twice)
```

One unresolved symbol, two 20-byte slots — `devBuy` (`Portal:737`) and
`unlockBody` (`Portal:1262`). Not two libraries. The same two slots reappear in
the deploy script's own artifact, because the Portal's creation code is embedded
in it.

**What has to be true at deploy time, measured rather than recited:**

1. **The canonical CREATE2 deployer must exist on the target chain.** Foundry
   deploys the library through `0x4e59b44847b379578588920cA78FbF26c0B4956C` with
   salt zero. Measured: that address holds 69 bytes on Arc 5042.
2. **The address is a pure function of the compiled init code.**
   `cast create2 --deployer 0x4e59b448… --salt 0x00…00 --init-code-hash 0xab450753…`
   returns `0x2345F9Ce963014C1CD2Aa0d41525DCCFC588B954`, which is exactly the
   address the live `forge script` trace produced. No nonce, no ordering.
3. **Both slots must take the same address.** On live Portal `0x056B278e…`, bytes
   3390 and 3917 both hold `0x45ac73af…`.
4. **A public library's runtime begins `PUSH20 <its own address>`**, which the
   compiler leaves zero. Measured: local runtime starts
   `73 0000000000000000000000000000000000000000`, live starts
   `73 45ac73afe111526dfe26a9378b26cbbd81918811`. A bare
   `keccak256(type(ArgusV4DevBuy).runtimeCode)` therefore never matches a
   deployed library. `origin/arc-chain`'s `_assertDevBuyLibrary` (`:933–951`)
   splices the candidate's own address in before hashing, which is why it works.

🔴 **And the trap that decides the Portal #5 deploy: the CREATE2 address moves
when a comment moves.** The only source difference in this file between `HEAD`
and `origin/arc-chain` is `private` → `internal` on `DEV_BUY_MAX_TICK_MOVE` plus
its NatSpec. That changes no executable byte — and it changes the metadata hash,
therefore the init code, therefore the address:

| tree | DevBuy CREATE2 address | on chain? |
|---|---|---|
| this branch `95f5602` | `0x2345F9Ce…B954` | **0 bytes** |
| `origin/arc-chain` `f8957e0` | `0x348384C2…7314` | **0 bytes** |
| **actually deployed** | **`0x45Ac73af…8811`** | **4,604 bytes, 4 Portals** |

Neither tree reproduces the live library address — both predicted addresses hold
zero bytes on Arc, read live. (The sibling holds too: `origin/arc-chain` builds
`ArgusV4Curve` to `0xce4dc8e4…752d`, also empty, while Portal #4 links
`0x307a733a…5c18`.) Nor does `origin/arc-chain`
reproduce live Portal #4: its build is 24,324 bytes — the right size — but
link-spliced against the live library addresses it still differs across bytes
568–24,312, not merely in the trailer. **The live line cannot be re-derived from
either head.** A Portal #5 deploy from HEAD will therefore *deploy a new library
at a new address*, not link the one four Portals already use.

---

## 4. DOES THE DEPLOY SCRIPT DEPLOY OR LINK IT? NOT IN ITS OWN SOURCE — FOUNDRY DOES IT SILENTLY

On this branch the script never names the library. It does not have to, and that
is the point: `_deployPortal` (`script/DeployArgusV4Hooked.s.sol:639`) is a plain
`new ArgusV4HookedPortal(...)`, and Foundry links behind it.

Simulated against live Arc (no `--broadcast`, nothing sent). The **first three
lines of the trace**, before the script contract is even constructed and outside
`vm.startBroadcast()`:

```
[955948] Create2Deployer::create2()
  ├─ [921782] → new ArgusV4DevBuy@0x2345F9Ce963014C1CD2Aa0d41525DCCFC588B954
  │   └─ ← [Return] 4604 bytes of code
```

That the library deploy is a **broadcast transaction of its own**, not a
simulation-only convenience, was measured on a throwaway project against a local
anvil: `forge script --broadcast` produced `run-latest.json` with
`libraries: ["src/L.sol:L:0x7B171b66…"]`, two transactions
(`CREATE2 L`, then `CREATE C`), and the linked contract answered correctly
(`g(5)` → `16`).

So the honest answer to *"what happens at launch on a Portal deployed by that
script"* is **it works** — and the exposure is not a dead Portal, it is a seventh
contract landing on chain that nothing in the run names:

* `_postflight` makes twelve `require`s about ten constructor arguments, the four
  token immutables and the four implementations, and **says nothing about the
  library** — the eleventh permanent value, and the only one that is executable
  code running in the Portal's own frame.
* `_reportAddresses` prints `-- the six addresses --` and six extcodehashes
  labelled *"for DEPLOYED.md"*. The library is the seventh. **`origin/arc-chain`
  still prints six**, even after `9d7a746` added the preflight check.
* `_reportByHand` lists seven things *"THIS SCRIPT HAS NOT PROVED, AND YOU MUST"*.
  None of them is the library.

The failure mode if the link ever *is* wrong is worth stating precisely, because
it is partial rather than total. Measured on the anvil probe: a public-library
`DELEGATECALL` to an address with no code **reverts with empty returndata**
(solc's `extcodesize` guard), and the Portal reaches the library only behind
`if (msg.value != 0)` at `:737`. So such a Portal **launches normally for every
creator who does not take an opening buy, and reverts with no reason string for
every creator who does** — a Portal that looks healthy on the launch that gets
tested and fails on the launch that carries money.

⚠️ **Separately, and it is a hard blocker on this branch: the script cannot
complete a `forge script` run at all.** Under forge 1.7.1 it aborts —
*"Usage of `address(this)` detected in script contract"* — at
`script/DeployArgusV4Hooked.s.sol:940`, in `_assertOwnRegistry`, **after** all six
contracts have constructed in simulation. `origin/arc-chain` already fixed it
(`:1044–1050` documents the same failure and replaces the sample with
`c.treasury`). The fork suite cannot see it because it drives the script as a
contract inside a test, where `address(this)` is ordinary.

---

## 5. IS THE "MEASUREMENT ARTEFACT" HEADER TRUE? NO — IT IS STALE ON BOTH BRANCHES

`src/libraries/ArgusV4DevBuy.sol:16`:

```
/// @dev MEASUREMENT ARTEFACT. This exists to price the lever, not to ship.
```

Byte-identical on `HEAD` and on `origin/arc-chain`. Against it:

* the code it describes is **live on Arc at `0x45Ac73af…` and executes inside
  four Portals**, one of which has launched 19 tokens (§1);
* `origin/arc-chain`'s deploy script **asserts its identity in the preflight**
  (`_assertDevBuyLibrary`, `:599`, `:933–951`) — you do not extcodehash-pin an
  artefact you are not shipping;
* `DEPLOYED.md:215` records it in the deployment table;
* it is **structurally not removable**. The Portal is 24,126 bytes with the
  library extracted — **450 bytes of EIP-170 headroom** — and the library's own
  runtime is 4,604 bytes. Inlining it puts the Portal roughly 4,000 bytes over
  the limit. `DEPLOYED.md:399–403` records the same arithmetic for the sibling
  `ArgusV4Curve`: separating the tax legs cost 810 bytes and put the Portal
  "360 OVER the 24,576 limit", which is why a second library exists.

The rest of the header — every function `external`, delegatecall keeps the frame,
the immutables do not carry over — is accurate and load-bearing. **Line 16 is the
only false sentence in it, and it is the sentence a reader stops at.**

---

## THE FINDING

**It ships. It has shipped since 2026-09-07. Nothing about the Portal needs to
change.**

What has to change is the record and the deploy path:

1. **Delete `ArgusV4DevBuy.sol:16`** and replace it with what the line is now:
   a shipped external library, live at `0x45Ac73af…`, mandatory for EIP-170,
   pinned by the deploy preflight. It is one line, and it is the line that sent
   this round looking.
2. **Rebase this branch onto `origin/arc-chain`.** `9d7a746` carries both the
   library preflight *and* the `address(this)` fix that currently makes the
   script unrunnable here. Do not re-derive either.
3. **What the Portal #5 deploy script must add**, on top of `9d7a746`:
   * `_reportAddresses` must print **seven** addresses and seven extcodehashes.
     "The six addresses" is wrong on `origin/arc-chain` today, and `DEPLOYED.md`
     is written by hand from that output.
   * `_reportByHand` gains an eighth item: **the library address this run linked,
     and whether it was deployed or reused.** The bond-line deploy took six
     transactions instead of seven precisely because forge reused the two live
     libraries; that is invisible in the current report.
   * **Decide, before broadcasting, whether Portal #5 links the live
     `0x45Ac73af…` or a fresh one.** It is not free either way, and it is not
     forge's choice to make silently: a comment-only edit relocates the address
     (§3), so "same library" requires `--libraries` naming `0x45Ac73af…`
     explicitly, and the preflight's extcodehash check will then be the thing
     that decides whether that address still holds code this repo compiles.
   * Freeze the tree before broadcasting. `DEPLOYED.md:534` records a hook pin
     that moved three times across three runs of the same script because the
     source was being edited between them.

**Not measured, and named as such:** whether `origin/arc-chain`'s
`_assertDevBuyLibrary` actually fires — the commit message reports a 73-test
rehearsal green under a `0xDeaDBeef` decoy with 27 of 30 dev-buy tests turning
red, and that is its author's testimony, not a measurement this round ran.
