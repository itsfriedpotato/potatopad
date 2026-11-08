// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {console2} from "forge-std/console2.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ArcShims} from "./ArcUsdcShim.sol";

interface ISwapRouter02 {
    struct ExactInputSingleParams {
        address tokenIn;
        address tokenOut;
        uint24 fee;
        address recipient;
        uint256 amountIn;
        uint256 amountOutMinimum;
        uint160 sqrtPriceLimitX96;
    }

    function exactInputSingle(ExactInputSingleParams calldata params) external payable returns (uint256 amountOut);
    function multicall(uint256 deadline, bytes[] calldata data) external payable returns (bytes[] memory results);
}

interface IV3PoolSwap {
    function swap(address recipient, bool zeroForOne, int256 amountSpecified, uint160 sqrtPriceLimitX96, bytes calldata data)
        external
        returns (int256 amount0, int256 amount1);
}

/// @notice Ruling W3. Sends the calldata tools/migrate-checks/src/sell-floor.ts printed, unchanged, through the real
///         router into the real pool at the M1.1 pin, from the Safe's address. The USDC movement uses the repo's measured
///         shim, because Arc's USDC precompile can't run under forge. KAIRO, the router and the pool are the real contracts.
contract SellFloorForkTest is Test {
    address internal constant KAIRO = 0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA;
    address internal constant USDC = 0x3600000000000000000000000000000000000000;
    address internal constant POOL = 0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db;
    uint24 internal constant FEE = 10_000;
    uint160 internal constant MAX_SQRT_RATIO = 1461446703485210103287273052203988822378723970342;

    bool internal forked;
    address internal safe;
    address internal router;
    uint256[] internal amounts;
    uint256[] internal expectedOut;
    uint256[] internal minOuts;
    bytes[3] internal approveData;
    bytes[3] internal swapData;
    string internal fixture;

    function setUp() public {
        string memory url = vm.envOr("ARC_RPC_URL", string(""));
        if (bytes(url).length == 0) {
            console2.log("SKIPPED: ARC_RPC_URL is not set, so the W3 sell floor proofs did NOT run. This is not a pass.");
            return;
        }
        fixture = vm.readFile("test/fixtures/sell-floor.json");
        vm.createSelectFork(url, vm.parseJsonUint(fixture, ".block"));
        forked = true;
        safe = vm.parseJsonAddress(fixture, ".safe");
        router = vm.parseJsonAddress(fixture, ".router");
        amounts = vm.parseJsonUintArray(fixture, ".amounts");
        expectedOut = vm.parseJsonUintArray(fixture, ".expectedUsdcOut");
        minOuts = vm.parseJsonUintArray(fixture, ".minOuts");
        bytes[] memory approvals = vm.parseJsonBytesArray(fixture, ".approveData");
        bytes[] memory swaps = vm.parseJsonBytesArray(fixture, ".swapData");
        assertEq(amounts.length, 3, "three sizes");
        for (uint256 i; i < 3; i++) {
            approveData[i] = approvals[i];
            swapData[i] = swaps[i];
        }
        ArcShims.install();
        require(block.chainid == 5042, "not Arc mainnet");
    }

    function _usdc(address who) internal view returns (uint256) {
        return IERC20(USDC).balanceOf(who);
    }

    /// The size is the only thing that differs. A real swap with the printed bytes pays the printed output to the raw
    /// unit, takes every KAIRO and leaves no allowance. The same swap with minOut raised 2% reverts on the floor.
    function _sellAndRaise(uint256 i) internal {
        uint256 amount = amounts[i];
        uint256 state = vm.snapshotState();
        deal(KAIRO, safe, amount);
        uint256 usdcBefore = _usdc(safe);

        vm.startPrank(safe);
        (bool approved,) = KAIRO.call(approveData[i]);
        assertTrue(approved, "printed approve failed");
        (bool swapped, bytes memory result) = router.call(swapData[i]);
        vm.stopPrank();
        assertTrue(swapped, "printed swap failed");
        uint256 out = abi.decode(result, (uint256));
        assertEq(out, expectedOut[i], "output differs from the printed exact output");
        assertEq(_usdc(safe) - usdcBefore, out, "USDC did not reach the Safe");
        assertGe(out, minOuts[i], "output below the floor");
        assertEq(minOuts[i], expectedOut[i] * 99 / 100, "floor is not output minus 1%");
        assertEq(IERC20(KAIRO).balanceOf(safe), 0, "one transaction must sell everything");
        assertEq(IERC20(KAIRO).allowance(safe, router), 0, "allowance left over");
        console2.log("size", i, "KAIRO", amount / 1e18);
        console2.log("  USDC out, raw", out);
        console2.log("  minOut, raw", minOuts[i]);
        vm.revertToState(state);

        // Same state, same bytes but for the floor.
        uint256 raised = minOuts[i] * 102 / 100;
        assertGt(raised, expectedOut[i], "the raised floor must exceed the real output for this to mean anything");
        deal(KAIRO, safe, amount);
        vm.startPrank(safe);
        (approved,) = KAIRO.call(approveData[i]);
        assertTrue(approved, "printed approve failed");
        vm.expectRevert(bytes("Too little received"));
        ISwapRouter02(router).exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: KAIRO,
                tokenOut: USDC,
                fee: FEE,
                recipient: safe,
                amountIn: amount,
                amountOutMinimum: raised,
                sqrtPriceLimitX96: 0
            })
        );
        vm.stopPrank();
        assertEq(IERC20(KAIRO).balanceOf(safe), amount, "a refused sell must leave the KAIRO");
        console2.log("  minOut raised 2%, reverted, raw", raised);
        vm.revertToState(state);
    }

    function test_fork_sellFloor_10pct() public {
        vm.skip(!forked);
        _sellAndRaise(0);
    }

    function test_fork_sellFloor_50pct() public {
        vm.skip(!forked);
        _sellAndRaise(1);
    }

    function test_fork_sellFloor_100pct() public {
        vm.skip(!forked);
        _sellAndRaise(2);
    }

    /// Round 8 T15. A signing run of sell-floor prints multicall(deadline, [exactInputSingle]). The fixture is rehearsal
    /// output, so it holds the inner call: wrapped here as the tool wraps it, the real router pays the same output to the
    /// raw unit before the deadline, and refuses the same bytes one second after it, leaving the KAIRO in the Safe.
    function test_fork_sellFloor_deadlineWrapperPaysTheSameAndExpires() public {
        vm.skip(!forked);
        uint256 amount = amounts[1];
        bytes[] memory inner = new bytes[](1);
        inner[0] = swapData[1];
        uint256 deadline = block.timestamp + 900;
        bytes memory wrapped = abi.encodeCall(ISwapRouter02.multicall, (deadline, inner));
        uint256 state = vm.snapshotState();

        deal(KAIRO, safe, amount);
        uint256 usdcBefore = _usdc(safe);
        vm.startPrank(safe);
        (bool approved,) = KAIRO.call(approveData[1]);
        assertTrue(approved, "printed approve failed");
        (bool swapped,) = router.call(wrapped);
        vm.stopPrank();
        assertTrue(swapped, "the wrapped swap failed before its deadline");
        assertEq(_usdc(safe) - usdcBefore, expectedOut[1], "the wrapper changed the output");
        assertEq(IERC20(KAIRO).balanceOf(safe), 0, "one transaction must sell everything");
        vm.revertToState(state);

        deal(KAIRO, safe, amount);
        vm.warp(deadline + 1);
        vm.startPrank(safe);
        (approved,) = KAIRO.call(approveData[1]);
        assertTrue(approved, "printed approve failed");
        vm.expectRevert(bytes("Transaction too old"));
        ISwapRouter02(router).multicall(deadline, inner);
        vm.stopPrank();
        assertEq(IERC20(KAIRO).balanceOf(safe), amount, "an expired sale must leave the KAIRO");
        vm.revertToState(state);
    }

    /// With no --recipient the tool prints the router's "caller" alias, address(1). USDC must still reach the caller.
    function test_fork_sellFloor_defaultRecipientPaysTheCaller() public {
        vm.skip(!forked);
        uint256 amount = vm.parseJsonUint(fixture, ".aliasedAmount");
        deal(KAIRO, safe, amount);
        uint256 usdcBefore = _usdc(safe);
        vm.startPrank(safe);
        (bool approved,) = KAIRO.call(vm.parseJsonBytes(fixture, ".aliasedApproveData"));
        assertTrue(approved, "printed approve failed");
        (bool swapped,) = router.call(vm.parseJsonBytes(fixture, ".aliasedSwapData"));
        vm.stopPrank();
        assertTrue(swapped, "printed swap failed");
        assertEq(_usdc(safe) - usdcBefore, vm.parseJsonUint(fixture, ".aliasedExpectedUsdcOut"), "USDC did not reach the caller");
    }

    /// Why the tool prints the router and not pool.swap: a caller with no uniswapV3SwapCallback can't pay the pool. The
    /// limit is the highest the pool accepts, so the revert can only be the payment, not an invalid limit.
    function test_fork_sellFloor_poolSwapDirectlyFromAnAccountWithoutCallbackReverts() public {
        vm.skip(!forked);
        uint256 amount = amounts[0];
        deal(KAIRO, safe, amount);
        vm.startPrank(safe);
        IERC20(KAIRO).approve(POOL, amount);
        vm.expectRevert();
        IV3PoolSwap(POOL).swap(safe, false, int256(amount), MAX_SQRT_RATIO - 1, "");
        vm.stopPrank();
    }

    /// A limit isn't free. A swap with a real limit stops there, takes part of the input, and the Safe keeps the rest,
    /// clearing a minimum set low enough. That is why the tool prints 0 and relies on the floor.
    function test_fork_sellFloor_aRealPriceLimitSellsOnlyPartOfTheInput() public {
        vm.skip(!forked);
        uint256 amount = amounts[2];
        (bool ok, bytes memory data) = POOL.staticcall(abi.encodeWithSignature("slot0()"));
        require(ok, "slot0");
        uint160 sqrtPrice = abi.decode(data, (uint160));
        uint160 limit = sqrtPrice + sqrtPrice / 20; // 5% up in sqrt price, far short of where this sale ends
        deal(KAIRO, safe, amount);
        vm.startPrank(safe);
        IERC20(KAIRO).approve(router, amount);
        uint256 out = ISwapRouter02(router).exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: KAIRO,
                tokenOut: USDC,
                fee: FEE,
                recipient: safe,
                amountIn: amount,
                amountOutMinimum: 1,
                sqrtPriceLimitX96: limit
            })
        );
        vm.stopPrank();
        uint256 left = IERC20(KAIRO).balanceOf(safe);
        console2.log("KAIRO left unsold by a limit", left / 1e18);
        console2.log("USDC out, raw", out);
        assertGt(left, 0, "a limit leaves KAIRO behind");
    }
}
