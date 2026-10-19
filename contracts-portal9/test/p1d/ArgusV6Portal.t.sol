// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Vm} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {PoolId} from "v4-core/types/PoolId.sol";
import {BalanceDelta} from "v4-core/types/BalanceDelta.sol";
import {SwapParams} from "v4-core/types/PoolOperation.sol";
import {FullMath} from "v4-core/libraries/FullMath.sol";
import {ArgusV6Token} from "../../src/ArgusV6Token.sol";
import {ArgusV6Escrow} from "../../src/ArgusV6Escrow.sol";
import {ArgusV6Locker} from "../../src/ArgusV6Locker.sol";
import {ArgusV6TaxHook} from "../../src/ArgusV6TaxHook.sol";
import {ArgusV6PriceMath} from "../../src/libraries/ArgusV6PriceMath.sol";
import {ArgusV6Fees} from "../../src/libraries/ArgusV6Fees.sol";
import {IArgusV6Portal} from "../../src/interfaces/IArgusV6Portal.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import {IArgusV6TaxHook} from "../../src/interfaces/IArgusV6TaxHook.sol";
import {
    LaunchParams, LaunchRecord, PayoutConfig, PayoutMode, SplitLeg, PricePoolSpec, Lane, DevLock
} from "../../src/types/ArgusV6Types.sol";
import {IArgusV6VestingVault} from "../../src/interfaces/IArgusV6VestingVault.sol";
import {MockUniV3Pool} from "../p1a/mocks/PriceVenueMocks.sol";
import {P1dBase} from "./P1dBase.sol";
import {ArgusV6LineControl} from "../../src/ArgusV6LineControl.sol";
import {ArgusV6SafeOwned} from "../../src/base/ArgusV6SafeOwned.sol";

