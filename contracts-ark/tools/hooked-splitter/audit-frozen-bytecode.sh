#!/usr/bin/env bash
# INDEPENDENT bytecode identity check, written for AUDIT_V4_HOOKED_SPLIT_LOCKER.md.
#
# Deliberately NOT prove-frozen-bytecode.sh: that script compares the hook
# against HEAD, so on the rework commit itself its control compares the splitter
# to itself and it exits 1 (finding F-7). It also reads the CURRENT out/ without
# building it. This one builds every side it compares, including this one.
# Builds each baseline in its OWN worktree with its OWN out/, hashes creation
# bytecode, and fires a positive control that MOVES the bytecode.
#
# 🔴 ADOPTED BY `ARGUS_V4_HOOKED_SPLITTER_REWORK_2.md` AS THE ANSWER TO F-7, AND
#    CORRECTED IN ONE PLACE. As shipped by the audit this script said, four
#    lines up, "This one builds every side it compares, including this one" -
#    and it built the three worktrees and NOT the current side. So it read the
#    current `out/` without building it, which is precisely the second half of
#    F-7 and precisely the poisoned-artifact exposure the audit's own §1.3
#    measured: `out/` can hold a mutant artifact after a source restore with
#    `git status` clean. The `forge build` below closes it. The header was true
#    of the intent and false of the code, which is the class this engagement
#    keeps finding.
#
#    `prove-frozen-bytecode.sh` is REPLACED BY THIS FILE rather than repaired:
#    its hook half is structurally wrong (it compares against HEAD, so it can
#    only work from a branch whose HEAD predates the rework - a check that has
#    to be run from the wrong commit to pass is not a check), and its ten-frozen
#    half is a subset of what this does.
#
# 🔴 THE BASELINE IS PINNED TO A COMMIT, AND IT USED TO BE `origin/arc-chain`.
#    A gate whose baseline is a moving ref has a verdict that is a function of
#    WHEN it was run, and it is reported as a property of the branch. That is
#    not hypothetical: the independent verification of rework 3 ran this script
#    and got 9/10 and exit 1 on `ArgusV4Portal`, against a report that printed
#    10/10, because arc-chain had gained four dev-buy commits touching that file
#    on the same day the branch was cut. Nothing on the branch had moved. An
#    auditor reading that transcript cannot tell "the branch broke a frozen
#    contract" from "the baseline moved underneath it", which is the only
#    question the gate exists to answer.
#
#    Override with FROZEN_BASE_REF=<ref> when the baseline is deliberately advanced,
#    and change the default here when it is advanced for good. The ref this
#    prints is the ref it used.
set -u
cd "$(dirname "$0")/../.."          # contracts-ark
ARK="$PWD"
REPO=$(git rev-parse --show-toplevel)
WT=$(mktemp -d "${TMPDIR:-/tmp}/argus-audit-bytecode.XXXXXX")
cleanup() {
  for d in frozenbase taxhook prerework hooknow; do
    # 🔴 UNLINK BEFORE REMOVING. `mkbase` links this repo's real `lib/` into the
    #    worktree, and `git worktree remove --force` is an `rm -rf` that on a
    #    platform where the link is a directory junction rather than a symlink
    #    DELETES THROUGH IT - taking the forge deps every other tool here needs.
    #    Kept from the branch that added it; the directory it names came from
    #    the branch that pinned the baseline. Both fixes, one loop.
    rm -f "$WT/$d/contracts-ark/lib" 2>/dev/null || true
    rmdir "$WT/$d/contracts-ark/lib" 2>/dev/null || true
    git -C "$REPO" worktree remove --force "$WT/$d" >/dev/null 2>&1 || true
  done
  git -C "$REPO" worktree prune >/dev/null 2>&1 || true
}
trap cleanup EXIT INT TERM

# 🔴 HASH THE CODE REGION, NOT THE WHOLE OBJECT, AND THAT IS NOT A WEAKENING.
#    solc appends a CBOR metadata trailer whose IPFS digest is taken over the
#    SOURCE TEXT, comments included, so ANY natspec edit moves the whole-object
#    hash while not one opcode changes. On 2026-09-07 this gate reported
#    ArgusPortal and ArgusDividendTracker as MOVED for exactly that: two
#    corrections that replaced a figure measured on another toolchain and a
#    handful of natspec references naming functions that do not exist. Both were
#    independently proven byte-identical in the code region beforehand.
#
#    A gate that cannot tell a comment from an opcode makes every documentation
#    fix look like a frozen-contract violation, and the cost of that is not a
#    false alarm, it is that people stop reading the alarm.
#
#    The last two bytes of the object are the big-endian length of the CBOR
#    block, so the region is everything before `len + 2` trailing bytes. The
#    positive controls below perturb real code and still fire, which is what
#    proves this narrowed the hash to the right thing rather than to nothing.
h() { node "$ARK/tools/hooked-splitter/code-region-hash.mjs" "$1"; }

