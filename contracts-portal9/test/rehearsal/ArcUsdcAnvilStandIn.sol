// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// ============================================================================================================
///  REHEARSAL-ONLY (R18, spec v2.20 §10 step 0). NEVER deployed to Arc. Installed ONLY on a LOCAL anvil fork.
/// ============================================================================================================
///  WHY. Arc's USDC `0x3600...0000` is a proxy whose implementation (`0xC6AD...3cA6` at 23,926,200) keeps no balances:
///  `balanceOf` reads the account's NATIVE balance (BALANCE opcode, one balance on Arc) and every move is forwarded to
///  the node precompile `0x1800...0000`, which on chain holds the single marker byte `0xef`. PLAIN anvil (revm, the
///  project's pinned Foundry 1.7.1) cannot run it: measured on the R18 node, an impersonated holder's `transfer` dies in
///  `0x1800...0000` with `OpcodeNotFound`. The fork TESTS solve this with cheatcode mocks
///  (`test/arc/ArcUsdcPrecompiles.sol`, `vm.deal`); a local node has no cheatcodes, and no EVM contract can debit
///  another account's native balance. **Plain Foundry only (run A15, 2026-10-26; round-6 R6):** Circle's Arc Foundry
///  anvil (`arc-anvil`, v0.8.0-2) runs the precompile on a fork, and `tools/portal9-rehearsal` with
///  `REHEARSAL_USDC=native` runs the whole rehearsal on it WITHOUT this stand-in (runbook §9 (A15)); the standard
///  rehearsal on the pinned toolchain keeps it.
///
///  WHAT. `tools/portal9-rehearsal` sets this contract's runtime code at the IMPLEMENTATION address with
///  `anvil_setCode` (the real proxy is kept). Balances: `native / 1e12 + credit - debit`, so every holder starts with
///  exactly its fork balance and ERC-20 moves are conserved; a native move (gas, value) changes only the native term.
///  Storage lives in one namespaced slot (no collision with the proxy's or the real implementation's slots).
///
///  NOT MODELLED (do not read USDC-path results from the rehearsal as Arc's): Arc's double `Transfer` log (§8.5),
///  either blocklist, EIP-2612 / EIP-3009 (`launchWithPermit` is not rehearsed), the precompile's gas.
contract ArcUsdcAnvilStandIn {
    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    struct Book {
        mapping(address => uint256) credit;
        mapping(address => uint256) debit;
        mapping(address => mapping(address => uint256)) allowance;
    }

    bytes32 private constant SLOT = keccak256("argus.portal9.r18.usdc-anvil-stand-in");

    function _book() private pure returns (Book storage b) {
        bytes32 s = SLOT;
        assembly {
            b.slot := s
        }
    }

    function name() external pure returns (string memory) {
        return "USDC";
    }

    function symbol() external pure returns (string memory) {
        return "USDC";
    }

    function decimals() external pure returns (uint8) {
        return 6;
    }

    /// @notice Arc's USDC answers this from the blocklist precompile, and other Arc tokens ask it: measured on the R18
    ///         node, WETH `0x128c...4EDB`'s transfer calls a denylist `0x3ebE...F58e` that calls USDC.isBlacklisted.
    ///         The blocklist is not modelled: nobody is blocklisted.
    function isBlacklisted(address) external pure returns (bool) {
        return false;
    }

    function balanceOf(address a) public view returns (uint256) {
        Book storage b = _book();
        uint256 plus = a.balance / 1e12 + b.credit[a];
        uint256 minus = b.debit[a];
        return plus > minus ? plus - minus : 0; // gas paid after a debit can take the native term below it
    }

    function allowance(address owner, address spender) external view returns (uint256) {
        return _book().allowance[owner][spender];
    }

    function approve(address spender, uint256 value) external returns (bool) {
        _book().allowance[msg.sender][spender] = value;
        emit Approval(msg.sender, spender, value);
        return true;
    }

    function transfer(address to, uint256 value) external returns (bool) {
        _move(msg.sender, to, value);
        return true;
    }

    function transferFrom(address from, address to, uint256 value) external returns (bool) {
        Book storage b = _book();
        uint256 a = b.allowance[from][msg.sender];
        if (a != type(uint256).max) {
            require(a >= value, "USDC stand-in: allowance");
            b.allowance[from][msg.sender] = a - value;
        }
        _move(from, to, value);
        return true;
    }

    function _move(address from, address to, uint256 value) private {
        require(to != address(0), "USDC stand-in: to zero");
        require(balanceOf(from) >= value, "USDC stand-in: balance");
        Book storage b = _book();
        // Net the debit against an existing credit first, so the terms stay small.
        uint256 c = b.credit[from];
        if (c >= value) {
            b.credit[from] = c - value;
        } else {
            b.credit[from] = 0;
            b.debit[from] += value - c;
        }
        uint256 d = b.debit[to];
        if (d >= value) {
            b.debit[to] = d - value;
        } else {
            b.debit[to] = 0;
            b.credit[to] += value - d;
        }
        emit Transfer(from, to, value);
    }
}
