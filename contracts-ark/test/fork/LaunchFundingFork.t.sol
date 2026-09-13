// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Portal6ForkBase} from "./Portal6Fork.t.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ArgusV4Portal6, V4HookedLaunchParams, V4TokenMeta} from "../../src/ArgusV4Portal6.sol";
import {ArgusV4LaunchConfig, RewardConfig, RewardMode} from "../../src/ArgusV4LaunchConfig.sol";
import {ArgusV4LaunchToken6} from "../../src/ArgusV4LaunchToken6.sol";
import {ArgusV4HookedLocker} from "../../src/ArgusV4HookedLocker.sol";
import {ArgusV4HookedSplitter6} from "../../src/ArgusV4HookedSplitter6.sol";
import {IV4PoolManager, IV4StateView} from "../../src/types/ArgusV4Types.sol";
import {IV4PositionManagerPad} from "../../src/ArgusV4Portal.sol";
import {ArcV4} from "../utils/ArcV4.sol";
import {ArcPrecompiles} from "../utils/Fixtures.sol";

/// Exact frontend funding calldata against the real ARGUS pool/router, followed
/// by the current Portal6 source on a fork. Arc native transfer/blocklist shims
/// are inherited from the repository harness; no live transactions are sent.
contract LaunchFundingForkTest is Portal6ForkBase {
    address constant ARGUS = 0xeCe5cA8bf9220718E5727754026757512212cb3c;
    address router;
    bytes fundingData;
    uint256 startFdv;
    uint256 bondFdv;
    uint256 minimumNet;

    function setUp() public {
        string memory fixture = vm.readFile("test/fixtures/launch-funding.json");
        vm.createSelectFork(vm.envString("ARC_RPC_URL"), vm.parseUint(vm.parseJsonString(fixture, ".block")));
        require(block.chainid == 5042, "wrong chain");
        (nativeShim, blocklistShim) = ArcPrecompiles.install();
        router = vm.parseJsonAddress(fixture, ".router");
        fundingData = vm.parseJsonBytes(fixture, ".calldata");
        startFdv = vm.parseUint(vm.parseJsonString(fixture, ".startFdv"));
        bondFdv = vm.parseUint(vm.parseJsonString(fixture, ".bondFdv"));
        minimumNet = vm.parseUint(vm.parseJsonString(fixture, ".minimumNet"));
        assertEq(creator, vm.parseJsonAddress(fixture, ".creator"));
        cfgReg = new ArgusV4LaunchConfig();
        tokenImpl = new ArgusV4LaunchToken6(ArcV4.POOL_MANAGER, USDC, cfgReg);
        lockerImpl = new ArgusV4HookedLocker();
        splitterImpl = new ArgusV4HookedSplitter6();
        portal = new ArgusV4Portal6(IV4PoolManager(ArcV4.POOL_MANAGER), IV4PositionManagerPad(ArcV4.POSITION_MANAGER),
            IV4StateView(ArcV4.STATE_VIEW), address(tokenImpl), address(lockerImpl), address(splitterImpl), USDC,
            treasury, TREASURY_BPS, DEV_BUY_MAX_BPS, admin);
        _approveQuote(ARGUS);
        vm.prank(creator);
        cfgReg.setConfig(RewardConfig({mode: RewardMode.QUOTE, minimumShareBalance: 0}));
        vm.deal(creator, 100 ether);
        assertEq(IERC20(ARGUS).balanceOf(creator), 0, "starts without ARGUS");
    }

    function _swap() internal returns (uint256 received) {
        vm.startPrank(creator);
        IERC20(USDC).approve(router, 75e6);
        (bool ok, bytes memory reason) = router.call(fundingData);
        if (!ok) assembly { revert(add(reason, 32), mload(reason)) }
        vm.stopPrank();
        received = IERC20(ARGUS).balanceOf(creator);
        assertGe(received, minimumNet, "actual ARGUS net floor");
        assertEq(IERC20(USDC).balanceOf(creator), 25e6, "exact USDC budget");
    }

    function test_frontendCalldataFundsAndLaunchesWithActualArgus() public {
        uint256 received = _swap();
        (bytes32 salt, bytes32 hookSalt) = _prepare(ARGUS, true);
        vm.prank(creator);
        IERC20(ARGUS).approve(address(portal), received);
        vm.prank(creator);
        address token = portal.launch(_params(ARGUS, startFdv, bondFdv, received), _meta(), salt, hookSalt);
        (address actualCreator,,,,,,,,,,address quote) = portal.launches(token);
        assertEq(actualCreator, creator, "wallet remains creator");
        assertEq(quote, ARGUS, "official ARGUS is pairing asset");
        assertGt(IERC20(token).balanceOf(creator), SUPPLY / 100, "dev buy delivered a meaningful share");
        assertLt(IERC20(token).balanceOf(creator), SUPPLY / 10, "75 USDC must not buy half the supply through mis-scaled valuation");
        assertEq(IERC20(token).balanceOf(router), 0, "router gets no dev tokens");
        assertEq(IERC20(ARGUS).balanceOf(address(portal)), 0, "no stranded quote");
        assertEq(IERC20(ARGUS).allowance(creator, address(portal)), 0, "exact approval consumed");
    }

    function test_failedLaunchRetainsFundingAndCanRetryWithoutAnotherSwap() public {
        uint256 received = _swap();
        (bytes32 salt, bytes32 hookSalt) = _prepare(ARGUS, true);
        vm.prank(creator);
        IERC20(ARGUS).approve(address(portal), received);
        V4HookedLaunchParams memory params = _params(ARGUS, startFdv, startFdv, received);
        vm.prank(creator); vm.expectRevert();
        portal.launch(params, _meta(), salt, hookSalt);
        assertEq(IERC20(ARGUS).balanceOf(creator), received, "funding survives failed launch");
        assertEq(IERC20(USDC).balanceOf(creator), 25e6);
        params.bondFdvUsdc6 = bondFdv;
        vm.prank(creator);
        address token = portal.launch(params, _meta(), salt, hookSalt);
        assertGt(IERC20(token).balanceOf(creator), 0);
        assertEq(IERC20(USDC).balanceOf(creator), 25e6, "retry performs no second funding swap");
    }

    function test_expiredFundingRevertsBeforeAnySpend() public {
        vm.warp(block.timestamp + 181);
        vm.startPrank(creator);
        IERC20(USDC).approve(router, 75e6);
        (bool ok,) = router.call(fundingData);
        vm.stopPrank();
        assertFalse(ok, "expired calldata refused");
        assertEq(IERC20(USDC).balanceOf(creator), 100e6);
        assertEq(IERC20(ARGUS).balanceOf(creator), 0);
    }
}
