// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {IUniswapV3Factory, IUniswapV3Pool} from "../../src/interfaces/IUniswapV3.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {Arc} from "../utils/Arc.sol";

interface IERC20Min {
    function balanceOf(address) external view returns (uint256);
    function decimals() external view returns (uint8);
    function symbol() external view returns (string memory);
}

/// @notice Pins down every Arc fact the tax-token design leans on.
///
/// @dev These are load-bearing assumptions, not trivia. If Arc ever redeploys
///      Uniswap, changes the USDC decimal scale, or ships a working WETH9, this
///      suite fails loudly instead of the tax contracts failing subtly.
contract ArcFork_SanityTest is Test {
    function setUp() public {
        vm.createSelectFork(vm.envString("ARC_RPC_URL"));
    }

    function test_chainIsArcMainnet() public view {
        assertEq(block.chainid, Arc.CHAIN_ID, "not Arc mainnet");
    }

    /// @dev The claim "this is real Uniswap v3" reduced to one assertion: a pool
    ///      address is CREATE2(factory, keccak(token0,token1,fee), initCodeHash),
    ///      so reproducing it with Uniswap's OFFICIAL hash proves the deployed
    ///      pool bytecode is byte-identical to upstream.
    function test_poolsAreGenuineUniswapV3Bytecode() public pure {
        address token0 = Arc.USDC;
        address token1 = Arc.REF_TOKEN;
        assertLt(uint256(uint160(token0)), uint256(uint160(token1)), "assumed ordering");

        address computed = address(
            uint160(
                uint256(
                    keccak256(
                        abi.encodePacked(
                            hex"ff",
                            Arc.V3_FACTORY,
                            keccak256(abi.encode(token0, token1, Arc.FEE_1PCT)),
                            Arc.POOL_INIT_CODE_HASH
                        )
                    )
                )
            )
        );
        assertEq(computed, Arc.REF_POOL, "pool bytecode is not stock Uniswap v3");
    }

    function test_factoryUsesCanonicalFeeTiers() public view {
        IUniswapV3Factory f = IUniswapV3Factory(Arc.V3_FACTORY);
        assertEq(f.feeAmountTickSpacing(100), 1);
        assertEq(f.feeAmountTickSpacing(500), 10);
        assertEq(f.feeAmountTickSpacing(3_000), 60);
        // 200, not Slipstream's 2000. The whole re-keying trap does not recur.
        assertEq(f.feeAmountTickSpacing(Arc.FEE_1PCT), Arc.SPACING_1PCT);
    }

    /// @dev slot0 returning 7 words is the Uniswap shape; Slipstream returns 6
    ///      and would silently decode into the wrong fields.
    function test_slot0HasSevenFields() public view {
        (uint160 sqrtPriceX96,,,,,, bool unlocked) = IUniswapV3Pool(Arc.REF_POOL).slot0();
        assertGt(sqrtPriceX96, 0);
        assertTrue(unlocked);
    }

    /// @dev THE decimal invariant. Native USDC (18dp) and the 0x3600 ERC-20 view
    ///      (6dp) are one balance at exactly 1e12. Everything in {ArgusUnits}
    ///      depends on this holding.
    function test_nativeAndErc20ViewAreTheSameBalance() public view {
        address[2] memory probes = [Arc.REF_POOL, Arc.NPM];
        for (uint256 i = 0; i < probes.length; i++) {
            uint256 native18 = probes[i].balance;
            uint256 usdc6 = IERC20Min(Arc.USDC).balanceOf(probes[i]);
            assertEq(native18, usdc6 * ArgusUnits.SCALE, "1e12 scale broken");
            assertEq(ArgusUnits.toUsdc6(native18), usdc6);
            assertEq(ArgusUnits.toNative18(usdc6), native18);
        }
        assertEq(IERC20Min(Arc.USDC).decimals(), 6);
    }

    /// @dev Documents why nothing may route through the router's native paths.
    function test_routerWeth9IsBrickedStub() public {
        assertGt(Arc.BRICKED_WETH9.code.length, 0, "stub should exist");
        vm.expectRevert();
        IERC20Min(Arc.BRICKED_WETH9).decimals();
    }

    function test_positionManagerIsRealUniswap() public view {
        assertEq(IERC20Min(Arc.NPM).symbol(), "UNI-V3-POS");
    }

    function test_liveInfraHasCode() public view {
        assertGt(Arc.V3_FACTORY.code.length, 0);
        assertGt(Arc.SWAP_ROUTER_02.code.length, 0);
        assertGt(Arc.UNIVERSAL_ROUTER.code.length, 0);
        assertGt(Arc.USDC.code.length, 0);
        assertGt(Arc.REF_POOL.code.length, 0);
    }
}