mkbase() { # $1=name $2=ref
  git -C "$REPO" worktree add --detach "$WT/$1" "$2" >/dev/null 2>&1 || { echo "*** worktree $1 @ $2 failed"; exit 1; }
  ln -s "$ARK/lib" "$WT/$1/contracts-ark/lib"
  cp "$ARK/remappings.txt" "$WT/$1/contracts-ark/remappings.txt"
  ( cd "$WT/$1/contracts-ark" && forge build --skip 'test/**' >/dev/null 2>&1 ) || { echo "*** build $1 failed"; exit 1; }
  echo "built $1 @ $2 (own out/: $WT/$1/contracts-ark/out)"
}

# 🔴 BUILD THE CURRENT SIDE TOO. Every hash below that is not from a worktree is
# read out of `$ARK/out`, and an artifact there can post-date its source: foundry
# keys on content hash, so a restored source with a stale artifact compares
# `git status` clean while `out/` still holds the mutant. Building first is the
# whole of F-7's second half.
echo "== building the CURRENT tree (F-7: never hash an out/ you did not build) =="
( cd "$ARK" && forge build --skip 'test/**' >/dev/null 2>&1 ) || { echo "*** the current tree did not build"; exit 1; }
echo "built current @ $(git -C "$REPO" rev-parse --short HEAD)$(git -C "$REPO" diff --quiet -- "$ARK/src" || echo ' +dirty src/')"
echo

# 🔴 THE FROZEN BASELINE IS PINNED TO A COMMIT, NOT TO `origin/arc-chain`.
#    `VERIFY_V4_HOOKED_SPLITTER_REWORK_3.md` §6: this gate compared against
#    `origin/arc-chain`, which is a MOVING ref. On 2026-09-06 four commits
#    landed there touching `src/ArgusV4Portal.sol` - the creator's dev buy -
#    and the gate went 9/10 and exit 1 on a branch that had not touched a
#    frozen contract at all. Its verdict was a function of WHEN it ran, and it
#    was read as a property of the branch. An auditor running the reproduce
#    block got a red gate and nothing told them which of the two it meant.
#
#    The pin is the MERGE-BASE of this branch and `arc-chain`, which is the
#    commit these ten sources were actually frozen against. It is a fixed
#    object, so this gate now answers exactly one question - "did THIS BRANCH
#    move a frozen contract?" - and answers it the same way on any day.
#
#    THIS DOES NOT WEAKEN THE GATE. The baseline is still an INDEPENDENT tree
#    built in its own worktree with its own `out/`; the ten sources are still
#    compiled and hashed rather than diffed; both positive controls still fire.
#    Comparing against this branch's own copy is what would make it vacuous,
#    and that is precisely what is not done here.
#
#    Override with `FROZEN_BASE_REF=<ref>` to ask the other question - whether
#    the baseline itself has moved - deliberately rather than by accident.
# 🔴 ADVANCED 2026-09-07, DELIBERATELY, AND THIS IS THE OVERRIDE THE COMMENT
#    ABOVE ANTICIPATES. Two of the ten stopped being frozen that day, both by
#    approved change rather than by drift: `ArgusV4Portal` took the creator's
#    opening buy with a supply cap and a price ceiling, and `ArgusV4TaxHook`
#    took the anti-snipe window. Against the old pin this gate correctly
#    reported 9/10 plus two hook MOVEs on a branch that had touched none of
#    them, which is the same unreadable red the pin was introduced to remove,
#    arriving from the other direction.
#
#    Re-baselining rather than dropping the two from FROZEN is the right move:
#    they are frozen AGAIN from here, and dropping them would silently stop
#    watching the two contracts that just changed.
BASE_REF=${FROZEN_BASE_REF:-469ce624f1863620145c84b8da2b2a3616b6b74b}
# 🔴 `cat-file -e`, NOT `rev-parse`. A 40-character hex string that names no
#    object is echoed straight back by `rev-parse`, which validates SYNTAX and
#    not EXISTENCE. Advancing this pin on 2026-09-07 I typed a plausible but
#    wrong sha; `rev-parse` accepted it, and the gate died forty lines later
#    as "worktree frozenbase failed" with the real cause nowhere on screen.
#    A pin that does not exist must fail HERE, saying so.
git -C "$REPO" cat-file -e "${BASE_REF}^{commit}" 2>/dev/null || { echo "*** FROZEN_BASE_REF '$BASE_REF' names no commit in this repository"; exit 1; }
BASE_SHA=$(git -C "$REPO" rev-parse --short "$BASE_REF")
HEAD_SHA=$(git -C "$REPO" rev-parse --short HEAD)

