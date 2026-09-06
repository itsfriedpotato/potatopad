# THE SECOND BATTERY: attacks on the value-site scan's PATH-INSENSITIVITY, which
# is what is left after `payout_shape.py`'s eight binding forms are all closed.
#
# The scan is FUNCTION-GRANULAR. It asks whether a function containing an
# outbound value call also contains a `_clearStranded(` token. It cannot ask
# whether the clear is on the path the value takes - that is dataflow, and this
# is a string scan. These three mutants walk that seam, and the third one WINS.
#
#   MUT_SHAPE=parameterised_clear mutate.sh src/ArgusDividendTracker.sol \
#       tools/mutate/mutants/path_insensitive_clear.py test --no-match-path 'test/fork/*'
#
# MEASURED on close/stranded-since, full unit suite of 455:
#
#   dead_clear_listed     10 FAILED. The scan passes; `claim` is a LISTED path, so
#                         the behavioural enumeration and eight others catch it.
#                         This is the interlock working.
#   dead_clear_rerouted   1 FAILED, by the REVERSE SET ASSERTION - `claimTo` calls
#                         _clearStranded but makes no outbound value call. Before
#                         that assertion existed this shape took 455 of 455 GREEN.
#   parameterised_clear   455 PASSED, 0 FAILED. IT SURVIVES EVERYTHING.
#
# parameterised_clear is the residual, and it is committed here rather than
# described in a comment for the reason this whole branch exists: a sentence
# about a gap goes stale silently, a mutant that still passes does not. If a
# future change makes it go red, the residual has narrowed and this file should
# say so. If it still passes, the bound stated in {strandedSince}'s natspec and
# in STRANDED_SINCE_CLOSE.md is still exactly true.
import os, sys

CLAIM_PAYOUT = """        (bool ok,) = user.call{value: amountNative18}("");
        if (!ok) revert PayoutFailed();

        // A full-gas payout to the holder's OWN address just succeeded. That is
        // the identical probe {reclaimStranded} clears on - same gas, same
        // address - so it must clear here too, and its silence here was the
        // defect. After the call, per {_clearStranded}.
        _clearStranded(user, CLEAR_PAID_OWN_ADDRESS);"""

CLAIMTO_PAYOUT = """        (bool ok,) = destination.call{value: amountNative18}("");
        if (!ok) revert PayoutFailed();"""

SYNC = "    function syncPool() external {"


def apply(s, shape):
    if shape == "dead_clear_listed":
        # `claim`'s payout moves into a helper whose clear is on the zero-amount
        # branch. Counts held at 4. The scan passes; claim stops clearing.
        assert s.count(CLAIM_PAYOUT) == 1
        s = s.replace(CLAIM_PAYOUT, "        _drainTo(user, amountNative18);")
        helper = """    function _drainTo(address user, uint256 amountNative18) internal {
        if (amountNative18 == 0) {
            _clearStranded(user, CLEAR_PAID_OWN_ADDRESS);
            return;
        }
        (bool ok,) = user.call{value: amountNative18}("");
        if (!ok) revert PayoutFailed();
    }

"""
        return s.replace(SYNC, helper + SYNC)

    if shape == "dead_clear_rerouted":
        # Same dead clear, but the hidden payout hangs off `syncPool()` - an
        # UNLISTED path - and `claimTo`'s call is rerouted to hold the site count
        # at 4. Full accounting, so conservation still holds.
        assert s.count(CLAIMTO_PAYOUT) == 1
        s = s.replace(CLAIMTO_PAYOUT, "        _drainTo(destination, amountNative18);")
        helper = """    function _drainTo(address user, uint256 amountNative18) internal {
        if (amountNative18 == 0) {
            _clearStranded(user, CLEAR_PAID_OWN_ADDRESS);
            return;
        }
        (bool ok,) = user.call{value: amountNative18}("");
        if (!ok) revert PayoutFailed();
    }

    function _sweepTo(address user) internal {
        uint256 amt = pending[user];
        if (amt == 0) return;
        pending[user] = 0;
        totalPaidNative18 += amt;
        _drainTo(user, amt);
    }

"""
        return s.replace(SYNC, helper + SYNC + "\n        _sweepTo(msg.sender);")

    if shape == "parameterised_clear":
        # THE ONE THAT SURVIVES. The clear sits behind a bool parameter, so the
        # helper is in BOTH sets and both sets stay equal at four; `claim` passes
        # true so every listed path still clears and nothing regresses; and
        # `syncPool()` reaches the same helper with false.
        assert s.count(CLAIM_PAYOUT) == 1
        s = s.replace(CLAIM_PAYOUT, "        _drainTo(user, amountNative18, true);")
        helper = """    function _drainTo(address user, uint256 amt, bool doClear) internal {
        (bool ok,) = user.call{value: amt}("");
        if (!ok) revert PayoutFailed();
        if (doClear) _clearStranded(user, CLEAR_PAID_OWN_ADDRESS);
    }

    function _sweepTo(address user) internal {
        uint256 amt = pending[user];
        if (amt == 0) return;
        pending[user] = 0;
        totalPaidNative18 += amt;
        _drainTo(user, amt, false);
    }

"""
        return s.replace(SYNC, helper + SYNC + "\n        _sweepTo(msg.sender);")

    raise AssertionError(f"unknown MUT_SHAPE {shape}")


p = sys.argv[1]
shape = os.environ["MUT_SHAPE"]
src = open(p).read()
assert src.count(SYNC) == 1, "syncPool anchor not unique"
open(p, "w").write(apply(src, shape))
