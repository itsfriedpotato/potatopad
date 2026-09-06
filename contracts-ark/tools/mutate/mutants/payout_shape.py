# THE SHAPE BATTERY. One mutant, N spellings of the same defect: an outbound
# native-value payout added INSIDE the existing external surface - a new internal
# helper reached from `syncPool()` - that never calls `_clearStranded`. The F-1
# defect, fully restored, every time. No new selector appears, so the ABI census
# (`test_fix_docstring_theExternalSurfaceIsCensused`) is blind to all of them by
# construction; the only instrument that can see them is the value-site scan in
# `test_fix_docstring_everyValueBearingCallSiteAlsoClears`.
#
# The point of a battery rather than a single mutant: a scan that matches ONE
# binding form is indistinguishable from a scan that matches the CALL OPCODE
# until you spell the same call another way. VERIFY_STRANDED_SINCE.md V-1 is
# exactly that - the scan matched the literal `:= call(`, the natspec claimed it
# caught "an eighth payout path", and `asm_iszero` below took 455 of 455 green
# with the marker never cleared.
#
#   MUT_SHAPE=asm_iszero mutate.sh src/ArgusDividendTracker.sol \
#       tools/mutate/mutants/payout_shape.py test --no-match-path 'test/fork/*'
#
# Every shape here is legal Solidity that compiles and moves value. `asm_space`
# and `hl_multiline` are deliberately unidiomatic: they exist to probe the
# scan's TOKENISATION assumptions, which is the part a widened matcher is most
# likely to get wrong.
import os, sys

SHAPES = {
    # -- assembly, by what consumes the call's result ------------------------
    "asm_assign": """        bool ok;
        assembly ("memory-safe") {
            ok := call(gas(), user, amountNative18, 0, 0, 0, 0)
        }
        if (!ok) revert PayoutFailed();""",
    "asm_iszero": """        assembly ("memory-safe") {
            if iszero(call(gas(), user, amountNative18, 0, 0, 0, 0)) { revert(0, 0) }
        }""",
    "asm_pop": """        assembly ("memory-safe") {
            pop(call(gas(), user, amountNative18, 0, 0, 0, 0))
        }""",
    "asm_callcode": """        assembly ("memory-safe") {
            pop(callcode(gas(), user, amountNative18, 0, 0, 0, 0))
        }""",
    # -- assembly, tokenisation probe: a space before the paren -------------
    "asm_space": """        assembly ("memory-safe") {
            pop(call (gas(), user, amountNative18, 0, 0, 0, 0))
        }""",
    "asm_callcode_space": """        assembly ("memory-safe") {
            pop(callcode (gas(), user, amountNative18, 0, 0, 0, 0))
        }""",
    # -- high level, by option order and by line layout ----------------------
    "hl_value_first": """        (bool ok,) = user.call{value: amountNative18}("");
        if (!ok) revert PayoutFailed();""",
    "hl_gas_first": """        (bool ok,) = user.call{gas: gasleft(), value: amountNative18}("");
        if (!ok) revert PayoutFailed();""",
    "hl_multiline": """        (bool ok,) = user.call{
            value: amountNative18
        }("");
        if (!ok) revert PayoutFailed();""",
}

p = sys.argv[1]
shape = os.environ["MUT_SHAPE"]
assert shape in SHAPES, f"unknown MUT_SHAPE {shape}; have {sorted(SHAPES)}"
s = open(p).read()
anchor = "    function syncPool() external {"
assert s.count(anchor) == 1, "anchor not unique"
helper = f"""    function _drainTo(address user) internal {{
        uint256 amountNative18 = pending[user];
        if (amountNative18 == 0) return;
        pending[user] = 0;
        totalPaidNative18 += amountNative18;
{SHAPES[shape]}
    }}

"""
s = s.replace(anchor, helper + anchor + "\n        _drainTo(msg.sender);")
open(p, "w").write(s)