mkbase frozenbase  "$BASE_REF"
mkbase taxhook   df5ddbb
mkbase prerework 7dbed1b
echo

echo "== BASELINE PIN =="
echo "  frozen baseline : $BASE_SHA  $(git -C "$REPO" log -1 --format='%ad  %s' --date=short "$BASE_REF")"
if [ -z "${FROZEN_BASE_REF:-}" ]; then
  echo "  why this commit : the merge-base of this branch and arc-chain - the commit"
  echo "                    these ten sources were frozen against. Pinned because"
  echo "                    origin/arc-chain MOVES and this gate is about the branch."
else
  echo "  why this commit : FROZEN_BASE_REF was set explicitly."
fi
AHEAD=$(git -C "$REPO" rev-list --count "$BASE_REF"..origin/arc-chain 2>/dev/null || echo '?')
if [ "$AHEAD" != "0" ] && [ "$AHEAD" != "?" ]; then
  echo "  NOTE (not a failure): origin/arc-chain is $AHEAD commits ahead of the pin"
  echo "                    ($(git -C "$REPO" rev-parse --short origin/arc-chain)). If you expected this gate to"
  echo "                    compare against the arc-chain TIP, that is a different"
  echo "                    question - run FROZEN_BASE_REF=origin/arc-chain to ask it."
fi
echo

FROZEN="ArgusV4Portal ArgusV4FeeLocker ArgusV4LaunchToken ArgusV4RewardTracker ArgusV4LaunchConfig ArgusTaxToken ArgusPortal ArgusTaxProcessor ArgusDividendTracker ArgusFeeLocker"
rc=0
echo "== TEN FROZEN CONTRACTS: this tree ($HEAD_SHA) vs pinned baseline ($BASE_SHA) =="
n=0
for c in $FROZEN; do
  a=$(h "$WT/frozenbase/contracts-ark/out/$c.sol/$c.json")
  b=$(h "$ARK/out/$c.sol/$c.json")
  if [ "$a" = "MISSING" ] || [ "$b" = "MISSING" ]; then printf '%-24s *** ARTIFACT MISSING\n' "$c"; rc=1; continue; fi
  if [ "$a" = "$b" ]; then printf 'IDENTICAL  %-24s %s\n' "$c" "${a:0:24}"; n=$((n+1))
  else printf '*** MOVED  %-24s %s -> %s\n' "$c" "${a:0:24}" "${b:0:24}"; rc=1; fi
