// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Vm} from "forge-std/Vm.sol";

/// @notice Emulates Arc's native-balance precompile under forge. Copied from contracts-ark/test/utils/Fixtures.sol,
///         where the selectors were read off a live trace: Arc's USDC ERC-20 view at 0x3600...0000 forwards every
///         mutation to a precompile at 0x1800...0000 whose code is the byte 0xef, which revm cannot run. Without this
///         every pool.swap dies on the USDC leg. Only the USDC movement is emulated. KAIRO and the pool are the real
///         contracts on the fork, so what a test measures about KAIRO is not affected.
contract ArcNativeUsdcShim {
    Vm private constant VM = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    error UnmodelledPrecompileCall(bytes4 selector);
    error InsufficientNativeBalance(address from, uint256 have, uint256 want);

    fallback(bytes calldata data) external returns (bytes memory) {
        bytes4 selector = bytes4(data);
        if (selector == 0xbeabacc8) {
            (address from, address to, uint256 amountNative18) = abi.decode(data[4:], (address, address, uint256));
            uint256 have = from.balance;
            if (have < amountNative18) revert InsufficientNativeBalance(from, have, amountNative18);
            VM.deal(from, have - amountNative18);
            VM.deal(to, to.balance + amountNative18);
            return abi.encode(true);
        }
        revert UnmodelledPrecompileCall(selector);
    }
}

/// @notice Arc's contract-level blocklist precompile, consulted by the USDC view's transferFrom. Nobody is blocked here.
contract ArcBlocklistShim {
    function isBlocklisted(address) external pure returns (bool) {
        return false;
    }
}

library ArcShims {
    Vm private constant VM = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    address internal constant NATIVE = 0x1800000000000000000000000000000000000000;
    address internal constant BLOCKLIST = 0x1800000000000000000000000000000000000001;

    /// Must run after createSelectFork and before anything moves USDC.
    function install() internal {
        VM.etch(NATIVE, address(new ArcNativeUsdcShim()).code);
        VM.allowCheatcodes(NATIVE);
        VM.etch(BLOCKLIST, address(new ArcBlocklistShim()).code);
    }
}