/// @notice The launch flow (§5 steps 0-13) through plain `launch(p)`, on the REAL P1a/P1b/P1c contracts deployed by the
///         REAL factories: every refusal in its stated order (R-POR-3), the terms hash (R-POR-4), the opening buy and
///         the bond (R-POR-5), the 1-cent seed on every quote (R-POR-6), the tagged swaps (R-POR-7), reserved addresses
///         including the in-flight launch (R-POR-8, v2.12), `Launched` and the record (R-POR-9, R-POR-10), each payout
///         mode with the v2.12 stray-field refusal, the launch fee (R-LC-5), the fee bounds (R-HOOK-2b) and USD
///         anchoring (R-MCAP-1, 2, 5, 6). Both token orderings; 6/8/18-decimal quotes.
/// forge-config: default.isolate = true
contract ArgusV6PortalTest is P1dBase {
    address constant RECIPIENT = address(0xB1B1);
    address constant STRANGER = address(0x5757);

    // ================================================================ helpers
    struct Launched_ {
        address token;
        address creator;
        address quote;
        bytes32 poolId;
        address hook;
        address escrow;
        address locker;
        uint256 positionId;
        PayoutMode payoutMode;
        bytes32 payoutHash;
        bytes32 identityKey;
        uint16 buyTax;
        uint16 sellTax;
        uint16[4] alloc;
        uint16 treasuryBps;
        int24 tickStart;
        int24 tickBond;
        uint256 quotePriceUsd;
        uint256 launchFee;
        address launcher; // v2.32 (AF-121)
    }

    struct Data {
        bytes32 poolId;
        address hook;
        address escrow;
        address locker;
        uint256 positionId;
        PayoutMode payoutMode;
        bytes32 payoutHash;
        bytes32 identityKey;
        uint16 buyTax;
        uint16 sellTax;
        uint16[4] alloc;
        uint16 treasuryBps;
        int24 tickStart;
        int24 tickBond;
        uint256 quotePriceUsd;
        uint256 launchFee;
        address launcher; // v2.32 (AF-121)
    }

    function _launchedLog(Vm.Log[] memory logs) internal view returns (Launched_ memory e) {
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == address(portal) && logs[i].topics[0] == IArgusV6Portal.Launched.selector) {
                e.token = address(uint160(uint256(logs[i].topics[1])));
                e.creator = address(uint160(uint256(logs[i].topics[2])));
                e.quote = address(uint160(uint256(logs[i].topics[3])));
                Data memory d = abi.decode(logs[i].data, (Data));
                e.poolId = d.poolId;
                e.hook = d.hook;
                e.escrow = d.escrow;
                e.locker = d.locker;
                e.positionId = d.positionId;
                e.payoutMode = d.payoutMode;
                e.payoutHash = d.payoutHash;
                e.identityKey = d.identityKey;
                e.buyTax = d.buyTax;
                e.sellTax = d.sellTax;
                e.alloc = d.alloc;
                e.treasuryBps = d.treasuryBps;
                e.tickStart = d.tickStart;
                e.tickBond = d.tickBond;
                e.quotePriceUsd = d.quotePriceUsd;
                e.launchFee = d.launchFee;
                e.launcher = d.launcher;
                return e;
            }
        }
        revert("no Launched");
    }

    /// @dev Market cap in USD (1e18) at pool tick `t`: the hook's own formula (R-MCAP-7), computed here independently.
    function _mcap(int24 t, bool q0, uint8 dec, uint256 priceUsd) internal pure returns (uint256) {
        uint256 tokenPrice = ArgusV6PriceMath.usdPerWholeToken(TickMath.getSqrtPriceAtTick(t), !q0, 18, dec);
        return tokenPrice * 1e9 * priceUsd / 1e18;
    }

    function _expectLaunchRevert(LaunchParams memory p, bytes memory err) internal {
        vm.prank(CREATOR, CREATOR);
        vm.expectRevert(err);
        portal.launch(p);
    }

    function _expectLaunchRevert(LaunchParams memory p, bytes4 err) internal {
        _expectLaunchRevert(p, abi.encodeWithSelector(err));
    }

    function _decimals(address q) internal view returns (uint8) {
        return IERC20Metadata(q).decimals();
    }

    /// @dev All 7 quote configurations: USDC (both orderings, via the token salt) and the six priced quotes.
    function _quoteCase(uint256 i) internal view returns (address q, bool usdcLow) {
        if (i < 6) return (quotes[i], false);
        return (USDC, i == 6);
    }

    // ================================================================ R-POR-2, R-POR-9, R-POR-10: the full flow
    /// @notice §5 end to end, on every quote case (USDC with quote = currency0 and = currency1; 6/8/18-decimal priced
    ///         quotes in both orderings), WALLET payout, an opening buy:
    ///         - R-POR-9: `Launched` carries every term exactly (token, creator, quote, poolId, hook, escrow, locker,
    ///           positionId, payout mode and hash = the hash of `configOf`, identity key, taxes, alloc, treasuryBps,
    ///           ticks, the price used, the launch fee); `OpeningBuy` and `SeedBurned` likewise.
    ///         - R-POR-10: `launches(token)` (incl. quote, pool id and positionId, §5 step 13), `isPortal9Launch`,
    ///           `launchCount`, `tokenAt`.
    ///         - §5 steps 6-8: every exclusion; the token, escrow (snapshots) and hook bound; the whole supply in the
    ///           locker's position (the PositionManager NFT is the locker's), the rounding dust burned; the creator of
    ///           record is `msg.sender` (R-CR-1b, step 9).
    function test_R_POR_2_R_POR_9_R_POR_10_fullLaunchEveryQuoteBothOrderings() public {
        for (uint256 i; i < 8; ++i) {
            (address q, bool usdcLow) = _quoteCase(i < 7 ? i : 6);
            LaunchParams memory p = _params(CREATOR, q);
            if (q == USDC) {
                _orderTokenSalt(p, CREATOR, i == 6 ? true : false);
                usdcLow;
            }
            uint8 dec = _decimals(q);
            p.buyTaxBps = 300;
            p.sellTaxBps = 500;
            p.openingBuyQuote = 100 * 10 ** dec; // $100 or 100 quote
            p.openingBuyRecipient = RECIPIENT;
            p.minTokensOut = 1;
            _finalize(p, CREATOR);
            uint256 countBefore = portal.launchCount();
            vm.recordLogs();
            address token = _launch(p, CREATOR);
            Launched_ memory e = _launchedLog(vm.getRecordedLogs());
            _checkLaunch(p, token, e, countBefore);
        }
    }

    function _checkLaunch(LaunchParams memory p, address token, Launched_ memory e, uint256 countBefore) internal view {
        LaunchRecord memory r = portal.launches(token);
        (PoolKey memory k, bool q0) = _key(token);
        // R-POR-9: Launched.
        assertEq(e.token, token);
        assertEq(e.creator, CREATOR);
        assertEq(e.quote, p.quote);
        assertEq(e.poolId, PoolId.unwrap(k.toId()), "poolId");
        assertEq(e.hook, r.hook);
        assertEq(e.escrow, r.escrow);
        assertEq(e.locker, r.locker);
        assertEq(e.positionId, r.positionId);
        assertEq(uint8(e.payoutMode), uint8(PayoutMode.WALLET));
        assertEq(e.payoutHash, keccak256(abi.encode(creatorRegistry.configOf(token))), "payoutHash = hash(configOf)");
        assertEq(e.identityKey, bytes32(0));
        assertEq(e.buyTax, 300);
        assertEq(e.sellTax, 500);
        for (uint256 j; j < 4; ++j) {
            assertEq(e.alloc[j], p.alloc[j]);
        }
        assertEq(e.treasuryBps, 3_000);
        assertEq(e.tickStart, r.tickStart);
        assertEq(e.tickBond, r.tickBond);
        assertEq(e.quotePriceUsd, p.quote == USDC ? 1e18 : 2e18);
        assertEq(e.launchFee, 0);
        assertEq(e.launcher, CREATOR, "launcher = the EOA creator (AF-121)");
        // R-POR-10: the record and the listing.
        assertEq(r.quote, p.quote);
        assertEq(r.poolId, e.poolId);
        assertEq(r.tokenIsToken0, !q0);
        assertEq(q0, p.quote < token);
        assertTrue(portal.isPortal9Launch(token));
        assertEq(portal.launchCount(), countBefore + 1);
        assertEq(portal.tokenAt(countBefore), token);
        _checkBinds(p, token, r);
        _checkSupply(p, token, r);
    }

    /// @dev Steps 6-7: exclusions and binds; step 10: the bond.
    function _checkBinds(LaunchParams memory p, address token, LaunchRecord memory r) internal view {
        ArgusV6Token t = ArgusV6Token(token);
        address[13] memory ex = [
            address(pm),
            address(posm),
            address(portal),
            token, // v2.19 R-TOK-4 (ESCROW-03): the token excludes itself at construction
            r.escrow,
            r.locker,
            r.hook,
            address(executor),
            address(vault),
            address(desk),
            address(identity),
            address(router),
            DEAD
        ];
        for (uint256 j; j < ex.length; ++j) {
            assertTrue(t.isExcluded(ex[j]), "excluded");
        }
        assertEq(t.hook(), r.hook);
        assertEq(t.escrow(), r.escrow);
        assertEq(t.locker(), r.locker);
        assertEq(t.vault(), address(vault));
        assertEq(t.lineControl(), address(lineControl));
        ArgusV6Escrow es = ArgusV6Escrow(r.escrow);
        assertEq(es.treasuryBps(), 3_000);
        assertEq(es.quote(), p.quote);
        assertEq(es.minCrankRaw(), p.quote == USDC ? 1e6 : 1);
        assertEq(es.router(), address(router));
        assertEq(es.laneExecutor(), address(executor));
        assertEq(address(es.creatorRegistry()), address(creatorRegistry));
        assertEq(es.identityClaims(), address(identity));
        assertEq(ArgusV6TaxHook(r.hook).poolId(), r.poolId);
        assertEq(ArgusV6TaxHook(r.hook).dividendShareBps(), es.dividendShareBps());
        (int24 bl,) = ArgusV6TaxHook(r.hook).bondTickLive();
        assertEq(bl, r.tickBond, "the bond bound at the anchored tick (step 10)");
    }

    /// @dev Step 8: the whole supply sits in the locker's position; step 9: the creator of record; nothing held.
    function _checkSupply(LaunchParams memory p, address token, LaunchRecord memory r) internal view {
        ArgusV6Token t = ArgusV6Token(token);
        ArgusV6Locker lk = ArgusV6Locker(r.locker);
        assertEq(lk.positionId(), r.positionId);
        assertEq(IERC721(address(posm)).ownerOf(r.positionId), r.locker);
        assertEq(t.balanceOf(address(portal)), 0);
        assertEq(t.balanceOf(r.locker), 0);
        uint256 dead = t.balanceOf(DEAD);
        uint256 inPool = t.balanceOf(address(pm));
        uint256 opened = t.balanceOf(RECIPIENT);
        assertEq(inPool + dead + opened, 1e27, "every token is in the pool, burned, or the opening buy's");
        assertGt(opened, 0);
        // Step 9: the creator of record is msg.sender.
        assertEq(creatorRegistry.creatorOfRecord(token), CREATOR);
        assertEq(IERC20(p.quote).balanceOf(address(portal)), 0);
    }

    // ================================================================ R-POR-3: refusal order
    /// @notice R-POR-3: every §5 refusal, in its stated order. One launch that violates EVERY check at once is fixed one
    ///         check at a time; each fix reveals exactly the next refusal:
    ///         step 0 `LaunchesPaused`, `LaunchExpired`; 0b `LaunchFeeTooHigh`, `LaunchFeeUnpaid`; 1 `QuoteNotAdmitted`,
    ///         `QuoteRevoked`, `DecimalsMismatch`, `PriceUnavailable`; 2 `TermsChanged`; 3 `TaxOutOfBounds`,
    ///         `AllocationSum`, `DividendShareNotExact`, `NameTooLong`, `SymbolTooLong`, `SymbolIsQuoteSymbol`,
    ///         `SnipeListTooLong`, `DuplicateSnipe`, `ReservedAddress` (snipe), `PayoutFieldOfOtherMode`,
    ///         `ReservedAddress` (payee), `ReservedAddress` (opening-buy recipient), `TokenSaltUsed`, `PartsSaltUsed`;
    ///         5 `HookMismatch`; 11 `SeedTooExpensive`. Every one of them happens before any deploy (no factory is
    ///         called). Step 12's `Slippage` comes after the deploys (R-POR-5 test; v2.32 AF-100: the opening buy may
    ///         cross the bond, so `BundleCrossedTheBond` is gone).
    function test_R_POR_3_everyRefusalInStatedOrder() public {
        address q = quotes[3]; // 8 decimals, quote = currency1
        // A used token salt and used parts salt, for the step-3 address checks.
        LaunchParams memory used = _params(CREATOR, q);
        _launch(used, CREATOR);

        address unadmitted = address(0x0BAD0BAD);
        deployCodeTo("MockTokens.sol:MockERC20D", abi.encode("Nope", "NOPE", uint8(8)), unadmitted);

        LaunchParams memory p = _params(CREATOR, q);
        // Violate everything.
        vm.prank(SAFE);
        lineControl.pause();
        p.deadline = vm.getBlockTimestamp() - 1;
        vm.prank(SAFE);
        lineControl.setLaunchFee(1e6);
        p.maxLaunchFee = 0;
        vm.prank(CREATOR);
        IERC20(USDC).approve(address(portal), 0);
        p.quote = unadmitted;
        p.expectedTermsHash = bytes32(uint256(1));
        p.buyTaxBps = 99;
        p.alloc = [uint16(2_000), 4_000, 1_000, 2_000];
        p.name = "0123456789012345678901234567890123456789012345678901234567890123X"; // 65 bytes
        p.symbol = "0123456789ABCDEFG"; // 17 bytes
        p.snipeList = new address[](26);
        // forge-lint: disable-next-line(unsafe-typecast)
        p.payout.provider = bytes32("x"); // a field of another mode on a WALLET config
        p.payout.wallet = address(router); // reserved
        p.openingBuyQuote = 10_000e8; // $20,000 at $2: would cross the bond
        p.openingBuyRecipient = address(pm); // reserved
        p.tokenSalt = used.tokenSalt;
        p.partsSalt = used.partsSalt;
        p.hookSalt = bytes32(uint256(7)); // unmined
        p.maxSeedQuote = 0;
        p.minTokensOut = type(uint256).max;
        _fund(q, CREATOR, 1e40);
        _fund(unadmitted, CREATOR, 0);

        vm.expectCall(address(tokenFactory), abi.encodeWithSelector(tokenFactory.deployToken.selector), 0);
        vm.expectCall(address(partsFactory), abi.encodeWithSelector(partsFactory.deployEscrow.selector), 0);
        vm.expectCall(address(hookFactory), abi.encodeWithSelector(hookFactory.deployHook.selector), 0);

        _expectLaunchRevert(p, IArgusV6Portal.LaunchesPaused.selector);
        vm.prank(SAFE);
        lineControl.unpause();
        _expectLaunchRevert(p, IArgusV6Portal.LaunchExpired.selector);
        p.deadline = vm.getBlockTimestamp();
        _expectLaunchRevert(p, IArgusV6Portal.LaunchFeeTooHigh.selector);
        p.maxLaunchFee = 1e6;
        _expectLaunchRevert(p, IArgusV6Portal.LaunchFeeUnpaid.selector);
        _fund(USDC, CREATOR, 1e12);
        _expectLaunchRevert(p, IArgusV6Portal.QuoteNotAdmitted.selector);
        p.quote = q;
        vm.prank(SAFE);
        reg.setRevoked(q, true);
        _expectLaunchRevert(p, IArgusV6Portal.QuoteRevoked.selector);
        vm.prank(SAFE);
        reg.setRevoked(q, false);
        vm.mockCall(q, abi.encodeWithSelector(IERC20Metadata.decimals.selector), abi.encode(uint8(9)));
        _expectLaunchRevert(p, IArgusV6Portal.DecimalsMismatch.selector);
        vm.clearMockedCalls();
        _setPrice(q, 0); // the reader fails: no usable pool
        _expectLaunchRevert(p, IArgusV6Portal.PriceUnavailable.selector);
        _setPrice(q, 2e18);
        (bytes32 h,,,,) = portal.previewTerms(p.quote, p.buyTaxBps, p.sellTaxBps, p.alloc);
        _expectLaunchRevert(p, abi.encodeWithSelector(IArgusV6Portal.TermsChanged.selector, bytes32(uint256(1)), h));
        p.expectedTermsHash = h;
        _expectLaunchRevert(p, abi.encodeWithSelector(IArgusV6Portal.TaxOutOfBounds.selector, uint16(99), uint16(100)));
        p.buyTaxBps = 100;
        _rehash(p);
        _expectLaunchRevert(p, abi.encodeWithSelector(IArgusV6Portal.AllocationSum.selector, uint256(9_000)));
        p.alloc = [uint16(2_000), 6_000, 1, 1_999]; // sums to 10,000; (7,000 x 1) % 10,000 != 0
        _rehash(p);
        _expectLaunchRevert(p, IArgusV6Portal.DividendShareNotExact.selector);
        p.alloc = [uint16(2_000), 4_000, 2_000, 2_000];
        _rehash(p);
        _expectLaunchRevert(p, IArgusV6Portal.NameTooLong.selector);
        p.name = used.name; // (64 bytes is allowed: test_R_POR_3_symbolExactBytesOnly)
        _expectLaunchRevert(p, IArgusV6Portal.SymbolTooLong.selector);
        p.symbol = "USDC"; // exactly an admitted quote's symbol
        _expectLaunchRevert(p, IArgusV6Portal.SymbolIsQuoteSymbol.selector);
        p.symbol = used.symbol; // the used token's name and symbol, so its salt reuse is caught below
        _expectLaunchRevert(p, abi.encodeWithSelector(IArgusV6Portal.SnipeListTooLong.selector, uint256(26)));
        p.snipeList = new address[](3);
        p.snipeList[0] = address(0x51);
        p.snipeList[1] = address(0x52);
        p.snipeList[2] = address(0x51);
        _expectLaunchRevert(p, abi.encodeWithSelector(IArgusV6Portal.DuplicateSnipe.selector, address(0x51)));
        p.snipeList[2] = address(lineControl);
        _expectLaunchRevert(p, abi.encodeWithSelector(IArgusV6Portal.ReservedAddress.selector, address(lineControl)));
        p.snipeList[2] = address(0x53);
        _expectLaunchRevert(p, IArgusV6Portal.PayoutFieldOfOtherMode.selector);
        p.payout.provider = bytes32(0);
        _expectLaunchRevert(p, abi.encodeWithSelector(IArgusV6Portal.ReservedAddress.selector, address(router)));
        p.payout.wallet = PAYEE;
        _expectLaunchRevert(p, abi.encodeWithSelector(IArgusV6Portal.ReservedAddress.selector, address(pm)));
        p.openingBuyRecipient = RECIPIENT;
        _expectLaunchRevert(p, IArgusV6Portal.TokenSaltUsed.selector);
        p.tokenSalt = keccak256("new token salt");
        _expectLaunchRevert(p, IArgusV6Portal.PartsSaltUsed.selector);
        p.partsSalt = keccak256("new parts salt");
        _expectLaunchRevert(p, IArgusV6Portal.HookMismatch.selector);
        p.hookSalt = _mineHookSalt(CREATOR, p);
        _expectLaunchRevert(p, IArgusV6Portal.SeedTooExpensive.selector);

        // Every refusal above ran before any deploy (the expectCall counts of 0 are checked at the end of this test).
        // After the deploys only step 12's refusals remain: `test_R_POR_5_R_MCAP_6_openingBuyNeverCrossesTheBond`.
    }

    function _rehash(LaunchParams memory p) internal view {
        (p.expectedTermsHash,,,,) = portal.previewTerms(p.quote, p.buyTaxBps, p.sellTaxBps, p.alloc);
    }

    // ================================================================ R-POR-4: the terms hash
    /// @notice R-POR-4: `termsHash = keccak256(abi.encode(PORTAL_VERSION, treasuryBps, launchFee, quote, decimals,
    ///         priceSourceHash, minCrankRaw, START_MCAP_USD, BOND_MCAP_USD, basketCompositionHash (0 for TOKEN),
    ///         SEED_USD_CENTS, buyTaxBps, sellTaxBps, alloc))`, computed here from first principles; `previewTerms`
    ///         returns it with the seed, `treasuryBps`, `launchFee` and the price used. Every value the launch snapshots
    ///         is in it: a change to `treasuryBps`, `launchFee`, the price source (`setPricePools`), `minCrankRaw`, the
    ///         taxes or the allocation refuses an in-flight launch with `TermsChanged(expected, actual)`. The seed and
    ///         the ticks are NOT hashed (they move with the price): a price move alone does not change the hash.
    ///         R-MCAP-5: the Safe cannot re-size a quote's economics; its only lever, the price source, is hashed.
    function test_R_POR_4_R_MCAP_5_termsHashCoversEverySnapshot() public {
        address q = quotes[2];
        uint16[4] memory alloc = [uint16(2_000), 4_000, 2_000, 2_000];
        (bytes32 h, uint256 seed, uint16 tb, uint256 fee, uint256 price) = portal.previewTerms(q, 200, 300, alloc);
        // All fields are static, so abi.encode(a..n) == abi.encode(a..g) ++ abi.encode(h..n) (split for the stack).
        bytes32 manual = keccak256(
            bytes.concat(
                abi.encode(portal.PORTAL_VERSION(), uint16(3_000), uint256(0), q, uint8(8), reg.priceSourceHash(q), uint256(1)),
                abi.encode(START, BOND, bytes32(0), uint256(1), uint16(200), uint16(300), alloc)
            )
        );
        assertEq(h, manual, "the R-POR-4 formula");
        assertEq(tb, 3_000);
        assertEq(fee, 0);
        assertEq(price, 2e18);
        assertEq(seed, FullMath.mulDivRoundingUp(1e16, 1e8, 2e18));
        assertEq(portal.START_MCAP_USD(), START);
        assertEq(portal.BOND_MCAP_USD(), BOND);
        assertEq(portal.SEED_USD_CENTS(), 1);
        assertEq(portal.MAX_BUNDLE(), 1);

        // A price move alone: same hash, different seed.
        _setPrice(q, 3e18);
        (bytes32 h2, uint256 seed2,,,) = portal.previewTerms(q, 200, 300, alloc);
        assertEq(h2, h, "the price is not hashed");
        assertTrue(seed2 != seed);
        _setPrice(q, 2e18);

        // Each snapshotted value, changed after the launcher signed off on `h`.
        for (uint256 i; i < 6; ++i) {
            _termsChangedCase(q, i);
        }
    }

    function _termsChangedCase(address q, uint256 i) internal {
        LaunchParams memory p = _params(CREATOR, q);
        p.buyTaxBps = 200;
        p.sellTaxBps = 300;
        _finalize(p, CREATOR);
        bytes32 expected = p.expectedTermsHash;
        uint256 snap = vm.snapshotState();
        vm.startPrank(SAFE);
        if (i == 0) lineControl.setTreasuryBps(2_000);
        if (i == 1) lineControl.setLaunchFee(1);
        if (i == 3) reg.setMinCrankRaw(q, 2);
        vm.stopPrank();
        if (i == 2) _repoint(q);
        if (i == 4) p.buyTaxBps = 250; // the launcher's own fields are hashed too
        if (i == 5) p.alloc = [uint16(1_000), 5_000, 2_000, 2_000];
        (bytes32 actual,,,,) = portal.previewTerms(q, p.buyTaxBps, p.sellTaxBps, p.alloc);
        assertTrue(actual != expected);
        _fund(q, CREATOR, 1e40);
        _fund(USDC, CREATOR, 1e12);
        _expectLaunchRevert(p, abi.encodeWithSelector(IArgusV6Portal.TermsChanged.selector, expected, actual));
        vm.revertToState(snap);
    }

    /// @dev The Safe re-points the quote's price source (same price, new pool): `priceSourceHash` changes.
    function _repoint(address q) internal {
        MockUniV3Pool np = new MockUniV3Pool(USDC, q, 3_000);
        reader.setConfirmed(readerFactory, address(np), true);
        reader.setPrice(address(np), 2e18);
        PricePoolSpec[] memory specs = new PricePoolSpec[](1);
        specs[0].factory = readerFactory;
        specs[0].pool = address(np);
        specs[0].twapWindow = 600;
        specs[0].minLiquidity = 1;
        vm.prank(SAFE);
        reg.setPricePools(q, specs, 0);
    }

    // ================================================================ R-POR-5: the opening buy
    /// @notice R-POR-5 / R-MCAP-6 (v2.32, AF-100, J10, M 2026-10-17): the opening buy (one recipient, `MAX_BUNDLE = 1`,
    ///         no size cap) may cross the bond; only `out < minTokensOut` (`Slippage`) refuses it. A buy of 5,000 quote
    ///         ($10,000, past the ~$8,107 that reaches $45,000) launches and leaves the pool tick past the bond tick;
    ///         `minTokensOut = out + 1` still reverts `Slippage` and `out` exactly passes. Both orderings. The opening
    ///         buy stays OPENING (taxed, surcharge-exempt): its fee is the tax exactly, no surcharge.
    ///         Cites R-POR-5 (spec v2.32 §0.24, AF-100: the bond check is struck).
    function test_R_POR_5_R_MCAP_6_openingBuyMayCrossTheBond() public {
        for (uint256 o; o < 2; ++o) {
            address q = quotes[4 + o]; // 18 decimals, both orderings
            LaunchParams memory p = _params(CREATOR, q);
            p.openingBuyRecipient = RECIPIENT;
            p.openingBuyQuote = 5_000e18;
            _fund(q, CREATOR, 1e40);
            // Dry-run to learn `out`, then require out + 1 (refused) and out (launches).
            uint256 snap = vm.snapshotState();
            address token = _launch(p, CREATOR);
            uint256 out = IERC20(token).balanceOf(RECIPIENT);
            vm.revertToState(snap);
            p.minTokensOut = out + 1;
            _expectLaunchRevert(p, IArgusV6Portal.Slippage.selector);
            p.minTokensOut = type(uint256).max;
            _expectLaunchRevert(p, IArgusV6Portal.Slippage.selector);
            p.minTokensOut = out;
            vm.recordLogs();
            token = _launch(p, CREATOR);
            Vm.Log[] memory logs = vm.getRecordedLogs();
            assertEq(IERC20(token).balanceOf(RECIPIENT), out);
            _assertOpeningBuyLog(logs, token, 5_000e18, out);
            LaunchRecord memory r = portal.launches(token);
            int24 tick = _tick(token);
            assertTrue(o == 0 ? tick <= r.tickBond : tick >= r.tickBond, "the opening buy crossed the bond");
            // OPENING class: taxed (1%), surcharge-exempt, in second 0.
            _assertFee(ArgusV6TaxHook(r.hook), logs, 5_000e18, p.buyTaxBps, true);
        }
    }

    /// @notice J10 latch (AF-100; the dev team, 2026-10-19: R-HOOK-7 as written). What an opening buy past the bond does
    ///         to the bond latch, measured: (1) the launch itself never latches (seed and opening buy are FULL and
    ///         SURCHARGE-ONLY, R-HOOK-7), so `bonded()` is false when `launch` returns; (2) a public buy in the SAME
    ///         block after the launch does not latch either: the latch compares the BLOCK-OPENING tick (R-MCAP-7),
    ///         and the launch block opened at the start tick; (3) the first public-class swap of the NEXT block latches
    ///         (its block-opening tick is the post-launch tick, past the bond), here a small sell, on a priced quote
    ///         (the shared bond price read) and on USDC (`isUsd`, no read). So an opening buy past the bond latches
    ///         on the first public swap after the launch block, never within the launch.
    ///         Cites R-POR-5 (spec v2.32 §0.24, AF-100: the latch result recorded).
    function test_J10_openingBuyPastTheBondLatchesOnTheNextBlocksFirstPublicSwap() public {
        address[2] memory qs = [quotes[4], USDC];
        uint256[2] memory buys = [uint256(5_000e18), 10_000e6];
        for (uint256 i; i < 2; ++i) {
            LaunchParams memory p = _params(CREATOR, qs[i]);
            p.openingBuyRecipient = RECIPIENT;
            p.openingBuyQuote = buys[i];
            _finalize(p, CREATOR);
            address token = _launch(p, CREATOR);
            LaunchRecord memory r = portal.launches(token);
            ArgusV6TaxHook h = ArgusV6TaxHook(r.hook);
            (PoolKey memory k, bool q0) = _key(token);
            int24 afterLaunch = _tick(token);
            assertTrue(q0 ? afterLaunch <= r.tickBond : afterLaunch >= r.tickBond, "past the bond");
            assertFalse(h.bonded(), "(1) the launch never latches");
            // (2) Same block, after the window's 3 s (no surcharge), a public buy: the block opened below the bond.
            vm.warp(vm.getBlockTimestamp() + 3);
            // forge-lint: disable-next-line(unsafe-typecast)
            _swap(STRANGER, k, q0, true, -int256(10 ** IERC20Metadata(qs[i]).decimals()));
            assertFalse(h.bonded(), "(2) the launch block opened at the start tick");
            // (3) Next block: the first public-class swap latches, at the block-opening tick.
            vm.roll(vm.getBlockNumber() + 1);
            int24 open = _tick(token);
            vm.recordLogs();
            // forge-lint: disable-next-line(unsafe-typecast)
            _swap(RECIPIENT, k, q0, false, -int256(1e18));
            assertTrue(h.bonded(), "(3) the next block's first public swap latches");
            Vm.Log[] memory logs = vm.getRecordedLogs();
            bool seen;
            for (uint256 j; j < logs.length; ++j) {
                if (logs[j].emitter == address(h) && logs[j].topics[0] == IArgusV6TaxHook.Bonded.selector) {
                    (int24 t,,) = abi.decode(logs[j].data, (int24, uint256, uint256));
                    assertEq(t, open, "Bonded at the block-opening tick");
                    seen = true;
                }
            }
            assertTrue(seen, "Bonded emitted");
        }
    }

    /// @notice AF-100 with a dev lock: an opening buy past the bond with `lockBps` 5,000 launches; the FULL output is
    ///         split exactly (half to the vault for the recipient, the rest liquid), and the tick is past the bond.
    ///         Cites R-POR-5 (spec v2.32 §0.24, AF-100: the dev-lock path past the bond).
    function test_R_POR_5_devLockOpeningBuyPastTheBond() public {
        address q = quotes[4];
        LaunchParams memory p = _params(CREATOR, q);
        p.openingBuyRecipient = RECIPIENT;
        p.openingBuyQuote = 5_000e18;
        p.devLock = DevLock(5_000, 30 days, 7 days, 10);
        _finalize(p, CREATOR);
        vm.recordLogs();
        address token = _launch(p, CREATOR);
        (,, uint256 out) = _openingBuyLog(vm.getRecordedLogs(), token);
        LaunchRecord memory r = portal.launches(token);
        int24 tick = _tick(token);
        assertTrue(r.tokenIsToken0 ? tick >= r.tickBond : tick <= r.tickBond, "past the bond");
        uint256 locked = out * 5_000 / 10_000;
        assertEq(IERC20(token).balanceOf(address(vault)), locked, "the locked half in the vault");
        assertEq(IERC20(token).balanceOf(RECIPIENT), out - locked, "the rest liquid");
        assertEq(vault.lockedTotal(token), locked);
    }

    /// @notice AF-104 (R3; accepted, M 2026-10-18; no code change): a dust SELL in second 0. The tax on the quote
    ///         output rounds UP (`quoteFeeFromGross`, R-HOOK-11) and the surcharge rounds DOWN (`_surcharge`), so a
    ///         sell whose gross quote is under 100 base units can pay more than R-HOOK-5's 9,900 bps of its gross, up
    ///         to all of it, never more; a sell whose rounded-up tax would take its whole gross reverts. A normal sell
    ///         in the same second stays within the cap.
    ///         Cites R-HOOK-5 (spec v2.32 §0.24, AF-104: the dust case recorded as accepted).
    function test_R_HOOK_5_dustSellInSecondZero() public {
        LaunchParams memory p = _params(CREATOR, USDC);
        p.openingBuyRecipient = RECIPIENT;
        p.openingBuyQuote = 100e6;
        _finalize(p, CREATOR);
        address token = _launch(p, CREATOR);
        ArgusV6TaxHook h = ArgusV6TaxHook(portal.launches(token).hook);
        (PoolKey memory k, bool q0) = _key(token);
        bool overCap;
        uint256 amount = 1e18; // about 2-5 base units of USDC at this price
        for (uint256 i; i < 12; ++i) {
            vm.recordLogs();
            // forge-lint: disable-next-line(unsafe-typecast)
            _swap(RECIPIENT, k, q0, false, -int256(amount));
            (uint256 gross, uint256 fee, uint256 sur) = _sellFee(h, vm.getRecordedLogs());
            assertLe(fee + sur, gross, "never more than the gross");
            if ((fee + sur) * 10_000 > gross * 9_900) overCap = true;
            amount *= 2;
        }
        assertTrue(overCap, "a dust sell pays above 9,900 bps of its gross (accepted)");
        // A sell of a tenth of a token, worth under one base unit: gross 0, which the rounded-up tax would take
        // whole; refused (`_swap`'s own mint and approvals ran above, so the trader's swap is the next call).
        SwapParams memory sp;
        sp.zeroForOne = !q0; // a sell pays the token in
        sp.amountSpecified = -1e17;
        sp.sqrtPriceLimitX96 = sp.zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1;
        vm.prank(RECIPIENT, RECIPIENT);
        vm.expectRevert();
        trader.swap(k, sp);
        // A normal sell in second 0: within the cap.
        vm.recordLogs();
        // forge-lint: disable-next-line(unsafe-typecast)
        _swap(RECIPIENT, k, q0, false, -int256(1_000_000e18));
        (uint256 g2, uint256 f2, uint256 s2) = _sellFee(h, vm.getRecordedLogs());
        assertGt(s2, 0, "second 0: the surcharge applies");
        assertLe((f2 + s2) * 10_000, g2 * 9_900 + 10_000, "within the cap (one unit of rounding)");
    }

    /// @dev The sell's (gross quote, tax, surcharge) from its `FeeBooked` (gross = the trader's net + both).
    function _sellFee(ArgusV6TaxHook h, Vm.Log[] memory logs) internal view returns (uint256 gross, uint256 fee, uint256 sur) {
        uint256 net;
        for (uint256 k; k < logs.length; ++k) {
            if (logs[k].emitter == address(h) && logs[k].topics[0] == IArgusV6TaxHook.FeeBooked.selector) {
                (,, fee,,,, sur) = abi.decode(logs[k].data, (bool, bool, uint256, uint256, uint256, uint256, uint256));
            }
            if (logs[k].emitter == USDC && logs[k].topics[0] == keccak256("Transfer(address,address,uint256)")
                && address(uint160(uint256(logs[k].topics[1]))) == address(pm)
                && address(uint160(uint256(logs[k].topics[2]))) == RECIPIENT) {
                net = abi.decode(logs[k].data, (uint256));
            }
        }
        gross = net + fee + sur;
    }

    /// @notice Delta D1 (I8b, owner ruling 2026-10-08): the opening buy's `-amountIn` is a checked `SafeCast.toInt256`.
    ///         On the plain `launch` path nothing rejects `openingBuyQuote = 2^256 - 10^21` before the cast (the launcher
    ///         is funded, the seed buy runs): before D1 `-int256(q)` wrapped to +10^21, an exact-OUTPUT buy of 10^21
    ///         token units with `OpeningBuy.quoteIn = q` (false). It now reverts at the cast,
    ///         `SafeCastOverflowedUintToInt(q)`; the permit paths reject it earlier (ArgusV6PortalPermit). A normal
    ///         opening buy still emits the exact `quoteIn`.
    ///         Cites R-POR-5 as amended in spec v2.29 (the opening buy amount is a checked `SafeCast.toInt256`).
    function test_DeltaD1_I8b_openingBuyAmountIsCheckedCast() public {
        address q = quotes[4];
        uint256 huge = type(uint256).max - 1e21 + 1; // 2^256 - 10^21
        LaunchParams memory p = _params(CREATOR, q);
        p.openingBuyQuote = huge;
        p.openingBuyRecipient = RECIPIENT;
        _finalize(p, CREATOR);
        _fund(q, CREATOR, 1e40);
        _fund(USDC, CREATOR, 1e12);
        _expectLaunchRevert(p, abi.encodeWithSelector(SafeCast.SafeCastOverflowedUintToInt.selector, huge));
        // The bound itself: 2^255 is the smallest amount that does not cast.
        p.openingBuyQuote = uint256(type(int256).max) + 1;
        _expectLaunchRevert(
            p, abi.encodeWithSelector(SafeCast.SafeCastOverflowedUintToInt.selector, uint256(type(int256).max) + 1)
        );

        // A normal opening buy: the event carries exactly the quote paid in.
        p = _params(CREATOR, q);
        p.openingBuyQuote = 100e18;
        p.openingBuyRecipient = RECIPIENT;
        _finalize(p, CREATOR);
        uint256 before = IERC20(q).balanceOf(CREATOR);
        vm.recordLogs();
        address token = _launch(p, CREATOR);
        uint256 out = IERC20(token).balanceOf(RECIPIENT);
        assertGt(out, 0);
        _assertOpeningBuyLog(vm.getRecordedLogs(), token, 100e18, out);
        (, uint256 seed,,,) = portal.previewTerms(p.quote, p.buyTaxBps, p.sellTaxBps, p.alloc);
        assertEq(before + 1e40 - IERC20(q).balanceOf(CREATOR), seed + 100e18, "paid exactly the seed + quoteIn");
    }

    /// @notice Delta D1 (I9, owner ruling 2026-10-08): a line built on a FRESH LineControl (factories, Portal, wiring,
    ///         all as in setUp) refuses every launch with `LaunchesPaused` until the Safe unpauses; the pauser cannot
    ///         open it; then the same params launch.
    function test_DeltaD1_I9_freshLineLaunchesOnlyAfterSafeUnpause() public {
        lineControl = new ArgusV6LineControl(SAFE, address(0xBA05E));
        _deployLine(); // a new Portal wired to the fresh LineControl
        assertTrue(portal.wired());
        assertTrue(lineControl.launchesPaused());
        LaunchParams memory p = _params(CREATOR, USDC);
        _fund(USDC, CREATOR, 1e12);
        _expectLaunchRevert(p, IArgusV6Portal.LaunchesPaused.selector);
        vm.prank(address(0xBA05E));
        vm.expectRevert(ArgusV6SafeOwned.NotSafe.selector);
        lineControl.unpause();
        _expectLaunchRevert(p, IArgusV6Portal.LaunchesPaused.selector);
        vm.prank(SAFE);
        lineControl.unpause();
        address token = _launch(p, CREATOR);
        assertTrue(portal.isPortal9Launch(token));
    }

    function _assertOpeningBuyLog(Vm.Log[] memory logs, address token, uint256 quoteIn, uint256 out) internal view {
        for (uint256 k; k < logs.length; ++k) {
            if (logs[k].emitter == address(portal) && logs[k].topics[0] == IArgusV6Portal.OpeningBuy.selector) {
                assertEq(address(uint160(uint256(logs[k].topics[1]))), token);
                assertEq(address(uint160(uint256(logs[k].topics[2]))), RECIPIENT);
                (uint256 qi, uint256 to) = abi.decode(logs[k].data, (uint256, uint256));
                assertEq(qi, quoteIn);
                assertEq(to, out);
                return;
            }
        }
        revert("no OpeningBuy");
    }

    // ================================================================ R-POR-6: the seed
    /// @notice R-POR-6 (v2.5: one cent on every quote): the seed is 0.01 USDC = 10,000 base units on USDC and
    ///         `ceil($0.01 x 10^dec / price)` (at least 1 base unit) on any other quote, at several prices; it is pulled
    ///         from `msg.sender` by `transferFrom` (never native value), swapped as `SEED` and its tokens go to dEaD
    ///         (`SeedBurned`); `maxSeedQuote` bounds it (`SeedTooExpensive` at seed - 1, a launch at exactly seed).
    function test_R_POR_6_oneCentSeedEveryQuote() public {
        uint256[3] memory prices = [uint256(2e18), 0.37e18, 61_234.5e18];
        for (uint256 i; i < 7; ++i) {
            (address q,) = _quoteCase(i);
            for (uint256 j; j < (q == USDC ? 1 : 3); ++j) {
                if (q != USDC) _setPrice(q, prices[j]);
                uint256 price = q == USDC ? 1e18 : prices[j];
                uint8 dec = _decimals(q);
                uint256 expected = FullMath.mulDivRoundingUp(1e16, 10 ** dec, price);
                if (expected == 0) expected = 1;
                if (q == USDC) assertEq(expected, 10_000, "0.01 USDC");
                LaunchParams memory p = _params(CREATOR, q);
                (, uint256 seed,,,) = portal.previewTerms(q, 100, 100, p.alloc);
                assertEq(seed, expected, "seed");
                p.maxSeedQuote = seed - 1;
                _fund(q, CREATOR, 1e40);
                _fund(USDC, CREATOR, 1e12);
                _expectLaunchRevert(p, IArgusV6Portal.SeedTooExpensive.selector);
                p.maxSeedQuote = seed;
                uint256 before = IERC20(q).balanceOf(CREATOR);
                uint256 deadBefore = 0;
                vm.recordLogs();
                vm.prank(CREATOR, CREATOR);
                address token = portal.launch(p);
                assertEq(before - IERC20(q).balanceOf(CREATOR), seed, "exactly the seed, from msg.sender");
                Vm.Log[] memory logs = vm.getRecordedLogs();
                bool found;
                for (uint256 k; k < logs.length; ++k) {
                    if (logs[k].emitter == address(portal) && logs[k].topics[0] == IArgusV6Portal.SeedBurned.selector) {
                        (uint256 qin, uint256 burned) = abi.decode(logs[k].data, (uint256, uint256));
                        assertEq(qin, seed);
                        assertGt(burned, 0);
                        assertGe(IERC20(token).balanceOf(DEAD), burned + deadBefore, "seed tokens to dEaD");
                        found = true;
                    }
                }
                assertTrue(found, "SeedBurned");
            }
            if (q != USDC) _setPrice(q, 2e18);
        }
    }

    // ================================================================ R-POR-7: tagged swaps
    /// @notice R-POR-7 / R-HOOK-4 (Portal side): the seed swap is `SEED` (fully exempt: no fee booked) and the opening
    ///         buy is `OPENING` (taxed, surcharge-exempt even in second 0: `FeeBooked` with surcharge 0 and the fee
    ///         exactly `ceil(tax x gross)`).
    function test_R_POR_7_seedExemptOpeningTaxedNoSurcharge() public {
        LaunchParams memory p = _params(CREATOR, quotes[0]);
        p.buyTaxBps = 700;
        p.openingBuyQuote = 1_000e6;
        p.openingBuyRecipient = RECIPIENT;
        _finalize(p, CREATOR);
        vm.recordLogs();
        address token = _launch(p, CREATOR);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        address hook = portal.launches(token).hook;
        uint256 booked;
        for (uint256 k; k < logs.length; ++k) {
            if (logs[k].emitter == hook && logs[k].topics[0] == IArgusV6TaxHook.FeeBooked.selector) {
                ++booked;
                (bool isBuy, bool exactInput, uint256 fee,,,, uint256 surcharge) =
                    abi.decode(logs[k].data, (bool, bool, uint256, uint256, uint256, uint256, uint256));
                assertTrue(isBuy && exactInput);
                assertEq(fee, uint256(1_000e6 * 700 + 9_999) / 10_000, "ceil(7% of the gross)");
                assertEq(surcharge, 0, "OPENING is surcharge-exempt");
            }
        }
        assertEq(booked, 1, "the SEED swap books nothing; the OPENING swap books once");
    }

    // ================================================================ ESCROW-03 (v2.19)
    /// @notice ESCROW-03 (v2.19, R15a Q2), on a real launch (AUDIT_REGRESSION_MAP §3.2, asserts flipped to the fix):
    ///         tokens a holder sends to the token's own address leave the eligible supply and earn nothing, so no
    ///         dividend is stranded in the escrow's liability; the remaining holders' ledgers absorb the whole slice.
    function test_ESCROW03_tokenSelfAddressDividends() public {
        address token = _launch(_params(CREATOR, quotes[0]), CREATOR);
        ArgusV6Token t = ArgusV6Token(token);
        ArgusV6Escrow es = ArgusV6Escrow(portal.launches(token).escrow);
        assertTrue(t.isExcluded(token), "excluded at construction");
        vm.warp(vm.getBlockTimestamp() + 3);
        vm.roll(vm.getBlockNumber() + 1);
        (PoolKey memory k, bool q0) = _key(token);
        _swap(STRANGER, k, q0, true, -int256(1_000e6));
        uint256 held = t.balanceOf(STRANGER);
        uint256 supplyBefore = t.eligibleSupply();
        vm.prank(STRANGER);
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        t.transfer(token, held / 2);
        assertEq(t.balanceOf(token), held / 2);
        assertEq(t.eligibleSupply(), supplyBefore - held / 2, "the token's own balance leaves the denominator");
        // A taxed buy with a non-zero dividend slice.
        uint256 liabilityBefore = t.rawLiability();
        _swap(PAYEE, k, q0, true, -int256(1_000e6));
        assertGt(t.rawLiability(), liabilityBefore, "a dividend slice accrued");
        assertEq(t.pendingOf(token), 0, "the token's address earns nothing");
        assertEq(es.claimDividendsFor(token), 0);
        // Every quote-wei of the liability is claimable by a real holder (flooring dust aside).
        uint256 claimable = t.pendingOf(STRANGER) + t.pendingOf(RECIPIENT) + t.pendingOf(PAYEE);
        assertLe(claimable, t.rawLiability());
        assertApproxEqAbs(claimable, t.rawLiability(), 3);
    }

    // ================================================================ R-POR-8: reserved addresses
    /// @notice R-POR-8 / PORTAL-04: `isReserved(token, addr)` covers the PoolManager, PositionManager, Permit2, Universal
    ///         Router, the Portal; the token, hook, escrow and locker; LineControl, QuoteRegistry, the three factories,
    ///         CreatorRegistry, TakeoverDesk, IdentityClaims, FeeRouter, LockVault, the lane executor, dEaD; the
    ///         BasketFactory, the Zap and every registered price reader. v2.12 (P2a Q-P2A-8): it already answers for the
    ///         IN-FLIGHT launch's token, hook, escrow and locker when the CreatorRegistry's `bind` calls it at step 9
    ///         (the mock registry records the answers). A snipe-list entry, a payee or an opening-buy recipient equal to
    ///         any of the in-flight launch's own predicted addresses is refused at step 3.
    function test_R_POR_8_isReservedEveryClassAndInFlight() public {
        LaunchParams memory p = _params(CREATOR, quotes[1]);
        address token = _launch(p, CREATOR);
        LaunchRecord memory r = portal.launches(token);
        address[24] memory all = [
            address(pm),
            address(posm),
            PERMIT2,
            UNIVERSAL_ROUTER,
            address(portal),
            token,
            r.hook,
            r.escrow,
            r.locker,
            address(lineControl),
            address(reg),
            address(tokenFactory),
            address(partsFactory),
            address(hookFactory),
            address(creatorRegistry),
            address(desk),
            address(identity),
            address(router),
            address(vault),
            address(executor),
            DEAD,
            address(basketFactory), // basketFactory (wired)
            ZAP, // zap (wired)
            address(reader) // a registered price reader
        ];
        for (uint256 i; i < all.length; ++i) {
            assertTrue(portal.isReserved(token, all[i]), "reserved");
        }
        assertFalse(portal.isReserved(token, PAYEE));
        assertFalse(portal.isReserved(token, quotes[0]), "a quote is not reserved");
        bool[4] memory inFlight = creatorRegistry.inFlightReserved(token);
        for (uint256 i; i < 4; ++i) {
            assertTrue(inFlight[i], "in-flight token, hook, escrow, locker answered at step 9");
        }

        // The in-flight launch's own predicted addresses, as snipe entries, payees or the opening-buy recipient.
        LaunchParams memory q = _params(CREATOR, quotes[1]);
        address pt = portal.predictToken(CREATOR, q.tokenSalt, q.name, q.symbol);
        address pe = portal.predictEscrow(CREATOR, q.partsSalt);
        address pl = partsFactory.predictLocker(CREATOR, q.partsSalt);
        address ph = _create2(
            address(hookFactory),
            q.hookSalt,
            portal.hookInitCodeHash(CREATOR, q.partsSalt, q.quote, q.buyTaxBps, q.sellTaxBps)
        );
        address[4] memory own = [pt, ph, pe, pl];
        _fund(q.quote, CREATOR, 1e40);
        for (uint256 i; i < 4; ++i) {
            LaunchParams memory s = q;
            s.snipeList = new address[](1);
            s.snipeList[0] = own[i];
            _expectLaunchRevert(s, abi.encodeWithSelector(IArgusV6Portal.ReservedAddress.selector, own[i]));
            LaunchParams memory w = _params(CREATOR, quotes[1]);
            w.tokenSalt = q.tokenSalt;
            w.partsSalt = q.partsSalt;
            w.hookSalt = q.hookSalt;
            w.payout.wallet = own[i];
            _expectLaunchRevert(w, abi.encodeWithSelector(IArgusV6Portal.ReservedAddress.selector, own[i]));
            LaunchParams memory o = _params(CREATOR, quotes[1]);
            o.tokenSalt = q.tokenSalt;
            o.partsSalt = q.partsSalt;
            o.hookSalt = q.hookSalt;
            o.openingBuyQuote = 1e6;
            o.openingBuyRecipient = own[i];
            _expectLaunchRevert(o, abi.encodeWithSelector(IArgusV6Portal.ReservedAddress.selector, own[i]));
        }
    }

    /// @notice R-POR-8 v2.13 (Q-D10): every Portal 9 launch's parts are reserved LINE-WIDE. Launch A's token
    ///         (`isPortal9Launch`), hook, escrow and locker (`isLaunchPart`, recorded at step 13) are refused in launch B
    ///         as a WALLET payee, a SPLIT leg, a snipe-list entry and the opening-buy recipient, and `isReserved` answers
    ///         true for them whatever token it is asked about (B's, an unrelated address - what the desk asks for a CTO
    ///         applicant). After B launches, B's parts are reserved for A too.
    function test_R_POR_8_launchPartsReservedLineWide() public {
        address a = _launch(_params(CREATOR, quotes[0]), CREATOR);
        LaunchRecord memory ra = portal.launches(a);
        address[4] memory parts = [a, ra.hook, ra.escrow, ra.locker];
        assertTrue(portal.isPortal9Launch(a));
        assertFalse(portal.isLaunchPart(a), "the token is reserved through isPortal9Launch");
        for (uint256 i = 1; i < 4; ++i) {
            assertTrue(portal.isLaunchPart(parts[i]), "hook, escrow, locker recorded at step 13");
        }
        assertFalse(portal.isLaunchPart(PAYEE));

        _fund(quotes[1], CREATOR, 1e40);
        for (uint256 i; i < 4; ++i) {
            address x = parts[i];
            bytes memory err = abi.encodeWithSelector(IArgusV6Portal.ReservedAddress.selector, x);
            LaunchParams memory w = _params(CREATOR, quotes[1]);
            w.payout.wallet = x;
            _expectLaunchRevert(w, err);
            LaunchParams memory sp = _splitParams(quotes[1], 3);
            sp.payout.split[1].wallet = x;
            _expectLaunchRevert(sp, err);
            LaunchParams memory sn = _params(CREATOR, quotes[1]);
            sn.snipeList = new address[](2);
            sn.snipeList[0] = address(0x5101);
            sn.snipeList[1] = x;
            _expectLaunchRevert(sn, err);
            LaunchParams memory o = _params(CREATOR, quotes[1]);
            o.openingBuyQuote = 1e6;
            o.openingBuyRecipient = x;
            _expectLaunchRevert(o, err);
            // From any token: B's predicted token, an unrelated address, the zero address.
            assertTrue(portal.isReserved(portal.predictToken(CREATOR, w.tokenSalt, w.name, w.symbol), x));
            assertTrue(portal.isReserved(address(0x1234), x));
            assertTrue(portal.isReserved(address(0), x));
        }

        // B launches; its parts are now reserved for A (and anyone).
        address b = _launch(_params(CREATOR, quotes[1]), CREATOR);
        LaunchRecord memory rb = portal.launches(b);
        address[4] memory bParts = [b, rb.hook, rb.escrow, rb.locker];
        for (uint256 i; i < 4; ++i) {
            assertTrue(portal.isReserved(a, bParts[i]), "B's parts reserved for A");
            assertTrue(portal.isReserved(address(0x1234), bParts[i]));
        }
        assertFalse(portal.isReserved(a, PAYEE), "an ordinary wallet is still not reserved");
    }

    /// @notice R-POR-8 v2.13 (Q-D2): "every basket" = `basketFactory.isBasket(addr)`, true for every basket the factory
    ///         ever created, admitted or not. A created basket that the registry never admitted is reserved from any
    ///         token and refused as a payee; once the factory says no, it is not.
    function test_R_POR_8_everyBasketTheFactoryCreated() public {
        address basket = address(0xBA5E7);
        assertFalse(portal.isReserved(address(0x1), basket));
        basketFactory.setBasket(basket, true); // created, never admitted
        assertFalse(reg.admitted(basket));
        assertTrue(portal.isReserved(address(0x1), basket));
        LaunchParams memory p = _params(CREATOR, quotes[0]);
        p.payout.wallet = basket;
        _fund(quotes[0], CREATOR, 1e40);
        _expectLaunchRevert(p, abi.encodeWithSelector(IArgusV6Portal.ReservedAddress.selector, basket));
        // Every non-reserved answer asks the factory.
        vm.expectCall(address(basketFactory), abi.encodeCall(basketFactory.isBasket, (PAYEE)));
        assertFalse(portal.isReserved(address(0x1), PAYEE));
    }

    /// @notice §5 step 13 / R-POR-10 (v2.13): `launches(token)` returns the record with `positionId` filled - the
    ///         locker's position, whose PositionManager NFT the locker owns, in this launch's pool. The lane executor
    ///         reads it there. Both orderings; two launches get two positions.
    function test_R_POR_10_launchRecordPositionIdIsTheLockers() public {
        uint256 prev;
        for (uint256 i; i < 2; ++i) {
            address token = _launch(_params(CREATOR, quotes[i]), CREATOR);
            LaunchRecord memory r = portal.launches(token);
            assertGt(r.positionId, 0);
            assertTrue(r.positionId != prev, "one position per launch");
            prev = r.positionId;
            assertEq(r.positionId, ArgusV6Locker(r.locker).positionId(), "the locker's position");
            assertEq(IERC721(address(posm)).ownerOf(r.positionId), r.locker, "owned by the locker");
            (PoolKey memory k,) = posm.getPoolAndPositionInfo(r.positionId);
            assertEq(PoolId.unwrap(k.toId()), r.poolId, "in this launch's pool");
            assertEq(address(k.hooks), r.hook);
        }
    }

    // ================================================================ lane removal (2026-10-10): four lanes
    /// @notice Lane removal: `alloc` is FOUR shares (creator, burn, dividends, liquidity) and the Portal checks their
    ///         sum over exactly those four (§5 step 3). Sums 9,999 and 10,001 are refused with `AllocationSum(sum)`,
    ///         and so is the old five-lane default without its fifth share (8,000: nothing can be parked in a lock).
    ///         Each lane alone at 10,000 launches, and the escrow binds the same four shares. The five-share
    ///         `previewTerms(address,uint16,uint16,uint16[5])` selector is gone.
    function test_LaneRemoval_allocSumEnforcedOverFourLanes() public {
        address q = quotes[0];
        uint16[4][3] memory bad = [
            [uint16(2_000), 4_000, 2_000, 1_999],
            [uint16(2_000), 4_000, 2_000, 2_001],
            [uint16(2_000), 2_000, 2_000, 2_000]
        ];
        for (uint256 i; i < 3; ++i) {
            LaunchParams memory p = _params(CREATOR, q);
            p.alloc = bad[i];
            _rehash(p);
            uint256 sum = uint256(bad[i][0]) + bad[i][1] + bad[i][2] + bad[i][3];
            _expectLaunchRevert(p, abi.encodeWithSelector(IArgusV6Portal.AllocationSum.selector, sum));
        }
        for (uint256 lane; lane < 4; ++lane) {
            LaunchParams memory p = _params(CREATOR, q);
            p.alloc = [uint16(0), 0, 0, 0];
            p.alloc[lane] = 10_000;
            _rehash(p);
            address token = _launch(p, CREATOR);
            uint16[4] memory got = ArgusV6Escrow(portal.launches(token).escrow).alloc();
            assertEq(abi.encode(got), abi.encode(p.alloc), "the escrow binds the four shares");
        }
        (bool ok,) = address(portal)
            .staticcall(
                abi.encodeWithSignature(
                    "previewTerms(address,uint16,uint16,uint16[5])",
                    q,
                    uint16(100),
                    uint16(100),
                    [uint16(2_000), 2_000, 2_000, 2_000, 2_000]
                )
            );
        assertFalse(ok, "no five-share previewTerms");
    }

    // ================================================================ payout modes (§6.9, v2.12)
    /// @notice §5 step 3 "payout config valid (§6.9)" for each mode, and v2.12 (P2a Q-P2A-7): a config carrying a field
    ///         of another mode is refused, so `Launched`'s payout hash always equals the hash of what `configOf` returns.
    ///         WALLET, SPLIT (2 and 10 legs) and IDENTITY launch; IDENTITY's `Launched.identityKey` is the registry's
    ///         `abi.encode` key (v2.12 Q-P2A-3).
    function test_R_POR_3_payoutModesAndStrayFields() public {
        address q = quotes[5];
        _fund(q, CREATOR, 1e40);
        // WALLET with each stray field.
        for (uint256 i; i < 3; ++i) {
            LaunchParams memory p = _params(CREATOR, q);
            // forge-lint: disable-next-line(unsafe-typecast)
            if (i == 0) p.payout.provider = bytes32("x");
            if (i == 1) p.payout.subject = 1;
            if (i == 2) {
                p.payout.split = new SplitLeg[](1);
                p.payout.split[0] = SplitLeg(address(0x1), 10_000);
            }
            _expectLaunchRevert(p, IArgusV6Portal.PayoutFieldOfOtherMode.selector);
        }
        {
            LaunchParams memory p = _params(CREATOR, q);
            p.payout.wallet = address(0);
            _expectLaunchRevert(p, IArgusV6Portal.ZeroAddress.selector);
        }
        // SPLIT.
        for (uint256 i; i < 9; ++i) {
            LaunchParams memory p = _splitParams(q, 2);
            bytes memory err;
            if (i == 0) {
                p.payout.wallet = PAYEE;
                err = abi.encodeWithSelector(IArgusV6Portal.PayoutFieldOfOtherMode.selector);
            }
            if (i == 1) {
                // forge-lint: disable-next-line(unsafe-typecast)
                p.payout.provider = bytes32("x");
                err = abi.encodeWithSelector(IArgusV6Portal.PayoutFieldOfOtherMode.selector);
            }
            if (i == 2) {
                p.payout.subject = 9;
                err = abi.encodeWithSelector(IArgusV6Portal.PayoutFieldOfOtherMode.selector);
            }
            if (i == 3) {
                p = _splitParams(q, 1);
                err = abi.encodeWithSelector(IArgusV6Portal.BadSplitLength.selector, uint256(1));
            }
            if (i == 4) {
                p = _splitParams(q, 11);
                err = abi.encodeWithSelector(IArgusV6Portal.BadSplitLength.selector, uint256(11));
            }
            if (i == 5) {
                p.payout.split[1].bps = 0;
                p.payout.split[0].bps = 10_000;
                err = abi.encodeWithSelector(IArgusV6Portal.ZeroBps.selector, uint8(1));
            }
            if (i == 6) {
                p.payout.split[1].bps = 4_999;
                err = abi.encodeWithSelector(IArgusV6Portal.BpsSumNot10000.selector, uint256(9_999));
            }
            if (i == 7) {
                p.payout.split[1].wallet = p.payout.split[0].wallet;
                err = abi.encodeWithSelector(IArgusV6Portal.DuplicatePayee.selector, p.payout.split[0].wallet);
            }
            if (i == 8) {
                p.payout.split[1].wallet = address(desk);
                err = abi.encodeWithSelector(IArgusV6Portal.ReservedAddress.selector, address(desk));
            }
            _expectLaunchRevert(p, err);
        }
        // IDENTITY.
        for (uint256 i; i < 4; ++i) {
            LaunchParams memory p = _identityParams(q);
            bytes memory err;
            if (i == 0) {
                p.payout.wallet = PAYEE;
                err = abi.encodeWithSelector(IArgusV6Portal.PayoutFieldOfOtherMode.selector);
            }
            if (i == 1) {
                p.payout.split = new SplitLeg[](2);
                err = abi.encodeWithSelector(IArgusV6Portal.PayoutFieldOfOtherMode.selector);
            }
            if (i == 2) {
                // forge-lint: disable-next-line(unsafe-typecast)
                p.payout.provider = bytes32("myspace");
                // forge-lint: disable-next-line(unsafe-typecast)
                err = abi.encodeWithSelector(IArgusV6Portal.ProviderNotAllowed.selector, bytes32("myspace"));
            }
            if (i == 3) {
                p.payout.subject = 0;
                err = abi.encodeWithSelector(IArgusV6Portal.ZeroSubject.selector);
            }
            _expectLaunchRevert(p, err);
        }
        // Each mode launches, and Launched's payout hash = hash(configOf).
        LaunchParams[4] memory ok = [_params(CREATOR, q), _splitParams(q, 2), _splitParams(q, 10), _identityParams(q)];
        for (uint256 i; i < 4; ++i) {
            vm.recordLogs();
            vm.prank(CREATOR, CREATOR);
            address token = portal.launch(ok[i]);
            Launched_ memory e = _launchedLog(vm.getRecordedLogs());
            assertEq(uint8(e.payoutMode), uint8(ok[i].payout.mode));
            assertEq(e.payoutHash, keccak256(abi.encode(creatorRegistry.configOf(token))));
            assertEq(e.payoutHash, keccak256(abi.encode(ok[i].payout)));
            if (i == 3) {
                // forge-lint: disable-next-line(unsafe-typecast)
                assertEq(e.identityKey, keccak256(abi.encode("argus.v6.identity", bytes32("x"), uint256(12345))));
            } else {
                assertEq(e.identityKey, bytes32(0));
            }
        }
    }

    function _splitParams(address q, uint256 n) internal returns (LaunchParams memory p) {
        p = _params(CREATOR, q);
        p.payout.mode = PayoutMode.SPLIT;
        p.payout.wallet = address(0);
        p.payout.split = new SplitLeg[](n);
        uint256 left = 10_000;
        for (uint256 i; i < n; ++i) {
            // casting is safe: test values.
            // forge-lint: disable-next-line(unsafe-typecast)
            uint16 bps = i + 1 == n ? uint16(left) : uint16(10_000 / n);
            left -= bps;
            // forge-lint: disable-next-line(unsafe-typecast)
            p.payout.split[i] = SplitLeg(address(uint160(0xA000 + i)), bps);
        }
    }

    function _identityParams(address q) internal returns (LaunchParams memory p) {
        p = _params(CREATOR, q);
        p.payout.mode = PayoutMode.IDENTITY;
        p.payout.wallet = address(0);
        // forge-lint: disable-next-line(unsafe-typecast)
        p.payout.provider = bytes32("x");
        p.payout.subject = 12345;
    }

    // ================================================================ symbol check (v2.10)
    /// @notice §5 step 3 (v2.10, M): the symbol is refused only on the EXACT bytes of an admitted quote's symbol
    ///         ("USDC", "QT"); lookalikes ("usdc", "USDC.e", "QT ") are allowed, as memes. A 64-byte name and a 16-byte
    ///         symbol (the limits) launch.
    function test_R_POR_3_symbolExactBytesOnly() public {
        {
            LaunchParams memory b = _params(CREATOR, quotes[0]);
            b.name = "0123456789012345678901234567890123456789012345678901234567890123"; // exactly 64 bytes
            b.symbol = "0123456789ABCDEF"; // exactly 16 bytes
            _finalize(b, CREATOR);
            address bt = _launch(b, CREATOR);
            assertEq(bytes(ArgusV6Token(bt).name()).length, 64);
            assertEq(bytes(ArgusV6Token(bt).symbol()).length, 16);
        }
        string[2] memory refused = ["USDC", "QT"];
        string[3] memory allowed = ["usdc", "USDC.e", "QT "];
        for (uint256 i; i < 2; ++i) {
            LaunchParams memory p = _params(CREATOR, quotes[0]);
            p.symbol = refused[i];
            _fund(quotes[0], CREATOR, 1e40);
            _expectLaunchRevert(p, IArgusV6Portal.SymbolIsQuoteSymbol.selector);
        }
        for (uint256 i; i < 3; ++i) {
            LaunchParams memory p = _params(CREATOR, quotes[0]);
            p.symbol = allowed[i];
            _finalize(p, CREATOR);
            address token = _launch(p, CREATOR);
            assertEq(ArgusV6Token(token).symbol(), allowed[i]);
        }
    }

    // ================================================================ R-LC-5 / §5 step 0b: the launch fee
    /// @notice §5 step 0b (R-LC-5): the launch fee, in USDC, goes from the launcher straight to the FeeRouter in the
    ///         launch transaction; `Launched.launchFee` reports it. On a USDC quote one approval covers fee + seed +
    ///         opening buy; on any other quote a non-zero fee needs a USDC approval too (`LaunchFeeUnpaid` without it).
    ///         `maxLaunchFee` below the fee refuses (`LaunchFeeTooHigh`). Skipped when the fee is 0.
    function test_R_LC_5_launchFeeToRouter() public {
        vm.prank(SAFE);
        lineControl.setLaunchFee(5e6);
        // USDC quote.
        LaunchParams memory p = _params(CREATOR, USDC);
        p.openingBuyQuote = 50e6;
        p.openingBuyRecipient = RECIPIENT;
        _finalize(p, CREATOR);
        _fund(USDC, CREATOR, 1_000e6);
        uint256 r0 = IERC20(USDC).balanceOf(address(router));
        uint256 c0 = IERC20(USDC).balanceOf(CREATOR);
        vm.recordLogs();
        vm.prank(CREATOR, CREATOR);
        address token = portal.launch(p);
        assertEq(IERC20(USDC).balanceOf(address(router)) - r0, 5e6, "fee to the router");
        assertEq(c0 - IERC20(USDC).balanceOf(CREATOR), 5e6 + 10_000 + 50e6, "fee + seed + opening buy");
        assertEq(_launchedLog(vm.getRecordedLogs()).launchFee, 5e6);
        token;
        // Another quote: needs the USDC approval for the fee.
        LaunchParams memory q = _params(CREATOR, quotes[2]);
        _fund(quotes[2], CREATOR, 1e40);
        vm.prank(CREATOR);
        IERC20(USDC).approve(address(portal), 0);
        _expectLaunchRevert(q, IArgusV6Portal.LaunchFeeUnpaid.selector);
        vm.prank(CREATOR);
        IERC20(USDC).approve(address(portal), 5e6);
        q.maxLaunchFee = 5e6 - 1;
        _expectLaunchRevert(q, IArgusV6Portal.LaunchFeeTooHigh.selector);
        q.maxLaunchFee = 5e6;
        uint256 r1 = IERC20(USDC).balanceOf(address(router));
        vm.prank(CREATOR, CREATOR);
        portal.launch(q);
        assertEq(IERC20(USDC).balanceOf(address(router)) - r1, 5e6);
    }

    /// @notice §5 step 0b (R-LC-5): a fee token whose `transferFrom` returns `false` without reverting is an unpaid fee:
    ///         the Portal checks the returned bool, not only the call's success (R16a, mutant P24).
    function test_R_LC_5_falseReturningTransferIsUnpaid() public {
        vm.prank(SAFE);
        lineControl.setLaunchFee(5e6);
        LaunchParams memory q = _params(CREATOR, quotes[2]);
        _fund(quotes[2], CREATOR, 1e40);
        _fund(USDC, CREATOR, 1_000e6);
        q.maxLaunchFee = 5e6;
        _finalize(q, CREATOR);
        vm.mockCall(
            USDC, abi.encodeCall(IERC20.transferFrom, (CREATOR, address(router), uint256(5e6))), abi.encode(false)
        );
        _expectLaunchRevert(q, IArgusV6Portal.LaunchFeeUnpaid.selector);
    }

    // ================================================================ plain launch pulls only from msg.sender
    /// @notice §5 / R-POR-6: plain `launch(p)` pulls only from `msg.sender`'s own allowance, and `msg.sender` is the
    ///         creator. A wallet with a large standing approval to the Portal cannot be launched for by anyone else:
    ///         the stranger's launch pulls from the stranger (and fails without funds), never from the approver.
    function test_plainLaunchPullsOnlyFromMsgSender() public {
        _fund(quotes[0], CREATOR, 1e30); // CREATOR approves the Portal for everything
        uint256 c0 = IERC20(quotes[0]).balanceOf(CREATOR);
        LaunchParams memory p = _params(STRANGER, quotes[0]);
        vm.prank(STRANGER, STRANGER);
        vm.expectRevert(IArgusV6Portal.SeedFailed.selector);
        portal.launch(p);
        assertEq(IERC20(quotes[0]).balanceOf(CREATOR), c0);
        // Funded, the stranger launches for itself: it is the creator of record.
        _fund(quotes[0], STRANGER, 1e30);
        vm.prank(STRANGER, STRANGER);
        address token = portal.launch(p);
        assertEq(creatorRegistry.creatorOfRecord(token), STRANGER);
        assertEq(IERC20(quotes[0]).balanceOf(CREATOR), c0);
        // The opening buy's pull failing is its own refusal.
        LaunchParams memory o = _params(STRANGER, quotes[0]);
        o.openingBuyQuote = 2e30;
        o.openingBuyRecipient = RECIPIENT;
        vm.prank(STRANGER, STRANGER);
        vm.expectRevert(IArgusV6Portal.OpeningBuyUnpaid.selector);
        portal.launch(o);
    }

    // ================================================================ R-HOOK-2b (Portal side)
    /// @notice R-HOOK-2b: the front end reads `feeBounds()` = (100, 1,000) from `ArgusV6Fees`; 99 and 1,001 bps are
    ///         refused at launch on either leg; a 1%/1% launch charges exactly 1.00% on a buy and on a sell, a 10%/10%
    ///         launch exactly 10.00%, and `totalFeeBps()` is exactly the two taxes.
    function test_R_HOOK_2b_feeBoundsAndExactTaxThroughThePortal() public {
        (uint16 mn, uint16 mx) = portal.feeBounds();
        assertEq(mn, ArgusV6Fees.MIN_FEE_BPS);
        assertEq(mx, ArgusV6Fees.MAX_FEE_BPS);
        assertEq(mn, 100);
        assertEq(mx, 1_000);
        uint16[4][2] memory bad = [[uint16(99), 100, 1_001, 100], [uint16(100), 99, 100, 1_001]];
        _fund(quotes[0], CREATOR, 1e40);
        for (uint256 i; i < 4; ++i) {
            LaunchParams memory p = _params(CREATOR, quotes[0]);
            p.buyTaxBps = bad[0][i];
            p.sellTaxBps = bad[1][i];
            _rehash(p);
            _expectLaunchRevert(
                p, abi.encodeWithSelector(IArgusV6Portal.TaxOutOfBounds.selector, p.buyTaxBps, p.sellTaxBps)
            );
        }
        uint16[2] memory taxes = [uint16(100), 1_000];
        for (uint256 i; i < 2; ++i) {
            for (uint256 o; o < 2; ++o) {
                _exactTaxCase(quotes[o], taxes[i]);
            }
        }
    }

    /// @dev One launch at `tax`/`tax`: totalFeeBps, then a public buy and a sell after the window, each charged exactly.
    function _exactTaxCase(address q, uint16 tax) internal {
        LaunchParams memory p = _params(CREATOR, q);
        p.buyTaxBps = tax;
        p.sellTaxBps = tax;
        _finalize(p, CREATOR);
        address token = _launch(p, CREATOR);
        ArgusV6TaxHook h = ArgusV6TaxHook(portal.launches(token).hook);
        (uint16 b, uint16 s) = h.totalFeeBps();
        assertEq(b, tax);
        assertEq(s, tax);
        vm.warp(vm.getBlockTimestamp() + 3);
        vm.roll(vm.getBlockNumber() + 1);
        (PoolKey memory k, bool q0) = _key(token);
        vm.recordLogs();
        BalanceDelta d = _swap(STRANGER, k, q0, true, -int256(1_000e6));
        _assertFee(h, vm.getRecordedLogs(), 1_000e6, tax, true);
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 tokens = uint256(uint128(q0 ? d.amount1() : d.amount0()));
        vm.recordLogs();
        // forge-lint: disable-next-line(unsafe-typecast)
        d = _swap(STRANGER, k, q0, false, -int256(tokens));
        // The trader's net quote out is gross - fee, and fee = ceil(tax x gross).
        // forge-lint: disable-next-line(unsafe-typecast)
        _assertSellFee(h, vm.getRecordedLogs(), uint256(uint128(q0 ? d.amount0() : d.amount1())), tax);
    }

    function _assertFee(ArgusV6TaxHook h, Vm.Log[] memory logs, uint256 gross, uint16 tax, bool) internal pure {
        for (uint256 k; k < logs.length; ++k) {
            if (logs[k].emitter == address(h) && logs[k].topics[0] == IArgusV6TaxHook.FeeBooked.selector) {
                (,, uint256 fee,,,, uint256 sur) =
                    abi.decode(logs[k].data, (bool, bool, uint256, uint256, uint256, uint256, uint256));
                assertEq(fee, (gross * tax + 9_999) / 10_000, "exactly the tax");
                assertEq(sur, 0);
                return;
            }
        }
        revert("no FeeBooked");
    }

    function _assertSellFee(ArgusV6TaxHook h, Vm.Log[] memory logs, uint256 net, uint16 tax) internal pure {
        for (uint256 k; k < logs.length; ++k) {
            if (logs[k].emitter == address(h) && logs[k].topics[0] == IArgusV6TaxHook.FeeBooked.selector) {
                (bool isBuy,, uint256 fee,,,,) =
                    abi.decode(logs[k].data, (bool, bool, uint256, uint256, uint256, uint256, uint256));
                assertFalse(isBuy);
                uint256 gross = net + fee;
                assertEq(fee, (gross * tax + 9_999) / 10_000, "exactly the tax on the sell");
                return;
            }
        }
        revert("no FeeBooked");
    }

    // ================================================================ R-MCAP-1/2/6: USD anchoring
    /// @notice R-MCAP-1 (hard-coded $2,500 / $45,000), R-MCAP-2 and R-MCAP-6: on every quote case (USDC both orderings;
    ///         6/8/18 decimals in both orderings) and at several prices, the launch opens at a market cap at or above
    ///         $2,500 and within one tick-spacing of it, and its bond tick is at or below $45,000 and within one
    ///         tick-spacing of it, measured at the price the launch used. Both ticks sit on the 200 spacing.
    function test_R_MCAP_1_R_MCAP_2_R_MCAP_6_usdStartAndBondEveryQuote() public {
        uint256[3] memory prices = [uint256(2e18), 0.0042e18, 97_310e18];
        for (uint256 i; i < 8; ++i) {
            (address q,) = _quoteCase(i < 7 ? i : 6);
            for (uint256 j; j < (q == USDC ? 1 : 3); ++j) {
                uint256 price = q == USDC ? 1e18 : prices[j];
                if (q != USDC) _setPrice(q, price);
                LaunchParams memory p = _params(CREATOR, q);
                if (q == USDC) _orderTokenSalt(p, CREATOR, i == 6);
                _finalize(p, CREATOR);
                address token = _launch(p, CREATOR);
                LaunchRecord memory r = portal.launches(token);
                bool q0 = !r.tokenIsToken0;
                uint8 dec = _decimals(q);
                assertEq(r.tickStart % 200, 0);
                assertEq(r.tickBond % 200, 0);
                uint256 ms = _mcap(r.tickStart, q0, dec, price);
                uint256 mb = _mcap(r.tickBond, q0, dec, price);
                assertGe(ms, START, "never opens below $2,500");
                // One spacing = 200 ticks = x1.0202; the start's sqrt price is rounded up, so allow 201 ticks (x1.02030).
                assertLe(ms, START * 1_020_310 / 1_000_000, "within one spacing of $2,500");
                assertLe(mb, BOND, "the bond tick is at or below $45,000");
                assertGe(mb, BOND * 980_190 / 1_000_000, "within one spacing of $45,000 (1.0001^-200 = 0.980199)");
            }
            if (q != USDC) _setPrice(q, 2e18);
        }
    }

    // ================================================================ misc
    /// @notice §5 step 13 / R-POR-10: `tokenAt` is bounded by `launchCount`; a non-launch is not a Portal 9 launch.
    function test_R_POR_10_listingBounds() public {
        assertEq(portal.launchCount(), 0);
        assertFalse(portal.isPortal9Launch(quotes[0]));
        vm.expectRevert();
        portal.tokenAt(0);
        address token = _launch(_params(CREATOR, quotes[0]), CREATOR);
        assertEq(portal.tokenAt(0), token);
        vm.expectRevert();
        portal.tokenAt(1);
    }

    /// @notice §9.2 launch-gas budget (target <= 12M; Portal 8 was 7.85-10.34M), hook-salt mining excluded. A typical
    ///         launch (WALLET, no snipe list, an opening buy) is asserted under the target; the worst case this phase
    ///         allows (25 snipe entries, a 10-leg split, an opening buy) is measured and logged (PORTAL9_P1D1_REPORT.md).
    function test_launchGas() public {
        LaunchParams memory p = _params(CREATOR, quotes[0]);
        p.openingBuyQuote = 100e6;
        p.openingBuyRecipient = RECIPIENT;
        _finalize(p, CREATOR);
        _fund(quotes[0], CREATOR, 1e40);
        vm.prank(CREATOR, CREATOR);
        uint256 g = gasleft();
        portal.launch(p);
        g -= gasleft();
        emit log_named_uint("launch gas, typical (WALLET, opening buy)", g);
        assertLt(g, 12_000_000);

        LaunchParams memory w = _params(CREATOR, quotes[0]);
        w.openingBuyQuote = 100e6;
        w.openingBuyRecipient = RECIPIENT;
        w.snipeList = new address[](25);
        for (uint256 i; i < 25; ++i) {
            // forge-lint: disable-next-line(unsafe-typecast)
            w.snipeList[i] = address(uint160(0x5100 + i));
        }
        w.payout = _splitParams(quotes[0], 10).payout;
        _finalize(w, CREATOR);
        vm.prank(CREATOR, CREATOR);
        g = gasleft();
        portal.launch(w);
        g -= gasleft();
        emit log_named_uint("launch gas, worst case (25 snipes, 10-leg split, opening buy)", g);
        // §9.2 v2.13 (Q-D7): the worst case the Portal allows <= 15M and <= 50% of Arc's 30M block gas limit.
        assertLe(g, 15_000_000);
    }

    // ================================================================ §5 step 12: the dev lock (Vesting vault V2)
    /// @notice Vesting vault V2 (rulings E10 overridden, E12 amended): a plain `launch` with a dev lock at lockBps
    ///         1, 5,000 and 10,000, type (b) and type (a). The opening buy's FULL output is split exactly: floor(out *
    ///         lockBps / 10,000) into the vault for `openingBuyRecipient` (the beneficiary), the rest to the recipient
    ///         liquid; the Portal keeps nothing and its allowance to the vault ends at 0; `OpeningBuy` is unchanged
    ///         (recipient = openingBuyRecipient, tokensOut = the full output); the vault's `Locked` carries the locked
    ///         amount, names the Portal as depositor and the absolute first unlock; the lock is the vault's record.
    ///         Cites R-VV-13 (spec v2.30 §6.13).
    ///         Cites R-POR-9 as amended in spec v2.30 (`OpeningBuy` unchanged with a dev lock; the vault's `Locked`
    ///         alongside).
    function test_VestingVault_devLockPlainLaunchSplitsAtLockBps() public {
        uint16[3] memory bpsCases = [uint16(1), 5_000, 10_000];
        for (uint256 i; i < 3; ++i) {
            // Type (b) for the first two (30-day first tranche, 10 weekly), type (a) for the last (one 90-day unlock).
            DevLock memory dl = i < 2 ? DevLock(bpsCases[i], 30 days, 7 days, 10) : DevLock(bpsCases[i], 90 days, 0, 1);
            _devLockCase(quotes[i], dl);
        }
    }

    function _devLockCase(address q, DevLock memory dl) internal {
        LaunchParams memory p = _params(CREATOR, q);
        p.openingBuyQuote = 100 * 10 ** _decimals(q);
        p.openingBuyRecipient = RECIPIENT;
        p.devLock = dl;
        _finalize(p, CREATOR);
        uint256 locksBefore = vault.lockCountOf(RECIPIENT);
        vm.recordLogs();
        address token = _launch(p, CREATOR);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        (address recipient, uint256 quoteIn, uint256 out) = _openingBuyLog(logs, token);
        assertEq(recipient, RECIPIENT, "OpeningBuy.recipient unchanged: the opening-buy recipient");
        assertEq(quoteIn, p.openingBuyQuote);
        uint256 locked = out * dl.lockBps / 10_000;
        uint256 liquid = out - locked;
        assertGt(locked, 0);
        IERC20 t = IERC20(token);
        assertEq(t.balanceOf(RECIPIENT), liquid, "the rest, liquid, to the recipient");
        assertEq(t.balanceOf(address(vault)), locked, "floor(out * lockBps / 10,000) in the vault");
        assertEq(locked + liquid, out, "OpeningBuy.tokensOut is the FULL output");
        assertEq(t.balanceOf(address(portal)), 0, "the Portal keeps nothing");
        assertEq(t.allowance(address(portal), address(vault)), 0, "the allowance ends at 0");
        assertEq(vault.lockedTotal(token), locked);
        assertTrue(ArgusV6Token(token).isExcluded(address(vault)), "ruling E2: the vault earns no dividends");

        LockedLog_ memory e = _lockedLog(logs);
        assertTrue(e.found, "the vault's Locked, same transaction");
        assertEq(e.token, token);
        assertEq(e.beneficiary, RECIPIENT, "beneficiary = openingBuyRecipient");
        assertEq(e.depositor, address(portal), "depositor = the Portal");
        assertEq(e.amount, locked);
        assertEq(e.firstUnlock, vm.getBlockTimestamp() + dl.firstUnlockAfter, "ruling E11: absolute in the event");
        assertEq(e.interval, dl.interval);
        assertEq(e.count, dl.count);
        IArgusV6VestingVault.Lock memory l = vault.getLock(e.id);
        assertEq(l.beneficiary, RECIPIENT);
        assertEq(l.amount, locked);
        assertEq(vault.lockCountOf(RECIPIENT), locksBefore + 1);
        assertEq(vault.releasable(e.id), 0, "nothing vested at launch");
    }

    /// @notice Vesting vault V2: the `devLock` shape is refused at step 3, before any deploy: with `count == 0` every
    ///         other field must be 0; with `count != 0`, `lockBps` must be in [1, 10,000]; and a lock needs an opening
    ///         buy (`DevLockWithoutBuy`). Each refusal leaves the predicted token undeployed.
    ///         Cites R-VV-13 (spec v2.30 §6.13).
    ///         Cites R-POR-2 as amended in spec v2.30 (the `devLock` launch parameter and its shape rules).
    function test_VestingVault_devLockShapeRefusedBeforeAnyDeploy() public {
        address q = quotes[0];
        _fund(q, CREATOR, 1e40);
        _fund(USDC, CREATOR, 1e12);
        DevLock[6] memory bad = [
            DevLock(1, 0, 0, 0), // count 0, lockBps set
            DevLock(0, 30 days, 0, 0), // count 0, firstUnlockAfter set
            DevLock(0, 0, 7 days, 0), // count 0, interval set
            DevLock(10_000, 30 days, 7 days, 0), // count 0, everything else set
            DevLock(0, 30 days, 7 days, 10), // a lock with lockBps 0
            DevLock(10_001, 30 days, 7 days, 10) // a lock above 100%
        ];
        for (uint256 i; i < bad.length; ++i) {
            LaunchParams memory p = _params(CREATOR, q);
            p.openingBuyQuote = 100e6;
            p.openingBuyRecipient = RECIPIENT;
            p.devLock = bad[i];
            _finalize(p, CREATOR);
            address predicted = portal.predictToken(CREATOR, p.tokenSalt, p.name, p.symbol);
            _expectLaunchRevert(p, IArgusV6Portal.BadDevLock.selector);
            assertEq(predicted.code.length, 0, "refused before any deploy");
        }
        LaunchParams memory w = _params(CREATOR, q);
        w.devLock = DevLock(5_000, 30 days, 7 days, 10); // no opening buy
        _finalize(w, CREATOR);
        _expectLaunchRevert(w, IArgusV6Portal.DevLockWithoutBuy.selector);
        assertEq(portal.predictToken(CREATOR, w.tokenSalt, w.name, w.symbol).code.length, 0);
    }

    /// @notice Vesting vault V2 (variant 1c, ruling E9): the Portal adds no schedule check; the vault judges inside the
    ///         launch and its refusal reverts the WHOLE launch (nothing deployed, nothing paid): a first tranche under
    ///         1 day, an interval out of range, a count above 260, an end beyond 5 years, and a locked amount below
    ///         `count` (lockBps 1 of a 3-wei opening buy).
    ///         Cites R-VV-13 (spec v2.30 §6.13).
    function test_VestingVault_devLockVaultRefusalRevertsTheWholeLaunch() public {
        address q = quotes[0];
        _fund(q, CREATOR, 1e40);
        _fund(USDC, CREATOR, 1e12);
        DevLock[5] memory bad = [
            DevLock(5_000, 1 hours, 0, 1),
            DevLock(5_000, 30 days, 12 hours, 10),
            DevLock(5_000, 1 days, 1 days, 261),
            DevLock(5_000, 1826 days, 0, 1),
            DevLock(5_000, 6 days, 0, 1)
        ];
        bytes[5] memory errs = [
            abi.encodeWithSelector(IArgusV6VestingVault.FirstUnlockTooSoon.selector, 1 hours, 1 days),
            abi.encodeWithSelector(IArgusV6VestingVault.IntervalOutOfRange.selector, 12 hours),
            abi.encodeWithSelector(IArgusV6VestingVault.CountOutOfRange.selector, 261),
            abi.encodeWithSelector(IArgusV6VestingVault.EndTooFar.selector, 1826 days, 1825 days),
            abi.encodeWithSelector(IArgusV6VestingVault.EndTooSoon.selector, 6 days, 7 days)
        ];
        uint256 bal = IERC20(q).balanceOf(CREATOR);
        for (uint256 i; i < bad.length; ++i) {
            LaunchParams memory p = _params(CREATOR, q);
            p.openingBuyQuote = 100e6;
            p.openingBuyRecipient = RECIPIENT;
            p.devLock = bad[i];
            _finalize(p, CREATOR);
            _expectLaunchRevert(p, errs[i]);
            assertEq(portal.predictToken(CREATOR, p.tokenSalt, p.name, p.symbol).code.length, 0, "nothing deployed");
        }
        assertEq(IERC20(q).balanceOf(CREATOR), bal, "nothing paid");
        assertEq(portal.launchCount(), 0);

        // locked < count: a 3-wei opening buy of an 18-decimal quote (the smallest that pays its own 1% tax: fee 1, net
        // 2, about 1.6e6 token units), lockBps 1 (about 160 units), 260 tranches.
        address q18 = quotes[4];
        _fund(q18, CREATOR, 1e40);
        LaunchParams memory s = _params(CREATOR, q18);
        s.openingBuyQuote = 3;
        s.openingBuyRecipient = RECIPIENT;
        s.devLock = DevLock(1, 1 days, 7 days, 260);
        _finalize(s, CREATOR);
        vm.prank(CREATOR, CREATOR);
        vm.expectPartialRevert(IArgusV6VestingVault.AmountBelowCount.selector);
        portal.launch(s);
        assertEq(portal.launchCount(), 0, "the whole launch reverted");
    }

    /// @notice Vesting vault V2 gas (§9.2 Q-D7 ceiling 15,000,000): the no-lock launch, and the worst case this phase
    ///         allows (25 snipes, a 10-leg split, an opening buy) with a 100% and a 50% dev lock (type b, 260
    ///         tranches; the vault's cost is O(1) in `count`). Logged for the report.
    ///         Cites R-VV-13 (spec v2.30 §6.13).
    function test_VestingVault_devLockLaunchGas() public {
        uint16[2] memory bpsCases = [uint16(10_000), 5_000];
        for (uint256 i; i < 2; ++i) {
            LaunchParams memory w = _params(CREATOR, quotes[0]);
            w.openingBuyQuote = 100e6;
            w.openingBuyRecipient = RECIPIENT;
            w.snipeList = new address[](25);
            for (uint256 j; j < 25; ++j) {
                // forge-lint: disable-next-line(unsafe-typecast)
                w.snipeList[j] = address(uint160(0x5100 + j));
            }
            w.payout = _splitParams(quotes[0], 10).payout;
            w.devLock = DevLock(bpsCases[i], 1 days, 7 days, 260);
            _finalize(w, CREATOR);
            _fund(quotes[0], CREATOR, 1e40);
            vm.prank(CREATOR, CREATOR);
            uint256 g = gasleft();
            portal.launch(w);
            g -= gasleft();
            emit log_named_uint(
                i == 0 ? "launch gas, worst case + 100% dev lock" : "launch gas, worst case + 50% dev lock", g
            );
            assertLe(g, 15_000_000);
        }
    }
}