done
echo "  $n/10 identical"
echo
# 🔴 THE HOOK IS PINNED IN BOTH DIRECTIONS, AND ONE DIRECTION ALONE CANNOT TELL
#    CORRECT FROM REVERTED. The stanza below asserts the hook has MOVED from its
#    audited build, which is deliberate and documented: `a60bf78` added the
#    opening tax and `f8c74e3` routed it to the treasury. But a gate that only
#    says "it moved" goes GREEN on a merge that LOSES that work, because a
#    reverted hook has also moved from the audited one. So the current intended
#    state gets its own hard pin, and losing the opening tax now fails loudly.
#
# 🔴 ADVANCED f8c74e3 -> 2419510, AND THE SENTENCE THAT USED TO SIT HERE WAS
#    FALSIFIED FOUR TIMES BEFORE ANYONE READ IT. It said: "Unlike ArgusV4Portal
#    below, the hook is not under active development: it moved twice today for
#    two named reasons and stopped." It did not stop. FOUR further commits moved
#    it, each deliberate, each on 2026-09-07, and each one updated
#    `test/HookCreationCodePin.t.sol` and left this pin alone:
#
#      e5ab247  Two tax legs: buy and sell are separate, and neither may be the only one
#      6cb6176  Tax ceiling to 10% for the creator, which puts a trader's maximum at 11%
#      87138d9  The milestone latches in the hook, because the hook is the only thing that runs on a trade
#      2419510  The latch cannot take the pool down with it, and 54 bytes of log nobody reads
#
#    The failure branch below has said "If this moved deliberately, advance the
#    pin above IN THE SAME COMMIT" since it was written. That instruction was
#    followed for the test pin and missed for this one four times running, which
#    is not four people being careless: NOBODY EVER SAW THE LINE. This script was
#    in no make target, so `make verify` stayed green while this gate was red,
#    and the only way to read its failure text was to type the path by hand. The
#    fix for the drift is the pin below; the fix for the drift RECURRING is
#    `make verify-full`, which now runs this. A pin whose staleness is invisible
#    will always be stale.
#
#    2419510 is the pin because it is the last commit that moves the hook's
#    compiled bytecode: `src/ArgusV4TaxHook.sol` and its only import,
#    `src/ArgusV4FeeLocker.sol`, are byte-identical between 2419510 and HEAD
#    (`git diff 2419510..HEAD --` over both is empty), and `HookCreationCodePin`
#    - which pins the WHOLE creation code including the CBOR trailer, so it sees
#    a comment - passes on this tree at the value 2419510 wrote. Measured here:
#    creation code 6,078 bytes, keccak
#    0x20806181287d15cdaffed9d21305db8ee98fdcbfe3c8bb252884e912d3db85ae.
#
#    THE TWO PINS ARE NOT REDUNDANT AND MUST BOTH MOVE. `HookCreationCodePin`
#    hashes the whole object and runs in `make test` with no build of its own;
#    this one hashes the CODE REGION and builds both sides in isolated
#    worktrees, so it survives a poisoned `out/` and ignores a natspec edit. One
#    catches a stale mined salt, the other catches a reverted opcode.
#
#    Override with `HOOK_PIN_REF=<ref>` to ask a different question deliberately
#    - `HOOK_PIN_REF=f8c74e3` asks "has the hook moved since the treasury
#    routing?", and the answer today is yes, four times. The ref this prints is
#    the ref it used.
HOOK_PIN_REF=${HOOK_PIN_REF:-2419510117c8f8cc1d7847d84dcbfc995a2c78a0}
# `cat-file -e`, NOT `rev-parse` - same reason as the frozen baseline forty
# lines up: `rev-parse` validates SYNTAX, not EXISTENCE, so a plausible-but-wrong
# sha typed into a pin bump dies inside `mkbase` as "worktree hooknow failed"
# with the real cause nowhere on screen.
git -C "$REPO" cat-file -e "${HOOK_PIN_REF}^{commit}" 2>/dev/null || { echo "*** HOOK_PIN_REF '$HOOK_PIN_REF' names no commit in this repository"; exit 1; }
HOOK_PIN_SHA=$(git -C "$REPO" rev-parse --short "$HOOK_PIN_REF")
echo "== ArgusV4TaxHook must be IDENTICAL to its current intended state ($HOOK_PIN_SHA) =="
echo "   pin: $HOOK_PIN_SHA  $(git -C "$REPO" log -1 --format='%ad  %s' --date=short "$HOOK_PIN_REF")"
mkbase hooknow "$HOOK_PIN_REF"
a=$(h "$WT/hooknow/contracts-ark/out/ArgusV4TaxHook.sol/ArgusV4TaxHook.json")
b=$(h "$ARK/out/ArgusV4TaxHook.sol/ArgusV4TaxHook.json")
if [ "$a" = "$b" ]; then printf 'IDENTICAL  ArgusV4TaxHook vs %-9s %s
' "$HOOK_PIN_SHA" "${a:0:24}"
else
  printf '*** MOVED  ArgusV4TaxHook vs %-9s %s -> %s
' "$HOOK_PIN_SHA" "${a:0:24}" "${b:0:24}"
  echo "    If this moved deliberately, advance HOOK_PIN_REF above IN THE SAME"
  echo "    COMMIT - and move test/HookCreationCodePin.t.sol with it, since the"
  echo "    two pins watch the same bytes through different lenses. This drifted"
  echo "    four commits once because nothing ran this file; it is in"
  echo "    'make verify-full' now. If it moved because a merge lost the opening"
  echo "    tax, that is the failure this line exists for."
  rc=1
fi
echo

