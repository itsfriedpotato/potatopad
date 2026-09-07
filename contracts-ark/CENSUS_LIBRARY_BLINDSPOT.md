# THE CENSUS CANNOT SEE LIBRARIES

`make verify` is `anchors census test`. On `origin/arc-chain` (`8cf43c3`) the
census stops the build with

```
INSTRUMENT REACHED 152 PATHS AND COULD NOT EXAMINE 42 OF THEM, EXPECTED 41.
TOTAL VIOLATIONS: 0
make: *** [census] Error 2
```

Two problems are tangled in that line and only one of them is loud.

* **The loud one** is arithmetic: the pin is one behind. Raising `41` to `42`
  clears the build in one character.
* **The quiet one** is that the census discovers **14 contracts and 0
  libraries**, and does not follow a call from a contract into a library. The
  dev buy of the *shipping* Portal was moved into `ArgusV4DevBuy` to buy back
  EIP-170 headroom, and in moving it left the instrument's field of view. No
  row appeared, no row disappeared, no count moved. **Absence is not a
  verdict**, and absence is what the shipping Portal's opening buy currently
  gets.

This document is written as the work proceeds. §1 is the baseline, measured
before anything was changed.

---

## 1. BASELINE — measured, not recalled

Tree: `instrument/census-library-blindspot`, branched from `origin/arc-chain`
at `8cf43c3`, working tree clean at the time of measurement.

Command, exactly as `make census` runs it:

```
forge build --ast --force --skip 'test/**'
node tools/remediate-v4-token/ordering-census.mjs --expect-contracts 14 --expect-untested 41
```

Result:

| quantity | value |
|---|---|
| exit code | **2** (instrument refused; not a violation) |
| paths reached | **152** |
| unexamined (`UNTESTED`) | **42** |
| pinned unexamined | 41 |
| `TOTAL VIOLATIONS` | **0** |
| contracts discovered | **14** |
| libraries discovered | **0** |

Full output: `evidence/census-library-blindspot/census-baseline-8cf43c3.txt`
(and `-.json` for the machine-readable form). Both are committed before any
instrument change, so every later number in this document can be diffed
against something that exists on disk rather than against a recollection.

### 1.1 The 14 it saw

```
ArgusDividendTracker   ArgusFeeLocker          ArgusPortal
ArgusTaxProcessor      ArgusTaxToken           ArgusV4FeeLocker
ArgusV4HookedLocker    ArgusV4HookedPortal     ArgusV4HookedSplitter
ArgusV4LaunchConfig    ArgusV4LaunchToken      ArgusV4Portal
ArgusV4RewardTracker   ArgusV4TaxHook
```

### 1.2 The 7 it did not

Enumerated by walking every artifact under `out/` whose `ast.absolutePath`
starts with `src/` and grouping every `ContractDefinition` by `contractKind` —
i.e. the census's own discovery loop with its `contractKind !== "contract"`
filter removed:

```
library ArgusConstants     (src/types/ArgusTypes.sol)
library ArgusErrors        (src/types/ArgusTypes.sol)
library ArgusUnits         (src/libraries/ArgusUnits.sol)
library ArgusV4DevBuy      (src/libraries/ArgusV4DevBuy.sol)
library ArgusV4HookFlags   (src/ArgusV4TaxHook.sol)
library ArgusV4Liquidity   (src/libraries/ArgusV4Liquidity.sol)
library TickMath           (src/libraries/TickMath.sol)
```

24 `interface` definitions are also skipped. That is correct and is not part
of this finding: an interface has no bodies to analyse.

### 1.3 Where the blindness is written

`tools/remediate-v4-token/ordering-census.mjs:588` — discovery:

```js
if (c.nodeType !== "ContractDefinition" || c.contractKind !== "contract") continue;
```

`tools/remediate-v4-token/ordering-census.mjs:219` — traversal, in a comment
that states the gap and then does nothing about it:

```js
// `this.f()` is external; a plain MemberAccess on a library is not tracked.
```

These are two separate holes and they need two separate fixes. See §3.

### 1.4 The consequence, in the census's own output

```
ArgusV4Portal        launch   via:_devBuy                          UNTESTED
ArgusV4HookedPortal  launch   external:bindPosition / external:bindRange
```

`ArgusV4Portal` keeps its dev buy in a private function `_devBuy`, so the
census reaches it and discloses it. `ArgusV4HookedPortal` — the Portal that
ships — calls `ArgusV4DevBuy.devBuy` at `src/ArgusV4HookedPortal.sol:737` and
`ArgusV4DevBuy.unlockBody` at `:1262`, and gets **no dev-buy row at all**.
`unlockCallback` does not appear in the census output as a function, because
after the extraction its entire body is one library call and the census can
see no send in it.

Verified independently of the source, from the compiled artifact — the
delegatecall is real and the linker knows about it:

```
out/ArgusV4HookedPortal.sol/ArgusV4HookedPortal.json
  bytecode.linkReferences         src/libraries/ArgusV4DevBuy.sol :: ArgusV4DevBuy  [2 sites]
  deployedBytecode.linkReferences src/libraries/ArgusV4DevBuy.sol :: ArgusV4DevBuy  [2 sites]
```

And `out/ArgusV4DevBuy.sol/ArgusV4DevBuy.json` carries a full AST. The
information was on disk the whole time. Nothing read it.

---

## 2. PROBLEM 1 — WHICH path is the 42nd, named by contract

Two rows in the baseline print as `launch  (via:_devBuy)`. Pinning off that
phrase can pin the wrong one. Named by contract, and established from the
commit graph rather than from the string:

* `ArgusPortal.launch (via:_devBuy)` — the **v3** Portal. `_devBuy` has been
  in `src/ArgusPortal.sol` since `34458fe` (2026-09-02), which is an ancestor
  of `3ab6929` (2026-09-06 15:50), the commit that set `--expect-untested 41`.
  It was **inside** the 41.
* `ArgusV4Portal.launch (via:_devBuy)` — the **v4 hookless** Portal. Added by
  `5efe9c0` (2026-09-06 21:13), which is **not** an ancestor of `3ab6929`.
  `5efe9c0` touched no `Makefile` line (`git show 5efe9c0 -- Makefile` matches
  no `expect-` line). It is the **42nd**.

So the pin has been one behind since `5efe9c0`, and `ArgusV4Portal` is the
contract that made it so.

