// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {IPositionManager} from "v4-periphery/src/interfaces/IPositionManager.sol";
import {ArgusV6Escrow} from "../../../src/ArgusV6Escrow.sol";
import {ArgusV6AeroLiteTwapReader} from "../../../src/readers/ArgusV6AeroLiteTwapReader.sol";
import {ArgusV6UniV4SpotReader} from "../../../src/readers/ArgusV6UniV4SpotReader.sol";
import {ArgusV6PriceVenueKinds as Kinds} from "../../../src/libraries/ArgusV6PriceVenueKinds.sol";
import {LaunchParams, PayoutConfig, PayoutMode, QuoteKind, PricePoolSpec} from "../../../src/types/ArgusV6Types.sol";
import {ArcUsdc} from "../../arc/ArcUsdcPrecompiles.sol";
import {P1dTrader} from "../../p1d/P1dBase.sol";
import {IntegrationBase} from "../IntegrationBase.sol";
import {ArcForkRpc} from "../../arc/ArcForkRpc.sol";

/// @notice R11c Arc mainnet fork, block 23,926,200 (the P1a-P1d pin): the REAL line deployed through Arc's REAL CREATE2
///         deployer `0x4e59…956c` in §10 order, cross-checked, on Arc's REAL PoolManager `0x8366…0951` and
///         PositionManager `0x6049…f82b`, EURC priced from Arc's real pools (Aero Lite TWAP + v4 cross-check, R-QR-4).
///         USDC runs through the P1b Arc precompile mocks. Launch (WALLET, SPLIT 10, IDENTITY) -> public trade -> a
///         2-of-3 identity claim on EURC through the REAL IdentityClaims, CreatorRegistry and escrow.
contract ArgusV6IntegrationForkTest is IntegrationBase {
    uint256 constant FORK_BLOCK = 23_926_200;
    IPoolManager constant PM = IPoolManager(0x8366a39CC670B4001A1121B8F6A443A643e40951);
    IPositionManager constant POSM = IPositionManager(0x6049c9a0e26405C0985f9E3685C87d0aE917f82B);
    address constant EURC = 0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1;
    address constant AERO_LITE_FACTORY = 0xb89Df768aF2CFE637ceB352c587Fe8edAf491d03;
    address constant EURC_AERO = 0xbe080aC37ad1305DFCc9521F5e6F68CFDc41B7fa;
    address constant TRADER = address(0x7AADE);
    address constant ID_RECIPIENT = address(0x1D1D);
    uint256 constant SUBJECT = 1_234_567_890;

    function setUp() public {
        vm.createSelectFork(ArcForkRpc.url(), FORK_BLOCK);
        assertEq(vm.getChainId(), 5042);
        assertGt(CREATE2_DEPLOYER.code.length, 0, "Arc has the canonical CREATE2 deployer (10 step 2)");
        ArcUsdc.install();
        pm = PM;
        posm = POSM;
        trader = new P1dTrader(PM);
        _bringUp();
    }

    /// @dev §10 step 4 / step 10 on Arc: the Aero Lite TWAP and v4 spot readers and venues; USDC (USD) and EURC with
    ///      its R-QR-4 route (the P1d fork's configuration).
    function _configureQuotes() internal override {
        ArgusV6AeroLiteTwapReader aero = new ArgusV6AeroLiteTwapReader();
        ArgusV6UniV4SpotReader v4r = new ArgusV6UniV4SpotReader();
        vm.startPrank(SAFE);
        reg.setPriceReader(Kinds.AERO_LITE_TWAP, address(aero));
        reg.setPriceReader(Kinds.UNI_V4_SPOT, address(v4r));
        reg.setPriceVenue(AERO_LITE_FACTORY, Kinds.AERO_LITE_TWAP, true);
        reg.setPriceVenue(address(PM), Kinds.UNI_V4_SPOT, true);
        reg.admitQuote(USDC, QuoteKind.TOKEN, true, 1e6, 0);
        reg.admitQuote(EURC, QuoteKind.TOKEN, false, 0.85e6, 0);
        PricePoolSpec[] memory specs = new PricePoolSpec[](2);
        specs[0].factory = AERO_LITE_FACTORY;
        specs[0].pool = EURC_AERO;
        specs[0].twapWindow = 600;
        specs[0].minLiquidity = 1;
        specs[1].factory = address(PM);
        specs[1].v4Key = PoolKey(Currency.wrap(USDC), Currency.wrap(EURC), 500, 10, IHooks(address(0)));
        specs[1].minLiquidity = 1;
        reg.setPricePools(EURC, specs, 25);
        vm.stopPrank();
    }

    function _give(address asset, address who, uint256 amount) internal override {
        if (asset == USDC) ArcUsdc.give6(who, amount);
        else deal(asset, who, IERC20(asset).balanceOf(who) + amount);
    }

    /// @notice Launch -> trade -> identity claim on EURC through the real Portal and the real P2/P3 contracts; the three
    ///         payout modes' launch gas on Arc (via-IR) against §9.2; Arc's block gas limit.
    function test_fork_e2e_eurcLaunchTradeIdentityClaim() public {
        assertEq(block.gaslimit, 30_000_000, "Arc block gas limit");
        PayoutConfig[3] memory modes = [_wallet(address(0xC0FFEE)), _split(10, 0), _identity(X, SUBJECT)];
        string[3] memory names = ["WALLET", "SPLIT(10)", "IDENTITY"];
        address idToken;
        for (uint256 m; m < 3; ++m) {
            LaunchParams memory p = _params(CREATOR, EURC, modes[m]);
            (address token, uint256 g) = _launch(p, CREATOR);
            emit log_named_uint(string.concat("fork launch gas, EURC, ", names[m]), g);
            assertLe(g, 12_000_000, "typical launch <= 12M (9.2)");
            assertEq(registry.escrowOf(token), portal.launches(token).escrow);
            assertEq(registry.creatorOfRecord(token), CREATOR);
            assertEq(uint8(registry.configOf(token).mode), uint8(modes[m].mode));
            if (modes[m].mode == PayoutMode.IDENTITY) idToken = token;
        }

        // Public trading after the snipe window books the identity lane in EURC (6909 claims on Arc's PoolManager).
        vm.warp(vm.getBlockTimestamp() + 1 hours);
        _trade(idToken, TRADER, 500e6);
        ArgusV6Escrow esc = _escrow(idToken);
        bytes32 key = ic.identityKey(X, SUBJECT);
        uint256 owed = esc.identityOwed(key);
        assertGt(owed, 0, "the hook booked the creator lane");
        assertEq(IERC20(EURC).balanceOf(address(esc)), 0, "held as 6909 claims, not EURC");

        uint256 g2 = gasleft();
        _claim(X, SUBJECT, ID_RECIPIENT, _one(idToken));
        emit log_named_uint("fork identity claim gas (EURC, 1 token, 2-of-3)", g2 - gasleft());
        assertEq(IERC20(EURC).balanceOf(ID_RECIPIENT), owed, "paid in EURC through one PoolManager unlock");
        assertEq(esc.identityOwed(key), 0);
        assertTrue(ic.claimedFrom(idToken));
        assertEq(registry.lastActive(idToken), vm.getBlockTimestamp(), "an identity claim counts (R-CR-7)");
        assertEq(ic.nonceOf(key), 1);
    }
}
