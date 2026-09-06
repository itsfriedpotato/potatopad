# THE AUDITOR'S EIGHTH PATH (AUDIT_STRANDED_SINCE_FIX.md section A.3), reproduced
# verbatim: a payout function shaped exactly like `claim` - full gas, holder's own
# address, nonReentrant, reverts on failure - with the `_clearStranded` line
# omitted. This is precisely the shape the next author produces.
import sys
p = sys.argv[1]
s = open(p).read()
anchor = "    function claimTo(address destination) external nonReentrant returns (uint256 amountNative18) {"
assert s.count(anchor) == 1, "anchor not unique"
new_fn = '''    function claimAll(address user) external nonReentrant returns (uint256 amountNative18) {
        if (user == address(0)) revert ArgusErrors.ZeroAddress();
        _settle(user);
        amountNative18 = pending[user];
        if (amountNative18 == 0) revert NothingToClaim();
        pending[user] = 0;
        totalPaidNative18 += amountNative18;
        (bool ok,) = user.call{value: amountNative18}("");
        if (!ok) revert PayoutFailed();
        emit Claimed(user, msg.sender, amountNative18);
    }

'''
s = s.replace(anchor, new_fn + anchor)
open(p, "w").write(s)