echo "== ArgusV4TaxHook vs its audited build (df5ddbb) and vs pre-rework (7dbed1b) =="
for base in taxhook prerework; do
  a=$(h "$WT/$base/contracts-ark/out/ArgusV4TaxHook.sol/ArgusV4TaxHook.json")
  b=$(h "$ARK/out/ArgusV4TaxHook.sol/ArgusV4TaxHook.json")
  if [ "$a" = "$b" ]; then printf 'IDENTICAL  ArgusV4TaxHook vs %-10s %s\n' "$base" "${a:0:24}"
  # INFORMATIONAL, NOT A FAILURE, AND ONLY BECAUSE THE HARD PIN ABOVE EXISTS.
  # This compares against the AUDITED build, which the hook has deliberately
  # moved away from twice. Leaving it fatal made the gate permanently red on a
  # fact everybody already knows, and a gate that is always red is a gate
  # nobody reads, which is the same argument that took the frozen-set hash off
  # the metadata trailer. What must not go quiet is a merge REVERTING the hook,
  # and that is the stanza above, which is hard and does exit 1.
  else printf 'MOVED      ArgusV4TaxHook vs %-10s %s -> %s\n' "$base" "${a:0:24}" "${b:0:24}"; fi
done
echo
echo "== POSITIVE CONTROL: perturb a frozen source in the baseline tree and require a MOVE =="
# A FUNCTION, NOT A COMMENT. A comment moves only solc metadata, which this
# gate no longer hashes, so the old control proved the metadata digest is
# sensitive to source text rather than that the check can see an opcode change.
node "$ARK/tools/hooked-splitter/perturb-code.mjs" "$WT/frozenbase/contracts-ark/src/ArgusFeeLocker.sol" >/dev/null
( cd "$WT/frozenbase/contracts-ark" && forge build --skip 'test/**' >/dev/null 2>&1 )
a=$(h "$WT/frozenbase/contracts-ark/out/ArgusFeeLocker.sol/ArgusFeeLocker.json")
b=$(h "$ARK/out/ArgusFeeLocker.sol/ArgusFeeLocker.json")
if [ "$a" = "$b" ]; then echo "  *** CONTROL FAILED: perturbed ArgusFeeLocker still IDENTICAL - the check is blind"; rc=1
else echo "  CONTROL FIRES: perturbed ArgusFeeLocker ${a:0:20} != ${b:0:20}"; fi

# 🔴 PERTURBED IN THE TREE IT IS COMPARED AGAINST, WHICH IS NOT WHERE IT USED TO
#    BE. This control perturbed the `df5ddbb` tree and required the result to
#    differ from the CURRENT hook - but the current hook already differs from
#    `df5ddbb`, deliberately, which is the whole point of the stanza above. So it
#    printed CONTROL FIRES whether or not the perturbation did anything, and
#    whether or not the comparison worked at all. A control that passes with its
#    own subject removed is not a control. It was sound when written; `a60bf78`
#    emptied it, silently, by making the two sides differ for an unrelated reason.
#    It now perturbs `hooknow`, whose unperturbed hash the stanza above has just
#    asserted is IDENTICAL to the current one, so any difference here is the
#    perturbation and nothing else.
#
# 🔴 AND THAT CONDITION WAS NOT MET FOR FOUR COMMITS. This control is
#    meaningful only WHEN THE STANZA ABOVE IS GREEN. While the hook pin was
#    stale, `hooknow` and the current tree already differed for an unrelated
#    reason - the four tax-leg and milestone commits - so this printed
#    CONTROL FIRES on a difference the perturbation did not cause, which is the
#    exact `a60bf78` failure recurring one pin later. Nothing here changed; the
#    pin bump is what re-armed it. Read this line's green as evidence only when
#    the hook stanza above says IDENTICAL.
echo "== POSITIVE CONTROL 2: the hook, perturbed in the tree it is compared against, must MOVE =="
# A FUNCTION, NOT A COMMENT. A comment moves only solc metadata, which this
# gate no longer hashes, so the old control proved the metadata digest is
# sensitive to source text rather than that the check can see an opcode change.
node "$ARK/tools/hooked-splitter/perturb-code.mjs" "$WT/hooknow/contracts-ark/src/ArgusV4TaxHook.sol" >/dev/null
( cd "$WT/hooknow/contracts-ark" && forge build --skip 'test/**' >/dev/null 2>&1 )
a=$(h "$WT/hooknow/contracts-ark/out/ArgusV4TaxHook.sol/ArgusV4TaxHook.json")
b=$(h "$ARK/out/ArgusV4TaxHook.sol/ArgusV4TaxHook.json")
if [ "$a" = "$b" ]; then echo "  *** CONTROL FAILED: perturbed hook still IDENTICAL"; rc=1
else echo "  CONTROL FIRES: perturbed ArgusV4TaxHook ${a:0:20} != ${b:0:20}"; fi
exit $rc
