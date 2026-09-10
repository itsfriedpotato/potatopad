# The hook salt-mining ceremony

Handover item 6.7. **Read this before Portal #5 is deployed and before any pointer
is ever moved afterwards.** Getting the order wrong makes a launch revert; getting
the second half wrong makes somebody else's launch revert, days later, for a
reason they cannot see.

Written 2026-09-09 against `arc-chain`. Every claim below names the line that
proves it.

---

## 1 · What the mined address is a function of

A creator mines a `hookSalt` so the hook lands on an address whose low bits carry
the Uniswap v4 permission flags. The address is
`CREATE2(portal, keccak256(creator, hookSalt), keccak256(initCode))`, and the init
code is built by `_hookInitCode` at `src/ArgusV4HookedPortal.sol:1826`:

```
_readHookCode(hookStore, hookCodeLength)          <- the hook's creation bytecode
++ abi.encode(
     poolManager,        // Portal immutable
     address(this),      // THE PORTAL ITSELF
     splitter_,          // a deterministic clone address
     treasury,           // Portal immutable
     quoteAsset,         // Portal immutable
     POOL_FEE,           // constant
     TICK_SPACING,       // constant
     buyTaxBps,          // the creator's own choice
     sellTaxBps          // the creator's own choice
   )
```

So the mined address moves if ANY of these move. Three of them are not obvious.

**The Portal address.** `address(this)` is both the CREATE2 deployer and an
encoded argument, so it enters twice. It comes from the deployer's nonce, which
is why mining cannot start until the Portal address is fixed.

**The splitter address.** `splitter_` is
`Clones.predictDeterministicAddress(splitterImpl, _splitterSalt(creator, salt), portal)`
(`:1702`), a pure function of `splitterImpl`, the token salt and the Portal. Note
it derives from the TOKEN salt and not the hook salt, deliberately: deriving it
from `hookSalt` would move the splitter every time the miner tried a new hook
salt, which moves the hook init code, which moves the address being mined for.
The Portal's own header calls that "a fixed point, not a search, and it would be
unminable" (`:153-158`).

**The hook's creation bytecode.** It is not compiled into the Portal any more. It
is READ AT LAUNCH from `hookStore` (`:1829`), the contract the blob extraction
created.

---

## 2 · 🔴 The thing the handover does not say

`hookStore` and `splitterImpl` both feed the init code above. **In Portal #5 both
of them become settable pointers.**

So, from the moment Portal #5 is live:

> **Every pointer change silently invalidates every hook salt that any creator has
> mined but not yet launched with.**

A creator who mines on Monday and launches on Wednesday, after an admin moved the
splitter pointer on Tuesday, gets a revert. Nothing tells them why. Their salt was
correct for the Portal as it stood when they mined it, and mining is work they
paid for.

The 12 hour timelock is the mitigation and it is only a mitigation if somebody
uses it: a queued change is visible for 12 hours before it can execute. That
window is worth nothing unless the miner tooling reads the queue and the launch
path refuses early with a sentence naming the reason.

**This is the standing hazard, not a deploy-day one.** Handover 6.10 says
"re-point salt mining the same day, this is a config change, one environment
variable and a redeploy", which is true and is about the Portal ADDRESS. The
pointer version of it recurs forever and is not a config change.

Three things follow, and none of them is written anywhere yet:

1. The miner must record WHICH `hookStore` and `splitterImpl` it mined against,
   not only which Portal.
2. The launch path should refuse a salt mined against a superseded pointer with a
   sentence that says so, rather than reverting on a CREATE2 collision or an
   invalid-flags check that reads as the creator's fault.
3. A pointer change should be announced to anyone with an unspent salt. The
   queue's 12 hours is the only warning that exists.

---

## 3 · The order, and what re-mines if you break it

Strictly sequential. Each step's output is the next step's input.

| # | step | re-mines if done after mining? |
|---|---|---|
| 1 | Freeze the tree, record the SHA. See item 6.8 | — |
| 2 | Extract the shared types (6.3) | 🔴 **YES if it moves executable bytes.** Measure, do not assume. Only metadata moving is safe |
| 3 | Any source, import, comment, compiler or optimizer change | 🔴 **YES.** A comment is enough: it moves the metadata trailer, which is inside the creation code |
| 4 | Build ONCE. Never pass `--libraries` | 🔴 **YES, and invisibly.** Measured: passing `--libraries` for one library moves the CREATE2 address of BOTH libraries AND the hook, with **identical byte length** either way. Only the 53 byte CBOR trailer differs, so a length check beside a hash cannot see it |
| 5 | Deploy the libraries, the hook store, then the Portal | — |
| 6 | **Read the Portal address off the chain**, not off the script's inputs | — |
| 7 | Point the miner at that Portal address and mine | this is the mining |
| 8 | Launch | — |

🔴 **Step 4 is the one that bites silently.** Everything else changes a hash and a
length together, so a mismatch is visible. `--libraries` changes the hash alone.

🔴 **`_assertHookProvenance` cannot catch it.** Both sides of that comparison are
compiled in the same process with the same flags, so the check agrees with itself
and the operator gets a provenance block that is internally consistent and does
not match the line's recorded hash. Item 6.5 is repairing this.

---

## 4 · What is still open

**Step 2's answer is not in yet.** Whether extracting the shared types moves
executable bytecode or only metadata decides whether it must happen before mining
or can happen at all near a deploy. Item 6.3 is measuring it. Until that lands,
this ceremony has a hole in it and no deploy should be scheduled around it.

**Nobody has rehearsed the ordering end to end.** Item 6.6 is building the fork
rehearsal. There is no testnet: Arc's testnet factory is empty, so the mainnet
fork is the only rehearsal there will ever be, and the deploy itself is the first
real run.
