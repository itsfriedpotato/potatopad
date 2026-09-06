# A payout added INSIDE the existing external surface: a new INTERNAL helper with
# a value call and no clear, reached from an existing external function. No new
# selector appears, so the ABI census is blind to it by construction. This is the
# mutant that proves the two halves of the enumeration are not the same test.
import sys
p = sys.argv[1]
s = open(p).read()
anchor = "    function syncPool() external {"
assert s.count(anchor) == 1, "anchor not unique"
helper = '''    function _sweepTo(address user) internal {
        uint256 amountNative18 = pending[user];
        if (amountNative18 == 0) return;
        pending[user] = 0;
        totalPaidNative18 += amountNative18;
        (bool ok,) = user.call{value: amountNative18}("");
        if (!ok) revert PayoutFailed();
    }

'''
s = s.replace(anchor, helper + anchor + "\n        _sweepTo(msg.sender);")
open(p, "w").write(s)
